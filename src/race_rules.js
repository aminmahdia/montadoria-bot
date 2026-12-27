import db from "./database.js";

db.exec(`
  CREATE TABLE IF NOT EXISTS observer_races (
    telegram_id INTEGER PRIMARY KEY,
    race TEXT NOT NULL,
    assigned_by INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    last_blood_reminder_at INTEGER NOT NULL DEFAULT 0
  )
`);

export function incomingDamageMultiplier(telegramId) {
  const row = db.prepare(`
    SELECT race
    FROM observer_races
    WHERE telegram_id = ?
    LIMIT 1
  `).get(String(telegramId));

  const race = String(row?.race || "")
    .normalize("NFC")
    .trim()
    .toLowerCase()
    .replace(/[\s‌]+/gu, "");

  if (
    race === "خون‌آشام" ||
    race === "خوناشام" ||
    race === "vampire" ||
    race === "گرگینه" ||
    race === "werewolf"
  ) {
    return 0.5;
  }

  return 1;
}
