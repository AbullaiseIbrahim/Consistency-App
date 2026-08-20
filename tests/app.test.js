// Consistency — test suite for app.js.
//
// app.js is a plain IIFE with no exports (by design: no build step, no
// bundler, just script tags). So instead of importing functions directly,
// these tests boot a real copy of the app into a fresh jsdom window per
// test, then interact with it exactly like a person would: dispatch clicks,
// type into inputs, read back the rendered HTML and localStorage. That
// also means these tests exercise the actual render/dispatch wiring, not
// just the logic in isolation.
//
// Run with: npm test  (needs `npm install` once, for jsdom)

const { JSDOM } = require('jsdom');
const fs = require('fs');
const path = require('path');

const APP_JS = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8');
const APP_KEY = 'consistency.app.v1';
const THEME_KEY = 'consistency.theme.v1';
const MISS_SEEN_KEY = 'consistency.missSeen.v1';

const SHELL = '<!DOCTYPE html><html><head>' +
  '<meta name="theme-color" id="themeColorMeta" content="#f3f2f2">' +
  '</head><body><div id="app"></div></body></html>';

// ---------- tiny test runner ----------
var results = { pass: 0, fail: 0, failures: [] };
var currentGroup = '';
function group(name) { currentGroup = name; }
function test(name, fn) {
  try {
    fn();
    results.pass++;
  } catch (e) {
    results.fail++;
    results.failures.push(currentGroup + ' > ' + name + ': ' + (e && e.message ? e.message : e));
  }
}
function asyncTest(name, fn) {
  return new Promise(function (resolve) {
    var full = currentGroup + ' > ' + name;
    var done = false;
    var timer = setTimeout(function () {
      if (done) return;
      done = true;
      results.fail++;
      results.failures.push(full + ': timed out');
      resolve();
    }, 3000);
    try {
      fn(function (err) {
        if (done) return;
        done = true;
        clearTimeout(timer);
        if (err) { results.fail++; results.failures.push(full + ': ' + (err.message || err)); }
        else results.pass++;
        resolve();
      });
    } catch (e) {
      if (done) return;
      done = true;
      clearTimeout(timer);
      results.fail++;
      results.failures.push(full + ': ' + (e && e.message ? e.message : e));
      resolve();
    }
  });
}
function assert(cond, msg) { if (!cond) throw new Error(msg || 'assertion failed'); }
function assertEqual(actual, expected, msg) {
  if (actual !== expected) {
    throw new Error((msg ? msg + ' — ' : '') + 'expected ' + JSON.stringify(expected) + ', got ' + JSON.stringify(actual));
  }
}

// ---------- boot helper ----------
// Every test gets a brand new jsdom window + a fresh eval of app.js, so
// state never leaks between tests.
function boot(opts) {
  opts = opts || {};
  var dom = new JSDOM(SHELL, { runScripts: 'outside-only', url: 'https://example.com/' });
  var win = dom.window;
  win.matchMedia = opts.matchMedia || function () {
    return { matches: false, addEventListener: function () {}, addListener: function () {} };
  };
  // jsdom doesn't implement rAF (used by focusAfterRender for the add/edit
  // habit inputs) — a real browser always has it, this is purely filling a
  // test-environment gap, not something app.js needs to guard against.
  win.requestAnimationFrame = win.requestAnimationFrame || function (cb) { return setTimeout(cb, 0); };
  try { win.localStorage.clear(); } catch (e) {}

  if (opts.rawAppData !== undefined) win.localStorage.setItem(APP_KEY, opts.rawAppData);
  else if (opts.appData) win.localStorage.setItem(APP_KEY, JSON.stringify(opts.appData));

  if (opts.rawThemeData !== undefined) win.localStorage.setItem(THEME_KEY, opts.rawThemeData);
  else if (opts.themeData) win.localStorage.setItem(THEME_KEY, JSON.stringify(opts.themeData));

  if (opts.missSeen !== undefined) win.localStorage.setItem(MISS_SEEN_KEY, opts.missSeen);

  if (opts.consistencySync) win.ConsistencySync = opts.consistencySync;
  if (opts.firebaseConfig) win.FIREBASE_CONFIG = opts.firebaseConfig;

  win.eval(APP_JS);
  return dom;
}

