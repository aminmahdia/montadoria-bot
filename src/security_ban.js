
import db from "./database.js";

const OWNER_ID = Number(process.env.OWNER_ID || 0);
const DURATION = 30 * 24 * 60 * 60;
const now = () => Math.floor(Date.now() / 1000);

const owner = ctx =>
  OWNER_ID > 0 && Number(ctx.from?.id) === OWNER_ID;

db.exec(`
CREATE TABLE IF NOT EXISTS montadoria_security_bans (
  telegram_id TEXT PRIMARY KEY,
  username TEXT,
  reason TEXT NOT NULL DEFAULT '',
  created_by TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  until_at INTEGER NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  lifted_at INTEGER
);

CREATE TABLE IF NOT EXISTS montadoria_security_ban_groups (
  telegram_id TEXT NOT NULL,
  chat_id INTEGER NOT NULL,
  applied INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (telegram_id, chat_id)
);
`);

function isExempt(id) {
  try {
    return Boolean(db.prepare(
      "SELECT 1 FROM montadoria_security_exemptions WHERE telegram_id=?"
    ).get(String(id)));
  } catch {
    return false;
  }
}

function getGroups() {
  return db.prepare(`
    SELECT chat_id FROM mandatory_membership_chats WHERE active=1
    UNION
    SELECT chat_id FROM rp_groups WHERE active=1
    UNION
    SELECT chat_id FROM free_chat_groups WHERE active=1
    ORDER BY chat_id
  `).all().map(row => Number(row.chat_id));
}

function getBan(id) {
  return db.prepare(`
    SELECT * FROM montadoria_security_bans
    WHERE telegram_id=? AND active=1
  `).get(String(id));
}

function isCurrentlyBanned(id) {
  return Boolean(getBan(id));
}

async function applyGroupBan(api, id, chatId, untilAt) {
  try {
    await api.banChatMember(chatId, Number(id), {
      until_date: untilAt
    });

    db.prepare(`
      INSERT INTO montadoria_security_ban_groups
        (telegram_id, chat_id, applied, last_error, updated_at)
      VALUES (?, ?, 1, NULL, ?)
      ON CONFLICT(telegram_id, chat_id) DO UPDATE SET
        applied=1, last_error=NULL, updated_at=excluded.updated_at
    `).run(String(id), chatId, now());

    return true;
  } catch (error) {
    db.prepare(`
      INSERT INTO montadoria_security_ban_groups
        (telegram_id, chat_id, applied, last_error, updated_at)
      VALUES (?, ?, 0, ?, ?)
      ON CONFLICT(telegram_id, chat_id) DO UPDATE SET
        applied=0, last_error=excluded.last_error,
        updated_at=excluded.updated_at
    `).run(String(id), chatId, String(error.message || error), now());

    return false;
  }
}

async function applyAllGroupBans(api, id, untilAt) {
  const groups = getGroups();
  let success = 0;

  for (const chatId of groups) {
    if (await applyGroupBan(api, id, chatId, untilAt)) success++;
  }

  return { total: groups.length, success };
}

async function releaseGroupBans(api, id) {
  const rows = db.prepare(`
    SELECT chat_id FROM montadoria_security_ban_groups
    WHERE telegram_id=?
  `).all(String(id));

  let success = 0;

  for (const row of rows) {
    try {
      await api.unbanChatMember(row.chat_id, Number(id), {
        only_if_banned: true
      });

      db.prepare(`
        UPDATE montadoria_security_ban_groups
        SET applied=0, last_error=NULL, updated_at=?
        WHERE telegram_id=? AND chat_id=?
      `).run(now(), String(id), row.chat_id);

      success++;
    } catch (error) {
      db.prepare(`
        UPDATE montadoria_security_ban_groups
        SET last_error=?, updated_at=?
        WHERE telegram_id=? AND chat_id=?
      `).run(
        String(error.message || error),
        now(),
        String(id),
        row.chat_id
      );
    }
  }

  return success === rows.length;
}

async function processExpired(api) {
  const rows = db.prepare(`
    SELECT telegram_id
    FROM montadoria_security_bans
    WHERE active=1 AND until_at<=?
  `).all(now());

  for (const row of rows) {
    const released = await releaseGroupBans(api, row.telegram_id);

    if (released) {
      db.prepare(`
        UPDATE montadoria_security_bans
        SET active=0, lifted_at=?
        WHERE telegram_id=? AND active=1
      `).run(now(), row.telegram_id);
    }
  }
}

