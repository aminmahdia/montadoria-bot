import db from "./database.js";

const USERNAME_PATTERN = /^@[A-Za-z0-9_]{5,32}$/;

const SLASH_COMMANDS = new Set([
  "/user",
  "/setrole",
  "/setjob",
  "/setmoney",
  "/setinfmoney",
  "/removeinfmoney",
  "/setbank",
  "/setxp",
  "/testxp",
  "/removexp",
  "/removelevel",
  "/synclevel",
  "/setlevel",
  "/transferowner",
  "/rpidentity",
  "/rpidentityphoto",
  "/rpidentityapprove",
  "/rpraces",
  "/rpraceset",
  "/rpunmute",
  "/rpclear",
  "/rpwarnings"
]);

const TEXT_COMMANDS = [
  "تعیین صاحب دفتر ثبت",
  "افزودن عزل‌کننده",
  "اضافه کردن عزل‌کننده",
  "افزودن عزل کننده",
  "حذف عزل‌کننده",
  "حذف عزل کننده",
  "#محرومیت_امنیتی",
  "#تأیید_محرومیت_امنیتی",
  "#رفع_محرومیت_امنیتی",
  "#وضعیت_محرومیت_امنیتی",
  "#معافیت_امنیتی",
  "#لغو_معافیت_امنیتی",
  "#تأیید_نام_امنیتی",
  "#لغو_تأیید_نام_امنیتی",
  "#پیش‌نمایش_پاکسازی_امنیتی",
  "#تأیید_پاکسازی_امنیتی",
  "#لغو_پاکسازی_امنیتی",
  "#گزارش_پاکسازی_امنیتی",
  "#معاف_از_غذا_و_خواب",
  "#لغو_معافیت_غذا_و_خواب",
  "#آزمون_کاربر_امنیتی"
];

const PIPE_COMMANDS = [
  /^کسر تجربه$/u,
  /^کسر لول$/u,
  /^حذف مهارت$/u,
  /^حذف همه مهارت‌ها$/u,
  /^(?:تأیید|تایید) نام$/u,
  /^حذف نام مجاز$/u,
  /^همگام(?:‌|\s)?سازی\s*(?:لول|level)(?:\s*(?:و|&)\s*(?:xp|تجربه))?$/iu,
  /^افزودن\s+م[اأ]مور\s+ثبت$/u,
  /^حذف\s+م[اأ]مور\s+ثبت$/u,
  /^اعطای مجوز$/u,
  /^لغو مجوز$/u
];

const ASSET_TRANSFERS = new Set([
  "انتقالخودرو",
  "انتقالملک",
  "انتقالکسبوکار"
]);

function findUserByUsername(database, username) {
  const normalized = String(username || "").replace(/^@/, "").toLowerCase();

  if (!USERNAME_PATTERN.test("@" + normalized)) {
    return { error: "فرمت یوزرنیم معتبر نیست." };
  }

  const rows = database.prepare(`
    SELECT telegram_id
    FROM users
    WHERE lower(replace(trim(username), '@', '')) = ?
    LIMIT 2
  `).all(normalized);

  if (rows.length === 0) {
    return {
      error:
        `کاربر @${normalized} در بانک کاربران شناخته نشده است.\n` +
        "ابتدا باید با ربات تعامل کند تا یوزرنیم او ثبت شود."
    };
  }

  if (rows.length !== 1) {
    return {
      error:
        `یوزرنیم @${normalized} به‌صورت یکتا قابل شناسایی نیست؛ ` +
        "هیچ تغییری اعمال نشد."
    };
  }

  return { id: String(rows[0].telegram_id) };
}

function findRepliedUser(ctx, database) {
  const user = ctx.msg?.reply_to_message?.from;

  if (!user || user.is_bot) {
    return {
      error: "برای تعیین کاربر، به پیام خود او ریپلای کن."
    };
  }

  const row = database.prepare(`
    SELECT telegram_id
    FROM users
    WHERE telegram_id = ?
    LIMIT 1
  `).get(Number(user.id));

  if (!row) {
    return {
      error:
        "کاربر ریپلای‌شده در بانک کاربران ثبت نشده است؛ " +
        "ابتدا باید با ربات تعامل کند."
    };
  }

  return { id: String(row.telegram_id) };
}

function resolveTarget(token, ctx, database, allowReply = true) {
  const value = String(token || "").trim();

  if (value.startsWith("@")) {
    return findUserByUsername(database, value);
  }

  if (/^\d{5,20}$/.test(value)) {
    return {
      error:
        "ورود عددی شناسهٔ کاربر دیگر پذیرفته نیست؛ " +
        "از @username یا ریپلای به پیام کاربر استفاده کن."
    };
  }

  if (!value && allowReply) {
    return findRepliedUser(ctx, database);
  }

  return {
    error:
      "هدف مشخص نیست؛ @username کاربر را وارد کن " +
      "یا به پیام خود او ریپلای کن."
  };
}

