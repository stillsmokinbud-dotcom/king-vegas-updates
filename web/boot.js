// Starts the engine with the right bridge for this machine, before app.js asks for anything.
'use strict';
(function () {
  const B = window.KVBridgeXbox || window.KVBridgePC;
  const lib = window.KVEngineLib;
  let engine = null;
  const ready = (async () => {
    const catalog = await (await fetch('catalog.json')).json();
    engine = new lib.KVEngine(B, catalog);
    await engine.start();
    if (B.on) B.on('resumed', () => engine.onResume());       // the Xbox came back from an emulator
    return engine;
  })();
  ready.catch(e => { document.body.insertAdjacentHTML('beforeend', '<div class="toast bad" style="position:fixed;bottom:20px;left:20px;z-index:99">King Vegas could not start: ' + String(e && e.message || e).replace(/</g, '&lt;') + '</div>'); });
  // On the Xbox the web view may also turn controller presses into arrow keys. King Vegas
  // reads the controller itself, so those copies are ignored (otherwise every press counts twice).
  if (B.platform === 'xbox') {
    try { navigator.gamepadInputEmulation = 'gamepad'; } catch (e) {}
    let padAt = 0;
    (function watch() { requestAnimationFrame(watch); try { const gp = [...navigator.getGamepads()].find(g => g && g.connected); if (gp && (gp.buttons.some(b => b && b.pressed) || gp.axes.some(a => Math.abs(a) > 0.5))) padAt = performance.now(); } catch (e) {} })();
    const PAD_KEYS = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Enter', 'Escape', 'Backspace', ' ']);
    window.addEventListener('keydown', e => { if ((PAD_KEYS.has(e.key) || /^Gamepad/.test(e.key)) && performance.now() - padAt < 150) { e.stopImmediatePropagation(); e.preventDefault(); } }, true);
  }
  // Size of text and pictures: "Automatic" grows everything to suit big screens (as 0.9.x did),
  // or the size picked in Settings.
  const autoScale = () => Math.round(Math.min(2.75, Math.max(1.1, 1.1 * Math.min(window.innerHeight / 900, window.innerWidth / 1600))) * 100 / 5) * 5;
  function applyScale() {
    const st = engine && engine._debug.settings();
    const pick = st && st.uiScale ? st.uiScale : autoScale();
    document.documentElement.style.zoom = pick / 100;
  }
  ready.then(applyScale).catch(() => {});
  window.addEventListener('resize', () => { clearTimeout(applyScale.t); applyScale.t = setTimeout(applyScale, 200); });
  window.KVE = {
    ready,
    api: async (path, body) => (await ready).api(path, body),
    media: p => p ? B.mediaUrl(p) : '',
    sysart: (s, kind) => { const p = engine && engine.sysArtPath(s.id, kind === 'bg' ? 'bg' : kind); return p ? B.mediaUrl(p) : ''; },
    platform: B.platform,
    autoScale, applyScale,
  };
})();