async function createBan(ctx, id, reason) {
  const securityControl = db.prepare(`
    SELECT enabled FROM montadoria_security_control WHERE id=1
  `).get();

  if (!securityControl || Number(securityControl.enabled) !== 1) {
    await ctx.reply("سامانه امنیتی هنوز فعال نشده است. ابتدا آزمون مرحله پنجم را اجرا کن.");
    return;
  }

  id = String(id);

  if (!/^\d{5,20}$/.test(id)) {
    await ctx.reply("شناسه واردشده معتبر نیست.");
    return;
  }

  if (Number(id) === OWNER_ID) {
    await ctx.reply("مالک اصلی قابل محرومیت نیست.");
    return;
  }

  if (isExempt(id)) {
    await ctx.reply("این کاربر در فهرست معافیت امنیتی قرار دارد.");
    return;
  }

  const scan = db.prepare(`
    SELECT status, username
    FROM montadoria_security_scan_results
    WHERE telegram_id=?
  `).get(id);

  if (!scan || scan.status !== "violation") {
    await ctx.reply(
      "برای این کاربر تخلف قابل اعمال ثبت نشده است.\n" +
      "ابتدا گزارش امنیتی را بررسی کن."
    );
    return;
  }

  const untilAt = now() + DURATION;

  db.prepare(`
    INSERT INTO montadoria_security_bans
      (telegram_id, username, reason, created_by, created_at, until_at, active, lifted_at)
    VALUES (?, ?, ?, ?, ?, ?, 1, NULL)
    ON CONFLICT(telegram_id) DO UPDATE SET
      username=excluded.username,
      reason=excluded.reason,
      created_by=excluded.created_by,
      created_at=excluded.created_at,
      until_at=excluded.until_at,
      active=1,
      lifted_at=NULL
  `).run(
    id,
    scan.username || null,
    reason || "تخلف امنیتی",
    String(ctx.from.id),
    now(),
    untilAt
  );

  const result = await applyAllGroupBans(ctx.api, id, untilAt);

  await ctx.reply(
    "محرومیت امنیتی ثبت شد.\n\n" +
    `شناسه: ${id}\n` +
    `مدت: ۳۰ روز\n` +
    `پایان: ${new Date(untilAt * 1000).toLocaleString("fa-IR")}\n` +
    `گروه‌های مسدودشده: ${result.success} از ${result.total}\n\n` +
    "محرومیت مرکزی در دیتابیس ثبت شده و حتی در صورت شکست مسدودسازی گروهی، دسترسی کاربر به ربات مسدود می‌ماند."
  );
}

async function liftBan(ctx, id) {
  id = String(id);

  const ban = getBan(id);

  if (!ban) {
    await ctx.reply("محرومیت فعالی برای این شناسه پیدا نشد.");
    return;
  }

  db.prepare(`
    UPDATE montadoria_security_bans
    SET until_at=?
    WHERE telegram_id=? AND active=1
  `).run(now(), id);

  await processExpired(ctx.api);

  const remaining = getBan(id);

  await ctx.reply(
    remaining
      ? "درخواست رفع محرومیت ثبت شد؛ رفع مسدودی گروه‌هایی که خطا داده‌اند دوباره تلاش می‌شود."
      : `محرومیت شناسه ${id} لغو شد.`
  );
}

function formatDate(value) {
  return new Date(Number(value) * 1000).toLocaleString("fa-IR");
}

