// King Vegas Launcher - the screen you see.
// The program (the .exe) does the real work; this file draws the interface and
// sends requests like "launch this game" back to it.
'use strict';

// ---------- small helpers ----------
const $ = (sel, root = document) => root.querySelector(sel);
function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'style') el.style.cssText = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k.startsWith('_')) el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat(9)) if (kid != null && kid !== false) el.append(kid.nodeType ? kid : document.createTextNode(kid));
  return el;
}
// Every request goes to the King Vegas engine (engine.js), the same on the PC and the Xbox.
async function api(path, body) {
  const data = await window.KVE.api(path, body);
  return data === undefined ? {} : data;
}
// the library version is part of every picture address, so a cover that was just replaced
// is never shown from the window's memory of the old one
const bootId = Date.now().toString(36);
const media = p => p ? window.KVE.media(p) + (window.KVE.media(p).includes('?') ? '&' : '?') + 'v=' + bootId + '.' + ((typeof S === 'object' && S && S.libVer) || 0) : '';
const HUES = { Nintendo: 355, Sega: 212, Sony: 232, Microsoft: 135, Arcade: 28, SNK: 45, NEC: 12, Atari: 18, PC: 190, Commodore: 200 };
function hue(sys) { if (!sys) return 250; if (HUES[sys.maker] != null) return HUES[sys.maker]; let x = 0; for (const c of sys.id) x = (x * 31 + c.charCodeAt(0)) % 360; return x; }
function playtime(sec) { if (!sec) return '0 min'; const m = Math.round(sec / 60); return m < 60 ? m + ' min' : (m / 60).toFixed(1) + ' hr'; }
function ago(ts) { if (!ts) return 'Never'; const d = Math.floor((Date.now() / 1000 - ts) / 86400); return d <= 0 ? 'Today' : d === 1 ? 'Yesterday' : d + ' days ago'; }
function toast(msg, bad) { const t = h('div', { class: 'toast' + (bad ? ' bad' : '') }, msg); $('#toasts').append(t); setTimeout(() => t.remove(), bad ? 9000 : 4000); }

// ---------- state ----------
let S = null;                 // everything the program told us (systems, emulators, settings...)
let favDirty = false; // a favorite changed while a game page was open on the Favorites tab
let stack = [{ view: 'home' }]; // where we are; Back pops this
let cur = null;               // the element that has the controller focus
let running = null;           // the game that is currently being played, if any
let lastLibVer = -1;
const sysById = id => S.systems.find(s => s.id === id);
const here = () => stack[stack.length - 1];

// ---------- focus + moving around with a controller or the arrow keys ----------
function scope() { const o = $('#overlays').lastElementChild; return o || document.body; }
function focusables() {
  const root = scope();
  const list = root === document.body ? [...document.querySelectorAll('#top .f, #view .f')] : [...root.querySelectorAll('.f')];
  return list.filter(el => el.offsetParent !== null);
}
function setFocus(el, quiet) {
  if (!el) return;
  clearTimeout(setFocus.t); setFocus.t = setTimeout(() => { if (typeof rememberPlace === 'function' && cur && document.getElementById('view').contains(cur)) rememberPlace(); }, 300);
  if (!quiet && el !== cur && window.FX) FX.sound('move');
  if (cur) cur.classList.remove('focus');
  cur = el; el.classList.add('focus');
  if (!quiet) el.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'smooth' });
  if (!el._game) stopPreview();
  if (el._onFocus) el._onFocus();
  drawHints();
}
function ensureFocus() {
  if (cur && cur.isConnected && scope().contains(cur) && cur.offsetParent !== null) return;
  const list = focusables();
  setFocus(list.find(e => e.hasAttribute('data-first')) || list.find(e => !e.classList.contains('tab')) || list[0], true);
}
// In a grid or shelf of games the next item is worked out by position in the list,
// which stays instant even with thousands of games on screen.
function quickMove(dir) {
  const box = cur.parentElement; if (!box) return undefined;
  const isGrid = box.classList.contains('grid'), isRow = box.classList.contains('row');
  if (!isGrid && !isRow) return undefined;
  const kids = box.children, i = Array.prototype.indexOf.call(kids, cur); if (i < 0) return undefined;
  const side = currentLook().layout === 'side';
  // with the menu down the side, left from the first game goes to the menu (the page you are on)
  if (dir === 'left' && i === 0) return side ? ($('.tab.active') || null) : null;
  if (isRow) { if (dir === 'left') return kids[i - 1] || null; if (dir === 'right') return kids[i + 1] || null; return undefined; }
  let cols = 1; const top = kids[0].offsetTop; while (cols < kids.length && kids[cols].offsetTop === top) cols++;
  // ... and left from the first game of ANY row in a list of games goes to the menu too (0.9.40),
  // so you never have to scroll back to the top to reach it
  if (dir === 'left' && side && i % cols === 0) return $('.tab.active') || null;
  // left and right run on through the whole grid: past the end of a row to the start of the next, and back
  if (dir === 'left') return kids[i - 1] || null;
  if (dir === 'right') return kids[i + 1] || null;
  if (dir === 'down') { if (kids[i + cols]) return kids[i + cols]; const lastRow = Math.floor((kids.length - 1) / cols); return Math.floor(i / cols) < lastRow ? kids[kids.length - 1] : undefined; }
  return i - cols >= 0 ? kids[i - cols] : undefined;   // up from the top row: fall through to the general search
}
function move(dir) {
  ensureFocus(); if (!cur) return;
  const quick = quickMove(dir);
  if (quick) { if (quick.classList.contains('f')) { setFocus(quick); if (cur._nearEnd) cur._nearEnd(); } return; }
  if (quick === null) return;
  const skip = cur.parentElement && cur.parentElement.classList.contains('grid') ? cur.parentElement : null;
  const a = cur.getBoundingClientRect(), ax = a.left + a.width / 2, ay = a.top + a.height / 2;
  // From a row of games, up and down go to the very next row (even one with only a couple
  // of games), landing on its nearest item, instead of jumping past short rows.
  if ((dir === 'up' || dir === 'down') && cur.parentElement && cur.parentElement.classList.contains('row')) {
    let cands = [];
    for (const el of focusables()) {
      if (el === cur) continue;
      const b = el.getBoundingClientRect(); if (!b.width) continue;
      const gap = dir === 'down' ? b.top - a.bottom : a.top - b.bottom;
      if (gap < -8) continue;
      const cross = (b.right < a.left ? a.left - b.right : b.left > a.right ? b.left - a.right : 0) + Math.abs(b.left + b.width / 2 - ax) * .01;
      cands.push({ el, gap, cross });
    }
    if (cands.length) {
      const nearest = Math.min(...cands.map(c => c.gap));
      cands = cands.filter(c => c.gap <= nearest + 40).sort((x, y) => x.cross - y.cross);
      setFocus(cands[0].el); if (cur._nearEnd) cur._nearEnd();
      return;
    }
  }
  let best = null, bestScore = Infinity;
  for (const el of focusables()) {
    if (el === cur || (skip && el.parentElement === skip)) continue;
    const b = el.getBoundingClientRect(), bx = b.left + b.width / 2, by = b.top + b.height / 2;
    let main, cross;
    if (dir === 'left') { if (bx >= ax) continue; main = ax - bx; cross = Math.abs(by - ay); }
    else if (dir === 'right') { if (bx <= ax) continue; main = bx - ax; cross = Math.abs(by - ay); }
    else if (dir === 'up') { if (by >= ay - 4) continue; main = ay - by; cross = Math.abs(bx - ax); }
    else { if (by <= ay + 4) continue; main = by - ay; cross = Math.abs(bx - ax); }
    // staying in the same row / column is strongly preferred
    const overlap = (dir === 'left' || dir === 'right') ? (b.bottom > a.top + 6 && b.top < a.bottom - 6) : (b.right > a.left + 6 && b.left < a.right - 6);
    const score = main + cross * (overlap ? 0.3 : 3) + (overlap ? 0 : 400);
    if (score < bestScore) { bestScore = score; best = el; }
  }
  if (best) setFocus(best);
}
function activate() { ensureFocus(); if (cur) { if (window.FX) FX.sound('select'); cur.click(); } }
function back() {
  const o = $('#overlays').lastElementChild;
  if (window.FX) FX.sound('back');
  if (o) { if (o._locked) return; closeOverlay(); return; }
  // going back puts focus on what was picked on that page (not on what was focused on the page left behind)
  if (stack.length > 1) { stack.pop(); if (cur) cur.classList.remove('focus'); cur = null; render(); return; }
  const tab = $('.tab.active'); if (cur !== tab) setFocus(tab);
}
function cycleTab(step) {
  if ($('#overlays').lastElementChild) return;
  const names = ['home', 'favorites', 'systems', 'search', 'emulators', 'settings'].filter(n => !(S && S.kid && (n === 'emulators' || n === 'settings')));
  const base = stack[0].view; const i = (names.indexOf(base) + step + names.length) % names.length;
  if (window.FX) FX.sound('tab');
  go(names[i]);
}