function click(dom, selector) {
  var el = dom.window.document.querySelector(selector);
  if (!el) throw new Error('element not found: ' + selector);
  el.dispatchEvent(new dom.window.Event('click', { bubbles: true }));
  return el;
}
function clickAll(dom, selector) {
  var els = dom.window.document.querySelectorAll(selector);
  els.forEach(function (el) { el.dispatchEvent(new dom.window.Event('click', { bubbles: true })); });
  return els;
}
function setValue(dom, selector, value) {
  var el = dom.window.document.querySelector(selector);
  if (!el) throw new Error('element not found: ' + selector);
  el.value = value;
  el.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
  return el;
}
function html(dom) { return dom.window.document.getElementById('app').innerHTML; }
function appData(dom) {
  var raw = dom.window.localStorage.getItem(APP_KEY);
  return raw ? JSON.parse(raw) : null;
}
function isoDaysAgo(n) {
  var d = new Date();
  d.setHours(12, 0, 0, 0);
  d.setDate(d.getDate() - n);
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}
function goto(dom, tab) { click(dom, '[data-action="setTab"][data-tab="' + tab + '"]'); }

var H = [{ id: 'h1', name: 'Meditate' }, { id: 'h2', name: 'Read' }];
var T = isoDaysAgo(0);
var Y = isoDaysAgo(1);

// =====================================================================
group('persistence: load()');
// =====================================================================

test('no existing data falls back to the 3 default habits', function () {
  var dom = boot();
  goto(dom, 'habits');
  var out = html(dom);
  assert(out.indexOf('Move 30 min') !== -1, 'missing default habit 1');
  assert(out.indexOf('Read 10 pages') !== -1, 'missing default habit 2');
  assert(out.indexOf('Meditate') !== -1, 'missing default habit 3');
});

test('malformed JSON in storage falls back to defaults instead of crashing', function () {
  var dom = boot({ rawAppData: '{not valid json' });
  goto(dom, 'habits');
  assert(html(dom).indexOf('Move 30 min') !== -1, 'should recover to defaults');
});

test('habits not an array falls back to defaults', function () {
  var dom = boot({ rawAppData: JSON.stringify({ habits: 'nope', logs: {}, entries: {} }) });
  goto(dom, 'habits');
  assert(html(dom).indexOf('Move 30 min') !== -1, 'should recover to defaults');
});

test('missing logs/entries fields default to empty objects, not a crash', function () {
  var dom = boot({ rawAppData: JSON.stringify({ habits: H }) });
  goto(dom, 'overview');
  assert(html(dom).indexOf('Meditate') !== -1);
});

test('zero habits renders both tabs without throwing', function () {
  var dom = boot({ appData: { habits: [], logs: {}, entries: {} } });
  goto(dom, 'overview');
  assert(html(dom).indexOf('No habits yet') !== -1);
  goto(dom, 'habits');
  assert(html(dom).indexOf('Add habit') !== -1);
});

// =====================================================================
group('log cycling: unlogged -> done -> not done -> unlogged');
// =====================================================================

test('Habits grid cell cycles through all three states and back', function () {
  var dom = boot({ appData: { habits: H, logs: {}, entries: {} } });
  goto(dom, 'habits');
  var sel = '[data-action="toggleCell"][data-id="h1"][data-date="' + T + '"]';
  assert(click(dom, sel).getAttribute('style').indexOf('background:transparent') !== -1, 'starts unlogged');
  assert(dom.window.document.querySelector(sel).getAttribute('style').indexOf('background:var(--color-accent)') !== -1, 'tap 1 -> done');
  click(dom, sel);
  assert(dom.window.document.querySelector(sel).getAttribute('style').indexOf('background:var(--color-neutral-400)') !== -1, 'tap 2 -> not done');
  click(dom, sel);
  assert(dom.window.document.querySelector(sel).getAttribute('style').indexOf('background:transparent') !== -1, 'tap 3 -> back to unlogged');
});

