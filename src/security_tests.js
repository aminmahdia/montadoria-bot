
import db from "./database.js";
import Database from "better-sqlite3";
import {
  inspectSecurityAssetSchema,
  applyWeaponWipe,
  applyRegistryAndTaxWipe
} from "./security_assets.js";

const OWNER_ID = Number(process.env.OWNER_ID);
const TEST_WINDOW = 15 * 60;

db.exec(`
CREATE TABLE IF NOT EXISTS montadoria_security_control (
  id INTEGER PRIMARY KEY CHECK(id=1),
  enabled INTEGER NOT NULL DEFAULT 0,
  last_test_at INTEGER,
  last_test_passed INTEGER NOT NULL DEFAULT 0,
  test_report TEXT
);
INSERT OR IGNORE INTO montadoria_security_control
  (id,enabled,last_test_passed) VALUES (1,0,0);
`);

const now = () => Math.floor(Date.now() / 1000);
const isOwner = ctx =>
  Number(ctx.from?.id) === OWNER_ID && OWNER_ID > 0;

function weaponTests() {
  const test = new Database(":memory:");
  test.exec(`
    CREATE TABLE combat_weapon_instances (
      instance_id INTEGER PRIMARY KEY,
      weapon_id INTEGER NOT NULL,
      owner_id TEXT NOT NULL,
      holder_id TEXT NOT NULL,
      loan_request_id INTEGER,
      acquired_at INTEGER NOT NULL
    );
    CREATE TABLE combat_weapon_requests (
      request_id INTEGER PRIMARY KEY,
      instance_id INTEGER NOT NULL,
      from_id TEXT NOT NULL,
      to_id TEXT NOT NULL,
      status TEXT NOT NULL,
      reviewed_at INTEGER
    );
    CREATE TABLE combat_loadouts (
      telegram_id TEXT PRIMARY KEY,
      weapon_id INTEGER NOT NULL DEFAULT 1,
      weapon_instance_id INTEGER
    );
  `);

  test.prepare(`
    INSERT INTO combat_weapon_instances
      VALUES (?,?,?,?,?,?)
  `).run(1, 1, "200", "100", 11, 1); // هدف دارنده امانت است
  test.prepare(`
    INSERT INTO combat_weapon_instances
      VALUES (?,?,?,?,?,?)
  `).run(2, 1, "100", "300", 12, 1); // هدف مالک و دیگری دارنده است
  test.prepare(`
    INSERT INTO combat_weapon_instances
      VALUES (?,?,?,?,?,?)
  `).run(3, 1, "100", "100", null, 1); // سلاح شخصی هدف
  test.prepare(`
    INSERT INTO combat_weapon_instances
      VALUES (?,?,?,?,?,?)
  `).run(4, 1, "400", "400", null, 1); // دارایی نامرتبط

  test.prepare(`
    INSERT INTO combat_weapon_requests VALUES
      (11,1,'200','100','accepted',NULL),
      (12,2,'100','300','accepted',NULL)
  `).run();

  test.prepare(
    "INSERT INTO combat_loadouts VALUES ('100',1,3)"
  ).run();

  const result = applyWeaponWipe(test, "100", 1000);

  const returned = test.prepare(
    "SELECT owner_id,holder_id,loan_request_id FROM combat_weapon_instances WHERE instance_id=1"
  ).get();
  const transferred = test.prepare(
    "SELECT owner_id,holder_id,loan_request_id FROM combat_weapon_instances WHERE instance_id=2"
  ).get();
  const deleted = test.prepare(
    "SELECT 1 FROM combat_weapon_instances WHERE instance_id=3"
  ).get();
  const unrelated = test.prepare(
    "SELECT owner_id,holder_id FROM combat_weapon_instances WHERE instance_id=4"
  ).get();
  const loadout = test.prepare(
    "SELECT 1 FROM combat_loadouts WHERE telegram_id='100'"
  ).get();
  const requestStatuses = test.prepare(
    "SELECT status FROM combat_weapon_requests ORDER BY request_id"
  ).all();

  const passed =
    result.returned === 1 &&
    result.transferred === 1 &&
    result.deleted === 1 &&
    returned.owner_id === "200" &&
    returned.holder_id === "200" &&
    returned.loan_request_id === null &&
    transferred.owner_id === "300" &&
    transferred.holder_id === "300" &&
    transferred.loan_request_id === null &&
    !deleted &&
    unrelated.owner_id === "400" &&
    !loadout &&
    requestStatuses.every(x => x.status === "returned");

  test.close();
  return passed;
}

