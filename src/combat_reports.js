const sentReports = new Set();
const pendingReports = new Map();

export async function sendCombatReport(api, reportKey, reportText) {
  const groupId = String(process.env.OBSERVER_GROUP_ID || "").trim();
  const key = String(reportKey || "").trim();
  const text = String(reportText || "").trim();

  if (!api || typeof api.sendMessage !== "function") {
    console.error("[COMBAT REPORT] Telegram API is unavailable.");
    return false;
  }

  if (!/^-100\d+$/.test(groupId)) {
    console.error("[COMBAT REPORT] OBSERVER_GROUP_ID is missing or invalid.");
    return false;
  }

  if (!key || !text) {
    console.error("[COMBAT REPORT] Report key or text is empty.");
    return false;
  }

  if (sentReports.has(key)) return true;

  pendingReports.set(key, { text });
  return flushOneCombatReport(api, groupId, key);
}

async function flushOneCombatReport(api, groupId, key) {
  const report = pendingReports.get(key);
  if (!report) return sentReports.has(key);

  try {
    await api.sendMessage(groupId, report.text);
    sentReports.add(key);
    pendingReports.delete(key);
    console.log("[COMBAT REPORT] Sent successfully:", key);
    return true;
  } catch (error) {
    console.error(
      "[COMBAT REPORT] Telegram send failed:",
      error?.description || error?.message || error
    );
    return false;
  }
}

export async function flushCombatReports(api, limit = 20) {
  const groupId = String(process.env.OBSERVER_GROUP_ID || "").trim();

  if (!api || typeof api.sendMessage !== "function") return 0;
  if (!/^-100\d+$/.test(groupId)) return 0;

  const max = Math.max(1, Math.min(100, Number(limit) || 20));
  let sent = 0;

  for (const key of [...pendingReports.keys()].slice(0, max)) {
    if (await flushOneCombatReport(api, groupId, key)) {
      sent++;
    }
  }

  return sent;
}