document.addEventListener('keydown', e => {
  if (window.FX && FX.wake()) { e.preventDefault(); return; }
  if (running) return;
  const typing = document.activeElement && document.activeElement.tagName === 'INPUT';
  const map = { ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down' };
  if (map[e.key]) { if (typing && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) return; if (typing) document.activeElement.blur(); move(map[e.key]); e.preventDefault(); }
  else if (e.key === 'Enter') { if (typing) { document.activeElement.blur(); move('down'); } else activate(); e.preventDefault(); }
  else if (e.key === 'Escape' || (e.key === 'Backspace' && !typing)) { if (typing) document.activeElement.blur(); back(); e.preventDefault(); }
  else if (here().view === 'search' && !typing && e.key.length === 1 && !e.ctrlKey && !e.altKey && !$('#overlays').lastElementChild) { const i = $('#view input'); if (i) { i.focus(); } }
  else if (e.key === ' ' && !typing && cur && cur._game && !$('#overlays').lastElementChild) { play(cur._game); e.preventDefault(); }
  else if (e.key === 'f' && !typing) { toggleFav(); }
  else if (e.key === 'r' && !typing && !$('#overlays').lastElementChild && window.FX) { FX.spin(); }
  else if ((e.key === '[' || e.key === ']') && !typing && here().jump && !$('#overlays').lastElementChild) here().jump(e.key === ']' ? 1 : -1);
  else if (e.key === 'PageUp' && !typing) cycleTab(-1);
  else if (e.key === 'PageDown' && !typing) cycleTab(1);
});
document.addEventListener('mousemove', e => { if (window.FX) FX.poke(); });
document.addEventListener('mousedown', e => { if (window.FX && FX.wake()) { e.preventDefault(); e.stopPropagation(); } }, true);
document.addEventListener('mousemove', e => { const el = e.target.closest && e.target.closest('.f'); if (el && el !== cur && !el.classList.contains('info') && scope().contains(el)) setFocus(el, true); });

// controller: read the pad about 60 times a second
const pad = { held: {}, next: {} };
function padPress(name, isDown, action) {
  const now = performance.now();
  if (!isDown) { pad.held[name] = false; return; }
  if (!pad.held[name]) { pad.held[name] = true; pad.next[name] = now + 380; action(); }
  else if (pad.repeat && pad.repeat[name] && now >= pad.next[name]) { pad.next[name] = now + 110; action(); }
}
pad.repeat = { left: 1, right: 1, up: 1, down: 1 };
function pollPad() {
  requestAnimationFrame(pollPad);
  if (running || document.hidden || !document.hasFocus()) { pad.held = {}; pad.blockUntil = performance.now() + 700; return; }
  if (performance.now() < (pad.blockUntil || 0)) return; // ignore presses left over from the game
  const gp = [...navigator.getGamepads()].find(g => g && g.connected);
  if (!gp) return;
  if (gp.buttons.some(b => b && b.pressed) || Math.abs(gp.axes[0]) > 0.6 || Math.abs(gp.axes[1]) > 0.6) setInputMode('pad', gp);
  if (introDone) { if (gp.buttons.some(b => b && b.pressed)) introDone(); return; }
  if (window.FX && (gp.buttons.some(b => b && b.pressed) || Math.abs(gp.axes[0]) > 0.6 || Math.abs(gp.axes[1]) > 0.6)) { if (FX.wake()) { pad.blockUntil = performance.now() + 500; return; } }
  const b = i => gp.buttons[i] && gp.buttons[i].pressed, ax = gp.axes;
  padPress('left', b(14) || ax[0] < -0.6, () => move('left'));
  padPress('right', b(15) || ax[0] > 0.6, () => move('right'));
  padPress('up', b(12) || ax[1] < -0.6, () => move('up'));
  padPress('down', b(13) || ax[1] > 0.6, () => move('down'));
  padPress('a', b(0), activate);
  padPress('b', b(1), back);
  padPress('x', b(2), () => { if (cur && cur._game && cur.isConnected && scope().contains(cur)) play(cur._game); });
  padPress('y', b(3), toggleFav);
  padPress('lt', b(6), () => { if (here().jump && !$('#overlays').lastElementChild) here().jump(-1); });
  padPress('rt', b(7), () => { if (here().jump && !$('#overlays').lastElementChild) here().jump(1); });
  padPress('lb', b(4), () => cycleTab(-1));
  padPress('rb', b(5), () => cycleTab(1));
  padPress('view', b(8) && !b(9), () => { if (!$('#overlays').lastElementChild && window.FX) FX.spin(); });
}
requestAnimationFrame(pollPad);

// ---------- which input device is in use ----------
// The launcher works with a controller, with keyboard and mouse, or both at once.
// It watches which one you touched last and shows the matching button names.
const input = { mode: 'kbm', pad: 'xbox', padName: '' };
const PAD_LABELS = {
  xbox:     { a: 'A', b: 'B', x: 'X', y: 'Y', jump: 'LT / RT', tabs: 'LB / RB', quit: 'View + Menu', name: 'Xbox controller' },
  ps:       { a: '✕', b: '○', x: '□', y: '△', jump: 'L2 / R2', tabs: 'L1 / R1', quit: 'Share + Options', name: 'PlayStation controller' },
  nintendo: { a: 'B', b: 'A', x: 'Y', y: 'X', jump: 'ZL / ZR', tabs: 'L / R', quit: 'Minus + Plus', name: 'Switch controller' },
};
const KBM_LABELS = { a: 'Enter', b: 'Esc', x: 'Space', y: 'F', jump: '[  ]', tabs: 'PgUp / PgDn', quit: 'hold Esc', name: 'Keyboard and mouse' };
const labels = () => input.mode === 'pad' ? PAD_LABELS[input.pad] : KBM_LABELS;
function padKind(id) { id = (id || '').toLowerCase(); return /054c|dualsense|dualshock|playstation|ps[345] |wireless controller/.test(id) ? 'ps' : /057e|nintendo|switch|joy-con/.test(id) ? 'nintendo' : 'xbox'; }
function connectedPad() { try { return [...navigator.getGamepads()].find(g => g && g.connected) || null; } catch (e) { return null; } }
function setInputMode(mode, gp) {
  const kind = gp ? padKind(gp.id) : input.pad;
  if (mode === input.mode && kind === input.pad) return;
  input.mode = mode; input.pad = kind;
  document.body.classList.toggle('mode-pad', mode === 'pad'); document.body.classList.toggle('mode-kbm', mode !== 'pad');
  const pill = $('#input-pill'); if (pill) pill.textContent = labels().name;
  drawHints();
}
// Start in controller mode if one is already plugged in, otherwise keyboard and mouse.
window.addEventListener('gamepadconnected', e => { setInputMode('pad', e.gamepad); });
window.addEventListener('gamepaddisconnected', () => { if (!connectedPad()) setInputMode('kbm'); });
// The program itself watches for controllers being plugged in or unplugged and reports it
// here, so the screen reacts straight away, before any button has been pressed.
let knownPad;
function padReport(p) {
  p = p || '';
  if (p === knownPad) return;
  const first = knownPad === undefined; knownPad = p;
  if (!p) { if (!first) { setInputMode('kbm'); toast('Controller unplugged. Using keyboard and mouse.'); } return; }
  const kind = p.startsWith('xinput') ? 'xbox' : /dualsense|ps[345]|dualshock/i.test(p) ? 'ps' : /nintendo|switch/i.test(p) ? 'nintendo' : 'xbox';
  setInputMode('pad', { id: kind === 'ps' ? '054c' : kind === 'nintendo' ? '057e' : 'xinput' });
  if (!first) toast((p === 'other' ? 'Controller' : PAD_LABELS[kind].name) + ' connected');
}
window.addEventListener('keydown', () => setInputMode('kbm'), true);
let lastMouse = [0, 0];
window.addEventListener('mousemove', e => { if (Math.abs(e.screenX - lastMouse[0]) + Math.abs(e.screenY - lastMouse[1]) > 12) { lastMouse = [e.screenX, e.screenY]; setInputMode('kbm'); } }, true);
window.addEventListener('mousedown', () => setInputMode('kbm'), true);

function drawHints() {
  const hints = [], L = labels();
  const add = (k, t) => hints.push(h('span', { class: 'hint' }, h('b', {}, k), t));
  const overlay = $('#overlays').lastElementChild;
  add(L.a, input.mode === 'pad' ? 'Select' : 'Select (or click)');
  if (overlay ? !overlay._locked : true) add(L.b, 'Back');
  if (!overlay && cur && cur._game) { add(L.x, 'Play now'); add(L.y, cur._game.fav ? 'Unfavorite' : 'Favorite'); }
  if (!overlay && here().view === 'system') add(L.jump, 'Jump by letter');
  if (!overlay) add(L.tabs, 'Switch tab');
  if (!overlay) add(input.mode === 'pad' ? (input.pad === 'ps' ? 'Share' : input.pad === 'nintendo' ? 'Minus' : 'View') : 'R', 'Spin');
  $('#hints').replaceChildren(...hints);
}

// What every control does, for both kinds of player.
function openControls() {
  const row = (what, kbm, pad) => h('div', { class: 'item f info', style: 'padding:7px 18px' }, h('div', { class: 'grow t' }, what), h('span', { class: 'chip', style: 'min-width:150px;text-align:center' }, kbm), h('span', { class: 'chip', style: 'min-width:150px;text-align:center' }, pad));
  const P = PAD_LABELS[input.pad];
  openOverlay(h('div', { class: 'sheet', style: 'width:min(860px,100%)' }, h('div', { class: 'body', style: 'display:flex;flex-direction:column;gap:12px' },
    h('h1', { style: 'font-size:30px' }, 'Controls'),
    h('p', { class: 'dim', style: 'margin:0' }, 'Use whichever you like, and switch any time. The launcher notices which one you touched last. Right now: ' + labels().name + '.'),
    h('div', { class: 'item', style: 'background:none;border:0;padding:0 18px' }, h('div', { class: 'grow' }), h('span', { class: 'dim', style: 'min-width:150px;text-align:center;font-size:13px' }, 'Keyboard and mouse'), h('span', { class: 'dim', style: 'min-width:150px;text-align:center;font-size:13px' }, P.name)),
    h('div', { class: 'list', style: 'gap:6px' },
      row('Move around', 'Arrow keys, or point', 'D-pad or left stick'),
      row('Select', 'Enter, or click', P.a),
      row('Back', 'Esc', P.b),
      row('Play the highlighted game now', 'Space', P.x),
      row('Favorite', 'F', P.y),
      row('Switch tab', 'PgUp / PgDn, or click', P.tabs),
      row('Jump to next letter (in a system)', '[  and  ]', P.jump),
      row('Scroll up and down', 'Mouse wheel', 'Just keep moving'),
      row('Scroll a shelf sideways', 'Drag, ‹ › arrows, Shift+wheel', 'Left / right'),
      row('Search', 'Just start typing', 'On-screen keys'),
      row('Leave a game', 'Hold Esc for one second', 'Hold ' + P.quit + ' for one second'),
      row('Use the controller as a mouse (in games and emulator menus)', '–', 'Click both sticks together')),
    h('p', { class: 'dim', style: 'margin:0;font-size:13.5px' }, 'Controller as a mouse: while a game is open, click both sticks in together (you hear two rising beeps). The left stick then moves the pointer, ' + P.a + ' clicks, ' + P.b + ' right-clicks, the right stick scrolls, the D-pad works as arrow keys, ' + P.x + ' is Enter and ' + P.y + ' is Esc. Click both sticks again to switch it off.'),
    h('div', { class: 'btns' }, h('button', { class: 'btn f', 'data-first': true, onclick: () => closeOverlay() }, 'Done')))));
}

// ---------- backdrop ----------
let bdOn = 'a', bdUrl = null, bdTimer = 0;
function backdrop(url) {
  if (url === bdUrl) return; bdUrl = url;
  clearTimeout(bdTimer);
  bdTimer = setTimeout(() => {
    const next = bdOn === 'a' ? 'b' : 'a';
    const el = $('#bd-' + next), old = $('#bd-' + bdOn);
    if (url) { el.style.backgroundImage = `url("${url}")`; el.classList.add('on'); }
    old.classList.remove('on'); bdOn = next;
  }, 140);
}

// ---------- video previews ----------
// Resting on a game for a moment plays its preview video (with sound) in the title area.
// Everything goes silent the instant a game starts, and picks up again when you are back.
const pv = { timer: 0, el: null };
let launching = false;        // true from the moment Play is pressed until the game has closed
const mustBeQuiet = () => launching || !!running || document.hidden || !!introDone;
// safety net: whatever tries to start a video while a game is on gets paused immediately
document.addEventListener('play', e => { if (mustBeQuiet() && e.target.pause) e.target.pause(); }, true);
function stopPreview() { clearTimeout(pv.timer); if (pv.el) { pv.el.pause(); pv.el.remove(); pv.el = null; } }
function startPreview(g, heroEl) {
  stopPreview();
  if (!g || !g.video || mustBeQuiet() || $('#overlays').lastElementChild) return;
  pv.timer = setTimeout(() => {
    if (mustBeQuiet() || !heroEl.isConnected) return;
    const v = h('video', { class: 'preview', src: media(g.video), loop: true, playsinline: true });
    v.volume = 0.35;
    v.addEventListener('playing', () => v.classList.add('on'));
    v.addEventListener('error', () => { if (pv.el === v) stopPreview(); });
    heroEl.append(v); pv.el = v;
    v.play().catch(() => {});
  }, 900);
}
let introStopper = null;        // stops your own intro.mp3 if it is still playing
function silence() { stopPreview(); document.querySelectorAll('video').forEach(v => v.pause()); if (introStopper) { introStopper(); introStopper = null; } }
function resumeSound() {
  if (mustBeQuiet()) return;
  const o = $('#overlays').lastElementChild;
  if (o) { o.querySelectorAll('video').forEach(v => v.play().catch(() => {})); return; }
  if (cur && cur._game && cur._onFocus) cur._onFocus();
}
document.addEventListener('visibilitychange', () => { if (document.hidden) silence(); else { pollStatus(); resumeSound(); } });

// ---------- building blocks ----------
function gameCard(g, opts = {}) {
  const sys = sysById(g.system);
  const img = media(g.image);
  const card = h('button', { class: 'card f', 'data-key': 'g:' + g.id, _game: g, style: `--h:${hue(sys)}`,
    onclick: () => openGame(g) },
    img ? [h('div', { class: 'blur', style: `background-image:url("${img}")` }), h('img', { src: img, loading: 'lazy', alt: '' })]
        : h('div', { class: 'noart' }, g.name),
    opts.badge && sys ? h('span', { class: 'sysbadge' }, sys.short) : null,
    g.fav ? h('span', { class: 'fav' }, '★') : null,
    window.FX ? FX.badges(g) : null,
    window.KV2 ? KV2.stamp(g) : null,
    img ? h('div', { class: 'label' }, g.name) : null);
  card._onFocus = () => { backdrop(img); if (opts.hero) opts.hero(g); };
  return card;
}
function sysTile(s) {
  const t = h('button', { class: 'sys f' + (s.count ? '' : ' empty') + (s.logo ? ' has-logo' : ''), 'data-key': 's:' + s.id, style: `--h:${hue(s)}`, onclick: () => go('system', { id: s.id }) },
    s.logo ? h('img', { class: 'sys-logo', src: sysArtUrl(s, 'logo'), alt: s.name, loading: 'lazy' }) : null,
    h('div', { class: 'short' }, s.short), h('div', { class: 'full' }, s.name),
    h('div', { class: 'count' }, s.count ? s.count + (s.count === 1 ? ' game' : ' games') : 'No games yet'),
    h('div', { class: 'yr' }, s.year ? String(s.year) : ''));
  t._onFocus = () => backdrop(null);
  return t;
}
function heroBlock() {
  const el = h('div', { class: 'hero sticky' });
  el.show = g => {
    const sys = sysById(g.system);
    el.replaceChildren(
      h('div', { class: 'eyebrow' }, sys ? sys.name : ''),
      h('h1', {}, g.name),
      h('div', { class: 'meta' },
        g.year && h('span', { class: 'chip' }, g.year), g.genre && h('span', { class: 'chip' }, g.genre),
        g.developer && h('span', { class: 'chip' }, g.developer), g.players && h('span', { class: 'chip' }, g.players + ' players'),
        g.plays ? h('span', { class: 'chip' }, 'Played ' + playtime(g.seconds)) : null),
      h('p', { class: 'desc' }, g.desc || ''));
    startPreview(g, el);
  };
  return el;
}

// ---------- the "System tiles" home screen ----------
// A row of square tiles, one per system. Under it: what that system is, a preview
// video, and its games. Logos and backdrops are shown only if the computer already
// has them (see sysart.go); otherwise the tile carries the system's name.
const HANDHELDS = new Set(['gb', 'gbc', 'gba', 'nds', '3ds', 'virtualboy', 'pokemini', 'gamegear', 'psp', 'psvita', 'ngp', 'ngpc', 'lynx', 'wswan', 'wswanc', 'supervision', 'gw', 'megaduck', 'arduboy', 'lcdgames', 'switch']);
const COMPUTERS = new Set(['PC', 'Commodore', 'Sinclair', 'Amstrad', 'Apple', 'Acorn', 'Sharp', 'Thomson', 'Spectravideo', 'Microsoft / ASCII', 'Enterprise Computers', 'Elektronika']);
const ARCADES = new Set(['Arcade', 'CAVE', 'Capcom', 'Gaelco', 'Sammy']);
function sysKind(s) {
  if (HANDHELDS.has(s.id)) return s.id === 'switch' ? 'Hybrid console' : 'Portable console';
  if (ARCADES.has(s.maker) || ['neogeo', 'model2', 'model3', 'naomi', 'naomi2', 'atomiswave', 'segastv', 'cps1', 'cps2', 'cps3'].includes(s.id)) return 'Arcade';
  if (s.maker === 'Ports' || s.maker === 'Fantasy Console' || s.maker === 'Lexaloffle' || s.maker === 'Nesbox') return 'Game engine';
  if (COMPUTERS.has(s.maker) || ['atarist', 'atari800', 'x68000', 'pc98', 'pc88', 'msx'].includes(s.id)) return 'Computer';
  return 'Console';
}
const SYS_ABOUT = {
  nes: 'The 8-bit console that brought home gaming back to life in the 1980s, with a simple two-button pad and a huge library of platformers and adventures.',
  snes: 'Nintendo\'s 16-bit console, loved for its colourful graphics, rich sound and some of the most admired role-playing and platform games ever made.',
  n64: 'A 64-bit console that helped define 3D gaming, with an analog stick and four controller ports built in for multiplayer.',
  gamecube: 'A compact, powerful cube that plays small optical discs, known for its sturdy controller and strong multiplayer games.',
  wii: 'The motion-control console that got whole families playing, using a remote you point and swing.',
  wiiu: 'A home console with a touchscreen built into its controller, letting you play on the TV or on the pad.',
  switch: 'A console you can play on the TV or carry with you, with controllers that slide off the sides.',
  gb: 'The pocket-sized handheld with a green-tinted screen that made portable gaming a worldwide habit.',
  gbc: 'The colour follow-up to the original handheld, still able to play the older black-and-white games.',
  gba: 'A 32-bit handheld with a wide screen, bringing 16-bit style games and better sound to your pocket.',
  nds: 'A folding handheld with two screens, one of them a touchscreen, and a built-in microphone.',
  '3ds': 'A two-screen handheld that shows 3D pictures without glasses.',
  mastersystem: 'Sega\'s 8-bit console, especially popular in Europe and Brazil, with sharp colourful graphics for its time.',
  megadrive: 'Sega\'s 16-bit console, famous for fast action, arcade conversions and a punchy sound chip.',
  segacd: 'A CD add-on for Sega\'s 16-bit console, adding video clips, CD music and bigger games.',
  sega32x: 'An add-on that plugged into Sega\'s 16-bit console to give it 32-bit power.',
  gamegear: 'Sega\'s colour handheld with a backlit screen, close in power to its 8-bit home console.',
  saturn: 'Sega\'s 32-bit console, a favourite for 2D fighters, shooters and arcade conversions.',
  dreamcast: 'Sega\'s last console, ahead of its time with a built-in modem and arcade-quality 3D.',
  psx: 'Sony\'s first console, which made CD-based 3D gaming mainstream in the 1990s.',
  ps2: 'One of the best-selling consoles ever, with an enormous library and a built-in DVD player.',
  ps3: 'Sony\'s third console, with high-definition graphics and a Blu-ray drive.',
  psp: 'A powerful handheld with a wide screen that played games from small optical discs.',
  psvita: 'A handheld with a bright touchscreen, twin sticks and a touch panel on the back.',
  xbox: 'Microsoft\'s first console, built like a PC with a hard drive and a network port as standard.',
  xbox360: 'Microsoft\'s second console, which made online play and downloadable games part of everyday gaming.',
  mame: 'Thousands of arcade machines from across the decades, preserved so they can still be played.',
  fbneo: 'A fast arcade collection focused on the classic coin-op boards of the 1980s and 1990s.',
  neogeo: 'The arcade board that was also sold as a luxury home console, known for big sprites and fighting games.',
  pcengine: 'A tiny console with surprisingly strong graphics, hugely popular in Japan for its shooters.',
  atari2600: 'The wood-panelled console that put interchangeable game cartridges into millions of homes.',
  atari7800: 'Atari\'s later console, able to move many more objects on screen and still play older cartridges.',
  lynx: 'The first handheld with a colour screen, and one that could be flipped for left-handed play.',
  jaguar: 'Atari\'s last console, sold on its 64-bit power.',
  colecovision: 'An early console that brought close-to-arcade versions of coin-op hits home.',
  intellivision: 'An early console with a disc-shaped controller and number keypad, known for its sports and strategy games.',
  '3do': 'A CD-based console of the early 1990s built by several manufacturers to one shared design.',
  dos: 'Games from the era of PCs that started at a text prompt, from adventures to early 3D shooters.',
  scummvm: 'A way to play classic point-and-click adventure games on a modern computer.',
  c64: 'The best-selling home computer of the 1980s, with a legendary sound chip.',
  amiga500: 'A home computer famous for its graphics, music and a deep library of European games.',
  msx: 'A shared home-computer design made by many companies, big in Japan and parts of Europe.',
  zxspectrum: 'A small British home computer with rubber keys that started many game developers\' careers.',
  amstradcpc: 'A home computer sold with its own monitor, popular in Britain, France and Spain.',
  x68000: 'A powerful Japanese home computer known for near-perfect arcade conversions.',
  pico8: 'A make-believe tiny console with strict limits, used for small, charming homemade games.',
};
function sysArtUrl(s, kind) { return window.KVE.sysart(s, kind); }
function homeTiles(root, withGames) {
  const groups = [];
  if (S.recent.length) groups.push({ id: '@recent', short: 'Recent', name: 'Jump back in', count: S.recent.length, games: S.recent, badge: true, about: 'The games you played most recently, newest first.' });
  if (S.favorites.length) groups.push({ id: '@fav', short: '★', name: 'Favorites', count: S.favorites.length, games: S.favorites, badge: true, about: 'The games you starred. Press the Favorite button on any game to add it here.' });
  for (const s of withGames) groups.push({ id: s.id, short: s.short, name: s.name, count: s.count, sys: s });
  const top = h('div', { class: 'tiles-top' }), tiles = h('div', { class: 'row tiles' });
  const hero = heroBlock(); hero.classList.remove('sticky'); hero.classList.add('tiles-info');
  const title = h('h2', {}, ''), row = h('div', { class: 'row' });
  let shown = null, timer = 0, inRow = false;
  const describe = g => {
    const s = g.sys, opt = s && s.options[s.selected];
    top.replaceChildren(h('span', { class: 'tiles-crown' }, '♛'), h('span', {}, s && s.most ? 'Most played: ' + s.most : g.count + (g.count === 1 ? ' game ready to play' : ' games ready to play')));
    stopPreview();
    hero.replaceChildren(...[
      s && s.console ? h('img', { class: 'tiles-console', src: sysArtUrl(s, 'console'), alt: '' }) : null,
      h('div', { class: 'eyebrow' }, s ? [sysKind(s), s.year, s.maker].filter(Boolean).join(' • ') : 'Your games'),
      h('h1', {}, g.name),
      h('div', { class: 'meta' }, h('span', { class: 'chip' }, g.count + (g.count === 1 ? ' game' : ' games')),
        opt ? h('span', { class: 'chip ' + (opt.installed ? 'ok' : 'warn') }, opt.label + (opt.installed ? ' · ready' : opt.downloadable ? ' · downloads on first play' : ' · not installed')) : null),
      h('p', { class: 'desc' }, g.about || (s && SYS_ABOUT[s.id]) || (s ? `${s.name}${s.year ? ', first released in ' + s.year : ''}${s.maker && s.maker !== 'Various' ? ' by ' + s.maker : ''}.` : ''))].filter(Boolean));
    backdrop(s && s.art ? sysArtUrl(s, 'bg') : null);
  };
  const fill = (g, then) => {
    if (shown === g.id) { describe(g); if (then) then(); return; }
    shown = g.id; wheelPick = g.id; describe(g);
    [...tiles.children].forEach(t => t.classList.toggle('picked', t._group === g));
    title.textContent = g.sys ? 'Games' : g.name;
    const put = games => {
      if (shown !== g.id) return;
      const cards = games.slice(0, 40).map(x => gameCard(x, { hero: hero.show, badge: g.badge }));
      cards.forEach(c => { const f = c._onFocus; c._onFocus = () => { inRow = true; f(); }; });
      if (g.sys && g.count > 40) cards.push(h('button', { class: 'sys f', style: `--h:${hue(g.sys)}`, onclick: () => go('system', { id: g.id }) }, h('div', { class: 'short' }, 'See all'), h('div', { class: 'full' }, g.count + ' games')));
      row.replaceChildren(...cards); row.scrollLeft = 0;
      if (then) then();
    };
    if (g.games) put(g.games); else loadGames(g.id, 41).then(put);
  };
  for (const g of groups) {
    const s = g.sys;
    const t = h('button', { class: 'tile f' + (s && s.logo ? ' has-logo' : ''), 'data-key': 't:' + g.id, _group: g, style: `--h:${s ? hue(s) : 42}`, onclick: () => s ? go('system', { id: g.id }) : setFocus(row.firstElementChild) },
      s && s.logo ? h('img', { src: sysArtUrl(s, 'logo'), alt: g.name, loading: 'lazy' }) : h('span', { class: 'tile-name' }, g.short));
    t._onFocus = () => {
      if (inRow && g.id !== shown) { inRow = false; const mine = [...tiles.children].find(x => x._group.id === shown); if (mine) { setFocus(mine); return; } }
      const back = inRow; inRow = false; clearTimeout(timer);
      if (back) describe(g); else timer = setTimeout(() => fill(g), 120);
    };
    tiles.append(t);
  }
  root.append(h('div', { class: 'section tiles-head' }, top, tiles), hero, h('div', { class: 'section' }, title, row));
  const start = groups.find(g => g.id === wheelPick) || groups[0];
  if (start) fill(start, restoreFocus);
}

// The "System wheel" home screen: a row of big system cards, and underneath it the
// games of whichever card you are on.
let wheelPick = null;
function homeWheel(root, withGames) {
  const hero = heroBlock(); root.append(hero);
  const groups = [];
  if (S.recent.length) groups.push({ id: '@recent', short: 'Jump back in', name: 'Games you played lately', count: S.recent.length, games: S.recent, badge: true });
  if (S.favorites.length) groups.push({ id: '@fav', short: 'Favorites', name: 'Games you starred', count: S.favorites.length, games: S.favorites, badge: true });
  for (const s of withGames) groups.push({ id: s.id, short: s.short, name: s.name, count: s.count, year: s.year, sys: s });
  const wheel = h('div', { class: 'row wheel' }), title = h('h2', {}, ''), row = h('div', { class: 'row' });
  let shown = null, timer = 0, inRow = false;
  const fill = (g, then) => {
    if (shown === g.id) { if (then) then(); return; }
    shown = g.id; wheelPick = g.id;
    [...wheel.children].forEach(t => t.classList.toggle('picked', t._group === g));
    title.textContent = `${g.name} · ${g.count}`;
    const put = games => {
      if (shown !== g.id) return;
      const cards = games.slice(0, 40).map(x => gameCard(x, { hero: hero.show, badge: g.badge }));
      cards.forEach(c => { const f = c._onFocus; c._onFocus = () => { inRow = true; f(); }; });
      if (g.sys && g.count > 40) cards.push(h('button', { class: 'sys f', style: `--h:${hue(g.sys)}`, onclick: () => go('system', { id: g.id }) }, h('div', { class: 'short' }, 'See all'), h('div', { class: 'full' }, g.count + ' games')));
      row.replaceChildren(...cards); row.scrollLeft = 0;
      if (games[0] && !(cur && cur._game)) hero.show(games[0]);
      if (then) then();
    };
    if (g.games) put(g.games); else loadGames(g.id, 41).then(put);
  };
  for (const g of groups) {
    const t = h('button', { class: 'sys f' + (g.sys && g.sys.logo ? ' has-logo' : ''), 'data-key': 'w:' + g.id, _group: g, style: `--h:${g.sys ? hue(g.sys) : 42}`, onclick: () => g.sys ? go('system', { id: g.id }) : setFocus(row.firstElementChild) },
      g.sys && g.sys.logo ? h('img', { class: 'sys-logo', src: sysArtUrl(g.sys, 'logo'), alt: g.name, loading: 'lazy' }) : null,
      h('div', { class: 'short' }, g.short), h('div', { class: 'full' }, g.name),
      h('div', { class: 'count' }, g.count + (g.count === 1 ? ' game' : ' games')), h('div', { class: 'yr' }, g.year ? String(g.year) : ''));
    t._onFocus = () => {
      // coming back up from the games: return to the system those games belong to
      if (inRow && g.id !== shown) { inRow = false; const mine = [...wheel.children].find(x => x._group.id === shown); if (mine) { setFocus(mine); return; } }
      inRow = false; backdrop(null); clearTimeout(timer); timer = setTimeout(() => fill(g), 140);
    };
    wheel.append(t);
  }
  root.append(h('div', { class: 'section' }, h('h2', {}, 'Pick a system'), wheel), h('div', { class: 'section' }, title, row));
  const start = groups.find(g => g.id === wheelPick) || groups[0];
  if (start) fill(start, restoreFocus);
}

// ---------- views ----------
const views = {
  home(root) {
    const withGames = S.systems.filter(s => s.count);
    if (!S.total && (S.scanning || status.scanning)) {
      root.append(h('div', { class: 'section' }, h('div', { class: 'empty-state panel' },
        h('h3', {}, 'Looking through your game folders…'),
        h('p', {}, 'This only takes a while the first time. After that your library appears straight away.'),
        h('div', { class: 'bar busy', style: 'max-width:420px;margin:22px auto 0' }, h('i', {})))));
      return;
    }
    if (!S.total) {
      root.append(h('div', { class: 'section' }, h('div', { class: 'empty-state panel' },
        h('h3', {}, 'No games found yet'),
        h('p', {}, 'Put your own game files into the system folders inside ', h('code', {}, (S.settings.romRoots || [])[0] || 'your games folder'), ', then rescan.'),
        h('div', { class: 'btns', style: 'justify-content:center;margin-top:18px' },
          h('button', { class: 'btn primary f', 'data-first': true, onclick: rescan }, 'Rescan games'),
          h('button', { class: 'btn f', onclick: () => go('settings') }, 'Choose folders')))));
      return;
    }
    if (window.KV2 && KV2.home(root, withGames)) return;
    if (currentLook().layout === 'wheel') return homeWheel(root, withGames);
    if (currentLook().layout === 'tiles') return homeTiles(root, withGames);
    const hero = heroBlock(); root.append(hero);
    const first = S.recent[0] || S.daily || S.favorites[0];
    const section = (title, cards) => root.append(h('div', { class: 'section' }, h('h2', {}, title), h('div', { class: 'row' }, cards)));
    if (S.recent.length) section('Continue playing', S.recent.slice(0, 10).map(g => gameCard(g, { badge: true, hero: hero.show })));
    if (window.KV2) KV2.shelves(root, hero, (k, el) => root.append(el));
    if (S.daily && window.FX) root.append(FX.dailyBlock(S.daily, hero.show));
    if (S.favorites.length) section('Favorites', S.favorites.map(g => gameCard(g, { badge: true, hero: hero.show })));
    if ((S.mostPlayed || []).length) section('Your most played', S.mostPlayed.map(g => { const c = gameCard(g, { badge: true, hero: hero.show }); c.append(h('span', { class: 'playtime' }, playtime(g.seconds))); return c; }));
    section('Your systems', withGames.map(sysTile));
    for (const c of (S.myCollections || [])) if (c.games.length) section('★ ' + c.name + ' · ' + c.count, c.games.map(g => gameCard(g, { badge: true, hero: hero.show })));
    for (const c of (S.collections || [])) section(c.name + ' · ' + c.games.length, c.games.map(g => gameCard(g, { badge: true, hero: hero.show })));
    // one shelf per system, filled in as the game lists arrive
    let heroSet = !!first; if (first) hero.show(first);
    for (const s of withGames) {
      const row = h('div', { class: 'row' });
      root.append(h('div', { class: 'section' }, h('h2', {}, `${s.name} · ${s.count}`), row));
      loadGames(s.id, 25).then(games => {
        const cards = games.slice(0, 24).map(g => gameCard(g, { hero: hero.show }));
        if (s.count > 24) cards.push(h('button', { class: 'sys f', style: `--h:${hue(s)}`, onclick: () => go('system', { id: s.id }) }, h('div', { class: 'short' }, 'See all'), h('div', { class: 'full' }, s.count + ' games')));
        row.replaceChildren(...cards);
        if (!heroSet && games[0]) { heroSet = true; hero.show(games[0]); }
        restoreFocus();
      });
    }
  },
  systems(root) {
    const mine = S.systems.filter(s => s.count), rest = S.systems.filter(s => !s.count);
    root.append(h('div', { class: 'section' }, h('h1', {}, 'Systems'), h('p', { class: 'dim' }, `${S.systems.length} systems supported · ${mine.length} with games · ${S.total} games`)));
    if (mine.length) root.append(h('div', { class: 'section' }, h('h2', {}, 'With games'), h('div', { class: 'grid systems' }, mine.map(sysTile))));
    root.append(h('div', { class: 'section' }, h('h2', {}, 'Ready when you add games'), h('div', { class: 'grid systems' }, rest.map(sysTile))));
  },
  system(root, p) {
    const s = sysById(p.id); if (!s) { stack = [{ view: 'home' }]; return views.home(root); }
    const opt = s.options[s.selected];
    if (window.FX) FX.systemColors(root, s);
    const hero = heroBlock();
    hero.replaceChildren(h('div', { class: 'eyebrow' }, s.year ? `${s.maker} · ${s.year}` : s.maker), h('h1', {}, s.name),
      h('div', { class: 'meta' }, h('span', { class: 'chip' }, s.count + ' games'),
        opt ? h('span', { class: 'chip ' + (opt.installed ? 'ok' : 'warn') }, opt.label + (opt.installed ? ' · ready' : opt.downloadable ? ' · downloads on first play' : ' · not installed')) : null,
        (s.bios || {}).status === 'missing' ? h('span', { class: 'chip warn' }, 'Needs a system file') : null),
      h('p', { class: 'desc' }, ''));
    root.append(hero);
    const grid = h('div', { class: 'grid' });
    root.append(h('div', { class: 'section', style: 'margin-top:14px' }, h('div', { class: 'btns' },
      h('button', { class: 'btn small f', 'data-key': 'sysopt', onclick: () => openTune('sys:' + s.id) }, 'System options'),
      h('button', { class: 'btn small f', 'data-key': 'syscov', onclick: () => findCovers(s.id) }, 'Find box art'),
      h('button', { class: 'btn small f', 'data-key': 'sysspin', onclick: () => window.FX && FX.spin(s.id) }, '🎰 Spin the wheel'),
      window.KV2 ? KV2.sortButtons(s, () => render(true)) : null,
      (s.bios || {}).status === 'missing' ? h('button', { class: 'btn small f', 'data-key': 'sysbios', onclick: () => go('bios', { focus: s.id }) }, 'System files') : null)),
      h('div', { class: 'section', style: 'margin-top:10px' }, grid));
    loadGames(s.id).then(all => {
      const games = window.KV2 ? KV2.sortFilter(s, all) : all;
      if (!grid.isConnected) return;   // the list arrived after you already left this page
      if (!games.length) {
        grid.replaceWith(h('div', { class: 'empty-state panel' }, h('h3', {}, 'No ' + s.short + ' games yet'),
          h('p', {}, 'Add your own game files to a folder named ', h('code', {}, s.folders[0]), ' inside your games folder, then rescan.'),
          h('p', { class: 'dim' }, 'Recognised file types: ' + (s.ext.join('  ') || 'game folders')),
          h('div', { class: 'btns', style: 'justify-content:center;margin-top:14px' }, h('button', { class: 'btn primary f', 'data-first': true, onclick: rescan }, 'Rescan games'))));
        ensureFocus(); return;
      }
      // Big systems are drawn a few hundred games at a time, with more added as you move down.
      const CHUNK = 240; let shown = 0;
      const addMore = upTo => { const end = Math.min(games.length, Math.max(shown + CHUNK, upTo || 0)); const frag = document.createDocumentFragment();
        for (; shown < end; shown++) { const card = gameCard(games[shown], { hero: hero.show }); const at = shown; card._nearEnd = () => { if (at > shown - 40) addMore(); }; frag.append(card); }
        grid.append(frag); };
      grid.replaceChildren();
      const wantId = (wantKey || '').startsWith('g:') ? wantKey.slice(2) : null;
      const wantIdx = wantId ? games.findIndex(g => g.id === wantId) : -1;
      addMore(wantIdx >= 0 ? wantIdx + 60 : 0);
      p.jump = step => {   // jump to the next / previous first letter
        const i = cur && cur._game ? games.findIndex(g => g.id === cur._game.id) : 0; if (i < 0) return;
        const letter = g => { const c = (g.name[0] || '#').toUpperCase(); return c >= 'A' && c <= 'Z' ? c : '#'; };
        const here = letter(games[i]); let k = i;
        if (step > 0) { while (k < games.length && letter(games[k]) === here) k++; if (k >= games.length) k = 0; }
        else { while (k > 0 && letter(games[k]) === here) k--; const l = letter(games[k]); while (k > 0 && letter(games[k - 1]) === l) k--; }
        if (k >= shown) addMore(k + 60);
        setFocus(grid.children[k], true); grid.children[k].scrollIntoView({ block: 'center' }); toast(letter(games[k]) === '#' ? '0–9' : letter(games[k]));
      };
      root.onscroll = () => { if (shown < games.length && root.scrollTop + root.clientHeight > root.scrollHeight - 900) addMore(); };
      // focus only moves to the list if no window (like System options) was opened meanwhile
      if (!restoreFocus() && scope() === document.body) setFocus(grid.firstElementChild, true);
    }).catch(() => { if (grid.isConnected) { toast('Could not load the games for ' + s.short + '. Try rescanning.'); ensureFocus(); } });
  },
  favorites(root) {
    const list = S.favorites || [];
    const sec = h('div', { class: 'section' }, h('h1', {}, 'Favorites'));
    if (!list.length) {
      sec.append(h('p', { class: 'dim', style: 'margin-top:10px;max-width:760px' }, 'No favorites yet. Highlight any game and press ' + labels().y + ' (or open it and choose ☆ Favorite) to add it here.'));
      root.append(sec);
      return;
    }
    sec.append(h('p', { class: 'dim' }, list.length + (list.length === 1 ? ' game you starred.' : ' games you starred.') + ' Press ' + labels().y + ' on a game to take it off the list.'));
    root.append(sec, h('div', { class: 'section' }, h('div', { class: 'grid' }, list.map(g => gameCard(g, { badge: true })))));
  },
  search(root, p) {
    const results = h('div', { class: 'grid' });
    const input = h('input', { type: 'text', placeholder: 'Search every system…', value: p.q || '', spellcheck: 'false',
      oninput: () => { p.q = input.value; run(); } });
    let timer = 0, asked = 0;
    const run = () => { clearTimeout(timer); timer = setTimeout(async () => {
      const mine = ++asked;   // only the newest search is shown, even if an older answer arrives later
      let list;
      try { list = p.q ? await api('/api/search?q=' + encodeURIComponent(p.q)) : []; } catch (e) { list = []; }
      if (mine !== asked) return;
      if (!Array.isArray(list)) list = [];
      const extra = window.KV2 ? KV2.searchExtras(p.q) : [];
      results.replaceChildren(...extra, ...(list.length ? list.map(g => gameCard(g, { badge: true })) : extra.length ? [] : [h('p', { class: 'dim' }, p.q ? 'Nothing matches “' + p.q + '”.' : 'Type or use the keys below.')]));
    }, 160); };
    const type = ch => { p.q = ch === '⌫' ? (p.q || '').slice(0, -1) : ch === 'clear' ? '' : (p.q || '') + ch; input.value = p.q; run(); };
    const keys = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'.split('').map((c, i) => h('button', { class: 'key f', 'data-key': 'k:' + c, 'data-first': i === 0 ? true : null, onclick: () => type(c.toLowerCase()) }, c));
    keys.push(h('button', { class: 'key f', onclick: () => type(' ') }, '␣'), h('button', { class: 'key f', onclick: () => type('⌫') }, '⌫'), h('button', { class: 'key f', onclick: () => type('clear') }, 'Clear'));
    root.append(h('div', { class: 'section' }, h('h1', {}, 'Search'), h('div', { class: 'searchbox', style: 'margin-top:16px' }, input), h('div', { class: 'keys' }, keys)),
      h('div', { class: 'section' }, results));
    run();
  },
  emulators(root) {
    root.append(h('div', { class: 'section' }, h('h1', {}, 'Emulators'),
      h('p', { class: 'dim', style: 'max-width:820px' }, 'These are separate, free programs made by their own teams. This launcher does not include them: it fetches each one from its official download page when you ask, and saves it in ', h('code', {}, S.settings.emuDir), '.')));
    const list = h('div', { class: 'list' });
    for (const e of S.emulators) {
      const job = (status.jobs || []).find(j => j.key === e.id || j.key.startsWith(e.id + ':'));
      let action;
      if (job && job.stage !== 'done' && job.stage !== 'error') action = h('span', { class: 'chip' }, jobText(job));
      else if (e.installed && e.downloadable) action = h('div', { class: 'btns', style: 'gap:8px;flex-wrap:nowrap' }, h('span', { class: 'chip ok' }, 'Installed'),
        h('button', { class: 'btn small f', 'data-key': 'u:' + e.id, onclick: () => updateEmu(e) }, 'Update'));
      else if (e.installed) action = h('span', { class: 'chip ok' }, 'Installed');
      else if (e.downloadable) action = h('button', { class: 'btn small primary f', 'data-key': 'e:' + e.id, onclick: () => install(e.id, '') }, 'Download');
      else action = h('span', { class: 'chip warn' }, 'Install yourself');
      list.append(h('div', { class: 'item' },
        h('div', { class: 'grow' }, h('div', { class: 't' }, e.name, e.license ? h('span', { class: 'dim', style: 'font-weight:500;font-size:12px;margin-left:10px' }, e.license) : null),
          h('div', { class: 's' }, 'Plays: ' + (e.usedBy || []).join(', ')),
          h('div', { class: 's' }, e.installed ? e.path : (e.note || (e.downloadable ? 'Not installed yet' : 'Get it from ' + (e.site || 'its website') + ' and unpack it into ' + e.folder))),
          job && job.stage !== 'done' && job.stage !== 'error' ? h('div', { class: 'bar' + (job.total > 0 && job.stage === 'downloading' ? '' : ' busy') }, h('i', { style: job.total > 0 ? `width:${Math.round(job.done / job.total * 100)}%` : '' })) : null),
        action));
    }
    root.append(h('div', { class: 'section' }, list));
  },
  bios(root, p) {
    const groups = { missing: [], optional: [], ok: [] }; let none = 0;
    for (const s of S.systems) { const st = (s.bios || {}).status || 'none'; if (st === 'none') none++; else groups[st].push(s); }
    const needNow = groups.missing.filter(s => s.count > 0), needLater = groups.missing.filter(s => !s.count);
    const importBtn = h('button', { class: 'btn primary f', 'data-key': 'import', 'data-first': p.focus ? null : true, onclick: () => pickFolder('', async folder => {
      try { const r = await api('/api/bios/import', { folder }); toast(r.copied.length ? 'Added ' + r.copied.length + ' file' + (r.copied.length === 1 ? '' : 's') + ': ' + r.copied.join(', ') : (r.already ? 'Nothing new: the files in that folder are already in place.' : 'No system files were recognised in that folder.')); refresh(); }
      catch (e) { toast(e.message, true); } }) }, 'Add files from a folder');
    root.append(h('div', { class: 'section' }, h('h1', {}, 'System files'),
      h('p', { class: 'dim', style: 'max-width:900px' }, 'Some consoles need a small file from the original machine (often called a BIOS). Those files belong to the console makers, so this launcher does not include or download them. Most systems need none. For the rest, copy the files from your own console into ', h('code', {}, S.settings.biosDir), ', or use the button and the launcher puts them in the right place.'),
      h('div', { class: 'btns', style: 'margin-top:14px' }, importBtn, h('span', { class: 'chip ok' }, none + ' systems need nothing'), needNow.length ? h('span', { class: 'chip warn' }, needNow.length + (needNow.length === 1 ? ' system with games needs a file' : ' systems with games need a file')) : h('span', { class: 'chip ok' }, 'Every system you have games for is ready'))));
    const card = s => h('div', { class: 'item f info', 'data-key': 'b:' + s.id, style: 'align-items:flex-start' },
      h('div', { class: 'grow' }, h('div', { class: 't' }, s.name, s.count ? h('span', { class: 'dim', style: 'font-weight:500;font-size:12.5px;margin-left:10px' }, s.count + (s.count === 1 ? ' game' : ' games')) : null),
        s.bios.items.map(it => h('div', { class: 's', style: 'white-space:normal;margin-top:6px' },
          h('span', { style: 'color:' + (it.found ? 'var(--ok)' : it.skipped || it.optional ? 'var(--dim)' : 'var(--gold)') }, it.found ? '✓ ' : it.skipped ? '– ' : it.optional ? '○ ' : '! '),
          h('b', { style: 'color:var(--text);font-weight:600' }, it.label), ' · ',
          it.found ? 'found' : it.skipped ? 'not needed with the emulator in use' : (it.optional ? 'optional, not found' : 'missing') + (it.files && it.files.length ? ' · any one of: ' + it.files.join(', ') : ''),
          it.hint && !it.found ? h('div', { style: 'margin-top:2px' }, it.hint) : null)),
        s.bios.note ? h('div', { class: 's', style: 'white-space:normal;margin-top:6px' }, s.bios.note) : null),
      s.bios.status === 'missing' && !s.count ? h('span', { class: 'chip' }, 'Not needed yet') :
      h('span', { class: 'chip ' + (s.bios.status === 'missing' ? 'warn' : 'ok') }, s.bios.status === 'missing' ? 'Needs your file' : s.bios.status === 'optional' ? 'Ready (optional file missing)' : 'Ready'));
    const sortMine = list => list.slice().sort((a, b) => (b.count > 0) - (a.count > 0));
    if (needNow.length) root.append(h('div', { class: 'section' }, h('h2', {}, 'Needs a file from your console'), h('div', { class: 'list' }, needNow.map(card))));
    const ready = sortMine([...groups.ok, ...groups.optional]);
    if (ready.length) root.append(h('div', { class: 'section' }, h('h2', {}, 'Ready'), h('div', { class: 'list' }, ready.map(card))));
    if (needLater.length) root.append(h('div', { class: 'section' }, h('h2', {}, 'Only if you add games for these systems'), h('p', { class: 'dim', style: 'margin:-4px 0 12px' }, 'You have no games for these, so nothing is needed. If you add some later, they will need the file shown.'), h('div', { class: 'list' }, needLater.map(card))));
    const notes = S.systems.filter(s => (s.bios || {}).status === 'none' && s.bios.note);
    if (notes.length) root.append(h('div', { class: 'section' }, h('h2', {}, 'Set up inside the emulator'), h('div', { class: 'list' }, notes.map(s => h('div', { class: 'item' }, h('div', { class: 'grow' }, h('div', { class: 't' }, s.name), h('div', { class: 's', style: 'white-space:normal' }, s.bios.note)))))));
    if (p.focus) { const el = root.querySelector('[data-key="b:' + p.focus + '"]'); if (el) setTimeout(() => el.scrollIntoView({ block: 'center' }), 50); }
  },
  settings(root) {
    const st = S.settings;
    const folderItem = (title, path, onPick, onRemove) => h('div', { class: 'item' }, h('div', { class: 'grow' }, h('div', { class: 't' }, title), h('div', { class: 's' }, path)),
      h('button', { class: 'btn small f', onclick: () => pickFolder(path, onPick) }, 'Change'),
      onRemove ? h('button', { class: 'btn small danger f', onclick: onRemove }, 'Remove') : null);
    const save = patch => api('/api/settings', patch).then(refresh).catch(e => toast(e.message, true));
    const roots = st.romRoots || [];
    const folders = h('div', { class: 'list' },
      roots.map((r, i) => folderItem(i === 0 ? 'Games folder' : 'Extra games folder', r,
        np => save({ romRoots: roots.map((x, j) => j === i ? np : x) }),
        roots.length > 1 ? () => save({ romRoots: roots.filter((x, j) => j !== i) }) : null)),
      h('button', { class: 'item f', 'data-key': 'addroot', onclick: () => pickFolder(roots[0] || '', np => save({ romRoots: [...roots, np] })) }, h('div', { class: 'grow' }, h('div', { class: 't' }, '+ Add another games folder'), h('div', { class: 's' }, 'For games on a second drive. Each needs one folder per system inside it (nes, snes, ps2 …).'))),
      folderItem('Emulators folder', st.emuDir, np => save({ emuDir: np })),
      folderItem('System files (BIOS) folder', st.biosDir, np => save({ biosDir: np })),
      folderItem('Saves folder', st.savesDir, np => save({ savesDir: np })));
    const general = h('div', { class: 'list' },
      h('button', { class: 'item f', 'data-key': 'profiles', onclick: () => window.FX && FX.manageProfiles() }, h('div', { class: 'grow' }, h('div', { class: 't' }, 'Profiles'), h('div', { class: 's' }, '"Who\'s playing?" Each person gets their own favorites and their own Continue playing row. Add, rename or remove people here.')), h('span', { class: 'chip ok' }, S.profile || 'Player 1')),
      h('button', { class: 'item f', 'data-key': 'look', onclick: openLook }, h('div', { class: 'grow' }, h('div', { class: 't' }, 'Look and feel'), h('div', { class: 's' }, 'Theme, colours, background, picture size and which welcome screen plays.')), h('span', { class: 'chip ok' }, LOOK.theme.names[currentLook().theme])),
      h('button', { class: 'item f', 'data-key': 'cheevosacct', onclick: async () => {
        const user = await askText('RetroAchievements username', 'Achievements come from retroachievements.org, a free service. Type the username of your own account there.', st.cheevosUser || ''); if (user === null) return;
        const pass = await askText('RetroAchievements password', 'It is saved on this PC only, in the launcher\'s settings file, and handed to RetroArch when a game starts.' + (st.cheevosSet ? ' Leave it empty to keep the saved password.' : ''), '', true); if (pass === null) return;
        const keep = user && !pass && st.cheevosSet;   // only the username changed: the saved password stays
        await save(keep ? { cheevosUser: user } : { cheevosUser: user, cheevosPass: pass }); toast(user && (pass || keep) ? 'Account saved. Now turn Achievements on in Picture and play options.' : 'Account cleared.');
      } }, h('div', { class: 'grow' }, h('div', { class: 't' }, 'Achievements account'), h('div', { class: 's' }, 'Your free RetroAchievements account, used when Achievements is switched on.')), h('span', { class: 'chip ' + (st.cheevosUser && st.cheevosSet ? 'ok' : '') }, st.cheevosUser && st.cheevosSet ? st.cheevosUser : 'Not set')),
      h('button', { class: 'item f', 'data-key': 'rakey', onclick: async () => {
        const key = await askText('RetroAchievements Web API key', 'Shows your trophies and progress on each game\'s page. Find your key at retroachievements.org > Settings > Keys (it is not your password). It is saved on this PC only. Leave it empty to stop showing achievements.', ''); if (key === null) return;
        await save({ raKey: key }); toast(key ? (st.cheevosUser ? 'Saved. Open any game to see its achievements.' : 'Saved. Also set your username under Achievements account.') : 'Achievements are no longer shown on game pages.');
      } }, h('div', { class: 'grow' }, h('div', { class: 't' }, 'Achievements on game pages'), h('div', { class: 's', style: 'white-space:normal' }, 'Your RetroAchievements progress and trophies for each game. Needs your username (above) and your Web API key.')), h('span', { class: 'chip ' + (S.raSet ? 'ok' : '') }, S.raSet ? 'On' : 'Not set')),
      h('button', { class: 'item f', 'data-key': 'mycols', onclick: manageCollections }, h('div', { class: 'grow' }, h('div', { class: 't' }, 'My Collections'), h('div', { class: 's', style: 'white-space:normal' }, 'Rename or delete your own lists. Add games to them from any game\'s page.')), h('span', { class: 'chip' }, String((S.myCollections || []).length))),
      h('button', { class: 'item f', 'data-key': 'sync', onclick: syncNow }, h('div', { class: 'grow' }, h('div', { class: 't' }, 'Share with the Xbox'), h('div', { class: 's', style: 'white-space:normal' }, 'Favorites, play time, names, collections and games hidden from kids are kept in kingvegas-shared.json next to each games folder, where King Vegas on the Xbox finds them. Happens by itself; press to do it now.'))),
      h('button', { class: 'item f', 'data-key': 'controls', onclick: openControls }, h('div', { class: 'grow' }, h('div', { class: 't' }, 'Controls'), h('div', { class: 's' }, 'What every key and button does, for keyboard and mouse or a controller.')), h('span', { class: 'chip ok' }, labels().name)),
      h('button', { class: 'item f', 'data-key': 'tune', onclick: () => openTune('global') }, h('div', { class: 'grow' }, h('div', { class: 't' }, 'Picture and play options'), h('div', { class: 's' }, 'Screen filters, borders, sharper 3D, sound, rewind, fast-forward, saving and achievements. For every system; each system and game can have its own.'))),
      h('button', { class: 'item f', 'data-key': 'biosview', onclick: () => go('bios') }, h('div', { class: 'grow' }, h('div', { class: 't' }, 'System files'), h('div', { class: 's' }, 'See which systems are ready and which need a file from your own console.')),
        (() => { const n = S.systems.filter(s => (s.bios || {}).status === 'missing' && s.count).length; return n ? h('span', { class: 'chip warn' }, n + ' with games need a file') : h('span', { class: 'chip ok' }, 'All set'); })()),
      h('button', { class: 'item f', 'data-key': 'covers', onclick: () => findCovers('') }, h('div', { class: 'grow' }, h('div', { class: 't' }, 'Find missing box art'), h('div', { class: 's' }, 'Checks only the games that have no box art. Games that already have a picture are never touched, and games it checked before are skipped.'))),
      h('button', { class: 'item f', 'data-key': 'missingart', onclick: openMissingArt }, h('div', { class: 'grow' }, h('div', { class: 't' }, 'Games with no box art'), h('div', { class: 's', style: 'white-space:normal' }, 'Every game still missing a cover, system by system. Pick one to choose its cover or search for it by its proper name.'))),
      h('button', { class: 'item f', 'data-key': 'ssacct', onclick: async () => {
        const user = await askText('ScreenScraper username', 'ScreenScraper (screenscraper.fr) is a free box art library with covers the libretro library doesn\'t have. Make a free account there, then type its username here.', st.ssUser || ''); if (user === null) return;
        const pass = await askText('ScreenScraper password', 'It is saved on this PC only, in the launcher\'s settings file, and only sent to ScreenScraper.' + (st.ssSet ? ' Leave it empty to keep the saved password.' : ''), '', true); if (pass === null) return;
        const keep = user && !pass && st.ssSet;
        await save(keep ? { ssUser: user } : { ssUser: user, ssPass: pass }); toast(user && (pass || keep) ? (st.ssDev ? 'Account saved. Box art searches now use ScreenScraper too.' : 'Account saved. ScreenScraper switches on once it approves King Vegas.') : 'Account cleared.');
      } }, h('div', { class: 'grow' }, h('div', { class: 't' }, 'ScreenScraper account'), h('div', { class: 's', style: 'white-space:normal' }, 'A second box art library, used for games the free library has no cover for. Needs your own free account at screenscraper.fr.' + (st.ssDev ? '' : ' (Waiting for ScreenScraper to approve King Vegas; your account can be added now.)'))), h('span', { class: 'chip ' + (st.ssUser && st.ssSet ? 'ok' : '') }, st.ssUser && st.ssSet ? st.ssUser : 'Not set')),
      (() => { const order = ['', 'usa', 'europe', 'japan'], names = { '': "Each game's own region", usa: 'USA', europe: 'Europe', japan: 'Japan' }, curR = order.includes(st.boxArtRegion || '') ? (st.boxArtRegion || '') : '', nextR = order[(order.indexOf(curR) + 1) % order.length];
        return h('button', { class: 'item f', 'data-key': 'artregion', onclick: () => save({ boxArtRegion: nextR }) }, h('div', { class: 'grow' }, h('div', { class: 't' }, 'Box art region'), h('div', { class: 's', style: 'white-space:normal' }, "Which cover to get when a game was sold in several regions. \"Each game's own region\" gives a Japanese game its Japanese cover. Used for games with no picture yet; run \"Check again for box art\" after changing it.")), h('span', { class: 'chip ok' }, names[curR])); })(),
      h('button', { class: 'item f', 'data-key': 'covers2', onclick: () => findCovers('', true) }, h('div', { class: 'grow' }, h('div', { class: 't' }, 'Check again for box art'), h('div', { class: 's' }, 'Also re-checks the games that had no picture last time. Slower; worth doing now and then, as the library grows.'))),
      h('button', { class: 'item f', 'data-key': 'rescan', onclick: rescan }, h('div', { class: 'grow' }, h('div', { class: 't' }, 'Rescan games'), h('div', { class: 's' }, S.total + ' games found. Do this after adding or removing games.'))),
      (() => { const steps = [0, 100, 125, 150, 175, 200, 250], cur = steps.includes(st.uiScale) ? st.uiScale : 0, next = steps[(steps.indexOf(cur) + 1) % steps.length];
        return h('button', { class: 'item f', 'data-key': 'scale', onclick: () => save({ uiScale: next }).then(() => toast('Size changes the next time you open the launcher.')) }, h('div', { class: 'grow' }, h('div', { class: 't' }, 'Size of text and pictures'), h('div', { class: 's' }, 'Bigger is easier to read from a distance. Takes effect next time you open the launcher.')), h('span', { class: 'chip ok' }, cur ? cur + '%' : 'Automatic (' + st.uiScaleAuto + '%)')); })(),
      (() => { const list = st.screens || []; if (list.length < 2) return null;
        const label = (sc, i) => (sc.main ? 'Main screen' : 'Screen ' + (i + 1)) + ' · ' + sc.w + '×' + sc.h + (sc.main ? '' : sc.x < 0 ? ' (on the left)' : sc.x > 0 ? ' (on the right)' : sc.y < 0 ? ' (above)' : ' (below)');
        const cur = Math.min(st.monitor || 0, list.length - 1), next = (cur + 1) % list.length;
        return h('button', { class: 'item f', 'data-key': 'screen', onclick: () => save({ monitor: next }) }, h('div', { class: 'grow' }, h('div', { class: 't' }, 'Screen'), h('div', { class: 's' }, 'Which monitor the launcher and your games appear on. Press to switch; the launcher moves over straight away.')), h('span', { class: 'chip ok' }, label(list[cur], cur))); })(),
      h('button', { class: 'item f', 'data-key': 'fs', onclick: () => save({ fullscreen: !st.fullscreen }) }, h('div', { class: 'grow' }, h('div', { class: 't' }, 'Start full screen'), h('div', { class: 's' }, 'Takes effect next time you open the launcher. F11 switches right now.')), h('span', { class: 'chip ' + (st.fullscreen ? 'ok' : '') }, st.fullscreen ? 'On' : 'Off')),
      h('button', { class: 'item f', 'data-key': 'intro', onclick: () => save({ noIntro: !st.noIntro }) }, h('div', { class: 'grow' }, h('div', { class: 't' }, 'Opening animation'), h('div', { class: 's' }, 'The King Vegas neon sign when the launcher starts.')), h('span', { class: 'chip ' + (st.noIntro ? '' : 'ok') }, st.noIntro ? 'Off' : 'On')),
      (() => { const order = SOUND_ORDER, names = SOUND_NAMES, cur = order.includes(st.introSound) ? st.introSound : 'tune', next = order[(order.indexOf(cur) + 1) % order.length];
        return h('button', { class: 'item f', 'data-key': 'introsound', onclick: () => openSoundPicker(cur, save) }, h('div', { class: 'grow' }, h('div', { class: 't' }, 'Opening sound'), h('div', { class: 's', style: 'white-space:normal' }, st.customSound ? 'Using your own file (intro.mp3 next to the program). Remove that file to use a built-in sound.' : 'Hear each sound and pick one. To use your own music instead, put a file named intro.mp3 next to the program.')), h('span', { class: 'chip ok' }, st.customSound && cur !== 'off' ? 'Your own file' : names[cur])); })(),
      h('button', { class: 'item f', 'data-key': 'introplay', onclick: () => playIntro() }, h('div', { class: 'grow' }, h('div', { class: 't' }, 'Play the opening animation now'), h('div', { class: 's' }, 'Have another look.'))),
      h('button', { class: 'item f', 'data-key': 'motion', onclick: () => save({ noMotion: !st.noMotion }) }, h('div', { class: 'grow' }, h('div', { class: 't' }, 'Moving background'), h('div', { class: 's' }, 'Lights, waves, grid or stars moving behind the menus. Off keeps them still.')), h('span', { class: 'chip ' + (st.noMotion ? '' : 'ok') }, st.noMotion ? 'Off' : 'On')),
      h('button', { class: 'item f', 'data-key': 'updates', onclick: async () => {
        toast('Checking for updates…');
        try { const r = await api('/api/update/check', {}); if (r.update) offerUpdate(r.update); else toast('You have the newest version (' + S.version + ').'); }
        catch (e) { toast(e.message, true); }
      } }, h('div', { class: 'grow' }, h('div', { class: 't' }, 'Check for updates'), h('div', { class: 's' }, 'Looks for a newer version of King Vegas and installs it. It also looks by itself each time the launcher opens.')), h('span', { class: 'chip ok' }, 'Version ' + S.version)),
      h('button', { class: 'item f', 'data-key': 'quit', onclick: quit }, h('div', { class: 'grow' }, h('div', { class: 't' }, 'Quit'), h('div', { class: 's' }, 'Close the launcher.'))));
    const choices = h('div', { class: 'list' }, S.systems.filter(s => s.count && s.options.length > 1).map(s => {
      const o = s.options[s.selected];
      return h('button', { class: 'item f', 'data-key': 'c:' + s.id, onclick: () => api('/api/choice', { system: s.id, index: (s.selected + 1) % s.options.length }).then(refresh) },
        h('div', { class: 'grow' }, h('div', { class: 't' }, s.name), h('div', { class: 's' }, 'Press to switch. Options: ' + s.options.map(x => x.label).join('  /  '))),
        h('span', { class: 'chip ' + (o.installed ? 'ok' : 'warn') }, o.label + (o.installed ? '' : o.downloadable ? ' (will download)' : ' (not installed)')));
    }));
    root.append(h('div', { class: 'section' }, h('h1', {}, 'Settings')),
      h('div', { class: 'section two' }, h('div', {}, h('h2', {}, 'Folders'), folders), h('div', {}, h('h2', {}, 'General'), general)),
      choices.children.length ? h('div', { class: 'section' }, h('h2', {}, 'Which emulator each system uses'), choices) : null,
      h('div', { class: 'section' }, h('h2', {}, 'About'), h('div', { class: 'panel dim' },
        h('p', { style: 'margin-top:0' }, h('b', { style: 'color:var(--text)' }, 'King Vegas Launcher ' + S.version), ' — a launcher. It contains no games, no console system files (BIOS, firmware, keys) and no emulators. You supply your own games and system files from hardware and discs you own; emulators are downloaded from their official sources and stay under their own licenses.'),
        h('p', { style: 'margin-bottom:0' }, 'Settings and log: ', h('code', {}, S.dataDir), ' · System list: ', S.catalog))));
  },
};

const gamesCache = {};
function loadGames(id, limit) {
  const key = id + (limit ? ':' + limit : ''), c = gamesCache[key] || gamesCache[id];
  if (c && c.ver === S.libVer) return Promise.resolve(c.list);
  return api('/api/games?system=' + encodeURIComponent(id) + (limit ? '&limit=' + limit : '')).then(list => { gamesCache[key] = { ver: S.libVer, list }; return list; });
}

let wantKey = null;
function restoreFocus(stay) {
  if (!wantKey) return false;
  const el = [...document.querySelectorAll('#view [data-key]')].find(e => e.getAttribute('data-key') === wantKey);
  // after a setting changes, the page stays where it was; it only moves if the item is off screen
  if (el && scope() === document.body) { setFocus(el, true); el.scrollIntoView(stay ? { block: 'nearest', inline: 'nearest' } : { block: 'center', inline: 'center' }); wantKey = null; return true; }
  return false;
}
function render(keepScroll) {
  // a kid profile has no Settings or Emulators (0.9.39)
  const kid = !!(S && S.kid);
  document.querySelectorAll('.tab[data-view="settings"], .tab[data-view="emulators"]').forEach(t => { t.hidden = kid; });
  if (kid && ['settings', 'emulators', 'bios'].includes(stack[0].view)) stack = [{ view: 'home' }];
  const p = here(), view = $('#view');
  const scroll = view.scrollTop;
  if (cur && cur.isConnected && cur.getAttribute('data-key') && view.contains(cur)) wantKey = cur.getAttribute('data-key');
  else if (p.key) wantKey = p.key; else if (!keepScroll) wantKey = null;
  const onTab = cur && cur.classList.contains('tab');
  view.replaceChildren(); view.onscroll = null;
  if (window.FX) FX.systemColors(null);
  backdrop(null);
  views[p.view](view, p);
  view.dataset.view = p.view;
  view.classList.toggle('reading', ['settings', 'bios', 'emulators', 'search'].includes(p.view));
  view.classList.toggle('has-hero', !!view.querySelector('.hero.sticky'));
  document.querySelectorAll('.tab').forEach(t => t.classList.toggle('active', t.dataset.view === stack[0].view));
  if (keepScroll) view.scrollTop = scroll; else view.scrollTop = 0;
  if (scope() === document.body) {
    if (onTab) setFocus($('.tab.active'), true);
    else if (!restoreFocus(keepScroll)) { cur = null; ensureFocus(); }
  }
  drawHints();
  rememberPlace();
}
// Where you are is remembered in the window itself, so if the window ever has to load again
// (or the program restarts) you come back to the same page instead of Home (0.9.39).
function rememberPlace() {
  try { sessionStorage.setItem('kv-place', JSON.stringify({ at: Date.now(), stack: stack.map(x => { const c = {}; for (const k in x) if (typeof x[k] !== 'function' && k !== 'jump') c[k] = x[k]; return c; }), key: cur && cur.getAttribute ? cur.getAttribute('data-key') : null })); } catch (e) {}
}
function placeFromBefore() {
  try { const p = JSON.parse(sessionStorage.getItem('kv-place') || 'null'); if (p && Array.isArray(p.stack) && p.stack.length && Date.now() - p.at < 6 * 3600e3) return p; } catch (e) {}
  return null;
}
function go(view, params = {}) {
  if (cur && cur.getAttribute && cur.getAttribute('data-key')) here().key = cur.getAttribute('data-key');
  const tabs = ['home', 'favorites', 'systems', 'search', 'emulators', 'settings'];
  if (tabs.includes(view)) stack = [{ view, ...params }]; else stack.push({ view, ...params });
  wantKey = null; if (!(cur && cur.classList.contains('tab'))) cur = null;
  render();
}
document.querySelectorAll('.tab').forEach(t => t.addEventListener('click', () => go(t.dataset.view)));
// "Quit" at the top of the screen: asks once, then closes the launcher.
function askQuit() {
  const o = openOverlay(h('div', { class: 'sheet', style: 'width:min(520px,100%)' }, h('div', { class: 'body', style: 'display:flex;flex-direction:column;gap:14px' },
    h('h1', { style: 'font-size:28px' }, 'Quit the launcher?'), h('p', { class: 'dim', style: 'margin:0' }, 'You can open King Vegas again from its desktop icon.'),
    h('div', { class: 'btns' }, h('button', { class: 'btn primary f', 'data-first': true, onclick: quit }, 'Quit'), h('button', { class: 'btn f', onclick: () => closeOverlay(o) }, 'Cancel')))));
}
$('#quit-btn').addEventListener('click', askQuit);

function rememberIntroChoice() { applyLook(); window.KV = Object.assign(window.KV || {}, { noIntro: S.settings.noIntro, introSound: S.settings.introSound, customSound: S.settings.customSound }); }
async function refresh() {
  S = await api('/api/state'); lastLibVer = S.libVer; rememberIntroChoice();
  render(true);
}

// ---------- overlays ----------
function openOverlay(content, opts = {}) {
  const o = h('div', { class: 'overlay', onclick: e => { if (e.target === o && !opts.locked) closeOverlay(); } }, content);
  stopPreview();
  o._locked = !!opts.locked; o._prev = cur; o._onClose = opts.onClose;
  $('#overlays').append(o);
  cur = null; ensureFocus();
  return o;
}
let viewStale = false;
function closeOverlay(which) {
  const o = which || $('#overlays').lastElementChild; if (!o || !o.isConnected) return;
  o.remove(); if (o._onClose) o._onClose();
  if (favDirty && !$('#overlays').lastElementChild) { favDirty = false; if (here().view === 'favorites') { viewStale = false; render(true); drawHints(); return; } }
  if (cur) cur.classList.remove('focus'); cur = null;
  if (o._prev && o._prev.isConnected) setFocus(o._prev, true); else ensureFocus();
  // the library changed while the window was open (a game ended, a cover was picked): redraw now,
  // keeping focus on the same item
  if (viewStale && !$('#overlays').lastElementChild) { viewStale = false; render(true); }
  drawHints();
}

function openGame(g) {
  const sys = sysById(g.system), opt = sys && sys.options[sys.selected];
  const img = media(g.image), vid = media(g.video);
  const favBtn = h('button', { class: 'btn f', onclick: async () => { await setFav(g, !g.fav); favBtn.textContent = g.fav ? '★ Favorited' : '☆ Favorite'; } }, g.fav ? '★ Favorited' : '☆ Favorite');
  const art = h('div', { class: 'art' }, img ? h('img', { src: img, alt: '' }) : h('div', { class: 'card', style: `position:absolute;inset:0;width:auto;border:0;--h:${hue(sys)}` }, h('div', { class: 'noart' }, g.name)));
  let vt = 0;
  if (vid) vt = setTimeout(() => { if (mustBeQuiet()) return; const v = h('video', { src: vid, autoplay: true, loop: true, playsinline: true }); v.volume = 0.35; v.addEventListener('playing', () => art.replaceChildren(v)); v.addEventListener('error', () => {}); art.append(v); v.style.opacity = 0; v.addEventListener('playing', () => v.style.opacity = 1); }, 1200);
  openOverlay(h('div', { class: 'sheet', 'data-game': g.id }, h('div', { class: 'body detail' }, art,
    h('div', { style: 'display:flex;flex-direction:column;gap:14px;min-width:0' },
      h('div', { class: 'hero', style: 'padding:0;min-height:0' }, h('div', { class: 'eyebrow' }, sys ? sys.name : ''), h('h1', {}, g.name)),
      h('div', { class: 'meta', style: 'display:flex;gap:8px;flex-wrap:wrap' },
        g.year && h('span', { class: 'chip' }, g.year), g.genre && h('span', { class: 'chip' }, g.genre), g.developer && h('span', { class: 'chip' }, g.developer),
        g.publisher && g.publisher !== g.developer && h('span', { class: 'chip' }, g.publisher), g.players && h('span', { class: 'chip' }, g.players + ' players')),
      h('div', { class: 'stats' }, h('div', {}, h('b', {}, playtime(g.seconds)), h('span', {}, 'Played')), h('div', {}, h('b', {}, String(g.plays || 0)), h('span', {}, 'Sessions')), h('div', {}, h('b', {}, ago(g.last)), h('span', {}, 'Last played'))),
      g.rating && window.FX ? FX.stars(g.rating, true) : null,
      g.desc ? h('p', { class: 'desc', style: 'margin:0' }, g.desc) : null,
      window.FX ? FX.shotStrip(g) : null,
      h('div', { class: 'btns', style: 'margin-top:auto' }, h('button', { class: 'btn primary f', 'data-first': true, onclick: () => play(g) }, '▶  Play'), window.KV2 ? KV2.gameButtons(g) : null, favBtn, h('button', { class: 'btn f', onclick: () => openTune('game:' + g.id) }, 'Options'), h('button', { class: 'btn f', onclick: () => openCoverPicker(g, art) }, 'Box art'), h('button', { class: 'btn f', onclick: () => renameGame(g) }, 'Rename'),
        h('button', { class: 'btn f', onclick: () => openCollectionPicker(g) }, 'Collections'),
        S.kid ? null : (() => { const b = h('button', { class: 'btn f', onclick: async () => { try { await api('/api/hide', { id: g.id, on: !g.hidden }); g.hidden = !g.hidden; b.textContent = g.hidden ? 'Show to kids' : 'Hide from kids'; toast(g.hidden ? g.name + ' is hidden from kid profiles.' : g.name + ' shows for kid profiles again.'); syncSoon(); } catch (e) { toast(e.message, true); } } }, g.hidden ? 'Show to kids' : 'Hide from kids'); return b; })()),
      achievementsPanel(g),
      h('div', { class: 'dim', style: 'font-size:12.5px' }, (opt ? 'Runs with ' + opt.label + ' · ' : '') + g.file)))),
    { onClose: () => { clearTimeout(vt); if (window.KV2) KV2.stopMusic(); } });
  if (window.KV2) KV2.gameMusic(g);
}

async function setFav(g, on) {
  await api('/api/favorite', { id: g.id, on }); g.fav = on;
  for (const list of [S.favorites]) { const i = list.findIndex(x => x.id === g.id); if (on && i < 0) list.push(g); if (!on && i >= 0) list.splice(i, 1); }
  if (here().view === 'favorites') { if (!$('#overlays').lastElementChild) render(true); else favDirty = true; } // the list itself changed
  document.querySelectorAll('#view .card').forEach(c => { if (c._game && c._game.id === g.id) { c._game.fav = on; const s = c.querySelector('.fav'); if (on && !s) c.append(h('span', { class: 'fav' }, '★')); if (!on && s) s.remove(); } });
  drawHints();
}
function toggleFav() { if (cur && cur._game && !$('#overlays').lastElementChild) setFav(cur._game, !cur._game.fav); }

async function play(g, force, resume) {
  if (launching || running) return;   // a second press while the game is still starting does nothing
  try {
    launching = true; silence();
    if (window.KV2) KV2.stopMusic();
    const res = await api('/api/launch', { id: g.id, force: !!force, resume: !!resume });
    if (res.need) { launching = false; resumeSound(); return needInstall(g, res.need); }
    setTimeout(() => { if (!running) { launching = false; resumeSound(); } }, 8000); // in case the game never appeared
    pollStatus();
  } catch (e) { launching = false; resumeSound(); toast(e.message, true); }
}
function needInstall(g, need) {
  if (need.bios && need.bios.length) {
    const sys = sysById(need.system);
    return openOverlay(h('div', { class: 'sheet narrow' }, h('div', { class: 'body', style: 'display:flex;flex-direction:column;gap:8px' },
      h('h1', { style: 'font-size:28px' }, (sys ? sys.short : 'This system') + ' needs a system file'),
      h('p', { class: 'dim' }, g.name + ' probably will not start yet. ' + need.label + ' needs a file that comes from the original console, and it is not in your system-files folder:'),
      h('div', { class: 'list' }, need.bios.map(b => h('div', { class: 'item' }, h('div', { class: 't' }, b)))),
      h('p', { class: 'dim' }, 'These files are the console maker\'s property, so the launcher cannot supply them. You add your own.'),
      h('div', { class: 'btns' },
        h('button', { class: 'btn primary f', 'data-first': true, onclick: () => { closeOverlay(); go('bios', { focus: need.system }); } }, 'Show me what to add'),
        h('button', { class: 'btn f', onclick: () => { closeOverlay(); play(g, true); } }, 'Try anyway'),
        h('button', { class: 'btn f', onclick: () => closeOverlay() }, 'Cancel')))));
  }
  const body = need.downloadable
    ? [h('h1', { style: 'font-size:28px' }, 'Download ' + need.label + '?'),
       h('p', { class: 'dim' }, g.name + ' needs ' + need.label + ', which is not on this PC yet. It will be downloaded from its official source and the game starts when it is ready.'),
       h('div', { class: 'btns' }, h('button', { class: 'btn primary f', 'data-first': true, onclick: () => { closeOverlay(); install(need.emu, need.core || '', g); } }, 'Download and play'), h('button', { class: 'btn f', onclick: () => closeOverlay() }, 'Not now'))]
    : [h('h1', { style: 'font-size:28px' }, need.label + ' is not installed'),
       h('p', { class: 'dim' }, need.note || 'This emulator cannot be downloaded automatically.'),
       h('p', {}, 'Get it from ', h('code', {}, need.site || 'its official website'), ' and unpack it into:'), h('p', {}, h('code', {}, need.folder)),
       h('div', { class: 'btns' }, h('button', { class: 'btn primary f', 'data-first': true, onclick: () => closeOverlay() }, 'OK'))];
  openOverlay(h('div', { class: 'sheet narrow' }, h('div', { class: 'body', style: 'display:flex;flex-direction:column;gap:6px' }, body)));
}
const pendingPlay = {};
// downloads the newest release of an installed emulator over the old copy (settings and saves stay)
async function updateEmu(e) {
  try { await api('/api/update-emulator', { emu: e.id }); toast('Updating ' + e.name + '… you can keep browsing.'); pollStatus(); }
  catch (err) { toast(err.message, true); }
}
async function install(emu, core, thenPlay) {
  try { await api('/api/install', { emu, core }); if (thenPlay) pendingPlay[core ? emu + ':' + core : emu] = thenPlay; toast('Downloading… you can keep browsing.'); pollStatus(); }
  catch (e) { toast(e.message, true); }
}
function jobText(j) {
  if (j.stage === 'downloading') return j.total > 0 ? `Downloading ${Math.round(j.done / j.total * 100)}%` : `Downloading ${(j.done / 1048576).toFixed(0)} MB`;
  return j.stage === 'unpacking' ? 'Unpacking…' : j.stage === 'error' ? 'Failed' : j.stage === 'done' ? 'Done' : 'Starting…';
}
async function rescan() { await api('/api/rescan', {}); toast('Scanning your game folders…'); pollStatus(); }
async function quit() { try { await api('/api/quit', {}); } catch (e) {} window.close(); document.body.innerHTML = '<div class="empty-state" style="padding-top:40vh"><h3>You can close this window.</h3></div>'; }

function pickFolder(startPath, onPick) {
  const title = h('code', {}), list = h('div', { class: 'list', style: 'max-height:46vh;overflow-y:auto;padding:4px' });
  let here = startPath || '';
  const useBtn = h('button', { class: 'btn primary f', onclick: () => { if (here) { closeOverlay(); onPick(here); } } }, 'Use this folder');
  async function load(path) {
    let d; try { d = await api('/api/browse?path=' + encodeURIComponent(path)); } catch (e) { return toast(e.message, true); }
    here = d.path || ''; title.textContent = here || 'This PC'; useBtn.style.visibility = here ? '' : 'hidden';
    const sep = here.includes('\\') || d.top ? '\\' : '/';
    const items = [];
    if (!d.top) items.push(h('button', { class: 'item f', onclick: () => load(d.parent || '') }, h('div', { class: 't' }, '↑  Up one level')));
    for (const name of d.dirs) items.push(h('button', { class: 'item f', onclick: () => load(d.top ? name : here.replace(/[\\/]$/, '') + sep + name) }, h('div', { class: 't' }, '📁  ' + name)));
    if (!items.length) items.push(h('p', { class: 'dim' }, 'No folders in here.'));
    list.replaceChildren(...items); list.scrollTop = 0; setFocus(list.querySelector('.f') || useBtn, true);
  }
  openOverlay(h('div', { class: 'sheet narrow' }, h('div', { class: 'body', style: 'display:flex;flex-direction:column;gap:14px' },
    h('h1', { style: 'font-size:26px' }, 'Choose a folder'), title, list,
    h('div', { class: 'btns' }, useBtn, h('button', { class: 'btn f', onclick: () => closeOverlay() }, 'Cancel')))));
  load(here).then(() => {});
}

// ---------- look and feel ----------
const LOOK = {
  theme:   { label: 'Theme', help: 'The overall colours and style of the dashboard.', names: { vegas: 'Vegas Neon', emerald: 'Emerald', wave: 'Midnight Wave', arcade: 'Arcade CRT', sunset: 'Sunset Drive', carbon: 'Carbon', lime: 'Green Room', silk: 'Night Silk', ocean: 'Deep Blue', tower: 'Midnight Tower', greybox: 'Grey Box', bit8: '8-Bit', bit16: '16-Bit Lilac', night16: '16-Bit Night', dawn: 'Blue Sky', slate: 'Clean Slate' } },
  layout:  { label: 'Layout', help: 'How the home screen is arranged. System tiles: a row of square system tiles with that system\'s story, video and games underneath. Marquee: one game shown huge with a strip of games below. System wheel: pick a system, its games appear underneath. Game room wall: a wall of box art. Side menu: the menu runs down the left. Casino Floor: every system is a slot machine. XMB: systems across the top, games in a column. Cover Flow: one big turning shelf of box art.', names: { shelves: 'Shelves', tiles: 'System tiles', marquee: 'Marquee', wheel: 'System wheel', wall: 'Game room wall', side: 'Side menu', strip: 'Big showcase', casino: 'Casino Floor', xmb: 'XMB', coverflow: 'Cover Flow' } },
  bg:      { label: 'Background', help: 'What moves behind the menus. "My picture" uses a file named background.jpg placed next to the program.', names: { theme: 'Whatever suits the theme', lights: 'Drifting lights', waves: 'Slow waves', grid: 'Glowing grid', stars: 'Stars', starfield: 'Starfield (flying)', city: 'Neon city', arcade: 'Arcade at night', plain: 'Plain', picture: 'My picture' } },
  accent:  { label: 'Highlight colour', help: 'The colour of the selection box, buttons and titles.', names: { theme: 'Whatever suits the theme', gold: 'Gold', red: 'Red', orange: 'Orange', pink: 'Pink', purple: 'Purple', blue: 'Blue', cyan: 'Cyan', green: 'Green', white: 'White' } },
  cards:   { label: 'Size of game pictures', help: 'How big the box art is on shelves and grids.', names: { normal: 'Normal', large: 'Large', small: 'Small' } },
  corners: { label: 'Corners', help: 'The shape of pictures, buttons and panels.', names: { round: 'Rounded', soft: 'Slightly rounded', square: 'Square' } },
  intro:   { label: 'Welcome screen', help: 'The King Vegas sign that plays when the launcher opens.', names: { neon: 'Neon sign', jackpot: 'Jackpot', arcade: 'Arcade', spotlight: 'Spotlight', random: 'A different one each time' } },
  shine:   { label: 'Cover shine', help: 'A light glint sweeps across the box art you are on, like a real game case.', names: { on: 'On', off: 'Off' } },
  cases:   { label: 'Game cases', help: 'Show box art as flat pictures, or as standing game cases with a spine and a shadow.', names: { flat: 'Flat pictures', '3d': '3D game cases' } },
  syscolors: { label: 'System colours', help: 'Each system\'s page takes on its console\'s colours, with its logo big in the background.', names: { on: 'On', off: 'Off' } },
  daytime: { label: 'Time of day', help: 'The background shifts with the clock: warm in the morning, bright in the day, orange at sunset, deep blue at night.', names: { off: 'Off', on: 'On' } },
  badges:  { label: 'Year and rating badges', help: 'The year a game came out and its star rating, on the box art.', names: { on: 'On', off: 'Off' } },
  sounds:  { label: 'Menu sounds', help: 'Little sounds as you move, pick and go back.', names: { off: 'Off', arcade: 'Arcade', retro: 'Retro', modern: 'Modern' } },
  music:   { label: 'Background music', help: 'Calm music while you browse. It fades out when a game starts. To use your own songs, put them in a folder named "music" next to the program.', names: { off: 'Off', on: 'On' } },
  saver:   { label: 'Screensaver', help: 'When nothing is pressed for a while, box art drifts across the screen. Any button brings you back.', names: { '5': 'After 5 minutes', '3': 'After 3 minutes', '10': 'After 10 minutes', off: 'Off' } },
};
const THEME_BG = { vegas: 'lights', emerald: 'waves', wave: 'waves', arcade: 'grid', sunset: 'grid', carbon: 'plain', lime: 'plain', silk: 'stars', ocean: 'plain', tower: 'stars', greybox: 'plain', bit8: 'plain', bit16: 'plain', night16: 'grid', dawn: 'plain', slate: 'plain' };
// Ready-made styles: each one sets several of the choices below in one go.
const STYLES = [
  ['King Vegas', { theme: 'vegas', layout: 'shelves', corners: 'round', cards: 'normal' }],
  ['Casino Floor', { theme: 'vegas', layout: 'casino', corners: 'round', cards: 'normal' }],
  ['Night Menu', { theme: 'wave', layout: 'xmb', corners: 'soft', cards: 'normal' }],
  ['Cover Flow', { theme: 'carbon', layout: 'coverflow', corners: 'soft', cards: 'large' }],
  ['Vegas Tiles', { theme: 'vegas', layout: 'tiles', corners: 'round', cards: 'normal' }],
  ['Vegas Marquee', { theme: 'vegas', layout: 'marquee', corners: 'round', cards: 'normal' }],
  ['Arcade Wheel', { theme: 'arcade', layout: 'wheel', corners: 'square', cards: 'normal' }],
  ['Sleek Wall', { theme: 'carbon', layout: 'wall', corners: 'soft', cards: 'normal' }],
  ['Green Room', { theme: 'lime', layout: 'wall', corners: 'soft', cards: 'normal' }],
  ['Deep Blue', { theme: 'ocean', layout: 'strip', corners: 'soft', cards: 'normal' }],
  ['Night Silk', { theme: 'silk', layout: 'shelves', corners: 'round', cards: 'small' }],
  ['Midnight Tower', { theme: 'tower', layout: 'side', corners: 'soft', cards: 'normal' }],
  ['Grey Box', { theme: 'greybox', layout: 'wall', corners: 'square', cards: 'normal' }],
  ['Blue Sky', { theme: 'dawn', layout: 'strip', corners: 'round', cards: 'normal' }],
  ['Clean Slate', { theme: 'slate', layout: 'strip', corners: 'soft', cards: 'large' }],
  ['8-Bit', { theme: 'bit8', layout: 'shelves', corners: 'square', cards: 'normal' }],
  ['16-Bit Lilac', { theme: 'bit16', layout: 'shelves', corners: 'soft', cards: 'normal' }],
  ['16-Bit Night', { theme: 'night16', layout: 'side', corners: 'square', cards: 'normal' }],
].map(([name, look]) => ({ name, look: Object.assign({ bg: 'theme', accent: 'theme' }, look) }));
function styleIndex(L) { return STYLES.findIndex(st => Object.keys(st.look).every(k => L[k] === st.look[k])); }
function currentLook() { return Object.assign({ theme: 'vegas', bg: 'theme', accent: 'theme', cards: 'normal', corners: 'round', intro: 'neon', layout: 'shelves', shine: 'on', cases: 'flat', syscolors: 'on', daytime: 'off', badges: 'on', sounds: 'arcade', music: 'off', saver: '5' }, (S && S.settings.look) || (window.KV && window.KV.look) || {}); }
function applyLook() {
  const L = currentLook(), d = document.body.dataset;
  d.theme = L.theme; d.layout = L.layout; d.cards = L.cards; d.corners = L.corners;
  if (L.accent === 'theme') delete d.accent; else d.accent = L.accent;
  // "your own picture" with no picture saved falls back to the theme's background (no broken picture)
  d.bgstyle = L.bg === 'theme' || (L.bg === 'picture' && S && !S.settings.userBackground) ? THEME_BG[L.theme] : L.bg;
  if (S && S.settings.noMotion) d.nomotion = '1'; else delete d.nomotion;
  d.shine = L.shine; d.cases = L.cases; d.badges = L.badges; d.daytime = L.daytime;
  if (typeof ambientUpdate === 'function') ambientUpdate(true);
  if (window.FX) FX.applyLook(L);
}
function openLook() {
  const list = h('div', { class: 'list', style: 'padding:4px' });
  function draw(keep) {
    const L = currentLook();
    const si = styleIndex(L), nextStyle = STYLES[(si + 1) % STYLES.length];
    const styleRow = h('button', { class: 'item f', 'data-key': 'l:style', onclick: async () => {
      S.settings.look = Object.assign({}, S.settings.look, nextStyle.look); applyLook(); render(true); draw('l:style');
      try { await api('/api/settings', { look: nextStyle.look }); } catch (e) { toast(e.message, true); }
    } }, h('div', { class: 'grow' }, h('div', { class: 't' }, 'Ready-made style'), h('div', { class: 's', style: 'white-space:normal' }, 'A complete look in one press. Keep pressing to try them all, then fine-tune with the choices below.')), h('span', { class: 'chip ok' }, si < 0 ? 'My own mix' : STYLES[si].name));
    list.replaceChildren(styleRow, ...Object.entries(LOOK).map(([key, def]) => {
      const order = Object.keys(def.names), next = order[(order.indexOf(L[key]) + 1) % order.length];
      return h('button', { class: 'item f', 'data-key': 'l:' + key, onclick: async () => {
        S.settings.look = Object.assign({}, S.settings.look, { [key]: next }); applyLook(); if (key === 'layout') render(true); draw('l:' + key);
        try { await api('/api/settings', { look: { [key]: next } }); } catch (e) { toast(e.message, true); }
        if (key === 'bg' && next === 'picture' && !S.settings.userBackground) toast('To use your own picture, put a file named background.jpg next to the program, then choose this again.');
      } }, h('div', { class: 'grow' }, h('div', { class: 't' }, def.label), h('div', { class: 's', style: 'white-space:normal' }, def.help)), h('span', { class: 'chip ok' }, def.names[L[key]] || L[key]));
    }));
    const again = keep && [...list.children].find(e => e.getAttribute('data-key') === keep);
    setFocus(again || list.firstElementChild, !!again);
  }
  openOverlay(h('div', { class: 'sheet', style: 'width:min(820px,100%)' }, h('div', { class: 'body', style: 'display:flex;flex-direction:column;gap:14px' },
    h('div', {}, h('div', { style: 'color:var(--gold);font-size:13px;letter-spacing:.16em;text-transform:uppercase;font-weight:700' }, 'Make it yours'), h('h1', { style: 'font-size:30px' }, 'Look and feel')),
    h('p', { class: 'dim', style: 'margin:0' }, 'Changes show straight away behind this panel. Mix and match: any theme with any colour, background and shape.'),
    list,
    h('div', { class: 'btns' }, h('button', { class: 'btn f', onclick: () => closeOverlay() }, 'Done'), h('button', { class: 'btn f', onclick: () => { closeOverlay(); playIntro(); } }, 'Play the welcome screen')))));
  draw();
}

// A box for typing a few words with a keyboard or, with a controller, the keys on screen.
// ---------- names: a better name for a game, kept by King Vegas (the file is never renamed) ----------
async function renameGame(g) {
  const n = await askText('Rename ' + g.name, 'This changes the name King Vegas shows and uses to find box art. The game file itself is not renamed, so saves, favorites and play times stay. Leave it empty to go back to the file\'s name.', g.name);
  if (n === null) return;
  try { await api('/api/name', { id: g.id, name: n }); g.name = n || g.name; await coverSaved(g, g.image, null); toast(n ? 'Renamed to ' + n : 'Name reset'); }
  catch (e) { toast(e.message, true); }
}
// Every game that still has no box art, system by system. Picking one opens its Box art screen.
async function openMissingArt() {
  let r; try { r = await api('/api/missing-art', {}); } catch (e) { toast(e.message, true); return; }
  if (!r.systems || !r.systems.length) { toast('Every game has box art.'); return; }
  const total = r.systems.reduce((n, s) => n + s.games.length, 0);
  const list = h('div', { style: 'display:flex;flex-direction:column;gap:18px;max-height:62vh;overflow:auto;padding:4px' }, r.systems.map(s => h('div', {},
    h('h2', { style: 'margin:0 0 8px' }, s.name + ' · ' + s.games.length),
    h('div', { style: 'display:flex;flex-direction:column;gap:8px' }, s.games.slice(0, 300).map(x => h('button', { class: 'item f', 'data-key': 'miss:' + x.id, onclick: () => { const g = (S.recent || []).concat(S.favorites || []).find(y => y.id === x.id) || { id: x.id, name: x.name, system: s.id }; openCoverPicker(g, null); } },
      h('div', { class: 'grow' }, h('div', { class: 't' }, x.name), h('div', { class: 's' }, x.file))))),
    s.games.length > 300 ? h('p', { class: 'dim' }, 'Showing the first 300.') : null)));
  const o = openOverlay(h('div', { class: 'sheet', style: 'width:min(900px,100%)' }, h('div', { class: 'body', style: 'display:flex;flex-direction:column;gap:14px' },
    h('div', { class: 'eyebrow' }, 'Box art'), h('h1', { style: 'font-size:28px' }, total + (total === 1 ? ' game' : ' games') + ' with no box art'),
    h('p', { class: 'dim', style: 'margin:0' }, 'Pick a game to see covers for it, or search by its proper name. The cover you pick also gives the game its proper name in King Vegas (the file is never renamed).'),
    list, h('div', { class: 'btns' }, h('button', { class: 'btn f', onclick: () => closeOverlay(o) }, 'Close')))));
}

// A new cover (or name) for a game is shown at once everywhere it is on screen: the game page, and
// every card for that game behind it. Nothing is redrawn, so you stay exactly where you were (0.9.39).
async function coverSaved(g, image, artEl) {
  g.image = image;
  try { const n = await api('/api/game?id=' + encodeURIComponent(g.id)); if (n && n.name) g.name = n.name; } catch (e) {}
  const src = media(image) + '&v=' + Date.now();
  const page = [...document.querySelectorAll('#overlays .sheet[data-game]')].find(x => x.dataset.game === g.id);
  if (page) { const t = page.querySelector('.hero h1'); if (t) t.textContent = g.name; if (!artEl) artEl = page.querySelector('.art'); }
  if (!image) artEl = null;
  if (artEl) { const im = artEl.querySelector('img'); if (im) im.src = src; else artEl.replaceChildren(h('img', { src, alt: '' })); }
  for (const list of [S.recent, S.favorites, S.mostPlayed]) for (const x of (list || [])) if (x.id === g.id) { x.image = image; x.name = g.name; }
  document.querySelectorAll('[data-key="g:' + CSS.escape(g.id) + '"]').forEach(card => {
    const im = card.querySelector('img:not(.blur)'); const blur = card.querySelector('.blur');
    if (im) im.src = src; else { const na = card.querySelector('.noart'); if (na) na.replaceWith(h('div', { class: 'blur', style: `background-image:url("${src}")` }), h('img', { src, alt: '' })); }
    if (blur) blur.style.backgroundImage = `url("${src}")`;
  });
  // the library number moved on because of this change only: no need to redraw the page behind
  try { const st = await api('/api/status'); lastLibVer = st.libVer; S.libVer = st.libVer; viewStale = false; } catch (e) {}
  syncSoon();
}

// ---------- box art for one game: every matching cover in the library, from every region ----------
async function openCoverPicker(g, artEl, query) {
  const grid = h('div', { class: 'grid', style: 'grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:14px;max-height:56vh;overflow:auto;padding:6px' }, h('p', { class: 'dim' }, 'Looking in the box art library…'));
  const fileIn = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/gif,image/webp', style: 'display:none', onchange: async () => {
    const f = fileIn.files && fileIn.files[0]; if (!f) return;
    try { const b64 = await new Promise((ok, bad) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(',')[1]); r.onerror = bad; r.readAsDataURL(f); });
      const d = await api('/api/cover/upload?id=' + encodeURIComponent(g.id), { __raw: { b64, ext: '.' + ((f.name.split('.').pop() || 'png').toLowerCase()) } });
      closeOverlay(o); await coverSaved(g, d.image, artEl); toast('Box art saved for ' + g.name); }
    catch (e) { toast(e.message, true); } } });
  const webBtn = h('button', { class: 'btn f', onclick: () => api('/api/cover/web', { id: g.id }).then(() => toast('Opened a picture search in your web browser. Save the cover you like, then choose "Use my own picture".')).catch(e => toast(e.message, true)) }, 'Search the web');
  const ownBtn = h('button', { class: 'btn f', onclick: () => fileIn.click() }, 'Use my own picture');
  const note = h('p', { class: 'dim', style: 'margin:0;font-size:13px' });
  const searchBtn = h('button', { class: 'btn f', onclick: async () => { const q = await askText('Search for box art', 'Type the game\'s name the way it was sold (for example "Contra" or "Akumajou Densetsu").', query || ''); if (q !== null) { closeOverlay(o); openCoverPicker(g, artEl, q); } } }, 'Search by name');
  const o = openOverlay(h('div', { class: 'sheet', style: 'width:min(1100px,100%)' }, h('div', { class: 'body', style: 'display:flex;flex-direction:column;gap:14px' },
    h('div', { class: 'eyebrow' }, 'Box art'), h('h1', { style: 'font-size:26px' }, g.name),
    h('p', { class: 'dim', style: 'margin:0' }, 'Pick a cover to use it for this game. Covers from every region are shown. The picture it replaces is kept.'),
    grid, note, h('div', { class: 'btns' }, searchBtn, webBtn, ownBtn, h('button', { class: 'btn f', onclick: () => closeOverlay(o) }, 'Close'), fileIn))));
  let r;
  try { r = await api('/api/cover/options', { id: g.id, q: query || '' }); }
  catch (e) { grid.replaceChildren(h('p', { class: 'dim' }, e.message)); setFocus(searchBtn, true); return; }
  if (!o.isConnected) return;
  query = r.query;
  let saving = false;
  note.textContent = r.ssNote || '';
  if (!r.options || !r.options.length) { grid.replaceChildren(h('p', { class: 'dim' }, 'No covers found for "' + r.query + '". Try "Search by name" with a shorter or different name, or "Search the web".')); setFocus(searchBtn, true); return; }
  grid.replaceChildren(...r.options.map((op, i) => h('button', { class: 'card f', 'data-key': 'cov:' + i, style: 'width:auto;height:auto;display:flex;flex-direction:column;gap:6px;padding:8px;text-align:left',
      onclick: async () => {
        if (saving) return; saving = true;   // a second press while the first cover is still saving
        try { const res = await api('/api/cover/set', op.unity ? { id: g.id, unity: op.unity, title: op.title || '' } : op.ss ? { id: g.id, url: op.url } : { id: g.id, name: op.name }); if (o.isConnected) closeOverlay(o); await coverSaved(g, res.image, artEl); toast('Box art saved for ' + g.name); }
        catch (e) { toast(e.message, true); } finally { saving = false; } } },
    h('img', { src: op.url, alt: '', loading: 'lazy', style: 'width:100%;aspect-ratio:3/4;object-fit:contain;background:rgba(255,255,255,.04);border-radius:8px' }),
    h('div', { style: 'font-size:12px;line-height:1.3;color:var(--dim)' }, op.name))));
  setFocus(grid.firstElementChild, true);
}

