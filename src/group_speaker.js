import db from "./database.js";
import { courtText, courtButton } from "./language.js";

const OWNER_ID = String(process.env.OWNER_ID || "");
const MAX_SHORT_LENGTH = 4096;
const MAX_SPEECH_LENGTH = 30000;
const TELEGRAM_CHUNK_LENGTH = 3900;
const SELECTION_TTL_SECONDS = 15 * 60;
const SPEECH_TTL_SECONDS = 60 * 60;
const GROUPS_PER_PAGE = 8;

// MONTADORIA_GROUP_SPEAKER_V1
// The active group registries are maintained by observer.js. This module also
// tracks every subsequent bot join/leave through my_chat_member updates.
db.exec(`
  CREATE TABLE IF NOT EXISTS montadoria_speaker_groups (
    chat_id TEXT PRIMARY KEY,
    title TEXT NOT NULL DEFAULT '',
    active INTEGER NOT NULL DEFAULT 1,
    member_status TEXT NOT NULL DEFAULT '',
    updated_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS montadoria_speaker_requests (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    telegram_id TEXT NOT NULL,
    mode TEXT NOT NULL CHECK (mode IN ('short', 'speech')),
    chat_id TEXT,
    content TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_montadoria_speaker_requests_user_status
  ON montadoria_speaker_requests (telegram_id, mode, status, expires_at);

  CREATE TABLE IF NOT EXISTS montadoria_speaker_request_groups (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    request_id INTEGER NOT NULL,
    chat_id TEXT NOT NULL,
    title TEXT NOT NULL,
    UNIQUE(request_id, chat_id)
  );

  CREATE INDEX IF NOT EXISTS idx_montadoria_speaker_request_groups_request
  ON montadoria_speaker_request_groups (request_id, id);
`);

const unixNow = () => Math.floor(Date.now() / 1000);
const isGroup = chat => ["group", "supergroup"].includes(chat?.type);
const isPrivate = chat => chat?.type === "private";

function isAuthorized(userId) {
  const id = String(userId || "");
  if (!id) return false;
  if (OWNER_ID && id === OWNER_ID) return true;

  const user = db.prepare(
    "SELECT role FROM users WHERE telegram_id = ?"
  ).get(id);

  return ["owner", "moderator", "admin"].includes(
    String(user?.role || "").toLowerCase()
  );
}

function hasTable(name) {
  return Boolean(db.prepare(
    "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ? LIMIT 1"
  ).get(name));
}

function getKnownGroups() {
  const groups = new Map();
  const sources = [
    ["montadoria_speaker_groups", "active = 1"],
    ["rp_groups", "active = 1"],
    ["free_chat_groups", "active = 1"],
    ["mandatory_membership_chats", "active = 1"]
  ];

  for (const [table, condition] of sources) {
    if (!hasTable(table)) continue;

    const rows = db.prepare(`
      SELECT CAST(chat_id AS TEXT) AS chat_id, COALESCE(NULLIF(TRIM(title), ''), CAST(chat_id AS TEXT)) AS title
      FROM ${table}
      WHERE ${condition}
    `).all();

    for (const row of rows) {
      const chatId = String(row.chat_id || "");
      if (!/^-?\d+$/.test(chatId)) continue;
      if (!groups.has(chatId)) {
        groups.set(chatId, {
          chat_id: chatId,
          title: String(row.title || chatId)
        });
      }
    }
  }

  return [...groups.values()].sort((a, b) =>
    a.title.localeCompare(b.title, "fa")
  );
}

function botCanSend(member) {
  if (["creator", "administrator", "member"].includes(member?.status)) {
    return true;
  }

  return member?.status === "restricted" &&
    member.is_member === true &&
    member.can_send_messages === true;
}

