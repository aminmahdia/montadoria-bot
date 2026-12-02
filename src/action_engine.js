import db from "./database.js";
import {
 applyCombatItemEffect,
 refreshCombatPanel
} from "./combat_v2.js";

const EFFECT_LIMITS = {
 heal_hp:100,
 restore_energy:100,
 revive:100,
 add_xp:100000,
 add_money:1000000000
};

const EFFECT_NAMES = {
 heal_hp:"بازیابی سلامتی",
 restore_energy:"بازیابی انرژی",
 revive:"احیای شخصیت",
 add_xp:"افزایش XP",
 add_money:"افزایش پول"
};

const TYPE_ALIASES = {
 "سلامتی":"heal_hp",
 "انرژی":"restore_energy",
 "احیا":"revive",
 "تجربه":"add_xp",
 "پول":"add_money"
};

const SCOPE_ALIASES = {
 "هرجا":"both",
 "جهانی":"world",
 "مبارزه":"combat"
};

const normalize = value => String(value ?? "")
 .trim().replace(/\s+/g," ")
 .replace(/ي/g,"ی").replace(/ك/g,"ک")
 .toLocaleLowerCase("fa-IR");

const latinDigits = value => String(value ?? "").replace(/[۰-۹٠-٩]/g,c=>({
 "۰":"0","۱":"1","۲":"2","۳":"3","۴":"4","۵":"5","۶":"6","۷":"7","۸":"8","۹":"9",
 "٠":"0","١":"1","٢":"2","٣":"3","٤":"4","٥":"5","٦":"6","٧":"7","٨":"8","٩":"9"
})[c]);

function isManager(ctx) {
 const role=db.prepare("SELECT role FROM users WHERE telegram_id=?")
  .get(String(ctx.from.id))?.role;
 return String(process.env.OWNER_ID||"")===String(ctx.from.id) ||
  ["owner","moderator","admin"].includes(String(role||"").toLowerCase());
}

function ensureStats(userId) {
 db.prepare("INSERT OR IGNORE INTO montadoria_character_stats(telegram_id) VALUES(?)")
  .run(String(userId));
 return db.prepare(`
  SELECT hp,max_hp,energy,max_energy
  FROM montadoria_character_stats WHERE telegram_id=?
 `).get(String(userId));
}

function activeBattle(userId) {
 return db.prepare(`
  SELECT b.id,b.chat_id,b.phase,b.turn_owner_id,b.deadline_at,
         p.hp,p.energy,p.active
  FROM combat_battles_v2 b
  JOIN combat_battle_players_v2 p ON p.battle_id=b.id
  WHERE b.status='active' AND p.user_id=?
  ORDER BY b.id LIMIT 1
 `).get(String(userId));
}

function calculateLevel(xp) {
 let level=1;
 while(xp>=Math.floor(100*Math.pow(level,1.5))){
  level++;
  if(level>1000)break;
 }
 return level;
}

function applyWorldEffect(userId, type, value) {
 const user=db.prepare("SELECT xp,level,money FROM users WHERE telegram_id=?")
  .get(String(userId));
 if(!user)return {error:"user"};

 const stats=ensureStats(userId);
 const amount=Number(value);
 const updatedAt=Math.floor(Date.now()/1000);

 if(type==="heal_hp"){
  if(Number(stats.hp)<=0)return {error:"dead"};
  const hp=Math.min(Number(stats.max_hp),Number(stats.hp)+amount);
  if(hp===Number(stats.hp))return {error:"full_hp"};
  db.prepare("UPDATE montadoria_character_stats SET hp=?,updated_at=? WHERE telegram_id=?")
   .run(hp,updatedAt,String(userId));
  return {message:`سلامتی ${hp-Number(stats.hp)} واحد افزایش یافت.`,hp,energy:Number(stats.energy)};
 }

 if(type==="restore_energy"){
  const energy=Math.min(Number(stats.max_energy),Number(stats.energy)+amount);
  if(energy===Number(stats.energy))return {error:"full_energy"};
  db.prepare("UPDATE montadoria_character_stats SET energy=?,updated_at=? WHERE telegram_id=?")
   .run(energy,updatedAt,String(userId));
  return {message:`انرژی ${energy-Number(stats.energy)} واحد افزایش یافت.`,hp:Number(stats.hp),energy};
 }

 if(type==="revive"){
  if(Number(stats.hp)>0)return {error:"not_dead"};
  const hp=Math.min(Number(stats.max_hp),amount);
  db.prepare("UPDATE montadoria_character_stats SET hp=?,updated_at=? WHERE telegram_id=?")
   .run(hp,updatedAt,String(userId));
  return {message:`شخصیت احیا شد؛ سلامتی فعلی ${hp} است.`,hp,energy:Number(stats.energy)};
 }

 if(type==="add_xp"){
  const oldXP=Number(user.xp||0);
  const newXP=oldXP+amount;
  if(!Number.isSafeInteger(newXP))return {error:"limit"};
  const level=calculateLevel(newXP);
  db.prepare("UPDATE users SET xp=?,level=?,updated_at=? WHERE telegram_id=?")
   .run(newXP,level,new Date().toISOString(),String(userId));
  return {message:`${amount} XP اضافه شد؛ سطح فعلی ${level}.`};
 }

 if(type==="add_money"){
  const money=Number(user.money||0)+amount;
  if(!Number.isSafeInteger(money))return {error:"limit"};
  db.prepare("UPDATE users SET money=?,updated_at=? WHERE telegram_id=?")
   .run(money,new Date().toISOString(),String(userId));
  return {message:`${amount.toLocaleString("en-US")} واحد پول اضافه شد.`};
 }

 return {error:"unsupported"};
}

