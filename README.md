# USTC Strangers

A no-signup, text-only, one-on-one random chat for USTC students. Dark, minimalist UI, department-aware FIFO matching, server-side moderation, 3-strike temporary mutes, explicit-only report snapshots, and zero chat history.

> Student-run project. Not an official University of Science and Technology Chittagong (USTC) service and not endorsed by the university. You must be 18 or older to use it.

---

## 1. What's included

- **Landing, rules gate and chat flows** — "USTC Strangers" hero card with live online count and zero-history badge, "Before you start" rules + mutual department selector + optional own department + mandatory 18+/Terms/Privacy checkbox, searching radar, chat with "Chatting with a stranger" top bar, 3-dot Report/Leave menu, and a composer with a two-step **Next → Sure?** button.
- **No accounts, no database** — users are a random Socket.IO session ID while their tab is connected. Nothing is written to disk.
- **Mutual department matching** — prefers Any Dept, CSE, EEE, Pharmacy, BBTech, English or BBA; optional own department. A pair is made only when both people's choices fit each other. FIFO among compatible waiting users.
- **Clean room lifecycle** — rooms exist only in memory and are torn down immediately on Next, Leave, Report, mute, disconnect or server shutdown. The displaced user is requeued first (oldest position) and never instantly re-paired with the person who left/skipped.
- **Server-side moderation** — every message is checked before it is forwarded or stored: Bangladeshi phone numbers in any common format (including Bengali digits and separators), URLs/domains/emails/social handles/contact keywords, and editable English/Bangla/Banglish profanity, slurs and sexual-content lists. Leetspeak, zero-width characters, spacing/punctuation tricks and repeated letters are normalised. Blocked messages are never delivered.
- **3-strike temporary mute (configurable)** — a polite warning first, then strikes; the third strike removes the rule-breaker from the room, mutes that socket for a configurable duration (default 5 minutes) and quietly requeues the partner. Blocked messages are not counted as strikes for format errors like "too long" or "empty".
- **Safety controls** — XSS-safe rendering (`textContent` only for messages and server data), strict CSP, per-socket token-bucket rate limits, 10 KB socket event cap, 500-character message cap, origin allow-list, Helmet security headers, no optimistic echo, optional Cloudflare Turnstile human check, and token-protected in-memory report review.
- **Reports on explicit action only** — pressing **Report** and confirming saves a snapshot of the last 5–10 messages, department labels, both temporary session IDs and the report time, in memory only (default TTL 24 h, cap 500). The reported user is not told; they are simply requeued.
- **Real Terms of Use and Privacy Policy** — built-in dialogs that explain data handling in plain language.
- **Fully responsive** — mobile-first layout with a compact chat topbar/composer and desktop layout, plus reduced-motion support.

---

## 2. Folder structure

```text
ustc-strangers/
├── client/                     # Static frontend (no build step)
│   ├── index.html              # All screens + Terms/Privacy/Report dialogs (no inline JS/CSS)
│   ├── styles.css              # Dark emerald theme, dot-grid background, responsive rules
│   ├── app.js                  # Socket.IO client logic, state machine, safe DOM rendering
│   ├── config.js               # window.USTC_CONFIG = { SERVER_URL: "" }  <-- edit for split deploys
│   ├── favicon.svg             # Two overlapping circles (emerald + coral)
│   └── vendor/
│       └── socket.io.min.js    # Bundled Socket.IO 4.8 browser client (no CDN required)
├── server/
│   ├── index.js                # Express + Socket.IO server, config, CORS/CSP, rate limits, handlers
│   ├── matchmaker.js           # Department-aware FIFO queue + transient rooms/history
│   ├── moderation.js           # Normalisation, phone/link detection, profanity matcher
│   ├── blocklists.js           # Editable contact keywords + EN/Bangla/Banglish lists
│   ├── reportStore.js          # In-memory TTL/capped report snapshots
│   └── constants.js            # Canonical department values/labels
├── tests/
│   ├── moderation.test.js      # Unit tests for moderation (16 tests)
│   ├── matchmaker.test.js      # Matching, FIFO, compatibility, teardown tests
│   ├── reportStore.test.js     # TTL, cap, snapshot shape tests
│   ├── integration.test.js     # HTTP API + Socket.IO end-to-end flows
│   ├── turnstile.test.js       # Turnstile hook with a stubbed Cloudflare endpoint
│   ├── client-static.test.js   # Checks frontend for inline HTML sinks/scripts/styles
│   └── helpers/socket-client.js
├── .env.example                # Copy to .env for local development
├── .gitignore
├── package.json
├── package-lock.json
└── README.md
```

