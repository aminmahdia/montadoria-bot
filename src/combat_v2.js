import { sendCombatReport, flushCombatReports } from "./combat_reports.js";
import db from "./database.js";
import { incomingDamageMultiplier } from "./race_rules.js";
import { randomInt } from "node:crypto";
import {
  awardCombatVictoryXP,
  xpAwardText,
  deductCombatTimeoutXP
} from "./xp.js";
const TURN_SECONDS = 180;
const DEFENSE_SECONDS = 15;
const MAX_ACTIVE = 100;
const MAX_PLAYERS = 12;
const MAX_TEXT = 250;

db.exec(`
CREATE TABLE IF NOT EXISTS combat_battles_v2 (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 chat_id TEXT NOT NULL,
 creator_id TEXT NOT NULL,
 invited_id TEXT,
 mode TEXT NOT NULL CHECK(mode IN ('duel','free','team')),
 status TEXT NOT NULL DEFAULT 'pending',
 turn_no INTEGER NOT NULL DEFAULT 0,
 phase TEXT NOT NULL DEFAULT 'lobby',
 turn_owner_id TEXT,
 attacker_id TEXT,
 target_id TEXT,
 deadline_at INTEGER,
 defense_deadline_at INTEGER,
 attack_text TEXT,
 end_request_by TEXT,
 timeout_stage INTEGER NOT NULL DEFAULT 0,
 panel_message_id INTEGER,
 last_notice TEXT,
 winner_team TEXT,
 created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS combat_battle_players_v2 (
 battle_id INTEGER NOT NULL,
 user_id TEXT NOT NULL,
 team TEXT,
 hp INTEGER NOT NULL DEFAULT 100,
 energy INTEGER NOT NULL DEFAULT 100,
 active INTEGER NOT NULL DEFAULT 1,
 turn_order INTEGER NOT NULL,
 weapon_instance_id INTEGER,
 weapon_name TEXT,
 weapon_kind TEXT,
 weapon_damage INTEGER,
 weapon_speed INTEGER,
 weapon_reach INTEGER,
 PRIMARY KEY(battle_id,user_id),
 FOREIGN KEY(battle_id) REFERENCES combat_battles_v2(id)
);
CREATE INDEX IF NOT EXISTS combat_battle_v2_status_deadline
 ON combat_battles_v2(status,deadline_at,defense_deadline_at);
CREATE INDEX IF NOT EXISTS combat_battle_v2_players_user
 ON combat_battle_players_v2(user_id,active);
`);
const battleColumns = db.prepare("PRAGMA table_info(combat_battles_v2)").all();
if (!battleColumns.some(c => c.name === "attack_text")) db.exec("ALTER TABLE combat_battles_v2 ADD COLUMN attack_text TEXT");
if (!battleColumns.some(c => c.name === "end_request_by")) db.exec("ALTER TABLE combat_battles_v2 ADD COLUMN end_request_by TEXT");
const playerColumns = db.prepare("PRAGMA table_info(combat_battle_players_v2)").all();
for (const [column, type] of [
 ["weapon_instance_id","INTEGER"],["weapon_name","TEXT"],["weapon_kind","TEXT"],
 ["weapon_damage","INTEGER"],["weapon_speed","INTEGER"],["weapon_reach","INTEGER"]
]) {
 if (!playerColumns.some(c => c.name === column)) db.exec(`ALTER TABLE combat_battle_players_v2 ADD COLUMN ${column} ${type}`);
}

