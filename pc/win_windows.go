//go:build windows

package main

import (
	"encoding/json"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"
	"unsafe"
)

var (
	kernel32        = syscall.NewLazyDLL("kernel32.dll")
	user32          = syscall.NewLazyDLL("user32.dll")
	procCreateMutex = kernel32.NewProc("CreateMutexW")
	procMessageBox  = user32.NewProc("MessageBoxW")
	procGetAsyncKey = user32.NewProc("GetAsyncKeyState")
	procFindWindow  = user32.NewProc("FindWindowW")
	procSetFore     = user32.NewProc("SetForegroundWindow")
	procShowWindow  = user32.NewProc("ShowWindow")
	procKeybdEvent  = user32.NewProc("keybd_event")
	xinput          = syscall.NewLazyDLL("xinput1_4.dll")
	procXInputState = xinput.NewProc("XInputGetState")
	windowCmd       *exec.Cmd
	windowMu        sync.Mutex
)

const errorAlreadyExists = 183

func singleInstance() bool {
	name, _ := syscall.UTF16PtrFromString("Local\\KingVegasLauncher2")
	_, _, err := procCreateMutex.Call(0, 0, uintptr(unsafe.Pointer(name)))
	if errno, ok := err.(syscall.Errno); ok && errno == errorAlreadyExists {
		bringLauncherToFront()
		return false
	}
	return true
}

func showError(msg string) {
	t, _ := syscall.UTF16PtrFromString(appName)
	m, _ := syscall.UTF16PtrFromString(msg)
	procMessageBox.Call(0, uintptr(unsafe.Pointer(m)), uintptr(unsafe.Pointer(t)), 0x10)
}

func findEdge() string {
	for _, base := range []string{os.Getenv("ProgramFiles(x86)"), os.Getenv("ProgramFiles"), os.Getenv("LOCALAPPDATA")} {
		if base == "" {
			continue
		}
		p := filepath.Join(base, "Microsoft", "Edge", "Application", "msedge.exe")
		if fileExists(p) {
			return p
		}
	}
	return ""
}

// The window is Microsoft Edge in "app" mode: no address bar or tabs, just King Vegas.
// It has its own profile folder, so it never mixes with your normal browsing.
func openWindow(url, profile string) <-chan struct{} {
	done := make(chan struct{})
	edge := findEdge()
	if edge == "" {
		showError("King Vegas needs Microsoft Edge to draw its window, and Edge was not found on this PC.")
		close(done)
		return done
	}
	args := []string{"--app=" + url, "--user-data-dir=" + profile, "--no-first-run", "--no-default-browser-check",
		"--disable-features=Translate,msEdgeSidebarV2,msHubApps", "--autoplay-policy=no-user-gesture-required", "--window-size=1600,900"}
	if wantFullscreen() {
		args = append(args, "--start-fullscreen")
	}
	cmd := exec.Command(edge, args...)
	if err := cmd.Start(); err != nil {
		showError("Could not open the King Vegas window: " + err.Error())
		close(done)
		return done
	}
	windowMu.Lock()
	windowCmd = cmd
	windowMu.Unlock()
	go func() { _ = cmd.Wait(); close(done) }()
	return done
}

func wantFullscreen() bool {
	b, err := os.ReadFile(filepath.Join(dataDir, "settings.json"))
	if err != nil {
		return true
	}
	var s struct {
		Fullscreen *bool `json:"fullscreen"`
	}
	if json.Unmarshal(b, &s) != nil || s.Fullscreen == nil {
		return true
	}
	return *s.Fullscreen
}

func closeWindow() {
	windowMu.Lock()
	c := windowCmd
	windowMu.Unlock()
	if c != nil && c.Process != nil {
		killTree(c.Process.Pid)
	}
}

func hideConsole(cmd *exec.Cmd) {
	cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: false}
}

func killTree(pid int) {
	c := exec.Command("taskkill", "/T", "/F", "/PID", strconv.Itoa(pid))
	c.SysProcAttr = &syscall.SysProcAttr{HideWindow: true, CreationFlags: 0x08000000}
	_ = c.Run()
}

func openThing(target string) error {
	p, err := osPath(target)
	if err != nil {
		p = target
	}
	c := exec.Command("rundll32", "url.dll,FileProtocolHandler", p)
	return c.Start()
}