test('cycling one habit/day does not affect a different habit on the same day', function () {
  var dom = boot({ appData: { habits: H, logs: {}, entries: {} } });
  goto(dom, 'habits');
  click(dom, '[data-action="toggleCell"][data-id="h1"][data-date="' + T + '"]');
  var h2cell = dom.window.document.querySelector('[data-action="toggleCell"][data-id="h2"][data-date="' + T + '"]');
  assert(h2cell.getAttribute('style').indexOf('background:transparent') !== -1, 'h2 should be untouched');
});

test('cycling today does not affect yesterday for the same habit', function () {
  var dom = boot({ appData: { habits: H, logs: {}, entries: {} } });
  goto(dom, 'habits');
  click(dom, '[data-action="toggleCell"][data-id="h1"][data-date="' + T + '"]');
  var yCell = dom.window.document.querySelector('[data-action="toggleCell"][data-id="h1"][data-date="' + Y + '"]');
  assert(yCell.getAttribute('style').indexOf('background:transparent') !== -1, 'yesterday should be untouched');
});

test('full cycle removes the key from storage rather than leaving it falsy', function () {
  var dom = boot({ appData: { habits: H, logs: {}, entries: {} } });
  goto(dom, 'habits');
  var sel = '[data-action="toggleCell"][data-id="h1"][data-date="' + T + '"]';
  click(dom, sel); click(dom, sel); click(dom, sel); // done -> skip -> unlogged
  assert(!Object.prototype.hasOwnProperty.call(appData(dom).logs, 'h1:' + T), 'key should be deleted, not just falsy');
});

test('legacy boolean `true` values (pre-3-state data) still render and count as done', function () {
  var logs = {}; logs['h1:' + T] = true;
  var dom = boot({ appData: { habits: H, logs: logs, entries: {} } });
  goto(dom, 'habits');
  var out = html(dom);
  assert(out.indexOf('1 day streak') !== -1, 'legacy true should count toward streak');
  var cell = dom.window.document.querySelector('[data-action="toggleCell"][data-id="h1"][data-date="' + T + '"]');
  assert(cell.getAttribute('style').indexOf('background:var(--color-accent)') !== -1, 'legacy true should render as done');
});

test('Overview checkbox cycles the same three states and labels "skip" distinctly', function () {
  var dom = boot({ appData: { habits: H, logs: {}, entries: {} } });
  var box = '[data-action="toggleToday"][data-id="h1"]';
  click(dom, box); // done
  click(dom, box); // skip
  assert(html(dom).indexOf('marked not done') !== -1, 'skip state should say "marked not done"');
});

// =====================================================================
group('streak / best / doneCount math');
// =====================================================================

test('a "not done" (skip) day breaks a streak just like an unlogged day', function () {
  var logs = {};
  logs['h1:' + T] = 'done';
  logs['h1:' + Y] = 'skip';
  logs['h1:' + isoDaysAgo(2)] = 'done';
  var dom = boot({ appData: { habits: [{ id: 'h1', name: 'X' }], logs: logs, entries: {} } });
  goto(dom, 'habits');
  assert(html(dom).indexOf('1 day streak') !== -1, 'streak should stop at yesterday\'s skip');
});

test('best streak only counts contiguous "done" runs, not skip or unlogged', function () {
  var logs = {};
  // done, done, skip, done, done, done (oldest -> newest), best run should be 3
  [5, 4].forEach(function (n) { logs['h1:' + isoDaysAgo(n)] = 'done'; });
  logs['h1:' + isoDaysAgo(3)] = 'skip';
  [2, 1, 0].forEach(function (n) { logs['h1:' + isoDaysAgo(n)] = 'done'; });
  var dom = boot({ appData: { habits: [{ id: 'h1', name: 'X' }], logs: logs, entries: {} } });
  goto(dom, 'habits');
  assert(html(dom).indexOf('best 3') !== -1, 'best streak should be 3, not 6');
});

