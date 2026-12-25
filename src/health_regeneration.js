import db from "./database.js";

const columns = db.prepare(
  "PRAGMA table_info(montadoria_character_stats)"
).all();

if (!columns.some(column => column.name === "last_hp_regen_at")) {
  db.exec(
    "ALTER TABLE montadoria_character_stats ADD COLUMN last_hp_regen_at INTEGER NOT NULL DEFAULT 0"
  );
}

const startupTime = Math.floor(Date.now() / 1000);

db.prepare(`
  UPDATE montadoria_character_stats
  SET last_hp_regen_at=?
  WHERE last_hp_regen_at<=0
`).run(startupTime);

function regenerationProfile(race) {
  const value = String(race || "")
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\s\u200c\u200f]/g, "");

  if (value === "خونآشام" || value === "vampire") {
    return {interval:10800, ratio:0.50};
  }

  if (value === "گرگینه" || value === "werewolf") {
    return {interval:7200, ratio:0.30};
  }

  return {interval:10800, ratio:0.10};
}

function regenerateHealth() {
  const currentTime = Math.floor(Date.now() / 1000);

  const rows = db.prepare(`
    SELECT s.telegram_id,s.hp,s.max_hp,s.last_hp_regen_at,r.race
    FROM montadoria_character_stats s
    LEFT JOIN observer_races r
      ON CAST(r.telegram_id AS TEXT)=s.telegram_id
    WHERE s.hp>0
  `).all();

  const update = db.prepare(`
    UPDATE montadoria_character_stats
    SET hp=?,last_hp_regen_at=?
    WHERE telegram_id=? AND hp>0
  `);

  const transaction = db.transaction(() => {
    for (const row of rows) {
      const maxHp = Math.max(1, Number(row.max_hp || 100));
      const currentHp = Math.min(maxHp, Number(row.hp));
      const last = Number(row.last_hp_regen_at || 0);

      // شخصیت‌های تازه‌ساخته‌شده از همین لحظه وارد چرخه می‌شوند.
      if (last <= 0) {
        update.run(currentHp, currentTime, String(row.telegram_id));
        continue;
      }

      const profile = regenerationProfile(row.race);
      const elapsed = Math.max(0, currentTime - last);
      const intervals = Math.floor(elapsed / profile.interval);

      if (intervals < 1) continue;

      const recovery = Math.max(1, Math.floor(maxHp * profile.ratio));
      const newHp = Math.min(maxHp, currentHp + recovery * intervals);
      const newTimestamp = last + intervals * profile.interval;

      update.run(newHp, newTimestamp, String(row.telegram_id));
    }
  });

  transaction();
}

export function registerHealthRegeneration() {
  regenerateHealth();

  const timer = setInterval(() => {
    try {
      regenerateHealth();
    } catch (error) {
      console.error("Health regeneration error:", error);
    }
  }, 60 * 1000);

  timer.unref?.();
}
