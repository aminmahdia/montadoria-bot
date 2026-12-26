import db from "./database.js";

const OWNER_ID = String(process.env.OWNER_ID || "");

db.exec(`
  CREATE TABLE IF NOT EXISTS montadoria_group_assistant_settings (
    chat_id TEXT PRIMARY KEY,
    enabled INTEGER NOT NULL DEFAULT 0,
    updated_by TEXT,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS montadoria_chat_knowledge (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    question TEXT NOT NULL,
    answer TEXT NOT NULL,
    keywords TEXT NOT NULL DEFAULT '',
    active INTEGER NOT NULL DEFAULT 1,
    created_by TEXT NOT NULL,
    updated_by TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
`);


// MONTADORIA_DEFAULT_KNOWLEDGE
const defaultKnowledge = [
  ["سلام", "درود بر شما. ورودتان را به محفل مونتادوریا خوشامد می‌گویم. امیدوارم امروز با خبرهای خوب آمده باشید؛ هرچند در این سرزمین، خبر خوب کمیاب‌تر از وفاداری سیاسی است.", "سلام، درود، احوالپرسی"],
  ["خوبی؟", "در بهترین وضعیت ممکن؛ هنوز کسی اعلام جنگ نکرده و خزانه هم فعلاً از من شکایتی ندارد. شما چطورید؟", "خوبی، چطوری، حالت چطوره"],
  ["کی هستی؟", "من دستیار اطلاعاتی مونتادوریا هستم؛ ناظر گفت‌وگوها و نگهبان پاسخ‌هایی که در اختیارم گذاشته‌اند. البته ناظر بودنم به معنای دخالت در امور خاندان‌ها نیست.", "تو کی هستی، اسمت چیه، معرفی"],
  ["چه خبر؟", "ظاهراً آرامش برقرار است؛ همان آرامشی که معمولاً پیش از یک رسوایی بزرگ دیده می‌شود.", "خبر، چه خبر، اخبار"],
  ["خسته‌ام", "گاهی حتی استوارترین ستون‌های یک قصر نیز به اندکی سکوت نیاز دارند. کمی آسوده باشید؛ دنیا بدون حضور شما هم چند لحظه دوام می‌آورد.", "خستگی، خسته، بی حوصله"],
  ["خداحافظ", "بدرود. امیدوارم بازگشتتان باشکوه‌تر از رفتنتان باشد.", "خداحافظ، فعلا، بدرود، رفتن"],
  ["چرا جواب نمی‌دهی؟", "سکوت نیز نوعی پاسخ است؛ البته اگر اطلاعاتی در اختیارم باشد، از دریغ کردنش لذتی نمی‌برم.", "چرا ساکتی، جواب بده، پاسخ"],
  ["دعوا نکنید", "آقایان و بانوان، خواهش می‌کنم. اینجا محفل اشراف است، نه میدان حراج آبرو!", "دعوا، بحث، درگیری، آرام باشید"],
  ["شوخی", "شوخی کردن هنر است؛ به شرط آنکه قربانی آن، اعتبار خاندان خودتان نباشد.", "شوخی، خنده، طنز"],
  ["قدرت چیست؟", "قدرت را با صدای بلند اعلام نمی‌کنند؛ معمولاً دیگران آن را در سکوت احساس می‌کنند.", "قدرت، اقتدار، نفوذ"],
  ["احترام مهم است؟", "احترام را نمی‌توان با فرمان به دست آورد؛ اما می‌توان با رفتار شایسته آن را حفظ کرد. البته بعضی‌ها هنوز این تفاوت ظریف را نیاموخته‌اند.", "احترام، ادب، رفتار"],
  ["اینجا چه کار می‌کنی؟", "فعلاً مشغول پاسخ‌گویی‌ام و مراقبم گفت‌وگوها از مسیر خود خارج نشوند. وظیفه‌ای ساده، در محفل‌هایی که هیچ چیز ساده نیست.", "وظیفه، کار، اینجا"],
  ["مونتادوریا چیست؟", "مونتادوریا صرفاً نام یک سرزمین نیست؛ مجموعه‌ای از خاندان‌ها، پیمان‌ها، رقابت‌ها و روایت‌هایی است که هر کدام سهمی در تاریخ آن دارند.", "مونتادوریا، سرزمین، کشور، دنیا"],
  ["خاندان‌ها", "هر خاندان گذشته، اعتبار و راه خودش را دارد. برای داوری درباره آن‌ها بهتر است به تاریخ ثبت‌شده‌شان رجوع کنیم؛ شایعه، سند معتبری نیست.", "خاندان، خانواده، خاندان ها"],
  ["قانون چیست؟", "قانون برای آن است که نظم تنها به خواست قدرتمندان وابسته نباشد. حتی باشکوه‌ترین قصرها نیز بدون نظم، چیزی جز دیوارهای بلند نیستند.", "قانون، قوانین، نظم"],
  ["راز داری؟", "رازها را باید با احتیاط نگه داشت؛ به‌خصوص در سرزمینی که دیوارها هم گاهی گوش دارند.", "راز، مخفی، محرمانه"],
  ["حوصله‌ام سر رفته", "پس شاید زمان آن رسیده که به جای شمردن لحظه‌ها، ماجرایی خلق کنید. البته ترجیحاً ماجرایی که به آتش‌سوزی قصر ختم نشود.", "حوصله، بی حوصله، سرگرمی"],
  ["تو باهوشی؟", "به اندازه اطلاعاتی که در اختیارم گذاشته‌اند، می‌توانم مفید باشم. ادعای دانایی مطلق را به کسانی واگذار می‌کنم که معمولاً کمتر از همه می‌دانند.", "باهوش، هوش، دانا"],
  ["ممنون", "انجام وظیفه بود. سپاسگزاری شما از بسیاری از فرمان‌های پرطمطراق دلپذیرتر است.", "ممنون، مرسی، متشکرم، سپاس"],
  ["کسی اینجاست؟", "بله، من حضور دارم. هرچند حضور من احتمالاً از حضور بعضی اشراف کم‌هزینه‌تر است.", "هستی، کسی هست، حضور"]
];