---

## 3. Tech stack

- **Backend:** Node.js 18.18+ (tested on Node 26), Express 4, Socket.IO 4, Helmet 8, dotenv.
- **Frontend:** Plain HTML, CSS and vanilla JavaScript. Socket.IO browser client is vendored in `client/vendor/`, so the frontend works on any static host with no build step and no third-party script CDN (except optional Turnstile when enabled).
- **Data:** Process memory only. No database, no cookies, no analytics.

---

## 4. Run locally

Prerequisites: **Node.js 18.18 or newer** and npm. (Check with `node --version`.)

```bash
# 1. Go to the project folder
cd ustc-strangers

# 2. Install dependencies (backend + test-only socket.io-client)
npm install

# 3. Create your local env file (defaults work out of the box)
cp .env.example .env          # Windows PowerShell: Copy-Item .env.example .env

# 4. Start the server (Express serves the client too)
npm start
```

Open **http://localhost:3000** in two browser tabs or two different browsers. Pick CSE + own department EEE in one tab, EEE + own department CSE in the other, tick the age/rules box in both, and press **Start chatting** to get matched.

- `npm run dev` starts with Node's built-in `--watch` (Node 18.11+), restarting on server file changes.
- Health check: `http://localhost:3000/healthz`
- Runtime public config: `http://localhost:3000/api/config`

> **Windows note for this workspace only:** Node is not installed system-wide in the environment where this project was built; a portable Node binary was used for testing. On your own machine, install Node from nodejs.org or use `nvm`, then the commands above work as written.

### Try the main flows locally

| Flow | How to test |
| --- | --- |
| Match | Two tabs, compatible departments & own departments, both press Start chatting. |
| Moderation | Send a Bangladeshi mobile number, a link/social handle, or a slur from `server/blocklists.js`. The sender sees "Message not sent · Strike x of 3"; the other tab receives nothing. |
| Mute | Send three rule-breaking messages. Third strike shows the muted countdown; the partner is quietly requeued. |
| Next | First press shows coral **Sure?**; it reverts after 3 seconds. Press again within 3 seconds to skip. Both users are requeued; they are not instantly re-paired. |
| Leave / Report | 3-dot menu → Leave ends the chat for you and requeues the partner. Report opens a confirmation dialog, stores one snapshot, and shows the "Report sent" screen. |
| Zero history | After leaving/skipping, the chat bubbles are gone. Reports are the only thing retained, and only after explicit confirmation. |

---

## 5. Environment variables

Copy `.env.example` to `.env` and edit. Never commit `.env`.

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `3000` | HTTP port. Render sets this automatically. |
| `NODE_ENV` | `development` | Set to `production` on Render. Controls HSTS, `trust proxy`, and whether arbitrary localhost origins are allowed. |
| `CLIENT_ORIGINS` | empty | Comma-separated browser origins allowed to call the API and open sockets, e.g. `https://ustc-strangers.vercel.app,https://your-domain.com`. Same-origin requests are always allowed. In development, any `localhost`/`127.0.0.1` port is allowed. |
| `PUBLIC_BACKEND_URL` | empty | Optional extra allowed origin if the backend is reached through a custom domain. |
| `RENDER_EXTERNAL_URL` | empty | Set automatically by Render; the server adds it to the allowed origins. |
| `TURNSTILE_SITE_KEY` | empty | Cloudflare Turnstile site key. Human check is enabled only when **both** Turnstile keys are set. |
| `TURNSTILE_SECRET_KEY` | empty | Cloudflare Turnstile secret key. Never exposed to the client. |
| `ADMIN_TOKEN` | empty | Long random secret for `GET /api/admin/reports`. If empty, the admin endpoint returns 404. |
| `STRIKE_LIMIT` | `3` | Rule-breaking messages before a temporary mute. |
| `MUTE_MS` | `300000` (5 min) | How long the socket is muted after the last strike. Min 1000. |
| `STRIKE_WINDOW_MS` | `600000` (10 min) | How long strikes are remembered on a socket. |
| `HISTORY_LIMIT` | `10` | Messages kept transiently in a live room (clamped to 5–10) for report context. |
| `REPORT_TTL_MS` | `86400000` (24 h) | Report snapshot lifetime in memory. |
| `REPORT_MAX` | `500` | Maximum number of report snapshots kept; oldest evicted first. |

