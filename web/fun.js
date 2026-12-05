'use strict';
// King Vegas extras (0.9.29): cover shine and 3D cases (CSS), system colours, moving
// backgrounds, time of day, menu sounds, music, game of the day, badges, screenshots,
// Spin the wheel, screensaver and profiles. Everything here can be switched off in
// Settings > Look and feel, and app.js works the same without this file.
window.FX = (() => {
  const FX = {};
  let L = {};

  // ---------- menu sounds ----------
  // Made on the spot by the program (no recordings): three small sets of blips.
  let ac = null;
  const audio = () => { if (!ac) { try { ac = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) { return null; } } if (ac.state === 'suspended') ac.resume().catch(() => {}); return ac; };
  const PACKS = {
    arcade: { move: [['square', 880, 880, .035, .05]], select: [['square', 660, 1320, .09, .06]], back: [['square', 520, 260, .09, .05]], tab: [['square', 440, 660, .06, .045]], spin: [['square', 1200, 1200, .02, .03]], win: [['square', 523, 523, .12, .06], ['square', 659, 659, .12, .06, .1], ['square', 784, 784, .12, .06, .2], ['square', 1047, 1047, .3, .06, .3]] },
    retro: { move: [['triangle', 600, 600, .04, .09]], select: [['triangle', 500, 1000, .1, .1]], back: [['triangle', 400, 200, .1, .09]], tab: [['triangle', 300, 450, .07, .08]], spin: [['triangle', 900, 900, .025, .06]], win: [['triangle', 392, 392, .12, .1], ['triangle', 523, 523, .12, .1, .12], ['triangle', 659, 659, .12, .1, .24], ['triangle', 784, 784, .35, .1, .36]] },
    modern: { move: [['sine', 1400, 1100, .03, .05]], select: [['sine', 700, 1050, .12, .07]], back: [['sine', 700, 450, .12, .06]], tab: [['sine', 900, 1200, .08, .05]], spin: [['sine', 1800, 1500, .02, .04]], win: [['sine', 784, 784, .25, .07], ['sine', 988, 988, .25, .07, .08], ['sine', 1175, 1175, .4, .07, .16]] },
  };
  let lastMove = 0;
  FX.sound = (kind, force) => {
    if (!force && (!L.sounds || L.sounds === 'off')) return;
    if (typeof mustBeQuiet === 'function' && mustBeQuiet() && kind !== 'win') return;
    const now = performance.now();
    if (kind === 'move') { if (now - lastMove < 45) return; lastMove = now; }
    const c = audio(); if (!c) return;
    const pack = PACKS[L.sounds] || PACKS.arcade;
    for (const [type, f1, f2, dur, vol, delay] of (pack[kind] || [])) {
      const t = c.currentTime + (delay || 0) + .005;
      const o = c.createOscillator(), g = c.createGain();
      o.type = type; o.frequency.setValueAtTime(f1, t); o.frequency.exponentialRampToValueAtTime(Math.max(40, f2), t + dur);
      g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vol, t + .006); g.gain.exponentialRampToValueAtTime(.0001, t + dur);
      o.connect(g); g.connect(c.destination); o.start(t); o.stop(t + dur + .02);
    }
  };

  // ---------- background music ----------
  const music = { el: null, list: [], i: 0, vol: 0, timer: 0 };
  async function musicStart() {
    if (!music.list.length) { try { music.list = await api('/api/music'); } catch (e) { music.list = ['/music-1.mp3', '/music-2.mp3']; } }
    if (!music.el) {
      music.el = new Audio(); music.el.volume = 0;
      music.el.addEventListener('ended', () => { music.i = (music.i + 1) % music.list.length; music.el.src = music.list[music.i]; music.el.play().catch(() => {}); });
      music.i = Math.floor(Math.random() * music.list.length); music.el.src = music.list[music.i];
    }
    if (!music.timer) music.timer = setInterval(musicTick, 120);
  }
  function musicTick() {
    if (!music.el) return;
    const quiet = L.music !== 'on' || (typeof mustBeQuiet === 'function' && mustBeQuiet()) || document.hidden;
    const previewing = !!(typeof pv === 'object' && pv.el) || !!document.querySelector('#overlays video');
    const target = quiet ? 0 : previewing ? .04 : .22;
    music.vol += Math.sign(target - music.vol) * Math.min(Math.abs(target - music.vol), .012);
    music.el.volume = Math.max(0, Math.min(1, music.vol));
    if (target > 0 && music.el.paused) music.el.play().catch(() => {});
    if (music.vol <= .001 && target === 0 && !music.el.paused) music.el.pause();
    if (L.music !== 'on' && music.vol <= .001) { clearInterval(music.timer); music.timer = 0; }
  }

  // ---------- moving backgrounds: starfield, neon city, arcade at night ----------
  const scene = { kind: '', raf: 0, last: 0, t: 0, stars: [], city: null, cabs: null };
  const sceneCanvas = () => document.getElementById('scene');
  const rgbVar = name => (getComputedStyle(document.body).getPropertyValue(name) || '').trim().split(/\s+/).join(',') || '246,196,83';
  function sceneStart(kind) {
    const cv = sceneCanvas(); if (!cv) return;
    scene.kind = kind; cancelAnimationFrame(scene.raf);
    const on = ['starfield', 'city', 'arcade'].includes(kind);
    cv.style.display = on ? 'block' : 'none';
    if (!on) return;
    scene.city = null; scene.cabs = null; scene.stars = [];
    const loop = t => {
      scene.raf = requestAnimationFrame(loop);
      if (document.hidden || (typeof running !== 'undefined' && running)) return;
      if (t - scene.last < 33) return;
      const dt = Math.min(.1, (t - scene.last) / 1000); scene.last = t; scene.t += dt;
      if (cv.width !== cv.clientWidth || cv.height !== cv.clientHeight) { cv.width = cv.clientWidth; cv.height = cv.clientHeight; scene.city = null; scene.cabs = null; }
      const still = document.body.dataset.nomotion === '1';
      draw[kind](cv.getContext('2d'), cv.width, cv.height, still ? 0 : dt);
    };
    scene.last = performance.now(); scene.raf = requestAnimationFrame(loop);
  }
  const draw = {
    starfield(ctx, w, h, dt) {
      if (!scene.stars.length) for (let i = 0; i < 380; i++) scene.stars.push({ x: (Math.random() - .5) * w * 2, y: (Math.random() - .5) * h * 2, z: Math.random() * w });
      ctx.fillStyle = 'rgba(3,4,12,1)'; ctx.fillRect(0, 0, w, h);
      const g = ctx.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w * .6); g.addColorStop(0, `rgba(${rgbVar('--accent-rgb')},.10)`); g.addColorStop(1, 'rgba(0,0,0,0)'); ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
      const gold = rgbVar('--gold-rgb');
      for (const s of scene.stars) {
        const pz = s.z; s.z -= dt * 140; if (s.z < 1) { s.x = (Math.random() - .5) * w * 2; s.y = (Math.random() - .5) * h * 2; s.z = w; continue; }
        const k = w * .5, x = w / 2 + s.x / s.z * k, y = h / 2 + s.y / s.z * k, px = w / 2 + s.x / pz * k, py = h / 2 + s.y / pz * k;
        if (x < 0 || x > w || y < 0 || y > h) continue;
        const b = Math.min(1, 1.4 - s.z / w), r = Math.max(.4, 2.2 * (1 - s.z / w));
        ctx.strokeStyle = `rgba(${Math.random() < .08 ? gold : '255,255,255'},${Math.min(1, b * 1.3)})`; ctx.lineWidth = r * 1.4;
        ctx.beginPath(); ctx.moveTo(px, py); ctx.lineTo(x, y); ctx.stroke();
      }
    },
    city(ctx, w, h, dt) {
      if (!scene.city) {
        const layers = [];
        for (let L2 = 0; L2 < 3; L2++) {
          const b = []; let x = -20;
          while (x < w + 40) { const bw = 40 + Math.random() * (90 - L2 * 15), bh = h * (.12 + Math.random() * (.22 - L2 * .04) + L2 * .04);
            const wins = []; for (let wy = 14; wy < bh - 10; wy += 16) for (let wx = 8; wx < bw - 8; wx += 12) if (Math.random() < .35) wins.push([wx, wy, Math.random() * 6]);
            b.push({ x, w: bw, h: bh, wins, sign: Math.random() < .25 ? Math.random() : -1 }); x += bw + 4 + Math.random() * 10; }
          layers.push(b);
        }
        scene.city = { layers, cars: [] };
      }
      const acc = rgbVar('--accent-rgb'), gold = rgbVar('--gold-rgb');
      const sky = ctx.createLinearGradient(0, 0, 0, h); sky.addColorStop(0, '#05030f'); sky.addColorStop(.62, `rgba(${acc},.32)`); sky.addColorStop(.63, '#0a0614'); sky.addColorStop(1, '#04030a');
      ctx.fillStyle = sky; ctx.fillRect(0, 0, w, h);
      const ground = h * .86;
      scene.city.layers.forEach((layer, li) => {
        const shade = [26, 16, 8][li], drift = (scene.t * (4 + li * 6)) % (w + 200);
        for (const b of layer) {
          let bx = b.x - (li ? drift : 0); if (bx + b.w < -40) bx += w + 200;
          const top = ground - b.h - (2 - li) * 10;
          ctx.fillStyle = `rgb(${shade},${shade - 4},${shade + 14})`; ctx.fillRect(bx, top, b.w, ground - top);
          for (const [wx, wy, ph] of b.wins) { const on = Math.sin(scene.t * .4 + ph * 3) > -.85; if (!on) continue;
            ctx.fillStyle = li === 2 ? `rgba(${gold},.45)` : `rgba(${li ? '255,220,150' : '160,170,255'},${.12 + li * .12})`; ctx.fillRect(bx + wx, top + wy, 5, 7); }
          if (b.sign >= 0 && li === 2) { const glow = .6 + .4 * Math.sin(scene.t * 3 + b.sign * 9); ctx.shadowColor = `rgba(${acc},1)`; ctx.shadowBlur = 18; ctx.fillStyle = `rgba(${b.sign < .5 ? acc : gold},${glow})`; ctx.fillRect(bx + 6, top + 10, b.w - 12, 6); ctx.shadowBlur = 0; }
        }
      });
      ctx.fillStyle = '#050309'; ctx.fillRect(0, ground, w, h - ground);
      // reflections and passing car lights on the road
      const cars = scene.city.cars; if (Math.random() < dt * .7) cars.push({ x: Math.random() < .5 ? -60 : w + 60, v: (Math.random() < .5 ? 1 : -1) * (180 + Math.random() * 160), c: Math.random() < .5 ? '255,60,60' : '255,240,200' });
      for (let i = cars.length - 1; i >= 0; i--) { const c = cars[i]; if (c.x < -60 && c.v < 0 || c.x > w + 60 && c.v > 0) { if (Math.abs(c.x) > w + 200) { cars.splice(i, 1); continue; } } c.x += c.v * dt;
        const gr = ctx.createLinearGradient(c.x - 50, 0, c.x + 50, 0); gr.addColorStop(0, `rgba(${c.c},0)`); gr.addColorStop(.5, `rgba(${c.c},.9)`); gr.addColorStop(1, `rgba(${c.c},0)`);
        ctx.fillStyle = gr; ctx.fillRect(c.x - 50, ground + h * .08, 100, 3); if (c.x < -400 || c.x > w + 400) cars.splice(i, 1); }
    },
    arcade(ctx, w, h, dt) {
      if (!scene.cabs) { const n = Math.max(6, Math.round(w / 170)); scene.cabs = Array.from({ length: n }, (_, i) => ({ hue: Math.random() * 360, ph: Math.random() * 9, i })); }
      const acc = rgbVar('--accent-rgb'), gold = rgbVar('--gold-rgb');
      ctx.fillStyle = '#04030a'; ctx.fillRect(0, 0, w, h);
      const hz = h * .58;
      // neon strips on the ceiling
      for (let k = 0; k < 2; k++) { const y = h * (.08 + k * .07), a = .55 + .45 * Math.sin(scene.t * (1.3 + k) + k); ctx.shadowColor = `rgba(${k ? gold : acc},1)`; ctx.shadowBlur = 24; ctx.fillStyle = `rgba(${k ? gold : acc},${a})`; ctx.fillRect(w * .1, y, w * .8, 3); }
      ctx.shadowBlur = 0;
      // the row of cabinets
      const cw = w / scene.cabs.length;
      for (const c of scene.cabs) {
        const x = c.i * cw + cw * .14, cwid = cw * .72, top = hz - h * .3;
        ctx.fillStyle = '#0d0b18'; ctx.fillRect(x, top, cwid, hz - top);
        const flick = .55 + .45 * Math.sin(scene.t * 2 + c.ph) * Math.sin(scene.t * 7.3 + c.ph * 2);
        c.hue = (c.hue + dt * 12) % 360;
        const sx = x + cwid * .14, sy = top + h * .07, sw = cwid * .72, sh = h * .1;
        ctx.shadowColor = `hsla(${c.hue},90%,55%,.8)`; ctx.shadowBlur = 22;
        ctx.fillStyle = `hsla(${c.hue},70%,${18 + flick * 16}%,1)`; ctx.fillRect(sx, sy, sw, sh);
        ctx.shadowBlur = 0;
        ctx.fillStyle = `hsla(${(c.hue + 180) % 360},80%,45%,.6)`; ctx.fillRect(x + cwid * .1, top + h * .02, cwid * .8, h * .025);   // marquee
        ctx.fillStyle = 'rgba(255,255,255,.08)'; ctx.fillRect(sx, sy + sh + h * .03, sw, h * .02);                                 // control panel
      }
      // shiny floor with a glowing grid
      const fl = ctx.createLinearGradient(0, hz, 0, h); fl.addColorStop(0, `rgba(${acc},.18)`); fl.addColorStop(1, 'rgba(0,0,0,0)'); ctx.fillStyle = fl; ctx.fillRect(0, hz, w, h - hz);
      ctx.strokeStyle = `rgba(${acc},.22)`; ctx.lineWidth = 1;
      for (let i = -12; i <= 12; i++) { ctx.beginPath(); ctx.moveTo(w / 2 + i * w * .02, hz); ctx.lineTo(w / 2 + i * w * .16, h); ctx.stroke(); }
      const off = (scene.t * 18) % 40;
      for (let y = 0; y < h - hz; y += 40) { const yy = hz + Math.pow((y + off) / (h - hz), 1.8) * (h - hz); ctx.beginPath(); ctx.moveTo(0, yy); ctx.lineTo(w, yy); ctx.stroke(); }
    },
  };

  // ---------- time of day ----------
  function daytint() {
    const el = document.getElementById('daytint'); if (!el) return;
    if (L.daytime !== 'on') { el.style.background = 'none'; return; }
    const hr = new Date().getHours() + new Date().getMinutes() / 60;
    const tint = hr >= 6 && hr < 11 ? 'linear-gradient(180deg, rgba(255,190,110,.16), rgba(255,140,80,.06) 60%, transparent)'
      : hr >= 11 && hr < 17 ? 'linear-gradient(180deg, rgba(140,200,255,.14), rgba(120,180,255,.04) 60%, transparent)'
      : hr >= 17 && hr < 20.5 ? 'linear-gradient(180deg, rgba(255,120,60,.22), rgba(200,60,120,.12) 55%, rgba(40,20,80,.1))'
      : 'linear-gradient(180deg, rgba(10,20,70,.42), rgba(5,10,40,.3) 60%, rgba(0,0,20,.25))';
    el.style.background = tint;
  }
  setInterval(daytint, 5 * 60 * 1000);

  FX.applyLook = look => {
    L = look;
    const bg = document.body.dataset.bgstyle;
    if (bg !== scene.kind) sceneStart(bg);
    daytint();
    if (L.music === 'on') musicStart();
    resetIdle();
  };

  // ---------- system colours ----------
  // Console colours for the best known systems; the others get colours from their maker.
  const SYS_COLORS = {
    nes: ['#c3262f', '#8e8e92'], fds: ['#c3262f', '#e0b34a'], snes: ['#5b4b9e', '#a7a4c7'], n64: ['#1b8a3b', '#e0262d'], gamecube: ['#5a4fa8', '#2b2160'], wii: ['#3fb8e8', '#d9dde3'], wiiu: ['#11a6d9', '#2d2d33'],
    gb: ['#8b9a2c', '#6b6a72'], gbc: ['#7a2fb8', '#f2c230'], gba: ['#4b3fae', '#9aa0d8'], nds: ['#4a4a52', '#b0b4bd'], '3ds': ['#c81d36', '#2c2c34'], virtualboy: ['#d40000', '#200000'],
    megadrive: ['#e1261c', '#111111'], genesis: ['#e1261c', '#111111'], mastersystem: ['#d01f2e', '#1a1a1a'], gamegear: ['#2d2d33', '#1c5dbf'], saturn: ['#3a3d9c', '#8f8fa1'], dreamcast: ['#f36f21', '#e8e8e8'], segacd: ['#1b1b1b', '#d6262e'], sega32x: ['#d6262e', '#232323'],
    psx: ['#6b6f78', '#2b5fb4'], ps2: ['#1a2a6c', '#0b0b14'], ps3: ['#2e2e33', '#0050a0'], psp: ['#1b1b1f', '#4a6ad8'], psvita: ['#1a4f9c', '#111'], ps4: ['#003791', '#111'], ps5: ['#f2f2f2', '#0050d8'],
    xbox: ['#107c10', '#1a1a1a'], xbox360: ['#7fba00', '#e8e8e8'], neogeo: ['#d4a017', '#111'], pcengine: ['#f08c1c', '#e8e8e8'], atari2600: ['#b5651d', '#111'], arcade: ['#ff3b3b', '#ffd23f'], mame: ['#ff3b3b', '#ffd23f'],
  };
  let colorRoot = null;
  FX.systemColors = (root, s) => {
    const view = document.getElementById('view'), back = document.getElementById('backdrop');
    view.classList.remove('sys-colors'); back.style.removeProperty('--sys-a'); back.style.removeProperty('--sys-b'); back.classList.remove('sys-colors');
    const old = document.getElementById('sys-watermark'); if (old) old.remove();
    if (!root || !s || L.syscolors === 'off') return;
    const c = SYS_COLORS[s.id] || [`hsl(${hue(s)} 70% 45%)`, `hsl(${(hue(s) + 40) % 360} 55% 22%)`];
    back.style.setProperty('--sys-a', c[0]); back.style.setProperty('--sys-b', c[1]); back.classList.add('sys-colors');
    const mark = h('div', { id: 'sys-watermark' }, s.logo ? h('img', { src: sysArtUrl(s, 'logo'), alt: '' }) : h('span', {}, s.short));
    back.append(mark);
  };

  // ---------- badges on box art ----------
  FX.stars = (rating, big) => {
    const r = Math.round(Math.max(0, Math.min(1, parseFloat(rating) || 0)) * 10) / 2; if (!r) return null;
    return h('span', { class: big ? 'stars big' : 'stars', title: r + ' out of 5' }, [1, 2, 3, 4, 5].map(i => h('i', { class: r >= i ? 'on' : r >= i - .5 ? 'half' : '' }, '★')));
  };
  FX.badges = g => {
    if (!g.year && !g.rating) return null;
    return h('div', { class: 'meta-badges' }, g.year ? h('span', { class: 'yearbadge' }, g.year) : null, g.rating ? FX.stars(g.rating) : null);
  };

  // ---------- game of the day ----------
  FX.dailyBlock = (g, show) => {
    const sys = sysById(g.system), img = media(g.image);
    const b = h('button', { class: 'daily f', 'data-key': 'daily', _game: g, style: `--h:${hue(sys)}`, onclick: () => openGame(g) },
      img ? h('div', { class: 'daily-bg', style: `background-image:url("${img}")` }) : null,
      img ? h('img', { class: 'daily-art', src: img, alt: '' }) : null,
      h('div', { class: 'daily-text' }, h('div', { class: 'eyebrow' }, '★ Game of the day'), h('div', { class: 'daily-name' }, g.name),
        h('div', { class: 'daily-sys' }, [sys ? sys.name : '', g.year].filter(Boolean).join(' · ')),
        g.desc ? h('div', { class: 'daily-desc' }, g.desc) : null, h('div', { class: 'daily-play' }, 'Press ' + labels().a + ' to open · ' + labels().x + ' to play')));
    b._onFocus = () => { backdrop(img); if (show) show(g); };
    return h('div', { class: 'section' }, h('h2', {}, 'Game of the day'), h('div', { class: 'row' }, b));
  };

  // ---------- screenshots ----------
  FX.shotStrip = g => {
    const strip = h('div', { class: 'shots' });
    api('/api/shots?id=' + encodeURIComponent(g.id)).then(list => {
      if (!list || !list.length) { strip.remove(); return; }
      strip.replaceChildren(...list.map(u => h('img', { src: u, alt: '', loading: 'lazy' })));
    }).catch(() => strip.remove());
    return strip;
  };

  // ---------- Spin the wheel ----------
  let spinning = false;
  FX.spin = async system => {
    if (spinning || $('#overlays').lastElementChild) return;
    if (!system && here().view === 'system') system = here().id;
    spinning = true;
    let games = [];
    try { games = await api('/api/random?n=40' + (system ? '&system=' + encodeURIComponent(system) : '')); } catch (e) {}
    if (!games.length) { spinning = false; toast('No games with box art to spin yet.'); return; }
    const reel = h('div', { class: 'reel-strip' });
    const tile = g => h('div', { class: 'reel-item' }, h('img', { src: media(g.image), alt: '' }));
    const pickIdx = Math.floor(Math.random() * games.length);
    const rounds = 3, seq = [];
    for (let r = 0; r < rounds; r++) for (const g of games) seq.push(g);
    const targetIdx = games.length * (rounds - 1) + pickIdx;
    for (let i = 0; i < seq.length; i++) reel.append(tile(seq[i]));
    const result = h('div', { class: 'spin-result' });
    const lights = h('div', { class: 'spin-lights' }, Array.from({ length: 28 }, (_, i) => {
      // around the edge of the frame: 9 along the top and bottom, 5 down each side
      let x, y; if (i < 9) { x = 4 + i * 11.5; y = 0; } else if (i < 14) { x = 100; y = (i - 8) * 16.6; } else if (i < 23) { x = 96 - (i - 14) * 11.5; y = 100; } else { x = 0; y = 100 - (i - 22) * 16.6; }
      return h('i', { style: `left:${x}%;top:${y}%;animation-delay:${-i * .1}s` }); }));
    const sheet = h('div', { class: 'sheet spin-sheet' }, h('div', { class: 'body' },
      h('div', { class: 'eyebrow' }, system ? (sysById(system) || {}).name || '' : 'Every system'), h('h1', { style: 'font-size:30px;margin:0 0 14px' }, '🎰 Spin the wheel'),
      h('div', { class: 'spin-machine' }, lights, h('div', { class: 'reel-window' }, reel, h('div', { class: 'reel-line' }))), result));
    const o = openOverlay(sheet, { onClose: () => { spinning = false; } });
    // the reel spins fast, then slows down and stops on the picked game
    const itemH = () => (reel.firstElementChild ? reel.firstElementChild.getBoundingClientRect().height : 200) + 12;
    const winH = () => reel.parentElement.getBoundingClientRect().height;
    const start = performance.now(), dur = 4200; let lastTick = -1;
    await new Promise(res => {
      const step = t => {
        const p = Math.min(1, (t - start) / dur), ease = 1 - Math.pow(1 - p, 3.4);
        const y = ease * (targetIdx * itemH()) - (winH() / 2 - (itemH() - 12) / 2);
        reel.style.transform = `translateY(${-y}px)`;
        const n = Math.floor(ease * targetIdx); if (n !== lastTick) { lastTick = n; FX.sound('spin'); }
        if (p < 1 && o.isConnected) requestAnimationFrame(step); else res();
      };
      requestAnimationFrame(step);
    });
    if (!o.isConnected) return;
    const g = games[pickIdx];
    reel.children[targetIdx].classList.add('won'); lights.classList.add('won');
    FX.sound('win', true);
    const sys = sysById(g.system);
    result.replaceChildren(h('div', { class: 'eyebrow' }, sys ? sys.name : ''), h('div', { class: 'spin-name' }, g.name),
      h('div', { class: 'btns' }, h('button', { class: 'btn primary f', 'data-first': true, onclick: () => { closeOverlay(o); play(g); } }, '▶  Play'),
        h('button', { class: 'btn f', onclick: () => { closeOverlay(o); openGame(g); } }, 'Open'),
        h('button', { class: 'btn f', onclick: () => { closeOverlay(o); spinning = false; setTimeout(() => FX.spin(system), 50); } }, '🎰 Spin again')));
    cur = null; ensureFocus();
  };

  // ---------- screensaver ----------
  let idleAt = performance.now(), saverOn = false, saverTimer = 0, saverSpawn = 0;
  function resetIdle() { idleAt = performance.now(); }
  FX.poke = resetIdle;
  FX.screensaver = () => saverStart();
  // Any button: wakes the screensaver (and that press does nothing else). Returns true if it woke.
  FX.wake = () => { resetIdle(); if (!saverOn) return false; saverStop(); return true; };
  function saverStart() {
    if (saverOn) return; saverOn = true;
    const el = document.getElementById('saver'); el.hidden = false; el.replaceChildren(
      h('div', { class: 'saver-clock' }), h('div', { class: 'saver-brand' }, 'KING VEGAS'));
    stopPreview && stopPreview();
    api('/api/random?n=60').then(list => {
      if (!saverOn || !list.length) return;
      let k = 0;
      const spawn = early => {
        if (!saverOn) return;
        const g = list[k++ % list.length], size = 120 + Math.random() * 130, dur = 22 + Math.random() * 18;
        const img = h('img', { class: 'saver-cover', src: media(g.image), alt: '', style: `left:${Math.random() * 92}vw;width:${size}px;--rot:${(Math.random() - .5) * 24}deg;--dur:${dur}s;--drift:${(Math.random() - .5) * 30}vw;opacity:${.55 + Math.random() * .45};animation-delay:${early ? -Math.random() * dur * .8 : 0}s` });
        img.addEventListener('animationend', () => img.remove());
        el.append(img);
      };
      for (let i = 0; i < 9; i++) spawn(true);
      saverSpawn = setInterval(spawn, 2600);
    }).catch(() => {});
    const clock = () => { const c = el.querySelector('.saver-clock'); if (c) c.textContent = new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }); };
    clock(); saverTimer = setInterval(clock, 10000);
  }
  function saverStop() {
    saverOn = false; clearInterval(saverSpawn); clearInterval(saverTimer);
    const el = document.getElementById('saver'); el.hidden = true; el.replaceChildren();
    resetIdle(); if (typeof resumeSound === 'function') resumeSound();
  }
  setInterval(() => {
    const mins = parseFloat(L.saver);
    if (!mins || saverOn || document.hidden) return;
    if ((typeof running !== 'undefined' && running) || (typeof launching !== 'undefined' && launching) || (typeof introDone !== 'undefined' && introDone)) { resetIdle(); return; }
    if (document.querySelector('#overlays video') || (typeof pv === 'object' && pv.el && !pv.el.paused)) { resetIdle(); return; }
    if (performance.now() - idleAt > mins * 60000) saverStart();
  }, 5000);

  // ---------- profiles ----------
  const AVATAR_HUES = [42, 330, 200, 140, 270, 15, 180, 95];
  const initials = n => (n || '?').trim().split(/\s+/).map(x => x[0]).join('').slice(0, 2).toUpperCase();
  // 0.9.41: a gamer picture for each profile, or their initials when none is picked
  const GAMER_PICS = [{"id": "ninja", "name": "Shadow ninja", "cat": "Warriors"}, {"id": "knight", "name": "Iron knight", "cat": "Warriors"}, {"id": "samurai", "name": "Samurai", "cat": "Warriors"}, {"id": "viking", "name": "Viking", "cat": "Warriors"}, {"id": "cyborg", "name": "Cyborg", "cat": "Warriors"}, {"id": "pirate", "name": "Pirate skull", "cat": "Warriors"}, {"id": "wolf", "name": "Neon wolf", "cat": "Beasts"}, {"id": "tiger", "name": "Tiger", "cat": "Beasts"}, {"id": "dragon2", "name": "Fire dragon", "cat": "Beasts"}, {"id": "phoenix", "name": "Phoenix", "cat": "Beasts"}, {"id": "shark", "name": "Shark", "cat": "Beasts"}, {"id": "cobra", "name": "Cobra", "cat": "Beasts"}, {"id": "astronaut", "name": "Astronaut", "cat": "Space"}, {"id": "planet", "name": "Ringed planet", "cat": "Space"}, {"id": "ufo", "name": "UFO", "cat": "Space"}, {"id": "greyalien", "name": "Visitor", "cat": "Space"}, {"id": "galaxy", "name": "Galaxy", "cat": "Space"}, {"id": "meteor", "name": "Meteor", "cat": "Space"}, {"id": "skullphones", "name": "Skull beats", "cat": "Street"}, {"id": "spraycan", "name": "Spray can", "cat": "Street"}, {"id": "boombox", "name": "Boombox", "cat": "Street"}, {"id": "sneaker", "name": "Kicks", "cat": "Street"}, {"id": "hoodie", "name": "Hooded legend", "cat": "Street"}, {"id": "skateboard", "name": "Skate", "cat": "Street"}, {"id": "synthsun", "name": "Retro sunset", "cat": "Retro"}, {"id": "controller2", "name": "Neon pad", "cat": "Retro"}, {"id": "sword", "name": "Pixel sword", "cat": "Retro"}, {"id": "cassette", "name": "Mixtape", "cat": "Retro"}, {"id": "potion", "name": "Power potion", "cat": "Retro"}, {"id": "arcade2", "name": "Joystick king", "cat": "Retro"}, {"id": "crown2", "name": "King Vegas", "cat": "Vegas"}, {"id": "dice2", "name": "High roller", "cat": "Vegas"}, {"id": "ace", "name": "Ace of spades", "cat": "Vegas"}, {"id": "slots", "name": "Jackpot", "cat": "Vegas"}, {"id": "chip2", "name": "All in", "cat": "Vegas"}, {"id": "diamond2", "name": "Ice diamond", "cat": "Vegas"}];
  const picOf = n => ((S && S.profilePics) || {})[n] || '';
  const avatarEl = (n, i, cls) => { const p = picOf(n);
    return h(cls === 'tiny' ? 'span' : 'div', { class: 'avatar' + (cls ? ' ' + cls : '') + (p ? ' pic' : ''), style: `--ah:${AVATAR_HUES[i % AVATAR_HUES.length]}` }, p ? h('img', { src: 'avatars/' + p + '.svg', alt: '' }) : initials(n)); };
  FX.pickPicture = (name, after) => {
    const cur0 = picOf(name), cats = [...new Set(GAMER_PICS.map(p => p.cat))];
    const choose = async id => { try { await api('/api/profile', { action: 'picture', name, newName: id }); closeOverlay(o); await refresh(); profileButton(); toast(id ? 'New gamer picture for ' + name + '!' : name + ' shows their initials again.'); if (after) after(); } catch (e) { toast(e.message, true); } };
    const idx = Math.max(0, ((S && S.profiles) || []).indexOf(name));
    const body = h('div', { style: 'display:flex;flex-direction:column;gap:18px;max-height:64vh;overflow:auto;padding:4px' },
      cats.map(c => h('div', {}, h('h2', { style: 'margin:0 0 10px;font-size:18px' }, c),
        h('div', { class: 'pic-grid' }, GAMER_PICS.filter(p => p.cat === c).map(p => h('button', { class: 'pic-choice f' + (p.id === cur0 ? ' current' : ''), 'data-key': 'pic:' + p.id, 'data-first': (p.id === cur0 || (!cur0 && p === GAMER_PICS[0])) ? true : null, title: p.name, onclick: () => choose(p.id) },
          h('img', { src: 'avatars/' + p.id + '.svg', alt: '' }), h('span', {}, p.name)))))),
      h('div', {}, h('h2', { style: 'margin:0 0 10px;font-size:18px' }, 'No picture'),
        h('div', { class: 'pic-grid' }, h('button', { class: 'pic-choice f' + (!cur0 ? ' current' : ''), 'data-key': 'pic:none', onclick: () => choose('') },
          h('div', { class: 'avatar', style: `--ah:${AVATAR_HUES[idx % AVATAR_HUES.length]};width:100%;height:auto;aspect-ratio:1;font-size:34px` }, initials(name)), h('span', {}, 'Initials')))));
    const o = openOverlay(h('div', { class: 'sheet', style: 'width:min(980px,100%)' }, h('div', { class: 'body', style: 'display:flex;flex-direction:column;gap:14px' },
      h('div', {}, h('div', { class: 'eyebrow' }, 'Gamer picture'), h('h1', { style: 'font-size:28px' }, name)),
      body, h('div', { class: 'btns' }, h('button', { class: 'btn f', onclick: () => closeOverlay(o) }, 'Cancel')))));
  };
  const isKid = n => ((S && S.kidProfiles) || []).some(k => k.toLowerCase() === (n || '').toLowerCase());
  async function switchTo(name) {
    // leaving a kid profile for a grown-up one asks for the PIN, when one is set (0.9.39)
    if (S.kid && !isKid(name) && S.kidPin) {
      const pin = await askText('PIN', 'Type the grown-ups\' PIN to switch to ' + name + '.', '', true); if (pin === null) return;
      try { await api('/api/kid', { action: 'check', pin }); } catch (e) { toast(e.message, true); return; }
    }
    try { await api('/api/profile', { action: 'switch', name }); } catch (e) { toast(e.message, true); return; }
    stack = [{ view: 'home' }];   // Settings and Emulators are not there for kids
    await refresh(); profileButton(); toast('Hi, ' + name + '!');
  }
  FX.whoIsPlaying = () => {
    const names = (S && S.profiles) || ['Player 1'];
    const o = openOverlay(h('div', { class: 'sheet', style: 'width:min(900px,100%)' }, h('div', { class: 'body', style: 'text-align:center' },
      h('h1', { style: 'font-size:34px;margin-bottom:22px' }, "Who's playing?"),
      h('div', { class: 'profiles' }, names.map((n, i) => h('button', { class: 'profile f' + (n === S.profile ? ' current' : ''), 'data-first': n === S.profile ? true : null, onclick: () => { closeOverlay(o); if (n !== S.profile) switchTo(n); } },
        avatarEl(n, i), h('div', { class: 'pname' }, n + (isKid(n) ? ' ★' : '')))),
        S.kid ? null : h('button', { class: 'profile f add', onclick: async () => { closeOverlay(o); await addProfile(); } }, h('div', { class: 'avatar' }, '+'), h('div', { class: 'pname' }, 'Add someone'))))));
    return o;
  };
  async function addProfile() {
    const n = await askText('Add someone', 'Type the name to show for this person. They get their own favorites and their own Continue playing row.', ''); if (!n) return;
    try { await api('/api/profile', { action: 'add', newName: n }); await refresh(); profileButton(); FX.whoIsPlaying(); } catch (e) { toast(e.message, true); }
  }
  FX.manageProfiles = () => {
    const names = (S && S.profiles) || ['Player 1'];
    const list = h('div', { class: 'list' }, names.map((n, i) => h('div', { class: 'item' },
      avatarEl(n, i, 'small'),
      h('div', { class: 'grow' }, h('div', { class: 't' }, n + (n === S.profile ? '  (playing now)' : '') + (isKid(n) ? '  · Kid profile' : '')), h('div', { class: 's' }, i === 0 ? 'The first profile. It keeps the favorites from before profiles existed.' : isKid(n) ? 'Only sees games not hidden from kids, and no Settings or Emulators.' : 'Their own favorites and Continue playing row.')),
      n !== S.profile ? h('button', { class: 'btn small f', onclick: () => { closeOverlay(o); switchTo(n); } }, 'Switch') : null,
      (!S.kid || n === S.profile) ? h('button', { class: 'btn small f', onclick: () => { closeOverlay(o); FX.pickPicture(n, () => FX.manageProfiles()); } }, 'Picture') : null,
      i > 0 ? h('button', { class: 'btn small f', onclick: async () => { try { await api('/api/kid', { action: 'set', name: n, on: !isKid(n) }); closeOverlay(o); await refresh(); FX.manageProfiles(); toast(isKid(n) ? n + ' is a grown-up profile again.' : n + ' is now a kid profile.'); } catch (e) { toast(e.message, true); } } }, isKid(n) ? 'Make grown-up' : 'Make kid profile') : null,
      h('button', { class: 'btn small f', onclick: async () => { const nn = await askText('Rename ' + n, 'The new name for this profile.', n); if (!nn || nn === n) return; try { await api('/api/profile', { action: 'rename', name: n, newName: nn }); closeOverlay(o); await refresh(); profileButton(); FX.manageProfiles(); } catch (e) { toast(e.message, true); } } }, 'Rename'),
      i > 0 ? h('button', { class: 'btn small danger f', onclick: async () => { try { await api('/api/profile', { action: 'remove', name: n }); closeOverlay(o); await refresh(); profileButton(); FX.manageProfiles(); } catch (e) { toast(e.message, true); } } }, 'Remove') : null)),
      h('button', { class: 'item f', 'data-first': true, onclick: async () => { closeOverlay(o); await addProfile(); } }, h('div', { class: 'grow' }, h('div', { class: 't' }, '+ Add someone'), h('div', { class: 's' }, 'Up to 8 people.'))),
      h('button', { class: 'item f', onclick: async () => {
        const pin = await askText('Grown-ups\' PIN', 'Asked for when someone leaves a kid profile. 4 to 8 numbers or letters. Leave it empty for no PIN.', '', true); if (pin === null) return;
        try { await api('/api/kid', { action: 'pin', pin }); await refresh(); toast(pin ? 'PIN saved.' : 'No PIN now.'); } catch (e) { toast(e.message, true); } } },
        h('div', { class: 'grow' }, h('div', { class: 't' }, 'Grown-ups\' PIN'), h('div', { class: 's' }, 'Stops kids from switching to a grown-up profile. Hide games from kids on each game\'s page.')), h('span', { class: 'chip ' + (S.kidPin ? 'ok' : '') }, S.kidPin ? 'Set' : 'Not set')));
    const o = openOverlay(h('div', { class: 'sheet', style: 'width:min(820px,100%)' }, h('div', { class: 'body', style: 'display:flex;flex-direction:column;gap:14px' },
      h('div', {}, h('div', { class: 'eyebrow' }, 'Settings'), h('h1', { style: 'font-size:30px' }, 'Profiles')),
      h('p', { class: 'dim', style: 'margin:0' }, 'When there is more than one profile, King Vegas asks "Who\'s playing?" when it opens. Play time is shared; favorites and Continue playing are each person\'s own.'),
      list, h('div', { class: 'btns' }, h('button', { class: 'btn f', onclick: () => closeOverlay(o) }, 'Done')))));
  };
  function profileButton() {
    const b = document.getElementById('profile-btn'); if (!b || !S) return;
    const i = Math.max(0, (S.profiles || []).indexOf(S.profile));
    b.replaceChildren(avatarEl(S.profile, i, 'tiny'), ' ' + (S.profile || 'Player 1'));
  }
  document.getElementById('profile-btn').addEventListener('click', () => FX.whoIsPlaying());
  document.getElementById('spin-btn').addEventListener('click', () => FX.spin());

  // once the library has loaded: profile button, and "Who's playing?" if there are several people
  (async () => {
    while (!S) await new Promise(r => setTimeout(r, 200));
    profileButton(); FX.applyLook(currentLook());
    if ((S.profiles || []).length > 1) {
      while (typeof introDone !== 'undefined' && introDone) await new Promise(r => setTimeout(r, 300));
      await new Promise(r => setTimeout(r, 400));
      if (!$('#overlays').lastElementChild) FX.whoIsPlaying();
    }
  })();
  return FX;
})();
