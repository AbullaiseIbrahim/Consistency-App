// Consistency — habit tracking + journaling, fully client-side.
// No backend: everything lives in this browser's localStorage.
'use strict';

(function () {
  var KEY = 'consistency.app.v1';
  var GRID_DAYS = 70;      // habit tab: ~10 weeks, 14 cols x 5 rows
  var OVERVIEW_DAYS = 30;  // overview heatmap
  var TAGS = ['work', 'sleep', 'family', 'training', 'money', 'social'];
  var MOODS = ['Low', 'Meh', 'Okay', 'Good', 'Great'];
  var PROMPTS = [
    'One sentence: what did today actually feel like?',
    'What went better than you expected?',
    'What is the smallest thing you would change about today?',
    'Name one thing you are grateful for right now.',
    'What are you carrying into tomorrow?'
  ];
  var POS = ['good', 'calm', 'clear', 'proud', 'easy', 'strong', 'grateful', 'steady', 'rested', 'focused', 'fun', 'light', 'progress', 'warm', 'better', 'happy', 'glad'];
  var NEG = ['tired', 'anxious', 'behind', 'stressed', 'flat', 'rough', 'scattered', 'late', 'heavy', 'frustrated', 'hard', 'worse', 'drained', 'tense', 'angry', 'sad'];

  var DEFAULT_HABITS = [
    { id: 'h1', name: 'Move 30 min' },
    { id: 'h2', name: 'Read 10 pages' },
    { id: 'h3', name: 'Meditate' }
  ];

  var THEME_KEY = 'consistency.theme.v1';
  // Swatch hexes here must match the --color-accent value set for the
  // matching [data-accent="x"] block in styles.css — these are only used
  // to preview the options themselves, not the live app color.
  var ACCENTS = [
    { id: 'red', label: 'Red', swatch: '#ec3013' },
    { id: 'blue', label: 'Blue', swatch: '#2f6fed' },
    { id: 'green', label: 'Green', swatch: '#16a34a' },
    { id: 'purple', label: 'Purple', swatch: '#7c3aed' },
    { id: 'pink', label: 'Pink', swatch: '#e11d74' },
    { id: 'teal', label: 'Teal', swatch: '#0d9488' }
  ];
  var MODES = [
    { id: 'light', label: 'Light' },
    { id: 'dark', label: 'Dark' },
    { id: 'system', label: 'System' }
  ];
  var MISS_SEEN_KEY = 'consistency.missSeen.v1';

  // ---------- date helpers ----------
  function dayDate(d) {
    var dt = new Date();
    dt.setHours(12, 0, 0, 0);
    dt.setDate(dt.getDate() - d);
    return dt;
  }
  function isoOf(d) {
    var dt = dayDate(d);
    return dt.getFullYear() + '-' + String(dt.getMonth() + 1).padStart(2, '0') + '-' + String(dt.getDate()).padStart(2, '0');
  }
  function offsetOf(isoStr) {
    return Math.round((dayDate(0) - new Date(isoStr + 'T12:00:00')) / 86400000);
  }
  function fmtIso(isoStr, opts) {
    return new Date(isoStr + 'T12:00:00').toLocaleDateString('en-US', opts);
  }
  function today() { return isoOf(0); }

  // ---------- persistence ----------
  function load() {
    try {
      var raw = localStorage.getItem(KEY);
      if (!raw) return null;
      var d = JSON.parse(raw);
      if (!d || !Array.isArray(d.habits)) return null;
      return { habits: d.habits, logs: d.logs || {}, entries: d.entries || {} };
    } catch (e) { return null; }
  }
  function persist() {
    try {
      localStorage.setItem(KEY, JSON.stringify({ habits: state.habits, logs: state.logs, entries: state.entries }));
    } catch (e) {}
    syncUp();
  }

  // ---------- optional cloud sync (see firebase-sync.js) ----------
  var syncTimer = null;
  function syncUp() {
    if (!state.user || !window.ConsistencySync || !window.ConsistencySync.enabled) return;
    clearTimeout(syncTimer);
    syncTimer = setTimeout(function () {
      // state.user is checked again here, not just before scheduling —
      // signing out during this 800ms debounce window would otherwise
      // throw on state.user.uid once this callback finally runs.
      if (!state.user) return;
      window.ConsistencySync.pushRemote(state.user.uid, {
        habits: state.habits, logs: state.logs, entries: state.entries
      }).catch(function (e) { console.warn('[Consistency] sync push failed', e); });
    }, 800);
  }

  function draftFrom(entry) {
    return {
      mood: entry ? entry.mood : null,
      tags: entry ? entry.tags.slice() : [],
      fields: entry ? { open: entry.text } : {}
    };
  }

  // ---------- theme (see the Settings tab) ----------
  function loadTheme() {
    try {
      var raw = localStorage.getItem(THEME_KEY);
      var d = raw ? JSON.parse(raw) : null;
      return { mode: (d && d.mode) || 'system', accent: (d && d.accent) || 'red' };
    } catch (e) { return { mode: 'system', accent: 'red' }; }
  }
  function persistTheme() {
    try { localStorage.setItem(THEME_KEY, JSON.stringify({ mode: state.themeMode, accent: state.accent })); } catch (e) {}
  }
  function resolvedMode() {
    if (state.themeMode === 'light' || state.themeMode === 'dark') return state.themeMode;
    return (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches) ? 'dark' : 'light';
  }
  function applyTheme() {
    var mode = resolvedMode();
    document.documentElement.setAttribute('data-mode', mode);
    if (state.accent && state.accent !== 'red') {
      document.documentElement.setAttribute('data-accent', state.accent);
    } else {
      document.documentElement.removeAttribute('data-accent');
    }
    var tc = document.getElementById('themeColorMeta');
    if (tc) tc.setAttribute('content', mode === 'dark' ? '#171615' : '#f3f2f2');
  }

  var savedTheme = loadTheme();
  var saved = load();
  var state = {
    tab: 'overview',
    habits: saved ? saved.habits : DEFAULT_HABITS.slice(),
    logs: saved ? saved.logs : {},
    entries: saved ? saved.entries : {},
    editing: today(),
    draft: draftFrom((saved ? saved.entries : {})[today()]),
    promptIndex: Math.floor(Math.random() * PROMPTS.length),
    view: 'list',
    adding: false,
    newName: '',
    editingHabitId: null,
    editName: '',
    themeMode: savedTheme.mode,
    accent: savedTheme.accent,
    missBanner: null,
    savedNote: '',
    user: null,
    syncNotice: '',
    // Starts true so the very first paint is the boot loading screen
    // instead of a flash of "Sign in with Google" before we actually know
    // the sign-in state. Cleared as soon as the first
    // consistency-auth-changed event arrives (see bottom of file).
    loading: true,
    loadingLabel: 'Loading'
  };

  applyTheme(); // before first render, so there's no flash of the wrong theme

  state.missBanner = computeMissBanner();
  if (state.missBanner) {
    // Mark it seen right away, not on dismiss — so it shows exactly once,
    // this open, and is gone the next time the app is opened.
    try { localStorage.setItem(MISS_SEEN_KEY, state.missBanner.date); } catch (e) {}
  }

  // ---------- logic ----------
  function tone(text) {
    var w = String(text).toLowerCase().split(/[^a-z]+/);
    var p = 0, n = 0;
    w.forEach(function (x) { if (POS.indexOf(x) !== -1) p++; if (NEG.indexOf(x) !== -1) n++; });
    return (p - n) / (p + n + 2) * 0.5 + 0.5;
  }
  function doneCount(isoStr) {
    return state.habits.filter(function (h) { return logState(h.id, isoStr) === 'done'; }).length;
  }

  // ---------- "yesterday you missed" banner (see Overview) ----------
  // Purely a read of yesterday's data, same as the chart itself — no
  // notification, no server. Shown once: the first time the app is opened
  // after that day, then marked seen so it doesn't reappear on the next
  // open (same day or later).
  function computeMissBanner() {
    var habitCount = state.habits.length;
    if (!habitCount) return null;
    var yIso = isoOf(1);
    // Only flags habits that are still unlogged — one you've already
    // marked "not done" is something you've already seen and acted on,
    // no need to surface it again here.
    var undone = state.habits.filter(function (h) { return logState(h.id, yIso) === 'unlogged'; });
    if (!undone.length) return null;
    var seen = null;
    try { seen = localStorage.getItem(MISS_SEEN_KEY); } catch (e) {}
    if (seen === yIso) return null;
    return { date: yIso, names: undone.map(function (h) { return h.name; }), count: undone.length, total: habitCount };
  }
  function cellBg(frac) {
    if (frac <= 0) return 'transparent';
    return 'color-mix(in srgb, var(--color-accent) ' + Math.round(22 + frac * 78) + '%, var(--color-bg))';
  }
  // Three states per habit per day, instead of a plain checked/unchecked
  // flag: "done" (logged as completed), "skip" (explicitly logged as NOT
  // done — a deliberate action, not just silence), and "unlogged" (never
  // touched either way). `true` is still read as "done" for data written
  // before this existed, so nothing already synced needs migrating.
  function logState(id, isoStr) {
    var v = state.logs[id + ':' + isoStr];
    if (v === true || v === 'done') return 'done';
    if (v === 'skip') return 'skip';
    return 'unlogged';
  }
  function streakOf(id) {
    var s = 0;
    for (var d = 0; d < GRID_DAYS; d++) {
      if (logState(id, isoOf(d)) === 'done') s++; else break;
    }
    return s;
  }
  function bestOf(id) {
    var b = 0, c = 0;
    for (var d = GRID_DAYS - 1; d >= 0; d--) {
      if (logState(id, isoOf(d)) === 'done') { c++; b = Math.max(b, c); } else c = 0;
    }
    return b;
  }
  // Tap cycle: unlogged -> done -> not done -> unlogged. Lets a day be
  // marked as a deliberate miss instead of just staying blank forever.
  function cycleHabit(id, isoStr) {
    var k = id + ':' + isoStr;
    var cur = logState(id, isoStr);
    if (cur === 'unlogged') state.logs[k] = 'done';
    else if (cur === 'done') state.logs[k] = 'skip';
    else delete state.logs[k];
    persist();
    render();
  }
  // Log keys are "<habitId>:<isoDate>" — removing a habit should take its
  // history with it, not leave orphaned entries behind indefinitely.
  function pruneLogsFor(id) {
    var prefix = id + ':';
    Object.keys(state.logs).forEach(function (k) {
      if (k.indexOf(prefix) === 0) delete state.logs[k];
    });
  }
  function openDay(isoStr) {
    state.tab = 'journal';
    state.editing = isoStr;
    state.draft = draftFrom(state.entries[isoStr]);
    state.savedNote = '';
    render();
  }
  // Date.now() alone can collide if two habits are ever created in the same
  // millisecond (e.g. scripted/test input); the random suffix makes that
  // effectively impossible without changing the id format anywhere else.
  function newHabitId() {
    return 'h' + Date.now() + Math.random().toString(36).slice(2, 7);
  }
  function addHabitNow() {
    var name = state.newName.trim();
    if (!name) { state.adding = false; render(); return; }
    state.habits.push({ id: newHabitId(), name: name });
    state.adding = false;
    state.newName = '';
    persist();
    render();
  }
  // Renames in place — same habit id, so every logged day, streak, and the
  // month grid stay exactly as they were. Only the label changes.
  function saveEditHabitNow(id) {
    var name = state.editName.trim();
    if (!name) { state.editingHabitId = null; render(); return; }
    var h = state.habits.filter(function (x) { return x.id === id; })[0];
    if (h) h.name = name;
    state.editingHabitId = null;
    state.editName = '';
    persist();
    render();
  }

  // Full-screen loading overlay (see .loading-overlay in styles.css). Used
  // for the initial boot, and for any in-flight sign-in/sign-out/sync call
  // — anything that talks to Firebase and could take a moment.
  function showLoading(label) {
    state.loading = true;
    state.loadingLabel = label || 'Loading';
    render();
  }
  function hideLoading() {
    if (!state.loading) return;
    state.loading = false;
    render();
  }

  // Cloud is the source of truth once linked. First sign-in on a device
  // either pulls down what's already stored for that account, or — if this
  // is the first device ever linked — pushes the local data up as the
  // starting point. Signing out just stops syncing; local data stays put.
  function handleAuthChange(user) {
    var justSignedIn = user && !state.user;
    state.user = user;
    state.syncNotice = '';
    if (!justSignedIn) { render(); return; }
    showLoading('Syncing');
    window.ConsistencySync.pullRemote(user.uid).then(function (remote) {
      if (remote && Array.isArray(remote.habits)) {
        state.habits = remote.habits;
        state.logs = remote.logs || {};
        state.entries = remote.entries || {};
        try { localStorage.setItem(KEY, JSON.stringify({ habits: state.habits, logs: state.logs, entries: state.entries })); } catch (e) {}
      } else {
        syncUp();
      }
      hideLoading();
    }).catch(function (e) {
      console.warn('[Consistency] sync pull failed', e);
      hideLoading();
      showNotice('Could not reach sync — working from what’s on this device.');
    });
  }

  // Toast banner (see .toast in styles.css): floats over the top of the
  // screen instead of pushing the header layout around, and clears itself
  // after a few seconds or on tap.
  var noticeTimer = null;
  function showNotice(msg) {
    state.syncNotice = msg;
    render();
    clearTimeout(noticeTimer);
    noticeTimer = setTimeout(function () {
      state.syncNotice = '';
      render();
    }, 3500);
  }

  // ---------- escaping ----------
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  // ---------- render: overview ----------
  function renderOverview() {
    var t = today();
    var hour = new Date().getHours();
    var greeting = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
    var doneToday = doneCount(t);
    var habitCount = state.habits.length;
    var pct = habitCount ? Math.round(doneToday / habitCount * 100) : 0;
    var journalWritten = !!state.entries[t];
    var sub = (doneToday === habitCount && habitCount)
      ? 'All habits done — the day is closed.'
      : (habitCount - doneToday) + ' left today · ' + (journalWritten ? 'entry written' : 'no entry yet');

    var entryDays = Object.keys(state.entries);
    var threshold = Math.max(1, Math.ceil(state.habits.length * 0.7));
    var full = [], partial = [];
    entryDays.forEach(function (k) {
      (doneCount(k) >= threshold ? full : partial).push(tone(state.entries[k].text));
    });
    var avg = function (a) { return a.length ? a.reduce(function (x, y) { return x + y; }, 0) / a.length : 0; };
    var lift = (full.length && partial.length) ? Math.max(0, Math.min(60, Math.round((avg(full) - avg(partial)) * 100))) : 0;
    var mirrorHeadline = lift > 0
      ? 'On days you finish most habits, your writing runs ' + lift + '% more positive.'
      : 'Not enough contrast yet — keep logging and the pattern will surface.';

    var monthDone = 0;
    // doneCount(iso) re-walks every habit, so compute each of the last
    // OVERVIEW_DAYS once and reuse it for the month total and every cell,
    // instead of recomputing the same day's count up to 3x over.
    var dayDoneCounts = [];
    for (var i = 0; i < OVERVIEW_DAYS; i++) {
      dayDoneCounts[i] = doneCount(isoOf(i));
      monthDone += dayDoneCounts[i];
    }
    var monthPct = habitCount ? Math.round(monthDone / (OVERVIEW_DAYS * habitCount) * 100) : 0;

    var cells = '';
    for (var i2 = 0; i2 < OVERVIEW_DAYS; i2++) {
      var daysAgo = OVERVIEW_DAYS - 1 - i2;
      var isoStr = isoOf(daysAgo);
      var dayCount = dayDoneCounts[daysAgo];
      var frac = habitCount ? dayCount / habitCount : 0;
      var title = fmtIso(isoStr, { month: 'short', day: 'numeric' }) + ' · ' + dayCount + '/' + habitCount;
      cells += '<div title="' + esc(title) + '" style="aspect-ratio:1;background:' + cellBg(frac) + ';border:1px solid ' + (frac > 0 ? 'transparent' : 'var(--color-neutral-400)') + '"></div>';
    }

    var legend = '';
    [0, 0.25, 0.5, 0.75, 1].forEach(function (f) {
      legend += '<div style="width:11px;height:11px;background:' + cellBg(f) + ';border:1px solid ' + (f > 0 ? 'transparent' : 'var(--color-neutral-400)') + '"></div>';
    });

    var rows = state.habits.map(function (h) {
      var st = logState(h.id, t);
      var s = streakOf(h.id);
      var week = '';
      for (var i3 = 6; i3 >= 0; i3--) {
        var wIso = isoOf(i3);
        var wSt = logState(h.id, wIso);
        var wBg = wSt === 'done' ? 'var(--color-accent)' : wSt === 'skip' ? 'var(--color-neutral-400)' : 'transparent';
        week += '<div style="width:6px;height:16px;background:' + wBg + ';border:1px solid ' + (wSt === 'unlogged' ? 'var(--color-neutral-400)' : wBg) + '"></div>';
      }
      var boxBg = st === 'done' ? 'var(--color-accent)' : st === 'skip' ? 'var(--color-neutral-400)' : 'transparent';
      var boxBorder = st === 'unlogged' ? 'var(--color-neutral-500)' : boxBg;
      var boxIcon = st === 'done' ? '✓' : st === 'skip' ? '–' : '';
      return (
        '<div class="row" data-action="toggleToday" data-id="' + esc(h.id) + '" title="Tap to cycle: done / not done / unlogged" style="gap:14px;padding:14px 18px;border-top:1px solid var(--color-neutral-300);cursor:pointer">' +
          '<div style="width:22px;height:22px;flex:none;border:2px solid ' + boxBorder + ';background:' + boxBg + ';display:flex;align-items:center;justify-content:center;color:#fff;font-size:12px;font-weight:700">' + boxIcon + '</div>' +
          '<div class="grow">' +
            '<div style="font-size:14px;font-weight:500;color:' + (st === 'done' ? 'var(--color-neutral-600)' : 'var(--color-text)') + ';text-decoration:' + (st === 'done' ? 'line-through' : 'none') + '">' + esc(h.name) + '</div>' +
            '<div class="label" style="margin-top:3px">' + (st === 'skip' ? 'marked not done' : (s > 0 ? s + ' day streak' : 'start again today')) + '</div>' +
          '</div>' +
          '<div class="row" style="gap:3px">' + week + '</div>' +
        '</div>'
      );
    }).join('');

    var missBannerHtml = state.missBanner ? (
      '<div data-action="setTab" data-tab="habits" style="padding:14px 18px;border-bottom:2px solid var(--color-text);background:var(--color-neutral-100);cursor:pointer">' +
        '<div class="label" style="color:var(--color-accent-700)">Yesterday · ' + (state.missBanner.total - state.missBanner.count) + ' of ' + state.missBanner.total + ' done</div>' +
        '<div style="font-size:13px;margin-top:4px">Missed: ' + esc(state.missBanner.names.join(', ')) + '</div>' +
      '</div>'
    ) : '';

    return (
      missBannerHtml +
      '<div style="padding:22px 18px 18px;border-bottom:2px solid var(--color-text)">' +
        '<div class="label">' + greeting + '</div>' +
        '<div class="row" style="align-items:flex-end;gap:10px;margin-top:10px">' +
          '<div style="font-family:var(--font-heading);font-weight:800;font-size:64px;line-height:0.82;letter-spacing:-0.04em">' + doneToday + '</div>' +
          '<div style="font-family:var(--font-heading);font-weight:800;font-size:24px;line-height:1.3;color:var(--color-neutral-500)">/' + habitCount + '</div>' +
          '<div class="grow"></div>' +
          '<div>' +
            '<div class="label">Journal</div>' +
            '<div style="font-family:var(--font-heading);font-weight:800;font-size:15px;text-transform:uppercase;margin-top:4px">' + (journalWritten ? 'Written' : 'Open') + '</div>' +
          '</div>' +
        '</div>' +
        '<div style="height:3px;background:var(--color-neutral-300);margin-top:18px"><div style="height:100%;background:var(--color-accent);width:' + pct + '%"></div></div>' +
        '<div style="font-size:11px;color:var(--color-neutral-700);margin-top:9px">' + sub + '</div>' +
      '</div>' +

      '<div style="padding:20px 18px;border-bottom:2px solid var(--color-text);background:var(--color-accent);color:#fff">' +
        '<div class="row" style="gap:8px;font-size:10px;letter-spacing:0.16em;text-transform:uppercase;margin-bottom:12px;opacity:0.92">' +
          '<span style="display:block;width:8px;height:8px;background:#fff"></span>Consistency Mirror' +
        '</div>' +
        '<div style="font-family:var(--font-heading);font-weight:800;font-size:24px;line-height:1.15;letter-spacing:-0.02em">' + mirrorHeadline + '</div>' +
        '<div style="font-size:12px;line-height:1.55;margin-top:12px;opacity:0.9;max-width:32ch">Tone is scored on your own device from the words in your entries. ' + (state.user ? 'Entries sync to your Google account, visible only to you.' : 'Nothing is uploaded, no account needed.') + '</div>' +
        '<div class="row between" style="font-size:10px;letter-spacing:0.12em;text-transform:uppercase;margin-top:16px;padding-top:11px;border-top:1px solid rgba(255,255,255,0.45);opacity:0.85">' +
          '<span>' + (state.user ? 'Synced to your account' : 'On device only') + '</span><span>' + entryDays.length + ' entries</span>' +
        '</div>' +
      '</div>' +

      '<div style="border-bottom:2px solid var(--color-text)">' +
        '<div class="row between" style="padding:18px 18px 12px">' +
          '<div class="label">Today’s habits</div>' +
          '<button data-action="setTab" data-tab="habits" style="border:none;background:none;padding:0;font-size:10px;letter-spacing:0.12em;text-transform:uppercase;font-weight:600;color:var(--color-accent-700);cursor:pointer">All habits</button>' +
        '</div>' +
        (rows || '<div style="padding:0 18px 18px;font-size:13px;color:var(--color-neutral-700)">No habits yet — add one in the Habits tab.</div>') +
      '</div>' +

      '<div style="padding:18px;border-bottom:2px solid var(--color-text)">' +
        '<div class="row between" style="margin-bottom:14px">' +
          '<div class="label">Last 30 days</div>' +
          '<div style="font-family:var(--font-heading);font-weight:800;font-size:13px">' + monthPct + '%</div>' +
        '</div>' +
        '<div style="display:grid;grid-template-columns:repeat(15,1fr);gap:5px">' + cells + '</div>' +
        '<div class="row" style="gap:6px;margin-top:14px;font-size:9px;letter-spacing:0.12em;text-transform:uppercase;color:var(--color-neutral-600)">' +
          '<span>None</span>' + legend + '<span>All</span>' +
        '</div>' +
      '</div>' +

      '<div style="display:flex;flex-direction:column;gap:9px;padding:18px 18px 26px">' +
        '<button class="btn btn-primary" data-action="writeEntry" style="width:100%">' + (journalWritten ? 'Edit today’s entry' : 'Write today’s entry') + '</button>' +
        '<button class="btn btn-secondary" data-action="markAllToday" style="width:100%">Mark all habits done</button>' +
      '</div>'
    );
  }

  // ---------- render: habits ----------
  function renderHabits() {
    var views = state.habits.map(function (h) {
      var cells = '';
      for (var i = 0; i < GRID_DAYS; i++) {
        var isoStr = isoOf(GRID_DAYS - 1 - i);
        var st = logState(h.id, isoStr);
        var title = fmtIso(isoStr, { month: 'short', day: 'numeric' }) + ' · ' + (st === 'done' ? 'done' : st === 'skip' ? 'not done' : 'unlogged');
        var cellBg2 = st === 'done' ? 'var(--color-accent)' : st === 'skip' ? 'var(--color-neutral-400)' : 'transparent';
        var cellBorder = st === 'unlogged' ? 'var(--color-neutral-400)' : cellBg2;
        cells += '<div data-action="toggleCell" data-id="' + esc(h.id) + '" data-date="' + isoStr + '" title="' + esc(title) + '" style="aspect-ratio:1;cursor:pointer;background:' + cellBg2 + ';border:1px solid ' + cellBorder + '"></div>';
      }
      var pctSum = 0;
      for (var d = 0; d < GRID_DAYS; d++) if (logState(h.id, isoOf(d)) === 'done') pctSum++;
      var pct = Math.round(pctSum / GRID_DAYS * 100);
      var isEditing = state.editingHabitId === h.id;
      var titleBlock = isEditing
        ? (
          '<div style="min-width:0">' +
            '<input class="input" id="editHabitInput" data-role="editHabitName" data-id="' + esc(h.id) + '" value="' + esc(state.editName) + '" style="width:100%;font-weight:500">' +
            '<div class="row" style="gap:8px;margin-top:8px">' +
              '<button data-action="saveEditHabit" data-id="' + esc(h.id) + '" style="border:none;background:none;padding:0;font-size:10px;letter-spacing:0.1em;text-transform:uppercase;font-weight:600;color:var(--color-accent-700);cursor:pointer">Save</button>' +
              '<button data-action="cancelEditHabit" style="border:none;background:none;padding:0;font-size:10px;letter-spacing:0.1em;text-transform:uppercase;color:var(--color-neutral-600);cursor:pointer">Cancel</button>' +
            '</div>' +
          '</div>'
        )
        : (
          '<div style="min-width:0">' +
            '<div style="font-family:var(--font-heading);font-weight:800;font-size:17px;text-transform:uppercase;line-height:1.1">' + esc(h.name) + '</div>' +
            '<div class="label" style="margin-top:6px">' + streakOf(h.id) + ' day streak · best ' + bestOf(h.id) + '</div>' +
          '</div>'
        );
      return (
        '<div style="padding:18px;border-bottom:2px solid var(--color-text)">' +
          '<div class="row" style="align-items:flex-start;justify-content:space-between;gap:12px">' +
            titleBlock +
            '<div class="row" style="gap:8px;flex:none">' +
              '<div style="font-family:var(--font-heading);font-weight:800;font-size:20px">' + pct + '<span style="font-size:11px;color:var(--color-neutral-600)">%</span></div>' +
              '<button data-action="startEditHabit" data-id="' + esc(h.id) + '" title="Rename habit" style="border:1px solid var(--color-neutral-400);background:none;width:22px;height:22px;line-height:1;font-size:11px;color:var(--color-neutral-600);cursor:pointer">✎</button>' +
              '<button data-action="removeHabit" data-id="' + esc(h.id) + '" title="Delete habit" style="border:1px solid var(--color-neutral-400);background:none;width:22px;height:22px;line-height:1;font-size:11px;color:var(--color-neutral-600);cursor:pointer">✕</button>' +
            '</div>' +
          '</div>' +
          '<div style="display:grid;grid-template-columns:repeat(14,1fr);gap:4px;margin-top:16px">' + cells + '</div>' +
          '<div class="row between" style="font-size:9px;letter-spacing:0.12em;text-transform:uppercase;color:var(--color-neutral-600);margin-top:8px">' +
            '<span>' + fmtIso(isoOf(GRID_DAYS - 1), { month: 'short', day: 'numeric' }) + '</span><span>Today</span>' +
          '</div>' +
        '</div>'
      );
    }).join('');

    var addBlock = state.adding
      ? (
        '<div style="display:flex;flex-direction:column;gap:9px">' +
          '<input class="input" id="newHabitInput" data-role="newName" value="' + esc(state.newName) + '" placeholder="e.g. Walk after lunch" style="width:100%">' +
          '<div class="row" style="gap:8px">' +
            '<button class="btn btn-primary" data-action="addHabit" style="flex:1">Add habit</button>' +
            '<button class="btn btn-ghost" data-action="cancelAdd" style="flex:1">Cancel</button>' +
          '</div>' +
        '</div>'
      )
      : '<button class="btn btn-secondary" data-action="startAdd" style="width:100%">Add habit</button>';

    var legendSwatch = function (bg, border, label) {
      return (
        '<div class="row" style="gap:6px">' +
          '<span style="display:block;width:11px;height:11px;background:' + bg + ';border:1px solid ' + border + '"></span>' +
          '<span style="font-size:9px;letter-spacing:0.1em;text-transform:uppercase;color:var(--color-neutral-600)">' + label + '</span>' +
        '</div>'
      );
    };

    return (
      views +
      '<div style="padding:18px 18px 26px">' +
        addBlock +
        '<div class="row" style="gap:18px;margin-top:16px;flex-wrap:wrap">' +
          legendSwatch('var(--color-accent)', 'var(--color-accent)', 'Done') +
          legendSwatch('var(--color-neutral-400)', 'var(--color-neutral-400)', 'Not done') +
          legendSwatch('transparent', 'var(--color-neutral-400)', 'Unlogged') +
        '</div>' +
        '<div style="font-size:11px;line-height:1.6;color:var(--color-neutral-700);margin-top:10px">Tap a square to cycle that day. Grids run oldest to today, left to right.</div>' +
      '</div>'
    );
  }

  // ---------- render: journal ----------
  function renderJournal() {
    var t = today();
    var editingEntry = state.entries[state.editing];
    var editingLabel = state.editing === t ? 'Today' : fmtIso(state.editing, { weekday: 'long', month: 'short', day: 'numeric' });

    var moods = MOODS.map(function (label, i) {
      var on = state.draft.mood === i;
      return '<button data-action="pickMood" data-mood="' + i + '" style="padding:12px 4px;border:2px solid ' + (on ? 'var(--color-accent)' : 'var(--color-neutral-400)') + ';background:' + (on ? 'var(--color-accent)' : 'transparent') + ';color:' + (on ? '#fff' : 'var(--color-neutral-800)') + ';font-size:10px;letter-spacing:0.08em;text-transform:uppercase;font-weight:600;cursor:pointer">' + label + '</button>';
    }).join('');

    var promptText = PROMPTS[state.promptIndex % PROMPTS.length];
    var fieldValue = state.draft.fields.open || '';

    var tags = TAGS.map(function (label) {
      var on = state.draft.tags.indexOf(label) !== -1;
      return '<button data-action="toggleTag" data-tag="' + esc(label) + '" style="padding:6px 10px;border:1px solid ' + (on ? 'var(--color-accent-600)' : 'var(--color-neutral-400)') + ';background:' + (on ? 'var(--color-accent-200)' : 'transparent') + ';color:' + (on ? 'var(--color-accent-800)' : 'var(--color-neutral-700)') + ';font-size:10px;letter-spacing:0.1em;text-transform:uppercase;cursor:pointer">' + esc(label) + '</button>';
    }).join('');

    var entryDays = Object.keys(state.entries);
    var past = entryDays.slice().sort().reverse().map(function (isoStr) {
      var e = state.entries[isoStr];
      var off = offsetOf(isoStr);
      var dateLabel = off === 0 ? 'Today' : off === 1 ? 'Yesterday' : fmtIso(isoStr, { weekday: 'short', month: 'short', day: 'numeric' });
      var meta = doneCount(isoStr) + '/' + state.habits.length + ' habits' + (e.tags.length ? ' · ' + e.tags.join(' · ') : '');
      return (
        '<div data-action="openEntry" data-date="' + isoStr + '" style="padding:14px 18px;border-top:1px solid var(--color-neutral-300);cursor:pointer">' +
          '<div class="row between" style="margin-bottom:7px">' +
            '<div class="label" style="letter-spacing:0.12em">' + dateLabel + '</div>' +
            '<div class="row" style="gap:7px">' +
              '<div style="font-size:10px;letter-spacing:0.1em;text-transform:uppercase;color:var(--color-neutral-700)">' + MOODS[e.mood] + '</div>' +
              '<div style="width:9px;height:9px;background:' + cellBg(Math.max(0.2, tone(e.text))) + '"></div>' +
            '</div>' +
          '</div>' +
          '<div style="font-size:13.5px;line-height:1.55">' + esc(e.text) + '</div>' +
          '<div class="label" style="margin-top:8px">' + esc(meta) + '</div>' +
        '</div>'
      );
    }).join('');

    var weekdayLabels = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    var calStart = 34 + dayDate(34).getDay();
    var calCells = '';
    for (var i = 0; i < 42; i++) {
      var off = calStart - i;
      if (off < 0) { calCells += '<div></div>'; continue; }
      var isoStr = isoOf(off);
      var e = state.entries[isoStr];
      var tn = e ? tone(e.text) : 0;
      var sel = isoStr === state.editing;
      var bg = e ? cellBg(Math.max(0.25, tn)) : 'transparent';
      var border = sel ? 'var(--color-text)' : (e ? 'transparent' : 'var(--color-neutral-400)');
      var fg = (e && tn > 0.62) ? '#fff' : 'var(--color-neutral-700)';
      var title = fmtIso(isoStr, { month: 'short', day: 'numeric' }) + (e ? ' · ' + MOODS[e.mood] : ' · no entry');
      calCells += '<div data-action="openEntry" data-date="' + isoStr + '" title="' + esc(title) + '" style="aspect-ratio:1;display:flex;align-items:flex-start;padding:4px;cursor:pointer;background:' + bg + ';border:1px solid ' + border + ';color:' + fg + ';font-size:10px;font-weight:600">' + dayDate(off).getDate() + '</div>';
    }

    var isList = state.view === 'list';
    var listBtn = '<button data-action="pickView" data-view="list" style="padding:6px 11px;border:1px solid var(--color-text);background:' + (isList ? 'var(--color-text)' : 'transparent') + ';color:' + (isList ? 'var(--color-bg)' : 'var(--color-neutral-700)') + ';font-size:10px;letter-spacing:0.1em;text-transform:uppercase;font-weight:600;cursor:pointer">List</button>';
    var calBtn = '<button data-action="pickView" data-view="calendar" style="padding:6px 11px;border:1px solid var(--color-text);border-left-width:0;background:' + (!isList ? 'var(--color-text)' : 'transparent') + ';color:' + (!isList ? 'var(--color-bg)' : 'var(--color-neutral-700)') + ';font-size:10px;letter-spacing:0.1em;text-transform:uppercase;font-weight:600;cursor:pointer">Calendar</button>';

    return (
      '<div class="row" style="align-items:flex-end;justify-content:space-between;padding:18px;border-bottom:2px solid var(--color-text)">' +
        '<div>' +
          '<div class="label">Writing for</div>' +
          '<div style="font-family:var(--font-heading);font-weight:800;font-size:22px;letter-spacing:-0.01em;margin-top:6px">' + esc(editingLabel) + '</div>' +
        '</div>' +
        (state.editing !== t ? '<button class="btn btn-ghost" data-action="backToToday">Today</button>' : '') +
      '</div>' +

      '<div style="padding:18px;border-bottom:2px solid var(--color-text)">' +
        '<div class="label" style="margin-bottom:12px">Mood</div>' +
        '<div style="display:grid;grid-template-columns:repeat(5,1fr);gap:5px">' + moods + '</div>' +
      '</div>' +

      '<div style="padding:18px;border-bottom:2px solid var(--color-text)">' +
        '<div class="row between" style="gap:12px;margin-bottom:12px">' +
          '<div class="label">Prompt</div>' +
          '<button data-action="nextPrompt" style="border:none;background:none;padding:0;font-size:10px;letter-spacing:0.12em;text-transform:uppercase;color:var(--color-accent-700);cursor:pointer;font-weight:600">New prompt</button>' +
        '</div>' +
        '<div style="margin-bottom:14px">' +
          '<div style="font-family:var(--font-heading);font-weight:800;font-size:16px;line-height:1.3;margin-bottom:10px">' + esc(promptText) + '</div>' +
          '<textarea id="journalField" data-action="fieldInput" data-field="open" placeholder="One sentence is enough." rows="5" style="width:100%;box-sizing:border-box;border:2px solid var(--color-text);background:var(--color-neutral-100);padding:12px;font-size:13.5px;line-height:1.6;resize:none;outline:none;color:var(--color-text);font-family:var(--font-body)">' + esc(fieldValue) + '</textarea>' +
        '</div>' +
        '<div class="row" style="flex-wrap:wrap;gap:6px">' + tags + '</div>' +
        '<div class="row" style="gap:8px;margin-top:16px">' +
          '<button class="btn btn-primary" data-action="saveEntry" style="flex:1">' + (editingEntry ? 'Update entry' : 'Save entry') + '</button>' +
          (editingEntry ? '<button class="btn btn-ghost" data-action="deleteEntry">Delete</button>' : '') +
        '</div>' +
        '<div id="savedNote" style="font-size:11px;letter-spacing:0.04em;color:var(--color-accent-700);margin-top:10px;height:14px">' + esc(state.savedNote) + '</div>' +
      '</div>' +

      '<div class="row between" style="padding:18px 18px 12px">' +
        '<div class="label">Past entries · ' + entryDays.length + '</div>' +
        '<div class="row">' + listBtn + calBtn + '</div>' +
      '</div>' +

      (isList
        ? (past || '<div style="padding:0 18px 24px;font-size:13px;color:var(--color-neutral-700)">No entries yet — write your first above.</div>')
        : (
          '<div style="padding:4px 18px 24px">' +
            '<div style="display:grid;grid-template-columns:repeat(7,1fr);gap:5px;margin-bottom:7px">' +
              weekdayLabels.map(function (w) { return '<div style="font-size:9px;letter-spacing:0.1em;text-transform:uppercase;color:var(--color-neutral-600)">' + w + '</div>'; }).join('') +
            '</div>' +
            '<div style="display:grid;grid-template-columns:repeat(7,1fr);gap:5px">' + calCells + '</div>' +
            '<div style="font-size:11px;line-height:1.6;color:var(--color-neutral-700);margin-top:14px">Filled days have an entry — the tint is the tone your device scored. Tap any day to write or edit it.</div>' +
          '</div>'
        )
      )
    );
  }

  // ---------- render: settings ----------
  function renderSettings() {
    var modeBtns = MODES.map(function (m, i) {
      var on = state.themeMode === m.id;
      return (
        '<button data-action="pickMode" data-mode="' + m.id + '" style="flex:1;padding:11px 0;border:1px solid var(--color-text);' + (i > 0 ? 'border-left-width:0;' : '') + 'background:' + (on ? 'var(--color-text)' : 'transparent') + ';color:' + (on ? 'var(--color-bg)' : 'var(--color-neutral-700)') + ';font-size:10px;letter-spacing:0.1em;text-transform:uppercase;font-weight:600;cursor:pointer">' + m.label + '</button>'
      );
    }).join('');

    var accentBtns = ACCENTS.map(function (a) {
      var on = state.accent === a.id;
      return (
        '<button data-action="pickAccent" data-accent="' + a.id + '" title="' + esc(a.label) + '" style="display:flex;flex-direction:column;align-items:center;gap:7px;border:none;background:none;padding:4px;cursor:pointer">' +
          '<span style="display:block;width:32px;height:32px;background:' + a.swatch + ';box-shadow:' + (on ? '0 0 0 2px var(--color-bg), 0 0 0 4px var(--color-text)' : '0 0 0 1px var(--color-neutral-400)') + '"></span>' +
          '<span style="font-size:9px;letter-spacing:0.1em;text-transform:uppercase;color:' + (on ? 'var(--color-text)' : 'var(--color-neutral-600)') + '">' + esc(a.label) + '</span>' +
        '</button>'
      );
    }).join('');

    return (
      '<div style="padding:22px 18px;border-bottom:2px solid var(--color-text)">' +
        '<div class="label" style="margin-bottom:12px">Appearance</div>' +
        '<div class="row">' + modeBtns + '</div>' +
        '<div style="font-size:11px;line-height:1.5;color:var(--color-neutral-700);margin-top:10px">System follows your phone’s own light/dark setting and switches automatically.</div>' +
      '</div>' +
      '<div style="padding:22px 18px 26px">' +
        '<div class="label" style="margin-bottom:16px">Accent color</div>' +
        '<div style="display:grid;grid-template-columns:repeat(3,1fr);gap:18px 8px">' + accentBtns + '</div>' +
        '<div style="font-size:11px;line-height:1.5;color:var(--color-neutral-700);margin-top:18px">Changes apply right away and are saved to this device.</div>' +
      '</div>'
    );
  }

  // ---------- shell + dispatch ----------
  var root = document.getElementById('app');

  function clockStr() {
    return new Date().toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }).replace(/\s?[AP]M/, '');
  }

  // Always renders as exactly one line, at the same size, in the same spot
  // — regardless of which of the three states below is active — so signing
  // in/out never reflows the header.
  function accountBlock() {
    var lineStyle = 'font-size:10px;letter-spacing:0.1em;text-transform:uppercase;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:150px;';

    if (state.user) {
      return (
        '<span style="' + lineStyle + 'color:var(--color-neutral-600)">Synced</span>' +
        '<span style="display:inline-block;width:5px;height:5px;margin:0 7px;background:var(--color-accent);vertical-align:middle"></span>' +
        '<button data-action="signOut" style="border:none;background:none;padding:0;' + lineStyle + 'color:var(--color-accent-700);cursor:pointer">Sign out</button>'
      );
    }

    // Google sign-in only completes on the same domain as the Firebase auth
    // handler (see the redirect/storage issue we hit on Netlify). Rather
    // than show a button that's guaranteed to fail on any other domain
    // (a second Netlify copy, a preview URL, etc.), point at the one that
    // actually works.
    var cfg = window.FIREBASE_CONFIG;
    var authDomain = cfg && cfg.authDomain && cfg.authDomain.indexOf('REPLACE_ME') === -1 ? cfg.authDomain : null;
    if (authDomain && window.location.hostname !== authDomain) {
      return '<a href="https://' + authDomain + '" title="' + esc(authDomain) + '" style="' + lineStyle + 'display:inline-block;color:var(--color-accent-700);text-decoration:none">Sync at ' + esc(authDomain) + '</a>';
    }
    return '<button data-action="signIn" style="border:none;background:none;padding:0;' + lineStyle + 'color:var(--color-accent-700);cursor:pointer">Sign in with Google</button>';
  }

  // render() replaces the whole .app-content innerHTML every time (a
  // checkbox tap included), which resets its scroll position to the top by
  // default. Since most taps — checking off a habit, cycling a grid square
  // — happen mid-scroll, that was yanking the page back up on every tap.
  // Save and restore the scroll offset across renders, but only within the
  // same tab; switching tabs should still start at the top.
  var lastRenderedTab = null;
  function render() {
    var prevScrollEl = document.querySelector('.app-content');
    var savedScrollTop = (prevScrollEl && state.tab === lastRenderedTab) ? prevScrollEl.scrollTop : 0;

    var t = today();
    var tabs = [
      { id: 'overview', label: 'Overview' },
      { id: 'habits', label: 'Habits' },
      { id: 'journal', label: 'Journal' },
      { id: 'settings', label: 'Settings' }
    ];
    var tabBtns = tabs.map(function (tb, i) {
      var on = state.tab === tb.id;
      return (
        '<button data-action="setTab" data-tab="' + tb.id + '" style="display:flex;flex-direction:column;align-items:flex-start;gap:5px;padding:14px 8px 12px;border:none;border-right:' + (i < tabs.length - 1 ? '2px solid var(--color-text)' : 'none') + ';background:' + (on ? 'var(--color-text)' : 'transparent') + ';color:' + (on ? 'var(--color-bg)' : 'var(--color-neutral-700)') + ';cursor:pointer;text-align:left">' +
          '<span style="font-size:9px;letter-spacing:0.14em;opacity:0.55">0' + (i + 1) + '</span>' +
          '<span style="font-size:10px;letter-spacing:0.1em;text-transform:uppercase;font-weight:600">' + tb.label + '</span>' +
        '</button>'
      );
    }).join('');

    var sectionLabel = state.tab === 'overview' ? 'Overview' : state.tab === 'habits' ? 'Habits' : state.tab === 'journal' ? 'Journal' : 'Settings';
    var body = state.tab === 'overview' ? renderOverview() : state.tab === 'habits' ? renderHabits() : state.tab === 'journal' ? renderJournal() : renderSettings();

    root.innerHTML =
      '<div class="phone">' +
        '<div class="app-header">' +
          '<div class="row between" style="padding:10px 18px 6px;font-size:11px;font-weight:600;letter-spacing:0.04em">' +
            '<div id="clock">' + clockStr() + '</div>' +
            '<div class="label" style="letter-spacing:0.1em">' + sectionLabel + '</div>' +
          '</div>' +
          '<div class="row" style="align-items:flex-end;justify-content:space-between;padding:6px 18px 12px;border-bottom:2px solid var(--color-text)">' +
            '<div>' +
              '<div style="font-family:var(--font-heading);font-weight:800;font-size:15px;letter-spacing:0.16em;text-transform:uppercase;line-height:1">Consistency</div>' +
              '<div class="label" style="margin-top:5px">' + fmtIso(t, { weekday: 'long', month: 'long', day: 'numeric' }) + '</div>' +
            '</div>' +
            '<div style="text-align:right">' + accountBlock() + '</div>' +
          '</div>' +
        '</div>' +
        '<div class="app-content">' + body + '</div>' +
        '<div class="tabbar">' +
          '<div style="display:grid;grid-template-columns:repeat(4,1fr);border-top:2px solid var(--color-text)">' + tabBtns + '</div>' +
        '</div>' +
        (state.syncNotice
          ? (
            '<div class="toast">' +
              '<div class="toast-head">' +
                '<span class="toast-title">Notice</span>' +
                '<button class="toast-close" data-action="dismissNotice" aria-label="Dismiss">✕</button>' +
              '</div>' +
              '<div class="toast-body">' + esc(state.syncNotice) + '</div>' +
            '</div>'
          )
          : ''
        ) +
        (state.loading
          ? '<div class="loading-overlay"><div class="loading-bar"></div><div class="loading-label">' + esc(state.loadingLabel) + '</div></div>'
          : ''
        ) +
      '</div>';

    var newScrollEl = document.querySelector('.app-content');
    if (newScrollEl && savedScrollTop) newScrollEl.scrollTop = savedScrollTop;
    lastRenderedTab = state.tab;
  }

  function focusAfterRender(id) {
    requestAnimationFrame(function () {
      var el = document.getElementById(id);
      if (el) { el.focus(); var v = el.value; el.value = ''; el.value = v; }
    });
  }

  root.addEventListener('click', function (ev) {
    var el = ev.target.closest('[data-action]');
    if (!el) return;
    var action = el.getAttribute('data-action');
    var t = today();
    switch (action) {
      case 'setTab':
        state.tab = el.getAttribute('data-tab');
        render();
        break;
      case 'toggleToday':
        cycleHabit(el.getAttribute('data-id'), t);
        break;
      case 'writeEntry':
        openDay(t);
        break;
      case 'markAllToday':
        state.habits.forEach(function (h) { state.logs[h.id + ':' + t] = 'done'; });
        persist();
        render();
        break;
      case 'toggleCell':
        cycleHabit(el.getAttribute('data-id'), el.getAttribute('data-date'));
        break;
      case 'removeHabit':
        var removedId = el.getAttribute('data-id');
        state.habits = state.habits.filter(function (h) { return h.id !== removedId; });
        // Otherwise every log entry for a deleted habit sits in storage
        // (and syncs to Firestore) forever with no habit left to show it —
        // dead weight that only grows the longer the app is used.
        pruneLogsFor(removedId);
        persist();
        render();
        break;
      case 'startEditHabit':
        var editId = el.getAttribute('data-id');
        var target = state.habits.filter(function (h) { return h.id === editId; })[0];
        state.editingHabitId = editId;
        state.editName = target ? target.name : '';
        render();
        focusAfterRender('editHabitInput');
        break;
      case 'saveEditHabit':
        saveEditHabitNow(el.getAttribute('data-id'));
        break;
      case 'cancelEditHabit':
        state.editingHabitId = null;
        state.editName = '';
        render();
        break;
      case 'startAdd':
        state.adding = true;
        state.newName = '';
        render();
        focusAfterRender('newHabitInput');
        break;
      case 'cancelAdd':
        state.adding = false;
        state.newName = '';
        render();
        break;
      case 'addHabit':
        addHabitNow();
        break;
      case 'backToToday':
        openDay(t);
        break;
      case 'pickMood':
        state.draft.mood = parseInt(el.getAttribute('data-mood'), 10);
        state.savedNote = '';
        render();
        break;
      case 'nextPrompt':
        state.promptIndex++;
        render();
        break;
      case 'toggleTag':
        var tag = el.getAttribute('data-tag');
        var idx = state.draft.tags.indexOf(tag);
        if (idx === -1) state.draft.tags.push(tag); else state.draft.tags.splice(idx, 1);
        render();
        break;
      case 'saveEntry':
        var text = (state.draft.fields.open || '').trim();
        if (!text) { state.savedNote = 'Write a line first.'; render(); break; }
        state.entries[state.editing] = { mood: state.draft.mood == null ? 2 : state.draft.mood, text: text, tags: state.draft.tags.slice() };
        state.savedNote = state.user ? 'Saved and syncing.' : 'Saved to this device.';
        persist();
        render();
        break;
      case 'deleteEntry':
        delete state.entries[state.editing];
        state.draft = draftFrom(null);
        state.savedNote = 'Entry deleted.';
        persist();
        render();
        break;
      case 'pickView':
        state.view = el.getAttribute('data-view');
        render();
        break;
      case 'openEntry':
        openDay(el.getAttribute('data-date'));
        break;
      case 'signIn':
        if (window.ConsistencySync && window.ConsistencySync.enabled) {
          showLoading('Signing in');
          window.ConsistencySync.signIn();
        } else {
          showNotice('Sync isn’t set up yet — add your Firebase project config to firebase-config.js.');
        }
        break;
      case 'signOut':
        if (window.ConsistencySync) {
          showLoading('Signing out');
          Promise.resolve(window.ConsistencySync.signOutUser()).then(hideLoading).catch(function (e) {
            console.warn('[Consistency] sign-out failed', e);
            hideLoading();
            showNotice('Sign-out didn’t complete — try again.');
          });
        }
        break;
      case 'dismissNotice':
        clearTimeout(noticeTimer);
        state.syncNotice = '';
        render();
        break;
      case 'pickMode':
        state.themeMode = el.getAttribute('data-mode');
        applyTheme();
        persistTheme();
        render();
        break;
      case 'pickAccent':
        state.accent = el.getAttribute('data-accent');
        applyTheme();
        persistTheme();
        render();
        break;
    }
  });

  root.addEventListener('input', function (ev) {
    var el = ev.target;
    var action = el.getAttribute && el.getAttribute('data-action');
    if (action === 'fieldInput') {
      state.draft.fields[el.getAttribute('data-field')] = el.value;
      state.savedNote = '';
      persist();
    } else if (el.getAttribute && el.getAttribute('data-role') === 'newName') {
      state.newName = el.value;
    } else if (el.getAttribute && el.getAttribute('data-role') === 'editHabitName') {
      state.editName = el.value;
    }
  });

  root.addEventListener('keydown', function (ev) {
    var el = ev.target;
    if (el.getAttribute && el.getAttribute('data-role') === 'newName' && ev.key === 'Enter') {
      addHabitNow();
    } else if (el.getAttribute && el.getAttribute('data-role') === 'editHabitName' && ev.key === 'Enter') {
      saveEditHabitNow(el.getAttribute('data-id'));
    }
  });

  setInterval(function () {
    var el = document.getElementById('clock');
    if (el) el.textContent = clockStr();
  }, 30000);

  window.addEventListener('consistency-auth-changed', function (ev) {
    hideLoading(); // clears the boot screen the first time this fires, whatever the result
    handleAuthChange(ev.detail ? ev.detail.user : null);
  });

  window.addEventListener('consistency-sync-error', function (ev) {
    hideLoading();
    showNotice(ev.detail && ev.detail.message ? ev.detail.message : 'Sign-in failed — try again.');
  });

  // Safety net: if firebase-sync.js never reports in at all (e.g. its own
  // network request got stuck), don't leave the boot screen up forever.
  setTimeout(hideLoading, 4000);

  // Keep "System" mode live: if it's selected and the phone's own
  // light/dark setting changes while the app is open, follow it without
  // needing a reload.
  if (window.matchMedia) {
    var darkQuery = window.matchMedia('(prefers-color-scheme: dark)');
    var onSystemThemeChange = function () {
      if (state.themeMode === 'system') { applyTheme(); render(); }
    };
    if (darkQuery.addEventListener) darkQuery.addEventListener('change', onSystemThemeChange);
    else if (darkQuery.addListener) darkQuery.addListener(onSystemThemeChange); // older Safari
  }

  render();

  if ('serviceWorker' in navigator) {
    window.addEventListener('load', function () {
      navigator.serviceWorker.register('sw.js').catch(function () {});
    });
  }
})();
