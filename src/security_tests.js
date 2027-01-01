
import db from "./database.js";
import Database from "better-sqlite3";
import {
  inspectSecurityAssetSchema,
  applyWeaponWipe,
  applyRegistryAndTaxWipe,
  wipeUser
} from "./security_assets.js";
import {
  applyGroupBan,
  releaseGroupBans,
  inspectGroupBanPermissions
} from "./security_ban.js";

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


function fullWipeTests() {
  const test = new Database(":memory:");
  try {
    test.exec(`
      CREATE TABLE users (
        telegram_id INTEGER PRIMARY KEY, money INTEGER, infinite_money INTEGER,
        bank INTEGER, xp INTEGER, level INTEGER, role TEXT, job TEXT, updated_at TEXT
      );
      CREATE TABLE montadoria_registry_agents (telegram_id TEXT);
      CREATE TABLE montadoria_registry_office (
        slot INTEGER PRIMARY KEY, owner_id TEXT NOT NULL, updated_at INTEGER NOT NULL
      );
      CREATE TABLE montadoria_registry_trade_requests (
        request_id INTEGER PRIMARY KEY, requester_id TEXT, target_id TEXT,
        action TEXT, amount INTEGER, command_text TEXT, status TEXT,
        rejection_reason TEXT, created_at INTEGER, expires_at INTEGER,
        reviewed_by TEXT, reviewed_at INTEGER
      );
      CREATE TABLE user_salary_claims (telegram_id TEXT, last_claim_at INTEGER);
      CREATE TABLE montadoria_tax_cycles (user_id INTEGER PRIMARY KEY, last_at INTEGER, debt REAL);
      CREATE TABLE player_inventory (telegram_id TEXT, item_code TEXT, quantity INTEGER);
      CREATE TABLE player_businesses (
        business_id INTEGER PRIMARY KEY, owner_id TEXT, last_income_at INTEGER, purchased_at INTEGER
      );
      CREATE TABLE player_cars (car_id INTEGER PRIMARY KEY, owner_id TEXT, purchased_at INTEGER);
      CREATE TABLE player_properties (property_id INTEGER PRIMARY KEY, owner_id TEXT);
      CREATE TABLE black_market_user_licenses (telegram_id TEXT, license_code TEXT, active INTEGER);
      CREATE TABLE training_sessions (id INTEGER PRIMARY KEY, telegram_id TEXT, status TEXT);
      CREATE TABLE training_reviews (
        id INTEGER PRIMARY KEY, telegram_id TEXT, status TEXT, reviewer_id TEXT
      );
      CREATE TABLE training_skills (
        telegram_id TEXT, skill TEXT, points INTEGER, sessions INTEGER
      );
      CREATE TABLE training_reject_wait (manager_id TEXT);
      CREATE TABLE combat_weapon_instances (
        instance_id INTEGER PRIMARY KEY, weapon_id INTEGER, owner_id TEXT,
        holder_id TEXT, loan_request_id INTEGER
      );
      CREATE TABLE combat_weapon_requests (
        request_id INTEGER PRIMARY KEY, instance_id INTEGER, from_id TEXT,
        to_id TEXT, status TEXT, reviewed_at INTEGER
      );
      CREATE TABLE combat_loadouts (telegram_id TEXT, weapon_instance_id INTEGER);
      CREATE TABLE combat_duels (
        id INTEGER PRIMARY KEY, challenger_id TEXT, opponent_id TEXT, status TEXT
      );
      CREATE TABLE montadoria_character_stats (
        telegram_id TEXT PRIMARY KEY, hp INTEGER, max_hp INTEGER,
        energy INTEGER, max_energy INTEGER, updated_at INTEGER
      );
      CREATE TABLE montadoria_tax_logs (
        id INTEGER PRIMARY KEY, user_id INTEGER, amount REAL
      );
      CREATE TABLE montadoria_security_asset_wipes (
        id INTEGER PRIMARY KEY AUTOINCREMENT, telegram_id TEXT,
        wiped_by TEXT, wiped_at INTEGER, details_json TEXT
      );
    `);

    test.prepare(`INSERT INTO users VALUES
      (100,500,1,700,80,5,'admin','smith','old'),
      (200,900,0,300,40,2,'user','farmer','old')`).run();

    test.prepare("INSERT INTO montadoria_registry_agents VALUES ('100'),('200')").run();
    test.prepare("INSERT INTO montadoria_registry_office VALUES (1,'100',10)").run();
    test.prepare(`INSERT INTO montadoria_registry_trade_requests VALUES
      (1,'100','200','buy',10,'cmd','pending',NULL,1,9999999999,NULL,NULL),
      (2,'200','200','buy',10,'cmd','pending',NULL,1,9999999999,NULL,NULL)`).run();

    test.prepare("INSERT INTO user_salary_claims VALUES ('100',1),('200',1)").run();
    test.prepare("INSERT INTO montadoria_tax_cycles VALUES (100,10,500),(200,10,900)").run();
    test.prepare("INSERT INTO montadoria_tax_logs VALUES (1,100,500)").run();
    test.prepare("INSERT INTO player_inventory VALUES ('100','ore',5),('200','wood',8)").run();
    test.prepare("INSERT INTO player_businesses VALUES (1,'100',20,30),(2,'200',40,50)").run();
    test.prepare("INSERT INTO player_cars VALUES (1,'100',30),(2,'200',40)").run();
    test.prepare("INSERT INTO player_properties VALUES (1,'100'),(2,'200')").run();
    test.prepare("INSERT INTO black_market_user_licenses VALUES ('100','x',1),('200','y',1)").run();
    test.prepare("INSERT INTO training_sessions VALUES (1,'100','active'),(2,'200','active')").run();
    test.prepare("INSERT INTO training_reviews VALUES (1,'100','approved','200'),(2,'200','approved','100')").run();
    test.prepare("INSERT INTO training_skills VALUES ('100','sword',5,2),('200','archery',7,3)").run();
    test.prepare("INSERT INTO training_reject_wait VALUES ('100'),('200')").run();

    test.prepare("INSERT INTO combat_weapon_instances VALUES (1,1,'200','100',11)").run();
    test.prepare("INSERT INTO combat_weapon_instances VALUES (2,1,'100','300',12)").run();
    test.prepare("INSERT INTO combat_weapon_instances VALUES (3,1,'100','100',NULL)").run();
    test.prepare("INSERT INTO combat_weapon_instances VALUES (4,1,'400','400',NULL)").run();
    test.prepare(`INSERT INTO combat_weapon_requests VALUES
      (11,1,'200','100','accepted',NULL),(12,2,'100','300','accepted',NULL)`).run();
    test.prepare("INSERT INTO combat_loadouts VALUES ('100',3),('200',4)").run();
    test.prepare(`INSERT INTO combat_duels VALUES
      (1,'100','200','active'),(2,'200','300','completed')`).run();
    test.prepare("INSERT INTO montadoria_character_stats VALUES ('100',10,100,5,80,1)").run();

    const schema = inspectSecurityAssetSchema(test);
    if (schema.length) throw new Error("ساختار fixture: " + schema.join("، "));

    const result = wipeUser("100", "999", test);
    const target = test.prepare("SELECT * FROM users WHERE telegram_id=100").get();
    const other = test.prepare("SELECT * FROM users WHERE telegram_id=200").get();
    const returned = test.prepare("SELECT * FROM combat_weapon_instances WHERE instance_id=1").get();
    const transferred = test.prepare("SELECT * FROM combat_weapon_instances WHERE instance_id=2").get();
    const selfWeapon = test.prepare("SELECT 1 FROM combat_weapon_instances WHERE instance_id=3").get();
    const unrelatedWeapon = test.prepare("SELECT * FROM combat_weapon_instances WHERE instance_id=4").get();
    const trade1 = test.prepare("SELECT status,rejection_reason FROM montadoria_registry_trade_requests WHERE request_id=1").get();
    const trade2 = test.prepare("SELECT status FROM montadoria_registry_trade_requests WHERE request_id=2").get();
    const stats = test.prepare("SELECT hp,energy FROM montadoria_character_stats WHERE telegram_id='100'").get();
    const review = test.prepare("SELECT status,reviewer_id FROM training_reviews WHERE id=2").get();

    const checks = [
      target.money === 0 && target.bank === 0 && target.xp === 0 && target.level === 1,
      other.money === 900 && other.bank === 300 && other.xp === 40,
      test.prepare("SELECT COUNT(*) n FROM player_inventory WHERE telegram_id='100'").get().n === 0,
      test.prepare("SELECT COUNT(*) n FROM player_inventory WHERE telegram_id='200'").get().n === 1,
      test.prepare("SELECT owner_id FROM player_businesses WHERE business_id=1").get().owner_id === null,
      test.prepare("SELECT owner_id FROM player_businesses WHERE business_id=2").get().owner_id === '200',
      test.prepare("SELECT owner_id FROM player_cars WHERE car_id=1").get().owner_id === null,
      test.prepare("SELECT owner_id FROM player_properties WHERE property_id=1").get().owner_id === null,
      test.prepare("SELECT COUNT(*) n FROM black_market_user_licenses WHERE telegram_id='100'").get().n === 0,
      test.prepare("SELECT COUNT(*) n FROM training_skills WHERE telegram_id='100'").get().n === 0,
      test.prepare("SELECT status FROM training_sessions WHERE id=1").get().status === 'security_cancelled',
      test.prepare("SELECT status FROM training_sessions WHERE id=2").get().status === 'active',
      review.status === 'security_wiped' && review.reviewer_id === null,
      test.prepare("SELECT COUNT(*) n FROM training_reject_wait WHERE manager_id='100'").get().n === 0,
      trade1.status === 'security_cancelled' && Boolean(trade1.rejection_reason),
      trade2.status === 'pending',
      test.prepare("SELECT COUNT(*) n FROM montadoria_registry_agents WHERE telegram_id='100'").get().n === 0,
      test.prepare("SELECT COUNT(*) n FROM user_salary_claims WHERE telegram_id='100'").get().n === 0,
      Number(test.prepare("SELECT debt FROM montadoria_tax_cycles WHERE user_id=100").get().debt) === 0,
      Number(test.prepare("SELECT debt FROM montadoria_tax_cycles WHERE user_id=200").get().debt) === 900,
      test.prepare("SELECT COUNT(*) n FROM montadoria_tax_logs WHERE user_id=100").get().n === 1,
      !test.prepare("SELECT 1 FROM montadoria_registry_office WHERE owner_id='100'").get(),
      returned.owner_id === '200' && returned.holder_id === '200',
      transferred.owner_id === '300' && transferred.holder_id === '300',
      !selfWeapon,
      unrelatedWeapon.owner_id === '400' && unrelatedWeapon.holder_id === '400',
      test.prepare("SELECT COUNT(*) n FROM combat_loadouts WHERE telegram_id='100'").get().n === 0,
      test.prepare("SELECT status FROM combat_duels WHERE id=1").get().status === 'cancelled',
      test.prepare("SELECT status FROM combat_duels WHERE id=2").get().status === 'completed',
      stats.hp === 100 && stats.energy === 80,
      test.prepare("SELECT COUNT(*) n FROM montadoria_security_asset_wipes WHERE telegram_id='100'").get().n === 1
    ];

    if (checks.some(x => !x)) throw new Error("حداقل یکی از کنترل‌های پاک‌سازی کامل ناموفق بود.");

    test.exec(`
      CREATE TRIGGER force_wipe_rollback
      BEFORE INSERT ON montadoria_security_asset_wipes
      BEGIN SELECT RAISE(ABORT, 'forced rollback test'); END;
    `);
    let failed = false;
    try { wipeUser("200", "999", test); } catch { failed = true; }

    const rollbackUser = test.prepare("SELECT money FROM users WHERE telegram_id=200").get();
    const rollbackInventory = test.prepare("SELECT COUNT(*) n FROM player_inventory WHERE telegram_id='200'").get().n;

    if (!failed || rollbackUser.money !== 900 || rollbackInventory !== 1) {
      throw new Error("بازگشت کامل تراکنش پاک‌سازی در خطا ناموفق بود.");
    }
    return true;
  } finally {
    test.close();
  }
}


