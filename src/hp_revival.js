
import fs from "node:fs";
import Database from "better-sqlite3";
import db from "./database.js";

const OWNER_ID = Number(process.env.OWNER_ID);
const DB_PATH = db.name;

function isOwner(ctx) {
  return OWNER_ID > 0 && Number(ctx.from?.id) === OWNER_ID;
}

export function registerHpRevival(bot) {
  bot.hears(/^#احیای_سلامتی$/u, async ctx => {
    if (!isOwner(ctx)) return;

    let backupPath = "";

    try {
      if (!DB_PATH || DB_PATH === ":memory:" || !fs.existsSync(DB_PATH)) {
        throw new Error("مسیر دیتابیس اصلی تأیید نشد.");
      }

      const table = db.prepare(
        "SELECT name FROM sqlite_master WHERE type='table' AND name=?"
      ).get("montadoria_character_stats");

      if (!table) throw new Error("جدول شخصیت‌ها پیدا نشد.");

      const columns = db.prepare(
        "PRAGMA table_info(montadoria_character_stats)"
      ).all();

      if (!columns.some(column => column.name === "hp")) {
        throw new Error("ستون HP پیدا نشد.");
      }

      const totalBefore = db.prepare(
        "SELECT COUNT(*) AS n FROM montadoria_character_stats"
      ).get().n;

      const deadBefore = db.prepare(
        "SELECT COUNT(*) AS n FROM montadoria_character_stats WHERE hp=0"
      ).get().n;

      backupPath = DB_PATH + ".before-hp-revival-" +
        Date.now() + "-" + process.pid + ".db";

      await db.backup(backupPath);

      const backupDb = new Database(backupPath, {
        readonly: true,
        fileMustExist: true
      });

      let backupValid = false;

      try {
        const integrity = backupDb.pragma("quick_check", { simple: true });
        const backupTotal = backupDb.prepare(
          "SELECT COUNT(*) AS n FROM montadoria_character_stats"
        ).get().n;
        const backupDead = backupDb.prepare(
          "SELECT COUNT(*) AS n FROM montadoria_character_stats WHERE hp=0"
        ).get().n;

        backupValid =
          integrity === "ok" &&
          backupTotal === totalBefore &&
          backupDead === deadBefore;
      } finally {
        backupDb.close();
      }

      if (!backupValid) {
        throw new Error("تأیید نسخه پشتیبان ناموفق بود.");
      }

      const revived = db.transaction(() => {
        const currentDead = db.prepare(
          "SELECT COUNT(*) AS n FROM montadoria_character_stats WHERE hp=0"
        ).get().n;

        if (currentDead !== deadBefore) {
          throw new Error("اطلاعات دیتابیس تغییر کرده؛ عملیات لغو شد.");
        }

        const hpRevivalTimestamp = Math.floor(Date.now() / 1000);
        const result = db.prepare(
          "UPDATE montadoria_character_stats SET hp=100,last_hp_regen_at=? WHERE hp=0"
        ).run(hpRevivalTimestamp);

        const remaining = db.prepare(
          "SELECT COUNT(*) AS n FROM montadoria_character_stats WHERE hp=0"
        ).get().n;

        if (result.changes !== deadBefore || remaining !== 0) {
          throw new Error("تأیید نتیجه ناموفق بود.");
        }

        return result.changes;
      })();

      await ctx.reply(
        "گزارش احیای سلامت شخصیت‌ها\n" +
        "تعداد کل شخصیت‌ها: " + totalBefore + "\n" +
        "تعداد احیاشده: " + revived + "\n" +
        "باقی‌مانده با HP صفر: 0\n" +
        "نسخه پشتیبان تأیید شد.\n" +
        "مسیر پشتیبان: " + backupPath
      );

    } catch (error) {
      console.error("[HP REVIVAL]", error);
      await ctx.reply(
        "احیای HP انجام نشد.\nعلت: " + error.message +
        (backupPath ? "\nنسخه پشتیبان: " + backupPath : "")
      );
    }
  });
}