function askText(title, help, initial, secret) {
  return new Promise(resolve => {
    let value = initial || '', shift = false;
    const input = h('input', { type: secret ? 'password' : 'text', value, spellcheck: 'false', autocomplete: 'off', style: 'flex:1;padding:14px 18px;border-radius:12px;background:rgba(255,255,255,.07);border:1px solid var(--line);font-size:19px;outline:none', oninput: () => { value = input.value; } });
    const keys = h('div', { class: 'keys', style: 'grid-template-columns:repeat(12,1fr);max-width:none' });
    const put = ch => { value = ch === '⌫' ? value.slice(0, -1) : value + ch; input.value = value; };
    const drawKeys = keep => { const set = (shift ? 'ABCDEFGHIJKLMNOPQRSTUVWXYZ' : 'abcdefghijklmnopqrstuvwxyz') + '0123456789' + '@._-!#$&*+?';
      keys.replaceChildren(...set.split('').map(c => h('button', { class: 'key f', 'data-key': 'ak:' + c.toLowerCase(), onclick: () => put(c) }, c)),
        h('button', { class: 'key f wide', 'data-key': 'ak:shift', onclick: () => { shift = !shift; drawKeys('ak:shift'); } }, shift ? 'abc' : 'ABC'),
        h('button', { class: 'key f wide', onclick: () => put(' ') }, 'Space'), h('button', { class: 'key f wide', onclick: () => put('⌫') }, '⌫ Delete'));
      if (keep) { const el = [...keys.children].find(e => e.getAttribute('data-key') === keep); if (el) setFocus(el, true); } };
    drawKeys();
    let done = false; const finish = v => { if (done) return; done = true; closeOverlay(o); resolve(v); };
    const o = openOverlay(h('div', { class: 'sheet', style: 'width:min(860px,100%)' }, h('div', { class: 'body', style: 'display:flex;flex-direction:column;gap:14px' },
      h('h1', { style: 'font-size:28px' }, title), help ? h('p', { class: 'dim', style: 'margin:0' }, help) : null,
      h('div', { style: 'display:flex' }, input), keys,
      h('div', { class: 'btns' }, h('button', { class: 'btn primary f', 'data-first': true, onclick: () => finish(value) }, 'Save'), h('button', { class: 'btn f', onclick: () => finish(null) }, 'Cancel')))),
      { onClose: () => { if (!done) { done = true; resolve(null); } } });
    setTimeout(() => { try { input.focus(); } catch (e) { } }, 0);   // so a physical keyboard types straight in
  });
}