function now() { return Math.floor(Date.now() / 1000); }
function name(id) {
 const u = db.prepare("SELECT display_name,username FROM users WHERE telegram_id=?").get(String(id));
 return u?.display_name || (u?.username ? "@"+u.username : "بازیکن "+id);
}
function registered(id) {
 return !!db.prepare("SELECT 1 FROM users WHERE telegram_id=?").get(String(id));
}
function manager(ctx) {
 const role = db.prepare("SELECT role FROM users WHERE telegram_id=?").get(String(ctx.from.id))?.role;
 return String(process.env.OWNER_ID || "") === String(ctx.from.id) ||
  ["owner","moderator","admin"].includes(String(role || "").toLowerCase());
}
function weapon(id) {
 return db.prepare(`
 SELECT w.* FROM combat_loadouts l
 JOIN combat_weapon_instances i ON i.instance_id=l.weapon_instance_id AND i.holder_id=l.telegram_id
 JOIN combat_weapons w ON w.id=i.weapon_id
 WHERE l.telegram_id=? AND w.approved=1
 `).get(String(id)) || null;
}
function busy(id) {
 db.prepare("UPDATE combat_battles_v2 SET status='expired',phase='finished' WHERE mode='duel' AND status='pending' AND created_at<=?").run(now()-15*60);
 if (db.prepare("SELECT 1 FROM combat_duels WHERE status IN ('pending','active') AND (challenger_id=? OR opponent_id=?) LIMIT 1").get(String(id),String(id))) return true;
 return !!db.prepare(`
 SELECT 1 FROM combat_battle_players_v2 p
 JOIN combat_battles_v2 b ON b.id=p.battle_id
 WHERE (p.user_id=? AND p.active=1 OR b.invited_id=?)
   AND b.status IN ('pending','active')
 LIMIT 1
 `).get(String(id),String(id));
}
function busyExcept(id, exceptBattleId) {
 db.prepare("UPDATE combat_battles_v2 SET status='expired',phase='finished' WHERE mode='duel' AND status='pending' AND created_at<=?").run(now()-15*60);
 if (db.prepare("SELECT 1 FROM combat_duels WHERE status IN ('pending','active') AND (challenger_id=? OR opponent_id=?) LIMIT 1").get(String(id),String(id))) return true;
 return !!db.prepare(`
  SELECT 1 FROM combat_battles_v2 b
  LEFT JOIN combat_battle_players_v2 p ON p.battle_id=b.id
  WHERE b.id<>? AND b.status IN ('pending','active')
   AND ((p.user_id=? AND p.active=1) OR b.invited_id=?)
  LIMIT 1
 `).get(Number(exceptBattleId),String(id),String(id));
}
function activePlayers(id) {
 return db.prepare(`
 SELECT * FROM combat_battle_players_v2
 WHERE battle_id=? AND active=1 AND hp>0
 ORDER BY turn_order
 `).all(id);
}
function player(id, uid) {
 return db.prepare("SELECT * FROM combat_battle_players_v2 WHERE battle_id=? AND user_id=?").get(id,String(uid));
}
function battle(id, chat) {
 return db.prepare("SELECT * FROM combat_battles_v2 WHERE id=? AND chat_id=?").get(id,String(chat));
}
function validText(s, min=28) {
 const content = String(s || "").replace(/[\s\p{P}\p{S}\p{N}]/gu,"");
 const words = String(s || "").trim().split(/\s+/u).filter(w => /[\p{L}]/u.test(w));
 return content.length >= min && words.length >= 4;
}
const forbidden = /خون.?آشام|گرگ.?نما|قدرت.?نژادی|قدرت.?خون|کنترل.?خون|تغییر.?شکل|تبدیل.*(گرگ|حیوان)|نامرئی|پرواز|تله.?پاتی|بازسازی.?فوری|سرعت.?فراطبیعی|قدرت.?فراطبیعی/iu;
function parseParts(raw, phase) {
 const text = String(raw || "").trim();
 if (!text || text.length > MAX_TEXT) return {error:"length"};
 if (forbidden.test(text)) return {error:"racial"};
 const d = text.match(/(?:دفاع|جاخالی)\s*[:：]\s*([\s\S]*?)(?=\s*(?:\||؛)\s*حمله\s*[:：]|$)/u);
 const a = text.match(/حمله\s*[:：]\s*([\s\S]*?)$/u);
 if (d && a) {
  if (phase !== "defense") return {error:"combo_phase"};
  const defense = d[1].trim();
  const attack = a[1].trim();
  if (!validText(defense,15) || !validText(attack,15) || !validText(defense+" "+attack,40)) return {error:"short"};
  return {defense,attack,combined:true};
 }
 if (phase === "defense") {
  if (!validText(text,28)) return {error:"short"};
  return {defense:text,combined:false};
 }
 if (!validText(text,28)) return {error:"short"};
 return {attack:text,combined:false};
}
function styleOf(text) {
 if (/سنگین|محکم|با تمام نیرو|سهمگین/u.test(text)) return "heavy";
 if (/سریع|پیاپی|پی‌درپی|چابک/u.test(text)) return "quick";
 return "normal";
}
function energyCost(style) { return style==="heavy" ? 40 : style==="quick" ? 25 : 15; }
function skill(id, kind) {
 const r=db.prepare(`SELECT COALESCE(SUM(points),0) points FROM training_skills
 WHERE telegram_id=? AND (skill LIKE ? OR skill LIKE ?)`
 ).get(String(id),`%${kind}%`,`%${kind==="شمشیر"?"سلاح":kind}%`);
 return Math.min(20,Math.floor(Number(r?.points||0)/20));
}
function strike(attacker, defender, attackText, defenseText) {
 const w=attacker.weapon_name ? {
  name:attacker.weapon_name,kind:attacker.weapon_kind,
  damage:Number(attacker.weapon_damage),speed:Number(attacker.weapon_speed),
  reach:Number(attacker.weapon_reach)
 } : null;
 if (!w) return {damage:0,text:"سلاح ثبت‌شده برای این مبارز در دسترس نیست."};
 const style=styleOf(attackText);
 const cost=energyCost(style);
 const actualStyle=style;
 const actualCost=cost;
 const trained=skill(attacker.user_id,w.kind);
 const hit=randomInt(1,21)+Number(w.speed)+trained+(actualStyle==="heavy"?7:actualStyle==="quick"?2:0);
 let guard=10+randomInt(1,11);
 if (defenseText) {
  if (/جاخالی|گریز|کنار می‌روم|خم می‌شوم|عقب می‌روم/u.test(defenseText)) {
   guard+=5;
   if(randomInt(1,101)<=35) return {damage:0,text:"جاخالی موفق بود؛ ضربه کاملاً رد شد.",cost:actualCost,defenseCost:10};
  } else guard+=10;
 }
 if (defenseText && hit<=guard) return {damage:0,text:"دفاع موفق بود؛ آسیبی وارد نشد.",cost:actualCost,defenseCost:10};
 if (!defenseText && hit<=guard) return {damage:0,text:"ضربه به هدف نرسید.",cost:actualCost,defenseCost:0};
 let damage=Number(w.damage)+randomInt(-3,6)+trained+(actualStyle==="heavy"?6:actualStyle==="quick"?-4:0);
 damage=Math.max(2,Math.min(35,damage));
 damage=Math.max(1,Math.floor(damage*incomingDamageMultiplier(defender.user_id)));
 return {damage,text:`ضربه وارد شد؛ ${damage} آسیب.`,cost:actualCost,defenseCost:defenseText?10:0};
}
function nextLiving(id, from) {
 const rows=activePlayers(id);
 if(rows.length<=1) return rows[0] || null;
 const i=rows.findIndex(x=>String(x.user_id)===String(from));
 return rows[(i+1+rows.length)%rows.length];
}
function teamsRemaining(id) {
 const rows=activePlayers(id);
 if(!rows.length) return [];
 const teams=new Set(rows.map(x=>x.team || x.user_id));
 return [...teams];
}
function checkEnd(id) {
 const teams=teamsRemaining(id);
 if(teams.length>1) return null;
 const rows=activePlayers(id);
 const winner=rows.length>=1 ? rows[0] : null;
 db.prepare("UPDATE combat_battles_v2 SET status=?,phase='finished',deadline_at=NULL,defense_deadline_at=NULL,winner_team=? WHERE id=?")
  .run(winner?"finished":"draw",winner?(winner.team||winner.user_id):null,id);
 return winner ? {
  winner:winner.user_id,
  team:winner.team||winner.user_id,
  winners:rows,
  players:rows
 } : {draw:true};
}
function applyAttack(id, attackerId, targetId, attackText, defenseText=null) {
 const a=player(id,attackerId), t=player(id,targetId);
 if(!a||!t||!a.active||!t.active||a.hp<=0||t.hp<=0) return {error:"target"};
 const result=strike(a,t,attackText,defenseText);
 const defenseCost=result.defenseCost||0;
 db.prepare(`UPDATE combat_battle_players_v2 SET energy=MIN(100,MAX(0,energy-?)+8) WHERE battle_id=? AND user_id=?`)
  .run(result.cost||15,id,String(attackerId));
 if(defenseText) db.prepare(`UPDATE combat_battle_players_v2 SET energy=MIN(100,MAX(0,energy-?)+8) WHERE battle_id=? AND user_id=?`)
  .run(defenseCost,id,String(targetId));
 db.prepare("UPDATE combat_battle_players_v2 SET hp=MAX(0,hp-?) WHERE battle_id=? AND user_id=?")
  .run(result.damage,id,String(targetId));
 if(result.damage>0) db.prepare("UPDATE combat_battle_players_v2 SET active=0 WHERE battle_id=? AND user_id=? AND hp<=0")
  .run(id,String(targetId));

 const persistPlayer = userId => {
  const current=player(id,userId);
  if(!current)return;
  db.prepare(`
   INSERT INTO montadoria_character_stats(telegram_id,hp,energy,updated_at)
   VALUES(?,?,?,?)
   ON CONFLICT(telegram_id) DO UPDATE SET
    hp=excluded.hp,energy=excluded.energy,updated_at=excluded.updated_at
  `).run(String(userId),Number(current.hp),Number(current.energy),now());
 };
 persistPlayer(attackerId);
 persistPlayer(targetId);

 // HP_REGEN_DEATH_CLOCK_V1
 const defeatedForRegen=player(id,targetId);

 if(defeatedForRegen&&Number(defeatedForRegen.hp)<=0){
  const hasRegenClock=db.prepare(
   "PRAGMA table_info(montadoria_character_stats)"
  ).all().some(column=>column.name==="last_hp_regen_at");

  if(hasRegenClock){
   db.prepare(
    "UPDATE montadoria_character_stats SET last_hp_regen_at=? WHERE telegram_id=? AND hp=0"
   ).run(now(),String(targetId));
  }
 }

 return {damage:result.damage,text:result.text,attacker:String(attackerId),target:String(targetId)};
}
function panelText(id) {
 const b=db.prepare("SELECT * FROM combat_battles_v2 WHERE id=?").get(id);
 const rows=db.prepare("SELECT * FROM combat_battle_players_v2 WHERE battle_id=? ORDER BY turn_order").all(id);
 const status=b.status==="pending"?"در انتظار شروع":b.status==="active"?"در جریان":b.status==="finished"?"پایان‌یافته":b.status==="cancelled"?"لغوشده":"مساوی";
 let out=`⚔️ میدان مبارزه شماره ${id}\n${status}\nنوع: ${b.mode==="duel"?"دوئل":b.mode==="team"?"تیمی":"چندجانبه"}\n\n`;
 out+=rows.map(p=>`${p.active&&p.hp>0?"🟢":"⚫"} ${name(p.user_id)}${p.team?` [${p.team}]`:""}\n❤️ ${p.hp}/100 ${"🟩".repeat(Math.round(p.hp/10))}${"⬛".repeat(10-Math.round(p.hp/10))}\n⚡ ${p.energy}/100 ${"🟦".repeat(Math.round(p.energy/10))}${"⬛".repeat(10-Math.round(p.energy/10))}`).join("\n\n");
 if(b.status==="active") out+=`\n\nنوبت: ${name(b.turn_owner_id)}\nمرحله: ${b.phase==="defense"?"دفاع":"حمله"}${b.phase==="defense"?`\nمدافع: ${name(b.target_id)}\nزمان دفاع: ${Math.max(0,Number(b.defense_deadline_at)-now())} ثانیه`:`\nمهلت رول: ${Math.max(0,Number(b.deadline_at)-now())} ثانیه`}`;
 if(b.last_notice) out+=`\n\n━━━━━━━━━━━━\n${b.last_notice}`;
 return out;
}
async function panel(api,id) {
 const b=db.prepare("SELECT * FROM combat_battles_v2 WHERE id=?").get(id);
 if(!b)return;
 const text=panelText(id);
 const keyboard=b.status==="active"?{
  inline_keyboard:[
   [{text:"🏳️ تسلیم",callback_data:`cb2_s:${id}`}],
   ...(b.mode==="duel" ? [b.end_request_by
    ? [{text:"✅ قبول پایان",callback_data:`cb2_ea:${id}`},{text:"❌ رد درخواست",callback_data:`cb2_er:${id}`},{text:"↩️ لغو درخواست",callback_data:`cb2_ec:${id}`}]
    : [{text:"🤝 درخواست پایان توافقی",callback_data:`cb2_eq:${id}`}]] : [])
  ]
 }:{inline_keyboard:[]};
 if(b.panel_message_id){
  try { await api.editMessageText(b.chat_id,b.panel_message_id,text,{reply_markup:keyboard});return; }
  catch(e){if(!/message is not modified/i.test(String(e?.description||e?.message||e))) db.prepare("UPDATE combat_battles_v2 SET panel_message_id=NULL WHERE id=?").run(id);else return;}
 }
 const sent=await api.sendMessage(b.chat_id,text,{reply_markup:keyboard});
 db.prepare("UPDATE combat_battles_v2 SET panel_message_id=? WHERE id=?").run(sent.message_id,id);
}
export function applyCombatItemEffect(id,userId,chatId,effectType,amount) {
 const uid=String(userId);
 const row=db.prepare(`
  SELECT b.id,b.chat_id,b.phase,b.turn_owner_id,b.deadline_at,
         p.hp,p.energy,p.active
  FROM combat_battles_v2 b
  JOIN combat_battle_players_v2 p ON p.battle_id=b.id
  WHERE b.status='active' AND p.user_id=?
  ORDER BY b.id LIMIT 1
 `).get(uid);

 if(!row)return {outside:true};
 if(Number(row.id)!==Number(id)||String(row.chat_id)!==String(chatId))
  return {error:"other_chat"};
 if(Number(row.active)!==1||Number(row.hp)<=0)
  return {error:"dead"};
 if(row.phase!=="attack"||String(row.turn_owner_id)!==uid)
  return {error:"turn",owner:row.turn_owner_id};
 if(Number(row.deadline_at)<=now())
  return {error:"timeout"};

 const value=Number(amount);
 let hp=Number(row.hp);
 let energy=Number(row.energy);

 if(effectType==="heal_hp"){
  hp=Math.min(100,hp+value);
  if(hp===Number(row.hp))return {error:"full_hp"};
 }else if(effectType==="restore_energy"){
  energy=Math.min(100,energy+value);
  if(energy===Number(row.energy))return {error:"full_energy"};
 }else{
  return {error:"unsupported"};
 }

 db.prepare(`
  UPDATE combat_battle_players_v2 SET hp=?,energy=?
  WHERE battle_id=? AND user_id=?
 `).run(hp,energy,id,uid);

 db.prepare(`
  INSERT INTO montadoria_character_stats(telegram_id,hp,energy,updated_at)
  VALUES(?,?,?,?)
  ON CONFLICT(telegram_id) DO UPDATE SET
   hp=excluded.hp,energy=excluded.energy,updated_at=excluded.updated_at
 `).run(uid,hp,energy,now());

 const next=nextLiving(id,uid);
 db.prepare(`
  UPDATE combat_battles_v2
  SET phase='attack',turn_owner_id=?,deadline_at=?,
      defense_deadline_at=NULL,attack_text=NULL,
      timeout_stage=0,turn_no=turn_no+1,last_notice=?
  WHERE id=? AND status='active'
 `).run(
  next?.user_id||uid,
  now()+TURN_SECONDS,
  `${name(uid)} از آیتم استفاده کرد؛ نوبت به ${name(next?.user_id||uid)} رسید.`,
  id
 );

 return {battleId:Number(id),hp,energy,effectType};
}
export async function refreshCombatPanel(api,id) {
 await panel(api,id);
}
function notice(id,text) { db.prepare("UPDATE combat_battles_v2 SET last_notice=? WHERE id=?").run(String(text).slice(-1200),id); }
function startBattle(id,chat) {
 return db.transaction(()=>{
  const b=battle(id,chat);
  if(!b||b.status!=="pending")return {error:"invalid"};
  const rows=db.prepare("SELECT * FROM combat_battle_players_v2 WHERE battle_id=? ORDER BY turn_order").all(id);
  if(rows.length<2)return {error:"few"};
  const loadouts=rows.map(p=>({p,w:weapon(p.user_id)}));
  if(loadouts.some(x=>!x.w))return {error:"weapon"};
  if(b.mode==="team"&&new Set(rows.map(p=>p.team)).size<2)return {error:"teams"};

  const initialVitals=rows.map(p=>{
   db.prepare("INSERT OR IGNORE INTO montadoria_character_stats(telegram_id) VALUES(?)")
    .run(String(p.user_id));
   return {
    userId:String(p.user_id),
    stats:db.prepare("SELECT hp,energy FROM montadoria_character_stats WHERE telegram_id=?")
     .get(String(p.user_id))
   };
  });
  if(initialVitals.some(x=>!x.stats||Number(x.stats.hp)<=0)){
   db.prepare("UPDATE combat_battles_v2 SET status='cancelled',phase='finished',deadline_at=NULL,defense_deadline_at=NULL,last_notice='میدان به دلیل صفر بودن سلامت یکی از شرکت‌کنندگان لغو شد.' WHERE id=? AND status='pending'")
    .run(id);
   return {error:"dead"};
  }

  const loadVitals=db.prepare(`
   UPDATE combat_battle_players_v2 SET hp=?,energy=?
   WHERE battle_id=? AND user_id=?
  `);
  for(const x of initialVitals)
   loadVitals.run(Number(x.stats.hp),Number(x.stats.energy),id,x.userId);

  const saveWeapon=db.prepare(`UPDATE combat_battle_players_v2
   SET weapon_instance_id=?,weapon_name=?,weapon_kind=?,weapon_damage=?,weapon_speed=?,weapon_reach=?
   WHERE battle_id=? AND user_id=?`);
  for(const x of loadouts) saveWeapon.run(
   x.w.instance_id,x.w.name,x.w.kind,x.w.damage,x.w.speed,x.w.reach,id,x.p.user_id
  );
  const first=rows[0];
  db.prepare("UPDATE combat_battles_v2 SET status='active',phase='attack',turn_owner_id=?,turn_no=1,deadline_at=?,timeout_stage=0 WHERE id=?")
   .run(first.user_id,now()+TURN_SECONDS,id);
  return {ok:true};
 })();
}
function createDuel(chat,a,b) {
 return db.transaction(()=>{
  if(busy(a)||busy(b))return {error:"busy"};
  const count=db.prepare("SELECT COUNT(*) n FROM combat_battles_v2 WHERE status IN ('pending','active')").get().n;
  if(count>=MAX_ACTIVE)return {error:"full"};
  if(!registered(a)||!registered(b)||!weapon(a)||!weapon(b))return {error:"setup"};
  const info=db.prepare("INSERT INTO combat_battles_v2(chat_id,creator_id,invited_id,mode,status,created_at) VALUES(?,?,?,'duel','pending',?)").run(String(chat),a,b,now());
  const id=Number(info.lastInsertRowid);
  db.prepare("INSERT INTO combat_battle_players_v2(battle_id,user_id,team,turn_order) VALUES(?,?,?,0)").run(id,a,"A");
  return {id};
 })();
}
function restTurn(id,uid,chat) {
 return db.transaction(()=>{
  const b=battle(id,chat);
  if(!b||b.status!=="active")return {error:"invalid"};
  const uidS=String(uid);
  const mine=player(id,uidS);
  if(!mine||!mine.active||mine.hp<=0)return {error:"not_player"};
  if(b.phase!=="attack")return {error:"phase"};
  if(String(b.turn_owner_id)!==uidS)return {error:"not_turn",owner:b.turn_owner_id};
  const t=now();
  if(Number(b.deadline_at)<=t)return {error:"timeout"};
  db.prepare("UPDATE combat_battle_players_v2 SET energy=MIN(100,energy+20) WHERE battle_id=? AND user_id=?")
   .run(id,uidS);
  const updated=player(id,uidS);
  db.prepare(`
   INSERT INTO montadoria_character_stats(telegram_id,hp,energy,updated_at)
   VALUES(?,?,?,?)
   ON CONFLICT(telegram_id) DO UPDATE SET
    hp=excluded.hp,energy=excluded.energy,updated_at=excluded.updated_at
  `).run(uidS,Number(updated.hp),Number(updated.energy),t);
  const next=nextLiving(id,uidS);
  db.prepare("UPDATE combat_battles_v2 SET turn_owner_id=?,deadline_at=?,timeout_stage=0,turn_no=turn_no+1,last_notice=? WHERE id=?")
   .run(next?.user_id||uidS,t+TURN_SECONDS,`${name(uidS)} استراحت کرد و ۲۰ واحد انرژی بازیابی کرد؛ نوبت به ${name(next?.user_id||uidS)} رسید.`,id);
  return {energy:updated.energy,next:next?.user_id||uidS};
 })();
}
function submit(id,uid,chat,targetId,raw) {
 return db.transaction(()=>{
  const b=battle(id,chat);
  if(!b||b.status!=="active")return {error:"invalid"};
  const uidS=String(uid);
  const mine=player(id,uidS);
  if(!mine||!mine.active||mine.hp<=0)return {error:"not_player"};
  const t=now();
  if(b.phase==="attack"){
   if(String(b.turn_owner_id)!==uidS)return {error:"not_turn",owner:b.turn_owner_id};
   if(Number(b.deadline_at)<=t)return {error:"timeout"};
   const parsed=parseParts(raw,"attack");
   if(parsed.error)return parsed;
   const requiredEnergy=energyCost(styleOf(parsed.attack));
   if(Number(mine.energy||0)<requiredEnergy)
    return {error:"energy",required:requiredEnergy,available:Number(mine.energy||0)};
   const target=targetId?player(id,String(targetId)):null;
   const enemies=activePlayers(id).filter(p=>p.user_id!==uidS && (b.mode!=="team"||p.team!==mine.team));
   const victim=target || (enemies.length===1?enemies[0]:null);
   if(!victim||!enemies.some(p=>p.user_id===victim.user_id))return {error:"target"};
   // ضربه تا پایان مهلت دفاع فقط ثبت می‌شود؛ آسیب دقیقاً یک‌بار
   // پس از دفاع یا اتمام مهلت دفاع محاسبه خواهد شد.
   const hit={damage:0,text:"حمله ثبت شد؛ منتظر واکنش دفاعی حریف."};
   const stillDefending=player(id,victim.user_id);
   if(!stillDefending?.active || stillDefending.hp<=0){
    const next=nextLiving(id,uidS);
    db.prepare("UPDATE combat_battles_v2 SET phase='attack',turn_owner_id=?,deadline_at=?,defense_deadline_at=NULL,attack_text=NULL,last_notice=? WHERE id=?")
     .run(next?.user_id||uidS,t+TURN_SECONDS,`${name(victim.user_id)} از مبارزه خارج شد؛ نوبت به ${name(next?.user_id||uidS)} رسید.`,id);
    return {waiting:true,phase:"attack",hit};
   }
   db.prepare("UPDATE combat_battles_v2 SET phase='defense',attacker_id=?,target_id=?,turn_owner_id=?,deadline_at=NULL,defense_deadline_at=?,attack_text=?,last_notice=? WHERE id=?")
    .run(uidS,victim.user_id,victim.user_id,t+DEFENSE_SECONDS,parsed.attack,`${name(uidS)} به ${name(victim.user_id)} حمله کرد. ${hit.text}`,id);
   return {waiting:true,phase:"defense",hit};
  }
  if(String(b.target_id)!==uidS)return {error:"not_defender"};
  if(Number(b.defense_deadline_at)<=t)return {error:"defense_timeout"};
  const parsed=parseParts(raw,"defense");
  if(parsed.error)return parsed;
  let counterTarget=null;
  if(parsed.combined){
   const current=player(id,uidS);
   const enemies=activePlayers(id).filter(p=>p.user_id!==uidS && (b.mode!=="team"||p.team!==current.team));
   const target=targetId?player(id,String(targetId)):null;
   counterTarget=target || (enemies.length===1?enemies[0]:null);
   if(!counterTarget||!enemies.some(p=>p.user_id===counterTarget.user_id))return {error:"target_after_defense"};
  }
  const requiredEnergy=10+(parsed.combined?energyCost(styleOf(parsed.attack)):0);
  if(Number(mine.energy||0)<requiredEnergy)
   return {error:"energy",required:requiredEnergy,available:Number(mine.energy||0)};
  const incoming=applyAttack(id,b.attacker_id,uidS,b.attack_text || "حمله",parsed.defense);
  const ended=checkEnd(id);
  if(ended)return {done:true,ended,incoming};
  const defenderAfterHit=player(id,uidS);
  if(!defenderAfterHit?.active || defenderAfterHit.hp<=0){
   const next=nextLiving(id,b.attacker_id);
   db.prepare("UPDATE combat_battles_v2 SET phase='attack',turn_owner_id=?,deadline_at=?,defense_deadline_at=NULL,attack_text=NULL,timeout_stage=0,last_notice=? WHERE id=?")
    .run(next?.user_id||b.attacker_id,t+TURN_SECONDS,`${name(uidS)} در اثر حمله از میدان خارج شد؛ نوبت به ${name(next?.user_id||b.attacker_id)} رسید.`,id);
   return {waiting:true,phase:"attack",incoming};
  }
  if(parsed.combined){
   const victim=counterTarget;
   db.prepare("UPDATE combat_battles_v2 SET phase='defense',attacker_id=?,target_id=?,turn_owner_id=?,deadline_at=NULL,defense_deadline_at=?,attack_text=?,timeout_stage=0,last_notice=? WHERE id=?")
    .run(uidS,victim.user_id,victim.user_id,t+DEFENSE_SECONDS,parsed.attack,`${name(uidS)} دفاع کرد و ضدحمله زد. ${name(victim.user_id)} فرصت دفاع دارد.`,id);
   return {waiting:true,phase:"defense",incoming,combined:true};
  }
  db.prepare("UPDATE combat_battles_v2 SET phase='attack',turn_owner_id=?,deadline_at=?,defense_deadline_at=NULL,attack_text=NULL,timeout_stage=0,last_notice=? WHERE id=?")
   .run(uidS,t+TURN_SECONDS,`${name(uidS)} دفاع کرد. حالا نوبت حمله خودش است. ${incoming.text}`,id);
  return {waiting:true,phase:"attack",incoming};
 })();
}
function processTimeout(id) {
 return db.transaction(()=>{
  const b=db.prepare("SELECT * FROM combat_battles_v2 WHERE id=? AND status='active'").get(id);
  if(!b)return null;
  const t=now();
  if(b.phase==="defense"&&Number(b.defense_deadline_at)<=t){
   const attacker=player(id,b.attacker_id), defender=player(id,b.target_id);
   if(!attacker||!defender)return null;
   // دفاع انجام نشده: ضربه بدون دفاع اعمال می‌شود.
   const hit=applyAttack(id,b.attacker_id,b.target_id,b.attack_text || "حمله",null);
   const ended=checkEnd(id);
   if(ended)return {id,ended};
   db.prepare("UPDATE combat_battles_v2 SET phase='attack',turn_owner_id=?,deadline_at=?,defense_deadline_at=NULL,attack_text=NULL,timeout_stage=0,last_notice=? WHERE id=?")
    .run(b.target_id,t+TURN_SECONDS,`${name(b.target_id)} فرصت دفاع را از دست داد؛ نوبت حمله خودش است. ${hit.text}`,id);
   return {id};
  }
  if(b.phase!=="attack"||Number(b.deadline_at)>t)return null;
  if(Number(b.timeout_stage)===0){
   const next=nextLiving(id,b.turn_owner_id);
   db.prepare("UPDATE combat_battles_v2 SET turn_owner_id=?,deadline_at=?,timeout_stage=1,turn_no=turn_no+1,last_notice=? WHERE id=?")
    .run(next?.user_id||b.turn_owner_id,t+TURN_SECONDS,`مهلت ${name(b.turn_owner_id)} تمام شد؛ نوبت به ${name(next?.user_id)} رسید.`,id);
   return {id};
  }
  const rows=activePlayers(id);
  const penalties=rows.map(p=>({id:p.user_id,result:deductCombatTimeoutXP(p.user_id,20)}));
  db.prepare("UPDATE combat_battles_v2 SET status='cancelled',phase='finished',deadline_at=NULL,defense_deadline_at=NULL,last_notice='مبارزه به دلیل دو نوبت اصلیِ ازدست‌رفته لغو شد؛ از بازیکنان فعال ۲۰ XP کسر شد.' WHERE id=?")
   .run(id);
  return {id,cancelled:true,penalties};
 })();
}
async function awardWinner(api,id,ended) {
 const battleInfo=db.prepare(
  "SELECT chat_id FROM combat_battles_v2 WHERE id=?"
 ).get(id);
 const participants=db.prepare(
  "SELECT user_id FROM combat_battle_players_v2 WHERE battle_id=?"
 ).all(id);

 if(ended?.draw){
  await sendCombatReport(
   api,
   `combat-v2:${id}:draw`,
   `🤝 گزارش نتیجه مساوی مبارزه مونتادوریا
شماره میدان: ${id}
شرکت‌کنندگان: ${participants.map(p=>name(p.user_id)).join("، ")}
گروه محل مبارزه: ${battleInfo?.chat_id || "نامشخص"}`
  );
 }

 if(ended?.winner){
  const winners=ended.winners?.length?ended.winners:[player(id,ended.winner)].filter(Boolean);
  const winnerIds=new Set(winners.map(p=>String(p.user_id)));
  const losers=db.prepare("SELECT user_id,team FROM combat_battle_players_v2 WHERE battle_id=?").all(id)
   .filter(p=>!winnerIds.has(String(p.user_id)) && (ended.team==null || String(p.team||p.user_id)!==String(ended.team)));
  const texts=[];
  for(const winner of winners){
   for(const loser of losers){
    const r=awardCombatVictoryXP(winner.user_id,loser.user_id,`combat-v2:${id}:${winner.user_id}:${loser.user_id}`);
    const t=xpAwardText(r);if(t)texts.push(`${name(winner.user_id)}: ${t.trim()}`);
   }
  }

  await sendCombatReport(
   api,
   `combat-v2:${id}:result`,
   `🏆 گزارش پیروزی مبارزه مونتادوریا
شماره میدان: ${id}
برندگان: ${winners.map(p=>name(p.user_id)).join("، ")}
شرکت‌کنندگان: ${participants.map(p=>name(p.user_id)).join("، ")}
گروه محل مبارزه: ${battleInfo?.chat_id || "نامشخص"}`
  );

  notice(id,`🏆 برنده میدان: ${winners.map(p=>name(p.user_id)).join("، ")}${texts.length?"\n"+texts.join("\n"):""}`);
 }
 await panel(api,id);
}
export function registerCombatV2(bot) {
 bot.hears(/^#مبارزه$/u,async(ctx,next)=>{
  if(!ctx.message?.reply_to_message?.from)return next();
  const target=ctx.message.reply_to_message.from;
  const a=String(ctx.from.id),b=String(target.id);
  if(a===b||target.is_bot)return ctx.reply("حریف معتبر نیست.");
  const r=createDuel(ctx.chat.id,a,b);
  if(r.error==="busy")return ctx.reply("یکی از بازیکنان درگیر مبارزه دیگری است.");
  if(r.error==="full")return ctx.reply("ظرفیت ۱۰۰ میدان فعال تکمیل است.");
  if(r.error)return ctx.reply("هر دو بازیکن باید ثبت‌نام کرده و سلاح معتبر تجهیز کرده باشند.");
  return ctx.reply(`⚔️ دعوت مبارزه شماره ${r.id}\n${name(a)} در برابر ${name(b)}\nبرای پذیرش: #پذیرش ${r.id}`);
 });
 bot.hears(/^#ساخت_مبارزه_گروهی\s+(آزاد|تیمی)$/u,async(ctx)=>{
  const uid=String(ctx.from.id),mode=ctx.match[1]==="تیمی"?"team":"free";
  if(!registered(uid)||!weapon(uid))return ctx.reply("ابتدا ثبت‌نام کن و سلاح معتبر تجهیز کن.");
  if(busy(uid))return ctx.reply("درگیر میدان دیگری هستی.");
  const count=db.prepare("SELECT COUNT(*) n FROM combat_battles_v2 WHERE status IN ('pending','active')").get().n;
  if(count>=MAX_ACTIVE)return ctx.reply("ظرفیت ۱۰۰ میدان فعال تکمیل است.");
  const info=db.prepare("INSERT INTO combat_battles_v2(chat_id,creator_id,mode,status,created_at) VALUES(?,?,?,'pending',?)").run(String(ctx.chat.id),uid,mode,now());
  const id=Number(info.lastInsertRowid);
  db.prepare("INSERT INTO combat_battle_players_v2(battle_id,user_id,team,turn_order) VALUES(?,?,?,0)").run(id,uid,mode==="team"?"سرخ":null);
  return ctx.reply(`میدان ${mode==="team"?"تیمی":"چندجانبه آزاد"} شماره ${id} ساخته شد.\nپیوستن: #پیوستن_به_مبارزه ${id} [سرخ/آبی برای تیمی]\nشروع توسط سازنده: #شروع_مبارزه ${id}`);
 });
 bot.hears(/^#پیوستن_به_مبارزه\s+(\d+)(?:\s+(سرخ|آبی))?$/u,async(ctx)=>{
  const id=Number(ctx.match[1]),uid=String(ctx.from.id),team=ctx.match[2]||null;
  const b=battle(id,ctx.chat.id);
  if(!b||b.status!=="pending"||b.mode==="duel")return ctx.reply("میدان برای پیوستن باز نیست.");
  if(!registered(uid)||!weapon(uid))return ctx.reply("ابتدا ثبت‌نام کن و سلاح معتبر تجهیز کن.");
  if(busy(uid))return ctx.reply("درگیر میدان دیگری هستی.");
  if(b.mode==="team"&&!team)return ctx.reply("برای پیوستن تیمی، سرخ یا آبی را مشخص کن.");
  if(b.mode==="free"&&team)return ctx.reply("در میدان آزاد نیازی به انتخاب تیم نیست.");
  const n=db.prepare("SELECT COUNT(*) n FROM combat_battle_players_v2 WHERE battle_id=?").get(id).n;
  if(n>=MAX_PLAYERS)return ctx.reply(`ظرفیت هر میدان ${MAX_PLAYERS} نفر است.`);
  if(b.mode==="team"&&team==="سرخ"&&db.prepare("SELECT 1 FROM combat_battle_players_v2 WHERE battle_id=? AND team='سرخ'").get(id)&&String(b.creator_id)===uid)return ctx.reply("تیم نامعتبر است.");
  try{
   db.prepare("INSERT INTO combat_battle_players_v2(battle_id,user_id,team,turn_order) VALUES(?,?,?,?)").run(id,uid,team||null,n);
   return ctx.reply(`${name(uid)} به میدان ${id} پیوست${team?`؛ تیم ${team}`:""}.`);
  }catch{return ctx.reply("قبلاً به این میدان پیوسته‌ای یا امکان پیوستن وجود ندارد.");}
 });
 bot.hears(/^#شروع_مبارزه\s+(\d+)$/u,async(ctx)=>{
  const id=Number(ctx.match[1]),uid=String(ctx.from.id),b=battle(id,ctx.chat.id);
  if(!b||b.creator_id!==uid)return ctx.reply("فقط سازنده میدان می‌تواند آن را شروع کند.");
  const r=startBattle(id,ctx.chat.id);
  if(r.error==="few")return ctx.reply("برای شروع حداقل دو بازیکن لازم است.");
  if(r.error==="weapon")return ctx.reply("همه شرکت‌کنندگان باید سلاح معتبر تجهیز کرده باشند.");
  if(r.error==="teams")return ctx.reply("برای نبرد تیمی باید هر دو تیم سرخ و آبی عضو داشته باشند.");
  if(r.error==="dead")return ctx.reply("سلامتی یکی از شرکت‌کنندگان صفر است؛ ابتدا باید با آیتم احیا شود.");
  if(r.error)return ctx.reply("این میدان قابل شروع نیست.");
  await panel(ctx.api,id);
 });
 bot.hears(/^#پذیرش\s+(\d+)$/u,async(ctx,next)=>{
  const id=Number(ctx.match[1]),uid=String(ctx.from.id),b=battle(id,ctx.chat.id);
  if(!b)return next();
  if(b.mode!=="duel"||b.status!=="pending"||b.invited_id!==uid)
   return ctx.reply("این شماره متعلق به میدان جدید است، اما دعوت معتبری برای تو وجود ندارد.");
  if(Number(b.created_at)+15*60<=now()){
   db.prepare("UPDATE combat_battles_v2 SET status='expired',phase='finished' WHERE id=? AND status='pending'").run(id);
   return ctx.reply("مهلت دعوت مبارزه تمام شده است.");
  }
  if(busyExcept(uid,id)||!weapon(uid))return ctx.reply("برای پذیرش باید آزاد باشی و سلاح معتبر تجهیز کرده باشی.");
  const alreadyJoined=db.prepare(
   "SELECT 1 FROM combat_battle_players_v2 WHERE battle_id=? AND user_id=?"
  ).get(id,uid);
  if(!alreadyJoined)
   db.prepare("INSERT INTO combat_battle_players_v2(battle_id,user_id,team,turn_order) VALUES(?,?,?,1)").run(id,uid,"B");
  const r=startBattle(id,ctx.chat.id);
  if(r.error==="dead")return ctx.reply("سلامتی یکی از شرکت‌کنندگان صفر است؛ ابتدا باید احیا شود.");
  if(r.error)return ctx.reply("شروع مبارزه انجام نشد.");
  await panel(ctx.api,id);
 });
 bot.hears(/^#استراحت\s+(\d+)$/u,async(ctx,next)=>{
  const id=Number(ctx.match[1]),uid=String(ctx.from.id);
  const b=battle(id,ctx.chat.id);
  if(!b)return next();
  const r=restTurn(id,uid,ctx.chat.id);
  if(r.error==="not_turn")return ctx.reply(`هنوز نوبت تو نیست؛ نوبت ${name(r.owner)} است.`);
  if(r.error==="timeout")return ctx.reply("مهلت نوبت تمام شده است.");
  if(r.error==="phase")return ctx.reply("در مهلت دفاع نمی‌توانی استراحت کنی.");
  if(r.error)return ctx.reply("استراحت در وضعیت فعلی ممکن نیست.");
  await panel(ctx.api,id);
 });
 bot.hears(/^#حرکت\s+(\d+)\s+([\s\S]{2,250})$/u,async(ctx,next)=>{
  const id=Number(ctx.match[1]),uid=String(ctx.from.id),raw=ctx.match[2];
  const b=battle(id,ctx.chat.id);
  if(!b)return next();
  if(b.status!=="active"||!player(id,uid))
   return ctx.reply("این شماره متعلق به میدان جدید است، اما تو شرکت‌کننده فعال آن نیستی.");
  // در میدان چندنفره، شناسه هدف در ابتدای متن با @ یا عدد مشخص می‌شود.
  let targetId=null,text=raw;
  const targetMatch=raw.match(/^(?:@|هدف\s*)?(\d{5,20})\s+([\s\S]+)$/u);
  if(targetMatch){targetId=targetMatch[1];text=targetMatch[2];}
  const r=submit(id,uid,ctx.chat.id,targetId,text);
  if(r.error==="energy")return ctx.reply(`انرژی کافی نیست؛ هزینه این حرکت ${r.required} واحد است و انرژی فعلی تو ${r.available} واحد است.`);
  if(r.error==="combo_phase")return ctx.reply("حرکت ترکیبی دفاع و حمله فقط وقتی مجاز است که در حال دفاع از حمله حریف باشی.");
  if(r.error==="short")return ctx.reply("رول باید توضیح معنادار و کافی داشته باشد؛ حرکت مستقل حدود ۳۰ نویسه محتوایی و حرکت ترکیبی برای هر بخش حداقل ۱۵ نویسه لازم دارد.");
  if(r.error==="racial")return ctx.reply("استفاده از قدرت‌های نژادی و فراطبیعی در مبارزه مجاز نیست.");
  if(r.error==="length")return ctx.reply("حداکثر طول رول ۲۵۰ نویسه است.");
  if(r.error==="not_turn")return ctx.reply(`هنوز نوبت تو نیست؛ نوبت ${name(r.owner)} است.`);
  if(r.error==="not_defender")return ctx.reply("در حال حاضر تو مدافع این حمله نیستی.");
  if(r.error==="defense_timeout")return ctx.reply("مهلت دفاع این حمله تمام شده است؛ نوبت حمله‌ات محفوظ است.");
  if(r.error==="timeout")return ctx.reply("مهلت ۳ دقیقه‌ای نوبت تمام شده است.");
  if(r.error==="target"||r.error==="target_after_defense")return ctx.reply("هدف معتبر نیست. در مبارزه چندنفره، شناسه تلگرامی هدف را ابتدای متن بنویس.");
  if(r.error==="not_player")return ctx.reply("تو شرکت‌کننده فعال این میدان نیستی.");
  if(r.error)return ctx.reply("این حرکت در وضعیت فعلی قابل ثبت نیست.");
  if(r.done){await awardWinner(ctx.api,id,r.ended);return;}
  await panel(ctx.api,id);
 });
  bot.callbackQuery(/^cb2_s:(\d+)$/u,async ctx=>{
   const id=Number(ctx.match[1]);
   const uid=String(ctx.from.id);
   const chatId=String(ctx.callbackQuery.message?.chat?.id||"");
   const b=battle(id,chatId);

   if(!b||b.status!=="active")
    return ctx.answerCallbackQuery({
     text:"میدان معتبر نیست.",
     show_alert:true
    });

   const surrender=db.transaction(()=>{
    const current=player(id,uid);

    if(!current)return {error:"not_player"};

    if(Number(current.active)!==1||Number(current.hp)<=0)
     return {error:"inactive"};

    const changed=db.prepare(
     "UPDATE combat_battle_players_v2 SET active=0 WHERE battle_id=? AND user_id=? AND active=1 AND hp>0"
    ).run(id,uid);

    if(changed.changes!==1)return {error:"inactive"};

    db.prepare(
     "INSERT INTO montadoria_character_stats(telegram_id,hp,energy,updated_at) VALUES(?,?,?,?) ON CONFLICT(telegram_id) DO UPDATE SET hp=excluded.hp,energy=excluded.energy,updated_at=excluded.updated_at"
    ).run(
     uid,
     Number(current.hp),
     Number(current.energy),
     now()
    );

    return {hp:Number(current.hp)};
   });

   const result=surrender();

   if(result.error){
    return ctx.answerCallbackQuery({
     text:result.error==="not_player"
      ?"تو بازیکن این مبارزه نیستی."
      :"قبلاً از میدان خارج شده‌ای یا سلامتت صفر است.",
     show_alert:true
    });
   }

   const ended=checkEnd(id);

   notice(
    id,
    name(uid)+" تسلیم شد و با "+result.hp+
    " واحد سلامت باقی‌مانده از میدان خارج شد. دارایی‌های او قابل تصاحب نیست."
   );

   if(ended)await awardWinner(ctx.api,id,ended);
   else await panel(ctx.api,id);

   await ctx.answerCallbackQuery({
    text:"تسلیم ثبت شد؛ سلامت باقی‌مانده حفظ شد."
   });
  });

 bot.callbackQuery(/^cb2_eq:(\d+)$/u,async ctx=>{
  const id=Number(ctx.match[1]),uid=String(ctx.from.id),b=battle(id,ctx.callbackQuery.message?.chat?.id);
  if(!b||b.status!=="active"||b.mode!=="duel"||!player(id,uid))return ctx.answerCallbackQuery({text:"پایان توافقی فقط در دوئل دونفره در دسترس است.",show_alert:true});
  if(b.end_request_by)return ctx.answerCallbackQuery({text:"درخواست پایان دیگری در انتظار است.",show_alert:true});
  db.prepare("UPDATE combat_battles_v2 SET end_request_by=?,last_notice=? WHERE id=? AND status='active' AND end_request_by IS NULL")
   .run(uid,`${name(uid)} درخواست پایان توافقی داده است.`,id);
  await panel(ctx.api,id);await ctx.answerCallbackQuery({text:"درخواست پایان ثبت شد."});
 });
 for(const action of ["ea","er","ec"]){
  bot.callbackQuery(new RegExp(`^cb2_${action}:(\\d+)$`,"u"),async ctx=>{
   const id=Number(ctx.match[1]),uid=String(ctx.from.id),b=battle(id,ctx.callbackQuery.message?.chat?.id);
   if(!b||b.status!=="active"||b.mode!=="duel"||!b.end_request_by||!player(id,uid))return ctx.answerCallbackQuery({text:"درخواست فعالی وجود ندارد.",show_alert:true});
   const requester=String(b.end_request_by);
   if(action==="ec"&&uid!==requester)return ctx.answerCallbackQuery({text:"فقط درخواست‌دهنده می‌تواند لغو کند.",show_alert:true});
   if(action!=="ec"&&uid===requester)return ctx.answerCallbackQuery({text:"برای پاسخ باید بازیکن دیگری باشی.",show_alert:true});
   if(action==="ea"){
    db.prepare("UPDATE combat_battles_v2 SET status='draw',phase='finished',deadline_at=NULL,defense_deadline_at=NULL,end_request_by=NULL,last_notice='پایان توافقی با موافقت بازیکنان ثبت شد.' WHERE id=?").run(id);
    const battleInfo=db.prepare("SELECT chat_id FROM combat_battles_v2 WHERE id=?").get(id);
    const participants=db.prepare("SELECT user_id FROM combat_battle_players_v2 WHERE battle_id=?").all(id);
    await sendCombatReport(ctx.api,`combat-v2:${id}:mutual-end`,
     `🤝 پایان توافقی مبارزه مونتادوریا\nشماره میدان: ${id}\nشرکت‌کنندگان: ${participants.map(p=>name(p.user_id)).join("، ")}\nگروه محل مبارزه: ${battleInfo?.chat_id || "نامشخص"}`);
   }else{
    db.prepare("UPDATE combat_battles_v2 SET end_request_by=NULL,last_notice=? WHERE id=?")
     .run(action==="er"?`${name(uid)} درخواست پایان را رد کرد.`:"درخواست پایان لغو شد.",id);
   }
   await panel(ctx.api,id);await ctx.answerCallbackQuery({text:action==="ea"?"پایان توافقی ثبت شد.":action==="er"?"درخواست رد شد.":"درخواست لغو شد."});
  });
 }
 bot.hears(/^#راهنمای_مبارزه$/u,async(ctx)=>{
  await ctx.reply(`⚔️ راهنمای مبارزه مونتادوریا

دوئل: روی پیام حریف ریپلای کن و #مبارزه بفرست.
پذیرش: #پذیرش شماره

ساخت میدان چندنفره:
#ساخت_مبارزه_گروهی آزاد
یا
#ساخت_مبارزه_گروهی تیمی

پیوستن:
#پیوستن_به_مبارزه شماره
در حالت تیمی:
#پیوستن_به_مبارزه شماره سرخ
#پیوستن_به_مبارزه شماره آبی

شروع توسط سازنده:
#شروع_مبارزه شماره

حرکت:
#حرکت شماره متن حرکت
استراحت و بازیابی ۲۰ انرژی:
#استراحت شماره
در میدان چندنفره برای تعیین هدف، شناسه تلگرامی هدف را ابتدای متن بنویس.

برای دفاع و ضدحمله در یک پیام:
دفاع: توضیح دفاع | حمله: توضیح حمله

⏳ زمان کل هر نوبت: ۳ دقیقه
🛡 مهلت دفاع: ۱۵ ثانیه
حداکثر ۱۲ شرکت‌کننده در هر میدان و ۱۰۰ میدان هم‌زمان.
رول باید معنادار باشد؛ قدرت‌های نژادی در مبارزه مجاز نیستند.`);
 });
 const timer=setInterval(async()=>{
  flushCombatReports(bot.api,20).catch(e=>console.error("Central combat report retry error:",e));
  db.prepare("UPDATE combat_battles_v2 SET status='expired',phase='finished' WHERE mode='duel' AND status='pending' AND created_at<=?").run(now()-15*60);
  const due=db.prepare(`SELECT id FROM combat_battles_v2 WHERE status='active' AND
  ((phase='attack' AND deadline_at<=?) OR (phase='defense' AND defense_deadline_at<=?)) ORDER BY id LIMIT 100`).all(now(),now());
  for(const row of due){
   try{
    const r=processTimeout(row.id);
    if(r?.cancelled){
     notice(row.id,`مبارزه لغو شد. ${r.penalties.map(x=>`${name(x.id)}: ${x.result?.lostXP||0} XP`).join("\n")}`);
     const battleInfo=db.prepare("SELECT chat_id FROM combat_battles_v2 WHERE id=?").get(row.id);
     await sendCombatReport(bot.api,`combat-v2:${row.id}:timeout-cancel`,
      `⛓️ لغو مبارزه مونتادوریا\nشماره میدان: ${row.id}\nعلت: ازدست‌رفتن دو نوبت اصلی\nکسر XP: ${r.penalties.map(x=>`${name(x.id)}: ${x.result?.lostXP||0} XP`).join("، ")}\nگروه محل مبارزه: ${battleInfo?.chat_id || "نامشخص"}`);
    }
    if(r?.ended)await awardWinner(bot.api,row.id,r.ended);else await panel(bot.api,row.id);
   }catch(e){console.error("Combat V2 timeout error:",e);}
  }
 },1000);
 timer.unref?.();
}
