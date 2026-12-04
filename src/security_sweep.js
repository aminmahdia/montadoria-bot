
import db from "./database.js";
import { formatTag } from "./setnames.js";

const OWNER_ID = Number(process.env.OWNER_ID || 0);
const now = () => Math.floor(Date.now() / 1000);
const clean = value => String(value ?? "")
  .normalize("NFKC")
  .replace(/[\u200B-\u200F\u202A-\u202E\u2060\uFEFF]/g, "")
  .replace(/[\s\u00A0]+/g, " ")
  .trim();

const displayName = user =>
  [user?.first_name, user?.last_name].filter(Boolean).join(" ").trim();

const isOwner = ctx =>
  OWNER_ID > 0 && Number(ctx.from?.id) === OWNER_ID;

db.exec(`
CREATE TABLE IF NOT EXISTS montadoria_security_exemptions (
  telegram_id TEXT PRIMARY KEY,
  added_by TEXT NOT NULL,
  reason TEXT,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS montadoria_security_identity_baselines (
  telegram_id TEXT PRIMARY KEY,
  baseline_name TEXT NOT NULL,
  expected_tag TEXT NOT NULL,
  confirmed_at INTEGER NOT NULL,
  confirmed_by TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS montadoria_security_scan_results (
  telegram_id TEXT PRIMARY KEY,
  username TEXT,
  display_name TEXT,
  status TEXT NOT NULL,
  reasons TEXT NOT NULL,
  checked_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS montadoria_security_known_users (
  telegram_id TEXT PRIMARY KEY,
  username TEXT,
  display_name TEXT,
  discovered_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
`);

db.prepare(`
INSERT OR IGNORE INTO montadoria_security_known_users
  (telegram_id, username, display_name, discovered_at, updated_at)
SELECT CAST(telegram_id AS TEXT), username, display_name, ?, ?
FROM users
`).run(now(), now());

function isExempt(id) {
  return Boolean(db.prepare(
    "SELECT 1 FROM montadoria_security_exemptions WHERE telegram_id=?"
  ).get(String(id)));
}

function isOwnerApprovedName(id, name) {
  try {
    return Boolean(db.prepare(`
      SELECT 1 FROM observer_allowed_names
      WHERE telegram_id=? AND allowed_name=? COLLATE NOCASE
    `).get(Number(id), clean(name)));
  } catch {
    return false;
  }
}

function saveKnownUser(user) {
  if (!user?.id) return;

  db.prepare(`
    INSERT INTO montadoria_security_known_users
      (telegram_id, username, display_name, discovered_at, updated_at)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(telegram_id) DO UPDATE SET
      username=excluded.username,
      display_name=excluded.display_name,
      updated_at=excluded.updated_at
  `).run(
    String(user.id),
    user.username || null,
    displayName(user),
    now(),
    now()
  );
}

async function fetchTelegramUser(api, id) {
  const targets = db.prepare(`
    SELECT chat_id, title
    FROM mandatory_membership_chats
    WHERE active=1
    ORDER BY chat_id
  `).all();

  if (!targets.length) {
    return {
      user: null,
      memberships: [],
      error: "هیچ مقصد فعالی برای بررسی ثبت نشده است."
    };
  }

  let user = null;
  const memberships = [];

  for (const target of targets) {
    try {
      const member = await api.getChatMember(target.chat_id, Number(id));

      if (member?.user && !user) user = member.user;

      const present =
        member.status === "creator" ||
        member.status === "administrator" ||
        member.status === "member" ||
        (member.status === "restricted" && member.is_member);

      memberships.push({
        title: target.title,
        status: member.status,
        present
      });
    } catch (error) {
      memberships.push({
        title: target.title,
        status: "unknown",
        present: null,
        error: error.message || String(error)
      });
    }
  }

  return {
    user,
    memberships,
    error: user ? null : "اطلاعات کاربر از هیچ مقصدی دریافت نشد."
  };
}

function saveBaseline(id, actualName, expectedTag, confirmedBy) {
  db.prepare(`
    INSERT INTO montadoria_security_identity_baselines
      (telegram_id, baseline_name, expected_tag, confirmed_at, confirmed_by)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(telegram_id) DO UPDATE SET
      baseline_name=excluded.baseline_name,
      expected_tag=excluded.expected_tag,
      confirmed_at=excluded.confirmed_at,
      confirmed_by=excluded.confirmed_by
  `).run(String(id), actualName, expectedTag, now(), String(confirmedBy));
}

