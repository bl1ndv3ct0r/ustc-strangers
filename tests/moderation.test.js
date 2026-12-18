'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const moderation = require('../server/moderation');

function assertBlocked(text, expectedCode, message) {
  const result = moderation.moderateMessage(text);
  assert.equal(result.allowed, false, `${message || 'expected blocked'}: ${JSON.stringify(text)}`);
  if (expectedCode) assert.equal(result.code, expectedCode, `wrong code for ${JSON.stringify(text)}`);
  return result;
}

function assertAllowed(text) {
  const result = moderation.moderateMessage(text);
  assert.equal(result.allowed, true, `expected allowed (${result.code}: ${result.warning}) for ${JSON.stringify(text)}`);
  return result;
}

test('allows normal chat and forwards cleaned text', () => {
  const result = assertAllowed('  Hello bhai, kemon acho?  ');
  assert.equal(result.cleanText, 'Hello bhai, kemon acho?');
  assert.equal(result.strike, false);
  assertAllowed('I am from Chittagong and study CSE.');
  assertAllowed('class e aso, pass korechi!');
  assertAllowed('My roll is 24010103 and batch 2023.');
});

test('sanitizes invisible and control characters', () => {
  assert.equal(moderation.sanitizeMessage('he\u200bllo\u200d\u202e world\u0000'), 'hello world');
  assert.equal(moderation.sanitizeMessage('a\r\n\r\n\r\n\r\nb'), 'a\n\nb');
  assert.equal(moderation.sanitizeMessage('  a   b\t c  '), 'a b c');
  assert.equal(moderation.sanitizeMessage(null), '');
});

test('blocks Bangladeshi mobile numbers in every common format', () => {
  const samples = [
    '+8801712345678',
    '8801712345678',
    '01712345678',
    'Call me: 01712-345678',
    '01712.345.678',
    '0 1 7 - 1 2 3 4 5 6 7 8',
    '+880 1712 345678',
    '(+880) 1712-345678',
    '+88 01712345678',
    '880-0171-2345678',
    'amar number 01312345678',
    '01987654321',
    '01612345678',
    '০১৭১২৩৪৫৬৭৮',
    '+৮৮০ ১৭১২.৩৪৫৬৭৮',
    '০ ১ ৭ - ১ ২ ৩ ৪ ৫ ৬ ৭ ৮',
    '01712\u200b345678',
    '01712\u2013345678'
  ];
  for (const sample of samples) {
    const result = assertBlocked(sample, 'PHONE');
    assert.equal(result.strike, true);
  }
});

test('does not flag ordinary numbers or weighted numbers without a BD prefix', () => {
  assertAllowed('1712345678'); // 10 digits alone is not a local or international BD format
  assertAllowed('The class starts at 10.30 in room 204.');
  assertAllowed('1000000000000');
  assertAllowed('017123456789'); // 12 contiguous digits is not an 11-digit local number
});

test('blocks URLs, domains, emails, handles and social keywords', () => {
  const samples = [
    'https://example.com',
    'http://evil.xyz/path?q=1',
    'www.google.com',
    'go to example.com',
    'sub.example.com.bd',
    'fb.com/abc',
    't.me/somechannel',
    'instagram e knocko',
    'insta gram e ashen',
    'my insta is xyz',
    'amar email name@example.com',
    'name [at] gmail [dot] com',
    'name (at) yahoo (dot) com',
    'example[dot]com',
    'example(dot)com',
    'example dot com',
    'example .com',
    'hxxp://bad.xyz',
    'https : // evil . com',
    'just .com',
    'check .bd',
    '@username123',
    'ami @stranger_99',
    '1nstagram e knocko',
    'faceb00k e add den',
    '10.0.0.1',
    'bit.ly/abc',
    'youtube.com/watch?v=abc'
  ];
  for (const sample of samples) {
    const result = assertBlocked(sample, 'LINK');
    assert.equal(result.strike, true);
  }
});

test('wa.me with a number is blocked (phone or link category)', () => {
  const result = assertBlocked('wa.me/8801712345678');
  assert.ok(['PHONE', 'LINK'].includes(result.code));
  assert.equal(assertBlocked('wa . me / someone', 'LINK').strike, true);
});

test('a repeated-letter term still matches when the next word starts with the same letter', () => {
  assertBlocked('you ass seriously', 'PROFANITY');
  assertBlocked('class ass', 'PROFANITY');
  assertBlocked('ass safe', 'PROFANITY');
  assertBlocked('dumbass student', 'PROFANITY');
  assertAllowed('class safe');
  assertAllowed('grass snake');
  assertAllowed('pass semester');
});