async function getAvailableGroups(api, botId) {
  if (!botId) return [];

  const knownGroups = getKnownGroups();
  const available = [];
  const batchSize = 5;

  for (let offset = 0; offset < knownGroups.length; offset += batchSize) {
    const batch = knownGroups.slice(offset, offset + batchSize);
    const checked = await Promise.all(batch.map(async group => {
      try {
        const [chat, member] = await Promise.all([
          api.getChat(group.chat_id),
          api.getChatMember(group.chat_id, botId)
        ]);
        if (!isGroup(chat)) return null;
        return botCanSend(member)
          ? { ...group, title: String(chat.title || group.title || group.chat_id) }
          : null;
      } catch {
        return null;
      }
    }));

    for (const group of checked) {
      if (group) available.push(group);
    }
  }

  return available;
}

function getRequest(requestId, userId) {
  return db.prepare(`
    SELECT * FROM montadoria_speaker_requests
    WHERE id = ? AND telegram_id = ?
    LIMIT 1
  `).get(Number(requestId), String(userId));
}

function expireUserRequests(userId) {
  const current = unixNow();
  db.prepare(`
    UPDATE montadoria_speaker_requests
    SET status = 'expired', content = '', chat_id = NULL, updated_at = ?
    WHERE telegram_id = ?
      AND status IN ('selecting', 'collecting', 'preview')
      AND expires_at <= ?
  `).run(current, String(userId), current);

  // Recover a request left in the sending state by a process restart.
  db.prepare(`
    UPDATE montadoria_speaker_requests
    SET status = 'failed', updated_at = ?
    WHERE telegram_id = ? AND status = 'sending' AND updated_at <= ?
  `).run(current, String(userId), current - 10 * 60);

  db.prepare(`
    DELETE FROM montadoria_speaker_request_groups
    WHERE request_id IN (
      SELECT id FROM montadoria_speaker_requests
      WHERE telegram_id = ? AND status IN ('expired', 'cancelled', 'sent', 'failed')
    )
  `).run(String(userId));

  db.prepare(`
    DELETE FROM montadoria_speaker_requests
    WHERE telegram_id = ? AND updated_at < ?
      AND status IN ('expired', 'cancelled', 'sent', 'failed')
  `).run(String(userId), current - 14 * 24 * 60 * 60);
}

function createRequest(userId, mode, content, groups) {
  const current = unixNow();
  const ttl = mode === "speech" ? SPEECH_TTL_SECONDS : SELECTION_TTL_SECONDS;

  return db.transaction(() => {
    const result = db.prepare(`
      INSERT INTO montadoria_speaker_requests
        (telegram_id, mode, chat_id, content, status, created_at, updated_at, expires_at)
      VALUES (?, ?, NULL, ?, 'selecting', ?, ?, ?)
    `).run(String(userId), mode, String(content || ""), current, current, current + ttl);

    const requestId = Number(result.lastInsertRowid);
    const insertGroup = db.prepare(`
      INSERT INTO montadoria_speaker_request_groups
        (request_id, chat_id, title)
      VALUES (?, ?, ?)
    `);

    for (const group of groups) {
      insertGroup.run(requestId, String(group.chat_id), String(group.title || group.chat_id));
    }

    return requestId;
  })();
}

function listRequestGroups(requestId) {
  return db.prepare(`
    SELECT id, chat_id, title
    FROM montadoria_speaker_request_groups
    WHERE request_id = ?
    ORDER BY title COLLATE NOCASE, id
  `).all(Number(requestId));
}

function selectionText(mode) {
  return mode === "short"
    ? courtText("speaker.selection_short")
    : courtText("speaker.selection_speech");
}