func bringLauncherToFront() {
	title, _ := syscall.UTF16PtrFromString("King Vegas Launcher")
	h, _, _ := procFindWindow.Call(0, uintptr(unsafe.Pointer(title)))
	if h == 0 {
		return
	}
	// Windows only lets a program take the front after a key press; a harmless Alt tap allows it.
	procKeybdEvent.Call(0x12, 0, 0, 0)
	procKeybdEvent.Call(0x12, 0, 2, 0)
	procShowWindow.Call(h, 9)
	procSetFore.Call(h)
}

type xinputState struct {
	Packet  uint32
	Buttons uint16
	LT, RT  uint8
	LX, LY  int16
	RX, RY  int16
}

func padButtons(i int) (uint16, bool) {
	if xinput.Load() != nil {
		return 0, false
	}
	var s xinputState
	r, _, _ := procXInputState.Call(uintptr(i), uintptr(unsafe.Pointer(&s)))
	return s.Buttons, r == 0
}

func padName() string {
	for i := 0; i < 4; i++ {
		if _, ok := padButtons(i); ok {
			return "xinput:" + strconv.Itoa(i)
		}
	}
	return ""
}

// While a game runs: holding Esc, or View + Menu on a controller, for one second closes it.
func watchLeaveButtons(cmd *exec.Cmd) {
	const back, start = 0x0020, 0x0010
	var since time.Time
	for {
		time.Sleep(50 * time.Millisecond)
		game.Lock()
		still := game.cmd == cmd
		game.Unlock()
		if !still {
			return
		}
		held := false
		if r, _, _ := procGetAsyncKey.Call(0x1B); r&0x8000 != 0 {
			held = true
		}
		for i := 0; i < 4 && !held; i++ {
			if b, ok := padButtons(i); ok && b&back != 0 && b&start != 0 {
				held = true
			}
		}
		if !held {
			since = time.Time{}
			continue
		}
		if since.IsZero() {
			since = time.Now()
		} else if time.Since(since) > time.Second {
			logger.Printf("leave buttons held: closing the game")
			killTree(cmd.Process.Pid)
			return
		}
	}
}

func screens() []map[string]any { return []map[string]any{} }

// The first time it runs, King Vegas puts a shortcut with the crown on the desktop and in the
// Start menu, pointing at wherever this program is.
func makeShortcuts() {
	exe, err := os.Executable()
	if err != nil {
		return
	}
	ico := filepath.Join(dataDir, "kingvegas.ico")
	if png, err := webFS.ReadFile("web/favicon.png"); err == nil {
		// an .ico file can simply hold a PNG picture
		hdr := []byte{0, 0, 1, 0, 1, 0, 0, 0, 0, 0, 1, 0, 32, 0}
		n := uint32(len(png))
		hdr = append(hdr, byte(n), byte(n>>8), byte(n>>16), byte(n>>24), 22, 0, 0, 0)
		_ = os.WriteFile(ico, append(hdr, png...), 0o644)
	}
	home, _ := os.UserHomeDir()
	targets := []string{
		filepath.Join(home, "Desktop", "King Vegas.lnk"),
		filepath.Join(os.Getenv("APPDATA"), "Microsoft", "Windows", "Start Menu", "Programs", "King Vegas.lnk"),
	}
	for _, lnk := range targets {
		if fileExists(lnk) {
			continue
		}
		q := func(s string) string { return "'" + strings.ReplaceAll(s, "'", "''") + "'" }
		ps := "$s=(New-Object -ComObject WScript.Shell).CreateShortcut(" + q(lnk) + ");$s.TargetPath=" + q(exe) + ";$s.WorkingDirectory=" + q(filepath.Dir(exe)) + ";$s.IconLocation=" + q(ico) + ";$s.Description='King Vegas';$s.Save()"
		c := exec.Command("powershell", "-NoProfile", "-NonInteractive", "-WindowStyle", "Hidden", "-Command", ps)
		c.SysProcAttr = &syscall.SysProcAttr{HideWindow: true, CreationFlags: 0x08000000}
		if err := c.Run(); err != nil {
			logger.Printf("shortcut %s: %v", lnk, err)
		}
	}
}

func setPresence(game, system string) { discordPresence(game, system) }