export function registerSecurityBan(bot) {
  // این middleware باید پیش از ثبت سایر ماژول‌ها اجرا شود.
  bot.use(async (ctx, next) => {
    const memberUpdate = ctx.chatMember;
    const joiningUser = memberUpdate?.new_chat_member?.user;

    // جلوگیری از ورود دوباره کاربر محروم به گروه‌های شناخته‌شده
    if (joiningUser?.id && isCurrentlyBanned(joiningUser.id)) {
      const ban = getBan(joiningUser.id);

      await applyGroupBan(
        ctx.api,
        joiningUser.id,
        ctx.chat.id,
        ban.until_at
      );

      return;
    }

    const id = ctx.from?.id;

    if (!id || id === OWNER_ID) return next();

    const ban = getBan(id);

    if (!ban && isExempt(id)) return next();
    if (!ban) return next();

    if (ctx.callbackQuery) {
      try {
        await ctx.answerCallbackQuery({
          text: "حساب شما به‌طور موقت از مونتادوریا محروم شده است.",
          show_alert: true
        });
      } catch {}
      return;
    }

    if (ctx.msg && ["group", "supergroup"].includes(ctx.chat?.type)) {
      try {
        await ctx.api.deleteMessage(ctx.chat.id, ctx.msg.message_id);
      } catch {}
      return;
    }

    if (ctx.chat?.type === "private") {
      await ctx.reply(
        "دسترسی شما به مونتادوریا به‌طور موقت مسدود است.\n" +
        `پایان محرومیت: ${formatDate(ban.until_at)}`
      );
    }

    return;
  });

  // اعمال خودکار محرومیت‌های منقضی‌شده
  const timer = setInterval(() => {
    processExpired(bot.api).catch(error =>
      console.error("[SECURITY BAN EXPIRY]", error)
    );
  }, 30_000);

  timer.unref?.();

  processExpired(bot.api).catch(error =>
    console.error("[SECURITY BAN STARTUP]", error)
  );

  bot.hears(/^#محرومیت_امنیتی\s+(\d{5,20})(?:\s+([\s\S]{1,200}))?$/u, async ctx => {
    if (!owner(ctx)) {
      await ctx.reply("فقط مالک اصلی اجازه اعمال محرومیت امنیتی را دارد.");
      return;
    }

    await createBan(ctx, ctx.match[1], ctx.match[2] || "");
  });

  bot.hears(/^#رفع_محرومیت_امنیتی\s+(\d{5,20})$/u, async ctx => {
    if (!owner(ctx)) {
      await ctx.reply("فقط مالک اصلی اجازه رفع محرومیت را دارد.");
      return;
    }

    await liftBan(ctx, ctx.match[1]);
  });

  bot.hears(/^#وضعیت_محرومیت_امنیتی\s+(\d{5,20})$/u, async ctx => {
    if (!owner(ctx)) {
      await ctx.reply("فقط مالک اصلی اجازه مشاهده این گزارش را دارد.");
      return;
    }

    const id = ctx.match[1];
    const ban = getBan(id);

    if (!ban) {
      await ctx.reply("برای این شناسه محرومیت فعالی ثبت نشده است.");
      return;
    }

    const remaining = Math.max(0, Number(ban.until_at) - now());

    await ctx.reply(
      `شناسه: ${id}\n` +
      `وضعیت: ${remaining > 0 ? "محروم" : "در انتظار رفع مسدودی گروه‌ها"}\n` +
      `دلیل: ${ban.reason}\n` +
      `شروع: ${formatDate(ban.created_at)}\n` +
      `پایان: ${formatDate(ban.until_at)}\n` +
      `زمان باقی‌مانده: ${Math.ceil(remaining / 86400)} روز`
    );
  });

  bot.hears(/^#فهرست_محرومیت_امنیتی$/u, async ctx => {
    if (!owner(ctx)) {
      await ctx.reply("فقط مالک اصلی اجازه مشاهده فهرست را دارد.");
      return;
    }

    const rows = db.prepare(`
      SELECT telegram_id, username, reason, until_at
      FROM montadoria_security_bans
      WHERE active=1 AND until_at>?
      ORDER BY until_at
    `).all(now());

    if (!rows.length) {
      await ctx.reply("هیچ محرومیت امنیتی فعالی وجود ندارد.");
      return;
    }

    const lines = rows.map((row, i) =>
      `${i + 1}. ${row.telegram_id}` +
      `${row.username ? " (@" + row.username + ")" : ""}\n` +
      `دلیل: ${row.reason}\n` +
      `پایان: ${formatDate(row.until_at)}`
    );

    let chunk = "فهرست محرومان امنیتی:\n\n";

    for (const line of lines) {
      if ((chunk + line + "\n\n").length > 3500) {
        await ctx.reply(chunk);
        chunk = "";
      }
      chunk += line + "\n\n";
    }

    if (chunk.trim()) await ctx.reply(chunk);
  });
}