// ---------- picture & play options ----------
// scope is 'global' (everything), 'sys:<id>' (one system) or 'game:<id>' (one game)
async function openTune(scope) {
  const list = h('div', { class: 'list', style: 'max-height:56vh;overflow-y:auto;padding:4px' });
  const head = h('div', {}), note = h('p', { class: 'dim', style: 'margin:0' });
  async function load(keepKey) {
    let t; try { t = await api('/api/tune?scope=' + encodeURIComponent(scope)); } catch (e) { return toast(e.message, true); }
    head.replaceChildren(h('div', { class: 'eyebrow', style: 'color:var(--gold);font-size:13px;letter-spacing:.16em;text-transform:uppercase;font-weight:700' }, 'Picture and play'), h('h1', { style: 'font-size:30px' }, t.title));
    note.textContent = t.note || (t.scope === 'global' ? 'These apply to every system unless a system or game has its own setting.' : 'Anything left on "Same as ' + t.parent + '" follows the wider setting.');
    const items = t.options.map(o => {
      const label = v => (o.choices.find(c => c.v === v) || {}).label || v;
      const cycle = t.scope === 'global' ? o.choices.map(c => c.v) : ['', ...o.choices.map(c => c.v)];
      const current = t.scope === 'global' ? o.effective : o.own;
      const next = cycle[(cycle.indexOf(current) + 1) % cycle.length];
      const shown = (t.scope !== 'global' && !o.own) ? 'Same as ' + t.parent + ' · ' + label(o.effective) : label(o.effective);
      return h('button', { class: 'item f', 'data-key': 't:' + o.key, onclick: async () => { try { await api('/api/tune/set', { scope: t.scope, key: o.key, value: next }); } catch (e) { toast(e.message, true); } load('t:' + o.key); } },
        h('div', { class: 'grow' }, h('div', { class: 't' }, o.label), h('div', { class: 's', style: 'white-space:normal' }, o.help)),
        h('span', { class: 'chip ' + ((t.scope === 'global' || o.own) ? 'ok' : '') }, shown));
    });
    const grouped = []; let lastGroup = null;
    t.options.forEach((o, i) => { if (o.group !== lastGroup) { lastGroup = o.group; grouped.push(h('h2', { style: 'margin:' + (i ? '14px' : '2px') + ' 4px 2px' }, o.group)); } grouped.push(items[i]); });
    list.replaceChildren(...grouped);
    const again = keepKey && [...list.children].find(e => e.getAttribute('data-key') === keepKey);
    setFocus(again || list.querySelector('.f'), !!again);
  }
  openOverlay(h('div', { class: 'sheet', style: 'width:min(820px,100%)' }, h('div', { class: 'body', style: 'display:flex;flex-direction:column;gap:14px' },
    head, note, list, h('div', { class: 'btns' }, h('button', { class: 'btn f', onclick: () => closeOverlay() }, 'Done')))));
  await load();
}
async function findCovers(system, retry) {
  try {
    const r = await api('/api/covers', { system: system || '', retry: !!retry }) || {};
    toast(`Checking only the ${r.checking} games with no box art.` + (r.have ? ` Skipping ${r.have} that already have it.` : '') + (r.skipped ? ` Skipping ${r.skipped} checked before with nothing found.` : '') + ' You can keep browsing.');
    pollStatus();
  }
  catch (e) { toast(e.message, true); }
}

