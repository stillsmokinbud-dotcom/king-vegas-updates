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
  window.KVE = {
    ready,
    api: async (path, body) => (await ready).api(path, body),
    media: p => p ? B.mediaUrl(p) : '',
    sysart: (s, kind) => { const p = engine && engine.sysArtPath(s.id, kind === 'bg' ? 'bg' : kind); return p ? B.mediaUrl(p) : ''; },
    platform: B.platform,
  };
})();
