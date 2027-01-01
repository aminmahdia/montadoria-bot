const sentReports = new Set();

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

  try {
    await api.sendMessage(groupId, text);
    sentReports.add(key);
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
