// Quick checks of the engine with a small made-up games drive (runs on GitHub before every build).
'use strict';
const assert = require('assert');
const fs = require('fs'), os = require('os'), path = require('path');
const { KVEngine, _util } = require('../web/engine.js');
const fakeBridge = require('./fakebridge.js');
const catalog = require('../web/catalog.json');
const wait = ms => new Promise(r => setTimeout(r, ms));

function makeDrive(root) {
  const put = (p, data = '') => { const f = path.join(root, ...p.split('/')); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, data); };
  put('E/Emulation/roms/snes/Super Mario World (USA).sfc');
  put('E/Emulation/roms/snes/Darkness, The (Japan).sfc');
  put('E/Emulation/roms/psx/Final Fantasy VII (USA) (Disc 1).chd');
  put('E/Emulation/roms/psx/Final Fantasy VII (USA) (Disc 2).chd');
  put('E/Emulation/roms/psx/Crash Bandicoot (USA).chd');
  put('E/Emulation/roms/xbox360/Hard Corps Uprising/default.xex');
  put('E/Emulation/roms/psx/gamelist.xml', '<gameList><game><path>./Crash Bandicoot (USA).chd</path><name>Crash Bandicoot</name><desc>A bandicoot.</desc><genre>Platform</genre><releasedate>19960909T000000</releasedate><players>1</players></game></gameList>');
  put('E/Emulation/thumbnails/Nintendo - Super Nintendo Entertainment System/Named_Boxarts/Super Mario World (USA).png', 'png');
  put('E/Emulation/saves/states/Super Mario World (USA).state.auto', 'x');
  put('E/Emulation/system-art/logos/snes.svg', '<svg/>');
  put('E/Emulation/kingvegas-shared.json', JSON.stringify({ version: 1, favorites: { 'psx|crash bandicoot (usa).chd': { on: true, at: 1 } }, names: {}, hiddenFromKids: {}, collections: {}, stats: { xbox: { 'snes|super mario world (usa).sfc': { plays: 3, seconds: 600, last: 5 } } } }));
}

(async () => {
  assert.strictEqual(_util.cleanName('Darkness, The (USA Europe).zar'), 'The Darkness');
  assert.strictEqual(_util.cleanName('25 to Life (USA).xiso.iso'), '25 to Life');
  assert.strictEqual(_util.discOf('Final Fantasy VII (USA) (Disc 2).chd'), 2);
  for (const platform of ['pc', 'xbox']) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'kv-'));
    makeDrive(root);
    const B = fakeBridge(platform, root);
    const E = new KVEngine(B, catalog);
    await E.start();
    for (let i = 0; i < 200 && !E._debug.lib().scanned; i++) await wait(20);
    const S = await E.api('/api/state');
    assert.strictEqual(S.total, 5, platform + ': 5 games (the 2-disc game counts once)');
    assert.strictEqual(S.favorites.length, 1, 'favorite from the shared file');
    const snes = await E.api('/api/games?system=snes');
    assert(snes.find(g => g.name === 'The Darkness'));
    assert(snes.find(g => g.name === 'Super Mario World').image.includes('Named_Boxarts'));
    assert.strictEqual(S.quickResume.length, 1, 'Quick Resume found the save');
    const crash = (await E.api('/api/games?system=psx')).find(g => g.name === 'Crash Bandicoot');
    assert.strictEqual(crash.year, 1996); assert.strictEqual(crash.genre, 'Platform');
    const r = await E.api('/api/launch', { id: snes[0].id, resume: true });
    if (platform === 'xbox') { assert(r.ok); assert(B.launched[0].uri.startsWith('retroarch:?cmd=retroarch -L cores\\snes9x_libretro.dll')); assert(B.launched[0].uri.includes('--appendconfig')); }
    else assert(r.need, 'no emulators on the made-up drive: King Vegas says what is missing');
    console.log(platform + ': ok');
  }
  console.log('UNIT TESTS PASSED');
})().catch(e => { console.error(e); process.exit(1); });