function rollbackTest() {
  const test = new Database(":memory:");
  test.exec("CREATE TABLE sample (id INTEGER PRIMARY KEY)");
  try {
    test.transaction(() => {
      test.prepare("INSERT INTO sample(id) VALUES (1)").run();
      throw new Error("rollback-check");
    })();
  } catch {}
  const count = test.prepare("SELECT COUNT(*) n FROM sample").get().n;
  test.close();
  return count === 0;
}

function registryTaxTests() {
  const test = new Database(":memory:");

  test.exec(`
    CREATE TABLE montadoria_registry_office (
      slot INTEGER PRIMARY KEY CHECK(slot=1),
      owner_id TEXT NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE montadoria_tax_cycles (
      user_id INTEGER PRIMARY KEY,
      last_at INTEGER NOT NULL DEFAULT 0,
      debt REAL NOT NULL DEFAULT 0
    );

    CREATE TABLE montadoria_tax_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      amount REAL NOT NULL,
      description TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );
  `);

  test.prepare(
    "INSERT INTO montadoria_registry_office VALUES (1,'100',10)"
  ).run();

  test.prepare(
    "INSERT INTO montadoria_tax_cycles VALUES (100,1000,750)"
  ).run();

  test.prepare(
    "INSERT INTO montadoria_tax_cycles VALUES (200,1000,900)"
  ).run();

  test.prepare(
    "INSERT INTO montadoria_tax_logs(user_id,amount,description,created_at) VALUES (100,750,'مالیات',1000)"
  ).run();

  const result = applyRegistryAndTaxWipe(test, "100", 5000000);

  const office = test.prepare(
    "SELECT owner_id FROM montadoria_registry_office WHERE slot=1"
  ).get();

  const targetTax = test.prepare(
    "SELECT debt,last_at FROM montadoria_tax_cycles WHERE user_id=100"
  ).get();

  const otherTax = test.prepare(
    "SELECT debt FROM montadoria_tax_cycles WHERE user_id=200"
  ).get();

  const logs = test.prepare(
    "SELECT COUNT(*) n FROM montadoria_tax_logs WHERE user_id=100"
  ).get().n;

  // دفتر ثبت را به شخص دیگری می‌دهیم؛ پاک‌سازی هدف نباید آن را حذف کند.
  test.prepare(
    "INSERT INTO montadoria_registry_office VALUES (1,'200',20)"
  ).run();

  applyRegistryAndTaxWipe(test, "100", 6000000);

  const otherOffice = test.prepare(
    "SELECT owner_id FROM montadoria_registry_office WHERE slot=1"
  ).get();

  const passed =
    result.officeReleased === 1 &&
    result.taxCyclesReset === 1 &&
    !office &&
    Number(targetTax.debt) === 0 &&
    Number(targetTax.last_at) === 5000000 &&
    Number(otherTax.debt) === 900 &&
    logs === 1 &&
    otherOffice?.owner_id === "200";

  test.close();
  return passed;
}

function requiredSecurityTables() {
  const names = [
    "montadoria_security_exemptions",
    "montadoria_security_scan_results",
    "montadoria_security_bans",
    "montadoria_security_ban_groups",
    "montadoria_security_ban_pending",
    "montadoria_security_asset_pending",
    "montadoria_security_asset_wipes"
  ];
  const missing = [];
  for (const name of names) {
    const exists = db.prepare(
      "SELECT 1 FROM sqlite_master WHERE type='table' AND name=?"
    ).get(name);
    if (!exists) missing.push(name);
  }
  return missing;
}

