
import db from "./database.js";

const OWNER_ID = Number(process.env.OWNER_ID);
const DAY = 86400;
const now = () => Math.floor(Date.now() / 1000);

db.exec(`
CREATE TABLE IF NOT EXISTS montadoria_security_asset_pending (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  telegram_id TEXT NOT NULL,
  requested_by TEXT NOT NULL,
  counts_json TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS montadoria_security_asset_wipes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  telegram_id TEXT NOT NULL,
  wiped_by TEXT NOT NULL,
  wiped_at INTEGER NOT NULL,
  details_json TEXT NOT NULL
);
`);

const REQUIRED = {
  users: ["telegram_id","money","bank","xp","level","role","job","updated_at"],
  player_inventory: ["telegram_id","item_code","quantity"],
  player_businesses: ["business_id","owner_id","last_income_at","purchased_at"],
  player_cars: ["car_id","owner_id","purchased_at"],
  player_properties: ["property_id","owner_id"],
  black_market_user_licenses: ["telegram_id","license_code","active"],
  training_sessions: ["telegram_id","status"],
  training_reviews: ["telegram_id","status","reviewer_id"],
  training_skills: ["telegram_id","skill","points","sessions"],
  training_reject_wait: ["manager_id"],
  combat_weapon_instances: ["instance_id","weapon_id","owner_id","holder_id","loan_request_id"],
  combat_weapon_requests: ["request_id","instance_id","from_id","to_id","status","reviewed_at"],
  combat_loadouts: ["telegram_id","weapon_instance_id"],
  combat_duels: ["id","challenger_id","opponent_id","status"],
  montadoria_character_stats: ["telegram_id","hp","max_hp","energy","max_energy"]
};

export function inspectSecurityAssetSchema(database = db) {
  const errors = [];
  for (const [table, required] of Object.entries(REQUIRED)) {
    const exists = database.prepare(
      "SELECT 1 FROM sqlite_master WHERE type='table' AND name=?"
    ).get(table);
    if (!exists) {
      errors.push(`جدول ${table} وجود ندارد`);
      continue;
    }
    const columns = database.prepare(`PRAGMA table_info("${table}")`)
      .all().map(x => x.name);
    for (const column of required) {
      if (!columns.includes(column)) {
        errors.push(`ستون ${table}.${column} وجود ندارد`);
      }
    }
  }
  return errors;
}

// منطق مشترک پاک‌سازی سلاح؛ در آزمون مرحله پنج نیز همین تابع اجرا می‌شود.
export function applyWeaponWipe(database, userId, timestamp = now()) {
  const id = String(userId);
  const rows = database.prepare(`
    SELECT instance_id, owner_id, holder_id, loan_request_id
    FROM combat_weapon_instances
    WHERE owner_id=? OR holder_id=?
  `).all(id, id);

  const result = { deleted: 0, returned: 0, transferred: 0 };

  for (const item of rows) {
    const owner = String(item.owner_id);
    const holder = String(item.holder_id);
    const instance = Number(item.instance_id);

    if (owner === id && holder === id) {
      database.prepare(
        "DELETE FROM combat_weapon_instances WHERE instance_id=?"
      ).run(instance);
      database.prepare(
        "DELETE FROM combat_weapon_requests WHERE instance_id=?"
      ).run(instance);
      result.deleted++;
      continue;
    }

    if (holder === id && owner !== id) {
      database.prepare(`
        UPDATE combat_weapon_instances
        SET holder_id=owner_id, loan_request_id=NULL
        WHERE instance_id=?
      `).run(instance);

      if (item.loan_request_id) {
        database.prepare(`
          UPDATE combat_weapon_requests
          SET status='returned', reviewed_at=?
          WHERE request_id=? AND status='accepted'
        `).run(timestamp, Number(item.loan_request_id));
      }
      result.returned++;
      continue;
    }

    if (owner === id && holder !== id) {
      // دارنده فعلی سلاح را از دست نمی‌دهد؛ مالکیت به او منتقل می‌شود.
      database.prepare(`
        UPDATE combat_weapon_instances
        SET owner_id=holder_id, loan_request_id=NULL
        WHERE instance_id=?
      `).run(instance);

      if (item.loan_request_id) {
        database.prepare(`
          UPDATE combat_weapon_requests
          SET status='returned', reviewed_at=?
          WHERE request_id=? AND status='accepted'
        `).run(timestamp, Number(item.loan_request_id));
      }
      result.transferred++;
    }
  }

  database.prepare(
    "DELETE FROM combat_loadouts WHERE telegram_id=?"
  ).run(id);

  database.prepare(`
    DELETE FROM combat_weapon_requests
    WHERE status='pending' AND (from_id=? OR to_id=?)
  `).run(id, id);

  return result;
}

function isExempt(id) {
  return Boolean(db.prepare(
    "SELECT 1 FROM montadoria_security_exemptions WHERE telegram_id=?"
  ).get(String(id)));
}