async function inspectUser(api, id) {
  id = String(id);

  if (isExempt(id)) {
    return {
      id, status: "exempt",
      reasons: ["معاف از بررسی امنیتی"]
    };
  }

  const fetched = await fetchTelegramUser(api, id);

  if (!fetched.user) {
    return {
      id, status: "unknown",
      reasons: ["اطلاعات تلگرام دریافت نشد: " + fetched.error]
    };
  }

  const user = fetched.user;
  const actualName = displayName(user);
  const username = user.username || null;

  const absentGroups = fetched.memberships.filter(
    item => item.present === false
  );
  const unknownGroups = fetched.memberships.filter(
    item => item.present === null
  );

  const setnameRecord = db.prepare(`
    SELECT latin_name
    FROM montadoria_setnames
    WHERE telegram_id=?
  `).get(Number(id));

  const expectedTag = setnameRecord?.latin_name
    ? formatTag(Number(id))
    : null;
  const baseline = db.prepare(`
    SELECT baseline_name, expected_tag, confirmed_by
    FROM montadoria_security_identity_baselines
    WHERE telegram_id=?
  `).get(id);

  const reasons = [];

  if (absentGroups.length) {
    reasons.push(
      "عضو این مقصدهای اجباری نیست: " +
      absentGroups.map(item => item.title).join("، ")
    );
  }

  if (unknownGroups.length) {
    reasons.push(
      "وضعیت عضویت در این مقصدها نامشخص است: " +
      unknownGroups.map(item => item.title).join("، ")
    );
  }

  let nameStatus = "unknown";

  if (!username) reasons.push("کاربر یوزرنیم ندارد.");

  if (expectedTag && clean(actualName) === clean(expectedTag)) {
    saveBaseline(id, actualName, expectedTag, "automatic-match");
    nameStatus = "matched";
  } else if (isOwnerApprovedName(id, actualName)) {
    nameStatus = "owner-approved";
  } else if (baseline) {
    if (clean(actualName) === clean(baseline.baseline_name)) {
      nameStatus = String(baseline.confirmed_by) === String(OWNER_ID)
        ? "owner-approved"
        : (
          clean(baseline.expected_tag) === clean(expectedTag)
            ? "unchanged"
            : "previous-official-tag"
        );
    } else {
      nameStatus = "changed";
      reasons.push("نام نمایشی با مبنای ثبت‌شده تفاوت دارد.");
    }
  } else {
    nameStatus = "unconfirmed";
    reasons.push("برای این کاربر هنوز مبنای تأییدشدهٔ نام وجود ندارد.");
  }

  let status = "clear";

  if (!username || nameStatus === "changed") {
    status = "violation";
  } else if (nameStatus === "unconfirmed" || nameStatus === "previous-official-tag") {
    status = "review";
  } else if (nameStatus === "owner-approved") {
    status = "approved";
  }

  db.prepare(`
    INSERT INTO montadoria_security_scan_results
      (telegram_id, username, display_name, status, reasons, checked_at)
    VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(telegram_id) DO UPDATE SET
      username=excluded.username,
      display_name=excluded.display_name,
      status=excluded.status,
      reasons=excluded.reasons,
      checked_at=excluded.checked_at
  `).run(id, username, actualName, status, reasons.join("؛ "), now());

  saveKnownUser(user);

  return { id, username, actualName, status, reasons };
}

async function scanAll(api) {
  const rows = db.prepare(`
    SELECT CAST(telegram_id AS TEXT) AS telegram_id FROM users
    UNION
    SELECT CAST(telegram_id AS TEXT) AS telegram_id
    FROM montadoria_security_known_users
    ORDER BY telegram_id
  `).all();

  const results = [];

  for (let i = 0; i < rows.length; i += 3) {
    const batch = rows.slice(i, i + 3);
    const checked = await Promise.all(
      batch.map(row => inspectUser(api, row.telegram_id))
    );
    results.push(...checked);
  }

  return results;
}