test('doneCount for a day only counts "done", not "skip"', function () {
  var logs = {}; logs['h1:' + T] = 'skip'; logs['h2:' + T] = 'done';
  var dom = boot({ appData: { habits: H, logs: logs, entries: {} } });
  goto(dom, 'overview');
  // big "done today" number should be 1, not 2
  assert(/font-size:64px[^>]*>\s*1\s*</.test(html(dom).replace(/\n/g, '')), 'expected 1 done today');
});

test('marking all habits done sets every habit\'s today to done', function () {
  var dom = boot({ appData: { habits: H, logs: {}, entries: {} } });
  click(dom, '[data-action="markAllToday"]');
  assertEqual(appData(dom).logs['h1:' + T], 'done');
  assertEqual(appData(dom).logs['h2:' + T], 'done');
});

// =====================================================================
group('habit CRUD');
// =====================================================================

test('adding a habit with only whitespace is rejected', function () {
  var dom = boot({ appData: { habits: [], logs: {}, entries: {} } });
  goto(dom, 'habits');
  click(dom, '[data-action="startAdd"]');
  setValue(dom, '#newHabitInput', '   ');
  click(dom, '[data-action="addHabit"]');
  assertEqual(appData(dom).habits.length, 0);
});

test('adding a habit trims the name and persists it', function () {
  var dom = boot({ appData: { habits: [], logs: {}, entries: {} } });
  goto(dom, 'habits');
  click(dom, '[data-action="startAdd"]');
  setValue(dom, '#newHabitInput', '  Stretch  ');
  click(dom, '[data-action="addHabit"]');
  assertEqual(appData(dom).habits[0].name, 'Stretch');
});

test('rapid-fire habit creation never produces duplicate ids', function () {
  var dom = boot({ appData: { habits: [], logs: {}, entries: {} } });
  goto(dom, 'habits');
  for (var i = 0; i < 25; i++) {
    click(dom, '[data-action="startAdd"]');
    setValue(dom, '#newHabitInput', 'Habit ' + i);
    click(dom, '[data-action="addHabit"]');
  }
  var ids = appData(dom).habits.map(function (h) { return h.id; });
  var unique = ids.filter(function (id, i) { return ids.indexOf(id) === i; });
  assertEqual(unique.length, ids.length, 'all 25 ids should be unique');
});

test('removing a habit also removes all of its log history (no orphaned data)', function () {
  var logs = {};
  for (var i = 0; i < 10; i++) { logs['h1:' + isoDaysAgo(i)] = 'done'; logs['h2:' + isoDaysAgo(i)] = 'done'; }
  var dom = boot({ appData: { habits: H, logs: logs, entries: {} } });
  goto(dom, 'habits');
  click(dom, '[data-action="removeHabit"][data-id="h1"]');
  var remainingKeys = Object.keys(appData(dom).logs);
  var orphaned = remainingKeys.filter(function (k) { return k.indexOf('h1:') === 0; });
  assertEqual(orphaned.length, 0, 'no h1:* keys should remain');
  assert(remainingKeys.some(function (k) { return k.indexOf('h2:') === 0; }), 'h2 logs should be untouched');
});

test('removing a habit with an id that does not exist is a safe no-op', function () {
  // No button for a nonexistent habit is ever actually rendered, so this
  // simulates the dispatcher receiving that action directly (e.g. a stale
  // click racing a render) by injecting a matching element to click.
  var dom = boot({ appData: { habits: H, logs: {}, entries: {} } });
  goto(dom, 'habits');
  var ghost = dom.window.document.createElement('button');
  ghost.setAttribute('data-action', 'removeHabit');
  ghost.setAttribute('data-id', 'does-not-exist');
  dom.window.document.getElementById('app').appendChild(ghost);
  click(dom, '[data-action="removeHabit"][data-id="does-not-exist"]');
  assertEqual(appData(dom).habits.length, 2);
});

