// The Xbox side of the bridge: the King Vegas Xbox app (a small C# shell around this page)
// answers these through WebView2 messages. Game files are shown through the address
// https://media.kingvegas/<drive>/<path>, which the app maps to the drives.
'use strict';
(function () {
  const wv = window.chrome && window.chrome.webview;
  if (!wv) return;
  let seq = 0; const waiting = new Map(); const listeners = {};
  wv.addEventListener('message', ev => {
    let m = ev.data; if (typeof m === 'string') { try { m = JSON.parse(m); } catch (e) { return; } }
    if (m && m.id && waiting.has(m.id)) { const w = waiting.get(m.id); waiting.delete(m.id); m.error ? w.reject(new Error(m.error)) : w.resolve(m.v); }
    else if (m && m.event) (listeners[m.event] || []).forEach(f => { try { f(m.data); } catch (e) {} });
  });
  function call(name, body) {
    return new Promise((resolve, reject) => { const id = ++seq; waiting.set(id, { resolve, reject }); wv.postMessage(JSON.stringify({ id, name, body: body || {} })); });
  }
  window.KVBridgeXbox = {
    platform: 'xbox',
    on: (event, f) => (listeners[event] = listeners[event] || []).push(f),
    info: () => call('info'),
    list: p => call('list', { p }),
    read: p => call('read', { p }),
    write: (p, text) => call('write', { p, text }),
    writeBase64: (p, b64) => call('writeb64', { p, b64 }),
    exists: p => call('exists', { p }),
    drives: () => call('drives'),
    launchUri: uri => call('launchUri', { uri }),
    procStatus: async () => ({ running: false }),
    stopProc: async () => {},
    open: target => call('launchUri', { uri: target }),
    quit: () => call('quit'),
    ready: () => call('ready').catch(() => {}),
    log: m => call('log', { m }).catch(() => {}),
    mediaUrl: p => { const m = String(p).match(/^([A-Za-z]):[\\/]?(.*)$/); return m ? 'https://media.kingvegas/' + m[1].toLowerCase() + '/' + m[2].split(/[\\/]/).map(encodeURIComponent).join('/') : ''; },
  };
})();