async function groupBanPermissionPreflightTests() {
  const groups = [-100111, -100222];

  const apiAllowed = {
    async getMe() { return { id: 999 }; },
    async getChatMember(chatId, userId) {
      if (userId !== 999) throw new Error("wrong_bot_id");
      return chatId === groups[0]
        ? { status: "creator" }
        : { status: "administrator", can_restrict_members: true };
    }
  };

  const allowed = await inspectGroupBanPermissions(apiAllowed, groups);
  if (!allowed.ok || allowed.total !== 2) {
    throw new Error("دسترسی معتبر همه گروه‌ها تأیید نشد.");
  }

  const apiDenied = {
    async getMe() { return { id: 999 }; },
    async getChatMember(chatId) {
      return chatId === groups[0]
        ? { status: "administrator", can_restrict_members: true }
        : { status: "administrator", can_restrict_members: false };
    }
  };

  const denied = await inspectGroupBanPermissions(apiDenied, groups);
  if (denied.ok || denied.results.filter(item => !item.allowed).length !== 1) {
    throw new Error("نبود مجوز در یک گروه به‌درستی مانع تأیید نشد.");
  }

  const apiError = {
    async getMe() { return { id: 999 }; },
    async getChatMember() { throw new Error("simulated_api_error"); }
  };

  const failed = await inspectGroupBanPermissions(apiError, groups);
  if (failed.ok || failed.results.some(item => item.allowed)) {
    throw new Error("خطای API به‌عنوان دسترسی معتبر پذیرفته شد.");
  }

  const empty = await inspectGroupBanPermissions(apiAllowed, []);
  if (empty.ok || empty.total !== 0) {
    throw new Error("فهرست خالی گروه‌ها نباید مجاز تلقی شود.");
  }

  return true;
}

