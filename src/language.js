const TEXTS = Object.freeze({
  "common.success":
    "فرمان شما با موفقیت اجرا و در دفتر دیوان ثبت گردید.",

  "common.error":
    "در اجرای این فرمان خللی پدید آمد؛ لطفاً دوباره بررسی فرمایید.",

  "common.denied":
    "این منصب در حیطه اختیارات شما نیست؛ دیوان حدود اختیارات را محترم می‌شمارد.",

  "common.not_found":
    "مورد درخواستی در دفاتر دیوان یافت نشد.",

  "common.loading":
    "اندکی درنگ فرمایید؛ کاتبان دیوان مشغول رسیدگی به فرمان شما هستند.",

  "common.empty":
    "در این دفتر هنوز مدخلی به ثبت نرسیده است.",

  "common.invalid_input":
    "اطلاعات واردشده معتبر نیست؛ لطفاً عریضه را دوباره بررسی فرمایید.",

  "button.back": "بازگشت به تالار",
  "button.close": "بستن دفتر",
  "button.confirm": "تأیید فرمان",
  "button.cancel": "انصراف از فرمان",
  "button.retry": "تجدید کوشش",
  "button.open": "گشودن دفتر",

  "assistant.help": [
    "دفتر راهنمای دستیار اطلاعاتی مونتادوریا",
    "",
    "فرمان‌های عمومی:",
    "#دستیار_روشن",
    "#دستیار_خاموش",
    "#دستیار_وضعیت",
    "#دستیار_راهنما",
    "",
    "فرمان‌های اداره دفتر دانش (ویژه مالک و مدیران ربات):",
    "#دستیار_افزودن پرسش | پاسخ | کلیدواژه‌ها",
    "#دستیار_ویرایش شناسه | پرسش | پاسخ | کلیدواژه‌ها",
    "#دستیار_حذف شناسه",
    "#دستیار_غیرفعال شناسه",
    "#دستیار_فعال شناسه",
    "#دستیار_فهرست",
    "",
    "نمونه ثبت مدخل:",
    "#دستیار_افزودن پایتخت مونتادوریا کجاست؟ | پاسخ | پایتخت، شهر"
  ].join("\n"),

  "assistant.group_only":
    "این فرمان در محفل گروه اجرا می‌شود؛ در گفت‌وگوی خصوصی، درگاه اجرای آن گشوده نیست.",

  "assistant.manage_denied":
    "اجازه اداره دفتر دانش با منصب شما همراه نیست؛ دیوان از حدود اختیارات پاسداری می‌کند.",

  "assistant.enabled":
    "به فرمان شما، دستیار اطلاعاتی این گروه بیدار و آماده خدمت شد.",

  "assistant.disabled":
    "به فرمان شما، دستیار اطلاعاتی این گروه به استراحت فرستاده شد.",

  "assistant.status_on":
    "وضعیت دستیار: بیدار و آماده خدمت.",

  "assistant.status_off":
    "وضعیت دستیار: در استراحت.",

  "assistant.add_format":
    "قالب صحیح عریضه چنین است:\n#دستیار_افزودن پرسش | پاسخ | کلیدواژه‌ها",

  "assistant.edit_format":
    "قالب صحیح ویرایش چنین است:\n#دستیار_ویرایش شناسه | پرسش | پاسخ | کلیدواژه‌ها",

  "assistant.invalid_id":
    "این شماره در دفاتر دیوان معتبر نیست؛ شناسه‌ای درست مرقوم فرمایید.",

  "assistant.entry_added":
    "مدخل تازه با شماره {id} در دفتر دانش دیوان ثبت شد.",

  "assistant.entry_updated":
    "مدخل دفتر دانش با موفقیت اصلاح گردید.",

  "assistant.entry_deleted":
    "مدخل موردنظر از دفتر دانش حذف گردید.",

  "assistant.entry_activated":
    "مدخل موردنظر دوباره در دفتر دانش فعال شد.",

  "assistant.entry_deactivated":
    "مدخل موردنظر از دسترس پاسخ‌گویی خارج شد.",

  "assistant.entry_not_found":
    "چنین شماره‌ای در دفتر دانش پیدا نشد.",

  "assistant.list_empty":
    "هنوز مدخلی در دفتر دانش ثبت نشده است؛ گویا کاتبان منتظر نخستین عریضه‌اند.",

  "assistant.list_heading":
    "فهرست دفتر دانش دیوان:",

  "assistant.answer_missing":
    "برای این پرسش هنوز پاسخی در دفتر دانش مونتادوریا ثبت نشده است؛ عریضه شما برای تکمیل اطلاعات دیوان محفوظ می‌ماند.",

"button.speaker_previous": "صفحهٔ پیشین",
  "button.speaker_next": "صفحهٔ پسین",
  "button.speaker_cancel": "لغو درخواست",
  "button.speaker_confirm_publish": "تأیید و انتشار",
  "button.speaker_cancel_publish": "لغو انتشار",

  "speaker.selection_short": "پیام کوتاه آمادهٔ انتشار است؛ گروه مقصد را برگزینید.",
  "speaker.selection_speech": "مقصد سخنرانی را برگزینید. متن‌های بعدی به پیش‌نویس افزوده خواهند شد.",
  "speaker.no_groups": "هیچ گروه فعال و آمادهٔ ارسال در دفاتر مونتادوریا یافت نشد. عضویت ربات و ثبت گروه را بررسی فرمایید.",
  "speaker.bot_id_missing_message": "شناسهٔ ربات در دسترس نیست؛ پیام منتشر نشد.",
  "speaker.bot_id_missing_group": "شناسهٔ ربات در دسترس نیست؛ گروه ثبت نشد.",
  "speaker.group_admin_required": "برای اجرای این فرمان، ربات باید در این گروه مدیر و دارای مجوز حذف پیام‌ها باشد. هیچ پیامی منتشر نشد.",
  "speaker.group_access_unavailable": "وضعیت دسترسی ربات بررسی نشد؛ برای جلوگیری از انتشار ناقص، پیام دست‌نخورده باقی ماند.",
  "speaker.group_delete_failed": "پیام اولیه حذف نشد؛ بنابراین متن از طرف ربات منتشر نشد. مجوز حذف پیام‌های ربات را بررسی فرمایید.",
  "speaker.group_recovery": "پیام گروه حذف شد، اما انتشار آن ناموفق بود. متن برای بازیابی در اینجا نگهداری شده است:\n\n{content}",
  "speaker.group_recovery_notice": "پیام اولیه حذف شد، اما انتشار پیام از طرف ربات ناموفق بود. برای جلوگیری از گم‌شدن متن، نسخهٔ بازیابی به پی‌وی فرستاده شد؛ اگر پی‌وی ربات را شروع نکرده باشید، ممکن است دریافت نشود.",
  "speaker.target_group_unavailable": "ربات دیگر امکان ارسال پیام در این گروه را ندارد.",

  "speaker.callback_unauthorized": "اجازهٔ استفاده از این پنل را ندارید.",
  "speaker.callback_private_only": "این دکمه فقط در گفت‌وگوی خصوصی صاحب درخواست معتبر است.",
  "speaker.callback_request_id_invalid": "شناسهٔ درخواست معتبر نیست.",
  "speaker.callback_request_expired": "این درخواست پیدا نشد یا مهلت آن پایان یافته است.",
  "speaker.callback_selection_inactive": "این انتخاب دیگر فعال نیست.",
  "speaker.callback_page_invalid": "شمارهٔ صفحه معتبر نیست.",
  "speaker.callback_page_failed": "تغییر صفحه انجام نشد؛ دوباره تلاش فرمایید.",
  "speaker.callback_cancel_unavailable": "این درخواست دیگر قابل لغو از این دکمه نیست.",
  "speaker.callback_request_changed": "این درخواست هم‌زمان تغییر کرده است.",
  "speaker.callback_request_cancelled": "درخواست انتشار لغو شد.",
  "speaker.callback_cancelled": "درخواست لغو شد.",
  "speaker.callback_group_option_invalid": "گزینهٔ گروه معتبر نیست.",
  "speaker.callback_group_not_in_request": "این گروه در فهرست همین درخواست نیست.",
  "speaker.callback_group_access": "ربات دیگر به این گروه دسترسی ارسال ندارد. گروه دیگری برگزینید.",
  "speaker.callback_already_processed": "این درخواست قبلاً پردازش شده است.",
  "speaker.callback_short_published": "پیام با موفقیت در «{group}» منتشر شد.",
  "speaker.callback_short_published_toast": "پیام منتشر شد.",
  "speaker.callback_short_failed": "انتشار پیام ناموفق بود. فرمان اولیه در گفت‌وگوی خصوصی شما باقی است؛ پس از بررسی مقصد، آن را دوباره ارسال فرمایید.",
  "speaker.callback_short_failed_toast": "انتشار ناموفق بود.",
  "speaker.callback_speech_group_selected": "مقصد سخنرانی «{group}» ثبت شد. اکنون متن سخنرانی را در چند پیام بفرستید. برای پایان نگارش، #پایان_سخنگو و برای لغو، #لغو_سخنگو را ارسال فرمایید.",
  "speaker.callback_destination_saved": "مقصد ثبت شد.",
  "speaker.callback_draft_cancel_unavailable": "پیش‌نویس آمادهٔ لغو نیست.",
  "speaker.callback_draft_changed": "این پیش‌نویس هم‌زمان تغییر کرده است.",
  "speaker.callback_speech_cancelled": "انتشار سخنرانی لغو شد. پیش‌نویس منتشر نخواهد شد.",
  "speaker.callback_speech_cancelled_toast": "سخنرانی لغو شد.",
  "speaker.callback_draft_not_ready": "این پیش‌نویس دیگر آمادهٔ انتشار نیست.",
  "speaker.callback_speech_group_access": "ربات دیگر به گروه مقصد دسترسی ارسال ندارد؛ سخنرانی منتشر نشد.",
  "speaker.callback_draft_processed": "این پیش‌نویس قبلاً پردازش شده است.",
  "speaker.callback_speech_published": "سخنرانی با موفقیت در گروه مقصد منتشر شد. تعداد بخش‌های ارسال‌شده: {sent}.",
  "speaker.callback_speech_published_toast": "سخنرانی منتشر شد.",
  "speaker.callback_speech_partial": "انتشار کامل نشد؛ {sent} بخش از {total} بخش ارسال شده است. پیش از تلاش دوباره، گروه را بررسی کنید تا پیام‌ها تکراری نشوند.",
  "speaker.callback_speech_failed": "انتشار سخنرانی ناموفق بود و هیچ بخشی ارسال نشد.",
  "speaker.callback_publish_incomplete": "انتشار کامل نشد.",
  "speaker.callback_unknown": "عملیات ناشناخته است.",

  "speaker.short_text_missing": "پس از «بگووو» متن پیام کوتاه را بنویسید.",
  "speaker.short_text_too_long": "پیام کوتاه نباید بیشتر از ۴۰۹۶ نویسه باشد.",
  "speaker.group_register_denied": "ثبت گروه برای سخنگو فقط در اختیار مالک و مدیران ربات است.",
  "speaker.group_not_available": "این مقصد گروه فعال و قابل ارسال برای ربات نیست؛ ثبت انجام نشد.",
  "speaker.group_registered": "این گروه برای انتشار پیام و سخنرانی ثبت شد.",
  "speaker.group_info_failed": "اطلاعات گروه از تلگرام دریافت نشد؛ گروه ثبت نشد.",
  "speaker.permission_denied": "این قابلیت فقط برای مالک و مدیران ربات فعال است.",
  "speaker.help": "دفتر راهنمای سخنگوی مونتادوریا\n\nپیام کوتاه در پی‌وی یا گروه:\nبگووو متن پیام\nثبت گروه قدیمی و ثبت‌نشده: #ثبت_گروه_سخنگو\n\nسخنرانی طولانی در پی‌وی:\n#سخنگو — انتخاب گروه و آغاز نگارش\n#پایان_سخنگو — پایان نگارش و نمایش پیش‌نویس\n#لغو_سخنگو — لغو سخنرانی\n\nپیام کوتاه پس از انتخاب گروه فوراً منتشر می‌شود؛ سخنرانی فقط پس از تأیید نهایی انتشار می‌یابد.",

  "speaker.no_active_session": "نشست سخنگویی فعالی برای لغو وجود ندارد.",
  "speaker.active_speech_exists": "برای این حساب یک نشست سخنگویی باز وجود دارد. ابتدا آن را با #لغو_سخنگو لغو کنید یا نگارش فعلی را با #پایان_سخنگو تمام کنید.",
  "speaker.session_changed": "نشست هم‌زمان تغییر کرده است؛ وضعیت آن را دوباره بررسی فرمایید.",
  "speaker.session_cancelled": "نشست سخنگویی لغو شد؛ پیش‌نویس منتشر نخواهد شد.",
  "speaker.session_not_found": "نشست سخنگویی در حال نگارشی پیدا نشد. ابتدا #سخنگو را اجرا و گروه مقصد را انتخاب کنید.",
  "speaker.speech_text_missing": "هنوز متنی برای سخنرانی ثبت نشده است. ابتدا متن را در چند پیام بفرستید.",
  "speaker.speech_state_changed": "وضعیت سخنرانی هم‌زمان تغییر کرده است؛ دوباره #پایان_سخنگو را بررسی فرمایید.",
  "speaker.preview_part": "پیش‌نمایش {index}/{count}\n\n{content}",
  "speaker.preview_confirmation": "پیش‌نویس آماده است. {length} نویسه در {count} بخش برای انتشار آماده شده است. انتشار نهایی را تأیید می‌کنید؟",
  "speaker.preview_failed": "ارسال پیش‌نمایش کامل نشد. متن در پیش‌نویس باقی مانده است؛ دوباره #پایان_سخنگو را اجرا فرمایید.",
  "speaker.empty_addition": "پیام خالی به سخنرانی افزوده نشد.",
  "speaker.speech_too_long": "سخنرانی از سقف {limit} نویسه بیشتر می‌شود. این پیام افزوده نشد؛ ابتدا #پایان_سخنگو را اجرا کنید یا متن را کوتاه‌تر بفرستید.",
  "speaker.append_changed": "این پیام به دلیل تغییر هم‌زمان وضعیت سخنرانی ثبت نشد. وضعیت را بررسی فرمایید.",
  "speaker.append_success": "این بخش به پیش‌نویس سخنرانی افزوده شد. مجموع متن: {length} نویسه.",
  "speaker.preview_locked": "پیش‌نویس برای انتشار آماده شده است. برای تغییر متن، ابتدا #لغو_سخنگو را بزنید و سخنرانی تازه‌ای آغاز کنید."
});

const MISSING_TEXT =
  "متن این بخش هنوز در دفتر دیوان تدوین نشده است.";

export function courtText(key, values = {}) {
  if (typeof key !== "string" || !key.trim()) {
    throw new TypeError("COURT_TEXT_KEY_INVALID");
  }

  const template = Object.hasOwn(TEXTS, key)
    ? TEXTS[key]
    : MISSING_TEXT;

  return template.replace(
    /\{([a-zA-Z][a-zA-Z0-9_]*)\}/g,
    (placeholder, name) => {
      const value = values?.[name];

      if (
        typeof value === "string" ||
        typeof value === "number" ||
        typeof value === "boolean"
      ) {
        return String(value);
      }

      return placeholder;
    }
  );
}

export function courtButton(key, values = {}) {
  return courtText(`button.${key}`, values);
}

export function hasCourtText(key) {
  return typeof key === "string" && Object.hasOwn(TEXTS, key);
}
