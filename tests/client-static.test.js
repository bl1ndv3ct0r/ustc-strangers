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
  for (const file of ['index.html', 'styles.css', 'app.js', 'config.js', 'favicon.svg', 'assets/ustc-logo.png', 'vendor/socket.io.min.js']) {
    const full = path.join(clientDir, file);
    assert.equal(fs.existsSync(full), true, `${file} should exist`);
    if (file !== 'vendor/socket.io.min.js') {
      assert.ok(full && fs.statSync(full).size > 0, `${file} should not be empty`);
    }
  }
  assert.ok(fs.statSync(path.join(clientDir, 'vendor/socket.io.min.js')).size > 10_000);

  const logo = fs.readFileSync(path.join(clientDir, 'assets/ustc-logo.png'));
  assert.deepEqual(
    Array.from(logo.subarray(0, 8)),
    [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
    'assets/ustc-logo.png must be a real PNG'
  );
  assert.ok(logo.length > 10_000, 'assets/ustc-logo.png should be a full-size logo image');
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
  assert.match(html, /Made by <strong>S\. M\. Ashfaq Uddin<\/strong>/);
  assert.match(html, /CSE, USTC/);
  assert.match(html, /Stranger is typing/);
});

test('typing indicator is ephemeral, text-only and wired to the socket', () => {
  const html = read('index.html');
  const app = read('app.js');

  assert.match(html, /id="typing-indicator"[^>]*role="status"[^>]*aria-live="polite"[^>]*hidden/);
  assert.match(html, /class="typing-dots"/);
  assert.equal((html.match(/class="typing-dot"/g) || []).length, 3);

  for (const needle of ['typing:start', 'typing:stop', 'peer:typing']) {
    assert.ok(app.includes(needle), `app.js should handle ${needle}`);
  }
  assert.match(app, /TYPING_IDLE_MS = 1200/);
  assert.match(app, /setTypingIndicator/);
  // The indicator text is static markup; app.js only toggles visibility.
  assert.equal(app.includes('Stranger is typing'), false);
});

test('the USTC logo image is the favicon and replaces the two-circle mark in every view', () => {
  const html = read('index.html');
  const css = read('styles.css');

  assert.match(html, /<link rel="icon" href="assets\/ustc-logo\.png" type="image\/png">/);
  assert.equal(html.includes('favicon.svg'), false, 'the old SVG favicon link should be gone');

  const logos = html.match(/<img\b[^>]*src="assets\/ustc-logo\.png"[^>]*>/g) || [];
  assert.equal(logos.length, 3, 'landing hero, searching radar and chat header should each use the logo');
  for (const tag of logos) {
    assert.match(tag, /alt="USTC Strangers logo"/, `logo must have meaningful alt text: ${tag}`);
    assert.match(tag, /\bwidth="\d+"/, `logo must reserve width to avoid layout shift: ${tag}`);
    assert.match(tag, /\bheight="\d+"/, `logo must reserve height to avoid layout shift: ${tag}`);
  }

  assert.match(html, /class="brand-mark"[\s\S]*?class="brand-logo logo-frame"[\s\S]*?<img src="assets\/ustc-logo\.png"/);
  assert.match(html, /class="radar"[\s\S]*?class="radar-core logo-frame"[\s\S]*?<img src="assets\/ustc-logo\.png"/);
  assert.match(html, /class="chat-logo logo-frame"[\s\S]*?<img src="assets\/ustc-logo\.png"/);

  for (const legacy of ['brand-dots', 'dot--green', 'dot--coral']) {
    assert.equal(html.includes(legacy), false, `index.html must not keep the old two-circle mark (${legacy})`);
    assert.equal(css.includes(legacy), false, `styles.css must not keep the old two-circle mark (${legacy})`);
  }

  for (const selector of ['.logo-frame', '.brand-logo', '.radar-core', '.chat-logo']) {
    assert.ok(css.includes(selector), `styles.css should style ${selector}`);
  }
});

test('terminal theme uses monospace typography and phosphor accents', () => {
  const css = read('styles.css');
  for (const token of ['JetBrains Mono', 'Fira Code', 'Consolas', '#00ff88', '#22c55e', '#050807', '#0b120f']) {
    assert.ok(css.includes(token), `styles.css should use ${token}`);
  }
  assert.match(css, /\.typing-indicator\s*\{/);
  assert.match(css, /\.creator-credit\s*\{/);
  assert.match(css, /@keyframes typing-blink/);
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
