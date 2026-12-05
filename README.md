# King Vegas

One game launcher for the PC and the Xbox (Dev Mode).

- `web/` – the launcher itself: every screen, plus `engine.js`, the "brain" (library, favorites,
  profiles, play time, Quick Resume, the shared file with the Xbox). The same files run on both machines.
- `pc/` – KingVegas.exe: opens the King Vegas window, reads the drives and starts emulators.
- `xbox/` – the Xbox app: shows the same screen in WebView2 and hands games to RetroArch,
  Dolphin, Xenia and the other Dev Mode emulators.
- `test/` – checks that run before every build.

GitHub builds both on every push (Actions tab > Build King Vegas).