// ---------- keeping in step with the program ----------
let status = {}, playingOverlay = null, pollTimer = 0;
// ---------- updates ----------
// When a newer version is waiting, say so once each time the launcher is opened.
let updateAsked = false;
function offerUpdate(u) {
  updateAsked = true;
  const go = h('button', { class: 'btn primary f', 'data-first': true, onclick: async () => {
    go.disabled = true; later.disabled = true; msg.textContent = 'Downloading the update… the launcher will close and open again by itself.';
    try { await api('/api/update', {}); } catch (e) { msg.textContent = e.message; later.disabled = false; later.textContent = 'Close'; }
  } }, 'Update now');
  const later = h('button', { class: 'btn f', onclick: () => closeOverlay() }, 'Later');
  const msg = h('p', { class: 'dim', style: 'margin:0' }, 'It takes a few seconds. Your games, saves and settings are not touched.');
  openOverlay(h('div', { class: 'sheet narrow' }, h('div', { class: 'body', style: 'display:flex;flex-direction:column;gap:14px' },
    h('div', {}, h('div', { style: 'color:var(--gold);font-size:13px;letter-spacing:.16em;text-transform:uppercase;font-weight:700' }, 'Update ready'), h('h1', { style: 'font-size:30px' }, 'Version ' + u.version + ' is out')),
    h('p', { class: 'dim', style: 'margin:0' }, 'You have version ' + S.version + '.'),
    u.notes ? h('p', { style: 'margin:0;white-space:pre-wrap;max-height:30vh;overflow:auto' }, u.notes) : null,
    msg, h('div', { class: 'btns' }, go, later))));
}

