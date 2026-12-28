import test from "node:test";
import assert from "node:assert/strict";

import {
  courtText,
  courtButton,
  hasCourtText
} from "./language.js";

test("متن‌های اصلی دفتر زبان موجود هستند", () => {
  assert.equal(hasCourtText("common.success"), true);
  assert.equal(hasCourtText("assistant.help"), true);
  assert.equal(hasCourtText("unknown.key"), false);
});

test("جایگذاری مقادیر پویا درست انجام می‌شود", () => {
  assert.equal(
    courtText("assistant.entry_added", { id: 27 }),
    "مدخل تازه با شماره 27 در دفتر دانش دیوان ثبت شد."
  );
});

test("مقدار ناموجود به‌صورت جای‌نگهدار باقی می‌ماند", () => {
  assert.equal(
    courtText("assistant.entry_added"),
    "مدخل تازه با شماره {id} در دفتر دانش دیوان ثبت شد."
  );
});

test("دکمه‌ها از دفتر مرکزی زبان خوانده می‌شوند", () => {
  assert.equal(courtButton("back"), "بازگشت به تالار");
  assert.equal(courtButton("close"), "بستن دفتر");
});

test("کلید ناشناخته باعث توقف ربات نمی‌شود", () => {
  assert.equal(
    courtText("unknown.key"),
    "متن این بخش هنوز در دفتر دیوان تدوین نشده است."
  );
});

test("کلید نامعتبر به‌روشنی رد می‌شود", () => {
  assert.throws(
    () => courtText(""),
    { name: "TypeError", message: "COURT_TEXT_KEY_INVALID" }
  );
});