function findItemReference(reference) {
 const rows=db.prepare("SELECT item_code,name FROM shop_catalog").all();
 const value=normalize(reference);
 const byCode=rows.filter(x=>normalize(x.item_code)===value);
 if(byCode.length===1)return {item:byCode[0]};
 const byName=rows.filter(x=>normalize(x.name)===value);
 if(byName.length===1)return {item:byName[0]};
 if(byName.length>1)return {error:"duplicate"};
 return {error:"missing"};
}

export function registerActionEngine(bot) {
 db.exec(`
  CREATE TABLE IF NOT EXISTS montadoria_item_actions (
   item_code TEXT PRIMARY KEY,
   effect_type TEXT NOT NULL,
   effect_value INTEGER NOT NULL,
   context TEXT NOT NULL DEFAULT 'both',
   active INTEGER NOT NULL DEFAULT 1,
   updated_by TEXT,
   updated_at INTEGER NOT NULL
  );
 `);

 // افزودن اقلام پایه به داروخانه، بدون حذف یا بازنویسی اطلاعات قبلی
 const pharmacy=db.prepare(`
  SELECT store_id FROM shop_stores
  WHERE market='بازار اصلی' AND name='داروخانه' LIMIT 1
 `).get();

 if(pharmacy){
  const addItem=db.prepare(`
   INSERT INTO shop_catalog
    (item_code,name,buy_price,sell_price,description,active,created_at,store_id)
   VALUES(?,?,?,?,?,1,?,?)
   ON CONFLICT(item_code) DO UPDATE SET
    store_id=COALESCE(shop_catalog.store_id,excluded.store_id)
  `);
  addItem.run("health_potion","معجون سلامتی",250,125,"بازیابی ۴۰ واحد سلامتی",Date.now(),pharmacy.store_id);
  addItem.run("energy_potion","معجون انرژی",220,110,"بازیابی ۴۰ واحد انرژی",Date.now(),pharmacy.store_id);
  addItem.run("revival_tonic","معجون احیا",900,450,"احیای شخصیت با ۳۰ واحد سلامتی",Date.now(),pharmacy.store_id);
 }

 const seedEffect=db.prepare(`
  INSERT OR IGNORE INTO montadoria_item_actions
   (item_code,effect_type,effect_value,context,active,updated_at)
  VALUES(?,?,?,?,1,?)
 `);
 for(const row of [
  ["medicine","heal_hp",20,"both"],
  ["health_potion","heal_hp",40,"both"],
  ["energy_potion","restore_energy",40,"both"],
  ["revival_tonic","revive",30,"world"]
 ]){
  if(db.prepare("SELECT 1 FROM shop_catalog WHERE item_code=?").get(row[0]))
   seedEffect.run(...row,Math.floor(Date.now()/1000));
 }

 // تعریف یا تغییر اثر یک کالا توسط مدیر
 bot.hears(/^#تعریف_اثر\s+(.+)\s+(heal_hp|restore_energy|revive|add_xp|add_money|سلامتی|انرژی|احیا|تجربه|پول)\s+([0-9۰-۹٠-٩]+)\s+(both|world|combat|هرجا|جهانی|مبارزه)$/u,async ctx=>{
  if(!isManager(ctx))return ctx.reply("فقط مدیر یا مالک اجازه تعریف اثر دارد.");

  const match=ctx.match;
  const ref=match[1].trim();
  const type=TYPE_ALIASES[match[2]]||match[2];
  const value=Number(latinDigits(match[3]));
  const context=SCOPE_ALIASES[match[4]]||match[4];

  const found=findItemReference(ref);
  if(found.error==="duplicate")return ctx.reply("نام کالا تکراری است؛ کد کالا را وارد کن.");
  if(found.error)return ctx.reply("کالا در فهرست فروشگاه پیدا نشد.");

  if(!Number.isSafeInteger(value)||value<1||value>EFFECT_LIMITS[type])
   return ctx.reply(`مقدار باید بین ۱ تا ${EFFECT_LIMITS[type]} باشد.`);

  if(["revive","add_xp","add_money"].includes(type)&&context!=="world")
   return ctx.reply("این اثر فقط خارج از مبارزه قابل تعریف است.");

  if(!["world","combat","both"].includes(context))
   return ctx.reply("محدوده باید world، combat یا both باشد.");

  if(context!=="world"&&!["heal_hp","restore_energy"].includes(type))
   return ctx.reply("این نوع اثر فقط خارج از مبارزه پشتیبانی می‌شود.");

  db.prepare(`
   INSERT INTO montadoria_item_actions
    (item_code,effect_type,effect_value,context,active,updated_by,updated_at)
   VALUES(?,?,?,?,1,?,?)
   ON CONFLICT(item_code) DO UPDATE SET
    effect_type=excluded.effect_type,
    effect_value=excluded.effect_value,
    context=excluded.context,
    active=1,
    updated_by=excluded.updated_by,
    updated_at=excluded.updated_at
  `).run(found.item.item_code,type,value,context,String(ctx.from.id),Math.floor(Date.now()/1000));

  return ctx.reply(
   `اثر کالا ثبت شد.\\nکالا: ${found.item.name}\\nاثر: ${EFFECT_NAMES[type]}\\nمقدار: ${value}\\nمحدوده: ${context}`
  );
 });

 // حذف اثر یک کالا
 bot.hears(/^#حذف_اثر\s+(.+)$/u,async ctx=>{
  if(!isManager(ctx))return ctx.reply("فقط مدیر یا مالک اجازه حذف اثر دارد.");
  const found=findItemReference(ctx.match[1]);
  if(found.error)return ctx.reply("کالا پیدا نشد یا نام آن تکراری است؛ از کد کالا استفاده کن.");
  const result=db.prepare("DELETE FROM montadoria_item_actions WHERE item_code=?")
   .run(found.item.item_code);
  return ctx.reply(result.changes?"اثر کالا حذف شد؛ خود کالا و موجودی کاربران باقی ماند.":"برای این کالا اثری ثبت نشده بود.");
 });

 // فهرست اثرهای ثبت‌شده
 bot.hears(/^#فهرست_اثرها$/u,async ctx=>{
  if(!isManager(ctx))return ctx.reply("فقط مدیر یا مالک اجازه مشاهده فهرست اثرها را دارد.");
  const rows=db.prepare(`
   SELECT c.item_code,c.name,a.effect_type,a.effect_value,a.context
   FROM montadoria_item_actions a
   JOIN shop_catalog c ON c.item_code=a.item_code
   WHERE a.active=1 ORDER BY c.name
  `).all();
  if(!rows.length)return ctx.reply("هنوز اثری تعریف نشده است.");
  return ctx.reply("فهرست اثرهای فعال:\\n\\n"+rows.map(x=>
   `${x.name} [${x.item_code}]\\n${EFFECT_NAMES[x.effect_type]||x.effect_type}: ${x.effect_value}\\nمحدوده: ${x.context}`
  ).join("\\n\\n"));
 });

 // مصرف یک واحد از کالا
 bot.hears(/^#استفاده\s+(.+)$/u,async ctx=>{
  const uid=String(ctx.from.id);
  const reference=ctx.match[1].trim();
  let result;

  try{
   result=db.transaction(()=>{
    const rows=db.prepare(`
     SELECT c.item_code,c.name,a.effect_type,a.effect_value,a.context,
            a.active AS action_active,pi.quantity
     FROM player_inventory pi
     JOIN shop_catalog c ON c.item_code=pi.item_code
     JOIN montadoria_item_actions a ON a.item_code=c.item_code
     WHERE pi.telegram_id=? AND pi.quantity>0 AND a.active=1
    `).all(uid);

    const value=normalize(reference);
    const matches=rows.filter(x=>
     normalize(x.item_code)===value||normalize(x.name)===value
    );
    if(!matches.length)return {error:"item"};
    if(matches.length>1)return {error:"duplicate"};
    const item=matches[0];

    const battle=activeBattle(uid);
    if(battle&&item.context==="world")return {error:"in_combat"};
    if(!battle&&item.context==="combat")return {error:"not_in_combat"};

    let applied;
    if(battle){
     applied=applyCombatItemEffect(
      Number(battle.id),uid,ctx.chat.id,item.effect_type,Number(item.effect_value)
     );
     if(applied.outside)return {error:"not_in_combat"};
    }else{
     applied=applyWorldEffect(uid,item.effect_type,Number(item.effect_value));
    }

    if(applied.error)return applied;

    const consumed=db.prepare(`
     UPDATE player_inventory SET quantity=quantity-1
     WHERE telegram_id=? AND item_code=? AND quantity>=1
    `).run(uid,item.item_code);
    if(consumed.changes!==1)throw new Error("INVENTORY_RACE");

    db.prepare(`
     DELETE FROM player_inventory
     WHERE telegram_id=? AND item_code=? AND quantity<=0
    `).run(uid,item.item_code);

    return {
     itemName:item.name,
     message:applied.message||
      (item.effect_type==="heal_hp"?`سلامتی: ${applied.hp}/100`:`انرژی: ${applied.energy}/100`),
     hp:applied.hp,
     energy:applied.energy,
     battleId:applied.battleId||null
    };
   })();
  }catch(error){
   console.error("Action Engine item-use error:",error);
   return ctx.reply("مصرف کالا انجام نشد؛ موجودی و وضعیت شخصیت تغییر نکرد.");
  }

  const errors={
   item:"این کالا در کیف تو نیست یا برای آن اثری تعریف نشده است.",
   duplicate:"نام کالا تکراری است؛ برای مصرف باید نام دقیق و یکتای کالا مشخص باشد.",
   in_combat:"این کالا فقط خارج از مبارزه قابل استفاده است.",
   not_in_combat:"این کالا فقط در جریان مبارزه قابل استفاده است.",
   other_chat:"آیتم را باید در همان گروهی مصرف کنی که مبارزه در آن جریان دارد.",
   dead:"شخصیت در این میدان از مبارزه خارج شده است.",
   turn:"مصرف آیتم در مبارزه فقط در نوبت حمله خودت مجاز است.",
   timeout:"مهلت نوبت تمام شده است.",
   full_hp:"سلامتی در حال حاضر کامل است.",
   full_energy:"انرژی در حال حاضر کامل است.",
   not_dead:"شخصیت زنده است و به آیتم احیا نیاز ندارد.",
   unsupported:"این اثر در مبارزه قابل اجرا نیست.",
   user:"حساب شخصیت پیدا نشد."
  };
  if(result?.error)return ctx.reply(errors[result.error]||"این آیتم در وضعیت فعلی قابل استفاده نیست.");

  if(result.battleId){
   try{await refreshCombatPanel(ctx.api,result.battleId);}
   catch(error){console.error("Action Engine panel refresh error:",error);}
  }

  const details=[
   `✅ ${result.itemName} مصرف شد.`,
   result.message,
   result.hp!==undefined?`سلامتی: ${result.hp}/100`:null,
   result.energy!==undefined?`انرژی: ${result.energy}/100`:null
  ].filter(Boolean).join("\\n");

  return ctx.reply(details);
 });

 // نمایش وضعیت شخصیت
 bot.hears(/^#وضعیت_شخصیت$/u,async ctx=>{
  const uid=String(ctx.from.id);
  if(!db.prepare("SELECT 1 FROM users WHERE telegram_id=?").get(uid))
   return ctx.reply("ابتدا در مونتادوریا ثبت‌نام کن.");

  const battle=activeBattle(uid);
  if(battle){
   return ctx.reply(
    `وضعیت شخصیت در مبارزه شماره ${battle.id}\\n`+
    `سلامتی: ${battle.hp}/100\\nانرژی: ${battle.energy}/100`
   );
  }

  const stats=ensureStats(uid);
  return ctx.reply(
   `وضعیت شخصیت\\n\\n❤️ سلامتی: ${stats.hp}/${stats.max_hp}\\n⚡ انرژی: ${stats.energy}/${stats.max_energy}`
  );
 });

 bot.hears(/^#راهنمای_آیتم$/u,async ctx=>{
  return ctx.reply(
   "استفاده از کالا:\\n#استفاده نام کالا\\n\\n"+
   "مشاهده وضعیت:\\n#وضعیت_شخصیت\\n\\n"+
   "تعریف اثر توسط مدیر:\\n#تعریف_اثر نام کالا نوع اثر مقدار محدوده\\n\\n"+
   "نوع اثرها:\\nسلامتی، انرژی، احیا، تجربه، پول\\n"+
   "محدوده:\\nهرجا، جهانی، مبارزه\\n\\n"+
   "نمونه:\\n#تعریف_اثر معجون سلامتی سلامتی ۴۰ هرجا\\n"+
   "#تعریف_اثر معجون انرژی انرژی ۴۰ هرجا"
  );
 });
}