Generate a strong admin token:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

---

## 6. Tests

```bash
npm test
```

Uses Node's built-in test runner (`node --test`). At the time of writing there are **53 tests** across 6 files covering:

- moderation normalisation, phone formats (English and Bengali digits, separators), links/domains/social handles, leetspeak/spacing obfuscation, Bangla and Banglish lists, false-positive guards (`class`, `grass`, `pass`, code abbreviations), 500-char limit, empty/non-string input, and plain-text preservation;
- matchmaker FIFO order, mutual department compatibility, department validation, previous-partner avoidance, requeue fairness, room teardown and transient history limits;
- report store TTL, cap eviction, newest-first listing and defensive copies;
- end-to-end HTTP + Socket.IO: static assets, security headers, CORS with hostile vs. localhost origins, admin auth (including 403 for hostile origins), disallowed socket origins, match + message forwarding, blocked messages not forwarded, 3-strike mute + partner requeue, mute persistence on the socket, Next/Leave/disconnect/Report flows, admin report snapshot contents, rate limiting and non-strike validation errors;
- Turnstile hook (disabled unless both keys are set; verification once per socket; missing/invalid tokens rejected) with `global.fetch` stubbed so no real Cloudflare or internet access is required;
- static checks that the client never uses HTML injection sinks and has no inline scripts/styles/handlers.

The integration tests start the server on an ephemeral port inside the test process; no server needs to be running first.

---

## 7. How matching works

Implemented in `server/matchmaker.js`:

- A waiting user is `{ socketId, preferDept, ownDept, joinedAt, lastPartnerId }`.
- **Mutual compatibility:** `A` wants `B` when `A.preferDept === 'any'` or (`B.ownDept !== 'none'` and `A.preferDept === B.ownDept`); `B` wants `A` symmetrically. A pair is created only if both directions are true.
- **FIFO:** when a user joins, the oldest waiting compatible candidate is chosen (incompatible older users are skipped, not dropped).
- **No instant re-pairing:** when `Next` or a partner leaving/Report/disconnect requeues someone, the requeued entry carries `lastPartnerId` pointing at the old partner. `canMatch` rejects the pair while that link is present in either direction. A third user breaks the tie, or re-entering the queue fresh resets the link.
- **Next fairness:** on `chat:next`, the displaced stranger is requeued **first** with `reason: 'partner_left'`, then the skipper requeues with `reason: 'next'`. If a compatible third person is already waiting, the displaced partner gets the first chance at them.
- **Rooms:** created with a random UUID, two user entries, creation time and a rolling `messages` array capped at `HISTORY_LIMIT`. `teardownRoom(socketId)` immediately deletes the room from both maps and returns `{ room, leaver, partner }` so callers can snapshot or requeue before dropping it. Messages are kept only in memory and only while the room is alive.

---

## 8. Moderation and blocklists

Implemented in `server/moderation.js`; lists live in `server/blocklists.js`.

**Pipeline (in order):** room check → mute check → message rate limit → sanitize + length (500 codepoints) → phone → link/contact → sexual content → slurs → general profanity → forward to both users.