async function groupBanPersistenceTests() {
  const test = new Database(":memory:");
  try {
    test.exec(`
      CREATE TABLE montadoria_security_ban_groups (
        telegram_id TEXT NOT NULL,
        chat_id INTEGER NOT NULL,
        applied INTEGER NOT NULL DEFAULT 0,
        last_error TEXT,
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (telegram_id, chat_id)
      );
    `);

    let banCalls = 0;
    let unbanCalls = 0;

    const api = {
      async banChatMember() {
        banCalls++;
        if (banCalls === 2) throw new Error("simulated_retry_failure");
        return true;
      },
      async unbanChatMember() {
        unbanCalls++;
        return true;
      }
    };

    const first = await applyGroupBan(api, "100", -100123, now() + 3600, test);
    const second = await applyGroupBan(api, "100", -100123, now() + 3600, test);

    const afterRetry = test.prepare(`
      SELECT applied, last_error
      FROM montadoria_security_ban_groups
      WHERE telegram_id='100' AND chat_id=-100123
    `).get();

    if (!first || second || afterRetry.applied !== 1 || !afterRetry.last_error) {
      throw new Error("ثبت موفقیت قبلی پس از خطای تلاش مجدد حفظ نشد.");
    }

    const released = await releaseGroupBans(api, "100", test);
    const afterRelease = test.prepare(`
      SELECT applied, last_error
      FROM montadoria_security_ban_groups
      WHERE telegram_id='100' AND chat_id=-100123
    `).get();

    if (!released || unbanCalls !== 1 || afterRelease.applied !== 0 ||
        afterRelease.last_error !== null) {
      throw new Error("رفع مسدودی گروه ثبت‌شده ناموفق بود.");
    }

    return true;
  } finally {
    test.close();
  }
}