async function pollStatus() {
  clearTimeout(pollTimer);
  try {
    status = await api('/api/status');
    if (status.error) toast(status.error, true);
    if (status.update && !updateAsked && !introDone && !running && !status.running && !$('#overlays').lastElementChild) offerUpdate(status.update);
    if (!running && !status.running) padReport(status.pad);
    // a game started or stopped
    if (status.running && !running) {
      running = status.running; silence(); ambientUpdate();
      playingOverlay = openOverlay(h('div', { class: 'sheet narrow' }, h('div', { class: 'body nowplaying' }, h('div', { class: 'pulse' }),
        h('h2', {}, 'Now playing'), h('h1', { style: 'font-size:34px' }, running.name),
        h('p', { class: 'dim' }, 'The game is opening in its own window. To leave a game: on a keyboard, hold Esc for one second. On a controller, hold the two small middle buttons together for one second (View + Menu on Xbox, Share + Options on PlayStation, Minus + Plus on Switch Pro). For an emulator menu that only works with a mouse, click both sticks in together to use the controller as a mouse.'),
        h('div', { class: 'btns', style: 'justify-content:center;margin-top:16px' }, h('button', { class: 'btn danger', onclick: () => api('/api/stop', {}) }, 'Force close the game')))), { locked: true });
    } else if (!status.running && running) {
      running = null; launching = false; pad.blockUntil = performance.now() + 900;
      if (playingOverlay) { closeOverlay(playingOverlay); playingOverlay = null; }
      resumeSound(); ambientUpdate();
    }
    // downloads
    const active = (status.jobs || []).filter(j => j.stage !== 'done' && j.stage !== 'error');
    const pill = $('#jobs-pill'); pill.hidden = !active.length; if (active.length) pill.textContent = active[0].key === 'covers' ? active[0].label : active[0].label + ' · ' + jobText(active[0]);
    for (const j of status.jobs || []) {
      if (j._seen) continue;
      if (j.stage === 'error' && !seenJobs.has(j.key + j.error)) { seenJobs.add(j.key + j.error); delete pendingPlay[j.key]; toast(j.key === 'covers' ? j.error : j.label + ' could not be installed: ' + j.error, true); }
      if (j.stage === 'done' && j.key === 'covers' && !seenJobs.has('c' + j.label)) { seenJobs.add('c' + j.label); toast(j.label + '.'); }
      if (j.stage === 'done' && pendingPlay[j.key]) { const g = pendingPlay[j.key]; delete pendingPlay[j.key]; toast(j.label + ' is ready.'); play(g); }
    }
    if (status.libVer !== lastLibVer && !running) {
      lastLibVer = status.libVer;
      if (!$('#overlays').lastElementChild && here().view !== 'search') await refresh(); else { S = await api('/api/state'); viewStale = here().view !== 'search'; }
    } else if (here().view === 'emulators' && (active.length || hadActive) && !$('#overlays').lastElementChild) render(true);
    hadActive = active.length > 0;
  } catch (e) { /* the program was closed */ }
  const busy = running || (status.jobs || []).length || status.scanning;
  pollTimer = setTimeout(pollStatus, busy ? 1000 : 700);
}
let hadActive = false; const seenJobs = new Set();

// tell the program when this window is closed so it can shut down too
window.addEventListener('pagehide', () => { try { window.KVE.api('/api/bye', {}); } catch (e) {} });

// ---------- drifting lights + opening animation ----------
// Soft gold and pink lights that float upward. Used behind the menus (slow and
// faint) and in the opening animation (brighter, with a burst when the sign lights up).
function lights(canvas, opts) {
  const ctx = canvas.getContext('2d'); let dots = [], raf = 0, last = 0, running = false;
  const css = getComputedStyle(document.body), rgb = name => (css.getPropertyValue(name) || '').trim().split(/\s+/).join(',');
  const colors = opts.fixed || [rgb('--gold-rgb') || '246,196,83', rgb('--gold2-rgb') || '255,138,61', rgb('--accent-rgb') || '124,92,255', '255,255,255'];
  const size = () => { canvas.width = canvas.clientWidth; canvas.height = canvas.clientHeight; };
  const make = (burst) => { const w = canvas.width, h = canvas.height; const d = { x: Math.random() * w, y: burst ? h / 2 + (Math.random() - .5) * 80 : h + Math.random() * h, r: 2 + Math.random() * opts.maxR, c: colors[(Math.random() * colors.length) | 0], a: opts.alpha * (.35 + Math.random() * .65), vx: (Math.random() - .5) * 12, vy: -(8 + Math.random() * opts.speed), tw: Math.random() * 6 };
    if (burst) { const ang = Math.random() * Math.PI * 2, sp = 120 + Math.random() * 520; d.x = w / 2 + (Math.random() - .5) * w * .3; d.vx = Math.cos(ang) * sp; d.vy = Math.sin(ang) * sp * .6; d.life = 1.6; d.r = 1.5 + Math.random() * 4; d.a = .9; } return d; };
  function frame(t) {
    raf = requestAnimationFrame(frame);
    if (t - last < 33) return; const dt = Math.min(.1, (t - last) / 1000); last = t;
    const w = canvas.width, h = canvas.height; ctx.clearRect(0, 0, w, h); ctx.globalCompositeOperation = 'lighter';
    for (let i = dots.length - 1; i >= 0; i--) { const d = dots[i];
      d.x += d.vx * dt; d.y += d.vy * dt; d.tw += dt;
      let a = d.a * (.7 + .3 * Math.sin(d.tw * 1.7));
      if (d.life != null) { d.life -= dt; d.vx *= .97; d.vy = d.vy * .97 + 40 * dt; a = Math.max(0, d.life / 1.6) * d.a; if (d.life <= 0) { dots.splice(i, 1); continue; } }
      else if (d.y < -d.r * 4) { dots[i] = make(); dots[i].y = h + dots[i].r * 4; continue; }
      const g = ctx.createRadialGradient(d.x, d.y, 0, d.x, d.y, d.r * 4);
      g.addColorStop(0, `rgba(${d.c},${a})`); g.addColorStop(1, `rgba(${d.c},0)`);
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(d.x, d.y, d.r * 4, 0, 6.3); ctx.fill(); }
  }
  return {
    start() { if (running) return; running = true; size(); if (!dots.length) { for (let i = 0; i < opts.count; i++) { const d = make(); d.y = Math.random() * canvas.height; dots.push(d); } } last = performance.now(); raf = requestAnimationFrame(frame); },
    stop() { running = false; cancelAnimationFrame(raf); },
    burst(n) { for (let i = 0; i < n; i++) dots.push(make(true)); },
    resize: size,
  };
}
let ambient = lights($('#ambient'), { count: 26, maxR: 26, alpha: .11, speed: 14 });
function ambientUpdate(recolour) {
  if (recolour === true) { ambient.stop(); ambient = lights($('#ambient'), { count: 26, maxR: 26, alpha: .11, speed: 14 }); }
  if (document.hidden || running || !S || S.settings.noMotion || document.body.dataset.bgstyle !== 'lights') ambient.stop(); else ambient.start();
}
window.addEventListener('resize', () => ambient.resize());
document.addEventListener('visibilitychange', () => {});
document.addEventListener('visibilitychange', ambientUpdate);