function rewriteFirstArgument(text, ctx, database, prefix, optional = false) {
  const rest = text.slice(prefix.length).trimStart();
  const match = rest.match(/^(\S+)([\s\S]*)$/u);

  if (!match) {
    if (optional) return { text, changed: false };

    const target = resolveTarget("", ctx, database);
    if (target.error) return target;

    return {
      text: `${prefix} ${target.id}`,
      changed: true
    };
  }

  const token = match[1];
  const tail = match[2] || "";

  if (token.startsWith("@") || /^\d{5,20}$/.test(token)) {
    const target = resolveTarget(token, ctx, database);

    if (target.error) return target;

    return {
      text: `${prefix} ${target.id}${tail}`,
      changed: true
    };
  }

  const replied = ctx.msg?.reply_to_message?.from;

  if (replied && !replied.is_bot) {
    const target = resolveTarget("", ctx, database);

    if (target.error) return target;

    return {
      text: `${prefix} ${target.id} ${rest}`,
      changed: true
    };
  }

  return { text, changed: false };
}

function rewriteSlashCommand(text, ctx, database) {
  const match = text.match(
    /^(\/[A-Za-z0-9_]+(?:@[A-Za-z0-9_]+)?)(?=\s|$)/u
  );

  if (!match) return null;

  const command = match[1].split("@")[0].toLowerCase();

  if (!SLASH_COMMANDS.has(command)) return null;

  return rewriteFirstArgument(
    text,
    ctx,
    database,
    match[1],
    command === "/rpraces"
  );
}

function rewriteTextCommand(text, ctx, database) {
  for (const basePrefix of TEXT_COMMANDS) {
    const prefix = [basePrefix, "/" + basePrefix].find(candidate =>
      text === candidate || text.startsWith(candidate + " ")
    );

    if (!prefix) continue;

    return rewriteFirstArgument(text, ctx, database, prefix);
  }

  return null;
}

function rewritePipeCommand(text, ctx, database) {
  if (!text.includes("|")) return null;

  const fields = text.split("|");
  const command = String(fields[0] || "").trim();

  const isKnownCommand = PIPE_COMMANDS.some(pattern =>
    pattern.test(command)
  );

  const normalizedAction = command
    .replace(/[\s\u200c\u200d_-]/g, "")
    .toLowerCase();

  const isAssetTransfer = ASSET_TRANSFERS.has(normalizedAction);

  if (!isKnownCommand && !isAssetTransfer) return null;

  const targetIndex = isAssetTransfer ? 2 : 1;

  if (fields.length <= targetIndex) {
    return {
      error: "قالب دستور ناقص است؛ یوزرنیم کاربر را با @ وارد کن."
    };
  }

  const token = String(fields[targetIndex] || "").trim();
  const target = resolveTarget(token, ctx, database, false);

  if (target.error) return target;

  fields[targetIndex] = " " + target.id + " ";

  return {
    text: fields.join("|"),
    changed: true
  };
}

function rewriteCombatTarget(text, ctx, database) {
  const match = text.match(
    /^(#حرکت\s+\d+)(?:\s+(\S+))?([\s\S]*)$/u
  );

  if (!match) return null;

  const prefix = match[1];
  const token = match[2] || "";
  const tail = match[3] || "";

  if (token.startsWith("@") || /^\d{5,20}$/.test(token)) {
    const target = resolveTarget(token, ctx, database);

    if (target.error) return target;

    return {
      text: `${prefix} ${target.id}${tail}`,
      changed: true
    };
  }

  const replied = ctx.msg?.reply_to_message?.from;

  if (replied && !replied.is_bot) {
    const target = resolveTarget("", ctx, database);

    if (target.error) return target;

    return {
      text: `${prefix} ${target.id} ${token}${tail}`,
      changed: true
    };
  }

  return { text, changed: false };
}

export function rewriteUserTargetMessage(text, ctx, database = db) {
  const value = String(text || "");

  if (!value.trim()) return { text: value, changed: false };

  const result =
    rewritePipeCommand(value, ctx, database) ||
    rewriteCombatTarget(value, ctx, database) ||
    rewriteSlashCommand(value, ctx, database) ||
    rewriteTextCommand(value, ctx, database);

  return result || { text: value, changed: false };
}

export function registerUserTargetAliases(bot) {
  bot.use(async (ctx, next) => {
    const message = ctx.msg;

    if (!message?.text) {
      return next();
    }

    let result;

    try {
      result = rewriteUserTargetMessage(message.text, ctx);
    } catch (error) {
      console.error("[USER TARGET ALIAS]", error);
      await ctx.reply("خطا در شناسایی یوزرنیم کاربر؛ هیچ تغییری اعمال نشد.");
      return;
    }

    if (result.error) {
      await ctx.reply("❌ " + result.error);
      return;
    }

    if (result.changed) {
      message.text = result.text;
    }

    return next();
  });
}