function requiredSecurityTables(database = db) {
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
    const exists = database.prepare(
      "SELECT 1 FROM sqlite_master WHERE type='table' AND name=?"
    ).get(name);
    if (!exists) missing.push(name);
  }
  return missing;
}

async function runTests({ checkDatabaseSchema = true, persist = true } = {}) {
  const errors = checkDatabaseSchema ? inspectSecurityAssetSchema(db) : [];
  const missing = checkDatabaseSchema ? requiredSecurityTables(db) : [];
  const weapon = weaponTests();
  const rollback = rollbackTest();
  const registryTax = registryTaxTests();
  let groupBanPersistence = false;
  try {
    groupBanPersistence = await groupBanPersistenceTests();
  } catch (error) {
    errors.push("آزمون ثبت و رفع محرومیت گروهی: " + error.message);
  }

  let groupBanPermissionPreflight = false;
  try {
    groupBanPermissionPreflight = await groupBanPermissionPreflightTests();
  } catch (error) {
    errors.push("آزمون پیش‌بررسی مجوز گروه‌ها: " + error.message);
  }
  let fullWipe = false;
  try {
    fullWipe = fullWipeTests();
  } catch (error) {
    errors.push("آزمون پاک‌سازی کامل: " + error.message);
  }

  if (missing.length) {
    errors.push("جداول امنیتی ناقص: " + missing.join("، "));
  }
  if (!weapon) errors.push("آزمون منطق سلاح امانتی ناموفق بود.");
  if (!rollback) errors.push("آزمون بازگشت تراکنش ناموفق بود.");
  if (!registryTax) errors.push("آزمون دفتر ثبت و بدهی مالیاتی ناموفق بود.");
  if (!groupBanPersistence) errors.push("آزمون ثبت و رفع محرومیت گروهی ناموفق بود.");
  if (!groupBanPermissionPreflight) errors.push("آزمون پیش‌بررسی مجوز گروه‌ها ناموفق بود.");
  if (!fullWipe) errors.push("آزمون کامل پاک‌سازی دارایی‌ها ناموفق بود.");

  const report = {
    passed: errors.length === 0,
    checked_at: now(),
    schema_errors: errors,
    weapon_loan_test: weapon,
    transaction_rollback_test: rollback,
    registry_tax_wipe_test: registryTax,
    group_ban_persistence_test: groupBanPersistence,
    group_ban_permission_preflight_test: groupBanPermissionPreflight,
    full_asset_wipe_test: fullWipe
  };

  if (persist) {
    db.prepare(`
      UPDATE montadoria_security_control
      SET last_test_at=?, last_test_passed=?, test_report=?
      WHERE id=1
    `).run(report.checked_at, report.passed ? 1 : 0, JSON.stringify(report));
  }

  return report;
}

export async function runSecurityTests() {
  return runTests({
    checkDatabaseSchema: false,
    persist: false
  });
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
    const report = await runTests();

    if (report.passed) {
      return ctx.reply(
        "آزمون سامانه امنیتی موفق بود.\n" +
        "ساختار جداول: تأیید\n" +
        "بازگشت سلاح امانتی: تأیید\n" +
        "حفظ سلاح دارنده: تأیید\n" +
        "بازگشت تراکنش در خطا: تأیید\n" +
        "آزادسازی دفتر ثبت مرکزی: تأیید\n" +
        "صفرشدن بدهی و حفظ سوابق مالیاتی: تأیید\n" +
        "ثبت و رفع محرومیت گروهی: تأیید\n" +
        "پاک‌سازی کامل دارایی‌ها: تأیید\n\n" +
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