// ---- the opening sound ----
// Everything is made by the program itself (no recording is shipped): a small "sound chip"
// with the square and triangle voices old consoles had.
function soundChip() {
  const ac = new (window.AudioContext || window.webkitAudioContext)();
  const out = ac.createGain(); out.gain.value = 0.85;
  // a touch of echo for an arcade-hall feel
  const delay = ac.createDelay(); delay.delayTime.value = 0.19; const fb = ac.createGain(); fb.gain.value = 0.26;
  out.connect(ac.destination); out.connect(delay); delay.connect(fb); fb.connect(delay); fb.connect(ac.destination);
  const t0 = ac.currentTime + 0.05;
  const tone = (freq, at, len, type, vol, slideTo) => { const o = ac.createOscillator(), g = ac.createGain(); o.type = type; o.frequency.setValueAtTime(freq, t0 + at);
    if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t0 + at + len);
    g.gain.setValueAtTime(0.0001, t0 + at); g.gain.linearRampToValueAtTime(vol, t0 + at + 0.012); g.gain.setValueAtTime(vol, t0 + at + len * 0.6); g.gain.exponentialRampToValueAtTime(0.0001, t0 + at + len);
    o.connect(g); g.connect(out); o.start(t0 + at); o.stop(t0 + at + len + 0.05); };
  const stop = () => { try { out.gain.cancelScheduledValues(ac.currentTime); out.gain.linearRampToValueAtTime(0, ac.currentTime + 0.25); fb.gain.value = 0; setTimeout(() => { if (ac.state !== 'closed') ac.close(); }, 500); } catch (e) {} };
  return { ac, tone, stop };
}
const NOTE = (() => { const names = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'], out = {};
  for (let o = 1; o <= 7; o++) names.forEach((n, i) => { out[n + o] = 440 * Math.pow(2, (i - 9) / 12 + (o - 4)); }); return out; })();

// "King Vegas" fanfare: an original eight-bit style jingle, about four seconds long.
function playTune() {
  const chip = soundChip(), s = 0.115, at = 0.30;   // s = length of one step in seconds
  const lead = [['C5', 0, 1], ['E5', 1, 1], ['G5', 2, 1], ['C6', 3, 1], ['E6', 4, 2], ['D6', 6, 1], ['C6', 7, 1],
    ['A5', 8, 2], ['C6', 10, 1], ['A5', 11, 1], ['B5', 12, 2], ['D6', 14, 2], ['G6', 16, 2], ['F6', 18, 1], ['D6', 19, 1],
    ['C6', 20, 1], ['E6', 21, 1], ['G6', 22, 1], ['C7', 23, 7]];
  for (const [n, step, len] of lead) { chip.tone(NOTE[n], at + step * s, len * s * 0.95, 'square', 0.12); chip.tone(NOTE[n] / 2, at + step * s, len * s * 0.9, 'square', 0.04); }
  const bass = [['C3', 0], ['C3', 2], ['C3', 4], ['G2', 6], ['F2', 8], ['F2', 10], ['G2', 12], ['G2', 14], ['G2', 16], ['B2', 18], ['C3', 20], ['C3', 22]];
  for (const [n, step] of bass) chip.tone(NOTE[n], at + step * s, s * 1.9, 'triangle', 0.2);
  chip.tone(NOTE.C3, at + 23 * s, s * 7, 'triangle', 0.22);
  for (const n of ['E5', 'G5', 'C6']) chip.tone(NOTE[n], at + 23 * s, s * 7, 'triangle', 0.07);       // the closing chord
  chip.tone(NOTE.C7, at + 23 * s, 0.5, 'sine', 0.05, NOTE.C7 * 2);                                    // a little sparkle on top
  setTimeout(() => { try { if (chip.ac.state !== 'closed') chip.ac.close(); } catch (e) {} }, 6500);
  return chip.stop;
}
// The earlier sound: a neon sign humming up, a click per letter, then a chord.
function playHum(steps) {
  const chip = soundChip();
  chip.tone(55, 0, 2.6, 'sawtooth', 0.05, 110);
  steps.forEach((at, i) => { chip.tone(1800 + i * 40, at, 0.05, 'square', 0.025); chip.tone(220 + i * 18, at, 0.22, 'triangle', 0.06); });
  [261.63, 329.63, 392, 523.25, 783.99].forEach((f, i) => chip.tone(f, 2.5 + i * 0.05, 2.2, 'sine', 0.1));
  setTimeout(() => { try { if (chip.ac.state !== 'closed') chip.ac.close(); } catch (e) {} }, 6500);
  return chip.stop;
}
// The newer sounds (the same ones the Xbox version has).
const finish = chip => { setTimeout(() => { try { if (chip.ac.state !== 'closed') chip.ac.close(); } catch (e) {} }, 7000); return chip.stop; };
// "Insert coin": a coin drops in, the machine powers up, then a short "ready" call.
function playCoin() {
  const c = soundChip(), t = c.tone;
  t(NOTE.B5, .2, .07, 'square', .1); t(NOTE.E6, .27, .45, 'square', .1);
  t(180, .85, .55, 'square', .045, 1500); t(90, .85, .55, 'triangle', .12, 360);
  ['G5', 'C6', 'E6', 'G6'].forEach((n, i) => t(NOTE[n], 1.55 + i * .13, .12, 'square', .1));
  t(NOTE.C7, 2.1, 1.1, 'square', .085); t(NOTE.C4, 2.1, 1.2, 'triangle', .22);
  for (const n of ['C5', 'E5', 'G5']) t(NOTE[n], 2.1, 1.2, 'triangle', .06);
  return finish(c);
}
// "Slot machine": the reels spin, stop one by one, and the win bells ring.
function playJackpot() {
  const c = soundChip(), t = c.tone;
  let at = .15;
  for (let i = 0; i < 22; i++) { t(2400, at, .025, 'square', .03); t(170, at, .04, 'triangle', .08); at += .06 + i * .002; }
  for (const stop of [1.75, 2.15, 2.55]) { t(120, stop, .14, 'triangle', .26, 70); t(NOTE.G6, stop, .3, 'sine', .1); }
  const bells = ['E6', 'G6', 'C7'];
  for (let i = 0; i < 14; i++) { const f = NOTE[bells[i % 3]]; t(f, 2.95 + i * .07, .32, 'sine', .07); t(f * 2.76, 2.95 + i * .07, .18, 'sine', .018); }
  for (const n of ['C4', 'E5', 'G5', 'C6']) t(NOTE[n], 3.05, 1.8, n === 'C4' ? 'triangle' : 'sine', n === 'C4' ? .2 : .07);
  return finish(c);
}
// "Synthwave": a warm chord swells in over a pulsing bass and a quick arpeggio.
function playSynth() {
  const c = soundChip(), t = c.tone;
  for (const n of ['A2', 'E3', 'A3', 'C4', 'E4']) t(NOTE[n], 0, 2.5, 'sawtooth', .022);
  for (const n of ['F2', 'C3', 'F3', 'A3', 'C4']) t(NOTE[n], 2.4, 1.3, 'sawtooth', .022);
  for (const n of ['C3', 'G3', 'C4', 'E4', 'G4']) t(NOTE[n], 3.6, 2.3, 'sawtooth', .024);
  for (let i = 0; i < 38; i++) { const at = i * .15; t(NOTE[at < 2.4 ? 'A1' : at < 3.6 ? 'F1' : 'C2'], at, .12, 'triangle', .2); }
  const arpA = ['A4', 'C5', 'E5', 'A5'], arpF = ['F4', 'A4', 'C5', 'F5'], arpC = ['C5', 'E5', 'G5', 'C6'];
  for (let i = 0; i < 27; i++) { const at = .6 + i * .15, set = at < 2.4 ? arpA : at < 3.6 ? arpF : arpC; t(NOTE[set[i % 4]], at, .11, 'square', .04); }
  t(NOTE.C7, 4.2, .9, 'sine', .04, NOTE.C7 * 2);
  return finish(c);
}
// "Grand chimes": soft bells climbing over a low swell, like doors opening on a big hall.
function playChimes() {
  const c = soundChip(), t = c.tone;
  t(NOTE.C3, 0, 3.8, 'triangle', .15); t(NOTE.G3, .8, 3.0, 'triangle', .08);
  ['C5', 'E5', 'G5', 'C6', 'E6', 'G6', 'C7'].forEach((n, i) => { const f = NOTE[n], at = .2 + i * .18; t(f, at, 1.7, 'sine', .08); t(f * 2, at, .9, 'sine', .022); t(f * 3, at, .5, 'sine', .01); });
  for (const n of ['C6', 'E6', 'G6']) t(NOTE[n], 1.7, 2.2, 'sine', .045);
  return finish(c);
}
const SOUND_ORDER = ['tune', 'coin', 'jackpot', 'synth', 'chimes', 'hum', 'off'];
const SOUND_NAMES = { tune: 'Arcade fanfare', coin: 'Insert coin', jackpot: 'Slot machine', synth: 'Synthwave', chimes: 'Grand chimes', hum: 'Neon sign', off: 'Silent' };
function builtInSound(choice, steps) {
  return ({ coin: playCoin, jackpot: playJackpot, synth: playSynth, chimes: playChimes, hum: () => playHum(steps) }[choice] || playTune)();
}
// Settings: hear a sound straight away when it is picked.
let previewStop = null;
function previewSound(choice) {
  try { if (previewStop) previewStop(); } catch (e) {}
  previewStop = null;
  if (choice === 'off') return;
  try { previewStop = builtInSound(choice, Array.from({ length: 9 }, (_, i) => 1.25 + i * .12)); } catch (e) {}
}
const SOUND_ABOUT = { tune: 'An eight-bit style jingle, about four seconds long.', coin: 'A coin drops in, the machine powers up, then a short "ready" call.', jackpot: 'The reels spin, stop one by one, and the win bells ring.', synth: 'A warm chord swells over a pulsing bass and a quick arpeggio.', chimes: 'Soft bells climbing over a low swell.', hum: 'A neon sign hums on, a click for every letter, then a chord.', off: 'No sound when King Vegas opens.' };
// The list of opening sounds: highlight one to hear it, then pick it.
function openSoundPicker(current, save) {
  let ticket = 0, o = null;
  const rows = SOUND_ORDER.map(id => {
    const b = h('button', { class: 'item f', 'data-key': 'snd:' + id, ...(id === current ? { 'data-first': true } : {}), onclick: () => { ticket++; closeOverlay(o); save({ introSound: id }); toast('Opening sound: ' + SOUND_NAMES[id]); } },
      h('div', { class: 'grow' }, h('div', { class: 't' }, SOUND_NAMES[id]), h('div', { class: 's' }, SOUND_ABOUT[id])), id === current ? h('span', { class: 'chip ok' }, 'In use') : null);
    b._onFocus = () => { const mine = ++ticket; setTimeout(() => { if (mine === ticket && o && o.isConnected) previewSound(id); }, 350); };
    b.addEventListener('mouseenter', () => { if (cur !== b) setFocus(b, true); });
    return b;
  });
  o = openOverlay(h('div', { class: 'sheet', style: 'width:min(680px,100%)' }, h('div', { class: 'body', style: 'display:flex;flex-direction:column;gap:12px' },
    h('div', { class: 'eyebrow' }, 'Opening sound'), h('h1', { style: 'font-size:28px' }, 'Pick a sound'),
    h('p', { class: 'dim', style: 'margin:0' }, 'Highlight a sound (or point at it) to hear it. Click or press A to use it.'),
    h('div', { class: 'list', style: 'display:flex;flex-direction:column;gap:10px' }, rows),
    h('div', { class: 'btns' }, h('button', { class: 'btn f', onclick: () => closeOverlay(o) }, 'Cancel')))),
    { onClose: () => { ticket++; try { if (previewStop) previewStop(); } catch (e) {} previewStop = null; } });
}
// Which sound to play: your own file if you put one next to the program, else the chosen built-in one.
function introSound(steps) {
  const cfg = (S && S.settings) || window.KV || {};
  const choice = cfg.introSound || 'tune';
  try {
    if (choice === 'off') return () => {};
    if (cfg.customSound) {
      const a = new Audio('/intro-sound'); a.volume = 0.7; let fallback = null;
      a.play().catch(() => { fallback = playTune(); });
      return () => { try { const t = setInterval(() => { a.volume = Math.max(0, a.volume - 0.1); if (a.volume <= 0.01) { clearInterval(t); a.pause(); } }, 40); } catch (e) {} if (fallback) fallback(); };
    }
    return builtInSound(choice, steps);
  } catch (e) { return () => {}; }
}

let introDone = null;
const INTRO_STYLES = ['neon', 'jackpot', 'arcade', 'spotlight'];
function playIntro(forceStyle) {
  const el = $('#intro'), name = $('#intro-name');
  let style = forceStyle || currentLook().intro || 'neon';
  if (style === 'random' || !INTRO_STYLES.includes(style)) style = INTRO_STYLES[Math.floor(Math.random() * INTRO_STYLES.length)];
  return new Promise(resolve => {
    el.dataset.style = style;
    el.hidden = false; el.classList.remove('out'); el.classList.add('play');
    // restart the CSS animations each time it is shown
    el.querySelectorAll('.intro-sign, .intro-rays, .intro-skip').forEach(n => { const c = n.cloneNode(true); n.replaceWith(c); });
    const nameEl = $('#intro-name'); nameEl.replaceChildren(...'KING VEGAS'.split('').map(ch => h('span', { class: ch === ' ' ? 'gap' : '' }, ch === ' ' ? '' : ch)));
    const letters = [...nameEl.querySelectorAll('span:not(.gap)')];
    // each welcome screen brings the letters in its own way
    const steps = letters.map((_, i) => style === 'arcade' ? 0.9 + i * 0.1 : style === 'jackpot' ? 1.0 + i * 0.17 : style === 'spotlight' ? 0 : 1.25 + i * 0.12);
    const sparkle = { neon: ['246,196,83', '255,138,61', '255,79,163', '124,92,255'], jackpot: ['255,217,120', '255,170,60', '255,240,190'], arcade: ['255,43,214', '25,230,255', '255,225,77'], spotlight: ['255,243,201', '241,207,122'] }[style];
    const fx = lights($('#intro-fx'), { count: style === 'neon' ? 46 : style === 'jackpot' ? 30 : style === 'arcade' ? 0 : 18, maxR: style === 'spotlight' ? 5 : 14, alpha: style === 'spotlight' ? .35 : .5, speed: 60, fixed: sparkle }); fx.start();
    const stopSound = introSound(steps);
    // your own song plays over the intro only; it fades out when the menus appear (or a game starts)
    if (((S && S.settings) || window.KV || {}).customSound) introStopper = stopSound;
    const timers = [];
    if (style === 'jackpot') {
      // the reels: every letter flickers through others until its turn to stop
      const pool = 'KINGVEAS7$★♛'; const final = letters.map(l => l.textContent);
      letters.forEach(l => l.classList.add('spin'));
      const spin = setInterval(() => letters.forEach(l => { if (l.classList.contains('spin')) l.textContent = pool[Math.floor(Math.random() * pool.length)]; }), 55);
      timers.push(spin);
      steps.forEach((at, i) => timers.push(setTimeout(() => { letters[i].textContent = final[i]; letters[i].classList.remove('spin'); letters[i].classList.add('on'); if (i === letters.length - 1) { clearInterval(spin); fx.burst(160); } }, at * 1000)));
    } else {
      steps.forEach((at, i) => timers.push(setTimeout(() => letters[i].classList.add('on'), at * 1000)));
      if (style !== 'arcade') timers.push(setTimeout(() => fx.burst(style === 'spotlight' ? 60 : 120), 2500));
    }
    let over = false;
    const finish = (skipped) => { if (over) return; over = true; timers.forEach(t => { clearTimeout(t); clearInterval(t); }); if (skipped || introStopper === stopSound) { stopSound(); introStopper = null; }
      el.classList.add('out'); pad.blockUntil = performance.now() + 600;
      setTimeout(() => { el.hidden = true; el.classList.remove('play'); fx.stop(); introDone = null; resolve(); resumeSound(); }, 1300); };
    introDone = () => finish(true);
    timers.push(setTimeout(() => finish(false), 4000));
  });
}
const skipIntro = e => { if (introDone) { introDone(); if (e) { e.preventDefault(); e.stopPropagation(); } } };
window.addEventListener('keydown', skipIntro, true);
window.addEventListener('mousedown', skipIntro, true);

// Arrow buttons at the ends of a shelf, for scrolling it sideways with the mouse.
const shelfArrows = [h('button', { class: 'shelf-arrow left' }, '‹'), h('button', { class: 'shelf-arrow right' }, '›')];
let shelfRow = null;
shelfArrows.forEach((btn, i) => { btn.hidden = true; document.body.append(btn);
  btn.addEventListener('click', () => { if (shelfRow) shelfRow.scrollBy({ left: (i ? 1 : -1) * shelfRow.clientWidth * 0.8, behavior: 'smooth' }); }); });
function placeShelfArrows(row) {
  shelfRow = row;
  const show = row && input.mode !== 'pad' && row.scrollWidth > row.clientWidth + 8 && !$('#overlays').lastElementChild;
  if (!show) { shelfArrows.forEach(b => b.hidden = true); return; }
  const r = row.getBoundingClientRect();
  shelfArrows[0].hidden = row.scrollLeft < 8; shelfArrows[1].hidden = row.scrollLeft + row.clientWidth > row.scrollWidth - 8;
  // keep both arrows over the games (never over the sidebar), so the pointer can reach them
  const v = ($('#view') || row).getBoundingClientRect();
  shelfArrows[0].style.left = (Math.max(r.left, v.left) + 12) + 'px';
  shelfArrows[1].style.right = (Math.max(0, window.innerWidth - Math.min(r.right, v.right)) + 12) + 'px';
  shelfArrows.forEach(b => { b.style.top = (r.top + r.height / 2 - 28) + 'px'; });
}
document.addEventListener('mousemove', e => {
  if (shelfArrows.includes(e.target)) return;
  const sec = e.target.closest && e.target.closest('#view .section'); placeShelfArrows(sec ? sec.querySelector('.row') : null);
});
document.addEventListener('scroll', () => placeShelfArrows(shelfRow && shelfRow.isConnected ? shelfRow : null), true);

