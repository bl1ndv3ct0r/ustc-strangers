'use strict';

/**
 * USTC Strangers - server-side moderation
 * ---------------------------------------------------------------------------
 * Every outgoing chat message passes through moderateMessage() before it is
 * forwarded. The module is intentionally dependency-free and easy to test.
 *
 * Layers:
 *   1. North-American / Unicode cleanup (invisible chars, digits, leetspeak)
 *   2. Bangladeshi mobile numbers (all formats, spaced/dotted/Bengali digits)
 *   3. URLs, domains, emails, @handles and social/contact keywords
 *   4. English + Bangla + Banglish profanity / slurs / sexual content
 *
 * Edit server/blocklists.js to tune layer 4.
 */

const blocklists = require('./blocklists');

const DEFAULT_MAX_LENGTH = 500;

const WARNINGS = Object.freeze({
  INVALID: "That message couldn't be sent. Please try again.",
  EMPTY: 'Write a message first.',
  TOO_LONG: 'That message is too long. Please keep it under 500 characters.',
  PHONE: "Phone numbers can't be shared here. Please keep the chat on USTC Strangers.",
  LINK: "Links, emails and social handles aren't allowed here. Please keep the chat on USTC Strangers.",
  SEXUAL: "This is a clean chat space. Sexual content and 'oshlil kotha' aren't allowed.",
  SLUR: "Slurs and hate speech aren't allowed here. Please keep it respectful.",
  PROFANITY: "Let's keep it respectful. That language isn't allowed here."
});

// Format / invisible characters that can be used to break up filtered words or
// spoof what other people see. ZWJ/ZWNJ are removed as part of "no zero-width".
const INVISIBLE_RE = /[\p{Cf}\u00AD\u034F\u061C\u180E\uFEFF]/gu;
const CONTROL_RE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/g;
const ZERO_WIDTH_FOR_SPLIT_RE = /[\p{Cf}\u00AD\u034F\u061C\u180E\uFEFF]/gu;

const LEET_MAP = Object.freeze({
  '0': 'o',
  '1': 'i',
  '3': 'e',
  '4': 'a',
  '5': 's',
  '6': 'g',
  '7': 't',
  '8': 'b',
  '9': 'g',
  '@': 'a',
  $: 's',
  '!': 'i',
  '|': 'i'
});
const LEET_RE = /[013456789@$!|]/g;

// Known domain endings. Kept deliberately finite so normal words like "Node.js"
// or "file.py" do not get mistaken for links.
const TLDS = [
  'com', 'net', 'org', 'edu', 'gov', 'mil', 'int', 'info', 'biz', 'name',
  'pro', 'mobi', 'tel', 'travel', 'asia', 'xyz', 'online', 'site', 'website',
  'tech', 'store', 'shop', 'app', 'dev', 'io', 'ai', 'co', 'me', 'tv', 'cc',
  'bd', 'uk', 'us', 'in', 'pk', 'np', 'lk', 'sg', 'my', 'ae', 'sa', 'qa',
  'kw', 'om', 'au', 'ca', 'de', 'fr', 'it', 'nl', 'es', 'ru', 'be', 'ch',
  'se', 'no', 'dk', 'fi', 'pl', 'tr', 'ir', 'eg', 'ng', 'za', 'ke', 'id',
  'ph', 'vn', 'th', 'cn', 'hk', 'tw', 'kr', 'jp', 'br', 'mx', 'ar', 'cl',
  'link', 'click', 'live', 'club', 'space', 'fun', 'top', 'vip', 'icu',
  'buzz', 'monster', 'rest', 'bar', 'zip', 'mov', 'fit', 'art', 'design',
  'studio', 'agency', 'solutions', 'services', 'academy', 'school',
  'college', 'university', 'degree', 'education', 'courses', 'world',
  'today', 'life', 'blog', 'news', 'email', 'chat', 'dating', 'cam', 'xxx',
  'porn', 'sex', 'adult', 'stream', 'video', 'download', 'racing', 'win',
  'bid', 'loan', 'work', 'page', 'wiki', 'press', 'cloud', 'host', 'support',
  'tk', 'ml', 'ga', 'cf', 'gq', 'ly', 'gl', 'gd', 'gy', 'to', 'ws', 'cx',
  'su', 'red', 'quest', 'bond', 'cyou', 'sbs', 'cfd', 'lol', 'mom', 'dad'
];