- `sanitizeMessage` applies Unicode NFKC, removes invisible/format characters (including zero-width), strips control characters, normalises line endings, collapses runs of spaces/tabs to one space (preserving newlines), collapses 3+ newlines to 2, trims, and returns NFC plain text.
- **Phone detection** (`hasPhoneNumber`) catches `+8801XXXXXXXXX`, `8801XXXXXXXXX`, `01XXXXXXXXX` and digit variants with spaces, dashes, dots, brackets or Bengali `০-৯` / Arabic-Indic digits, with or without a leading `+`. Normal chat numbers without a BD mobile shape (e.g. roll numbers, `2026`, weighted averages) are not flagged.
- **Links/contact** (`hasLinkOrContact`) catches URL schemes, `www.`, known-TLD domains (`.com`, `.bd`, `.xyz`, `.link`, `.me`, `.tk`, …), spaced/dotted obfuscation like `evil . com`, email addresses, `@handles`, and social/contact keywords (`facebook`, `instagram`, `insta`, `whatsapp`, `telegram`, `fb`, `t.me`, `wa.me`, `gmail`, etc.), including letter-spaced/leet forms.
- **Profanity matcher** (`detectProfanity`) lowercases, maps leetspeak (`0→o`, `1→i`, `3→e`, `4→a`, `5→s`, `6→g`, `7→t`, `8→b`, `9→g`, `@→a`, `$→s`, `!→i`, `|→i`), ignores separators/punctuation between letters and tolerates repeated letters (`fuuuck`, `m a d a r c h o d`). Matching is done on a compact letter string with original-word boundary checks, so short terms do not trigger inside innocent words (`class`, `grass`, `pass`, `dumbass` is matched explicitly). It handles English, Bangla Unicode and Banglish with linear-ish performance (no catastrophic regex backtracking).
- **Warnings and strikes:** blocked messages get a polite reason (`PHONE`, `LINK`, `SEXUAL`, `SLUR`, `PROFANITY`) and a strike. Format errors (`TOO_LONG`, `EMPTY`, `INVALID`) are rejected without a strike. Rate limiting is applied before moderation so floods cannot force moderation work.
- **Strike reset:** a successful 3rd strike clears the current strikes, sets a server-side mute on that socket until `now + MUTE_MS`, tears down the room, emits `chat:blocked` then `moderation:muted`, and quietly requeues the partner. Any queue/message attempts while muted are rejected with `MUTED`.
- **XSS is not stripped from text** — `<script>` / `<img onerror=…>` are forwarded as harmless plain text and rendered by the client using `textContent`, never HTML.

### Editing the lists

Edit `server/blocklists.js` and restart the server:

```js
module.exports = {
  contactKeywords: ['fb', 'facebook', 'instagram', /* ... */],
  profanity: {
    en:       { profanity: [/* ... */], slurs: [/* ... */], sexual: [/* ... */] },
    bangla:   { profanity: [/* ... */], slurs: [/* ... */], sexual: [/* ... */] },
    banglish: { profanity: [/* ... */], slurs: [/* ... */], sexual: [/* ... */] }
  }
};
```

- Write words/phrases as normal lowercase text (English, Bangla Unicode, or Banglish). Punctuation/spaces inside an entry are ignored by the matcher, so `madar chod` also catches `madarchod` and `m a d a r c h o d`.
- Category order decides which warning is shown when a term is in several lists: **sexual → slur → profanity**.
- Avoid very short/ambiguous words that appear inside normal names or words unless they are genuinely abusive; the matcher only accepts whole-word boundaries in the original text.
- Run `npm test` after editing to confirm nothing regressed.

---

## 9. Privacy, reports and the admin endpoint

- **Normal chats** are not logged to disk or a database. The only per-room state is the last `HISTORY_LIMIT` messages in memory, discarded on room teardown (Next, Leave, Report, mute, partner disconnect, or server restart).
- **Online count** is the number of currently connected sockets (tabs/windows), not unique people.
- **Reports** are created only when a user opens the 3-dot menu, chooses **Report**, and confirms **Report & leave chat**. The snapshot contains:
  - `id`, `createdAt`, `expiresAt`
  - `reporter` and `reported`: `{ sessionId, department }` (department is the own-department label they chose, or `null`)
  - `recentMessages`: last up to 10 messages from that live room, each `{ role: 'reporter' | 'stranger', text, at }`
- Reports are stored in process memory only (`server/reportStore.js`), expire after `REPORT_TTL_MS`, and are capped at `REPORT_MAX`. No IP address, browser fingerprint, or real name is added. Reports disappear on server restart/redeploy.
- **Admin review:** set `ADMIN_TOKEN` and call:

```bash
# Authorization: Bearer <token>
curl -H "Authorization: Bearer $ADMIN_TOKEN" http://localhost:3000/api/admin/reports

# or X-Admin-Token: <token>
curl -H "X-Admin-Token: $ADMIN_TOKEN" http://localhost:3000/api/admin/reports
```

  The response is `{ count, ttlMs, generatedAt, reports: [...] }` with newest reports first. Without a configured `ADMIN_TOKEN` the endpoint returns **404**; a wrong token returns **401**; more than 20 failures from one IP in 15 minutes returns **429**. CORS rules still apply to `/api/*`, so a hostile browser origin gets **403** even with a guessed header. Never expose `ADMIN_TOKEN` in frontend code or logs.

