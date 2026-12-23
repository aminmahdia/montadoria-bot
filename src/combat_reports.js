import db from "./database.js";

db.exec([
 "CREATE TABLE IF NOT EXISTS combat_report_queue (",
 " report_key TEXT PRIMARY KEY,",
 " report_text TEXT NOT NULL,",
 " status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','sent')),",
 " attempts INTEGER NOT NULL DEFAULT 0,",
 " next_attempt_at INTEGER NOT NULL DEFAULT 0,",
 " last_error TEXT,",
 " created_at INTEGER NOT NULL,",
 " sent_at INTEGER",
 ");",
 "CREATE INDEX IF NOT EXISTS combat_report_queue_pending_idx",
 "ON combat_report_queue(status,next_attempt_at,created_at);"
].join("\n"));

const activeSends = new Set();

function reportNow() {
 return Math.floor(Date.now() / 1000);
}

export async function sendCombatReport(api, reportKey, reportText) {
 const key = String(reportKey || "").trim();
 const content = String(reportText || "").trim().slice(0, 3500);

 if (!key || !content) return false;

 db.prepare(
  "INSERT OR IGNORE INTO combat_report_queue " +
  "(report_key,report_text,created_at) VALUES(?,?,?)"
 ).run(key, content, reportNow());

 await flushCombatReports(api);

 const row = db.prepare(
  "SELECT status FROM combat_report_queue WHERE report_key=?"
 ).get(key);

 return row?.status === "sent";
}

export async function flushCombatReports(api) {
 const groupId = String(process.env.OBSERVER_GROUP_ID || "").trim();

 if (!api || typeof api.sendMessage !== "function" || !groupId) {
  return 0;
 }

 const rows = db.prepare(
  "SELECT report_key,report_text,attempts " +
  "FROM combat_report_queue " +
  "WHERE status='pending' AND next_attempt_at<=? " +
  "ORDER BY created_at LIMIT 50"
 ).all(reportNow());

 let sent = 0;

 for (const row of rows) {
  const key = String(row.report_key);

  if (activeSends.has(key)) continue;

  activeSends.add(key);

  try {
   await api.sendMessage(groupId, row.report_text);

   db.prepare(
    "UPDATE combat_report_queue " +
    "SET status='sent',sent_at=?,last_error=NULL,next_attempt_at=0 " +
    "WHERE report_key=? AND status='pending'"
   ).run(reportNow(), key);

   sent++;
  } catch (error) {
   const attempts = Number(row.attempts || 0) + 1;
   const delay = Math.min(
    3600,
    15 * Math.pow(2, Math.min(attempts - 1, 8))
   );

   const message = String(
    error?.description || error?.message || error
   ).slice(0, 500);

   db.prepare(
    "UPDATE combat_report_queue " +
    "SET attempts=?,next_attempt_at=?,last_error=? " +
    "WHERE report_key=? AND status='pending'"
   ).run(
    attempts,
    reportNow() + Math.floor(delay),
    message,
    key
   );

   console.error("[COMBAT REPORT] Pending:", key, message);
  } finally {
   activeSends.delete(key);
  }
 }

 return sent;
}