function groupKeyboard(requestId, groups, requestedPage = 0) {
  const pageCount = Math.max(1, Math.ceil(groups.length / GROUPS_PER_PAGE));
  const page = Math.max(0, Math.min(Number(requestedPage) || 0, pageCount - 1));
  const start = page * GROUPS_PER_PAGE;
  const currentGroups = groups.slice(start, start + GROUPS_PER_PAGE);
  const rows = [];

  for (let index = 0; index < currentGroups.length; index += 2) {
    const row = currentGroups.slice(index, index + 2).map(group => ({
      text: Array.from(String(group.title || group.chat_id)).slice(0, 48).join(""),
      callback_data: `ms:g:${requestId}:${group.id}`
    }));
    rows.push(row);
  }

  if (pageCount > 1) {
    const navigation = [];
    if (page > 0) {
      navigation.push({
        text: courtButton("speaker_previous"),
        callback_data: `ms:p:${requestId}:${page - 1}`
      });
    }
    navigation.push({ text: `${page + 1}/${pageCount}`, callback_data: `ms:p:${requestId}:${page}` });
    if (page + 1 < pageCount) {
      navigation.push({
        text: courtButton("speaker_next"),
        callback_data: `ms:p:${requestId}:${page + 1}`
      });
    }
    rows.push(navigation);
  }

  rows.push([{ text: courtButton("speaker_cancel"), callback_data: `ms:x:${requestId}` }]);
  return { inline_keyboard: rows };
}

async function beginGroupSelection(ctx, mode, content = "") {
  expireUserRequests(ctx.from.id);

  const groups = await getAvailableGroups(ctx.api, ctx.me?.id || ctx.botInfo?.id);
  if (!groups.length) {
    await ctx.reply(
      courtText("speaker.no_groups")
    );
    return;
  }

  const requestId = createRequest(ctx.from.id, mode, content, groups);
  const options = listRequestGroups(requestId);

  await ctx.reply(selectionText(mode), {
    reply_markup: groupKeyboard(requestId, options, 0)
  });
}

function splitTelegramText(value, maxLength = TELEGRAM_CHUNK_LENGTH) {
  let remaining = String(value || "");
  const chunks = [];

  while (remaining.length > maxLength) {
    let cut = remaining.lastIndexOf("\n", maxLength);
    if (cut < Math.floor(maxLength * 0.6)) {
      cut = remaining.lastIndexOf(" ", maxLength);
    }
    cut = cut >= Math.floor(maxLength * 0.6) ? cut + 1 : maxLength;

    // Do not split a UTF-16 surrogate pair (for example, an emoji).
    if (
      cut > 0 && cut < remaining.length &&
      remaining.charCodeAt(cut - 1) >= 0xD800 &&
      remaining.charCodeAt(cut - 1) <= 0xDBFF &&
      remaining.charCodeAt(cut) >= 0xDC00 &&
      remaining.charCodeAt(cut) <= 0xDFFF
    ) {
      cut -= 1;
    }

    chunks.push(remaining.slice(0, cut));
    remaining = remaining.slice(cut);
  }

  if (remaining.length) chunks.push(remaining);
  return chunks;
}

async function sendInChunks(api, chatId, content) {
  const chunks = splitTelegramText(content);
  let sent = 0;

  for (const chunk of chunks) {
    await api.sendMessage(chatId, chunk);
    sent += 1;
  }

  return { sent, total: chunks.length };
}

async function verifyTargetGroup(api, botId, chatId) {
  const member = await api.getChatMember(String(chatId), botId);
  if (!botCanSend(member)) {
    throw new Error(courtText("speaker.target_group_unavailable"));
  }
  return member;
}

async function handleGroupShortMessage(ctx, content) {
  const chatId = String(ctx.chat.id);
  const botId = ctx.me?.id || ctx.botInfo?.id;

  if (!botId) {
    await ctx.reply(courtText("speaker.bot_id_missing_message"));
    return;
  }

  try {
    const member = await ctx.api.getChatMember(chatId, botId);
    const canDelete = member?.status === "creator" || (
      member?.status === "administrator" &&
      (ctx.chat.type === "group" || member.can_delete_messages === true)
    );
    if (!canDelete) {
      await ctx.reply(
        courtText("speaker.group_admin_required")
      );
      return;
    }
  } catch {
    await ctx.reply(
      courtText("speaker.group_access_unavailable")
    );
    return;
  }

  try {
    await ctx.api.deleteMessage(chatId, ctx.msg.message_id);
  } catch {
    await ctx.reply(
      courtText("speaker.group_delete_failed")
    );
    return;
  }

  try {
    await ctx.api.sendMessage(chatId, content);
  } catch (error) {
    try {
      await ctx.api.sendMessage(
        String(ctx.from.id),
        courtText("speaker.group_recovery", { content })
      );
    } catch {}

    try {
      await ctx.reply(
        courtText("speaker.group_recovery_notice")
      );
    } catch {}

    console.error("Group speaker short-message publish error:", error);
  }
}