function getBan(id) {
  return db.prepare(`
    SELECT * FROM montadoria_security_bans
    WHERE telegram_id=? AND active=1 AND until_at>?
  `).get(String(id), now());
}

function validateTarget(id) {
  if (!/^\d{5,20}$/.test(String(id))) return "شناسه معتبر نیست.";
  if (Number(id) === OWNER_ID) return "مالک اصلی قابل پاک‌سازی نیست.";
  if (isExempt(id)) return "این کاربر از پاک‌سازی امنیتی معاف است.";

  const user = db.prepare(
    "SELECT telegram_id FROM users WHERE telegram_id=?"
  ).get(Number(id));
  if (!user) return "کاربر در پایگاه داده پیدا نشد.";

  const scan = db.prepare(`
    SELECT status FROM montadoria_security_scan_results
    WHERE telegram_id=?
  `).get(String(id));
  if (!scan || scan.status !== "violation") {
    return "تخلف تأییدشده‌ای برای این کاربر ثبت نشده است.";
  }
  if (!getBan(id)) return "ابتدا باید محرومیت امنیتی این کاربر فعال شود.";
  return null;
}

function getCounts(id) {
  const q = (sql, ...args) => Number(db.prepare(sql).get(...args)?.n || 0);
  return {
    inventory: q("SELECT COUNT(*) n FROM player_inventory WHERE telegram_id=?", id),
    businesses: q("SELECT COUNT(*) n FROM player_businesses WHERE owner_id=?", id),
    cars: q("SELECT COUNT(*) n FROM player_cars WHERE owner_id=?", id),
    properties: q("SELECT COUNT(*) n FROM player_properties WHERE owner_id=?", id),
    licenses: q("SELECT COUNT(*) n FROM black_market_user_licenses WHERE telegram_id=?", id),
    skills: q("SELECT COUNT(*) n FROM training_skills WHERE telegram_id=?", id),
    weapons_owned: q("SELECT COUNT(*) n FROM combat_weapon_instances WHERE owner_id=?", id),
    weapons_held: q("SELECT COUNT(*) n FROM combat_weapon_instances WHERE holder_id=?", id),
    training_sessions: q("SELECT COUNT(*) n FROM training_sessions WHERE telegram_id=? AND status='active'", id)
  };
}

function wipeUser(id, ownerId) {
  const schemaErrors = inspectSecurityAssetSchema();
  if (schemaErrors.length) {
    throw new Error("ساختار دیتابیس کامل نیست: " + schemaErrors.join("؛ "));
  }

  const details = db.transaction(() => {
    const before = getCounts(id);
    const weapons = applyWeaponWipe(db, id);

    db.prepare("DELETE FROM player_inventory WHERE telegram_id=?").run(id);

    db.prepare(`
      UPDATE player_businesses
      SET owner_id=NULL, last_income_at=0, purchased_at=NULL
      WHERE owner_id=?
    `).run(id);

    db.prepare(`
      UPDATE player_cars
      SET owner_id=NULL, purchased_at=NULL
      WHERE owner_id=?
    `).run(id);

    db.prepare(
      "UPDATE player_properties SET owner_id=NULL WHERE owner_id=?"
    ).run(id);

    db.prepare(
      "DELETE FROM black_market_user_licenses WHERE telegram_id=?"
    ).run(id);

    db.prepare("DELETE FROM training_skills WHERE telegram_id=?").run(id);

    db.prepare(`
      UPDATE training_sessions
      SET status='security_cancelled'
      WHERE telegram_id=? AND status='active'
    `).run(id);

    db.prepare(`
      UPDATE training_reviews
      SET status='security_wiped',
          reviewer_id=CASE WHEN reviewer_id=? THEN NULL ELSE reviewer_id END
      WHERE telegram_id=? OR reviewer_id=?
    `).run(id, id, id);

    db.prepare(
      "DELETE FROM training_reject_wait WHERE manager_id=?"
    ).run(id);

    db.prepare(`
      UPDATE combat_duels
      SET status='cancelled'
      WHERE (challenger_id=? OR opponent_id=?)
        AND status IN ('pending','active')
    `).run(id, id);

    db.prepare(`
      UPDATE montadoria_character_stats
      SET hp=max_hp, energy=max_energy, updated_at=?
      WHERE telegram_id=?
    `).run(now(), id);

    db.prepare(`
      UPDATE users
      SET money=0, bank=0, xp=0, level=1, job=NULL,
          role='user', updated_at=?
      WHERE telegram_id=?
    `).run(new Date().toISOString(), Number(id));

    const record = { before, weapons };
    db.prepare(`
      INSERT INTO montadoria_security_asset_wipes
        (telegram_id,wiped_by,wiped_at,details_json)
      VALUES (?,?,?,?)
    `).run(id, String(ownerId), now(), JSON.stringify(record));

    return record;
  })();

  return details;
}

