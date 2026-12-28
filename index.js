import { Bot, API_CONSTANTS } from "grammy"
import { registerUserTargetAliases } from "./src/user_target_alias.js"
import { registerRpEntryGate } from "./src/rp_entry_gate.js";
import { registerCommands } from "./src/commands.js"
import { registerSetNames } from "./src/setnames.js"
import { registerMandatoryMembership } from "./src/mandatory_membership.js"
import { registerObserver } from "./src/observer.js"
import { registerTraining } from "./src/training.js";
import { registerCombat } from "./src/combat.js";
import { registerCombatV2 } from "./src/combat_v2.js";
import { registerCombatWeapons } from "./src/combat_weapons.js";
import { registerActionEngine } from "./src/action_engine.js";
import { registerGroupAssistant } from "./src/group_assistant.js";
import { registerGroupSpeaker } from "./src/group_speaker.js";
import { registerHealthRegeneration } from "./src/health_regeneration.js";
import { registerRegistrations } from "./src/registrations.js"
import { registerSecuritySweep } from "./src/security_sweep.js";
import { registerSecurityBan } from "./src/security_ban.js";
import { registerSecurityAssets } from "./src/security_assets.js";
import { registerSecurityTests } from "./src/security_tests.js";
import { registerHpRevival } from "./src/hp_revival.js";

const token = process.env.TELEGRAM_BOT_TOKEN

if (!token) {
  console.error("TELEGRAM_BOT_TOKEN is missing.")
  process.exit(1)
}

const bot = new Bot(token)

registerUserTargetAliases(bot)

registerRpEntryGate(bot);
registerSecurityBan(bot);
registerSecurityAssets(bot);
registerSecurityTests(bot);
registerHpRevival(bot);

registerSecuritySweep(bot);

registerSetNames(bot)
registerMandatoryMembership(bot)
registerGroupSpeaker(bot);
registerTraining(bot);
registerCombatV2(bot);
registerCombat(bot);
registerCombatWeapons(bot);
registerCommands(bot)
registerActionEngine(bot)
registerGroupAssistant(bot);
registerObserver(bot)
registerHealthRegeneration()
registerRegistrations(bot)

bot.catch((err) => {
  console.error("Bot error:", err.error ?? err)
})

console.log("MONTADORIA bot is starting...")

bot.start({
  allowed_updates: [...new Set([...API_CONSTANTS.DEFAULT_UPDATE_TYPES, "chat_member", "chat_join_request", "my_chat_member"])],
  onStart: (botInfo) => {
    console.log(`Bot started as @${botInfo.username}`)
  },
})