async function editCallbackMessage(ctx, text, replyMarkup) {
  const message = ctx.callbackQuery?.message;
  if (!message) return false;

  try {
    await ctx.api.editMessageText(
      message.chat.id,
      message.message_id,
      text,
      { reply_markup: replyMarkup || { inline_keyboard: [] } }
    );
    return true;
  } catch (error) {
    console.error("Group speaker callback message edit error:", error);
    return false;
  }
}

function updateRequestStatus(requestId, status, extra = {}) {
  const allowedFields = new Set(["chat_id", "content", "expires_at"]);
  const entries = Object.entries(extra).filter(([key]) => allowedFields.has(key));
  const assignments = ["status = ?", "updated_at = ?"];
  const values = [status, unixNow()];

  for (const [key, value] of entries) {
    assignments.push(`${key} = ?`);
    values.push(value);
  }

  values.push(Number(requestId));
  db.prepare(`
    UPDATE montadoria_speaker_requests
    SET ${assignments.join(", ")}
    WHERE id = ?
  `).run(...values);
}

function transitionRequest(requestId, expectedStatus, status, extra = {}) {
  const expected = Array.isArray(expectedStatus) ? expectedStatus : [expectedStatus];
  if (!expected.length || expected.some(value => typeof value !== "string")) return false;

  const allowedFields = new Set(["chat_id", "content", "expires_at"]);
  const entries = Object.entries(extra).filter(([key]) => allowedFields.has(key));
  const assignments = ["status = ?", "updated_at = ?"];
  const values = [status, unixNow()];

  for (const [key, value] of entries) {
    assignments.push(`${key} = ?`);
    values.push(value);
  }

  values.push(Number(requestId), ...expected);
  const placeholders = expected.map(() => "?").join(", ");
  const result = db.prepare(`
    UPDATE montadoria_speaker_requests
    SET ${assignments.join(", ")}
    WHERE id = ? AND status IN (${placeholders})
  `).run(...values);
  return result.changes === 1;
}