function runTests() {
  const errors = inspectSecurityAssetSchema();
  const missing = requiredSecurityTables();
  const weapon = weaponTests();
  const rollback = rollbackTest();
  const registryTax = registryTaxTests();

  if (missing.length) {
    errors.push("جداول امنیتی ناقص: " + missing.join("، "));
  }
  if (!weapon) errors.push("آزمون منطق سلاح امانتی ناموفق بود.");
  if (!rollback) errors.push("آزمون بازگشت تراکنش ناموفق بود.");
  if (!registryTax) errors.push("آزمون دفتر ثبت و بدهی مالیاتی ناموفق بود.");

  const report = {
    passed: errors.length === 0,
    checked_at: now(),
    schema_errors: errors,
    weapon_loan_test: weapon,
    transaction_rollback_test: rollback,
    registry_tax_wipe_test: registryTax
  };

  db.prepare(`
    UPDATE montadoria_security_control
    SET last_test_at=?, last_test_passed=?, test_report=?
    WHERE id=1
  `).run(report.checked_at, report.passed ? 1 : 0, JSON.stringify(report));

  return report;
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

export function registerSecurityTests(bot) {
  bot.hears(/^#آزمون_امنیتی$/u, async ctx => {
    if (!isOwner(ctx)) return;
    const report = runTests();

    if (report.passed) {
      return ctx.reply(
        "آزمون سامانه امنیتی موفق بود.\n" +
        "ساختار جداول: تأیید\n" +
        "بازگشت سلاح امانتی: تأیید\n" +
        "حفظ سلاح دارنده: تأیید\n" +
        "بازگشت تراکنش در خطا: تأیید\n" +
        "آزادسازی دفتر ثبت مرکزی: تأیید\n" +
        "صفرشدن بدهی و حفظ سوابق مالیاتی: تأیید\n\n" +
        "سامانه هنوز فعال نشده است. برای فعال‌سازی دستور جداگانه لازم است."
      );
    }

    return ctx.reply(
      "آزمون سامانه امنیتی ناموفق بود:\n\n" +
      report.schema_errors.map(x => "• " + x).join("\n")
    );
  });

  bot.hears(/^#آزمون_کاربر_امنیتی\s+([0-9۰-۹٠-٩]{5,20})$/u, async ctx => {
    if (!isOwner(ctx)) return;
    const id = digits(ctx.match[1]);
    const user = db.prepare(
      "SELECT telegram_id FROM users WHERE telegram_id=?"
    ).get(Number(id));
    const scan = db.prepare(`
      SELECT status,username FROM montadoria_security_scan_results
      WHERE telegram_id=?
    `).get(id);
    const exempt = db.prepare(
      "SELECT 1 FROM montadoria_security_exemptions WHERE telegram_id=?"
    ).get(id);
    const ban = db.prepare(`
      SELECT until_at FROM montadoria_security_bans
      WHERE telegram_id=? AND active=1 AND until_at>?
    `).get(id, now());

    const lines = [
      `شناسه: ${id}`,
      `وجود در پایگاه داده: ${user ? "بله" : "خیر"}`,
      `وضعیت بررسی: ${scan?.status || "بررسی‌نشده"}`,
      `نام کاربری: ${scan?.username ? "@" + scan.username : "ندارد"}`,
      `معافیت امنیتی: ${exempt ? "بله" : "خیر"}`,
      `محرومیت فعال: ${ban ? "بله" : "خیر"}`
    ];

    const ready = Boolean(
      user && scan?.status === "violation" && !exempt &&
      Number(id) !== OWNER_ID
    );
    lines.push("", ready
      ? "نتیجه: کاربر از نظر شرایط اولیه واجد بررسی محرومیت است."
      : "نتیجه: شرایط اولیه محرومیت کامل نیست.");

    return ctx.reply(lines.join("\n"));
  });

  bot.hears(/^#فعال‌سازی_امنیتی$/u, async ctx => {
    if (!isOwner(ctx)) return;
    const control = db.prepare(
      "SELECT * FROM montadoria_security_control WHERE id=1"
    ).get();

    if (
      !control ||
      Number(control.last_test_passed) !== 1 ||
      !control.last_test_at ||
      now() - Number(control.last_test_at) > 15 * 60
    ) {
      return ctx.reply("فعال‌سازی مجاز نیست؛ ابتدا #آزمون_امنیتی را اجرا کن و نتیجه موفق بگیر.");
    }

    db.prepare(
      "UPDATE montadoria_security_control SET enabled=1 WHERE id=1"
    ).run();

    return ctx.reply(
      "سامانه محرومیت امنیتی فعال شد.\n" +
      "از این پس محروم‌سازی فقط برای تخلف ثبت‌شده و کاربر غیرمعاف انجام می‌شود."
    );
  });

  bot.hears(/^#غیرفعال‌سازی_امنیتی$/u, async ctx => {
    if (!isOwner(ctx)) return;
    db.prepare(
      "UPDATE montadoria_security_control SET enabled=0 WHERE id=1"
    ).run();
    return ctx.reply("ثبت محرومیت‌های امنیتی جدید غیرفعال شد. محرومیت‌های فعال قبلی همچنان برقرار می‌مانند.");
  });

  bot.hears(/^#وضعیت_سامانه_امنیتی$/u, async ctx => {
    if (!isOwner(ctx)) return;
    const row = db.prepare(
      "SELECT * FROM montadoria_security_control WHERE id=1"
    ).get();
    const report = row?.test_report
      ? JSON.parse(row.test_report)
      : null;

    return ctx.reply(
      `وضعیت سامانه: ${row?.enabled ? "فعال" : "غیرفعال"}\n` +
      `آخرین آزمون: ${row?.last_test_at ? new Date(row.last_test_at * 1000).toLocaleString("fa-IR") : "ندارد"}\n` +
      `نتیجه آخرین آزمون: ${row?.last_test_passed ? "موفق" : "ناموفق یا اجرا‌نشده"}\n` +
      `خطاهای ثبت‌شده: ${report?.schema_errors?.length ?? "نامشخص"}`
    );
  });
}