function digits(value) {
  const map = {
    "۰":"0","۱":"1","۲":"2","۳":"3","۴":"4",
    "۵":"5","۶":"6","۷":"7","۸":"8","۹":"9",
    "٠":"0","١":"1","٢":"2","٣":"3","٤":"4",
    "٥":"5","٦":"6","٧":"7","٨":"8","٩":"9"
  };
  return String(value).replace(/[۰-۹٠-٩]/g, c => map[c]);
}

function isOwner(ctx) {
  return Number(ctx.from?.id) === OWNER_ID && OWNER_ID > 0;
}

export function registerSecurityAssets(bot) {
  bot.hears(/^#پیش‌نمایش_پاکسازی_امنیتی\s+([0-9۰-۹٠-٩]{5,20})$/u, async ctx => {
    if (!isOwner(ctx)) return;
    const id = digits(ctx.match[1]);
    const error = validateTarget(id);
    if (error) return ctx.reply(error);

    const counts = getCounts(id);
    db.prepare(`
      INSERT INTO montadoria_security_asset_pending
        (telegram_id,requested_by,counts_json,created_at,expires_at)
      VALUES (?,?,?,?,?)
    `).run(id, String(ctx.from.id), JSON.stringify(counts), now(), now() + 600);

    return ctx.reply(
      `پیش‌نمایش پاک‌سازی شناسه ${id}\n` +
      `موجودی کالا: ${counts.inventory}\n` +
      `کسب‌وکار: ${counts.businesses}\n` +
      `خودرو: ${counts.cars}\n` +
      `ملک: ${counts.properties}\n` +
      `مجوز بازار سیاه: ${counts.licenses}\n` +
      `مهارت: ${counts.skills}\n` +
      `سلاح‌های مالکیت‌شده: ${counts.weapons_owned}\n` +
      `سلاح‌های در اختیار: ${counts.weapons_held}\n\n` +
      "این پیش‌نمایش ۱۰ دقیقه اعتبار دارد.\n" +
      `برای اجرای پاک‌سازی:\n#تأیید_پاکسازی_امنیتی ${id}`
    );
  });

  bot.hears(/^#تأیید_پاکسازی_امنیتی\s+([0-9۰-۹٠-٩]{5,20})$/u, async ctx => {
    if (!isOwner(ctx)) return;
    const id = digits(ctx.match[1]);
    const error = validateTarget(id);
    if (error) return ctx.reply(error);

    const pending = db.prepare(`
      SELECT * FROM montadoria_security_asset_pending
      WHERE telegram_id=? AND requested_by=? AND expires_at>?
      ORDER BY id DESC LIMIT 1
    `).get(id, String(ctx.from.id), now());

    if (!pending) {
      return ctx.reply("پیش‌نمایش معتبر پیدا نشد؛ دوباره پیش‌نمایش بگیر.");
    }

    try {
      const result = wipeUser(id, ctx.from.id);
      db.prepare(
        "DELETE FROM montadoria_security_asset_pending WHERE telegram_id=?"
      ).run(id);

      return ctx.reply(
        `پاک‌سازی امنیتی شناسه ${id} انجام شد.\n` +
        `سلاح حذف‌شده: ${result.weapons.deleted}\n` +
        `سلاح برگشت‌داده‌شده به مالک: ${result.weapons.returned}\n` +
        `سلاح منتقل‌شده به دارنده فعلی: ${result.weapons.transferred}\n` +
        "گزارش عملیات در پایگاه داده ثبت شد."
      );
    } catch (error) {
      console.error("Security asset wipe failed:", error);
      return ctx.reply("پاک‌سازی انجام نشد؛ هیچ تغییر ناقصی نباید پذیرفته شود. خطا در گزارش سرور ثبت شد.");
    }
  });

  bot.hears(/^#لغو_پاکسازی_امنیتی\s+([0-9۰-۹٠-٩]{5,20})$/u, async ctx => {
    if (!isOwner(ctx)) return;
    const id = digits(ctx.match[1]);
    const result = db.prepare(
      "DELETE FROM montadoria_security_asset_pending WHERE telegram_id=?"
    ).run(id);
    return ctx.reply(result.changes ? "پیش‌نمایش پاک‌سازی لغو شد." : "پیش‌نمایش فعالی پیدا نشد.");
  });

  bot.hears(/^#گزارش_پاکسازی_امنیتی\s+([0-9۰-۹٠-٩]{5,20})$/u, async ctx => {
    if (!isOwner(ctx)) return;
    const id = digits(ctx.match[1]);
    const rows = db.prepare(`
      SELECT wiped_by,wiped_at,details_json
      FROM montadoria_security_asset_wipes
      WHERE telegram_id=? ORDER BY id DESC LIMIT 5
    `).all(id);

    if (!rows.length) return ctx.reply("گزارشی برای این شناسه ثبت نشده است.");

    return ctx.reply(rows.map((r, i) =>
      `${i + 1}) زمان: ${new Date(r.wiped_at * 1000).toLocaleString("fa-IR")}\n` +
      `انجام‌دهنده: ${r.wiped_by}\nجزئیات: ${r.details_json}`
    ).join("\n\n"));
  });
}
