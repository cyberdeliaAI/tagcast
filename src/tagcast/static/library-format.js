"use strict";

// One place for display formatting that every page shares: name sort keys, placeholder
// initials, track and total durations, file sizes and dates. Tagcast Lite follows the same rules.

// Leading quotes, brackets, punctuation and symbols never decide where a name sorts:
// "Weird Al" Yankovic sorts under W, (What's the Story) under W, ...And Justice under A.
const LIBRARY_SORT_LEADING = /^[\s\p{P}\p{S}]+/u;
const LIBRARY_SORT_ARTICLE = /^the\s+/i;
const librarySortCollators = new Map();

// The text a name sorts by. Names made only of punctuation keep their own text.
function librarySortName(value, ignoreThe = false) {
  const text = String(value ?? "").trim();
  let key = text.replace(LIBRARY_SORT_LEADING, "");
  if (ignoreThe) {
    const rest = key.replace(LIBRARY_SORT_ARTICLE, "");
    if (rest !== key) key = rest.replace(LIBRARY_SORT_LEADING, "");
  }
  return key || text;
}
function librarySortCollator() {
  const tag = typeof TagcastI18n === "object" ? TagcastI18n.language : "en";
  if (!librarySortCollators.has(tag)) {
    let collator;
    try { collator = new Intl.Collator(tag, {sensitivity: "base", numeric: true}); } catch { collator = new Intl.Collator("en", {sensitivity: "base", numeric: true}); }
    librarySortCollators.set(tag, collator);
  }
  return librarySortCollators.get(tag);
}
// Case-insensitive, locale-aware, natural number order ("Vol. 2" before "Vol. 10").
// Equal keys fall back to the full text so the order stays stable.
function compareLibraryNames(a, b, ignoreThe = false) {
  const collator = librarySortCollator();
  return collator.compare(librarySortName(a, ignoreThe), librarySortName(b, ignoreThe))
    || collator.compare(String(a ?? ""), String(b ?? ""));
}
// The jump index letter for a name: A–Z, or # for digits and other scripts. Latin letters without
// an A–Z base, such as Æ, Ł and Ø, belong to the letter they are sorted with.
function librarySortLetter(value, ignoreThe = false) {
  const first = librarySortName(value, ignoreThe).normalize("NFKD").replace(/\p{M}/gu, "").charAt(0).toLocaleUpperCase("en");
  if (/^[A-Z]$/.test(first)) return first;
  if (!/^\p{Script=Latin}$/u.test(first)) return "#";
  const collator = librarySortCollator();
  return [..."ZYXWVUTSRQPONMLKJIHGFEDCBA"].find(letter => collator.compare(letter, first) <= 0) || "#";
}

// Up to two initials from the words that contain a letter or digit, so "Jack" Haney gives JH
// and (Hed) P.E. gives HP. A name without letters or digits shows a music note.
function nameInitials(name) {
  const words = String(name ?? "").split(/\s+/).map(word => word.match(/[\p{L}\p{N}]/u)?.[0]).filter(Boolean);
  return words.length ? words.slice(0, 2).join("").toLocaleUpperCase() : "♪";
}

// m:ss for tracks and h:mm:ss only from an hour. Lengths round to the nearest second, so the
// album table, queue and player agree; an elapsed position counts whole seconds that have passed.
function clockTime(seconds, {elapsed = false} = {}) {
  const raw = Number(seconds);
  if (!Number.isFinite(raw) || raw < 0) return "–";
  const value = elapsed ? Math.floor(raw) : Math.round(raw);
  const hours = Math.floor(value / 3600), minutes = Math.floor(value / 60) % 60, rest = String(value % 60).padStart(2, "0");
  return hours ? `${hours}:${String(minutes).padStart(2, "0")}:${rest}` : `${Math.floor(value / 60)}:${rest}`;
}
// A track length; unknown and zero lengths show a dash.
function trackDuration(seconds) {
  return Number(seconds) > 0 ? clockTime(seconds) : "–";
}
// Totals in summaries: "18 hr 35 min", "56 min", "42 sec", "0 min".
function totalDuration(seconds) {
  const value = Math.round(Number(seconds));
  if (!Number.isFinite(value) || value < 0) return "–";
  if (value && value < 60) return TagcastI18n.text("format.duration.seconds", {count: value});
  const hours = Math.floor(value / 3600), minutes = Math.round((value % 3600) / 60);
  if (!hours) return TagcastI18n.text("format.duration.minutes", {count: minutes});
  return minutes ? TagcastI18n.text("format.duration.hoursMinutes", {hours, minutes}) : TagcastI18n.text("format.duration.hours", {count: hours});
}

// 226598710 → "226.6 MB": decimal units, one decimal from megabytes up.
function fileSize(bytes) {
  let value = Number(bytes);
  if (!Number.isFinite(value) || value < 0) return "";
  const units = ["byte", "kilobyte", "megabyte", "gigabyte", "terabyte", "petabyte"];
  let index = 0;
  while (value >= 1000 && index < units.length - 1) { value /= 1000; index += 1; }
  const digits = index >= 2 ? 1 : 0;
  return TagcastI18n.number(digits ? value : Math.round(value), {style: "unit", unit: units[index], unitDisplay: index ? "short" : "long",
    minimumFractionDigits: digits, maximumFractionDigits: digits});
}

// Dates always name the month, so 07/04/2022 can't be read as 4 July or 7 April.
function calendarDate(value, {time = false} = {}) {
  const date = value instanceof Date ? value : new Date(value);
  if (!Number.isFinite(date.getTime())) return "";
  return TagcastI18n.dateTime(date, time ? {day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit"}
    : {day: "numeric", month: "short", year: "numeric"});
}

// Round axis ticks for charts: 0, 50,000, 100,000, 150,000 instead of 87,501 and 175,001.
function niceTicks(max, count = 4) {
  const top = Math.max(1, Number(max) || 0);
  const rough = top / count, power = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 2.5, 5, 10].map(factor => factor * power).find(candidate => candidate >= rough);
  const ticks = [];
  for (let value = 0; value < top + step; value += step) ticks.push(Math.round(value));
  return ticks;
}
