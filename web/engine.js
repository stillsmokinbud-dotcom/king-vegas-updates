// King Vegas engine - the "brain" shared by the PC and the Xbox.
// It keeps the library, favorites, play time, profiles and settings, and answers every
// request the screen makes (the /api/... calls in app.js). It never touches the disk or
// starts a program itself: it asks the "bridge", a small helper that each machine provides
// (bridge-pc.js on the PC, bridge-xbox.js on the Xbox, a fake one in the tests).
'use strict';
(function (G) {
  const VERSION = '1.0.0';

  // ---------- small path helpers (Windows paths on both machines) ----------
  const SEP = '\\';
  const trimSep = p => String(p || '').replace(/[\\/]+$/, '');
  const join = (...parts) => parts.filter(x => x != null && x !== '').map((x, i) => i ? String(x).replace(/^[\\/]+/, '') : trimSep(x)).join(SEP);
  const base = p => String(p || '').replace(/[\\/]+$/, '').split(/[\\/]/).pop();
  const dir = p => { const s = trimSep(p); const i = Math.max(s.lastIndexOf('\\'), s.lastIndexOf('/')); return i > 0 ? s.slice(0, i) : ''; };
  const ext = p => { const b = base(p); const i = b.lastIndexOf('.'); return i > 0 ? b.slice(i).toLowerCase() : ''; };
  const noExt = p => { const b = base(p); const i = b.lastIndexOf('.'); return i > 0 ? b.slice(0, i) : b; };
  const low = s => String(s || '').toLowerCase();
  const now = () => Math.floor(Date.now() / 1000);
  const nowMs = () => Date.now();

  // ---------- names ----------
  // "Darkness, The (USA Europe)" -> "The Darkness"; region and dump tags are dropped.
  function cleanName(file, isDir) {
    let s = isDir ? base(file) : noExt(file);
    s = s.replace(/\.(ps5|ps4|ps3|xbox360|wiiu|xiso|god)$/i, '');
    s = s.replace(/(\.(xiso|god))+(?=\s*[\(\[]|$)/i, '');
    s = s.replace(/_/g, ' ').replace(/\s*[\(\[][^\)\]]*[\)\]]/g, '').replace(/\s{2,}/g, ' ').trim();
    const m = s.match(/^(.*?),\s*(The|A|An)(\s*[-:].*)?$/i);
    if (m) s = m[2] + ' ' + m[1] + (m[3] || '');
    return s || (isDir ? base(file) : noExt(file));
  }
  const discOf = name => { const m = String(name).match(/\((?:Disc|Disk|CD)\s*(\d+)(?:\s*of\s*\d+)?\)/i); return m ? +m[1] : 0; };
  // a forgiving key for matching names to pictures: lower case, letters and digits only
  const fold = s => low(cleanName(s)).replace(/&/g, 'and').replace(/[^a-z0-9]+/g, '');
  // libretro thumbnail names replace these characters with _
  const thumbSafe = s => String(s).replace(/[&*\/:`<>?\\|"]/g, '_');

  // ---------- small XML reader for gamelist.xml (EmulationStation / RetroBat) ----------
  const XML_ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
  const unxml = s => String(s).replace(/&(#x?[0-9a-f]+|amp|lt|gt|quot|apos);/gi, (m, e) => e[0] === '#' ? String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)) : XML_ENT[e.toLowerCase()]);
  function parseGamelist(text) {
    const out = [];
    const re = /<(game|folder)\b[^>]*>([\s\S]*?)<\/\1>/g; let m;
    while ((m = re.exec(text))) {
      const g = { folder: m[1] === 'folder' }; const body = m[2]; const fre = /<([a-zA-Z_]+)\b[^>]*>([\s\S]*?)<\/\1>/g; let f;
      while ((f = fre.exec(body))) g[f[1]] = unxml(f[2].trim());
      if (g.path) out.push(g);
    }
    return out;
  }

  // ---------- libretro database names, for box art from the thumbnails folder ----------
  const LIBRETRO_DB = {
    nes: 'Nintendo - Nintendo Entertainment System', snes: 'Nintendo - Super Nintendo Entertainment System', n64: 'Nintendo - Nintendo 64',
    gb: 'Nintendo - Game Boy', gbc: 'Nintendo - Game Boy Color', gba: 'Nintendo - Game Boy Advance', nds: 'Nintendo - Nintendo DS',
    '3ds': 'Nintendo - Nintendo 3DS', virtualboy: 'Nintendo - Virtual Boy', pokemini: 'Nintendo - Pokemon Mini', gamecube: 'Nintendo - GameCube', wii: 'Nintendo - Wii',
    megadrive: 'Sega - Mega Drive - Genesis', mastersystem: 'Sega - Master System - Mark III', gamegear: 'Sega - Game Gear', sega32x: 'Sega - 32X',
    segacd: 'Sega - Mega-CD - Sega CD', saturn: 'Sega - Saturn', dreamcast: 'Sega - Dreamcast', sg1000: 'Sega - SG-1000', pico: 'Sega - PICO',
    psx: 'Sony - PlayStation', ps2: 'Sony - PlayStation 2', psp: 'Sony - PlayStation Portable', psvita: 'Sony - PlayStation Vita', ps3: 'Sony - PlayStation 3',
    pcengine: 'NEC - PC Engine - TurboGrafx 16', supergrafx: 'NEC - PC Engine SuperGrafx', pcenginecd: 'NEC - PC Engine CD - TurboGrafx-CD',
    neogeo: 'SNK - Neo Geo', ngp: 'SNK - Neo Geo Pocket', ngpc: 'SNK - Neo Geo Pocket Color', atari2600: 'Atari - 2600', atari7800: 'Atari - 7800', lynx: 'Atari - Lynx', jaguar: 'Atari - Jaguar',
    xbox: 'Microsoft - Xbox', xbox360: 'Microsoft - Xbox 360', mame: 'MAME', fbneo: 'FBNeo - Arcade Games', dos: 'DOS', pico8: 'PICO-8', wswan: 'Bandai - WonderSwan', wswanc: 'Bandai - WonderSwan Color',
    colecovision: 'Coleco - ColecoVision', intellivision: 'Mattel - Intellivision', '3do': 'The 3DO Company - 3DO', c64: 'Commodore - 64', msx: 'Microsoft - MSX',
  };
  // Systems where each game can be a folder of its own (Xbox 360 GOD folders, PC games, PS3...)
  const FOLDER_GAMES = new Set(['windows', 'xbox360', 'ps3', 'ps4', 'ps5', 'wiiu', 'psvita', 'switch', 'scummvm', 'dos']);
  const LAUNCH_PREF = ['default.xex', 'eboot.bin', '.rpx', '.xex', '.exe', '.lnk', '.url', '.iso', '.wua', '.nsp', '.xci', '.vpk', '.zip', '.7z'];
  const SKIP_DIRS = new Set(['images', 'videos', 'media', 'manuals', 'snap', 'snaps', 'downloaded_images', 'downloaded_videos', 'marquees', 'thumbnails', 'boxart', 'screenshots', 'titles', 'wheel', 'covers', 'music', '.git', 'bios']);

  // ---------- what each emulator needs on the Xbox (Dev Mode apps, started by a link) ----------
  // The scheme is the name the emulator app registered; "cmd" is what it is told to run.
  // These can be changed without a new King Vegas in <Emulation>\kingvegas\xbox-emulators.json.
  const XBOX_EMUS = {
    retroarch: { name: 'RetroArch', scheme: 'retroarch', cmd: 'retroarch -L cores\\{core}_libretro.dll "{rom}"{extra}' },
    dolphin: { name: 'Dolphin', scheme: 'dolphin', cmd: 'dolphin.exe "{rom}"' },
    xbsx2: { name: 'XBSX2', scheme: 'xbsx2', cmd: 'xbsx2.exe "{rom}"' },
    xenia: { name: 'Xenia', scheme: 'xenia', cmd: 'xenia.exe "{rom}"' },
    'xenia-canary': { name: 'Xenia Canary', scheme: 'xeniacanary', cmd: 'xeniacanary.exe "{rom}"' },
    ppsspp: { name: 'PPSSPP', scheme: 'ppsspp', cmd: 'ppsspp.exe "{rom}"' },
    duckstation: { name: 'DuckStation', scheme: 'duckstation', cmd: 'duckstation.exe "{rom}"' },
    flycast: { name: 'Flycast', scheme: 'flycast', cmd: 'flycast.exe "{rom}"' },
    azahar: { name: 'Azahar', scheme: 'citrara', cmd: 'citrara.exe "{rom}"' },
    cemu: { name: 'Cemu', scheme: 'cemu', cmd: 'cemu.exe "{rom}"' },
    vita3k: { name: 'Vita3K', scheme: 'vita3k', cmd: 'vita3k.exe "{rom}"' },
    xemu: { name: 'xemu', scheme: 'xemu', cmd: 'xemu.exe "{rom}"' },
  };
  // Which Xbox emulator plays each system, best first. RetroArch cores are the ones the
  // Xbox build of RetroArch ships; a core found in your own playlists always wins.
  const XBOX_RUN = {
    nes: [['retroarch', 'fceumm'], ['retroarch', 'nestopia']], snes: [['retroarch', 'snes9x']], n64: [['retroarch', 'mupen64plus_next'], ['retroarch', 'parallel_n64']],
    gb: [['retroarch', 'gambatte']], gbc: [['retroarch', 'gambatte']], gba: [['retroarch', 'mgba']], nds: [['retroarch', 'melondsds'], ['retroarch', 'desmume']],
    '3ds': [['azahar'], ['retroarch', 'citra']], virtualboy: [['retroarch', 'mednafen_vb']], pokemini: [['retroarch', 'pokemini']],
    gamecube: [['dolphin'], ['retroarch', 'dolphin']], wii: [['dolphin'], ['retroarch', 'dolphin']], wiiu: [['cemu']],
    megadrive: [['retroarch', 'genesis_plus_gx'], ['retroarch', 'picodrive']], mastersystem: [['retroarch', 'genesis_plus_gx'], ['retroarch', 'gearsystem']],
    gamegear: [['retroarch', 'genesis_plus_gx'], ['retroarch', 'gearsystem']], sega32x: [['retroarch', 'picodrive']], segacd: [['retroarch', 'genesis_plus_gx']],
    sg1000: [['retroarch', 'genesis_plus_gx']], pico: [['retroarch', 'picodrive']], saturn: [['retroarch', 'mednafen_saturn'], ['retroarch', 'yabause']],
    dreamcast: [['flycast'], ['retroarch', 'flycast']], psx: [['duckstation'], ['retroarch', 'swanstation'], ['retroarch', 'pcsx_rearmed']], ps2: [['xbsx2']],
    psp: [['ppsspp'], ['retroarch', 'ppsspp']], psvita: [['vita3k']], pcengine: [['retroarch', 'mednafen_pce']], pcenginecd: [['retroarch', 'mednafen_pce']],
    supergrafx: [['retroarch', 'mednafen_supergrafx']], neogeo: [['retroarch', 'fbneo']], mame: [['retroarch', 'mame2003_plus'], ['retroarch', 'fbneo']], fbneo: [['retroarch', 'fbneo']],
    ngp: [['retroarch', 'mednafen_ngp']], ngpc: [['retroarch', 'mednafen_ngp']], dos: [['retroarch', 'dosbox_pure']], pico8: [['retroarch', 'retro8']],
    xbox: [['xemu']], xbox360: [['xenia'], ['xenia-canary']], atari2600: [['retroarch', 'stella']], atari7800: [['retroarch', 'prosystem']], lynx: [['retroarch', 'handy']],
  };

  function KVEngine(bridge, catalog) {
    const E = this;
    const B = bridge;
    const isXbox = () => B.platform === 'xbox';
    const SYS = catalog.systems.slice();
    const sysMap = {}; SYS.forEach(s => sysMap[s.id] = s);
    const folderMap = {}; SYS.forEach(s => (s.folders || [s.id]).forEach(f => { (folderMap[low(f)] = folderMap[low(f)] || []).push(s.id); }));

    let info = {}, settings = null, user = null, lib = { ver: 1, systems: {} };
    let libVer = 1, scanning = false, lastError = '', running = null, jobs = [];
    let xboxEmus = Object.assign({}, XBOX_EMUS);
    const byId = new Map();          // id -> game
    let saveTimer = 0;

    // ---------- storage ----------
    const dataFile = name => join(info.dataDir, name);
    async function readJSON(path, fallback) {
      try { const t = await B.read(path); if (t == null || t === '') return fallback; return JSON.parse(t.replace(/^\uFEFF/, '')); }
      catch (e) { log('could not read ' + path + ': ' + e.message); return fallback; }
    }
    async function writeJSON(path, obj) { await B.write(path, JSON.stringify(obj, null, 1)); }
    function log(msg) { try { B.log && B.log(msg); } catch (e) {} }
    function saveSoon() { clearTimeout(saveTimer); saveTimer = setTimeout(saveNow, 400); }
    async function saveNow() { clearTimeout(saveTimer); try { await writeJSON(dataFile('settings.json'), settings); await writeJSON(dataFile('user.json'), user); } catch (e) { lastError = 'Could not save settings: ' + e.message; } }

    const DEFAULT_SETTINGS = () => ({ romRoots: [], emuDir: '', biosDir: '', savesDir: '', look: {}, noIntro: false, noMotion: false, fullscreen: true,
      introSound: '', uiScale: 0, monitor: 0, seenVersion: '', choice: {}, boxArtRegion: '', tune: { global: {}, sys: {}, game: {} },
      cheevosUser: '', cheevosPass: '', raKey: '', ssUser: '', ssPass: '' });
    const DEFAULT_USER = () => ({ profiles: ['Player 1'], profile: 'Player 1', pics: {}, kids: [], kidPin: '',
      favs: {}, recent: {}, stats: {}, otherStats: {}, names: {}, hidden: {}, progress: {}, collections: {}, quick: {} });

    // ---------- start ----------
    E.start = async function () {
      info = await B.info();
      settings = Object.assign(DEFAULT_SETTINGS(), await readJSON(dataFile('settings.json'), {}));
      user = Object.assign(DEFAULT_USER(), await readJSON(dataFile('user.json'), {}));
      if (!user.profiles.length) user.profiles = ['Player 1'];
      if (!user.profiles.includes(user.profile)) user.profile = user.profiles[0];
      await importOldKingVegas();
      await findRoots();
      const cached = await readJSON(dataFile('library.json'), null);
      if (cached && cached.systems) { lib = cached; indexLibrary(); }
      libVer = (lib.ver || 1) + 1;
      await loadXboxEmus();
      if (running == null && user.playing) await finishGame(true);   // the Xbox came back from a game
      await findSysArt().catch(() => {});
      await checkEmulators().catch(() => {});
      E.rescan();
      return E;
    };

    // The first time, copy what the old King Vegas (0.9.x) knew: folders, look and profiles.
    async function importOldKingVegas() {
      if (settings.importedOld || !info.oldDataDir) return;
      const old = await readJSON(join(info.oldDataDir, 'settings.json'), null);
      settings.importedOld = true;
      if (!old) return;
      for (const k of ['romRoots', 'emuDir', 'biosDir', 'savesDir', 'look', 'noIntro', 'noMotion', 'fullscreen', 'introSound', 'uiScale', 'boxArtRegion', 'choice', 'seenVersion', 'cheevosUser', 'cheevosPass', 'raKey', 'ssUser', 'ssPass']) if (old[k] != null && old[k] !== '') settings[k] = old[k];
      if (old.tune) settings.tune = Object.assign({ global: {}, sys: {}, game: {} }, old.tune);
      if (Array.isArray(old.profiles) && old.profiles.length) { user.profiles = old.profiles.slice(); user.profile = old.profile && old.profiles.includes(old.profile) ? old.profile : old.profiles[0]; }
      if (Array.isArray(old.kidProfiles)) user.kids = old.kidProfiles.slice();
      if (old.profPics) user.pics = Object.assign({}, old.profPics);
      log('imported the old King Vegas settings');
      saveSoon();
    }

    // Games folders: the ones saved, with the drive letter fixed if the drive moved,
    // plus any drive with an Emulation\roms folder (the Xbox drive).
    async function findRoots() {
      const drives = (await B.drives().catch(() => [])) || [];
      const roots = [];
      const add = async p => { if (p && !roots.some(r => low(r) === low(p)) && await B.exists(p) === 'dir') roots.push(p); };
      for (const r of settings.romRoots || []) {
        if (await B.exists(r) === 'dir') { await add(r); continue; }
        // same folder on another drive letter (the drive was plugged in somewhere else)
        const rest = String(r).replace(/^[A-Za-z]:/, '');
        for (const d of drives) { const p = trimSep(d) + rest; if (await B.exists(p) === 'dir') { await add(p); break; } }
      }
      for (const d of drives) for (const sub of ['Emulation\\roms', 'RetroBat\\roms', 'roms']) await add(join(d, sub));
      if (roots.length) settings.romRoots = roots;
    }

    async function loadXboxEmus() {
      for (const r of settings.romRoots || []) {
        const over = await readJSON(join(dir(r), 'kingvegas', 'xbox-emulators.json'), null);
        if (over && typeof over === 'object') { for (const [k, v] of Object.entries(over)) xboxEmus[k] = Object.assign({}, xboxEmus[k] || {}, v); break; }
      }
    }

    // ---------- the library ----------
    function indexLibrary() {
      byId.clear();
      for (const [sid, list] of Object.entries(lib.systems)) for (const g of list) { g.system = sid; byId.set(g.id, g); }
    }
    const emuRootOf = root => dir(root);            // F:\Emulation\roms -> F:\Emulation

    E.rescan = function () {
      if (scanning) return; scanning = true;
      scanAll().catch(e => { lastError = 'Scan failed: ' + e.message; log(lastError); }).finally(() => { scanning = false; });
    };

    async function scanAll() {
      const t0 = nowMs();
      const systems = {};
      const art = { thumbs: {}, playlists: {} };
      for (const root of settings.romRoots || []) {
        const eroot = emuRootOf(root);
        await readPlaylists(eroot, art);
        const top = await B.list(root);
        if (!top) continue;
        for (const ent of top) {
          if (!ent.dir) continue;
          for (const sid of folderMap[low(ent.name)] || []) {
            const sys = sysMap[sid];
            const found = await scanSystemFolder(sys, join(root, ent.name), eroot, art);
            found.forEach(g => g.root = root);
            (systems[sid] = systems[sid] || []).push(...found);
          }
        }
      }
      for (const sid of Object.keys(systems)) {
        const seen = new Set(), list = [], kept = new Map();
        const rootOf = new Map();
        for (const g of systems[sid]) {
          if (seen.has(g.id)) {
            if (rootOf.get(g.id) !== g.root) {                  // the same game in a second games folder: show it once,
              const k = kept.get(g.id);          // keeping any pictures only the second copy had
              if (k) for (const f of ['image', 'shots', 'core', 'video', 'desc', 'year', 'genre']) if (!k[f] && g[f]) k[f] = g[f];
              continue;
            }
            g.id = g.id + '#' + low(g.rel); if (seen.has(g.id)) continue;   // two files with one name in different folders: show both
          }
          seen.add(g.id); rootOf.set(g.id, g.root); kept.set(g.id, g); delete g.root; list.push(g);
        }
        list.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true }));
        systems[sid] = list;
      }
      const changed = JSON.stringify(Object.keys(systems).map(k => [k, systems[k].length])) !== JSON.stringify(Object.keys(lib.systems || {}).map(k => [k, lib.systems[k].length]));
      lib = { ver: (lib.ver || 1) + 1, systems, scanned: now() };
      indexLibrary(); libVer++;
      await writeJSON(dataFile('library.json'), lib).catch(() => {});
      await findStates().catch(e => log('states: ' + e.message));
      await syncShared().catch(e => log('sync: ' + e.message));
      log('library: ' + byId.size + ' games in ' + ((nowMs() - t0) / 1000).toFixed(1) + 's' + (changed ? '' : ' (no change)'));
    }

    async function readPlaylists(eroot, art) {
      const pdir = join(eroot, 'playlists');
      const items = await B.list(pdir); if (!items) return;
      for (const it of items) {
        if (it.dir || ext(it.name) !== '.lpl') continue;
        const pl = await readJSON(join(pdir, it.name), null); if (!pl || !Array.isArray(pl.items)) continue;
        const db = noExt(it.name);
        for (const x of pl.items) {
          if (!x.path) continue;
          const corePath = x.core_path && x.core_path !== 'DETECT' ? x.core_path : (pl.default_core_path || '');
          art.playlists[low(base(x.path))] = { label: x.label || '', db: x.db_name ? noExt(x.db_name) : db, core: corePath ? base(corePath).replace(/_libretro\.dll$/i, '') : '' };
        }
      }
    }
    async function thumbIndex(eroot, db, kind, art) {
      const key = eroot + '|' + db + '|' + kind;
      if (art.thumbs[key]) return art.thumbs[key];
      const d = join(eroot, 'thumbnails', db, kind);
      const files = (await B.list(d)) || [];
      const exact = new Map(), loose = new Map();
      for (const f of files) { if (f.dir) continue; exact.set(low(f.name), f.name); const k = fold(f.name); if (!loose.has(k)) loose.set(k, f.name); }
      return (art.thumbs[key] = { d, exact, loose });
    }

    async function scanSystemFolder(sys, sdir, eroot, art) {
      const exts = new Set((sys.ext || []).map(low));
      const out = [];
      const gl = {};
      const glText = await B.read(join(sdir, 'gamelist.xml')).catch(() => null);
      if (glText) for (const g of parseGamelist(glText)) gl[low(g.path.replace(/^\.[\\/]/, '').replace(/\//g, '\\'))] = g;
      const db = LIBRETRO_DB[sys.id];
      async function walk(d, rel, depth) {
        const items = await B.list(d); if (!items) return;
        const m3us = items.filter(i => !i.dir && ext(i.name) === '.m3u').map(i => fold(i.name));
        for (const it of items) {
          const r = rel ? rel + '\\' + it.name : it.name;
          if (it.dir) {
            if (SKIP_DIRS.has(low(it.name))) continue;
            if (depth === 0 && FOLDER_GAMES.has(sys.id)) {
              const launch = await findLaunchInside(join(d, it.name), exts);
              if (launch) { out.push(makeGame(sys, sdir, r, it.name, launch, true, gl)); continue; }
            }
            if (depth < 4) await walk(join(d, it.name), r, depth + 1);
            continue;
          }
          const e = ext(it.name);
          if (!exts.has(e) || low(it.name) === 'gamelist.xml') continue;
          if (e !== '.m3u' && m3us.includes(fold(it.name))) continue;      // part of a multi-disc set
          out.push(makeGame(sys, sdir, r, it.name, join(d, it.name), false, gl));
        }
      }
      await walk(sdir, '', 0);
      // multi-disc games without an .m3u: show disc 1 only
      const discGroups = {};
      for (const g of out) { const n = discOf(g.file); if (n) (discGroups[dir(g.rel) + '|' + fold(g.file)] = discGroups[dir(g.rel) + '|' + fold(g.file)] || []).push(g); }
      const drop = new Set();
      for (const grp of Object.values(discGroups)) { if (grp.length < 2) continue; grp.sort((a, b) => discOf(a.file) - discOf(b.file)); grp.slice(1).forEach(x => drop.add(x)); grp[0].discs = grp.length; }
      const list = out.filter(g => !drop.has(g));
      // pictures: gamelist first, then the libretro thumbnails folder
      for (const g of list) {
        if (!g.image && db) {
          const pl = art.playlists[low(g.file)];
          const tdb = (pl && pl.db) || db;
          const ti = await thumbIndex(eroot, tdb, 'Named_Boxarts', art);
          const cands = [pl && pl.label, noExt(g.file), g.name].filter(Boolean);
          let hit = null;
          for (const c of cands) { hit = ti.exact.get(low(thumbSafe(c) + '.png')); if (hit) break; }
          if (!hit) for (const c of cands) { hit = ti.loose.get(fold(c + '.png')); if (hit) break; }
          if (hit) g.image = join(ti.d, hit);
          for (const kind of ['Named_Snaps', 'Named_Titles']) {
            const si = await thumbIndex(eroot, tdb, kind, art);
            let s = null; for (const c of cands) { s = si.exact.get(low(thumbSafe(c) + '.png')) || si.loose.get(fold(c + '.png')); if (s) break; }
            if (s) (g.shots = g.shots || []).push(join(si.d, s));
          }
        }
        const pl = art.playlists[low(g.file)];
        if (pl && pl.core) g.core = pl.core;
        if (pl && pl.label && !g.glName && g.name === cleanName(g.file, g.isDir)) g.name = cleanName(pl.label);
        delete g.glName; delete g.isDir;
      }
      return list;
    }

    async function findLaunchInside(d, exts) {
      const found = [];
      async function look(p, depth) {
        const items = await B.list(p); if (!items) return;
        for (const it of items) {
          if (it.dir) { if (depth < 2 && !SKIP_DIRS.has(low(it.name))) await look(join(p, it.name), depth + 1); continue; }
          found.push(join(p, it.name));
        }
      }
      await look(d, 0);
      for (const pref of LAUNCH_PREF) {
        const hit = found.find(f => pref.startsWith('.') ? ext(f) === pref : low(base(f)) === pref);
        if (hit && (exts.has(ext(hit)) || ['default.xex', 'eboot.bin'].includes(low(base(hit))) || ['.rpx', '.xex', '.exe', '.lnk', '.url'].includes(ext(hit)))) return hit;
      }
      // Xbox 360 "Games on Demand" folders have files with no extension: hand Xenia the folder's first such file
      const god = found.find(f => !ext(f) && /\\[0-9A-F]{8}\\0000[0-9A-F]{4}\\/i.test(f));
      return god || null;
    }

    function makeGame(sys, sdir, rel, file, launch, isDir, gl) {
      const meta = gl[low(rel)] || gl[low(rel.replace(/\\/g, '/'))] || null;
      const key = sys.id + '|' + low(file);
      const g = { id: key, key, system: sys.id, file, rel, path: join(sdir, rel), launch, name: cleanName(file, isDir), isDir };
      if (meta) {
        if (meta.name) { g.name = meta.name; g.glName = true; }
        const mp = p => p ? (/^[a-z]:|^\\\\/i.test(p) ? p : join(sdir, p.replace(/^\.[\\/]/, '').replace(/\//g, '\\'))) : '';
        if (meta.image || meta.thumbnail) g.image = mp(meta.image || meta.thumbnail);
        if (meta.video) g.video = mp(meta.video);
        if (meta.manual) g.manual = mp(meta.manual);
        if (meta.music) g.music = mp(meta.music);
        if (meta.desc) g.desc = meta.desc;
        if (meta.developer) g.developer = meta.developer;
        if (meta.publisher) g.publisher = meta.publisher;
        if (meta.genre) g.genre = meta.genre;
        if (meta.players) g.players = meta.players;
        if (meta.rating && +meta.rating > 0) g.rating = Math.round(+meta.rating * 10) / 10;
        if (meta.releasedate && /^\d{4}/.test(meta.releasedate)) g.year = +meta.releasedate.slice(0, 4);
      }
      return g;
    }

    // ---------- per-profile and shared data ----------
    const P = () => user.profile;
    const isKidProfile = n => (user.kids || []).some(k => low(k) === low(n));
    const kidNow = () => isKidProfile(P());
    const favsOf = name => (user.favs[name] = user.favs[name] || {});
    const recentOf = name => (user.recent[name] = user.recent[name] || []);
    const isOn = rec => !!(rec && rec.on);
    function statsOf(id) {
      const g = byId.get(id); const key = g ? g.key : id;
      const mine = user.stats[key] || {}; let plays = mine.plays || 0, seconds = mine.seconds || 0, last = mine.last || 0;
      for (const dev of Object.values(user.otherStats || {})) { const o = dev[key]; if (o) { plays += o.plays || 0; seconds += o.seconds || 0; last = Math.max(last, o.last || 0); } }
      return { plays, seconds, last };
    }
    function nameOf(g) { const n = user.names[g.key]; return n && n.name ? n.name : g.name; }
    function visible(g) { return !(kidNow() && isOn(user.hidden[g.key])); }

    // what the screen gets for one game
    function view(g) {
      const st = statsOf(g.id), pr = user.progress[g.key];
      const v = { id: g.id, system: g.system, name: nameOf(g), file: g.discs ? g.file + ' (' + g.discs + ' discs)' : g.file, image: coverOf(g), video: g.video || '',
        year: g.year || '', genre: g.genre || '', developer: g.developer || '', publisher: g.publisher || '', players: g.players || '', rating: g.rating || 0, desc: g.desc || '',
        fav: isOn(favsOf(P())[g.key]), hidden: isOn(user.hidden[g.key]), plays: st.plays, seconds: st.seconds, last: st.last,
        progress: pr && pr.v ? pr.v : '', manual: g.manual || '', music: g.music || '', resume: !!quickOf(g) };
      return v;
    }
    function coverOf(g) { const c = user.covers && user.covers[g.key]; return (c && c.path) || g.image || ''; }
    const games = () => [...byId.values()].filter(visible);
    const gamesOf = sid => (lib.systems[sid] || []).filter(visible);

    // ---------- systems and emulators ----------
    function optionsFor(s) {
      if (isXbox()) {
        const list = XBOX_RUN[s.id] || (s.run || []).filter(r => xboxEmus[r.emu]).map(r => [r.emu, r.core]);
        return list.map(([emu, core]) => ({ emu, core: core || '', label: (xboxEmus[emu] || { name: emu }).name + (core ? ' · ' + core : ''), installed: true, downloadable: false }));
      }
      return (s.run || []).map(r => { const e = catalog.emulators[r.emu] || { name: r.emu }; const found = emuStatus[r.emu + (r.core ? ':' + r.core : '')] || emuStatus[r.emu];
        return { emu: r.emu, core: r.core || '', label: e.name + (r.core ? ' · ' + r.core : ''), installed: !!(found && found.ok), downloadable: r.core ? !!catalog.coreUrl : !!e.download }; });
    }
    const emuStatus = {};      // filled in by checkEmulators (PC)
    async function checkEmulators() {
      if (isXbox()) return;
      for (const [id, e] of Object.entries(catalog.emulators)) {
        if (id === 'native') { emuStatus[id] = { ok: true, path: '' }; continue; }
        const exe = await findEmuExe(id, e); emuStatus[id] = { ok: !!exe, path: exe || '' };
      }
      for (const s of SYS) for (const r of s.run || []) if (r.core && emuStatus[r.emu] && emuStatus[r.emu].ok) {
        const core = join(dir(emuStatus[r.emu].path), 'cores', r.core + '_libretro.dll');
        emuStatus[r.emu + ':' + r.core] = { ok: await B.exists(core) === 'file', path: core };
      }
    }
    async function findEmuExe(id, e) {
      const names = (e.exe || []).map(low); if (!names.length) return null;
      const roots = [settings.emuDir, info.appDir && join(info.appDir, 'emulators')].filter(Boolean);
      for (const r of roots) {
        for (const sub of [e.dir, id, e.name, '']) {
          if (sub == null) continue;
          const d = sub ? join(r, sub) : r;
          const hit = await findBelow(d, names, sub ? 2 : 0); if (hit) return hit;
        }
      }
      return null;
    }
    async function findBelow(d, names, depth) {
      const items = await B.list(d); if (!items) return null;
      for (const it of items) if (!it.dir && names.includes(low(it.name))) return join(d, it.name);
      if (depth > 0) for (const it of items) if (it.dir) { const h = await findBelow(join(d, it.name), names, depth - 1); if (h) return h; }
      return null;
    }

    function systemView(s) {
      const list = gamesOf(s.id); const opts = optionsFor(s);
      let sel = Math.min(Math.max(0, (settings.choice || {})[s.id] || 0), Math.max(0, opts.length - 1));
      let most = ''; let best = 0; for (const g of list) { const st = statsOf(g.id); if (st.seconds > best) { best = st.seconds; most = nameOf(g); } }
      const art = sysArt[s.id] || {};
      return { id: s.id, name: s.name, short: s.short, maker: s.maker, year: s.year, folders: s.folders || [s.id], ext: s.ext || [], kind: s.kind || '',
        count: list.length, options: opts, selected: sel, logo: !!art.logo, console: !!art.console, art: !!art.bg, most, bios: { status: 'none', items: [], note: '' } };
    }
    // system pictures: <Emulation>\system-art\logos|consoles|background (copied from RetroBat's Carbon theme)
    const sysArt = {};
    async function findSysArt() {
      for (const root of settings.romRoots || []) {
        const sa = join(emuRootOf(root), 'system-art');
        const kinds = { logo: 'logos', console: 'consoles', bg: 'background' };
        for (const [kind, folder] of Object.entries(kinds)) {
          const items = await B.list(join(sa, folder)); if (!items) continue;
          const files = new Map(items.filter(i => !i.dir).map(i => [low(i.name), i.name]));
          for (const s of SYS) {
            if (sysArt[s.id] && sysArt[s.id][kind]) continue;
            const names = [s.id, ...(s.folders || [])];
            const tries = kind === 'logo' ? names.flatMap(n => [n + '-w.svg', n + '.svg', n + '.png']) : names.flatMap(n => [n + '.png', n + '.jpg', n + '.webp', n + '.svg']);
            for (const t of tries) { const f = files.get(low(t)); if (f) { (sysArt[s.id] = sysArt[s.id] || {})[kind] = join(sa, folder, f); break; } }
          }
        }
      }
    }
    E.sysArtPath = (id, kind) => (sysArt[id] || {})[kind] || '';

    // ---------- Quick Resume: RetroArch auto save states ----------
    function quickOf(g) { const q = user.quick && user.quick[g.key]; return q && q.state ? q : null; }
    async function findStates() {
      // RetroArch keeps "<game>.state.auto" (and a .png picture when "Save State Thumbnails" is on)
      // in its states folder. We look in the usual places on this machine.
      const dirs = new Set();
      for (const r of settings.romRoots || []) { dirs.add(join(emuRootOf(r), 'saves')); dirs.add(join(emuRootOf(r), 'states')); }
      if (emuStatus.retroarch && emuStatus.retroarch.path) dirs.add(join(dir(emuStatus.retroarch.path), 'states'));
      if (settings.savesDir) dirs.add(settings.savesDir);
      const found = {};
      async function walk(d, depth) {
        const items = await B.list(d); if (!items) return;
        for (const it of items) {
          if (it.dir) { if (depth < 3) await walk(join(d, it.name), depth + 1); continue; }
          const m = it.name.match(/^(.*)\.state(\d*|\.auto)(\.png)?$/i); if (!m) continue;
          const k = low(m[1]); const rec = found[k] = found[k] || {};
          if (m[3]) rec.png = join(d, it.name); else if (!rec.state || (it.mtime || 0) > (rec.t || 0)) { rec.state = join(d, it.name); rec.t = it.mtime || 0; rec.auto = m[2] === '.auto'; }
        }
      }
      for (const d of dirs) await walk(d, 0);
      user.quick = {};
      for (const g of byId.values()) {
        const rec = found[low(noExt(g.file))]; if (!rec || !rec.state) continue;
        user.quick[g.key] = { state: rec.state, png: rec.png || '', t: rec.t ? Math.floor(rec.t / 1000) : 0 };
      }
    }

    // ---------- the shared file (kingvegas-shared.json next to each games folder) ----------
    // Same format as King Vegas 0.9.39+, so the old PC version and the Xbox keep reading it.
    const device = () => isXbox() ? 'xbox' : 'pc';
    async function syncShared() {
      const files = []; let changes = 0, ok = true;
      for (const r of settings.romRoots || []) {
        const f = join(emuRootOf(r), 'kingvegas-shared.json'); files.push(f);
        const theirs = await readJSON(f, null) || {};
        changes += mergeShared(theirs);
        const out = buildShared(theirs);
        try { await writeJSON(f, out); } catch (e) { ok = false; }
      }
      if (changes) { libVer++; saveSoon(); }
      return { files, ok, changes };
    }
    const first = () => user.profiles[0];
    function mergeMap(mine, theirs, field) {
      let n = 0;
      for (const [k, v] of Object.entries(theirs || {})) {
        if (!v || typeof v !== 'object') continue;
        const m = mine[k];
        if (!m || (v.at || 0) > (m.at || 0)) { const nv = Object.assign({}, v); if (field) nv[field] = v[field]; if (JSON.stringify(m) !== JSON.stringify(nv)) { mine[k] = nv; n++; } }
      }
      return n;
    }
    function mergeShared(t) {
      let n = 0;
      n += mergeMap(favsOf(first()), t.favorites);
      if (t.kvFavs) for (const [p, map] of Object.entries(t.kvFavs)) if (user.profiles.includes(p)) n += mergeMap(favsOf(p), map);
      n += mergeMap(user.names, t.names);
      n += mergeMap(user.hidden, t.hiddenFromKids);
      n += mergeMap(user.progress, t.kvProgress);
      if (t.kvCovers) { user.covers = user.covers || {}; n += mergeMap(user.covers, t.kvCovers); }
      for (const [name, c] of Object.entries(t.collections || {})) {
        const m = user.collections[name];
        if (!m || (c.at || 0) > (m.at || 0)) { user.collections[name] = JSON.parse(JSON.stringify(c)); n++; }
      }
      user.otherStats = user.otherStats || {};
      // this machine's own play time, as the old King Vegas (or another copy of this one) left it
      const own = (t.stats || {})[device()];
      if (own) for (const [k, v] of Object.entries(own)) { const m = user.stats[k]; if (!m || (v.last || 0) > (m.last || 0) || ((v.last || 0) === (m.last || 0) && (v.seconds || 0) > (m.seconds || 0))) { if (JSON.stringify(m) !== JSON.stringify(v)) { user.stats[k] = Object.assign({}, v); n++; } } }
      for (const [dev, st] of Object.entries(t.stats || {})) if (dev !== device()) { if (JSON.stringify(user.otherStats[dev]) !== JSON.stringify(st)) { user.otherStats[dev] = st; n++; } }
      return n;
    }
    function buildShared(t) {
      const out = Object.assign({}, t);
      out.version = 1; out.saved = now();
      out.favorites = Object.assign({}, favsOf(first()));
      out.kvFavs = {}; for (const p of user.profiles.slice(1)) out.kvFavs[p] = Object.assign({}, favsOf(p));
      out.names = Object.assign({}, user.names); out.hiddenFromKids = Object.assign({}, user.hidden);
      out.collections = JSON.parse(JSON.stringify(user.collections));
      out.kvProgress = Object.assign({}, user.progress);
      if (user.covers) out.kvCovers = Object.assign({}, user.covers);
      out.stats = Object.assign({}, t.stats || {}, user.otherStats || {}); out.stats[device()] = Object.assign({}, user.stats);
      return out;
    }

    // ---------- launching ----------
    function pickOption(g, force) {
      const s = sysMap[g.system]; const opts = optionsFor(s); if (!opts.length) return null;
      const sel = Math.min((settings.choice || {})[s.id] || 0, opts.length - 1);
      const o = Object.assign({}, opts[sel]);
      if (isXbox() && o.emu === 'retroarch' && g.core) o.core = g.core;       // the core your Xbox playlist uses
      return o;
    }
    function quoteArg(a) { return /[\s"]/.test(a) ? '"' + String(a).replace(/"/g, '\\"') + '"' : a; }
    async function launch(id, force, resume) {
      if (running) throw new Error('A game is already running.');
      const g = byId.get(id); if (!g) throw new Error('That game is not in the library any more. Try rescanning.');
      const opt = pickOption(g); if (!opt) throw new Error('No emulator is set up for this system yet.');
      const extraCfg = opt.emu === 'retroarch' ? await retroarchConfig(g, !!resume) : '';
      if (isXbox()) {
        const em = xboxEmus[opt.emu]; if (!em) throw new Error(opt.label + ' is not set up for the Xbox.');
        const extra = extraCfg ? ' --appendconfig "' + extraCfg + '"' : '';
        const cmd = em.cmd.replace('{core}', opt.core || '').replace('{rom}', encodeURIComponent(g.launch)).replace('{extra}', extra);
        const uri = em.scheme + ':?cmd=' + cmd + '&launchOnExit=kingvegas:';
        await beginGame(g, opt);
        const r = await B.launchUri(uri);
        if (r && r.ok === false) { await endGame(false); throw new Error('Could not open ' + em.name + '. Is it installed in Dev Mode?'); }
        return { ok: true };
      }
      // PC
      if (opt.emu === 'native') { await beginGame(g, opt); await B.launch({ exe: g.launch, args: [], cwd: dir(g.launch), shell: true }); return { ok: true }; }
      const e = catalog.emulators[opt.emu];
      const st = emuStatus[opt.emu];
      if (!st || !st.ok) return { need: { emu: opt.emu, core: '', label: e.name, downloadable: !!e.download && !!B.install, note: e.note || '', site: e.site || '', folder: join(settings.emuDir || '(emulators folder)', e.dir || opt.emu) } };
      let core = '';
      if (opt.core) { const cs = emuStatus[opt.emu + ':' + opt.core]; if (!cs || !cs.ok) return { need: { emu: opt.emu, core: opt.core, label: e.name + ' · ' + opt.core, downloadable: !!catalog.coreUrl && !!B.install, note: 'This RetroArch core is not installed. In RetroArch: Main Menu > Online Updater > Core Downloader > ' + opt.core + '.', site: '', folder: join(dir(st.path), 'cores') } }; core = cs.path; }
      const args = [];
      for (const a of e.args || []) {
        if (a === '{core}') args.push(core); else if (a === '{rom}') args.push(g.launch); else args.push(a.replace('{rom}', g.launch).replace('{core}', core));
      }
      if (extraCfg && opt.emu === 'retroarch') args.push('--appendconfig', extraCfg);
      await beginGame(g, opt);
      const r = await B.launch({ exe: st.path, args, cwd: dir(st.path) });
      if (r && r.ok === false) { await endGame(false); throw new Error(r.error || 'The emulator did not start.'); }
      return { ok: true };
    }
    // A small RetroArch config added on top of yours for each game: your Picture and play
    // options, Quick Resume (keep a save when you leave; load it when you pick Resume) and a
    // bezel if <Emulation>\bezels has one for this game or system (The Bezel Project format).
    async function retroarchConfig(g, resume) {
      const root = (settings.romRoots || [])[0]; if (!root) return '';
      const eroot = emuRootOf(root);
      const t = tuneView('game:' + g.id).options.reduce((m, o) => (m[o.key] = o.effective, m), {});
      const lines = [];
      const yes = v => v ? '"true"' : '"false"';
      lines.push('video_smooth = ' + yes(t.smooth === 'on'));
      lines.push('rewind_enable = ' + yes(t.rewind === 'on'));
      const keep = t.resume !== 'off';
      lines.push('savestate_auto_save = ' + yes(keep), 'savestate_auto_load = ' + yes(keep && resume), 'savestate_thumbnail_enable = "true"');
      let bezel = '';
      if (t.bezel !== 'off') {
        for (const r of settings.romRoots || []) {
          const bd = join(emuRootOf(r), 'bezels', g.system);
          for (const c of [join(bd, noExt(g.file) + '.cfg'), join(bd, cleanName(g.file) + '.cfg'), join(emuRootOf(r), 'bezels', g.system + '.cfg')]) { if (await B.exists(c) === 'file') { bezel = c; break; } }
          if (bezel) break;
        }
      }
      if (bezel) lines.push('input_overlay_enable = "true"', 'input_overlay = "' + bezel + '"', 'input_overlay_opacity = "1.000000"', 'input_overlay_hide_in_menu = "false"');
      else if (t.bezel === 'off') lines.push('input_overlay_enable = "false"');
      const f = join(eroot, 'kingvegas', 'launch.cfg');
      try { await B.write(f, lines.join('\n') + '\n'); } catch (e) { return ''; }
      return f;
    }
    async function beginGame(g, opt) {
      running = { id: g.id, name: nameOf(g), emu: opt.label, start: now() };
      user.playing = { id: g.id, key: g.key, start: running.start };
      const r = recentOf(P()); const i = r.indexOf(g.key); if (i >= 0) r.splice(i, 1); r.unshift(g.key); r.length = Math.min(r.length, 30);
      await saveNow();
      try { B.presence && B.presence({ game: running.name, system: (sysMap[g.system] || {}).name || '', start: running.start }); } catch (e) {}
    }
    async function endGame(counted) {
      const p = user.playing; running = null; user.playing = null;
      if (p && counted) {
        const secs = Math.max(0, Math.min(now() - p.start, 24 * 3600));
        if (secs >= 5) { const st = user.stats[p.key] = user.stats[p.key] || { plays: 0, seconds: 0, last: 0 }; st.plays++; st.seconds += secs; st.last = now(); }
      }
      libVer++; await saveNow();
      try { B.presence && B.presence(null); } catch (e) {}
      findStates().then(() => { libVer++; }).catch(() => {});
      syncShared().catch(() => {});
    }
    async function finishGame() { await endGame(true); }
    E.onResume = async function () { if (user && user.playing) await finishGame(); };    // Xbox: back from the emulator

    async function checkRunning() {
      if (!running || isXbox()) return;
      const st = await B.procStatus().catch(() => ({ running: false }));
      if (!st.running) await finishGame();
    }

    // ---------- lists for the home screen ----------
    function listFromKeys(keys, n) { const out = []; for (const k of keys) { const g = byKey(k); if (g && visible(g)) out.push(view(g)); if (out.length >= n) break; } return out; }
    function byKey(k) { for (const g of byId.values()) if (g.key === k) return g; return null; }
    function keyIndex() { const m = new Map(); for (const g of byId.values()) if (!m.has(g.key)) m.set(g.key, g); return m; }
    function dayPick(list) { if (!list.length) return null; const d = Math.floor(Date.now() / 864e5); return list[(d * 2654435761 % list.length + list.length) % list.length]; }
    function autoCollections(all) {
      const cols = [];
      const add = (name, test) => { const list = all.filter(test).slice(0, 40); if (list.length >= 3) cols.push({ name, games: list.map(view) }); };
      add('Mario games', g => /\bmario\b/i.test(nameOf(g)));
      add('Sonic games', g => /\bsonic\b/i.test(nameOf(g)));
      add('Fighting games', g => /fight/i.test(g.genre || ''));
      add('Racing games', g => /rac(e|ing)|driv/i.test(g.genre || ''));
      add('2-player games', g => /^(2|1-2|1-4|2-4|4|1-8)/.test(String(g.players || '')));
      return cols;
    }

    function state() {
      const all = games(); const idx = keyIndex();
      const fk = Object.entries(favsOf(P())).filter(([, v]) => isOn(v)).sort((a, b) => (a[1].at || 0) - (b[1].at || 0)).map(([k]) => k);
      const favorites = []; for (const k of fk) { const g = idx.get(k); if (g && visible(g)) favorites.push(view(g)); }
      const recent = []; for (const k of recentOf(P())) { const g = idx.get(k); if (g && visible(g)) recent.push(view(g)); if (recent.length >= 20) break; }
      const played = all.map(g => [g, statsOf(g.id)]).filter(([, s]) => s.seconds > 0);
      const mostPlayed = played.slice().sort((a, b) => b[1].seconds - a[1].seconds).slice(0, 12).map(([g]) => view(g));
      const monthAgo = now() - 30 * 86400;
      const beenAWhile = played.filter(([, s]) => s.last && s.last < monthAgo).sort((a, b) => b[1].seconds - a[1].seconds).slice(0, 15).map(([g]) => view(g));
      const quick = all.filter(g => quickOf(g)).map(g => [g, quickOf(g)]).sort((a, b) => (b[1].t || 0) - (a[1].t || 0)).slice(0, 12).map(([g, q]) => Object.assign(view(g), { resumePic: q.png || '', resumeAt: q.t || 0 }));
      const withArt = all.filter(g => coverOf(g) && g.desc);
      const daily = dayPick(withArt.length ? withArt : all);
      const myCollections = Object.entries(user.collections).filter(([, c]) => !c.deleted).map(([name, c]) => {
        const list = Object.entries(c.games || {}).filter(([, v]) => isOn(v)).map(([k]) => idx.get(k)).filter(g => g && visible(g)).map(view);
        return { name, count: list.length, games: list };
      }).sort((a, b) => a.name.localeCompare(b.name));
      const pub = Object.assign({}, settings); delete pub.cheevosPass; delete pub.ssPass; delete pub.raKey; delete pub.tune;
      pub.cheevosSet = !!settings.cheevosPass; pub.ssSet = !!settings.ssPass; pub.ssDev = false; pub.uiScaleAuto = (G.KVE && G.KVE.autoScale) ? G.KVE.autoScale() : (info.uiScaleAuto || 100); pub.screens = info.screens || [];
      pub.userBackground = !!info.userBackground; pub.customSound = !!info.customSound;
      return {
        version: VERSION, platform: B.platform, libVer, total: all.length, scanning,
        systems: SYS.map(systemView), emulators: emulatorList(),
        settings: pub, recent, favorites, mostPlayed, beenAWhile, quickResume: quick, daily: daily ? view(daily) : null,
        myCollections, collections: autoCollections(all),
        profile: P(), profiles: user.profiles.slice(), profilePics: Object.assign({}, user.pics), kidProfiles: (user.kids || []).slice(), kid: kidNow(), kidPin: !!user.kidPin,
        raSet: !!(settings.raKey && settings.cheevosUser), dataDir: info.dataDir, catalog: catalog.systems.length + ' systems built in',
        highRoller: highRoller(),
      };
    }
    function emulatorList() {
      if (isXbox()) return Object.entries(xboxEmus).map(([id, e]) => ({ id, name: e.name, installed: true, downloadable: false, path: 'Xbox app: ' + e.scheme + ':', usedBy: SYS.filter(s => (XBOX_RUN[s.id] || []).some(r => r[0] === id)).map(s => s.short), note: '' }));
      return Object.entries(catalog.emulators).filter(([id]) => id !== 'native').map(([id, e]) => ({ id, name: e.name, license: e.license || '', site: e.site || '', installed: !!(emuStatus[id] && emuStatus[id].ok),
        path: (emuStatus[id] || {}).path || '', downloadable: !!e.download && !!B.install, folder: join(settings.emuDir || '(emulators folder)', e.dir || id), note: e.note || '',
        usedBy: SYS.filter(s => (s.run || []).some(r => r.emu === id)).map(s => s.short) }));
    }

    // ---------- High Roller: a VIP card for each profile ----------
    function highRoller() {
      const out = [];
      for (const p of user.profiles) {
        const recent = recentOf(p).length; const favs = Object.values(favsOf(p)).filter(isOn).length;
        out.push({ name: p, favorites: favs, recent });
      }
      // play time is kept per device, not per person; it is shown for the whole house
      let seconds = 0, plays = 0, beaten = 0, mastered = 0;
      for (const g of byId.values()) { const s = statsOf(g.id); seconds += s.seconds; plays += s.plays; }
      for (const v of Object.values(user.progress)) { if (v && v.v === 'beaten') beaten++; if (v && v.v === 'mastered') mastered++; }
      const chips = Math.floor(seconds / 60) * 10 + beaten * 500 + mastered * 2000;
      const tiers = [[0, 'Bronze'], [5000, 'Silver'], [25000, 'Gold'], [100000, 'Platinum'], [400000, 'Diamond'], [1000000, 'High Roller']];
      let tier = tiers[0][1], next = null; for (let i = 0; i < tiers.length; i++) if (chips >= tiers[i][0]) { tier = tiers[i][1]; next = tiers[i + 1] || null; }
      return { profiles: out, seconds, plays, beaten, mastered, chips, tier, nextTier: next ? next[1] : '', nextAt: next ? next[0] : 0 };
    }

    // ---------- search ----------
    function search(q, n) {
      const words = low(q).split(/\s+/).filter(Boolean); if (!words.length) return [];
      const res = [];
      for (const g of games()) {
        const hay = low(nameOf(g) + ' ' + g.file + ' ' + (sysMap[g.system] || {}).short);
        if (words.every(w => hay.includes(w))) { const nm = low(nameOf(g)); res.push([nm.startsWith(words[0]) ? 0 : 1, nm, g]); }
      }
      res.sort((a, b) => a[0] - b[0] || a[1].localeCompare(b[1]));
      return res.slice(0, n || 120).map(x => view(x[2]));
    }

    // ---------- the requests ----------
    const need = (c, msg) => { if (!c) throw new Error(msg); };
    const H = {};
    H['/api/state'] = () => state();
    H['/api/status'] = async () => { await checkRunning(); return { libVer, scanning, running: running ? { id: running.id, name: running.name } : null, jobs, pad: info.pad || '', error: takeError(), update: null }; };
    function takeError() { const e = lastError; lastError = ''; return e; }
    H['/api/games'] = q => { const list = gamesOf(q.system).map(view); return q.limit ? list.slice(0, +q.limit) : list; };
    H['/api/game'] = q => { const g = byId.get(q.id); return g ? view(g) : {}; };
    H['/api/search'] = q => search(q.q);
    H['/api/random'] = q => { const pool = q.system ? gamesOf(q.system) : games(); const n = Math.min(+q.n || 20, pool.length); const out = new Set(); while (out.size < n) out.add(pool[Math.floor(Math.random() * pool.length)]); return [...out].map(view); };
    H['/api/shots'] = q => { const g = byId.get(q.id); return g && g.shots ? g.shots.map(p => B.mediaUrl(p)) : []; };
    H['/api/music'] = () => ['/music-1.mp3', '/music-2.mp3'];
    H['/api/launch'] = b => launch(b.id, b.force, b.resume);
    H['/api/stop'] = async () => { if (!isXbox()) await B.stopProc().catch(() => {}); await finishGame(); return {}; };
    H['/api/favorite'] = b => { const g = byId.get(b.id); need(g, 'Unknown game'); favsOf(P())[g.key] = { on: !!b.on, at: nowMs() }; libVer++; saveSoon(); syncLater(); return {}; };
    H['/api/hide'] = b => { const g = byId.get(b.id); need(g, 'Unknown game'); user.hidden[g.key] = { on: !!b.on, at: nowMs() }; libVer++; saveSoon(); return {}; };
    H['/api/name'] = b => { const g = byId.get(b.id); need(g, 'Unknown game'); user.names[g.key] = { name: String(b.name || '').trim(), at: nowMs() }; libVer++; saveSoon(); syncLater(); return {}; };
    H['/api/progress'] = b => { const g = byId.get(b.id); need(g, 'Unknown game'); need(['', 'playing', 'beaten', 'mastered'].includes(b.value), 'Unknown progress'); user.progress[g.key] = { v: b.value, at: nowMs() }; libVer++; saveSoon(); syncLater(); return {}; };
    H['/api/collections-for'] = b => { const g = byId.get(b.id); need(g, 'Unknown game'); return Object.entries(user.collections).filter(([, c]) => !c.deleted).map(([name, c]) => ({ name, has: isOn((c.games || {})[g.key]) })).sort((a, b) => a.name.localeCompare(b.name)); };
    H['/api/collection'] = b => {
      const cols = user.collections; const g = b.id ? byId.get(b.id) : null;
      if (b.action === 'create') { const n = String(b.newName || '').trim(); need(n, 'Type a name'); need(!cols[n] || cols[n].deleted, 'There is already a collection called ' + n); cols[n] = { games: {}, at: nowMs() }; if (g) cols[n].games[g.key] = { on: true, at: nowMs() }; }
      else if (b.action === 'add' || b.action === 'remove') { const c = cols[b.name]; need(c && g, 'Unknown collection'); c.games[g.key] = { on: b.action === 'add', at: nowMs() }; c.at = nowMs(); }
      else if (b.action === 'rename') { const c = cols[b.name]; const n = String(b.newName || '').trim(); need(c && n, 'Unknown collection'); need(!cols[n] || cols[n].deleted, 'That name is taken'); cols[n] = Object.assign({}, c, { at: nowMs() }); cols[b.name] = { deleted: true, games: {}, at: nowMs() }; }
      else if (b.action === 'delete') { need(cols[b.name], 'Unknown collection'); cols[b.name] = { deleted: true, games: {}, at: nowMs() }; }
      libVer++; saveSoon(); return {};
    };
    H['/api/profile'] = b => {
      const ps = user.profiles; const n = String(b.newName || '').trim();
      if (b.action === 'add') { need(n, 'Type a name'); need(!ps.some(x => low(x) === low(n)), 'There is already a profile named ' + n); ps.push(n); user.profile = n; }
      else if (b.action === 'switch') { need(ps.includes(b.name), 'Unknown profile'); user.profile = b.name; }
      else if (b.action === 'rename') { const i = ps.indexOf(b.name); need(i >= 0 && n, 'Unknown profile'); need(!ps.some(x => low(x) === low(n) && x !== b.name), 'That name is taken');
        ps[i] = n; for (const m of [user.favs, user.recent, user.pics]) if (m[b.name] !== undefined) { m[n] = m[b.name]; delete m[b.name]; }
        user.kids = (user.kids || []).map(k => k === b.name ? n : k); if (user.profile === b.name) user.profile = n; }
      else if (b.action === 'remove') { const i = ps.indexOf(b.name); need(i > 0, 'The first profile cannot be removed'); ps.splice(i, 1); delete user.favs[b.name]; delete user.recent[b.name]; delete user.pics[b.name]; user.kids = (user.kids || []).filter(k => k !== b.name); if (user.profile === b.name) user.profile = ps[0]; }
      else if (b.action === 'picture') { need(ps.includes(b.name), 'Unknown profile'); if (b.newName) user.pics[b.name] = b.newName; else delete user.pics[b.name]; }
      libVer++; saveSoon(); return {};
    };
    H['/api/kid'] = b => {
      if (b.action === 'set') { need(user.profiles.indexOf(b.name) > 0, 'The first profile is always a grown-up profile'); user.kids = (user.kids || []).filter(k => k !== b.name); if (b.on) user.kids.push(b.name); }
      else if (b.action === 'pin') { user.kidPin = String(b.pin || ''); }
      else if (b.action === 'check') { need(!user.kidPin || String(b.pin) === user.kidPin, 'That PIN is not right.'); }
      libVer++; saveSoon(); return {};
    };
    H['/api/settings'] = async b => {
      const allowed = ['romRoots', 'emuDir', 'biosDir', 'savesDir', 'noIntro', 'noMotion', 'fullscreen', 'introSound', 'uiScale', 'monitor', 'boxArtRegion', 'cheevosUser', 'cheevosPass', 'raKey', 'ssUser', 'ssPass'];
      for (const k of allowed) if (b[k] !== undefined) settings[k] = b[k];
      if (b.look) settings.look = Object.assign({}, settings.look, b.look);
      await saveNow();
      if (b.romRoots) { await findSysArt(); E.rescan(); }
      if (b.emuDir) { await checkEmulators(); libVer++; }
      if (b.monitor !== undefined && B.moveToScreen) B.moveToScreen(b.monitor).catch(() => {});
      return {};
    };
    H['/api/choice'] = b => { settings.choice = settings.choice || {}; settings.choice[b.system] = +b.index || 0; libVer++; saveSoon(); return {}; };
    H['/api/seen'] = () => { settings.seenVersion = VERSION; saveSoon(); return {}; };
    H['/api/ready'] = () => { B.ready && B.ready(); return {}; };
    H['/api/rescan'] = async () => { await findRoots(); await findSysArt(); await checkEmulators(); E.rescan(); return {}; };
    H['/api/sync'] = async () => { const r = await syncShared(); await saveNow(); return r; };
    H['/api/quit'] = () => { saveNow().then(() => B.quit()); return {}; };
    H['/api/bye'] = () => { saveNow(); return {}; };
    H['/api/browse'] = async q => {
      if (!q.path) return { path: '', top: true, dirs: (await B.drives()).map(trimSep) };
      const items = await B.list(q.path); need(items, 'That folder cannot be opened.');
      const p = trimSep(q.path); const parent = /^[a-z]:$/i.test(p) ? '' : dir(p);
      return { path: /^[a-z]:$/i.test(p) ? p + '\\' : p, parent, dirs: items.filter(i => i.dir).map(i => i.name).sort((a, b) => a.localeCompare(b)) };
    };
    H['/api/missing-art'] = () => ({ systems: SYS.map(s => ({ id: s.id, name: s.name, games: gamesOf(s.id).filter(g => !coverOf(g)).map(g => ({ id: g.id, name: nameOf(g), file: g.file })) })).filter(s => s.games.length) });
    H['/api/cover/options'] = async b => coverOptions(b.id, b.q);
    H['/api/cover/set'] = async b => setCover(b);
    H['/api/cover/web'] = b => { const g = byId.get(b.id); need(g, 'Unknown game'); B.open && B.open('https://www.google.com/search?tbm=isch&q=' + encodeURIComponent(nameOf(g) + ' ' + (sysMap[g.system] || {}).name + ' box art')); return {}; };
    H['/api/cover/upload'] = async (q, raw) => {
      const g = byId.get(q.id); need(g, 'Unknown game'); need(raw && raw.b64, 'No picture');
      const root = (settings.romRoots || [])[0]; need(root, 'No games folder');
      const p = join(emuRootOf(root), 'kingvegas', 'covers', g.system, thumbSafe(noExt(g.file)) + (raw.ext || '.png'));
      await B.writeBase64(p, raw.b64);
      user.covers = user.covers || {}; user.covers[g.key] = { path: p, at: nowMs() }; libVer++; saveSoon(); syncLater();
      return { image: p };
    };
    H['/api/covers'] = () => ({ checking: 0, have: games().filter(g => coverOf(g)).length, skipped: 0 });
    H['/api/tune'] = q => tuneView(q.scope);
    H['/api/tune/set'] = b => { setTune(b.scope, b.key, b.value); saveSoon(); return {}; };
    H['/api/achievements'] = () => ({ setup: true });
    // ---------- downloading emulators and cores (PC) ----------
    function installSpec(emu, core) {
      const e = catalog.emulators[emu]; need(e, 'Unknown emulator');
      need(!isXbox(), 'On the Xbox, emulators are installed with the Xbox Device Portal.');
      need(settings.emuDir, 'Choose an emulators folder in Settings first.');
      if (core) {
        const ra = emuStatus.retroarch; need(ra && ra.ok, 'Install RetroArch first.');
        return { key: emu + ':' + core, label: e.name + ' · ' + core, url: catalog.coreUrl.replace('{core}', core), dest: join(dir(ra.path), 'cores') };
      }
      need(e.download, e.name + ' cannot be downloaded automatically. Get it from ' + (e.site || 'its website') + '.');
      const dest = emuStatus[emu] && emuStatus[emu].ok ? dir(emuStatus[emu].path) : join(settings.emuDir, e.dir || emu);
      return { key: emu, label: e.name, url: e.download.type === 'url' ? e.download.url : '', repo: e.download.repo || '', match: e.download.match || '', exclude: e.download.exclude || '', dest, portable: e.portable || '' };
    }
    H['/api/install'] = async b => { await B.install(installSpec(b.emu, b.core)); watchJobs(); return {}; };
    H['/api/update-emulator'] = async b => { await B.install(installSpec(b.emu, '')); watchJobs(); return {}; };
    H['/api/update-all'] = async () => {
      const list = Object.entries(catalog.emulators).filter(([id, e]) => e.download && emuStatus[id] && emuStatus[id].ok);
      for (const [id] of list) await B.install(installSpec(id, '')).catch(() => {});
      watchJobs(); return { count: list.length };
    };
    let jobTimer = 0, jobsSeen = '';
    function watchJobs() {
      clearTimeout(jobTimer);
      jobTimer = setTimeout(async () => {
        jobs = (await B.jobs().catch(() => [])) || [];
        const doneNow = jobs.filter(j => j.stage === 'done').map(j => j.key).join(',');
        if (doneNow !== jobsSeen) { jobsSeen = doneNow; await checkEmulators(); libVer++; }
        if (jobs.some(j => j.stage !== 'done' && j.stage !== 'error')) watchJobs();
      }, 700);
    }
    H['/api/update/check'] = () => ({ update: null });
    H['/api/update'] = () => ({});
    H['/api/bios/import'] = () => ({ copied: [], already: false });
    H['/api/quick'] = () => { const all = games(); return all.filter(g => quickOf(g)).map(view); };

    let syncTimer = 0; function syncLater() { clearTimeout(syncTimer); syncTimer = setTimeout(() => syncShared().catch(() => {}), 2500); }

    // ---------- box art choices from the thumbnails folder ----------
    async function coverOptions(id, q) {
      const g = byId.get(id); need(g, 'Unknown game');
      const query = q || nameOf(g);
      const db = LIBRETRO_DB[g.system]; const out = [];
      if (db) for (const root of settings.romRoots || []) {
        const ti = await thumbIndex(emuRootOf(root), db, 'Named_Boxarts', { thumbs: {} });
        const words = low(query).split(/\s+/).filter(Boolean).map(w => w.replace(/[^a-z0-9]/g, '')).filter(Boolean);
        for (const name of ti.exact.values()) { const f = fold(name); if (words.every(w => f.includes(w))) out.push({ name: noExt(name), url: B.mediaUrl(join(ti.d, name)), path: join(ti.d, name) }); if (out.length >= 60) break; }
      }
      return { query, options: out, ssNote: '' };
    }
    async function setCover(b) {
      const g = byId.get(b.id); need(g, 'Unknown game');
      const opts = await coverOptions(b.id, b.name);
      const hit = opts.options.find(o => o.name === b.name) || opts.options[0]; need(hit, 'That cover is no longer there');
      user.covers = user.covers || {}; user.covers[g.key] = { path: hit.path, at: nowMs() };
      if (!user.names[g.key]) user.names[g.key] = { name: cleanName(hit.name), at: nowMs() };
      libVer++; saveSoon(); syncLater(); return { image: hit.path };
    }

    // ---------- picture and play options (RetroArch) ----------
    const TUNE = [
      { key: 'bezel', group: 'Picture', label: 'Bezels', help: 'A frame around the picture. Put bezels from The Bezel Project in the "bezels" folder next to your games folder (one folder per system); a game gets its own bezel, or the system\'s.', choices: [{ v: 'on', label: 'When there is one' }, { v: 'off', label: 'Off' }] },
      { key: 'smooth', group: 'Picture', label: 'Smooth picture', help: 'Softens the big pixels.', choices: [{ v: 'off', label: 'Off' }, { v: 'on', label: 'On' }] },
      { key: 'rewind', group: 'Play', label: 'Rewind', help: 'Lets you go back a few seconds.', choices: [{ v: 'off', label: 'Off' }, { v: 'on', label: 'On' }] },
      { key: 'resume', group: 'Play', label: 'Quick Resume', help: 'Keep a save when you leave a game, and offer to pick up where you stopped.', choices: [{ v: 'on', label: 'On' }, { v: 'off', label: 'Off' }] },
    ];
    function tuneView(scope) {
      const t = settings.tune = settings.tune || { global: {}, sys: {}, game: {} };
      const [kind, id] = String(scope || 'global').split(/:(.*)/);
      const own = kind === 'sys' ? (t.sys[id] || {}) : kind === 'game' ? (t.game[id] || {}) : t.global;
      const parentOf = k => kind === 'game' ? ((t.sys[(byId.get(id) || {}).system] || {})[k] || t.global[k]) : t.global[k];
      const title = kind === 'sys' ? (sysMap[id] || {}).name : kind === 'game' ? nameOf(byId.get(id) || { name: '' }) : 'Every system';
      return { scope: scope || 'global', title, parent: kind === 'game' ? 'the system' : 'every system', options: TUNE.map(o => ({ ...o, own: kind === 'global' ? '' : (own[o.key] || ''), effective: own[o.key] || parentOf(o.key) || o.choices[0].v })) };
    }
    function setTune(scope, key, value) {
      const t = settings.tune = settings.tune || { global: {}, sys: {}, game: {} };
      const [kind, id] = String(scope || 'global').split(/:(.*)/);
      const m = kind === 'sys' ? (t.sys[id] = t.sys[id] || {}) : kind === 'game' ? (t.game[id] = t.game[id] || {}) : t.global;
      if (value) m[key] = value; else delete m[key];
    }

    // ---------- the one entry point the screen uses ----------
    E.api = async function (path, body) {
      const [p, qs] = String(path).split('?');
      const q = {}; if (qs) for (const kv of qs.split('&')) { const [k, v] = kv.split('='); q[decodeURIComponent(k)] = decodeURIComponent((v || '').replace(/\+/g, ' ')); }
      const h = H[p]; if (!h) throw new Error('Unknown request ' + p);
      return h(Object.assign(q, body && typeof body === 'object' ? body : {}), body && body.__raw);
    };
    E.media = p => p ? B.mediaUrl(p) : '';
    E.version = VERSION;
    E._debug = { lib: () => lib, user: () => user, settings: () => settings, byId, view, cleanName, parseGamelist, findSysArt, checkEmulators, findStates, syncShared, state };

    // extra start-up work that can happen while the screen is already up
    E.warmUp = async function () { await findSysArt().catch(() => {}); await checkEmulators().catch(() => {}); await findStates().catch(() => {}); libVer++; };
  }

  const api = { KVEngine, VERSION, _util: { cleanName, parseGamelist, fold, thumbSafe, join, base, dir, ext, discOf } };
  if (typeof module === 'object' && module.exports) module.exports = api; else G.KVEngineLib = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
