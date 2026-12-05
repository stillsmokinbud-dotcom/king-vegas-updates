// King Vegas 1.0 additions: Quick Resume, Casino Floor / XMB / Cover Flow layouts, the
// High Roller card, Beaten / Mastered stamps, "Been a while", sort and filter, search from
// anywhere, manuals and game music. app.js calls into this file at a few marked places.
'use strict';
window.KV2 = (() => {
  const K = {};
  const PROGRESS = ['', 'playing', 'beaten', 'mastered'];
  const PROGRESS_LABEL = { '': 'Not started', playing: 'Playing', beaten: 'Beaten', mastered: 'Mastered' };
  const STAMP = { beaten: '✔ BEATEN', mastered: '♛ MASTERED', playing: '▶ PLAYING' };

  // ---------- stamps on box art ----------
  K.stamp = g => g.progress && STAMP[g.progress] && g.progress !== 'playing' ? h('span', { class: 'kv-stamp kv-' + g.progress }, STAMP[g.progress]) : null;

  // ---------- extra buttons on a game's page ----------
  K.gameButtons = g => {
    const out = [];
    if (g.resume) out.push(h('button', { class: 'btn f kv-resume', onclick: () => { closeOverlay(); play(g, false, true); } }, '⏵ Resume where I stopped'));
    const pb = h('button', { class: 'btn f', onclick: async () => {
      const next = PROGRESS[(PROGRESS.indexOf(g.progress || '') + 1) % PROGRESS.length];
      try { await api('/api/progress', { id: g.id, value: next }); g.progress = next; pb.textContent = progressText(g); restamp(g); toast(next ? g.name + ': ' + PROGRESS_LABEL[next] : g.name + ': progress cleared'); syncSoon(); }
      catch (e) { toast(e.message, true); } } }, progressText(g));
    out.push(pb);
    if (g.manual) out.push(h('button', { class: 'btn f', onclick: () => K.openManual(g) }, '📖 Manual'));
    return out;
  };
  const progressText = g => g.progress ? PROGRESS_LABEL[g.progress] + ' ✓' : 'Mark progress';
  function restamp(g) {
    document.querySelectorAll('[data-key="g:' + CSS.escape(g.id) + '"]').forEach(card => { const old = card.querySelector('.kv-stamp'); if (old) old.remove(); const s = K.stamp(g); if (s) card.append(s); if (card._game) card._game.progress = g.progress; });
  }

  // ---------- manuals ----------
  K.openManual = g => {
    const src = media(g.manual);
    const o = openOverlay(h('div', { class: 'sheet', style: 'width:min(1200px,96vw);height:90vh;display:flex' }, h('div', { class: 'body', style: 'display:flex;flex-direction:column;gap:12px;flex:1' },
      h('div', { class: 'eyebrow' }, 'Manual'), h('h1', { style: 'font-size:24px;margin:0' }, g.name),
      /\.(png|jpe?g|webp|gif)$/i.test(g.manual) ? h('img', { src, alt: '', style: 'flex:1;min-height:0;object-fit:contain' }) : h('iframe', { src, style: 'flex:1;border:0;border-radius:12px;background:#fff' }),
      h('div', { class: 'btns' }, h('button', { class: 'btn f', 'data-first': true, onclick: () => closeOverlay(o) }, 'Close')))));
  };

  // ---------- game music: a game's own tune plays on its page ----------
  let tune = null;
  K.gameMusic = g => {
    K.stopMusic();
    if (!g.music) return;
    tune = new Audio(media(g.music)); tune.volume = 0.4; tune.loop = true; tune.play().catch(() => {});
  };
  K.stopMusic = () => { if (tune) { tune.pause(); tune = null; } };

  // ---------- Quick Resume and "Been a while" shelves ----------
  K.resumeCard = g => {
    const card = gameCard(g, { badge: true });
    if (g.resumePic) { const pic = h('div', { class: 'kv-resume-pic', style: `background-image:url("${media(g.resumePic)}")` }); card.prepend(pic); }
    card.append(h('span', { class: 'kv-resume-tag' }, '⏵ RESUME'));
    card.onclick = () => play(g, false, true);
    return card;
  };
  K.shelves = (root, hero, after) => {
    if ((S.quickResume || []).length) after('quick', h('div', { class: 'section' }, h('h2', {}, '⏵ Quick Resume · pick up where you stopped'), h('div', { class: 'row' }, S.quickResume.map(g => { const c = K.resumeCard(g); const f = c._onFocus; c._onFocus = () => { f(); hero.show(g); }; return c; }))));
    if ((S.beenAWhile || []).length) after('while', h('div', { class: 'section' }, h('h2', {}, 'Been a while'), h('div', { class: 'row' }, S.beenAWhile.map(g => gameCard(g, { badge: true, hero: hero.show })))));
  };

  // ---------- sort and filter on a system page ----------
  const SORTS = [['name', 'A–Z'], ['year', 'Oldest first'], ['played', 'Most played'], ['recent', 'Played lately'], ['rating', 'Best rated']];
  const FILTERS = [['all', 'All games'], ['fav', 'Favorites'], ['unplayed', 'Never played'], ['art', 'With box art'], ['beaten', 'Beaten or mastered'], ['multi', '2+ players']];
  const sortState = {};
  K.sortButtons = (s, redraw) => {
    const st = sortState[s.id] = sortState[s.id] || { sort: 0, filter: 0 };
    return [
      h('button', { class: 'btn small f', 'data-key': 'sort', onclick: () => { st.sort = (st.sort + 1) % SORTS.length; redraw(); } }, 'Sort: ' + SORTS[st.sort][1]),
      h('button', { class: 'btn small f', 'data-key': 'filter', onclick: () => { st.filter = (st.filter + 1) % FILTERS.length; redraw(); } }, 'Show: ' + FILTERS[st.filter][1]),
    ];
  };
  K.sortFilter = (s, games) => {
    const st = sortState[s.id]; if (!st) return games;
    const f = FILTERS[st.filter][0], so = SORTS[st.sort][0];
    let list = games.filter(g => f === 'all' || (f === 'fav' && g.fav) || (f === 'unplayed' && !g.plays) || (f === 'art' && g.image) || (f === 'beaten' && (g.progress === 'beaten' || g.progress === 'mastered')) || (f === 'multi' && /^(2|1-2|1-4|2-4|4|1-8)/.test(String(g.players || ''))));
    const by = { name: () => 0, year: (a, b) => (+a.year || 9999) - (+b.year || 9999), played: (a, b) => (b.seconds || 0) - (a.seconds || 0), recent: (a, b) => (b.last || 0) - (a.last || 0), rating: (a, b) => (b.rating || 0) - (a.rating || 0) }[so];
    if (so !== 'name') list = list.slice().sort((a, b) => by(a, b) || a.name.localeCompare(b.name));
    return list;
  };

  // ---------- search from anywhere: Ctrl+K, or LB + RB together ----------
  document.addEventListener('keydown', e => { if ((e.ctrlKey || e.metaKey) && (e.key === 'k' || e.key === 'K')) { e.preventDefault(); if (!$('#overlays').lastElementChild) go('search'); } });
  let bothAt = 0;
  (function watchPad() {
    requestAnimationFrame(watchPad);
    let gp; try { gp = [...navigator.getGamepads()].find(x => x && x.connected); } catch (e) {}
    if (!gp || running) return;
    const both = gp.buttons[4] && gp.buttons[4].pressed && gp.buttons[5] && gp.buttons[5].pressed;
    if (both && !bothAt) { bothAt = performance.now(); if (!$('#overlays').lastElementChild) go('search'); }
    if (!both) bothAt = 0;
  })();
  K.searchExtras = q => {
    q = (q || '').toLowerCase().trim(); if (!q) return [];
    const sys = S.systems.filter(s => s.count && (s.name.toLowerCase().includes(q) || s.short.toLowerCase().includes(q) || s.id === q)).map(sysTile);
    const cols = (S.myCollections || []).filter(c => c.name.toLowerCase().includes(q)).map(c => h('button', { class: 'sys f', onclick: () => go('collection', { name: c.name }) }, h('div', { class: 'short' }, '★ ' + c.name), h('div', { class: 'full' }, c.count + ' games')));
    return [...sys, ...cols];
  };
  // a page for one of your collections (opened from search)
  views.collection = (root, p) => {
    const c = (S.myCollections || []).find(x => x.name === p.name);
    root.append(h('div', { class: 'section' }, h('h1', {}, '★ ' + p.name), h('p', { class: 'dim' }, c ? c.count + ' games' : 'This collection is gone.')));
    if (c) root.append(h('div', { class: 'section' }, h('div', { class: 'grid' }, c.games.map(g => gameCard(g, { badge: true })))));
  };

  // ---------- the High Roller card ----------
  K.openHighRoller = () => {
    const r = S.highRoller || {}; const pct = r.nextAt ? Math.min(100, Math.round(r.chips / r.nextAt * 100)) : 100;
    const top = (S.mostPlayed || []).slice(0, 5);
    const o = openOverlay(h('div', { class: 'sheet', style: 'width:min(760px,100%)' }, h('div', { class: 'body kv-vip' },
      h('div', { class: 'kv-vip-card kv-tier-' + String(r.tier || 'Bronze').toLowerCase().replace(/\s+/g, '') },
        h('div', { class: 'kv-vip-top' }, h('span', { class: 'kv-vip-crown' }, '♛'), h('span', {}, 'KING VEGAS · VIP CARD')),
        h('div', { class: 'kv-vip-name' }, S.profile || 'Player 1'),
        h('div', { class: 'kv-vip-tier' }, (r.tier || 'Bronze').toUpperCase() + ' MEMBER'),
        h('div', { class: 'kv-vip-chips' }, h('b', {}, (r.chips || 0).toLocaleString()), ' chips'),
        h('div', { class: 'kv-vip-bar' }, h('i', { style: 'width:' + pct + '%' })),
        h('div', { class: 'kv-vip-next' }, r.nextTier ? (r.nextAt - r.chips).toLocaleString() + ' chips to ' + r.nextTier : 'Top of the house')),
      h('div', { class: 'stats' },
        h('div', {}, h('b', {}, playtime(r.seconds)), h('span', {}, 'Played')),
        h('div', {}, h('b', {}, String(r.plays || 0)), h('span', {}, 'Sessions')),
        h('div', {}, h('b', {}, String(r.beaten || 0)), h('span', {}, 'Beaten')),
        h('div', {}, h('b', {}, String(r.mastered || 0)), h('span', {}, 'Mastered'))),
      h('p', { class: 'dim', style: 'margin:0;font-size:13.5px' }, 'Chips: 10 for every minute played, 500 for each game you beat, 2,000 for each game you master. Play time is counted on the PC and the Xbox together.'),
      top.length ? h('div', {}, h('h2', { style: 'margin:6px 0 8px' }, 'Your top games'), h('div', { class: 'list' }, top.map((g, i) => h('div', { class: 'item' }, h('div', { class: 't', style: 'width:28px;color:var(--gold)' }, '#' + (i + 1)), h('div', { class: 'grow t' }, g.name), h('span', { class: 'chip' }, playtime(g.seconds)))))) : null,
      (r.profiles || []).length > 1 ? h('div', {}, h('h2', { style: 'margin:6px 0 8px' }, 'The house'), h('div', { class: 'list' }, r.profiles.map(p => h('div', { class: 'item' }, h('div', { class: 'grow t' }, p.name), h('span', { class: 'chip' }, p.favorites + ' favorites'), h('span', { class: 'chip' }, p.recent + ' games played lately'))))) : null,
      h('div', { class: 'btns' }, h('button', { class: 'btn primary f', 'data-first': true, onclick: () => closeOverlay(o) }, 'Done')))));
  };
  function addVipButton() {
    const pb = $('#profile-btn'); if (!pb || $('#vip-btn')) return;
    pb.before(h('button', { class: 'btn small f', id: 'vip-btn', title: 'Your High Roller card', onclick: K.openHighRoller }, '♛ VIP'));
  }

  // ---------- new home layouts ----------
  K.home = (root, withGames) => {
    const L = currentLook().layout;
    if (L === 'casino') { casino(root, withGames); return true; }
    if (L === 'xmb') { xmb(root, withGames); return true; }
    if (L === 'coverflow') { coverflow(root, withGames); return true; }
    return false;
  };

  // Casino Floor: each system is a slot machine. Press it to pull the lever; the reels stop on a game.
  function casino(root, withGames) {
    const hero = heroBlock(); root.append(hero);
    const floor = h('div', { class: 'row kv-floor' });
    for (const s of withGames) {
      const reels = [0, 1, 2].map(() => h('div', { class: 'kv-reel' }, h('div', { class: 'kv-strip' })));
      let hh = 0; for (const c of s.id) hh = (hh * 37 + c.charCodeAt(0)) % 360;
      const m = h('button', { class: 'f kv-slot', 'data-key': 'slot:' + s.id, style: `--h:${hh}`, onclick: () => pull(s, m, reels) },
        h('div', { class: 'kv-marquee' }, s.logo ? h('img', { src: sysArtUrl(s, 'logo'), alt: s.name }) : h('span', {}, s.short)),
        h('div', { class: 'kv-window' }, reels), h('div', { class: 'kv-lever' }, h('i', {})),
        h('div', { class: 'kv-slot-foot' }, h('b', {}, s.short), ' · ' + s.count + ' games'));
      m._onFocus = () => { backdrop(s.art ? sysArtUrl(s, 'bg') : null); hero.replaceChildren(h('div', { class: 'eyebrow' }, [sysKind(s), s.year, s.maker].filter(Boolean).join(' • ')), h('h1', {}, s.name), h('p', { class: 'desc' }, 'Press ' + labels().a + ' to pull the lever and let the machine pick a game. ' + (s.most ? 'Most played here: ' + s.most + '.' : ''))); fillReels(s, reels); };
      floor.append(m);
      setTimeout(() => fillReels(s, reels), 200 + floor.childElementCount * 120);
    }
    root.append(h('div', { class: 'section' }, h('h2', {}, '🎰 The Casino Floor · pick a machine'), floor));
    const section = (title, cards) => root.append(h('div', { class: 'section' }, h('h2', {}, title), h('div', { class: 'row' }, cards)));
    K.shelves(root, hero, (k, el) => root.append(el));
    if (S.recent.length) section('Continue playing', S.recent.slice(0, 12).map(g => gameCard(g, { badge: true, hero: hero.show })));
    if (S.favorites.length) section('Favorites', S.favorites.map(g => gameCard(g, { badge: true, hero: hero.show })));
    for (const c of (S.myCollections || [])) if (c.games.length) section('★ ' + c.name + ' · ' + c.count, c.games.map(g => gameCard(g, { badge: true, hero: hero.show })));
    if (!restoreFocus()) setFocus(floor.firstElementChild, true);
  }
  const reelCache = {};
  async function fillReels(s, reels) {
    if (!reelCache[s.id]) { try { reelCache[s.id] = (await api('/api/random?n=18&system=' + encodeURIComponent(s.id))).filter(g => g.image); } catch (e) { reelCache[s.id] = []; } }
    const pics = reelCache[s.id];
    reels.forEach((r, i) => { const strip = r.firstChild; if (strip.childElementCount) return; const set = pics.length ? pics : [{ name: s.short }];
      for (let k = 0; k < 6; k++) { const g = set[(i * 6 + k) % set.length]; strip.append(g.image ? h('img', { src: media(g.image), alt: '' }) : h('div', { class: 'kv-reel-name' }, g.name)); } });
  }
  let pulling = false;
  async function pull(s, m, reels) {
    if (pulling) return; pulling = true;
    if (window.FX) FX.sound('select');
    m.classList.add('kv-pulled');
    let pick = null; try { pick = (await api('/api/random?n=1&system=' + encodeURIComponent(s.id)))[0]; } catch (e) {}
    reels.forEach((r, i) => { r.classList.remove('kv-stop'); void r.offsetWidth; r.classList.add('kv-spin'); setTimeout(() => {
      r.classList.remove('kv-spin'); r.classList.add('kv-stop');
      if (pick) r.firstChild.replaceChildren(pick.image ? h('img', { src: media(pick.image), alt: '' }) : h('div', { class: 'kv-reel-name' }, pick.name));
    }, 900 + i * 450); });
    setTimeout(() => { m.classList.remove('kv-pulled'); pulling = false; if (pick) { if (window.FX && FX.sound) FX.sound('select'); toast('🎰 ' + pick.name); openGame(pick); } }, 900 + 3 * 450 + 350);
  }

  // XMB: systems across the top, their games in a column underneath (like the PS3 menu).
  function xmb(root, withGames) {
    const cats = h('div', { class: 'row kv-xmb-cats' }), list = h('div', { class: 'list kv-xmb-list' });
    const hero = heroBlock(); hero.classList.add('kv-xmb-hero');
    const groups = [];
    if ((S.quickResume || []).length) groups.push({ id: '@quick', icon: '⏵', name: 'Quick Resume', games: S.quickResume, resume: true });
    if (S.recent.length) groups.push({ id: '@recent', icon: '↺', name: 'Recent', games: S.recent });
    if (S.favorites.length) groups.push({ id: '@fav', icon: '★', name: 'Favorites', games: S.favorites });
    for (const s of withGames) groups.push({ id: s.id, icon: s.short, name: s.name, sys: s });
    let shown = null;
    const fill = async g => {
      if (shown === g.id) return; shown = g.id;
      [...cats.children].forEach(c => c.classList.toggle('picked', c._group === g));
      const games = g.games || await loadGames(g.id, 200);
      if (shown !== g.id) return;
      list.replaceChildren(...games.slice(0, 200).map(x => { const it = h('button', { class: 'item f kv-xmb-item', 'data-key': 'g:' + x.id, _game: x, onclick: () => g.resume ? play(x, false, true) : openGame(x) },
        x.image ? h('img', { src: media(x.image), alt: '', loading: 'lazy' }) : h('span', { class: 'kv-xmb-noart' }, (x.name[0] || '?')),
        h('div', { class: 'grow' }, h('div', { class: 't' }, x.name), h('div', { class: 's' }, [x.year, x.genre, x.plays ? 'Played ' + playtime(x.seconds) : ''].filter(Boolean).join(' · '))), K.stamp(x));
        it._onFocus = () => { hero.show(x); backdrop(media(x.image)); }; return it; }));
    };
    for (const g of groups) {
      const c = h('button', { class: 'f kv-xmb-cat', 'data-key': 'x:' + g.id, _group: g, style: g.sys ? `--h:${hue(g.sys)}` : '', onclick: () => setFocus(list.firstElementChild) },
        g.sys && g.sys.logo ? h('img', { src: sysArtUrl(g.sys, 'logo'), alt: g.name }) : h('span', { class: 'kv-xmb-icon' }, g.icon), h('div', { class: 'kv-xmb-name' }, g.name));
      c._onFocus = () => fill(g); cats.append(c);
    }
    root.append(h('div', { class: 'section' }, cats), h('div', { class: 'section kv-xmb-body' }, list, hero));
    if (groups[0]) fill(groups[0]).then(() => restoreFocus());
  }

  // Cover Flow: one big shelf of box art that turns as you move along it.
  function coverflow(root, withGames) {
    const hero = heroBlock(); root.append(hero);
    const pick = h('div', { class: 'row kv-cf-systems' }), flow = h('div', { class: 'row kv-cf' });
    let cur = null;
    const turn = () => { const kids = [...flow.children]; const at = kids.indexOf(document.querySelector('.kv-cf .focus')); kids.forEach((k, i) => { const d = at < 0 ? 0 : i - at; k.style.setProperty('--d', String(Math.max(-6, Math.min(6, d)))); k.classList.toggle('kv-cf-mid', d === 0); }); };
    const fill = async g => {
      if (cur === g.id) return; cur = g.id;
      [...pick.children].forEach(c => c.classList.toggle('picked', c._group === g));
      const games = g.games || await loadGames(g.id, 120);
      if (cur !== g.id) return;
      flow.replaceChildren(...games.slice(0, 120).map(x => { const c = gameCard(x, { hero: hero.show, badge: !!g.games }); const f = c._onFocus; c._onFocus = () => { f(); turn(); c.scrollIntoView({ inline: 'center', block: 'nearest', behavior: 'smooth' }); }; return c; }));
      turn();
    };
    const groups = [];
    if (S.recent.length) groups.push({ id: '@recent', name: 'Recent', games: S.recent });
    if (S.favorites.length) groups.push({ id: '@fav', name: 'Favorites', games: S.favorites });
    for (const s of withGames) groups.push({ id: s.id, name: s.short, sys: s });
    for (const g of groups) { const b = h('button', { class: 'chip f kv-cf-chip', 'data-key': 'cf:' + g.id, _group: g, onclick: () => setFocus(flow.firstElementChild) }, g.name); b._onFocus = () => fill(g); pick.append(b); }
    root.append(h('div', { class: 'section' }, pick), h('div', { class: 'section' }, flow));
    K.shelves(root, hero, (k, el) => root.append(el));
    if (groups[0]) fill(groups[0]).then(() => { if (!restoreFocus()) setFocus(flow.firstElementChild, true); });
  }

  // ---------- phone remote (PC) ----------
  let remoteOn = false;
  K.openRemote = async () => {
    const B = window.KVBridgePC;
    if (window.KVE.platform !== 'pc' || !B || !B.remoteStart) { toast('The phone remote works with King Vegas on the PC.'); return; }
    let r; try { r = await B.remoteStart(); } catch (e) { toast(e.message, true); return; }
    const qr = qrcode(0, 'M'); qr.addData(r.url); qr.make();
    const pic = h('div', { class: 'kv-qr' }); pic.innerHTML = qr.createSvgTag({ cellSize: 6, margin: 3, scalable: true });
    const o = openOverlay(h('div', { class: 'sheet narrow' }, h('div', { class: 'body', style: 'display:flex;flex-direction:column;gap:14px;align-items:center;text-align:center' },
      h('div', { class: 'eyebrow' }, 'Phone remote'), h('h1', { style: 'font-size:28px;margin:0' }, 'Scan this with your phone'), pic,
      h('p', { class: 'dim', style: 'margin:0' }, 'Your phone has to be on the same Wi-Fi as this PC. Then use it to move around, search your games and start one on the TV.'),
      h('code', { style: 'font-size:13px;word-break:break-all' }, r.url),
      h('p', { class: 'dim', style: 'margin:0;font-size:13px' }, 'The first time, Windows may ask whether King Vegas may use the network: choose Allow (private networks).'),
      h('div', { class: 'btns' }, h('button', { class: 'btn primary f', 'data-first': true, onclick: () => closeOverlay(o) }, 'Done')))));
    if (!remoteOn) { remoteOn = true; remoteLoop(B); }
  };
  async function remoteLoop(B) {
    for (;;) {
      let cmds = []; try { cmds = (await B.remotePoll()) || []; } catch (e) { await new Promise(r => setTimeout(r, 3000)); }
      for (const c of cmds) {
        let out = { ok: true };
        try {
          const d = c.data || {};
          if (c.type === 'key') { if (window.FX && FX.wake) FX.wake(); document.dispatchEvent(new KeyboardEvent('keydown', { key: d.key, bubbles: true })); }
          else if (c.type === 'search') { const list = await api('/api/search?q=' + encodeURIComponent(d.q || '')); const byId = Object.fromEntries(S.systems.map(s => [s.id, s.short])); out = { games: list.slice(0, 40).map(g => ({ id: g.id, name: g.name, sys: byId[g.system] || g.system, image: g.image })) }; }
          else if (c.type === 'play') { const g = await api('/api/game?id=' + encodeURIComponent(d.id)); if (!g || !g.id) throw new Error('That game is gone'); while ($('#overlays').lastElementChild && !$('#overlays').lastElementChild._locked) closeOverlay(); await play(g); }
        } catch (e) { out = { error: e.message }; }
        B.remoteReply(c.rid, out).catch(() => {});
      }
    }
  }

  // ---------- Emulators tab: update everything in one go ----------
  const baseEmus = views.emulators;
  views.emulators = (root, p) => {
    baseEmus(root, p);
    if (window.KVE.platform !== 'pc') return;
    const n = (S.emulators || []).filter(e => e.installed && e.downloadable).length;
    if (!n) return;
    const head = root.querySelector('.section');
    head.append(h('div', { class: 'btns', style: 'margin-top:12px' }, h('button', { class: 'btn primary f', 'data-key': 'updall', onclick: async () => {
      try { const r = await api('/api/update-all', {}); toast('Updating ' + r.count + ' emulators… you can keep browsing.'); pollStatus(); } catch (e) { toast(e.message, true); } } }, '⟳ Update all ' + n + ' emulators')));
  };

  // ---------- the 1.0 settings ----------
  const baseSettings = views.settings;
  views.settings = (root, p) => {
    baseSettings(root, p);
    const isPC = window.KVE.platform === 'pc';
    const items = [
      h('button', { class: 'item f', 'data-key': 'vip', onclick: K.openHighRoller }, h('div', { class: 'grow' }, h('div', { class: 't' }, 'High Roller card'), h('div', { class: 's' }, 'Your VIP card: chips, level, top games and the whole house.')), h('span', { class: 'chip ok' }, (S.highRoller || {}).tier || 'Bronze')),
      isPC ? h('button', { class: 'item f', 'data-key': 'remote', onclick: K.openRemote }, h('div', { class: 'grow' }, h('div', { class: 't' }, 'Phone remote'), h('div', { class: 's', style: 'white-space:normal' }, 'Scan a code with your phone, then move around, search and start games from it.')), h('span', { class: 'chip' }, remoteOn ? 'On' : 'Off')) : null,
      isPC ? h('div', { class: 'item f info', 'data-key': 'discord' }, h('div', { class: 'grow' }, h('div', { class: 't' }, 'Discord status'), h('div', { class: 's', style: 'white-space:normal' }, 'Shows the game you are playing on your Discord profile. Needs a free Discord application ID saved in discord.txt in ' + S.dataDir + '.'))) : null,
    ];
    const first = root.querySelector('.section.two');
    const sec = h('div', { class: 'section' }, h('h2', {}, 'New in King Vegas 1.0'), h('div', { class: 'list' }, items));
    if (first) first.after(sec); else root.append(sec);
  };

  setTimeout(addVipButton, 0);
  document.addEventListener('DOMContentLoaded', addVipButton);
  return K;
})();
