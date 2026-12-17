const sentReports = new Set();

function getApi(args) {
  return args.find(x => x && typeof x.sendMessage === "function");
}

function getReportText(args) {
  for (let i = args.length - 1; i >= 0; i--) {
    if (typeof args[i] === "string" && args[i].trim()) {
      return args[i].trim();
    }
    if (args[i] && typeof args[i] === "object") {
      const value = args[i].report_text ?? args[i].text ?? args[i].message;
      if (typeof value === "string" && value.trim()) return value.trim();
    }
  }
  return "";
}

export async function sendCombatReport(...args) {
  const api = getApi(args);
  const groupId = process.env.OBSERVER_GROUP_ID;
  const reportText = getReportText(args);

  if (!api || !groupId || !reportText) {
    console.error("[COMBAT REPORT] Missing API, OBSERVER_GROUP_ID or report text.");
    return false;
  }

  const key = args.find(x => typeof x === "string" && x !== reportText) || reportText;
  if (sentReports.has(String(key))) return true;

  try {
    await api.sendMessage(groupId, reportText);
    sentReports.add(String(key));
    console.log("[COMBAT REPORT] Sent:", key);
    return true;
  } catch (error) {
    console.error("[COMBAT REPORT] Send failed:", error?.message || error);
    return false;
  }
}

export async function flushCombatReports() {
  return 0;
}
