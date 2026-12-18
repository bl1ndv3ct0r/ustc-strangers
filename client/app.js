/* ==========================================================================
   USTC Strangers — frontend behaviour
   --------------------------------------------------------------------------
   Security rule for this file: server- or user-supplied data (messages,
   department labels, nicknames, error text, notices) is ONLY inserted with
   textContent or DOM creation APIs. HTML-string injection sinks are never
   used with dynamic data.
   ========================================================================== */
(function () {
  'use strict';

  // -------------------------------------------------------------------------
  // Configuration + constants
  // -------------------------------------------------------------------------

  var SERVER_URL = (function () {
    var raw = window.USTC_CONFIG && typeof window.USTC_CONFIG.SERVER_URL === 'string'
      ? window.USTC_CONFIG.SERVER_URL.trim()
      : '';
    return raw.replace(/\/+$/, '');
  })();

  var DEFAULT_CONFIG = {
    turnstileEnabled: false,
    turnstileSiteKey: null,
    maxMessageLength: 500,
    departments: [
      { value: 'any', label: 'Any Dept' },
      { value: 'cse', label: 'CSE' },
      { value: 'eee', label: 'EEE' },
      { value: 'pharmacy', label: 'Pharmacy' },
      { value: 'bbtech', label: 'BBTech' },
      { value: 'english', label: 'English' },
      { value: 'bba', label: 'BBA' }
    ],
    ownDepartments: [
      { value: 'none', label: 'Prefer not to say' },
      { value: 'cse', label: 'CSE' },
      { value: 'eee', label: 'EEE' },
      { value: 'pharmacy', label: 'Pharmacy' },
      { value: 'bbtech', label: 'BBTech' },
      { value: 'english', label: 'English' },
      { value: 'bba', label: 'BBA' }
    ],
    strikeLimit: 3,
    muteMs: 300000,
    historyLimit: 10,
    reportTtlMs: 86400000
  };

  var SCREENS = ['landing', 'gate', 'searching', 'chat', 'muted', 'reported'];
  var MAX_RENDERED_MESSAGES = 300;
  var NEXT_CONFIRM_MS = 3000;
  var JOIN_TIMEOUT_MS = 15000;
  var NEXT_TIMEOUT_MS = 4000;
  var CANCEL_TIMEOUT_MS = 3000;
  var WARNING_AUTO_HIDE_MS = 10000;
  var TURNSTILE_SCRIPT_URL = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';

  function $(id) {
    return document.getElementById(id);
  }

  function cloneDefaults() {
    return {
      turnstileEnabled: DEFAULT_CONFIG.turnstileEnabled,
      turnstileSiteKey: DEFAULT_CONFIG.turnstileSiteKey,
      maxMessageLength: DEFAULT_CONFIG.maxMessageLength,
      departments: DEFAULT_CONFIG.departments.slice(),
      ownDepartments: DEFAULT_CONFIG.ownDepartments.slice(),
      strikeLimit: DEFAULT_CONFIG.strikeLimit,
      muteMs: DEFAULT_CONFIG.muteMs,
      historyLimit: DEFAULT_CONFIG.historyLimit,
      reportTtlMs: DEFAULT_CONFIG.reportTtlMs
    };
  }

  var state = {
    screen: 'landing',
    configLoaded: false,
    connected: false,
    config: cloneDefaults(),
    labels: new Map(),
    socket: null,
    onlineCount: null,

    // Gate / preferences
    preferDept: 'any',
    ownDept: 'none',
    agreed: false,
    joining: false,
    joinTimer: null,

    // Turnstile
    turnstile: {
      scriptState: 'idle', // idle | loading | loaded | error
      widgetId: null,
      token: null
    },

    // Searching
    cancelTimer: null,

    // Chat
    inChat: false,
    composerEnabled: false,
    leaving: false,
    nextConfirming: false,
    nextConfirmTimer: null,
    nextTimeout: null,
    partnerDept: null,
    pendingSend: null,
    sendInFlight: false,
    warningTimer: null,
    isComposing: false,

    // Report dialog
    reportSending: false,

    // Mute
    mute: {
      endsAt: 0,
      timer: null
    }
  };

  // -------------------------------------------------------------------------
  // Small helpers
  // -------------------------------------------------------------------------

  function safeString(value, fallback) {
    return typeof value === 'string' ? value : (fallback || '');
  }

  function prefersFinePointer() {
    try {
      return window.matchMedia('(pointer: fine)').matches;
    } catch (err) {
      return true;
    }
  }

  function deptLabel(value) {
    if (state.labels.has(value)) return state.labels.get(value);
    return typeof value === 'string' && value ? value : '';
  }

  function normalizeDepartments(list, fallback) {
    if (!Array.isArray(list)) return fallback.slice();
    var cleaned = [];
    for (var i = 0; i < list.length; i += 1) {
      var item = list[i];
      if (!item || typeof item.value !== 'string' || typeof item.label !== 'string') continue;
      if (!/^[a-z0-9_-]{1,24}$/i.test(item.value)) continue;
      if (cleaned.some(function (entry) { return entry.value === item.value; })) continue;
      cleaned.push({ value: item.value, label: item.label.slice(0, 40) });
    }
    return cleaned.length > 0 ? cleaned : fallback.slice();
  }

  function mergeConfig(raw) {
    var base = cloneDefaults();
    if (!raw || typeof raw !== 'object') return base;

    base.turnstileEnabled = raw.turnstileEnabled === true;
    base.turnstileSiteKey = typeof raw.turnstileSiteKey === 'string' && raw.turnstileSiteKey
      ? raw.turnstileSiteKey
      : null;
    if (!base.turnstileSiteKey) base.turnstileEnabled = false;

    var maxLen = Number(raw.maxMessageLength);
    if (Number.isFinite(maxLen) && maxLen >= 50 && maxLen <= 4000) base.maxMessageLength = Math.floor(maxLen);

    base.departments = normalizeDepartments(raw.departments, DEFAULT_CONFIG.departments);
    base.ownDepartments = normalizeDepartments(raw.ownDepartments, DEFAULT_CONFIG.ownDepartments);

    var strikeLimit = Number(raw.strikeLimit);
    if (Number.isFinite(strikeLimit) && strikeLimit >= 1 && strikeLimit <= 20) base.strikeLimit = Math.floor(strikeLimit);

    var muteMs = Number(raw.muteMs);
    if (Number.isFinite(muteMs) && muteMs >= 1000) base.muteMs = Math.floor(muteMs);

    var historyLimit = Number(raw.historyLimit);
    if (Number.isFinite(historyLimit) && historyLimit >= 5 && historyLimit <= 10) base.historyLimit = Math.floor(historyLimit);

    var reportTtlMs = Number(raw.reportTtlMs);
    if (Number.isFinite(reportTtlMs) && reportTtlMs >= 1000) base.reportTtlMs = Math.floor(reportTtlMs);

    // Keep the saved choices valid if the server offers a different list.
    if (!base.departments.some(function (d) { return d.value === state.preferDept; })) state.preferDept = base.departments[0].value;
    if (!base.ownDepartments.some(function (d) { return d.value === state.ownDept; })) state.ownDept = base.ownDepartments[0].value;

    return base;
  }

  function formatOnline(count, options) {
    var short = options && options.short;
    if (count === null || count === undefined) return 'Connecting…';
    var n = Math.max(0, Math.floor(Number(count) || 0));
    if (short) {
      return n === 1 ? '1 student online' : n + ' students online';
    }
    return n === 1 ? '1 student online now' : n + ' students online now';
  }

  function formatCountdown(ms) {
    var totalSeconds = Math.max(0, Math.ceil(ms / 1000));
    var hours = Math.floor(totalSeconds / 3600);
    var minutes = Math.floor((totalSeconds % 3600) / 60);
    var seconds = totalSeconds % 60;
    var mm = String(minutes).padStart(2, '0');
    var ss = String(seconds).padStart(2, '0');
    if (hours > 0) return hours + ':' + mm + ':' + ss;
    return mm + ':' + ss;
  }

  function formatTtl(ms) {
    var value = Number(ms);
    if (!Number.isFinite(value) || value <= 0) return 'a short time';
    if (value >= 3600000) {
      var hours = Math.round(value / 3600000);
      return hours + ' hour' + (hours === 1 ? '' : 's');
    }
    if (value >= 60000) {
      var minutes = Math.round(value / 60000);
      return minutes + ' minute' + (minutes === 1 ? '' : 's');
    }
    var seconds = Math.max(1, Math.round(value / 1000));
    return seconds + ' second' + (seconds === 1 ? '' : 's');
  }

  function formatTime(iso) {
    var date = new Date(iso);
    if (isNaN(date.getTime())) return '';
    try {
      return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    } catch (err) {
      return '';
    }
  }

  function focusQuietly(el) {
    if (!el || typeof el.focus !== 'function') return;
    if (!el.hasAttribute('tabindex') && /^H[1-6]$/.test(el.tagName)) el.setAttribute('tabindex', '-1');
    try {
      el.focus({ preventScroll: true });
    } catch (err) {
      try { el.focus(); } catch (err2) { /* ignore */ }
    }
  }

  // -------------------------------------------------------------------------
  // Toasts
  // -------------------------------------------------------------------------

  function toast(message, type, duration) {
    var region = $('toast-region');
    if (!region) return;
    var el = document.createElement('div');
    el.className = 'toast' + (type === 'error' ? ' toast--error' : type === 'success' ? ' toast--success' : '');
    el.textContent = String(message);
    region.append(el);

    while (region.children.length > 3) {
      region.firstElementChild.remove();
    }

    var remove = function () {
      el.classList.add('is-leaving');
      window.setTimeout(function () {
        if (el.parentNode) el.parentNode.removeChild(el);
      }, 230);
    };
    window.setTimeout(remove, duration || 3600);
  }

  // -------------------------------------------------------------------------
  // Screens
  // -------------------------------------------------------------------------

  function closeMenu() {
    var menu = $('chat-menu');
    var btn = $('chat-menu-btn');
    if (menu) menu.hidden = true;
    if (btn) btn.setAttribute('aria-expanded', 'false');
  }

  function focusForScreen(name) {
    var focus = function () {
      if (state.screen !== name) return;
      if (document.querySelector('dialog[open]')) return;

      if (name === 'chat') {
        if (prefersFinePointer() && state.composerEnabled) focusQuietly($('message-input'));
      } else if (name === 'gate') {
        focusQuietly($('gate-title'));
      } else if (name === 'searching') {
        var cancel = $('cancel-search');
        if (cancel && !cancel.disabled) focusQuietly(cancel);
        else focusQuietly($('searching-title'));
      } else if (name === 'muted') {
        var retry = $('muted-retry');
        if (retry && !retry.disabled) focusQuietly(retry);
        else focusQuietly($('muted-title'));
      } else if (name === 'reported') {
        focusQuietly($('reported-home'));
      }
    };

    if (typeof window.requestAnimationFrame === 'function') window.requestAnimationFrame(focus);
    else window.setTimeout(focus, 0);
  }

  function showScreen(name) {
    if (SCREENS.indexOf(name) === -1) return;
    state.screen = name;
    for (var i = 0; i < SCREENS.length; i += 1) {
      var screen = $('screen-' + SCREENS[i]);
      if (screen) screen.hidden = SCREENS[i] !== name;
    }
    if (name !== 'chat') closeMenu();
    try {
      window.scrollTo(0, 0);
    } catch (err) { /* ignore */ }
    focusForScreen(name);
  }

  // -------------------------------------------------------------------------
  // Config / department rendering
  // -------------------------------------------------------------------------

  function applyConfigToUi() {
    state.labels = new Map();
    state.config.departments.concat(state.config.ownDepartments).forEach(function (dept) {
      if (!state.labels.has(dept.value)) state.labels.set(dept.value, dept.label);
    });

    // Codepoint counting + truncation happens in JS (onInputChanged). The native
    // maxlength attribute counts UTF-16 units and would cut emoji messages short.
    var input = $('message-input');
    if (input) input.removeAttribute('maxlength');

    var historyLabel = $('report-history-label');
    if (historyLabel) historyLabel.textContent = String(state.config.historyLimit);
    var ttlLabel = $('report-ttl-label');
    if (ttlLabel) ttlLabel.textContent = formatTtl(state.config.reportTtlMs);

    var wrap = $('turnstile-wrap');
    if (wrap) wrap.hidden = !(state.config.turnstileEnabled && state.config.turnstileSiteKey);
  }

  function renderDepartmentOptions() {
    var grid = document.querySelector('.chip-grid');
    if (grid) {
      grid.replaceChildren();
      state.config.departments.forEach(function (dept) {
        var label = document.createElement('label');
        label.className = 'dept-chip';

        var radio = document.createElement('input');
        radio.type = 'radio';
        radio.name = 'preferDept';
        radio.value = dept.value;
        radio.checked = dept.value === state.preferDept;

        var span = document.createElement('span');
        span.textContent = dept.label;

        label.append(radio, span);
        grid.append(label);
      });
    }

    var select = $('own-dept');
    if (select) {
      select.replaceChildren();
      state.config.ownDepartments.forEach(function (dept) {
        var option = document.createElement('option');
        option.value = dept.value;
        option.textContent = dept.label;
        option.selected = dept.value === state.ownDept;
        select.append(option);
      });
      select.value = state.ownDept;
    }
  }

  function loadConfig() {
    var url = SERVER_URL + '/api/config';
    fetch(url, { headers: { Accept: 'application/json' }, cache: 'no-store' })
      .then(function (response) {
        if (!response.ok) throw new Error('HTTP ' + response.status);
        return response.json();
      })
      .then(function (data) {
        state.config = mergeConfig(data);
      })
      .catch(function () {
        // Keep safe defaults; the server is still authoritative for limits.
      })
      .then(function () {
        state.configLoaded = true;
        applyConfigToUi();
        renderDepartmentOptions();
        syncGateState();
        updateLandingState();
      });
  }

  // -------------------------------------------------------------------------
  // Landing / presence
  // -------------------------------------------------------------------------

  function renderOnline() {
    var landing = $('landing-online');
    if (landing) landing.textContent = formatOnline(state.onlineCount, { short: false });
    var searching = $('searching-online');
    if (searching) searching.textContent = formatOnline(state.onlineCount, { short: true });
    var chat = $('chat-online');
    if (chat) chat.textContent = formatOnline(state.onlineCount, { short: true });
  }

  function updateLandingState() {
    var start = $('start-btn');
    var note = $('connection-note');
    var ready = state.connected && state.configLoaded;
    if (start) start.disabled = !ready;
    if (note) {
      if (!state.connected && state.configLoaded) {
        note.hidden = false;
      } else {
        note.hidden = true;
      }
    }
  }

  // -------------------------------------------------------------------------
  // Turnstile (optional human check; disabled unless both server keys are set)
  // -------------------------------------------------------------------------

  function renderTurnstileWidget() {
    var ts = state.turnstile;
    if (!state.config.turnstileEnabled || !state.config.turnstileSiteKey) return;
    if (!window.turnstile || typeof window.turnstile.render !== 'function') return;
    if (ts.widgetId !== null) return;

    var container = $('turnstile-container');
    if (!container) return;

    try {
      ts.widgetId = window.turnstile.render(container, {
        sitekey: state.config.turnstileSiteKey,
        theme: 'dark',
        retry: 'auto',
        'refresh-expired': 'auto',
        callback: function (token) {
          ts.token = typeof token === 'string' ? token : null;
          if (state.screen === 'gate') showGateError('');
        },
        'expired-callback': function () {
          ts.token = null;
        },
        'timeout-callback': function () {
          ts.token = null;
        },
        'error-callback': function () {
          ts.token = null;
          if (state.screen === 'gate') {
            showGateError('The human check hit an error. Please retry it or reload the page.');
          }
        }
      });
    } catch (err) {
      ts.widgetId = null;
      if (state.screen === 'gate') showGateError('The human check could not start. Please reload the page.');
    }
  }

  function resetTurnstile() {
    var ts = state.turnstile;
    ts.token = null;
    if (window.turnstile && ts.widgetId !== null) {
      try {
        window.turnstile.reset(ts.widgetId);
      } catch (err) { /* widget may not be ready */ }
    }
  }

  function ensureTurnstile() {
    var wrap = $('turnstile-wrap');
    if (!state.config.turnstileEnabled || !state.config.turnstileSiteKey) {
      if (wrap) wrap.hidden = true;
      return;
    }
    if (wrap) wrap.hidden = false;

    var ts = state.turnstile;
    if (window.turnstile && typeof window.turnstile.render === 'function') {
      ts.scriptState = 'loaded';
      renderTurnstileWidget();
      return;
    }
    if (ts.scriptState === 'loading' || ts.scriptState === 'loaded') return;

    ts.scriptState = 'loading';
    var script = document.createElement('script');
    script.src = TURNSTILE_SCRIPT_URL;
    script.async = true;
    script.defer = true;
    script.setAttribute('data-turnstile', 'true');
    script.addEventListener('load', function () {
      ts.scriptState = 'loaded';
      if (state.config.turnstileEnabled && state.screen === 'gate') renderTurnstileWidget();
    });
    script.addEventListener('error', function () {
      ts.scriptState = 'error';
      if (state.screen === 'gate') {
        showGateError('The human check could not load. Check your connection or content blocker, then reload.');
      }
    });
    document.head.append(script);
  }

  // -------------------------------------------------------------------------
  // Rules gate
  // -------------------------------------------------------------------------

  function showGateError(message) {
    var el = $('gate-error');
    if (!el) return;
    if (message) {
      el.textContent = String(message);
      el.hidden = false;
    } else {
      el.textContent = '';
      el.hidden = true;
    }
  }

  function clearGateError() {
    showGateError('');
  }

  function syncGateState() {
    var start = $('gate-start');
    if (!start) return;
    var canStart = state.connected && state.agreed && !state.joining;
    start.disabled = !canStart;
    start.textContent = state.joining ? 'Please wait…' : 'Start chatting';
  }

  function readPreferDept() {
    var checked = document.querySelector('input[name="preferDept"]:checked');
    var value = checked ? checked.value : state.preferDept;
    if (!state.config.departments.some(function (d) { return d.value === value; })) {
      value = state.config.departments[0].value;
    }
    return value;
  }

  function enterGate() {
    clearGateError();
    showScreen('gate');
    syncGateState();
    if (state.config.turnstileEnabled) ensureTurnstile();
  }

  function finishJoining() {
    state.joining = false;
    if (state.joinTimer) {
      window.clearTimeout(state.joinTimer);
      state.joinTimer = null;
    }
    syncGateState();
  }

  function onGateSubmit(event) {
    event.preventDefault();
    if (state.joining) return;
    if (!state.connected) {
      showGateError('You are offline right now. Reconnecting…');
      return;
    }
    if (!state.agreed) {
      showGateError('Please confirm that you are 18 or older and agree to the rules, Terms and Privacy Policy.');
      return;
    }
    if (state.config.turnstileEnabled && !state.turnstile.token) {
      showGateError('Please complete the human check above before starting.');
      return;
    }

    clearGateError();

    var preferDept = readPreferDept();
    var ownSelect = $('own-dept');
    var ownDept = ownSelect ? ownSelect.value : 'none';
    if (!state.config.ownDepartments.some(function (d) { return d.value === ownDept; })) ownDept = 'none';

    state.preferDept = preferDept;
    state.ownDept = ownDept;
    state.joining = true;
    syncGateState();

    var payload = { preferDept: preferDept, ownDept: ownDept };
    if (state.config.turnstileEnabled) payload.turnstileToken = state.turnstile.token || '';

    state.socket.emit('queue:join', payload);

    if (state.joinTimer) window.clearTimeout(state.joinTimer);
    state.joinTimer = window.setTimeout(function () {
      if (!state.joining) return;
      finishJoining();
      if (state.screen === 'gate') showGateError('This is taking too long. Please try again.');
    }, JOIN_TIMEOUT_MS);
  }

  // -------------------------------------------------------------------------
  // Searching
  // -------------------------------------------------------------------------

  function renderSearchingDetail(payload) {
    var preferDept = payload && typeof payload.preferDept === 'string' ? payload.preferDept : state.preferDept;
    var ownDept = payload && typeof payload.ownDept === 'string' ? payload.ownDept : state.ownDept;
    var parts = ['Looking for: ' + deptLabel(preferDept)];
    if (ownDept && ownDept !== 'none') parts.push('You: ' + deptLabel(ownDept));
    var position = Number(payload && payload.position);
    if (Number.isFinite(position) && position > 1) parts.push('#' + Math.floor(position) + ' in line');
    var el = $('searching-detail');
    if (el) el.textContent = parts.join(' · ');
  }

  function resetCancelButton() {
    var cancel = $('cancel-search');
    if (!cancel) return;
    cancel.disabled = false;
    cancel.textContent = 'Cancel search';
  }

  function onWaiting(payload) {
    var data = payload && typeof payload === 'object' ? payload : {};
    finishJoining();
    state.leaving = false;
    resetNextConfirm();
    clearNextTimeout();

    if (state.inChat || state.screen === 'chat') {
      closeDialog($('report-dialog'));
      cleanupChatUi();
    }

    renderSearchingDetail(data);
    state.searchInfo = {
      preferDept: state.preferDept,
      ownDept: state.ownDept
    };

    var noticeEl = $('searching-notice');
    var notice = typeof data.notice === 'string' ? data.notice : '';
    if (!notice && data.reason === 'next') notice = 'You moved on. Looking for someone new…';
    if (noticeEl) {
      noticeEl.textContent = notice;
      noticeEl.hidden = !notice;
    }

    resetCancelButton();
    showScreen('searching');
    renderOnline();
  }

  function onQueueLeft() {
    if (state.cancelTimer) {
      window.clearTimeout(state.cancelTimer);
      state.cancelTimer = null;
    }
    resetCancelButton();
    finishJoining();
    showScreen('landing');
    updateLandingState();
    toast('Search cancelled. No chat was started.', 'info', 3000);
  }

  function onCancelSearch() {
    if (state.screen !== 'searching') return;
    var cancel = $('cancel-search');
    if (!state.connected || !state.socket) {
      resetCancelButton();
      showScreen('landing');
      updateLandingState();
      toast('You are offline. Search stopped.', 'error', 3200);
      return;
    }
    if (cancel) {
      cancel.disabled = true;
      cancel.textContent = 'Cancelling…';
    }
    state.socket.emit('queue:leave');
    if (state.cancelTimer) window.clearTimeout(state.cancelTimer);
    state.cancelTimer = window.setTimeout(function () {
      state.cancelTimer = null;
      if (state.screen === 'searching') resetCancelButton();
    }, CANCEL_TIMEOUT_MS);
  }

  // -------------------------------------------------------------------------
  // Chat rendering (textContent + DOM creation only, never HTML strings)
  // -------------------------------------------------------------------------

  function scrollChatToBottom() {
    var scroller = $('chat-scroll');
    if (!scroller) return;
    scroller.scrollTop = scroller.scrollHeight;
  }

  function appendMessage(from, text, at) {
    var messages = $('messages');
    if (!messages) return;

    var mine = from === 'you';
    var row = document.createElement('div');
    row.className = 'message-row ' + (mine ? 'message-row--you' : 'message-row--stranger');

    var bubble = document.createElement('div');
    bubble.className = 'bubble ' + (mine ? 'bubble--you' : 'bubble--stranger');

    var body = document.createElement('p');
    body.className = 'bubble-text';
    body.textContent = text;

    var time = document.createElement('span');
    time.className = 'bubble-time';
    time.textContent = formatTime(at);

    bubble.append(body);
    if (time.textContent) {
      bubble.append(time);
    }
    row.append(bubble);
    messages.append(row);

    while (messages.children.length > MAX_RENDERED_MESSAGES) {
      messages.firstElementChild.remove();
    }

    scrollChatToBottom();
  }

  function updateCharCount() {
    var input = $('message-input');
    var wrap = $('input-wrap');
    var counter = $('char-count');
    if (!input || !wrap || !counter) return;

    var length = Array.from(input.value).length;
    var max = state.config.maxMessageLength;
    counter.textContent = length > 0 ? length + '/' + max : '';
    wrap.classList.toggle('has-count', length > 0);
    wrap.classList.toggle('is-near', length >= Math.floor(max * 0.9));
  }

  function resizeTextarea() {
    var input = $('message-input');
    if (!input) return;
    try {
      input.style.height = 'auto';
      var next = Math.min(Math.max(input.scrollHeight, 44), 124);
      input.style.height = next + 'px';
    } catch (err) { /* ignore */ }
  }

  function updateSendButton() {
    var send = $('send-btn');
    var input = $('message-input');
    if (!send || !input) return;
    var canSend = Boolean(
      state.inChat &&
      state.composerEnabled &&
      !state.leaving &&
      !state.sendInFlight &&
      state.connected &&
      state.socket &&
      input.value.trim().length > 0
    );
    send.disabled = !canSend;
  }

  function setComposerEnabled(enabled) {
    state.composerEnabled = Boolean(enabled);
    var input = $('message-input');
    var wrap = $('input-wrap');
    var next = $('next-btn');
    if (input) {
      input.disabled = !state.composerEnabled;
      input.placeholder = state.composerEnabled ? 'Type a message' : 'Waiting for a stranger…';
    }
    if (wrap) wrap.classList.toggle('is-disabled', !state.composerEnabled);
    if (next) next.disabled = !state.composerEnabled || state.leaving;
    updateSendButton();
  }

  function clearInput() {
    var input = $('message-input');
    if (!input) return;
    input.value = '';
    state.pendingSend = null;
    updateCharCount();
    resizeTextarea();
    updateSendButton();
  }

  function resetWarning() {
    if (state.warningTimer) {
      window.clearTimeout(state.warningTimer);
      state.warningTimer = null;
    }
    var banner = $('warning-banner');
    if (banner) banner.hidden = true;
    var title = $('warning-title');
    var text = $('warning-text');
    if (title) title.textContent = 'Message not sent';
    if (text) text.textContent = '';
  }

  function showWarning(title, text) {
    var banner = $('warning-banner');
    if (!banner) return;
    var titleEl = $('warning-title');
    var textEl = $('warning-text');
    if (titleEl) titleEl.textContent = title || 'Message not sent';
    if (textEl) textEl.textContent = text || '';
    banner.hidden = false;

    if (state.warningTimer) window.clearTimeout(state.warningTimer);
    state.warningTimer = window.setTimeout(function () {
      state.warningTimer = null;
      var current = $('warning-banner');
      if (current) current.hidden = true;
    }, WARNING_AUTO_HIDE_MS);
  }

  function resetNextConfirm() {
    state.nextConfirming = false;
    if (state.nextConfirmTimer) {
      window.clearTimeout(state.nextConfirmTimer);
      state.nextConfirmTimer = null;
    }
    var next = $('next-btn');
    if (next) {
      next.classList.remove('is-confirming');
      next.textContent = 'Next';
      next.setAttribute('aria-label', 'Skip to the next stranger');
    }
  }

  function clearNextTimeout() {
    if (state.nextTimeout) {
      window.clearTimeout(state.nextTimeout);
      state.nextTimeout = null;
    }
  }

  function cleanupChatUi() {
    state.inChat = false;
    state.leaving = false;
    state.reportSending = false;
    state.pendingSend = null;
    state.sendInFlight = false;
    resetNextConfirm();
    clearNextTimeout();
    resetWarning();
    resetReportButton();
    closeMenu();

    var messages = $('messages');
    if (messages) messages.replaceChildren();
    var intro = $('chat-intro');
    if (intro) intro.textContent = 'You are now chatting with a stranger. Say hi!';
    var deptWrap = $('chat-dept-wrap');
    var deptEl = $('chat-dept');
    if (deptEl) deptEl.textContent = '';
    if (deptWrap) deptWrap.hidden = true;
    state.partnerDept = null;

    var input = $('message-input');
    if (input) {
      input.value = '';
      input.disabled = true;
      input.placeholder = 'Waiting for a stranger…';
    }
    var wrap = $('input-wrap');
    if (wrap) {
      wrap.classList.add('is-disabled');
      wrap.classList.remove('has-count', 'is-near');
    }
    var counter = $('char-count');
    if (counter) counter.textContent = '';
    state.composerEnabled = false;
    updateSendButton();
    resizeTextarea();
  }

  function onMatchFound(payload) {
    var data = payload && typeof payload === 'object' ? payload : {};
    finishJoining();
    clearNextTimeout();
    resetNextConfirm();
    state.leaving = false;
    resetReportButton();

    var partner = data.partner && typeof data.partner === 'object' ? data.partner : {};
    var partnerDept = typeof partner.department === 'string' && partner.department ? partner.department : null;

    state.inChat = true;
    state.partnerDept = partnerDept;
    state.pendingSend = null;
    state.sendInFlight = false;

    var messages = $('messages');
    if (messages) messages.replaceChildren();
    clearInput();
    resetWarning();
    closeMenu();

    var intro = $('chat-intro');
    if (intro) intro.textContent = 'You are now chatting with a stranger. Say hi!';

    var deptWrap = $('chat-dept-wrap');
    var deptEl = $('chat-dept');
    if (partnerDept) {
      if (deptEl) deptEl.textContent = deptLabel(partnerDept);
      if (deptWrap) deptWrap.hidden = false;
    } else {
      if (deptEl) deptEl.textContent = '';
      if (deptWrap) deptWrap.hidden = true;
    }

    setComposerEnabled(true);
    showScreen('chat');
    renderOnline();
    scrollChatToBottom();
  }

  function onChatMessage(payload) {
    if (!payload || typeof payload !== 'object') return;
    if (!state.inChat || state.screen !== 'chat') return;
    if (payload.from !== 'you' && payload.from !== 'stranger') return;
    if (typeof payload.text !== 'string') return;

    appendMessage(payload.from, payload.text, payload.at);

    if (payload.from === 'you') {
      var input = $('message-input');
      var pending = state.pendingSend;
      state.sendInFlight = false;
      state.pendingSend = null;

      // Clear the composer only if it still holds the message that was just
      // delivered. If the user already started typing something else, keep it.
      if (input && pending !== null && input.value.trim() === pending) {
        input.value = '';
        updateCharCount();
        resizeTextarea();
      }
      resetWarning();
      updateSendButton();
    }
  }

  function onChatBlocked(payload) {
    var data = payload && typeof payload === 'object' ? payload : {};
    state.sendInFlight = false;
    state.pendingSend = null;

    if (data.muted === true) {
      showWarning('Message not sent', safeString(data.message, 'That message broke the rules.'));
      return;
    }

    var strikes = Math.max(0, Math.floor(Number(data.strikes) || 0));
    var limit = Math.max(1, Math.floor(Number(data.strikeLimit) || state.config.strikeLimit));
    var warning = safeString(data.message, 'That message broke the rules.');
    var extra = '';
    var remaining = Number(data.remaining);
    if (Number.isFinite(remaining) && remaining > 0) {
      extra = ' ' + (remaining === 1 ? '1 more strike' : remaining + ' more strikes') + ' and you’ll be temporarily muted.';
    }
    showWarning('Message not sent · Strike ' + strikes + ' of ' + limit, warning + extra);
    updateSendButton();
  }

  function submitMessage() {
    if (!state.inChat || !state.composerEnabled || state.sendInFlight || state.leaving) return;
    if (!state.socket || !state.connected) {
      showWarning('Not connected', 'You are offline. Reconnecting…');
      return;
    }

    var input = $('message-input');
    if (!input) return;
    var raw = input.value;
    var trimmed = raw.trim();
    if (!trimmed) return;

    if (Array.from(trimmed).length > state.config.maxMessageLength) {
      showWarning(
        'Message not sent',
        'That message is too long. Please keep it to ' + state.config.maxMessageLength + ' characters or fewer.'
      );
      return;
    }

    state.pendingSend = trimmed;
    state.sendInFlight = true;
    updateSendButton();
    state.socket.emit('chat:message', { text: raw });
  }

  function onInputKeydown(event) {
    if (event.key !== 'Enter') return;
    if (event.shiftKey) return;
    if (event.isComposing || event.keyCode === 229 || state.isComposing) return;
    event.preventDefault();
    submitMessage();
  }

  function onInputChanged() {
    var input = $('message-input');
    if (!input) return;

    if (!state.isComposing) {
      var max = state.config.maxMessageLength;
      var chars = Array.from(input.value);
      if (chars.length > max) {
        var truncated = chars.slice(0, max).join('');
        var caret = input.selectionStart;
        input.value = truncated;
        try {
          var pos = Math.min(typeof caret === 'number' ? caret : truncated.length, truncated.length);
          input.setSelectionRange(pos, pos);
        } catch (err) { /* ignore */ }
      }
    }

    updateCharCount();
    resizeTextarea();
    updateSendButton();
  }

  // -------------------------------------------------------------------------
  // Next / Leave
  // -------------------------------------------------------------------------

  function onNextClick() {
    if (!state.inChat || state.leaving) return;
    if (!state.socket || !state.connected) {
      toast('You are offline. Reconnecting…', 'error', 3000);
      return;
    }

    var btn = $('next-btn');

    if (state.nextConfirming) {
      // Second tap within the confirmation window: actually skip.
      resetNextConfirm();
      state.leaving = true;
      state.sendInFlight = false;
      state.pendingSend = null;
      setComposerEnabled(false);
      if (btn) btn.disabled = true;
      state.socket.emit('chat:next');

      clearNextTimeout();
      state.nextTimeout = window.setTimeout(function () {
        state.nextTimeout = null;
        if (state.screen === 'chat' && state.inChat && state.leaving) {
          state.leaving = false;
          setComposerEnabled(true);
          toast('Could not skip right now. Please try again.', 'error', 3200);
        }
      }, NEXT_TIMEOUT_MS);
      return;
    }

    state.nextConfirming = true;
    if (btn) {
      btn.classList.add('is-confirming');
      btn.textContent = 'Sure?';
      btn.setAttribute('aria-label', 'Tap again to confirm skipping to the next stranger');
    }
    if (state.nextConfirmTimer) window.clearTimeout(state.nextConfirmTimer);
    state.nextConfirmTimer = window.setTimeout(function () {
      state.nextConfirmTimer = null;
      if (state.screen === 'chat' && state.nextConfirming) resetNextConfirm();
    }, NEXT_CONFIRM_MS);
  }

  function onMenuLeave() {
    closeMenu();
    if (!state.inChat || state.leaving) return;
    if (!state.socket || !state.connected) {
      toast('You are offline. Reconnecting…', 'error', 3000);
      return;
    }
    state.leaving = true;
    state.sendInFlight = false;
    state.pendingSend = null;
    resetNextConfirm();
    setComposerEnabled(false);
    var next = $('next-btn');
    if (next) next.disabled = true;
    state.socket.emit('chat:leave');
  }

  function onChatClosed(payload) {
    state.leaving = false;
    finishJoining();
    cleanupChatUi();
    showScreen('landing');
    updateLandingState();
    toast('You left the chat. It was deleted. Zero history.', 'info', 3800);
  }

  // -------------------------------------------------------------------------
  // Report
  // -------------------------------------------------------------------------

  function resetReportButton() {
    state.reportSending = false;
    var btn = $('confirm-report');
    if (btn) {
      btn.disabled = false;
      btn.textContent = 'Report & leave chat';
    }
  }

  function onConfirmReport() {
    if (state.reportSending) return;
    if (!state.inChat || !state.socket || !state.connected) {
      closeDialog($('report-dialog'));
      toast('You are no longer in that chat.', 'error', 3200);
      return;
    }
    state.reportSending = true;
    var btn = $('confirm-report');
    if (btn) {
      btn.disabled = true;
      btn.textContent = 'Sending…';
    }
    state.socket.emit('chat:report');
  }

  function onChatReported(payload) {
    var data = payload && typeof payload === 'object' ? payload : {};
    resetReportButton();
    closeDialog($('report-dialog'));
    cleanupChatUi();
    state.leaving = false;

    var messageEl = $('reported-message');
    if (messageEl) {
      messageEl.textContent = safeString(
        data.message,
        "Report received. Thanks for helping keep USTC Strangers safe. You've left the chat."
      );
    }

    showScreen('reported');
    renderOnline();
  }

  // -------------------------------------------------------------------------
  // Mute countdown
  // -------------------------------------------------------------------------

  function stopMuteTimer() {
    if (state.mute.timer) {
      window.clearInterval(state.mute.timer);
      state.mute.timer = null;
    }
  }

  function updateMuteCountdown() {
    var timerEl = $('muted-timer');
    var retry = $('muted-retry');
    var caption = document.querySelector('.cooldown-caption');
    var remaining = state.mute.endsAt - Date.now();

    if (remaining > 0) {
      if (timerEl) timerEl.textContent = formatCountdown(remaining);
      if (retry) {
        retry.disabled = true;
        retry.textContent = 'Please wait…';
      }
      if (caption) caption.textContent = 'until you can chat again';
      return;
    }

    stopMuteTimer();
    if (timerEl) timerEl.textContent = '00:00';
    if (caption) caption.textContent = 'You can chat again now.';
    if (retry) {
      retry.disabled = false;
      retry.textContent = 'I’m ready to chat';
      if (state.screen === 'muted') focusQuietly(retry);
    }
  }

  function startMute(retryAfterMs, message) {
    stopMuteTimer();
    var wait = Math.max(0, Number(retryAfterMs) || 0);
    state.mute.endsAt = Date.now() + wait;

    var messageEl = $('muted-message');
    if (messageEl) {
      messageEl.textContent = safeString(message, 'You’ve been muted for a short break after repeated rule breaks.');
    }
    var timerEl = $('muted-timer');
    if (timerEl) timerEl.textContent = formatCountdown(wait);
    var caption = document.querySelector('.cooldown-caption');
    if (caption) caption.textContent = 'until you can chat again';
    var retry = $('muted-retry');
    if (retry) {
      retry.disabled = true;
      retry.textContent = 'Please wait…';
    }

    updateMuteCountdown();
    if (state.mute.endsAt > Date.now()) {
      state.mute.timer = window.setInterval(updateMuteCountdown, 250);
    }
  }

  function onMuted(payload) {
    var data = payload && typeof payload === 'object' ? payload : {};
    finishJoining();
    state.leaving = false;
    state.sendInFlight = false;
    state.pendingSend = null;
    resetNextConfirm();
    clearNextTimeout();
    closeMenu();
    if (state.inChat || state.screen === 'chat') cleanupChatUi();

    var retryAfterMs = Number(data.retryAfterMs);
    if (!Number.isFinite(retryAfterMs) || retryAfterMs < 0) {
      var until = Number(data.mutedUntil);
      retryAfterMs = Number.isFinite(until) ? Math.max(0, until - Date.now()) : state.config.muteMs;
    }

    startMute(retryAfterMs, data.message);
    showScreen('muted');
  }

  function onMutedRetry() {
    var retry = $('muted-retry');
    if (retry && retry.disabled) return;
    stopMuteTimer();
    state.strikes = 0;
    resetWarning();
    enterGate();
  }

  // -------------------------------------------------------------------------
  // Dialogs
  // -------------------------------------------------------------------------

  function openDialog(id) {
    var dialog = $(id);
    if (!dialog || typeof dialog.showModal !== 'function') return;
    if (dialog.open) return;
    closeMenu();
    try {
      dialog.showModal();
    } catch (err) { /* ignore */ }
  }

  function closeDialog(dialog) {
    if (dialog && dialog.open && typeof dialog.close === 'function') {
      try {
        dialog.close();
      } catch (err) { /* ignore */ }
    }
  }

  function bindDialogs() {
    var openers = document.querySelectorAll('[data-dialog]');
    for (var i = 0; i < openers.length; i += 1) {
      openers[i].addEventListener('click', function (event) {
        var id = event.currentTarget.getAttribute('data-dialog');
        if (id) openDialog(id);
      });
    }

    var closers = document.querySelectorAll('[data-close-dialog]');
    for (var j = 0; j < closers.length; j += 1) {
      closers[j].addEventListener('click', function (event) {
        var dialog = event.currentTarget.closest('dialog');
        closeDialog(dialog);
      });
    }

    var dialogs = document.querySelectorAll('dialog.modal');
    for (var k = 0; k < dialogs.length; k += 1) {
      dialogs[k].addEventListener('click', function (event) {
        if (event.target === event.currentTarget) closeDialog(event.currentTarget);
      });
      dialogs[k].addEventListener('close', function (event) {
        if (event.currentTarget.id === 'report-dialog') resetReportButton();
        // If the turnstile failed while the dialog was open, surface the message.
        if (event.currentTarget.id === 'terms-dialog' || event.currentTarget.id === 'privacy-dialog') {
          if (state.screen === 'gate') syncGateState();
        }
      });
    }
  }

  // -------------------------------------------------------------------------
  // Chat menu
  // -------------------------------------------------------------------------

  function menuItems() {
    return [$('menu-report'), $('menu-leave')];
  }

  function openMenu() {
    var menu = $('chat-menu');
    var btn = $('chat-menu-btn');
    if (!menu || !btn || menu.hidden === false) return;
    menu.hidden = false;
    btn.setAttribute('aria-expanded', 'true');
  }

  function toggleMenu() {
    var menu = $('chat-menu');
    if (!menu) return;
    if (menu.hidden) openMenu();
    else {
      closeMenu();
      focusQuietly($('chat-menu-btn'));
    }
  }

  function onMenuKeydown(event) {
    var menu = $('chat-menu');
    if (!menu || menu.hidden) return;
    var items = menuItems().filter(Boolean);
    if (items.length === 0) return;
    var index = items.indexOf(document.activeElement);

    if (event.key === 'ArrowDown') {
      event.preventDefault();
      focusQuietly(items[(index + 1) % items.length]);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      focusQuietly(items[(index - 1 + items.length) % items.length]);
    } else if (event.key === 'Home') {
      event.preventDefault();
      focusQuietly(items[0]);
    } else if (event.key === 'End') {
      event.preventDefault();
      focusQuietly(items[items.length - 1]);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      closeMenu();
      focusQuietly($('chat-menu-btn'));
    } else if (event.key === 'Tab') {
      closeMenu();
    }
  }

  // -------------------------------------------------------------------------
  // Socket wiring
  // -------------------------------------------------------------------------

  function onSocketConnect() {
    state.connected = true;
    state.strikes = 0;
    updateLandingState();
    syncGateState();

    // The server's Turnstile verification is per socket; a reconnect needs a
    // fresh challenge token.
    resetTurnstile();
    renderOnline();

    if (state.screen === 'gate') {
      clearGateError();
      if (state.config.turnstileEnabled) ensureTurnstile();
    }
  }

  function onSocketDisconnect() {
    state.connected = false;
    state.onlineCount = null;
    state.sendInFlight = false;
    state.pendingSend = null;
    state.leaving = false;
    finishJoining();
    resetTurnstile();
    renderOnline();
    updateLandingState();
    syncGateState();

    if (state.screen === 'searching' || state.screen === 'chat') {
      cleanupChatUi();
      resetCancelButton();
      closeDialog($('report-dialog'));
      showScreen('landing');
      updateLandingState();
      toast('Connection lost. The chat was ended and deleted.', 'error', 4500);
    } else if (state.screen === 'gate') {
      showGateError('Connection lost. Reconnecting…');
    }
  }

  function onSocketConnectError() {
    state.connected = false;
    state.onlineCount = null;
    renderOnline();
    updateLandingState();
    syncGateState();
    if (state.screen === 'gate') showGateError('Can’t reach the server. Retrying…');
  }

  function onPresence(payload) {
    if (!payload || typeof payload !== 'object') return;
    var count = Number(payload.count);
    if (!Number.isFinite(count)) return;
    state.onlineCount = Math.max(0, Math.floor(count));
    renderOnline();
  }

  function onAppError(payload) {
    var data = payload && typeof payload === 'object' ? payload : {};
    var code = typeof data.code === 'string' ? data.code : 'ERROR';
    var message = safeString(data.message, 'Something went wrong. Please try again.');

    state.sendInFlight = false;
    state.pendingSend = null;

    if (state.reportSending) {
      resetReportButton();
      closeDialog($('report-dialog'));
    }

    if (code === 'MUTED') {
      onMuted({
        retryAfterMs: data.retryAfterMs,
        mutedUntil: data.mutedUntil,
        message: message
      });
      return;
    }

    if (code === 'TURNSTILE_FAILED') {
      finishJoining();
      resetTurnstile();
      if (state.screen !== 'gate') {
        showScreen('gate');
        syncGateState();
      }
      showGateError(message);
      if (state.config.turnstileEnabled) ensureTurnstile();
      return;
    }

    if (code === 'NOT_IN_CHAT') {
      state.leaving = false;
      if (state.screen === 'chat' || state.inChat) {
        cleanupChatUi();
        showScreen('landing');
        updateLandingState();
        toast(message, 'error', 3600);
        return;
      }
    }

    if (code === 'NOT_WAITING' && state.screen === 'searching') {
      if (state.cancelTimer) {
        window.clearTimeout(state.cancelTimer);
        state.cancelTimer = null;
      }
      resetCancelButton();
      showScreen('landing');
      updateLandingState();
      return;
    }

    if (state.screen === 'gate' && state.joining) {
      finishJoining();
      showGateError(message);
      return;
    }

    if (state.screen === 'chat') updateSendButton();
    toast(message, 'error', 3600);
  }

  function connectSocket() {
    if (typeof window.io !== 'function') {
      var note = $('connection-note');
      if (note) {
        note.textContent = 'The chat library failed to load. Please reload the page.';
        note.hidden = false;
      }
      return;
    }

    var options = { withCredentials: false };
    var socket = SERVER_URL ? window.io(SERVER_URL, options) : window.io(options);
    state.socket = socket;

    socket.on('connect', onSocketConnect);
    socket.on('disconnect', onSocketDisconnect);
    socket.on('connect_error', onSocketConnectError);

    socket.on('presence:update', onPresence);
    socket.on('queue:waiting', onWaiting);
    socket.on('queue:left', onQueueLeft);
    socket.on('match:found', onMatchFound);
    socket.on('chat:message', onChatMessage);
    socket.on('chat:blocked', onChatBlocked);
    socket.on('chat:closed', onChatClosed);
    socket.on('chat:reported', onChatReported);
    socket.on('moderation:muted', onMuted);
    socket.on('app:error', onAppError);
  }

  // -------------------------------------------------------------------------
  // Event binding
  // -------------------------------------------------------------------------

  function bindEvents() {
    // Landing
    $('start-btn').addEventListener('click', enterGate);

    // Gate
    $('gate-back').addEventListener('click', function () {
      if (state.joining) return;
      clearGateError();
      showScreen('landing');
      updateLandingState();
    });

    var gateForm = $('gate-form');
    gateForm.addEventListener('submit', onGateSubmit);
    gateForm.addEventListener('change', function (event) {
      var target = event.target;
      if (!target) return;

      if (target.name === 'preferDept' && target.checked) {
        state.preferDept = target.value;
      } else if (target.id === 'agree-check') {
        state.agreed = Boolean(target.checked);
        if (state.agreed) clearGateError();
      } else if (target.id === 'own-dept') {
        state.ownDept = target.value;
      }
      syncGateState();
    });

    // Searching
    $('cancel-search').addEventListener('click', onCancelSearch);

    // Chat
    $('next-btn').addEventListener('click', onNextClick);
    $('chat-menu-btn').addEventListener('click', function (event) {
      event.stopPropagation();
      toggleMenu();
    });
    $('chat-menu-btn').addEventListener('keydown', function (event) {
      if (event.key === 'ArrowDown') {
        event.preventDefault();
        openMenu();
        var items = menuItems().filter(Boolean);
        if (items.length > 0) focusQuietly(items[0]);
      }
    });
    $('chat-menu').addEventListener('keydown', onMenuKeydown);
    $('menu-report').addEventListener('click', function () {
      closeMenu();
      if (!state.inChat) return;
      openDialog('report-dialog');
    });
    $('menu-leave').addEventListener('click', onMenuLeave);
    $('confirm-report').addEventListener('click', onConfirmReport);

    document.addEventListener('click', function (event) {
      var menu = $('chat-menu');
      if (!menu || menu.hidden) return;
      var wrap = event.target && event.target.closest ? event.target.closest('.menu-wrap') : null;
      if (!wrap) closeMenu();
    });

    // Composer
    var composer = $('composer');
    composer.addEventListener('submit', function (event) {
      event.preventDefault();
      submitMessage();
    });

    var input = $('message-input');
    input.addEventListener('input', onInputChanged);
    input.addEventListener('keydown', onInputKeydown);
    input.addEventListener('compositionstart', function () {
      state.isComposing = true;
    });
    input.addEventListener('compositionend', function () {
      state.isComposing = false;
      onInputChanged();
    });

    // Muted / reported
    $('muted-retry').addEventListener('click', onMutedRetry);
    $('muted-home').addEventListener('click', function () {
      stopMuteTimer();
      state.mute.endsAt = 0;
      var retry = $('muted-retry');
      if (retry) {
        retry.disabled = true;
        retry.textContent = 'Please wait…';
      }
      showScreen('landing');
      updateLandingState();
    });
    $('reported-home').addEventListener('click', function () {
      showScreen('landing');
      updateLandingState();
    });

    // Global Escape closes the chat menu if open (dialogs handle their own).
    document.addEventListener('keydown', function (event) {
      if (event.key !== 'Escape') return;
      var menu = $('chat-menu');
      if (menu && !menu.hidden) {
        closeMenu();
        focusQuietly($('chat-menu-btn'));
      }
    });

    // Coming back online with a dropped socket: Socket.IO reconnects on its own.
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'visible' && state.socket && !state.socket.connected) {
        try { state.socket.connect(); } catch (err) { /* ignore */ }
      }
    });

    bindDialogs();
  }

  // -------------------------------------------------------------------------
  // Init
  // -------------------------------------------------------------------------

  function init() {
    // Start from a clean slate in case the browser restored form values.
    var agree = $('agree-check');
    if (agree) agree.checked = false;
    state.agreed = false;

    applyConfigToUi();
    renderDepartmentOptions();
    bindEvents();
    cleanupChatUi();
    resetCancelButton();
    renderOnline();
    updateLandingState();
    syncGateState();

    loadConfig();
    connectSocket();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