async function handleSpeakerCallback(ctx, next) {
  const data = String(ctx.callbackQuery?.data || "");
  if (!data.startsWith("ms:")) return next();

  const userId = String(ctx.from?.id || "");
  const message = ctx.callbackQuery?.message;

  if (!isAuthorized(userId)) {
    await ctx.answerCallbackQuery({ text: courtText("speaker.callback_unauthorized"), show_alert: true });
    return;
  }

  if (!message || message.chat?.type !== "private" || String(message.chat.id) !== userId) {
    await ctx.answerCallbackQuery({ text: courtText("speaker.callback_private_only"), show_alert: true });
    return;
  }

  const parts = data.split(":");
  const action = parts[1];
  const requestId = Number(parts[2]);

  if (!Number.isSafeInteger(requestId) || requestId < 1) {
    await ctx.answerCallbackQuery({ text: courtText("speaker.callback_request_id_invalid"), show_alert: true });
    return;
  }

  expireUserRequests(userId);
  const request = getRequest(requestId, userId);

  if (!request) {
    await ctx.answerCallbackQuery({ text: courtText("speaker.callback_request_expired"), show_alert: true });
    return;
  }

  if (action === "p") {
    if (request.status !== "selecting") {
      await ctx.answerCallbackQuery({ text: courtText("speaker.callback_selection_inactive"), show_alert: true });
      return;
    }

    const page = Number(parts[3]);
    if (!Number.isInteger(page) || page < 0) {
      await ctx.answerCallbackQuery({ text: courtText("speaker.callback_page_invalid"), show_alert: true });
      return;
    }

    const options = listRequestGroups(requestId);
    try {
      await ctx.api.editMessageText(
        message.chat.id,
        message.message_id,
        selectionText(request.mode),
        { reply_markup: groupKeyboard(requestId, options, page) }
      );
      await ctx.answerCallbackQuery();
    } catch (error) {
      console.error("Group speaker page update error:", error);
      await ctx.answerCallbackQuery({ text: courtText("speaker.callback_page_failed"), show_alert: true });
    }
    return;
  }

  if (action === "x") {
    if (request.status !== "selecting") {
      await ctx.answerCallbackQuery({ text: courtText("speaker.callback_cancel_unavailable") });
      return;
    }

    if (!transitionRequest(requestId, "selecting", "cancelled", { content: "", chat_id: null })) {
      await ctx.answerCallbackQuery({ text: courtText("speaker.callback_request_changed"), show_alert: true });
      return;
    }
    db.prepare(
      "DELETE FROM montadoria_speaker_request_groups WHERE request_id = ?"
    ).run(requestId);
    await editCallbackMessage(ctx, courtText("speaker.callback_request_cancelled"));
    await ctx.answerCallbackQuery(courtText("speaker.callback_cancelled"));
    return;
  }

  if (action === "g") {
    if (request.status !== "selecting") {
      await ctx.answerCallbackQuery({ text: courtText("speaker.callback_selection_inactive"), show_alert: true });
      return;
    }

    const optionId = Number(parts[3]);
    if (!Number.isSafeInteger(optionId) || optionId < 1) {
      await ctx.answerCallbackQuery({ text: courtText("speaker.callback_group_option_invalid"), show_alert: true });
      return;
    }

    const option = db.prepare(`
      SELECT id, chat_id, title
      FROM montadoria_speaker_request_groups
      WHERE id = ? AND request_id = ?
      LIMIT 1
    `).get(optionId, requestId);

    if (!option) {
      await ctx.answerCallbackQuery({ text: courtText("speaker.callback_group_not_in_request"), show_alert: true });
      return;
    }

    try {
      await verifyTargetGroup(ctx.api, ctx.me?.id || ctx.botInfo?.id, option.chat_id);
    } catch {
      await ctx.answerCallbackQuery({ text: courtText("speaker.callback_group_access"), show_alert: true });
      return;
    }

    if (request.mode === "short") {
      if (!transitionRequest(requestId, "selecting", "sending", { chat_id: String(option.chat_id) })) {
        await ctx.answerCallbackQuery({ text: courtText("speaker.callback_already_processed"), show_alert: true });
        return;
      }
      try {
        await ctx.api.sendMessage(option.chat_id, request.content);
        updateRequestStatus(requestId, "sent", { content: "" });
        db.prepare(
          "DELETE FROM montadoria_speaker_request_groups WHERE request_id = ?"
        ).run(requestId);
        await editCallbackMessage(ctx, courtText("speaker.callback_short_published", { group: option.title }));
        await ctx.answerCallbackQuery(courtText("speaker.callback_short_published_toast"));
      } catch (error) {
        updateRequestStatus(requestId, "failed", { content: "" });
        await editCallbackMessage(ctx, courtText("speaker.callback_short_failed"));
        await ctx.answerCallbackQuery({ text: courtText("speaker.callback_short_failed_toast"), show_alert: true });
        console.error("Group speaker private short-message error:", error);
      }
      return;
    }

    if (!transitionRequest(requestId, "selecting", "collecting", {
      chat_id: String(option.chat_id),
      expires_at: unixNow() + SPEECH_TTL_SECONDS
    })) {
      await ctx.answerCallbackQuery({ text: courtText("speaker.callback_already_processed"), show_alert: true });
      return;
    }
    db.prepare(
      "DELETE FROM montadoria_speaker_request_groups WHERE request_id = ?"
    ).run(requestId);
    await editCallbackMessage(
      ctx,
      courtText("speaker.callback_speech_group_selected", { group: option.title })
    );
    await ctx.answerCallbackQuery(courtText("speaker.callback_destination_saved"));
    return;
  }

  if (action === "c") {
    if (request.mode !== "speech" || request.status !== "preview") {
      await ctx.answerCallbackQuery({ text: courtText("speaker.callback_draft_cancel_unavailable"), show_alert: true });
      return;
    }

    if (!transitionRequest(requestId, "preview", "cancelled", { content: "", chat_id: null })) {
      await ctx.answerCallbackQuery({ text: courtText("speaker.callback_draft_changed"), show_alert: true });
      return;
    }
    await editCallbackMessage(ctx, courtText("speaker.callback_speech_cancelled"));
    await ctx.answerCallbackQuery(courtText("speaker.callback_speech_cancelled_toast"));
    return;
  }

  if (action === "pub") {
    if (request.mode !== "speech" || request.status !== "preview") {
      await ctx.answerCallbackQuery({ text: courtText("speaker.callback_draft_not_ready"), show_alert: true });
      return;
    }

    try {
      await verifyTargetGroup(ctx.api, ctx.me?.id || ctx.botInfo?.id, request.chat_id);
    } catch {
      await ctx.answerCallbackQuery({ text: courtText("speaker.callback_speech_group_access"), show_alert: true });
      return;
    }

    if (!transitionRequest(requestId, "preview", "sending")) {
      await ctx.answerCallbackQuery({ text: courtText("speaker.callback_draft_processed"), show_alert: true });
      return;
    }
    const chunks = splitTelegramText(request.content);
    let sent = 0;

    try {
      for (const chunk of chunks) {
        await ctx.api.sendMessage(request.chat_id, chunk);
        sent += 1;
      }

      updateRequestStatus(requestId, "sent", { content: "" });
      await editCallbackMessage(
        ctx,
        courtText("speaker.callback_speech_published", { sent })
      );
      await ctx.answerCallbackQuery(courtText("speaker.callback_speech_published_toast"));
    } catch (error) {
      updateRequestStatus(requestId, "failed", { content: "" });
      const detail = sent > 0
        ? courtText("speaker.callback_speech_partial", { sent, total: chunks.length })
        : courtText("speaker.callback_speech_failed");
      await editCallbackMessage(ctx, detail);
      await ctx.answerCallbackQuery({ text: courtText("speaker.callback_publish_incomplete"), show_alert: true });
      console.error("Group speaker speech publish error:", error);
    }
    return;
  }

  await ctx.answerCallbackQuery({ text: courtText("speaker.callback_unknown"), show_alert: true });
}