- **Turnstile:** if enabled, Cloudflare receives the challenge interaction; the server sends the token and secret directly to Cloudflare's `siteverify` endpoint. No other third party is contacted by the app.

---

## 10. Socket.IO protocol

The server is authoritative for everything. Clients never echo their own messages optimistically; they render the server's `chat:message` with `from: 'you'`.

### Client → server

| Event | Payload | Meaning |
| --- | --- | --- |
| `queue:join` | `{ preferDept, ownDept, turnstileToken? }` | Join the queue. `preferDept`: `any`/`cse`/`eee`/`pharmacy`/`bbtech`/`english`/`bba`; `ownDept`: `none` or a department. |
| `queue:leave` | — | Cancel while waiting. |
| `chat:next` | — | Skip current stranger (after the UI's two-step confirm). |
| `chat:leave` | — | Leave chat and go offline from matching. |
| `chat:message` | `{ text }` | Send a message. Cleaned/checked before forwarding. |
| `chat:report` | — | Snapshot the chat, end it for the reporter, requeue the partner quietly. |

### Server → client

| Event | Payload |
| --- | --- |
| `presence:update` | `{ count, at }` — online socket count. |
| `queue:waiting` | `{ preferDept, ownDept, reason: 'initial' \| 'next' \| 'partner_left' \| 'partner_disconnected', position, notice? }` |
| `queue:left` | `{}` |
| `match:found` | `{ partner: { department \| null }, you: { department \| null, preferDept }, startedAt }` |
| `chat:message` | `{ id, text, from: 'you' \| 'stranger', at }` |
| `chat:blocked` | `{ code, message, strikes, strikeLimit, remaining, muted }` — sent only to the sender of a rule-breaking message. |
| `chat:closed` | `{ reason: 'you_left' }` |
| `chat:reported` | `{ reportId, message }` |
| `moderation:muted` | `{ mutedUntil, retryAfterMs, message }` |
| `app:error` | `{ code, message, retryAfterMs?, mutedUntil? }` — codes include `INVALID_DEPARTMENT`, `ALREADY_WAITING`, `ALREADY_CHATTING`, `IN_CHAT`, `NOT_WAITING`, `NOT_IN_CHAT`, `RATE_LIMIT`, `MUTED`, `TURNSTILE_FAILED`, `BUSY`, `SERVER_ERROR`. |

### Limits

- Max message length: 500 Unicode code points (after the client counts/truncates and the server re-validates).
- Socket.IO `maxHttpBufferSize`: 10 KB per event.
- Token buckets per socket: messages 5 burst then 1/sec; joins 3 burst then 1 per 1.5 s; next 3 burst then 1 per 2 s; reports 2 burst then 1 per 5 s.
- Same-origin browsers are always allowed; in production only `CLIENT_ORIGINS`, `PUBLIC_BACKEND_URL`, and `RENDER_EXTERNAL_URL` (plus same-origin) are accepted. Non-browser clients without an `Origin` header are allowed (they still hit rate limits, Turnstile and moderation).

---

## 11. Cloudflare Turnstile (optional human check)

Disabled unless **both** keys are configured; local development works with no Cloudflare account.

1. Create a free Turnstile widget at <https://dash.cloudflare.com/?to=/:account/turnstile> (Managed mode works; add your frontend hostname(s), e.g. `ustc-strangers.onrender.com`, `ustc-strangers.vercel.app`, `localhost`).
2. Put the **site key** in `TURNSTILE_SITE_KEY` and the **secret key** in `TURNSTILE_SECRET_KEY` (in `.env` locally, or Render env vars).
3. Restart the server. `/api/config` reports `turnstileEnabled: true`; the gate shows the Turnstile widget; the client loads `https://challenges.cloudflare.com/turnstile/v0/api.js` when the widget is needed.
4. On the first `queue:join` from a socket, the server verifies the token with Cloudflare before queueing. Once verified, later requeues on the same socket (Next, partner left, etc.) do not need a new token. A reconnect is a new socket and must verify again.

CSP already allows Cloudflare scripts, frames and verification connections; the server sends the `siteverify` request from Node. If only one key is set, the server logs a warning and keeps Turnstile disabled.

---

## 12. Deploying for free

### Option A — One service on Render (simplest, recommended)

Render runs the Node backend and serves the static `client/` from the same origin, so CORS and cookies (not used) are non-issues.

1. **Push to GitHub** (see steps below).
2. On <https://render.com> → **New +** → **Web Service** → connect your GitHub repo.
3. Settings:
   - **Root Directory:** leave empty (repository root).
   - **Runtime:** Node.
   - **Build Command:** `npm ci --omit=dev`
   - **Start Command:** `npm start`
   - **Health Check Path:** `/healthz`
   - **Instance Type:** Free
4. Environment variables (Render → Environment):
   - `NODE_ENV=production`
   - `ADMIN_TOKEN=<random 64 hex chars>` (or leave blank to disable report review)
   - `TURNSTILE_SITE_KEY=...`, `TURNSTILE_SECRET_KEY=...` (strongly recommended for a public launch; without them the server warns that Turnstile is disabled)
   - `CLIENT_ORIGINS` — optional for same-origin Render; add any custom domain or extra frontend origin, comma-separated.
   - Render sets `PORT` and `RENDER_EXTERNAL_URL` automatically; do not set them manually.
5. Deploy and open `https://<your-service>.onrender.com`. `GET /healthz` should return `{ "ok": true, ... }`.

**Render free-tier notes (check current limits before launch — they change):**

- Free web services **spin down after ~15 minutes without traffic** and cold-start on the next request (often tens of seconds). The first visit shows the client's "Connecting…" / "Can't reach the server. Retrying…" state and the Start button enables once the socket connects.
- Free instances have **ephemeral memory/disk**: live rooms, mutes, strikes and report snapshots are lost on every restart or deploy. That is consistent with the zero-history design, but reports are not durable.
- Free tier includes a monthly instance-hours allowance, bandwidth allowance and build-minute allowance. One always-on free web service can consume most of the monthly hours; a service that spins down uses far less.
- WebSockets are supported; Socket.IO falls back to HTTP long-polling if needed.

### Push to GitHub (if you haven't yet)

```bash
cd ustc-strangers
git init
git add .
git commit -m "Initial USTC Strangers MVP"
git branch -M main
git remote add origin https://github.com/<your-username>/ustc-strangers.git
git push -u origin main
```

`.gitignore` already excludes `node_modules/` and `.env`. Never commit secrets.

### Option B — Render backend + Vercel or Netlify static frontend

Use this if you want the frontend on a separate free static host (faster cold loads than a sleeping Render service for the HTML/CSS/JS; the socket still goes to Render).

1. Deploy the backend on Render as in Option A. Note its URL, e.g. `https://ustc-strangers-api.onrender.com`.
2. Edit `client/config.js`:

   ```js
   window.USTC_CONFIG = {
     SERVER_URL: "https://ustc-strangers-api.onrender.com"
   };
   ```

3. On Render → Environment, set `CLIENT_ORIGINS` to your frontend origin(s), e.g. `https://ustc-strangers.vercel.app`. Redeploy/restart if needed. (The backend's own origin stays allowed for same-origin checks and `/healthz`.)
4. Deploy the **`client/` directory** as a static site:

   **Vercel**
   - **New Project** → import the repo.
   - **Root Directory:** `client`
   - **Framework Preset:** Other
   - **Build Command:** leave empty / override off
   - **Output Directory:** `.` (or leave default `.` for static projects)
   - Deploy. Add your Vercel domain (and preview domains if you want previews to work) to `CLIENT_ORIGINS`, comma-separated — preview URLs change per deployment, so either add the `https://<project>-git-<branch>-<team>.vercel.app` pattern manually, or test on the production URL only.

   **Netlify**
   - **Add new site** → import the repo.
   - **Base directory:** `client`
   - **Build command:** leave empty
   - **Publish directory:** `client`
   - Deploy. Or simply drag the `client/` folder onto Netlify Drop after editing `config.js`.
   - Add your `https://<site>.netlify.app` domain to Render's `CLIENT_ORIGINS`.

5. Open the frontend URL, open DevTools → Network, and confirm the Socket.IO connection goes to your Render host over `wss://`. The meta CSP in `client/index.html` allows `https:`/`wss:`/`ws:` connections for this reason.

**Vercel / Netlify free-tier notes (check current limits):**

- Both have generous free tiers for static sites with monthly bandwidth/build-minute limits. Static hosting stays online when the Render backend is asleep; the first chat connection may take a while and the UI shows "Connecting…" / retries automatically.
- Static hosts serve over HTTPS, so the Render backend URL must be HTTPS (it is by default on `onrender.com`). Plain `http://` non-localhost backends are blocked by the CSP meta tag and by browser mixed-content rules.

### Option C — Render backend + GitHub Pages frontend

1. Deploy the backend on Render as above and set `client/config.js` `SERVER_URL` to the Render HTTPS origin.
2. Put the frontend on GitHub Pages. Pages only serves from a branch folder (`/` or `/docs`) or via Actions, so the simplest approaches are:
   - **GitHub Actions (publish `client/` from this repo):** add `.github/workflows/pages.yml`:

     ```yaml
     name: Deploy client to GitHub Pages

     on:
       push:
         branches: [main]
       workflow_dispatch:

     permissions:
       contents: read
       pages: write
       id-token: write

     concurrency:
       group: pages
       cancel-in-progress: true

     jobs:
       deploy:
         runs-on: ubuntu-latest
         environment:
           name: github-pages
           url: ${{ steps.deployment.outputs.page_url }}
         steps:
           - uses: actions/checkout@v4
           - uses: actions/configure-pages@v5
           - uses: actions/upload-pages-artifact@v3
             with:
               path: client
           - id: deployment
             uses: actions/deploy-pages@v4
     ```

     Then in the repo: **Settings → Pages → Build and deployment → Source: GitHub Actions**, and push to `main`.
   - Or copy `client/*` into a `docs/` folder on `main` and choose **Settings → Pages → Deploy from a branch → `main` / `/docs`**.
3. Add `https://<your-username>.github.io` to Render's `CLIENT_ORIGINS` (the origin is just scheme + host, no path; if you use a custom domain, add that origin too).
4. All client asset paths are relative (`styles.css`, `app.js`, `vendor/socket.io.min.js`, `favicon.svg`), so the site works from a project subpath like `https://<user>.github.io/ustc-strangers/`.

**GitHub Pages notes:** public repos get Pages on the free plan; Pages has a soft 1 GB site / 100 GB-per-month bandwidth guideline and CDN caching, so allow a minute or two after deploys. GitHub Actions minutes are free for public repositories (private repos draw from the monthly quota).

### Deployment checklist

- [ ] `NODE_ENV=production` on the backend.
- [ ] `CLIENT_ORIGINS` contains every frontend origin (split deploy) and no wildcards.
- [ ] `ADMIN_TOKEN` is long and random; stored only in host env vars.
- [ ] Both Turnstile keys set for a public deployment.
- [ ] `client/config.js` `SERVER_URL` is the correct HTTPS backend URL (or empty for same-origin) before deploying the static frontend.
- [ ] Health check `/healthz` responds and two browsers can match and chat.
- [ ] Check reports via `curl` with the admin token.
- [ ] Check your host's current free-tier limits and terms.

---

## 13. Security notes and known limitations

**Built-in protections**

- Messages and all server-provided strings are inserted into the DOM only through `textContent`/`createElement`; the frontend has no HTML-string sinks and `tests/client-static.test.js` guards against regressions.
- Strict CSP from Helmet and a matching meta CSP in `index.html`; no inline scripts/styles; scripts limited to `'self'` and Cloudflare Turnstile (when used).
- Origin allow-list for both `/api` CORS and Socket.IO handshakes; hostile origins get 403 / `connect_error`.
- Rate limits on messages, joins, Next and reports; 10 KB max socket event size; 500-char message cap; max 300 messages rendered in the DOM at once.
- Turnstile hook before first match (when configured); token verification is server-side.
- Moderation happens on the server before forwarding or storing; blocked messages never reach the other user.
- Admin reports endpoint protected by a constant-time token comparison and a simple failed-attempt limiter.
- No stack traces or secrets are sent to clients; `x-powered-by` is disabled.

**Limitations / trade-offs (by design or scope)**

- **Single-process, in-memory state.** Do not scale to multiple instances without a shared adapter/queue/report store; rooms, queues, mutes and reports live in this process and vanish on restart.
- **Mute/strike state is tied to the socket.** A user who reconnects gets a new socket ID and starts with clean strikes and no mute. Turnstile raises the cost of automated reconnects but is not a full ban system. For stronger enforcement, add IP/ASN throttling at Cloudflare or a reverse proxy, or a persistent ban store.
- **Online count is sockets, not people** (multiple tabs count multiple times).
- **Text-only.** There are no file/image/attachment inputs, and moderation expects `text` to be a string; there is no media upload endpoint.
- **Reports are temporary.** They expire after `REPORT_TTL_MS`, are capped at `REPORT_MAX`, are kept in memory only, and are lost on restart. There is no notification system or moderator dashboard UI — use the admin JSON endpoint.
- **Blocklist moderation is heuristic.** It catches common evasion tricks, but no filter is perfect and it can produce false positives (for example a legitimate sentence containing a listed word or a domain-like string). Review `server/blocklists.js`, tune over time, and rely on the human Report flow for context. The lists are intentionally editable and not exposed as an API.
- **No email/contact or appeals workflow** is included; add a contact method to `index.html` before a real campus launch if needed.
- **Legal age gate is self-declared.** The checkbox is a good-faith gate, not verification.
- **Free hosting cold starts.** On Render's free tier the backend sleeps after inactivity; the client retries and enables "Start chatting" once connected.

---

## 14. Troubleshooting

| Symptom | Likely cause / fix |
| --- | --- |
| "Can't reach the server. Retrying…" and Start stays disabled | Backend not running or wrong `SERVER_URL` in `client/config.js`. Check `GET /healthz`. On Render free tier the first request may take a while to wake the service. |
| "Origin not allowed" / socket `connect_error` in production | Add your exact frontend origin (scheme + host, no trailing slash) to `CLIENT_ORIGINS` on the backend and restart/redeploy. Also add any custom domain. |
| Gate still shows no human check after setting keys | Both `TURNSTILE_SITE_KEY` and `TURNSTILE_SECRET_KEY` must be set, then restart. Check `/api/config` shows `turnstileEnabled: true`. If a content blocker blocks `challenges.cloudflare.com`, Turnstile can't load. |
| `/api/admin/reports` returns 404 | `ADMIN_TOKEN` is not set on the server. Set it and restart. |
| `/api/admin/reports` returns 401/429 | Wrong/missing token, or too many failed attempts from your IP (wait ~15 minutes or restart locally). |
| "Message not sent" on a harmless sentence | A blocklisted word or domain-like pattern matched. Edit `server/blocklists.js` (or ask the reporter to use Report for human review). Check the exact code in DevTools or add a unit test in `tests/moderation.test.js`. |
| Stuck on "Looking for a USTC stranger…" | Nobody compatible is waiting yet. Department matching is mutual: e.g. a CSE-only seeker without sharing their own department can only match someone who is CSE and chose Any Dept, or chose the seeker's shared department. Try "Any Dept" for testing. |
| Mutual match not happening after Next | By design, the previous pair is not instantly re-paired while `lastPartnerId` is set. A third user or leaving/re-entering the queue resets it. |
| Windows PowerShell blocks `npm` / `node` | Install Node 18.18+ from nodejs.org and reopen the terminal; or in this workspace only, prepend the portable Node directory to `$env:Path` as described in section 4. |

---

## 15. Quick customization guide

- **Colors/theme:** CSS variables at the top of `client/styles.css` (`--bg`, `--surface`, `--primary`, `--coral`, …).
- **Departments:** edit `server/constants.js` (`DEPARTMENTS`, `OWN_DEPARTMENTS`). The client renders chips/select from `/api/config`, so it updates automatically. Keep the `any` and `none` special values.
- **Copy / rules / Terms / Privacy:** `client/index.html`. Keep the mandatory checkbox text and `#agree-check` id, and avoid inline scripts/styles because of the CSP.
- **Limits / strike behavior:** env vars in section 5.
- **Blocklists:** `server/blocklists.js` (section 8).
- **Landing page footer/details:** if you run a public deployment, add a real contact address for report/privacy questions in the Terms/Privacy dialogs and footer.

No license file is included; add one (e.g. MIT) if you plan to publish the repository.