// De-duplicate and compile the TLD alternation longest-first, so ".com.bd"
// prefers "com" vs "com.bd" consistently.
const TLD_ALTERNATION = Array.from(new Set(TLDS)).sort((a, b) => b.length - a.length).join('|');

// --- Text cleanup -----------------------------------------------------------

/**
 * Returns the safe, display-ready form that gets forwarded to the other user.
 * NFKC folds compatibility characters, invisible/control characters are removed,
 * and whitespace is normalised without destroying line breaks.
 */
function sanitizeMessage(raw) {
  if (typeof raw !== 'string') return '';
  let text = raw.normalize('NFKC');
  text = text.replace(INVISIBLE_RE, '');
  text = text.replace(/\r\n?/g, '\n');
  text = text.replace(CONTROL_RE, '');
  text = text.replace(/[^\S\n]+/g, ' '); // collapse spaces/tabs, keep newlines
  text = text.replace(/ *\n */g, '\n');
  text = text.replace(/\n{3,}/g, '\n\n');
  return text.trim().normalize('NFC');
}

function codePointLength(text) {
  return Array.from(text).length;
}

/** Normalises text just enough for phone/link checks (case + invisible chars). */
function normalizeBase(text) {
  return String(text).normalize('NFKC').toLowerCase().replace(ZERO_WIDTH_FOR_SPLIT_RE, '');
}

/** Lowercase + leetspeak (0->o, @->a, 1->i, 3->e, ...), keeping letter repeats. */
function leetNormalize(text) {
  return normalizeBase(text)
    .replace(LEET_RE, (char) => LEET_MAP[char] || char)
    .normalize('NFC');
}

/**
 * Canonical profanity normalisation: lowercase -> leetspeak -> collapse runs of
 * 3+ repeated letters ("fuuuuck" -> "fuck"). Matching itself uses leetNormalize
 * + repeat-tolerant patterns, which also catches two-letter stretches ("fuuck")
 * and double letters inside a blocklisted word ("assss").
 */
function normalizeForProfanity(text) {
  return leetNormalize(text).replace(/(\p{L})\1{2,}/gu, '$1').normalize('NFC');
}

// --- Phone numbers ----------------------------------------------------------

const BN_DIGITS = '০১২৩৪৫৬৭৮৯';
const AR_DIGITS = '٠١٢٣٤٥٦٧٨٩';
const FA_DIGITS = '۰۱۲۳۴۵۶۷۸۹';
const HI_DIGITS = '०१२३४५६७८९';

/** Converts Bengali, Arabic-Indic, Persian, Devanagari and fullwidth digits to 0-9. */
function normalizeDigits(text) {
  return String(text).replace(
    /[\u09E6-\u09EF\u0660-\u0669\u06F0-\u06F9\u0966-\u096F\uFF10-\uFF19]/g,
    (char) => {
      const code = char.codePointAt(0);
      if (code >= 0x09e6 && code <= 0x09ef) return String(code - 0x09e6);
      if (code >= 0x0660 && code <= 0x0669) return String(code - 0x0660);
      if (code >= 0x06f0 && code <= 0x06f9) return String(code - 0x06f0);
      if (code >= 0x0966 && code <= 0x096f) return String(code - 0x0966);
      return String(code - 0xff10);
    }
  );
}

// Between digits we tolerate any whitespace, punctuation or symbol (but never a
// letter, digit or "+"). This catches "0 1 7 - 1 2 ...", "017.1234.5678",
// "(+880) 1712-345678", zero-width splits (already stripped), etc.
const PHONE_GAP = String.raw`[^\p{L}\p{N}+]*`;
const PHONE_RE = new RegExp(
  String.raw`(?<![\p{N}])(?:(?:\+?88${PHONE_GAP}0?${PHONE_GAP})|(?:0${PHONE_GAP}))1${PHONE_GAP}[3-9](?:${PHONE_GAP}[0-9]){8}(?![\p{N}])`,
  'u'
);

function hasPhoneNumber(text) {
  const normalized = normalizeDigits(normalizeBase(text));
  return PHONE_RE.test(normalized);
}

// --- Links, emails, handles and social keywords -----------------------------