const insertDefaultKnowledge = db.prepare(`
  INSERT INTO montadoria_chat_knowledge
    (question, answer, keywords, created_by, created_at, updated_at)
  VALUES (?, ?, ?, 'system', ?, ?)
`);

const defaultKnowledgeExists = db.prepare(`
  SELECT id FROM montadoria_chat_knowledge
  WHERE question = ? LIMIT 1
`);

const seedTime = new Date().toISOString();

for (const [question, answer, keywords] of defaultKnowledge) {
  if (!defaultKnowledgeExists.get(question)) {
    insertDefaultKnowledge.run(question, answer, keywords, seedTime, seedTime);
  }
}

const now = () => new Date().toISOString();

function normalize(value = "") {
  return String(value)
    .toLowerCase()
    .replace(/[يى]/g, "ی")
    .replace(/ك/g, "ک")
    .replace(/[\u200c\u200f\u202a-\u202e]/g, " ")
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function tokens(value) {
  return normalize(value).split(" ").filter(word => word.length > 1);
}

function isGroup(ctx) {
  return ["group", "supergroup"].includes(ctx.chat?.type);
}

function isAuthorized(ctx) {
  const telegramId = String(ctx.from?.id || "");

  if (!telegramId) return false;
  if (OWNER_ID && telegramId === OWNER_ID) return true;

  const user = db.prepare(`
    SELECT role FROM users WHERE telegram_id = ?
  `).get(Number(telegramId));

  return ["owner", "moderator", "admin"].includes(user?.role);
}

function getSetting(chatId) {
  return db.prepare(`
    SELECT enabled FROM montadoria_group_assistant_settings
    WHERE chat_id = ?
  `).get(String(chatId));
}

function setSetting(chatId, enabled, userId) {
  db.prepare(`
    INSERT INTO montadoria_group_assistant_settings
      (chat_id, enabled, updated_by, updated_at)
    VALUES (?, ?, ?, ?)
    ON CONFLICT(chat_id) DO UPDATE SET
      enabled = excluded.enabled,
      updated_by = excluded.updated_by,
      updated_at = excluded.updated_at
  `).run(String(chatId), enabled, String(userId), now());
}

function findAnswer(message) {
  const query = normalize(message);
  const queryTokens = new Set(tokens(query));

  if (!query || queryTokens.size === 0) return null;

  const entries = db.prepare(`
    SELECT id, question, answer, keywords
    FROM montadoria_chat_knowledge
    WHERE active = 1
  `).all();

  let best = null;
  let bestScore = 0;

  for (const entry of entries) {
    const question = normalize(entry.question);
    const keywords = normalize(entry.keywords);
    const searchable = normalize(`${question} ${keywords}`);
    const searchableTokens = new Set(tokens(searchable));

    let score = 0;

    for (const word of queryTokens) {
      if (searchableTokens.has(word)) score += 1;
    }

    if (
      question.length >= 4 &&
      (query.includes(question) || question.includes(query))
    ) {
      score += 5;
    }

    if (score > bestScore) {
      bestScore = score;
      best = entry;
    }
  }

  return bestScore >= 2 ? best : null;
}

function helpText() {
  return [
    "راهنمای دستیار اطلاعاتی مونتادوریا",
    "",
    "#دستیار_روشن",
    "#دستیار_خاموش",
    "#دستیار_وضعیت",
    "#دستیار_راهنما",
    "",
    "مدیریت بانک اطلاعاتی (فقط مالک و مدیران ربات):",
    "#دستیار_افزودن پرسش | پاسخ | کلیدواژه‌ها",
    "#دستیار_ویرایش شناسه | پرسش | پاسخ | کلیدواژه‌ها",
    "#دستیار_حذف شناسه",
    "#دستیار_غیرفعال شناسه",
    "#دستیار_فعال شناسه",
    "#دستیار_فهرست",
    "",
    "نمونه افزودن:",
    "#دستیار_افزودن پایتخت مونتادوریا کجاست؟ | پایتخت مونتادوریا ... | پایتخت، شهر، پایتخت کشور"
  ].join("\n");
}

function parseFields(value) {
  return value.split("|").map(item => item.trim());
}

export function registerGroupAssistant(bot) {
  bot.on("message:text", async ctx => {
    const text = ctx.msg.text.trim();
    const chatId = String(ctx.chat.id);
    const userId = String(ctx.from?.id || "");

    if (text.startsWith("#دستیار_راهنما")) {
      return ctx.reply(helpText());
    }

    if (text.startsWith("#دستیار_")) {
      if (!isGroup(ctx)) {
        return ctx.reply("دستورات دستیار باید داخل گروه اجرا شوند.");
      }

      if (
        text.startsWith("#دستیار_افزودن") ||
        text.startsWith("#دستیار_ویرایش") ||
        text.startsWith("#دستیار_حذف") ||
        text.startsWith("#دستیار_فعال") ||
        text.startsWith("#دستیار_غیرفعال") ||
        text.startsWith("#دستیار_فهرست")
      ) {
        if (!isAuthorized(ctx)) {
          return ctx.reply("شما اجازه مدیریت بانک اطلاعاتی را ندارید.");
        }
      }

      if (text === "#دستیار_روشن") {
        setSetting(chatId, 1, userId);
        return ctx.reply("دستیار اطلاعاتی در این گروه روشن شد.");
      }

      if (text === "#دستیار_خاموش") {
        setSetting(chatId, 0, userId);
        return ctx.reply("دستیار اطلاعاتی در این گروه خاموش شد.");
      }

      if (text === "#دستیار_وضعیت") {
        const setting = getSetting(chatId);
        return ctx.reply(
          setting?.enabled
            ? "وضعیت دستیار: روشن"
            : "وضعیت دستیار: خاموش"
        );
      }

      if (text.startsWith("#دستیار_افزودن")) {
        const fields = parseFields(text.slice("#دستیار_افزودن".length).trim());

        if (fields.length !== 3 || !fields[0] || !fields[1]) {
          return ctx.reply(
            "قالب صحیح:\n#دستیار_افزودن پرسش | پاسخ | کلیدواژه‌ها"
          );
        }

        const result = db.prepare(`
          INSERT INTO montadoria_chat_knowledge
            (question, answer, keywords, created_by, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?)
        `).run(fields[0], fields[1], fields[2], userId, now(), now());

        return ctx.reply(`اطلاعات با شناسه ${result.lastInsertRowid} ثبت شد.`);
      }

      if (text.startsWith("#دستیار_ویرایش")) {
        const fields = parseFields(text.slice("#دستیار_ویرایش".length).trim());

        if (fields.length !== 4 || !fields[0] || !fields[1] || !fields[2]) {
          return ctx.reply(
            "قالب صحیح:\n#دستیار_ویرایش شناسه | پرسش | پاسخ | کلیدواژه‌ها"
          );
        }

        const id = Number(fields[0]);
        if (!Number.isInteger(id) || id < 1) {
          return ctx.reply("شناسه معتبر نیست.");
        }

        const result = db.prepare(`
          UPDATE montadoria_chat_knowledge
          SET question = ?, answer = ?, keywords = ?,
              updated_by = ?, updated_at = ?
          WHERE id = ?
        `).run(fields[1], fields[2], fields[3], userId, now(), id);

        return ctx.reply(
          result.changes ? "اطلاعات ویرایش شد." : "چنین شناسه‌ای پیدا نشد."
        );
      }

      if (
        text.startsWith("#دستیار_حذف") ||
        text.startsWith("#دستیار_فعال") ||
        text.startsWith("#دستیار_غیرفعال")
      ) {
        const parts = text.split(/\s+/);
        const id = Number(parts[1]);

        if (!Number.isInteger(id) || id < 1) {
          return ctx.reply("شناسه معتبر وارد کن.");
        }

        let result;
        let message;

        if (text.startsWith("#دستیار_حذف")) {
          result = db.prepare(
            "DELETE FROM montadoria_chat_knowledge WHERE id = ?"
          ).run(id);
          message = "اطلاعات حذف شد.";
        } else {
          const active = text.startsWith("#دستیار_فعال") ? 1 : 0;
          result = db.prepare(`
            UPDATE montadoria_chat_knowledge
            SET active = ?, updated_by = ?, updated_at = ?
            WHERE id = ?
          `).run(active, userId, now(), id);
          message = active ? "اطلاعات فعال شد." : "اطلاعات غیرفعال شد.";
        }

        return ctx.reply(
          result.changes ? message : "چنین شناسه‌ای پیدا نشد."
        );
      }

      if (text === "#دستیار_فهرست") {
        const entries = db.prepare(`
          SELECT id, question, active
          FROM montadoria_chat_knowledge
          ORDER BY id DESC
          LIMIT 30
        `).all();

        if (!entries.length) {
          return ctx.reply("هنوز اطلاعاتی در بانک ثبت نشده است.");
        }

        const output = entries.map(item =>
          `${item.id} | ${item.active ? "فعال" : "غیرفعال"} | ${item.question}`
        );

        return ctx.reply("فهرست بانک اطلاعاتی:\n\n" + output.join("\n"));
      }

      return;
    }

    if (!isGroup(ctx)) return;

    const setting = getSetting(chatId);
    if (!setting?.enabled) return;

    const botId = String(bot.botInfo?.id || "");
    const repliedToBot =
      String(ctx.msg.reply_to_message?.from?.id || "") === botId;

    const username = bot.botInfo?.username;
    const mentionPattern = username
      ? new RegExp(`@${username.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`, "i")
      : null;

    const mentioned = mentionPattern ? mentionPattern.test(text) : false;

    if (!repliedToBot && !mentioned) return;

    const question = username
      ? text.replace(mentionPattern, "").trim()
      : text;

    const entry = findAnswer(question);

    if (entry) {
      return ctx.reply(entry.answer);
    }

    return ctx.reply(
      "برای این پرسش هنوز پاسخی در بانک اطلاعاتی مونتادوریا ثبت نشده است."
    );
  });
}
