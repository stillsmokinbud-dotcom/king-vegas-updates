// A pretend PC or Xbox for testing the engine on Linux: Windows paths map to /tmp/kvfake/<drive>/...
'use strict';
const fs = require('fs'), path = require('path');
module.exports = function fakeBridge(platform, root = '/tmp/kvfake') {
  const real = p => { const m = String(p).match(/^([A-Za-z]):[\\/]?(.*)$/); if (!m) throw new Error('bad path ' + p); return path.join(root, m[1].toUpperCase(), ...m[2].split(/[\\/]+/).filter(Boolean)); };
  const launched = [];
  let proc = null;
  const B = {
    platform, launched, logs: [],
    info: async () => ({ platform, dataDir: platform === 'xbox' ? 'L:\\KingVegas' : 'C:\\Users\\player\\AppData\\Local\\KingVegas2', oldDataDir: platform === 'pc' ? 'C:\\Users\\player\\AppData\\Roaming\\KingVegasEmulationMachine' : '', appDir: 'C:\\KV' }),
    list: async p => { try { return fs.readdirSync(real(p), { withFileTypes: true }).map(d => { const st = fs.statSync(path.join(real(p), d.name)); return { name: d.name, dir: d.isDirectory(), size: st.size, mtime: st.mtimeMs }; }); } catch (e) { return null; } },
    read: async p => { try { return fs.readFileSync(real(p), 'utf8'); } catch (e) { return null; } },
    write: async (p, t) => { fs.mkdirSync(path.dirname(real(p)), { recursive: true }); fs.writeFileSync(real(p), t); return true; },
    writeBase64: async (p, b) => { fs.mkdirSync(path.dirname(real(p)), { recursive: true }); fs.writeFileSync(real(p), Buffer.from(b, 'base64')); return true; },
    exists: async p => { try { return fs.statSync(real(p)).isDirectory() ? 'dir' : 'file'; } catch (e) { return null; } },
    drives: async () => fs.readdirSync(root).filter(d => d.length === 1).map(d => d + ':\\'),
    launch: async o => { launched.push(o); proc = { running: true }; return { ok: true }; },
    launchUri: async u => { launched.push({ uri: u }); return { ok: true }; },
    procStatus: async () => proc || { running: false },
    stopProc: async () => { proc = null; },
    endProc: () => { proc = { running: false }; },
    mediaUrl: p => '/media?p=' + encodeURIComponent(p),
    open: u => launched.push({ open: u }),
    quit: () => {}, ready: () => {},
    log: m => B.logs.push(m),
  };
  return B;
};