const CONTACT_KEYWORDS = Array.isArray(blocklists.contactKeywords) ? blocklists.contactKeywords : [];

const WORD_CHAR_RE = /^[\p{L}\p{M}]$/u;
const COMPACT_CHAR_RE = /^[\p{L}\p{M}\p{N}]$/u;

function escapeRegex(char) {
  return char.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Flexible, high-performance term matching.
 *
 * Why not one big regex with gap classes between every letter? On Bangla text
 * that backtracks badly (hundreds of ms per message). Instead we:
 *   1. Strip every separator (spaces, punctuation, symbols) into a compact
 *      letter string, recording where each letter came from.
 *   2. Search with a simple repeat-tolerant pattern per term ("f+u+c+k+").
 *      Compact matching catches "f u c k", "f*ck", "madar chod", "insta gram".
 *   3. Accept a hit only when the ORIGINAL neighbours of the matched span are
 *      not letters/marks, so "ass" never matches inside "class", while
 *      "class ass" and "a s s" do match.
 * This is linear-ish, immune to catastrophic backtracking, and handles English,
 * Bangla Unicode and Banglish uniformly.
 */
function buildCompactPattern(term) {
  const normalized = String(term).normalize('NFKC').toLowerCase();
  const chars = Array.from(normalized).filter((char) => COMPACT_CHAR_RE.test(char));
  if (chars.length === 0) return null;
  const source = chars
    .map((char) => {
      const escaped = escapeRegex(char);
      return /\p{L}/u.test(char) ? `${escaped}+` : escaped;
    })
    .join('');
  const last = chars[chars.length - 1];
  return {
    regex: new RegExp(source, 'gu'),
    lastChar: /\p{L}/u.test(last) ? last : null
  };
}

function compilePatterns(terms) {
  const seen = new Set();
  const patterns = [];
  for (const term of terms || []) {
    const pattern = buildCompactPattern(term);
    if (!pattern || seen.has(pattern.regex.source)) continue;
    seen.add(pattern.regex.source);
    patterns.push(pattern);
  }
  return patterns;
}

const CONTACT_PATTERNS = compilePatterns(CONTACT_KEYWORDS);

/**
 * Builds the compact text plus boundary metadata.
 *   chars[i]       compact code point i
 *   beforeWord[i]  original char immediately before compact char i is L/M
 *   afterWord[i]   original char immediately after compact char i is L/M
 *   unitToChar     UTF-16 offset in compact string -> compact char index
 */
function buildCompactIndex(text) {
  let compact = '';
  const chars = [];
  const beforeWord = [];
  const afterWord = [];
  const unitToChar = [];
  let prevWasWord = false;

  for (let i = 0; i < text.length; ) {
    const codePoint = text.codePointAt(i);
    const char = String.fromCodePoint(codePoint);
    const charLen = char.length;
    const isWord = WORD_CHAR_RE.test(char);

    if (COMPACT_CHAR_RE.test(char)) {
      const compactIndex = chars.length;
      chars.push(char);
      compact += char;
      beforeWord.push(prevWasWord);

      const nextCodePoint = text.codePointAt(i + charLen);
      const nextChar = nextCodePoint === undefined ? '' : String.fromCodePoint(nextCodePoint);
      afterWord.push(nextChar ? WORD_CHAR_RE.test(nextChar) : false);

      for (let unit = 0; unit < charLen; unit += 1) unitToChar.push(compactIndex);
    }
    prevWasWord = isWord;
    i += charLen;
  }
  unitToChar.push(chars.length);

  return { compact, chars, beforeWord, afterWord, unitToChar };
}

/** True when a regex match inside the compact text is a whole term in the original. */
function hasValidBoundaries(index, match, sourceLastChar) {
  const startChar = index.unitToChar[match.index];
  const endChar = index.unitToChar[match.index + match[0].length];
  if (startChar === undefined || endChar === undefined || endChar <= startChar) return false;
  if (index.beforeWord[startChar]) return false;

  // For a term ending in a letter, the final letter+ may have greedily swallowed
  // the first letter(s) of the next word (e.g. "ass" + "safe" -> "asssafe").
  // Any boundary at the end of a repeated run is a valid shorter match.
  if (sourceLastChar && index.chars[endChar - 1] === sourceLastChar) {
    let runStart = endChar - 1;
    while (runStart > startChar && index.chars[runStart - 1] === sourceLastChar) runStart -= 1;
    for (let candidateEnd = endChar; candidateEnd > runStart; candidateEnd -= 1) {
      if (!index.afterWord[candidateEnd - 1]) return true;
    }
    return false;
  }

  return !index.afterWord[endChar - 1];
}

function matchesAnyPattern(index, patterns) {
  for (const { regex, lastChar } of patterns) {
    regex.lastIndex = 0;
    let match;
    while ((match = regex.exec(index.compact)) !== null) {
      if (match[0].length === 0) {
        regex.lastIndex += 1;
        continue;
      }
      if (hasValidBoundaries(index, match, lastChar)) return true;
      // Allow overlapping starts inside a run (e.g. "baass" must still see "ass").
      regex.lastIndex = match.index + 1;
    }
  }
  return false;
}

const EMAIL_RE = /[a-z0-9._%+-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,24}/i;
const DOMAIN_RE = new RegExp(
  String.raw`(?<![a-z0-9@._-])(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:${TLD_ALTERNATION})(?![a-z0-9-])`,
  'i'
);
const BARE_TLD_RE = new RegExp(
  String.raw`(?:^|[^a-z0-9-])\.(?:${TLD_ALTERNATION})(?![a-z0-9-])`,
  'i'
);
const SCHEME_RE = /(?:https?|hxxps?|ftp):\/\/|\bwww\./i;
const IPV4_RE = /(?<![\d.])(?:\d{1,3}\.){3}\d{1,3}(?![\d.])/;
const HANDLE_RE = /@[a-z0-9_]{2,30}/i;

/**
 * Folds common URL obfuscations without turning normal sentence punctuation
 * into domains:
 *   example[.]com / example(dot)com / example dot com -> example.com
 *   example .com (space BEFORE the dot only)         -> example.com
 *   h t t p s : / /                                  -> http://
 *   name [at] gmail [dot] com                        -> name@gmail.com
 * Note: "example. com" (space only AFTER the dot) is deliberately not joined,
 * because that is indistinguishable from an ordinary sentence boundary.
 */
function canonicalizeLinks(text) {
  let value = String(text);

  // Spaced-out schemes: "h t t p s : / /" and "hxxp://".
  value = value.replace(/\bh\s*t\s*t\s*p\s*s?\s*:\s*\/\s*\/\s*/gi, 'http://');
  value = value.replace(/\bh\s*x\s*x\s*p\s*s?\s*:\s*\/\s*\/\s*/gi, 'http://');
  value = value.replace(/\b(?:https?|hxxps?|ftp)\s*:\s*\/\s*\/\s*/gi, 'http://');
  value = value.replace(/\bwww\s*\.\s*/gi, 'www.');

  // Bracketed obfuscations: [dot], (dot), {dot}, [.], (.), [at], (at).
  value = value.replace(/\s*[[({<]\s*(?:dot|d0t|\.)\s*[\])}>]\s*/gi, '.');
  value = value.replace(/\s*[[({<]\s*(?:at|@)\s*[\])}>]\s*/gi, '@');

  // "example dot com" / "example d0t com" (and repeated spacing).
  value = value.replace(/\s+(?:dot|d0t)\s+/gi, '.');

  // Space before a dot (never normal typography): "example .com", "fb . com".
  value = value.replace(/([a-z0-9])\s+\.\s*(?=[a-z0-9])/gi, '$1.');

  return value;
}

function hasLinkOrContact(text) {
  const base = normalizeBase(text);
  const leet = normalizeForProfanity(text);
  const canonicalBase = canonicalizeLinks(base);
  const canonicalLeet = canonicalizeLinks(leet);

  // Explicit email (normal, leet, [at]/[dot] obfuscated variants).
  if (EMAIL_RE.test(canonicalBase) || EMAIL_RE.test(canonicalLeet)) return true;

  // @username handle (on the un-leeted text so @ is still present).
  if (HANDLE_RE.test(base)) return true;

  // http(s)/ftp/www schemes, including hxxp and spaced-out variants.
  if (SCHEME_RE.test(canonicalBase) || SCHEME_RE.test(canonicalLeet)) return true;

  // Domains like example.com, t.me, wa.me, fb.com, sub.example.com.bd, .com alone.
  if (DOMAIN_RE.test(canonicalBase) || DOMAIN_RE.test(canonicalLeet)) return true;
  if (BARE_TLD_RE.test(canonicalBase) || BARE_TLD_RE.test(canonicalLeet)) return true;

  // Bare IPv4 addresses (URLs with IPs are already caught by SCHEME_RE).
  if (IPV4_RE.test(canonicalBase) || IPV4_RE.test(canonicalLeet)) return true;

  // Social apps, sites and email providers, including "insta gram" / leet forms.
  // Generic domains were checked above; use the whole-word compact matcher here.
  const compactBase = buildCompactIndex(canonicalBase);
  const compactLeet = buildCompactIndex(canonicalLeet);
  if (matchesAnyPattern(compactBase, CONTACT_PATTERNS) || matchesAnyPattern(compactLeet, CONTACT_PATTERNS)) {
    return true;
  }

  return false;
}

// --- Profanity, slurs and sexual content ------------------------------------

const CATEGORY_ORDER = ['sexual', 'slurs', 'profanity'];
const CATEGORY_CODE = {
  sexual: 'SEXUAL',
  slurs: 'SLUR',
  profanity: 'PROFANITY'
};

function compileProfanity() {
  const lists = blocklists.profanity || {};
  const groups = [];

  // Category order decides the warning shown when a term fits more than one
  // list: sexual content first, then slurs, then general profanity.
  for (const category of CATEGORY_ORDER) {
    const terms = [];
    for (const language of Object.keys(lists)) {
      const entries = lists[language] && lists[language][category];
      if (Array.isArray(entries)) terms.push(...entries);
    }
    const patterns = compilePatterns(terms);
    if (patterns.length > 0) groups.push({ category: CATEGORY_CODE[category], patterns });
  }
  return groups;
}

const COMPILED_PROFANITY = compileProfanity();

/** Returns 'SEXUAL' | 'SLUR' | 'PROFANITY' | null for any raw text. */
function detectProfanity(text) {
  const index = buildCompactIndex(leetNormalize(text));
  if (index.compact.length === 0) return null;
  for (const group of COMPILED_PROFANITY) {
    if (matchesAnyPattern(index, group.patterns)) return group.category;
  }
  return null;
}

// --- Public API -------------------------------------------------------------

function fail(code, { strike = false, maxLength = DEFAULT_MAX_LENGTH } = {}) {
  const warning =
    code === 'TOO_LONG'
      ? `That message is too long. Please keep it under ${maxLength} characters.`
      : WARNINGS[code] || WARNINGS.INVALID;
  return { allowed: false, strike, code, reason: code, warning, cleanText: null };
}

/**
 * Moderates one outgoing chat message.
 *
 * @param {unknown} raw
 * @param {{ maxLength?: number }} [options]
 * @returns {{
 *   allowed: boolean,
 *   code: string,
 *   reason: string,
 *   strike: boolean,
 *   warning: string | null,
 *   cleanText: string | null
 * }}
 */
function moderateMessage(raw, options = {}) {
  const maxLength = Number.isInteger(options.maxLength) && options.maxLength > 0
    ? options.maxLength
    : DEFAULT_MAX_LENGTH;

  if (typeof raw !== 'string') return fail('INVALID', { maxLength });

  const cleanText = sanitizeMessage(raw);
  if (!cleanText) return fail('EMPTY', { maxLength });
  if (codePointLength(cleanText) > maxLength) return fail('TOO_LONG', { maxLength });

  if (hasPhoneNumber(cleanText)) return fail('PHONE', { strike: true, maxLength });
  if (hasLinkOrContact(cleanText)) return fail('LINK', { strike: true, maxLength });

  const category = detectProfanity(cleanText);
  if (category) return fail(category, { strike: true, maxLength });

  return {
    allowed: true,
    code: 'OK',
    reason: 'OK',
    strike: false,
    warning: null,
    cleanText
  };
}

module.exports = {
  DEFAULT_MAX_LENGTH,
  WARNINGS,
  moderateMessage,
  // Exported for unit tests and reuse:
  sanitizeMessage,
  normalizeDigits,
  normalizeForProfanity,
  hasPhoneNumber,
  hasLinkOrContact,
  canonicalizeLinks,
  detectProfanity,
  codePointLength
};
