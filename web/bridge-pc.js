// The PC side of the bridge: the King Vegas program (KingVegas.exe) answers these over the
// local connection it opened for this window. The key in the address keeps other web pages out.
'use strict';
(function () {
  const token = new URLSearchParams(location.search).get('t') || sessionStorage.getItem('kv-t') || '';
  try { sessionStorage.setItem('kv-t', token); } catch (e) {}
  async function call(name, body) {
    const res = await fetch('/bridge/' + name, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-KV': token }, body: JSON.stringify(body || {}) });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(d.error || 'The King Vegas program did not answer');
    return d.v;
  }
  // tell the program this window is still open (and when it closes)
  setInterval(() => { call('ping').catch(() => {}); }, 5000);
  window.addEventListener('pagehide', () => { try { navigator.sendBeacon('/bye?t=' + encodeURIComponent(token)); } catch (e) {} });
  window.KVBridgePC = {
    platform: 'pc',
    info: () => call('info'),
    list: p => call('list', { p }),
    read: p => call('read', { p }),
    write: (p, text) => call('write', { p, text }),
    writeBase64: (p, b64) => call('writeb64', { p, b64 }),
    exists: p => call('exists', { p }),
    drives: () => call('drives'),
    launch: o => call('launch', o),
    procStatus: () => call('proc'),
    stopProc: () => call('stop'),
    open: target => call('open', { target }),
    quit: () => call('quit'),
    ready: () => call('ready').catch(() => {}),
    log: m => call('log', { m }).catch(() => {}),
    presence: p => call('presence', p || {}).catch(() => {}),
    moveToScreen: i => call('screen', { i }),
    install: spec => call('install', spec),
    jobs: () => call('jobs'),
    remoteStart: () => call('remoteStart'),
    remotePoll: () => call('remotePoll'),
    remoteReply: (rid, data) => call('remoteReply', { rid, data }),
    mediaUrl: p => '/media?p=' + encodeURIComponent(p) + '&t=' + encodeURIComponent(token),
  };
})();