test('renaming a habit keeps its id and history, only changes the label', function () {
  var logs = {}; logs['h1:' + T] = 'done';
  var dom = boot({ appData: { habits: [{ id: 'h1', name: 'Old Name' }], logs: logs, entries: {} } });
  goto(dom, 'habits');
  click(dom, '[data-action="startEditHabit"][data-id="h1"]');
  setValue(dom, '#editHabitInput', 'New Name');
  click(dom, '[data-action="saveEditHabit"][data-id="h1"]');
  var d = appData(dom);
  assertEqual(d.habits[0].id, 'h1');
  assertEqual(d.habits[0].name, 'New Name');
  assertEqual(d.logs['h1:' + T], 'done');
});

test('renaming to an empty name cancels the edit instead of blanking it out', function () {
  var dom = boot({ appData: { habits: [{ id: 'h1', name: 'Keep Me' }], logs: {}, entries: {} } });
  goto(dom, 'habits');
  click(dom, '[data-action="startEditHabit"][data-id="h1"]');
  setValue(dom, '#editHabitInput', '   ');
  click(dom, '[data-action="saveEditHabit"][data-id="h1"]');
  assertEqual(appData(dom).habits[0].name, 'Keep Me');
});

// =====================================================================
group('journal');
// =====================================================================

test('saving an entry with only whitespace is rejected', function () {
  var dom = boot({ appData: { habits: H, logs: {}, entries: {} } });
  goto(dom, 'journal');
  setValue(dom, '#journalField', '   ');
  click(dom, '[data-action="saveEntry"]');
  assertEqual(Object.keys(appData(dom).entries).length, 0);
  assert(html(dom).indexOf('Write a line first') !== -1);
});

test('saving a valid entry persists it with a default "Okay" mood if none picked', function () {
  var dom = boot({ appData: { habits: H, logs: {}, entries: {} } });
  goto(dom, 'journal');
  setValue(dom, '#journalField', 'Fine day.');
  click(dom, '[data-action="saveEntry"]');
  var e = appData(dom).entries[T];
  assert(e, 'entry should exist');
  assertEqual(e.mood, 2);
  assertEqual(e.text, 'Fine day.');
});

test('deleting an entry removes it and resets the draft', function () {
  var entries = {}; entries[T] = { mood: 2, text: 'to be deleted', tags: [] };
  var dom = boot({ appData: { habits: H, logs: {}, entries: entries } });
  goto(dom, 'journal');
  click(dom, '[data-action="deleteEntry"]');
  assertEqual(appData(dom).entries[T], undefined);
});

test('habit names and journal text with HTML/script content render escaped, not executed', function () {
  var nasty = '<img src=x onerror="window.__xss=1">&"\'';
  var dom = boot({ appData: { habits: [{ id: 'h1', name: nasty }], logs: {}, entries: {} } });
  goto(dom, 'habits');
  var out = html(dom);
  assert(out.indexOf('<img src=x') === -1, 'raw tag should not appear unescaped');
  assert(dom.window.__xss === undefined, 'onerror should never have executed');
  assert(out.indexOf('&lt;img') !== -1, 'should be HTML-escaped');
});

// =====================================================================
group('"yesterday you missed" banner');
// =====================================================================

test('shows when yesterday has a truly unlogged habit', function () {
  var logs = {}; logs['h1:' + Y] = 'done'; // h2 left unlogged
  var dom = boot({ appData: { habits: H, logs: logs, entries: {} } });
  assert(html(dom).indexOf('Missed: Read') !== -1);
});

test('does NOT show for a habit already explicitly marked "not done" yesterday', function () {
  var logs = {}; logs['h1:' + Y] = 'done'; logs['h2:' + Y] = 'skip';
  var dom = boot({ appData: { habits: H, logs: logs, entries: {} } });
  assert(html(dom).indexOf('Missed:') === -1, 'a deliberate skip should not re-nag');
});

test('does not show once already marked seen for that date', function () {
  var logs = {}; logs['h1:' + Y] = 'done';
  var dom = boot({ appData: { habits: H, logs: logs, entries: {} }, missSeen: Y });
  assert(html(dom).indexOf('Missed:') === -1);
});