function statusLabel(status) {
  return ({
    violation: "تخلف قابل بررسی",
    review: "نیازمند بررسی دستی",
    clear: "بدون تخلف شناسایی‌شده",
    approved: "نام تأییدشده توسط مالک",
    exempt: "معاف",
    unknown: "اطلاعات نامشخص"
  })[status] || status;
}

async function sendReport(ctx, results) {
  const counts = {
    violation: 0, review: 0, clear: 0,
    approved: 0, exempt: 0, unknown: 0
  };

  for (const item of results) {
    counts[item.status] = (counts[item.status] || 0) + 1;
  }

  await ctx.reply(
    "گزارش اسکن امنیتی مونتادوریا\n\n" +
    `کل بررسی‌شده: ${results.length}\n` +
    `تخلف قابل بررسی: ${counts.violation}\n` +
    `نیازمند بررسی دستی: ${counts.review}\n` +
    `بدون تخلف شناسایی‌شده: ${counts.clear}\n` +
    `نام تأییدشده: ${counts.approved}\n` +
    `معاف: ${counts.exempt}\n` +
    `اطلاعات نامشخص: ${counts.unknown}\n\n` +
    "این گزارش به‌تنهایی هیچ محرومیت یا حذف دارایی‌ای اعمال نمی‌کند."
  );
}