// Shelves can also be dragged sideways with the mouse, like a touch screen.
// (Shift + mouse wheel and a tilting wheel scroll them sideways too; the plain wheel scrolls the page up and down.)
const drag = { row: null, x: 0, left: 0, moved: false };
document.addEventListener('mousedown', e => { const row = e.button === 0 && e.target.closest && e.target.closest('#view .row'); if (row) Object.assign(drag, { row, x: e.clientX, left: row.scrollLeft, moved: false }); });
document.addEventListener('mousemove', e => {
  if (!drag.row) return;
  if (!(e.buttons & 1)) { drag.row.style.scrollBehavior = ''; drag.row = null; return; }
  const dx = e.clientX - drag.x;
  if (!drag.moved && Math.abs(dx) < 8) return;
  drag.moved = true; drag.row.style.scrollBehavior = 'auto'; drag.row.scrollLeft = drag.left - dx; e.preventDefault();
});
document.addEventListener('mouseup', () => { if (drag.row) { drag.row.style.scrollBehavior = ''; drag.row = null; setTimeout(() => { drag.moved = false; }, 0); } });
// letting go after a drag must not count as a click on the game under the pointer
document.addEventListener('click', e => { if (drag.moved) { e.stopPropagation(); e.preventDefault(); drag.moved = false; } }, true);
document.addEventListener('dragstart', e => { if (e.target.closest && e.target.closest('#view .row')) e.preventDefault(); });

function tick() { $('#clock').textContent = new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }); }
setInterval(tick, 10000); tick();

(async function start() {
  // The welcome screen is the first thing shown, before anything else is loaded or drawn.
  // (Whether it is switched off is remembered in the window itself so there is no wait to find out.)
  applyLook();
  const before = placeFromBefore();
  const wanted = !(window.KV && window.KV.noIntro) && !before;
  if (wanted && !location.hash.includes('nointro')) playIntro(); else $('#intro').hidden = true;
  // Once this first picture is really on screen, tell the program so it can lift its black start-up sheet.
  requestAnimationFrame(() => requestAnimationFrame(() => { api('/api/ready', {}).catch(() => {}); }));
  S = await api('/api/state'); lastLibVer = S.libVer; rememberIntroChoice();
  if (before) { stack = before.stack; if (before.key) { here().key = before.key; } }
  render(); pollStatus(); ambientUpdate();
  const gp0 = connectedPad(); setInputMode(gp0 ? 'pad' : 'kbm', gp0); document.body.classList.add(gp0 ? 'mode-pad' : 'mode-kbm'); $('#input-pill').textContent = labels().name;
  whatsNew();
})();

// ---- "What's new": shown once, the first time a new version opens ----
const WHATS_NEW = {
  '1.0.0': [
    'King Vegas 1.0: one King Vegas for the PC and the Xbox. The same screens, favorites, profiles, collections and play time on both.',
    'New: Quick Resume. Games you left in RetroArch show the moment you stopped, and one press picks up right there.',
    'New home layouts: Casino Floor (every system is a slot machine), XMB and Cover Flow. Settings > Look and feel > Layout.',
    'New: High Roller card. Your play time turns into chips and VIP levels, from Bronze to High Roller.',
    'New: mark games Beaten or Mastered, and a "Been a while" row for old favorites you have not played lately.',
    'New: sort and filter any system, search from anywhere (Ctrl+K, or LB + RB together), game manuals and game music.',
  ],
  '0.9.41': [
    'New: gamer pictures. Give every profile its own picture from 36 neon designs: warriors, beasts, space, street, retro and Vegas. Settings > Profiles > Picture.',
  ],
  '0.9.40': [
    'With the menu down the side: pressing left on the first game of any row in a list of games now goes straight to the menu, wherever you are in the list. No more scrolling back to the top first.',
  ],
  '0.9.39': [
    'Fixed: picking a new cover in Box art no longer sends you back to Home. The game page stays open with the new cover, and you stay in the same place in the list.',
    'New: My Collections. Press "Collections" on any game\'s page to put it in your own lists, like "Fighters" or "Party games". They show as rows on Home.',
    'New: kid profiles. In Settings > Profiles, make a profile a kid profile. Kids only see games that are not hidden from them (press "Hide from kids" on a game\'s page) and no Settings or Emulators. A grown-ups\' PIN can be set too.',
    'New: King Vegas on the PC and on the Xbox share favorites, play time, names, collections and hidden games through a small file next to your games folders (kingvegas-shared.json).',
    'New: achievements on game pages. Add your RetroAchievements Web API key in Settings to see your progress and trophies for each game.',
    'If the window ever has to load again, you come back to the page you were on instead of Home.',
  ],
  '0.9.38': [
    'Safer: if your games drive is not plugged in when King Vegas starts, your saved folders are kept instead of being replaced, and a damaged settings file is kept as a copy instead of being thrown away.',
    'PC games started from a shortcut now open without a black console window, come to the front properly, and close from the menu.',
    'Two different games in different folders with the same file name (like two "Disc 1" files) now both show up.',
    'Smoother: changing the look no longer re-reads every game folder, leaving a page while its games are loading no longer moves you, and pressing Play twice no longer causes an error.',
  ],
  '0.9.37': [
    'Small fixes from a full check: choosing "your own picture" as the background without a picture now keeps the theme background, and a settings save that fails is noted in the log.',
  ],
  '0.9.36': [
    'With 3D cases on, the whole cover now fits inside the case, so no box art gets cut off.',
    'The arrow for scrolling a row to the left now sits over the games instead of on the sidebar, so the mouse can reach it.',
  ],
  '0.9.34': [
    'PC Games can also hold games played in a web browser (an Internet shortcut, .url). They open full screen in their own window, and closing it brings you back to King Vegas. Friday Fighters is the first one.',
  ],
  '0.9.33': [
    'New system: PC Games. Put each Windows game in its own folder inside roms\\windows and King Vegas starts it like any other game (shortcuts work too).',
  ],
  '0.9.32': [
    '3D game cases are drawn a new way, so every case shows its box art on big screens too.',
  ],
  '0.9.31': [
    '3D game cases: the box art now shows on every case, not only on the game you are on.',
  ],
  '0.9.30': [
    'King Vegas now opens one window with the crown on the taskbar, instead of two.',
  ],
  '0.9.29': [
    'Home: Continue playing, Game of the day, Your most played, and ready-made collections like Mario games, Fighting games and 2-player games.',
    'Spin the wheel: press View (or R) and a slot machine picks a game for you. On a system page it picks from that system.',
    'Game pages show a title screen and an in-game picture, and a star rating when the game has one.',
    'New in Settings > Look and feel: Cover shine, 3D game cases, System colours, Time of day, Year and rating badges, Menu sounds, Background music and a Screensaver.',
    'Three new moving backgrounds: Starfield, Neon city and Arcade at night.',
    'Profiles: "Who\'s playing?" Each person gets their own favorites. Add people in Settings > Profiles.',
  ],
  '0.9.28': [
    'With the Side menu layout, pressing left on the first game in a row now goes over to the menu.',
  ],
  '0.9.27': [
    'New: an Update button for each installed emulator in the Emulators tab. It downloads the newest version and puts it over the old one; the emulator\'s settings and saves stay.',
  ],
  '0.9.26': [
    'New: KytyPS5, a second early test PS5 emulator, as a backup. Install it in the Emulators tab; pick it on a PS5 game\'s page when SharpEmu can\'t run that game.',
  ],
  '0.9.25': [
    'PS5 game folders can be named like "Hades.ps5" (so RetroBat lists them too); King Vegas shows just "Hades".',
  ],
  '0.9.24': [
    'New: PlayStation 5, with SharpEmu as an early test emulator. Put each PS5 game folder (the one with eboot.bin inside) in roms\\ps5 (name the folder like Hades.ps5 so RetroBat sees it too). Only some smaller games play for now; the list is at sharpemu.app/compatibility.',
  ],
  '0.9.23': [
    'Picking a new cover in Box art now always replaces the old picture in every list, straight away.',
  ],
  '0.9.22': [
    'Xbox 360 box art is now found by each game\'s own title ID (like on the Xbox), so games Xbox Unity spells differently get their covers too. Run Settings > "Check again for box art".',
    'On an Xbox 360 game\'s Box art screen, the covers for that exact game are shown first ("Xbox Unity · this game").',
  ],
  '0.9.21': [
    'A cover you pick in Box art now shows straight away everywhere, instead of the old picture coming back.',
  ],
  '0.9.20': [
    'Games on two or more discs now show once. On GameCube, Dolphin switches to the next disc by itself when the game asks. On PlayStation, pick the next disc from the emulator\'s menu (DuckStation: Change Disc; RetroArch: Quick Menu > Disc Control).',
  ],
  '0.9.19': [
    'Xbox 360 games kept as folders now show once each, with their real names, instead of every helper program inside them ("dash", "default", "Guide…"). Box art for them is found again: run Settings > "Check again for box art".',
  ],
  '0.9.18': [
    'New Favorites tab at the top: every game you starred, from every system, in one place. Press ' + 'Y (or F on the keyboard) on any game to add it or take it off.',
  ],
  '0.9.17': [
    'Box art is now found for games with "&" in the name (like "Beyond Good & Evil"). Run Settings > "Check again for box art".',
    'If the games drive comes back with a different letter (or is plugged into another computer, like a laptop), King Vegas finds it again by itself and keeps your favorites and settings.',
  ],
  '0.9.16': [
    'Changing a setting no longer jumps the page; you stay on the setting you changed.',
    'New: Settings > "Games with no box art" lists every game still missing a cover. Pick one to choose its cover or search by its proper name.',
    'New: "Rename" on every game\'s page. It changes the name King Vegas shows and searches with; the file itself is never renamed, so saves, favorites and play times stay.',
    'Picking a cover also gives the game its proper name (for example "Darkness, The" becomes "The Darkness").',
    'Xbox 360 box art is found for more games: names written differently ("Darkness, The", "Battlefield 2 - Modern Combat") are now matched. Run Settings > "Check again for box art".',
  ],
  '0.9.15': [
    'Xbox 360 box art now comes from Xbox Unity, the cover database Xbox 360 dashboards use (the main library has almost no Xbox 360 covers). Run Settings > "Check again for box art".',
  ],
  '0.9.14': [
    'Smarter box art search: it now reads the whole picture library for each system and matches games by title, so games from Japan, Europe and other regions get their covers, even with short region codes like (J) or small spelling differences.',
    'New setting: Box art region. By default each game gets the cover from its own region.',
    'Tip: run Settings > "Check again for box art" once to look again for games that had no cover before.',
    'New: ScreenScraper, a second box art library, in Settings > ScreenScraper account. It switches on once ScreenScraper approves King Vegas.',
    'New: on a game\'s Box art screen, "Search the web" and "Use my own picture" for games no library has.',
    'New: "Box art" on every game\'s page. It shows every matching cover from every region (and lets you search by name), so you can pick the one you want.',
  ],
  '0.9.13': [
    'Opening sound now opens a list: highlight a sound to hear it, then pick it.',
  ],
  '0.9.12': [
    'New name: King Vegas Launcher.',
    'A Quit button at the top of the screen.',
    'Four new opening sounds: Insert coin, Slot machine, Synthwave and Grand chimes. Pick one in Settings > Opening sound; you hear each one as you choose it.',
    'Pressing down from a row of games now goes to the very next row, even a short one.',
    'Opening King Vegas no longer opens a second window, and its taskbar icon is the crown.',
  ],
};
async function whatsNew() {
  if (!S || !S.settings || S.settings.seenVersion === S.version) return;
  const newer = (a, b) => { const pa = a.split('.').map(Number), pb = b.split('.').map(Number); for (let i = 0; i < Math.max(pa.length, pb.length); i++) { const x = pa[i] || 0, y = pb[i] || 0; if (x !== y) return x > y; } return false; };
  const seen = S.settings.seenVersion || '';
  const versions = Object.keys(WHATS_NEW).filter(v => !newer(v, S.version) && (!seen || newer(v, seen))).sort((a, b) => newer(a, b) ? -1 : 1);
  api('/api/seen', {}).catch(() => {});
  if (!versions.length) return;
  const notes = versions.flatMap(v => versions.length > 1 ? [{ head: 'Version ' + v }, ...WHATS_NEW[v]] : WHATS_NEW[v]);
  while (introDone || $('#overlays').lastElementChild) await new Promise(r => setTimeout(r, 500));
  const o = openOverlay(h('div', { class: 'sheet', style: 'width:min(640px,100%)' }, h('div', { class: 'body', style: 'display:flex;flex-direction:column;gap:14px' },
    h('div', { class: 'eyebrow' }, 'Version ' + S.version), h('h1', { style: 'font-size:28px' }, "What's new"),
    h('ul', { style: 'margin:0;padding-left:22px;line-height:1.6' }, notes.map(n => typeof n === 'string' ? h('li', {}, n) : h('li', { style: 'list-style:none;margin-left:-22px;margin-top:6px;color:var(--gold);font-weight:700' }, n.head))),
    h('div', { class: 'btns' }, h('button', { class: 'btn primary f', 'data-first': true, onclick: () => closeOverlay(o) }, 'Got it')))));
}

// ---------- sharing with the Xbox: changes are sent to the shared file a moment after they happen ----------
let syncTimer = 0;
function syncSoon() { clearTimeout(syncTimer); syncTimer = setTimeout(() => { api('/api/sync', {}).catch(() => {}); }, 1500); }

// ---------- My Collections (0.9.39): your own lists of games, shown as rows on Home ----------
async function openCollectionPicker(g) {
  let list;
  try { list = await api('/api/collections-for', { id: g.id }); } catch (e) { toast(e.message, true); return; }
  const items = h('div', { class: 'list' });
  const draw = () => items.replaceChildren(
    ...list.map((c, i) => h('button', { class: 'item f', 'data-key': 'col:' + i, 'data-first': i === 0 ? true : null, onclick: async () => {
      try { await api('/api/collection', { action: c.has ? 'remove' : 'add', name: c.name, id: g.id }); c.has = !c.has; draw(); setFocus(items.querySelector('[data-key="col:' + i + '"]'), true); toast(c.has ? 'Added to ' + c.name : 'Taken out of ' + c.name); collectionsChanged(); }
      catch (e) { toast(e.message, true); } } },
      h('div', { class: 'grow' }, h('div', { class: 't' }, c.name)), h('span', { class: 'chip ' + (c.has ? 'ok' : '') }, c.has ? '✓ In it' : 'Add'))),
    h('button', { class: 'item f', 'data-key': 'col:new', 'data-first': list.length ? null : true, onclick: async () => {
      const n = await askText('New collection', 'A name for your list, like "Fighters", "Party games" or "Finish these".', ''); if (!n) return;
      try { await api('/api/collection', { action: 'create', newName: n, id: g.id }); list.push({ name: n, has: true }); list.sort((a, b) => a.name.toLowerCase() < b.name.toLowerCase() ? -1 : 1); draw(); toast('Made ' + n + ' and added ' + g.name); collectionsChanged(); }
      catch (e) { toast(e.message, true); } } },
      h('div', { class: 'grow' }, h('div', { class: 't' }, '+ New collection'), h('div', { class: 's' }, 'Starts a new list with this game in it.'))));
  draw();
  const o = openOverlay(h('div', { class: 'sheet', style: 'width:min(640px,100%)' }, h('div', { class: 'body', style: 'display:flex;flex-direction:column;gap:14px' },
    h('div', {}, h('div', { class: 'eyebrow' }, 'My Collections'), h('h1', { style: 'font-size:26px' }, g.name)),
    h('p', { class: 'dim', style: 'margin:0' }, 'Pick the lists this game belongs in. Your collections show as rows on Home, and on the Xbox too.'),
    items, h('div', { class: 'btns' }, h('button', { class: 'btn f', onclick: () => closeOverlay(o) }, 'Done')))));
}
// Home shows the change once the windows on top are closed (keeping your place).
function collectionsChanged() { viewStale = here().view !== 'search'; syncSoon(); }

function manageCollections() {
  const cols = S.myCollections || [];
  const list = h('div', { class: 'list' },
    cols.length ? null : h('p', { class: 'dim' }, 'No collections yet. Open any game and press "Collections" to start one.'),
    cols.map((c, i) => h('div', { class: 'item' },
      h('div', { class: 'grow' }, h('div', { class: 't' }, c.name), h('div', { class: 's' }, c.count + (c.count === 1 ? ' game' : ' games'))),
      h('button', { class: 'btn small f', 'data-first': i === 0 ? true : null, onclick: async () => { const nn = await askText('Rename ' + c.name, 'The new name for this collection.', c.name); if (!nn || nn === c.name) return;
        try { await api('/api/collection', { action: 'rename', name: c.name, newName: nn }); closeOverlay(o); await refresh(); syncSoon(); manageCollections(); } catch (e) { toast(e.message, true); } } }, 'Rename'),
      h('button', { class: 'btn small danger f', onclick: async () => {
        try { await api('/api/collection', { action: 'delete', name: c.name }); closeOverlay(o); await refresh(); syncSoon(); manageCollections(); toast('Deleted ' + c.name + '. The games themselves are not touched.'); } catch (e) { toast(e.message, true); } } }, 'Delete'))));
  const o = openOverlay(h('div', { class: 'sheet', style: 'width:min(760px,100%)' }, h('div', { class: 'body', style: 'display:flex;flex-direction:column;gap:14px' },
    h('div', {}, h('div', { class: 'eyebrow' }, 'Settings'), h('h1', { style: 'font-size:30px' }, 'My Collections')),
    list, h('div', { class: 'btns' }, h('button', { class: 'btn f', 'data-first': cols.length ? null : true, onclick: () => closeOverlay(o) }, 'Done')))));
}

// ---------- RetroAchievements on the game page (0.9.39) ----------
function achievementsPanel(g) {
  const box = h('div', { class: 'ra-box' });
  if (!S.raSet) return null;
  box.append(h('div', { class: 'dim', style: 'font-size:13px' }, 'Looking up achievements…'));
  api('/api/achievements', { id: g.id }).then(r => {
    if (!box.isConnected) return;
    if (r.setup || r.none) { box.replaceChildren(r.none ? h('div', { class: 'dim', style: 'font-size:13px' }, '🏆 ' + r.why) : ''); return; }
    const pct = r.total ? Math.round(100 * r.earned / r.total) : 0;
    const more = h('button', { class: 'btn small f', onclick: () => openAchievements(g, r) }, 'See all ' + r.total);
    box.replaceChildren(h('div', { class: 'ra-head' },
      h('span', { class: 'ra-t' }, '🏆 ' + r.earned + ' of ' + r.total + ' achievements'), h('span', { class: 'dim' }, r.points + ' / ' + r.totalPoints + ' points'), more),
      h('div', { class: 'ra-bar' }, h('i', { style: 'width:' + pct + '%' })),
      h('div', { class: 'ra-badges' }, r.list.slice(0, 10).map(x => h('img', { src: x.badge, alt: '', title: x.title + ' — ' + x.desc, loading: 'lazy', class: x.earned ? '' : 'locked' }))));
  }).catch(e => { if (box.isConnected) box.replaceChildren(h('div', { class: 'dim', style: 'font-size:13px' }, '🏆 ' + e.message)); });
  return box;
}
function openAchievements(g, r) {
  const o = openOverlay(h('div', { class: 'sheet', style: 'width:min(900px,100%)' }, h('div', { class: 'body', style: 'display:flex;flex-direction:column;gap:14px' },
    h('div', {}, h('div', { class: 'eyebrow' }, 'RetroAchievements · ' + r.earned + ' of ' + r.total + ' · ' + r.points + ' points'), h('h1', { style: 'font-size:26px' }, r.title || g.name)),
    h('div', { class: 'list', style: 'max-height:60vh;overflow:auto' }, r.list.map((x, i) => h('div', { class: 'item f', 'data-key': 'ach:' + i, 'data-first': i === 0 ? true : null },
      h('img', { src: x.badge, alt: '', loading: 'lazy', class: 'ra-badge' + (x.earned ? '' : ' locked') }),
      h('div', { class: 'grow' }, h('div', { class: 't' }, x.title + (x.hardcore ? '  (hardcore)' : '')), h('div', { class: 's', style: 'white-space:normal' }, x.desc)),
      h('span', { class: 'chip ' + (x.earned ? 'ok' : '') }, x.earned ? 'Earned ' + x.earned.slice(0, 10) : x.points + ' pts')))),
    h('div', { class: 'btns' }, h('button', { class: 'btn f', onclick: () => closeOverlay(o) }, 'Close')))));
}

// ---------- sharing with the Xbox (0.9.39) ----------
async function syncNow() {
  toast('Sharing with the Xbox…');
  try { const r = await api('/api/sync', {}); await refresh();
    toast(!r.files.length ? 'No games folder to keep the shared file in. Plug in the Xbox drive and try again.' : r.ok ? 'Shared. ' + (r.changes ? r.changes + ' change(s) came from the Xbox.' : 'Everything was already the same.') : 'The shared file could not be written. Check that the drive is not read-only.', !r.ok || !r.files.length); }
  catch (e) { toast(e.message, true); }
}
