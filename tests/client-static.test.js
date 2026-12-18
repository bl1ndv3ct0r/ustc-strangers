'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const clientDir = path.join(root, 'client');

function read(file) {
  return fs.readFileSync(path.join(clientDir, file), 'utf8');
}

test('client bundle files exist', () => {
  for (const file of ['index.html', 'styles.css', 'app.js', 'config.js', 'favicon.svg', 'vendor/socket.io.min.js']) {
    const full = path.join(clientDir, file);
    assert.equal(fs.existsSync(full), true, `${file} should exist`);
    if (file !== 'vendor/socket.io.min.js') {
      assert.ok(full && fs.statSync(full).size > 0, `${file} should not be empty`);
    }
  }
  assert.ok(fs.statSync(path.join(clientDir, 'vendor/socket.io.min.js')).size > 10_000);
});

test('client never uses HTML injection sinks for dynamic content', () => {
  const app = read('app.js');
  const forbidden = [
    /\binnerHTML\b/,
    /\bouterHTML\b/,
    /\binsertAdjacentHTML\b/,
    /\bdocument\.write\b/,
    /\bdocument\.writeln\b/,
    /\beval\s*\(/,
    /\bnew\s+Function\b/,
    /\bsetAttribute\s*\(\s*['"]style['"]/,
    /\bsetAttribute\s*\(\s*['"]on/i
  ];
  for (const pattern of forbidden) {
    assert.equal(pattern.test(app), false, `client/app.js must not match ${pattern}`);
  }
});

test('index.html has no inline scripts, inline styles, inline handlers or javascript: URLs', () => {
  const html = read('index.html');
  const scripts = html.match(/<script\b[^>]*>/gi) || [];
  assert.ok(scripts.length >= 3, 'expected vendored socket.io, config.js and app.js');
  for (const tag of scripts) {
    assert.match(tag, /\bsrc="(?!https?:|data:|javascript:)[^"]+"/i, `script must be a local external file: ${tag}`);
  }
  assert.equal(/<style\b/i.test(html), false, 'styles must live in styles.css');
  assert.equal(/\sstyle\s*=\s*["']/i.test(html), false, 'no inline style attributes');
  assert.equal(/\son[a-z]+\s*=\s*["']/i.test(html), false, 'no inline event handlers');
  assert.equal(/javascript:/i.test(html), false, 'no javascript: URLs');
  assert.match(html, /http-equiv="Content-Security-Policy"/);
});

test('index.html contains the required landing, gate and chat copy', () => {
  const html = read('index.html');
  assert.match(html, /USTC Strangers/);
  assert.match(html, /Talk to one random USTC stranger\. Text only\. No signup\./);
  assert.match(html, /Zero history/);
  assert.match(html, /Chats are temporary &amp; deleted when you leave/);
  assert.match(html, /Start chatting/);
  assert.match(html, /Before you start/);
  assert.match(html, /I am 18 or older and agree to the rules,/);
  assert.match(html, /Chatting with a stranger/);
  assert.match(html, /Terms of Use/);
  assert.match(html, /Privacy Policy/);
});

test('department matching UI is completely removed from the client', () => {
  const html = read('index.html');
  const app = read('app.js');
  for (const forbidden of [
    'Who do you want to meet?',
    'Any Dept',
    '>CSE<',
    '>EEE<',
    '>Pharmacy<',
    '>BBTech<',
    '>BBA<',
    'own-dept',
    'preferDept',
    'ownDept',
    'Looking for:',
    'chat-dept',
    'searching-detail'
  ]) {
    assert.equal(html.includes(forbidden), false, `index.html must not contain ${forbidden}`);
  }
  for (const forbidden of ['preferDept', 'ownDept', 'deptLabel', 'chat-dept', 'searching-detail', 'departments']) {
    assert.equal(app.includes(forbidden), false, `app.js must not contain ${forbidden}`);
  }
  assert.equal(/department/i.test(html.replace(/data-dialog="privacy-dialog"|id="privacy-dialog"/g, '')), false, 'no department copy in the page');
  assert.equal(/department/i.test(app), false, 'no department logic in app.js');
});

test('frontend config is public and defaults to same-origin', () => {
  const config = read('config.js');
  assert.match(config, /window\.USTC_CONFIG\s*=\s*\{/);
  assert.match(config, /SERVER_URL:\s*""/);
  assert.equal(/secret/i.test(config.replace(/Never put secrets here/gi, '')), false);
});