export function registerSecuritySweep(bot) {
  bot.on("chat_member", ctx => {
    const user = ctx.chatMember?.new_chat_member?.user;
    if (user) saveKnownUser(user);
  });

  bot.hears(/^#بررسی_امنیتی$/u, async ctx => {
    if (!isOwner(ctx)) {
      await ctx.reply("فقط مالک اصلی اجازه اجرای بررسی امنیتی را دارد.");
      return;
    }

    await ctx.reply("بررسی کاربران شناخته‌شده آغاز شد...");
    const results = await scanAll(ctx.api);
    await sendReport(ctx, results);
  });

  bot.hears(/^#گزارش_امنیتی$/u, async ctx => {
    if (!isOwner(ctx)) {
      await ctx.reply("فقط مالک اصلی اجازه مشاهده گزارش را دارد.");
      return;
    }

    const rows = db.prepare(`
      SELECT telegram_id, username, display_name, status, reasons
      FROM montadoria_security_scan_results
      ORDER BY
        CASE status
          WHEN 'violation' THEN 1
          WHEN 'review' THEN 2
          WHEN 'unknown' THEN 3
          ELSE 4
        END,
        telegram_id
    `).all();

    if (!rows.length) {
      await ctx.reply("هنوز گزارشی ثبت نشده است. ابتدا #بررسی_امنیتی را اجرا کن.");
      return;
    }

    const lines = rows.map(row =>
      `${row.telegram_id} | ${row.username ? "@" + row.username : "بدون یوزرنیم"}\n` +
      `نام: ${row.display_name || "نامشخص"}\n` +
      `وضعیت: ${statusLabel(row.status)}\n` +
      `${row.reasons || ""}`
    );

    let chunk = "گزارش جزئی امنیتی:\n\n";

    for (const line of lines) {
      if ((chunk + line + "\n\n").length > 3500) {
        await ctx.reply(chunk);
        chunk = "";
      }
      chunk += line + "\n\n";
    }

    if (chunk.trim()) await ctx.reply(chunk);
  });

  bot.hears(/^#معافیت_امنیتی\s+(\d{5,20})(?:\s+([\s\S]{1,150}))?$/u, async ctx => {
    if (!isOwner(ctx)) {
      await ctx.reply("فقط مالک اصلی اجازه ثبت معافیت امنیتی را دارد.");
      return;
    }

    const id = ctx.match[1];
    if (String(id) === String(OWNER_ID)) {
      await ctx.reply("مالک اصلی از قبل خارج از محدودیت‌های امنیتی است.");
      return;
    }

    db.prepare(`
      INSERT INTO montadoria_security_exemptions
        (telegram_id, added_by, reason, created_at)
      VALUES (?, ?, ?, ?)
      ON CONFLICT(telegram_id) DO UPDATE SET
        added_by=excluded.added_by,
        reason=excluded.reason,
        created_at=excluded.created_at
    `).run(id, String(ctx.from.id), ctx.match[2] || null, now());

    await ctx.reply(`معافیت امنیتی برای شناسه ${id} ثبت شد.`);
  });

  bot.hears(/^#لغو_معافیت_امنیتی\s+(\d{5,20})$/u, async ctx => {
    if (!isOwner(ctx)) {
      await ctx.reply("فقط مالک اصلی اجازه لغو معافیت را دارد.");
      return;
    }

    const id = ctx.match[1];
    const result = db.prepare(
      "DELETE FROM montadoria_security_exemptions WHERE telegram_id=?"
    ).run(id);

    await ctx.reply(
      result.changes
        ? `معافیت امنیتی شناسه ${id} لغو شد.`
        : `برای شناسه ${id} معافیتی ثبت نشده بود.`
    );
  });

  bot.hears(/^#تأیید_نام_امنیتی\s+(\d{5,20})$/u, async ctx => {
    if (!isOwner(ctx)) {
      await ctx.reply("فقط مالک اصلی اجازه تأیید نام را دارد.");
      return;
    }

    const id = ctx.match[1];

    if (String(id) === String(OWNER_ID)) {
      await ctx.reply("نام مالک اصلی نیازی به ثبت مبنا ندارد.");
      return;
    }

    const fetched = await fetchTelegramUser(ctx.api, id);

    if (!fetched.user) {
      await ctx.reply("اطلاعات این کاربر از تلگرام دریافت نشد؛ هیچ تغییری اعمال نشد.");
      return;
    }

    const actualName = displayName(fetched.user);

    if (!actualName) {
      await ctx.reply("نام نمایشی کاربر خالی است؛ تأیید انجام نشد.");
      return;
    }

    const setnameRecord = db.prepare(`
      SELECT latin_name
      FROM montadoria_setnames
      WHERE telegram_id=?
    `).get(Number(id));

    const expectedTag = setnameRecord?.latin_name
      ? (formatTag(Number(id)) || "")
      : "";

    saveBaseline(id, actualName, expectedTag, String(ctx.from.id));
    saveKnownUser(fetched.user);

    db.prepare(`
      DELETE FROM montadoria_security_scan_results
      WHERE telegram_id=?
    `).run(id);

    await ctx.reply(
      `نام فعلی کاربر ${id} تأیید و به‌عنوان مبنای مجاز ثبت شد.\n` +
      "این تأیید فقط برای نام نمایشی است و نبود یوزرنیم را مجاز نمی‌کند.\n" +
      "برای به‌روزرسانی گزارش، دوباره #بررسی_امنیتی را اجرا کن."
    );
  });

  bot.hears(/^#لغو_تأیید_نام_امنیتی\s+(\d{5,20})$/u, async ctx => {
    if (!isOwner(ctx)) {
      await ctx.reply("فقط مالک اصلی اجازه لغو تأیید نام را دارد.");
      return;
    }

    const id = ctx.match[1];

    const result = db.prepare(`
      DELETE FROM montadoria_security_identity_baselines
      WHERE telegram_id=? AND confirmed_by=?
    `).run(id, String(OWNER_ID));

    if (result.changes) {
      db.prepare(`
        DELETE FROM montadoria_security_scan_results
        WHERE telegram_id=?
      `).run(id);

      await ctx.reply(
        `تأیید دستی نام کاربر ${id} لغو شد.\n` +
        "برای بررسی دوباره، #بررسی_امنیتی را اجرا کن."
      );
    } else {
      await ctx.reply("برای این کاربر تأیید دستیِ ثبت‌شده توسط مالک پیدا نشد.");
    }
  });

  bot.hears(/^#فهرست_معافیت_امنیتی$/u, async ctx => {
    if (!isOwner(ctx)) {
      await ctx.reply("فقط مالک اصلی اجازه مشاهده فهرست را دارد.");
      return;
    }

    const rows = db.prepare(`
      SELECT telegram_id, reason
      FROM montadoria_security_exemptions
      ORDER BY created_at
    `).all();

    await ctx.reply(
      rows.length
        ? "فهرست معافیت‌های امنیتی:\n\n" +
          rows.map((row, i) =>
            `${i + 1}. ${row.telegram_id}${row.reason ? " — " + row.reason : ""}`
          ).join("\n")
        : "فهرست معافیت امنیتی خالی است."
    );
  });
}