test('does not mistake normal punctuation, code or abbreviations for links', () => {
  assertAllowed('I am 18. Today I have a class.');
  assertAllowed('Hi. Me and my friend are in EEE.');
  assertAllowed('I use Node.js and Python 3.11.');
  assertAllowed('e.g. math, physics, etc.');
  assertAllowed('Let us meet at the library at 5.');
  assertAllowed('I scored 99.5% in the exam.');
  assertAllowed('C++ and Java are fine.');
});

test('blocks English profanity with leet, spacing, symbols and elongation', () => {
  const samples = [
    'fuck you',
    'FUCK this',
    'f u c k',
    'f.u.c.k',
    'f*ck',
    'fuuuuck',
    'sh1t',
    'b1tch',
    'b!tch',
    'a$$hole',
    'motherfucker',
    'son of a bitch',
    'phuck you'
  ];
  for (const sample of samples) {
    const result = assertBlocked(sample, null);
    assert.equal(result.strike, true);
    assert.ok(['PROFANITY', 'SLUR', 'SEXUAL'].includes(result.code), `unexpected code for ${sample}`);
  }
});

test('blocks Bangla and Banglish profanity', () => {
  const samples = [
    'মাদারচোদ',
    'তুই খানকি',
    'মা দা র চো দ',
    'madarchod',
    'm a d a r c h o d',
    'madar chod',
    'maaadarchod',
    'khankir pola',
    'chudachudi',
    'তোর মাকে চুদব'
  ];
  for (const sample of samples) {
    const result = assertBlocked(sample, null);
    assert.equal(result.strike, true);
  }
});

test('blocks sexual content and slurs', () => {
  for (const sample of [
    'send nudes',
    'nude pic patha',
    'tomar sex korte iccha kore?',
    'oshlil kotha bolbo na',
    'অশ্লীল কথা',
    'পর্ন দেখো',
    's3x chat',
    'p0rn',
    'n1gger',
    'f4ggot'
  ]) {
    const result = assertBlocked(sample, null);
    assert.equal(result.strike, true);
    assert.ok(['SEXUAL', 'SLUR', 'PROFANITY'].includes(result.code));
  }
});

test('short innocent words inside longer words are not flagged', () => {
  assertAllowed('classic assessment passed');
  assertAllowed('I passed the class assessment.');
  assertAllowed('Sussex is not in Bangladesh.');
  assertAllowed('unisex salon');
});

test('enforces the 500 character limit without counting a strike', () => {
  const ok = moderation.moderateMessage('a'.repeat(500));
  assert.equal(ok.allowed, true);

  const tooLong = moderation.moderateMessage('a'.repeat(501));
  assert.equal(tooLong.allowed, false);
  assert.equal(tooLong.code, 'TOO_LONG');
  assert.equal(tooLong.strike, false);
  assert.match(tooLong.warning, /500/);

  const custom = moderation.moderateMessage('x'.repeat(11), { maxLength: 10 });
  assert.equal(custom.code, 'TOO_LONG');
  assert.match(custom.warning, /10/);

  // Emoji are counted as single code points, not UTF-16 surrogate pairs.
  assert.equal(moderation.moderateMessage('😀'.repeat(500)).allowed, true);
  assert.equal(moderation.moderateMessage('😀'.repeat(501)).code, 'TOO_LONG');
});

test('rejects empty and non-string input without a strike', () => {
  for (const value of ['', '   ', '\u200b\u200b', null, undefined, 42, {}]) {
    const result = moderation.moderateMessage(value);
    assert.equal(result.allowed, false);
    assert.equal(result.strike, false);
  }
});

test('normalizeForProfanity collapses 3+ repeats and maps leetspeak', () => {
  assert.equal(moderation.normalizeForProfanity('FUUUUCK'), 'fuck');
  assert.equal(moderation.normalizeForProfanity('sh1t'), 'shit');
  assert.equal(moderation.normalizeForProfanity('b@d'), 'bad');
  assert.equal(moderation.normalizeForProfanity('ass'), 'ass');
});

test('sanitized message is still plain text (XSS is neutralised at render time, not by stripping)', () => {
  const result = moderation.moderateMessage('<script>alert(1)</script>');
  assert.equal(result.allowed, true);
  assert.equal(result.cleanText, '<script>alert(1)</script>');
});
