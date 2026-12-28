import db from "./database.js";

export function registerRpEntryGate(bot) {
  bot.use(async (ctx, next) => {
    if (!ctx.msg || !["group", "supergroup"].includes(ctx.chat?.type)) {
      return next();
    }

    const user = ctx.from;

    if (!user || user.is_bot) {
      return next();
    }

    const ownerId = Number(process.env.OWNER_ID || 0);

    if (ownerId && Number(user.id) === ownerId) {
      return next();
    }

    // Only registered bot managers may pass this gate for the short speaker command.
    if (/^(?:بگووو(?:\s|$)|#ثبت_گروه_سخنگو$)/u.test(String(ctx.msg.text || ""))) {
      const role = db.prepare(
        "SELECT role FROM users WHERE telegram_id = ?"
      ).get(String(user.id))?.role;
      if (["owner", "moderator", "admin"].includes(String(role || "").toLowerCase())) {
        return next();
      }
    }

    try {
      const group = db.prepare(`
        SELECT 1
        FROM rp_groups
        WHERE chat_id = ? AND active = 1
        LIMIT 1
      `).get(ctx.chat.id);

      if (!group) return next();

      const entered = db.prepare(`
        SELECT 1
        FROM observer_active_map
        WHERE telegram_id = ? AND chat_id = ?
        LIMIT 1
      `).get(user.id, ctx.chat.id);

      if (entered) return next();

      if (ctx.msg.text === "#ورود") {
        return next();
      }

      try {
        await ctx.api.deleteMessage(ctx.chat.id, ctx.msg.message_id);
      } catch (error) {
        console.error("[RP ENTRY GATE DELETE]", error.message || error);
      }

      return;
    } catch (error) {
      console.error("[RP ENTRY GATE CHECK]", error.message || error);

      try {
        await ctx.api.deleteMessage(ctx.chat.id, ctx.msg.message_id);
      } catch {}

      return;
    }
  });
}