test('zero habits never shows a banner and does not crash', function () {
  var dom = boot({ appData: { habits: [], logs: {}, entries: {} } });
  assert(html(dom).indexOf('Missed:') === -1);
});

// =====================================================================
group('theme');
// =====================================================================

test('malformed theme JSON falls back to system/red instead of crashing', function () {
  var dom = boot({ rawThemeData: 'not json at all' });
  goto(dom, 'settings');
  assert(html(dom).indexOf('Appearance') !== -1);
});

test('picking a mode updates <html data-mode> and persists it', function () {
  var dom = boot();
  goto(dom, 'settings');
  click(dom, '[data-action="pickMode"][data-mode="dark"]');
  assertEqual(dom.window.document.documentElement.getAttribute('data-mode'), 'dark');
  assertEqual(JSON.parse(dom.window.localStorage.getItem(THEME_KEY)).mode, 'dark');
});

test('picking an accent updates <html data-accent> and persists it; red clears the attribute', function () {
  var dom = boot();
  goto(dom, 'settings');
  click(dom, '[data-action="pickAccent"][data-accent="blue"]');
  assertEqual(dom.window.document.documentElement.getAttribute('data-accent'), 'blue');
  click(dom, '[data-action="pickAccent"][data-accent="red"]');
  assertEqual(dom.window.document.documentElement.getAttribute('data-accent'), null, 'red is the default, no attribute needed');
});

test('system mode with matchMedia dark=true resolves to dark at boot', function () {
  var dom = boot({
    themeData: { mode: 'system', accent: 'red' },
    matchMedia: function () { return { matches: true, addEventListener: function () {}, addListener: function () {} }; }
  });
  assertEqual(dom.window.document.documentElement.getAttribute('data-mode'), 'dark');
});

// =====================================================================
group('scroll position across renders');
// =====================================================================

test('a tap that re-renders within the same tab preserves scroll position', function () {
  var many = [];
  for (var i = 0; i < 10; i++) many.push({ id: 'h' + i, name: 'Habit ' + i });
  var dom = boot({ appData: { habits: many, logs: {}, entries: {} } });
  goto(dom, 'habits');
  var scrollEl = dom.window.document.querySelector('.app-content');
  scrollEl.scrollTop = 200;
  click(dom, '[data-action="toggleCell"]');
  assertEqual(dom.window.document.querySelector('.app-content').scrollTop, 200);
});

test('switching tabs resets scroll to the top', function () {
  var dom = boot({ appData: { habits: H, logs: {}, entries: {} } });
  goto(dom, 'habits');
  dom.window.document.querySelector('.app-content').scrollTop = 200;
  goto(dom, 'overview');
  assertEqual(dom.window.document.querySelector('.app-content').scrollTop, 0);
});

// =====================================================================
group('sign-in / sign-out (mocked ConsistencySync)');
// =====================================================================

test('with no ConsistencySync configured, tapping sign-in shows a notice instead of throwing', function () {
  var dom = boot({ appData: { habits: H, logs: {}, entries: {} } });
  click(dom, '[data-action="signIn"]');
  assert(html(dom).indexOf('Sync isn') !== -1);
});

function testPullOverwritesLocal(done) {
  var localHabits = [{ id: 'local1', name: 'Local Only' }];
  var remoteHabits = [{ id: 'remote1', name: 'Remote Habit' }];
  var dom = boot({
    appData: { habits: localHabits, logs: {}, entries: {} },
    consistencySync: { enabled: true, pullRemote: function () { return Promise.resolve({ habits: remoteHabits, logs: {}, entries: {} }); }, pushRemote: function () { return Promise.resolve(); } }
  });
  dom.window.dispatchEvent(new dom.window.CustomEvent('consistency-auth-changed', { detail: { user: { uid: 'u1', name: 'A' } } }));
  setTimeout(function () {
    try {
      var d = appData(dom);
      assertEqual(d.habits.length, 1);
      assertEqual(d.habits[0].id, 'remote1');
      done();
    } catch (e) { done(e); }
  }, 30);
}