async function handleSpeakerText(ctx, next) {
  if (!ctx.message?.text || !ctx.from?.id) return next();

  const text = String(ctx.message.text);
  const userId = String(ctx.from.id);

  // A short message sent inside a group: delete the original first, then publish.
  if (isGroup(ctx.chat) && /^بگووو(?:\s|$)/u.test(text)) {
    if (!isAuthorized(userId)) return next();

    const match = text.match(/^بگووو\s+([\s\S]*?)\s*$/u);
    const content = String(match?.[1] || "").trim();
    if (!content) {
      await ctx.reply(courtText("speaker.short_text_missing"));
      return;
    }
    if (content.length > MAX_SHORT_LENGTH) {
      await ctx.reply(courtText("speaker.short_text_too_long"));
      return;
    }

    await handleGroupShortMessage(ctx, content);
    return;
  }

  if (isGroup(ctx.chat) && text === "#ثبت_گروه_سخنگو") {
    if (!isAuthorized(userId)) {
      await ctx.reply(courtText("speaker.group_register_denied"));
      return;
    }

    const botId = ctx.me?.id || ctx.botInfo?.id;
    if (!botId) {
      await ctx.reply(courtText("speaker.bot_id_missing_group"));
      return;
    }

    try {
      const [chat, member] = await Promise.all([
        ctx.api.getChat(ctx.chat.id),
        ctx.api.getChatMember(ctx.chat.id, botId)
      ]);
      if (!isGroup(chat) || !botCanSend(member)) {
        await ctx.reply(courtText("speaker.group_not_available"));
        return;
      }

      db.prepare(`
        INSERT INTO montadoria_speaker_groups
          (chat_id, title, active, member_status, updated_at)
        VALUES (?, ?, 1, ?, ?)
        ON CONFLICT(chat_id) DO UPDATE SET
          title = excluded.title,
          active = 1,
          member_status = excluded.member_status,
          updated_at = excluded.updated_at
      `).run(
        String(chat.id),
        String(chat.title || ctx.chat.title || chat.id),
        String(member.status),
        unixNow()
      );
      await ctx.reply(courtText("speaker.group_registered"));
    } catch (error) {
      console.error("Group speaker group registration error:", error);
      await ctx.reply(courtText("speaker.group_info_failed"));
    }
    return;
  }

  if (!isPrivate(ctx.chat)) return next();

  // A short message sent in the bot's private chat.
  if (/^بگووو(?:\s|$)/u.test(text)) {
    if (!isAuthorized(userId)) {
      await ctx.reply(courtText("speaker.permission_denied"));
      return;
    }

    const match = text.match(/^بگووو\s+([\s\S]*?)\s*$/u);
    const content = String(match?.[1] || "").trim();
    if (!content) {
      await ctx.reply(courtText("speaker.short_text_missing"));
      return;
    }
    if (content.length > MAX_SHORT_LENGTH) {
      await ctx.reply(courtText("speaker.short_text_too_long"));
      return;
    }

    await beginGroupSelection(ctx, "short", content);
    return;
  }

  if (text === "#راهنمای_سخنگو") {
    if (!isAuthorized(userId)) {
      await ctx.reply(courtText("speaker.permission_denied"));
      return;
    }

    await ctx.reply(
      courtText("speaker.help")
    );
    return;
  }

  if (text === "#سخنگو") {
    if (!isAuthorized(userId)) {
      await ctx.reply(courtText("speaker.permission_denied"));
      return;
    }

    expireUserRequests(userId);
    const activeSpeech = db.prepare(`
      SELECT id, status
      FROM montadoria_speaker_requests
      WHERE telegram_id = ? AND mode = 'speech'
        AND status IN ('selecting', 'collecting', 'preview', 'sending')
      ORDER BY id DESC LIMIT 1
    `).get(userId);

    if (activeSpeech) {
      await ctx.reply(
        courtText("speaker.active_speech_exists")
      );
      return;
    }

    await beginGroupSelection(ctx, "speech");
    return;
  }

  if (text === "#لغو_سخنگو") {
    if (!isAuthorized(userId)) {
      await ctx.reply(courtText("speaker.permission_denied"));
      return;
    }

    expireUserRequests(userId);
    const activeSpeech = db.prepare(`
      SELECT id, status
      FROM montadoria_speaker_requests
      WHERE telegram_id = ? AND mode = 'speech'
        AND status IN ('selecting', 'collecting', 'preview')
      ORDER BY id DESC LIMIT 1
    `).get(userId);

    if (!activeSpeech) {
      await ctx.reply(courtText("speaker.no_active_session"));
      return;
    }

    if (!transitionRequest(activeSpeech.id, ["selecting", "collecting", "preview"], "cancelled", { content: "", chat_id: null })) {
      await ctx.reply(courtText("speaker.session_changed"));
      return;
    }
    db.prepare(
      "DELETE FROM montadoria_speaker_request_groups WHERE request_id = ?"
    ).run(activeSpeech.id);
    await ctx.reply(courtText("speaker.session_cancelled"));
    return;
  }

  if (text === "#پایان_سخنگو") {
    if (!isAuthorized(userId)) {
      await ctx.reply(courtText("speaker.permission_denied"));
      return;
    }

    expireUserRequests(userId);
    const speech = db.prepare(`
      SELECT *
      FROM montadoria_speaker_requests
      WHERE telegram_id = ? AND mode = 'speech'
        AND status = 'collecting'
      ORDER BY id DESC LIMIT 1
    `).get(userId);

    if (!speech) {
      await ctx.reply(courtText("speaker.session_not_found"));
      return;
    }

    const content = String(speech.content || "").trim();
    if (!content) {
      await ctx.reply(courtText("speaker.speech_text_missing"));
      return;
    }

    if (!transitionRequest(speech.id, "collecting", "preview", {
      content,
      expires_at: unixNow() + SELECTION_TTL_SECONDS
    })) {
      await ctx.reply(courtText("speaker.speech_state_changed"));
      return;
    }

    const chunks = splitTelegramText(content);
    try {
      for (let index = 0; index < chunks.length; index += 1) {
        await ctx.reply(courtText("speaker.preview_part", { index: index + 1, count: chunks.length, content: chunks[index] }));
      }

      await ctx.reply(
        courtText("speaker.preview_confirmation", { length: content.length, count: chunks.length }),
        {
          reply_markup: {
            inline_keyboard: [[
              { text: courtButton("speaker_confirm_publish"), callback_data: `ms:pub:${speech.id}` },
              { text: courtButton("speaker_cancel_publish"), callback_data: `ms:c:${speech.id}` }
            ]]
          }
        }
      );
    } catch (error) {
      transitionRequest(speech.id, "preview", "collecting", {
        expires_at: unixNow() + SPEECH_TTL_SECONDS
      });
      console.error("Group speaker private preview error:", error);
      await ctx.reply(courtText("speaker.preview_failed"));
    }
    return;
  }

  expireUserRequests(userId);
  const activeSpeech = db.prepare(`
    SELECT *
    FROM montadoria_speaker_requests
    WHERE telegram_id = ? AND mode = 'speech'
      AND status IN ('collecting', 'preview')
    ORDER BY id DESC LIMIT 1
  `).get(userId);

  if (activeSpeech?.status === "collecting") {
    if (text.startsWith("/")) return next();

    const addition = text.trim();
    if (!addition) {
      await ctx.reply(courtText("speaker.empty_addition"));
      return;
    }

    const updatedContent = activeSpeech.content
      ? `${activeSpeech.content}\n\n${addition}`
      : addition;

    if (updatedContent.length > MAX_SPEECH_LENGTH) {
      await ctx.reply(
        courtText("speaker.speech_too_long", { limit: MAX_SPEECH_LENGTH })
      );
      return;
    }

    const appended = db.prepare(`
      UPDATE montadoria_speaker_requests
      SET content = ?, updated_at = ?, expires_at = ?
      WHERE id = ? AND telegram_id = ? AND status = 'collecting'
    `).run(
      updatedContent,
      unixNow(),
      unixNow() + SPEECH_TTL_SECONDS,
      activeSpeech.id,
      userId
    );

    if (appended.changes !== 1) {
      await ctx.reply(courtText("speaker.append_changed"));
      return;
    }

    await ctx.reply(courtText("speaker.append_success", { length: updatedContent.length }));
    return;
  }

  if (activeSpeech?.status === "preview" && !text.startsWith("/")) {
    await ctx.reply(
      courtText("speaker.preview_locked")
    );
    return;
  }

  return next();
}

export function registerGroupSpeaker(bot) {
  // Track actual bot joins/leaves so private group selection stays current.
  bot.on("my_chat_member", async (ctx, next) => {
    const update = ctx.update?.my_chat_member;
    const chat = update?.chat;
    const member = update?.new_chat_member;

    if (isGroup(chat) && member?.status) {
      const active = ["creator", "administrator", "member"].includes(member.status) ||
        (member.status === "restricted" && member.is_member === true);

      db.prepare(`
        INSERT INTO montadoria_speaker_groups
          (chat_id, title, active, member_status, updated_at)
        VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(chat_id) DO UPDATE SET
          title = excluded.title,
          active = excluded.active,
          member_status = excluded.member_status,
          updated_at = excluded.updated_at
      `).run(
        String(chat.id),
        String(chat.title || chat.id),
        active ? 1 : 0,
        String(member.status),
        unixNow()
      );
    }

    return next();
  });

  bot.on("callback_query:data", handleSpeakerCallback);
  bot.on("message:text", handleSpeakerText);
}