function testSignOutKeepsLocalData(done) {
  var habits = [{ id: 'h1', name: 'Keep This' }];
  var dom = boot({
    appData: { habits: habits, logs: {}, entries: {} },
    consistencySync: { enabled: true, pullRemote: function () { return Promise.resolve(null); }, pushRemote: function () { return Promise.resolve(); }, signOutUser: function () { return Promise.resolve(); } }
  });
  dom.window.dispatchEvent(new dom.window.CustomEvent('consistency-auth-changed', { detail: { user: { uid: 'u1', name: 'A' } } }));
  setTimeout(function () {
    try {
      dom.window.dispatchEvent(new dom.window.CustomEvent('consistency-auth-changed', { detail: { user: null } }));
      var d = appData(dom);
      assertEqual(d.habits.length, 1);
      assertEqual(d.habits[0].id, 'h1');
      assert(html(dom).indexOf('Keep This') !== -1);
      done();
    } catch (e) { done(e); }
  }, 30);
}

function testPushRemoteCalledAfterChangeWhileSignedIn(done) {
  var pushed = false;
  var dom = boot({
    appData: { habits: H, logs: {}, entries: {} },
    consistencySync: {
      enabled: true,
      pullRemote: function () { return Promise.resolve(null); },
      pushRemote: function () { pushed = true; return Promise.resolve(); }
    }
  });
  dom.window.dispatchEvent(new dom.window.CustomEvent('consistency-auth-changed', { detail: { user: { uid: 'u1', name: 'A' } } }));
  setTimeout(function () {
    click(dom, '[data-action="markAllToday"]'); // triggers persist() -> syncUp() (800ms debounce)
    setTimeout(function () {
      try { assert(pushed, 'pushRemote should have fired after the debounce'); done(); }
      catch (e) { done(e); }
    }, 950);
  }, 30);
}

// =====================================================================
group('boundary dates (habit grid spans exactly GRID_DAYS unique, consecutive days)');
// =====================================================================

test('grid cell dates are unique and strictly consecutive, ending today', function () {
  var dom = boot({ appData: { habits: [{ id: 'h1', name: 'X' }], logs: {}, entries: {} } });
  goto(dom, 'habits');
  var cells = Array.from(dom.window.document.querySelectorAll('[data-action="toggleCell"][data-id="h1"]'));
  var dates = cells.map(function (c) { return c.getAttribute('data-date'); });
  var unique = dates.filter(function (d, i) { return dates.indexOf(d) === i; });
  assertEqual(unique.length, dates.length, 'no duplicate dates in the grid');
  for (var i = 1; i < dates.length; i++) {
    var prev = new Date(dates[i - 1] + 'T12:00:00');
    var cur = new Date(dates[i] + 'T12:00:00');
    var diffDays = Math.round((cur - prev) / 86400000);
    assertEqual(diffDays, 1, 'dates should be consecutive (gap at index ' + i + ')');
  }
  assertEqual(dates[dates.length - 1], T, 'last cell should be today');
});

// =====================================================================
// run
// =====================================================================
Promise.resolve()
  .then(function () { group('sign-in / sign-out (mocked ConsistencySync)'); return asyncTest('signing in pulls remote data and overwrites local storage', testPullOverwritesLocal); })
  .then(function () { return asyncTest('signing out afterward leaves local data untouched', testSignOutKeepsLocalData); })
  .then(function () { return asyncTest('a data change while signed in eventually calls pushRemote (debounced sync)', testPushRemoteCalledAfterChangeWhileSignedIn); })
  .then(function () {
    console.log('');
    console.log(results.pass + ' passed, ' + results.fail + ' failed');
    if (results.failures.length) {
      console.log('');
      console.log('Failures:');
      results.failures.forEach(function (f) { console.log('  - ' + f); });
    }
    process.exit(results.fail ? 1 : 0);
  });
