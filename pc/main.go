// King Vegas for the PC.
//
// This program is small on purpose: the whole launcher (library, favorites, profiles, the
// screens) is the web page in web/, which is the same on the PC and the Xbox. This program
// only does what a web page cannot: read and write files, start emulators, watch for
// "hold Esc / View+Menu to leave a game", and open the King Vegas window.
package main

import (
	"crypto/rand"
	"embed"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"log"
	"mime"
	"net"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"time"
)

//go:embed web
var webFS embed.FS

const appName = "King Vegas"

var (
	token    string
	dataDir  string
	oldDir   string
	appDir   string
	fakeRoot = os.Getenv("KV_FAKEROOT") // tests only: Windows paths map to folders under here
	quitCh   = make(chan struct{}, 1)
	logger   *log.Logger
)

func main() {
	appDir = exeDir()
	cfg, _ := os.UserConfigDir()
	dataDir = filepath.Join(cfg, "KingVegas")
	oldDir = filepath.Join(cfg, "KingVegasEmulationMachine")
	if v := os.Getenv("KV_DATADIR"); v != "" {
		dataDir = v
	}
	if v := os.Getenv("KV_OLDDIR"); v != "" {
		oldDir = v
	}
	_ = os.MkdirAll(dataDir, 0o755)
	lf, err := os.OpenFile(filepath.Join(dataDir, "kingvegas.log"), os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0o644)
	if err == nil {
		logger = log.New(io.MultiWriter(lf, os.Stderr), "", log.LstdFlags)
	} else {
		logger = log.New(os.Stderr, "", log.LstdFlags)
	}
	logger.Printf("%s starting (data: %s)", appName, dataDir)

	if !singleInstance() {
		logger.Printf("already running; bringing it to the front")
		return
	}

	b := make([]byte, 16)
	_, _ = rand.Read(b)
	token = hex.EncodeToString(b)

	ln, err := net.Listen("tcp", "127.0.0.1:"+envOr("KV_PORT", "0"))
	if err != nil {
		fatal("Could not start: " + err.Error())
	}
	port := ln.Addr().(*net.TCPAddr).Port
	mux := http.NewServeMux()
	web, _ := fs.Sub(webFS, "web")
	mux.HandleFunc("/bridge/", bridgeHandler)
	mux.HandleFunc("/media", mediaHandler)
	mux.HandleFunc("/bye", byeHandler)
	mux.Handle("/", noCache(http.FileServer(http.FS(web))))
	srv := &http.Server{Handler: guard(mux, port)}
	go func() { _ = srv.Serve(ln) }()

	url := fmt.Sprintf("http://127.0.0.1:%d/?t=%s", port, token)
	logger.Printf("window: %s", strings.Replace(url, token, "…", 1))
	if os.Getenv("KV_NOWINDOW") != "" {
		fmt.Println(url)
		<-quitCh
		return
	}
	go makeShortcuts()
	edgeDone := openWindow(url, filepath.Join(dataDir, "window"))
	// Edge often hands the window to another of its processes and exits straight away, so
	// "Edge closed" does not mean "the window closed". The page itself says it is alive.
	select {
	case <-windowGone(edgeDone):
	case <-quitCh:
		closeWindow()
	}
	stopGame()
	logger.Printf("bye")
}

var life struct {
	sync.Mutex
	last  time.Time
	seen  bool
	byeAt time.Time
}

func alive() {
	life.Lock()
	life.last, life.seen, life.byeAt = time.Now(), true, time.Time{}
	life.Unlock()
}

// The window closed: the page said goodbye (and did not come back within a few seconds,
// as it does when it just reloads), or it stopped calling in for a long time while no game is
// running, or Edge closed before the page ever started.
func windowGone(edgeDone <-chan struct{}) <-chan struct{} {
	out := make(chan struct{})
	go func() {
		start := time.Now()
		for {
			time.Sleep(time.Second)
			life.Lock()
			seen, last, bye := life.seen, life.last, life.byeAt
			life.Unlock()
			if !bye.IsZero() && time.Since(bye) > 4*time.Second && last.Before(bye) {
				break
			}
			if seen && !gameRunning() && time.Since(last) > 3*time.Minute {
				break
			}
			if !seen && time.Since(start) > 45*time.Second {
				select {
				case <-edgeDone:
					logger.Printf("the window never started")
					close(out)
					return
				default:
				}
			}
		}
		close(out)
	}()
	return out
}

func byeHandler(w http.ResponseWriter, r *http.Request) {
	if r.URL.Query().Get("t") != token {
		http.Error(w, "no", http.StatusForbidden)
		return
	}
	life.Lock()
	life.byeAt = time.Now()
	life.Unlock()
	w.WriteHeader(http.StatusNoContent)
}

func envOr(k, d string) string {
	if v := os.Getenv(k); v != "" {
		return v
	}
	return d
}

func exeDir() string {
	p, err := os.Executable()
	if err != nil {
		return "."
	}
	return filepath.Dir(p)
}

// Only this window's page may use the bridge: same address, and it must know the key.
func guard(h http.Handler, port int) http.Handler {
	want := fmt.Sprintf("127.0.0.1:%d", port)
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Host != want {
			http.Error(w, "no", http.StatusForbidden)
			return
		}
		w.Header().Set("X-Content-Type-Options", "nosniff")
		h.ServeHTTP(w, r)
	})
}

func noCache(h http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-cache")
		h.ServeHTTP(w, r)
	})
}

// ---------- paths ----------

// osPath turns the Windows path the page uses into a path on this machine
// (on Windows: itself; in tests: a folder under KV_FAKEROOT).
func osPath(p string) (string, error) {
	if p == "" {
		return "", errors.New("empty path")
	}
	if fakeRoot != "" {
		if len(p) < 2 || p[1] != ':' {
			return "", errors.New("bad path " + p)
		}
		rest := strings.Trim(strings.ReplaceAll(p[2:], "\\", "/"), "/")
		return filepath.Join(fakeRoot, strings.ToUpper(p[:1]), filepath.FromSlash(rest)), nil
	}
	return filepath.Clean(p), nil
}

func winPath(p string) string {
	if fakeRoot != "" {
		rel, err := filepath.Rel(fakeRoot, p)
		if err == nil {
			parts := strings.SplitN(filepath.ToSlash(rel), "/", 2)
			if len(parts) == 2 {
				return parts[0] + ":\\" + strings.ReplaceAll(parts[1], "/", "\\")
			}
			return parts[0] + ":\\"
		}
	}
	return p
}

// ---------- the bridge ----------

type entry struct {
	Name  string  `json:"name"`
	Dir   bool    `json:"dir"`
	Size  int64   `json:"size"`
	Mtime float64 `json:"mtime"`
}

func bridgeHandler(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost || r.Header.Get("X-KV") != token {
		http.Error(w, `{"error":"not allowed"}`, http.StatusForbidden)
		return
	}
	var in map[string]any
	_ = json.NewDecoder(io.LimitReader(r.Body, 64<<20)).Decode(&in)
	str := func(k string) string { s, _ := in[k].(string); return s }
	name := strings.TrimPrefix(r.URL.Path, "/bridge/")
	v, err := bridge(name, in, str)
	w.Header().Set("Content-Type", "application/json")
	if err != nil {
		w.WriteHeader(http.StatusBadRequest)
		_ = json.NewEncoder(w).Encode(map[string]string{"error": err.Error()})
		return
	}
	_ = json.NewEncoder(w).Encode(map[string]any{"v": v})
}

func bridge(name string, in map[string]any, str func(string) string) (any, error) {
	switch name {
	case "info":
		return map[string]any{
			"platform": "pc", "dataDir": winPath(dataDir), "oldDataDir": winPath(oldDir), "appDir": winPath(appDir),
			"userBackground": fileExists(filepath.Join(appDir, "background.jpg")), "customSound": fileExists(filepath.Join(appDir, "intro.mp3")),
			"uiScaleAuto": 100, "screens": screens(), "pad": padName(),
		}, nil
	case "list":
		p, err := osPath(str("p"))
		if err != nil {
			return nil, nil
		}
		items, err := os.ReadDir(p)
		if err != nil {
			return nil, nil
		}
		out := make([]entry, 0, len(items))
		for _, it := range items {
			e := entry{Name: it.Name(), Dir: it.IsDir()}
			if info, err := it.Info(); err == nil {
				e.Size = info.Size()
				e.Mtime = float64(info.ModTime().UnixMilli())
				if info.Mode()&os.ModeSymlink != 0 {
					if st, err := os.Stat(filepath.Join(p, it.Name())); err == nil {
						e.Dir = st.IsDir()
					}
				}
			}
			out = append(out, e)
		}
		return out, nil
	case "read":
		p, err := osPath(str("p"))
		if err != nil {
			return nil, nil
		}
		b, err := os.ReadFile(p)
		if err != nil {
			return nil, nil
		}
		return string(b), nil
	case "write":
		p, err := osPath(str("p"))
		if err != nil {
			return nil, err
		}
		return true, writeAtomic(p, []byte(str("text")))
	case "writeb64":
		p, err := osPath(str("p"))
		if err != nil {
			return nil, err
		}
		b, err := base64.StdEncoding.DecodeString(str("b64"))
		if err != nil {
			return nil, err
		}
		return true, writeAtomic(p, b)
	case "exists":
		p, err := osPath(str("p"))
		if err != nil {
			return nil, nil
		}
		st, err := os.Stat(p)
		if err != nil {
			return nil, nil
		}
		if st.IsDir() {
			return "dir", nil
		}
		return "file", nil
	case "drives":
		return drives(), nil
	case "launch":
		exe := str("exe")
		var args []string
		if a, ok := in["args"].([]any); ok {
			for _, x := range a {
				s, _ := x.(string)
				args = append(args, s)
			}
		}
		shell, _ := in["shell"].(bool)
		err := startGame(exe, args, str("cwd"), shell)
		if err != nil {
			logger.Printf("launch failed: %v", err)
			return map[string]any{"ok": false, "error": err.Error()}, nil
		}
		return map[string]any{"ok": true}, nil
	case "proc":
		return map[string]any{"running": gameRunning()}, nil
	case "stop":
		stopGame()
		return true, nil
	case "open":
		return true, openThing(str("target"))
	case "quit":
		select {
		case quitCh <- struct{}{}:
		default:
		}
		return true, nil
	case "ready", "ping":
		alive()
		return true, nil
	case "log":
		logger.Printf("page: %s", str("m"))
		return true, nil
	case "presence":
		setPresence(str("game"), str("system"))
		return true, nil
	case "screen":
		return true, nil
	case "install":
		return true, startInstall(in)
	case "jobs":
		return jobList(), nil
	case "remoteStart":
		return remoteStart()
	case "remotePoll":
		return remotePoll(), nil
	case "remoteReply":
		remoteReply(str("rid"), in["data"])
		return true, nil
	}
	return nil, errors.New("unknown request " + name)
}

func fileExists(p string) bool { st, err := os.Stat(p); return err == nil && !st.IsDir() }

func writeAtomic(p string, b []byte) error {
	if err := os.MkdirAll(filepath.Dir(p), 0o755); err != nil {
		return err
	}
	tmp := p + ".kvtmp"
	if err := os.WriteFile(tmp, b, 0o644); err != nil {
		return err
	}
	if err := os.Rename(tmp, p); err != nil {
		_ = os.Remove(tmp)
		return os.WriteFile(p, b, 0o644)
	}
	return nil
}

func drives() []string {
	if fakeRoot != "" {
		items, _ := os.ReadDir(fakeRoot)
		var out []string
		for _, it := range items {
			if it.IsDir() && len(it.Name()) == 1 {
				out = append(out, it.Name()+":\\")
			}
		}
		return out
	}
	if runtime.GOOS != "windows" {
		return []string{"C:\\"}
	}
	var out []string
	for c := 'C'; c <= 'Z'; c++ {
		d := string(c) + ":\\"
		if _, err := os.Stat(d); err == nil {
			out = append(out, d)
		}
	}
	return out
}

// ---------- pictures and videos for the page ----------

func mediaHandler(w http.ResponseWriter, r *http.Request) {
	if r.URL.Query().Get("t") != token {
		http.Error(w, "no", http.StatusForbidden)
		return
	}
	p, err := osPath(r.URL.Query().Get("p"))
	if err != nil {
		http.NotFound(w, r)
		return
	}
	ext := strings.ToLower(filepath.Ext(p))
	if !mediaExt[ext] {
		http.Error(w, "no", http.StatusForbidden)
		return
	}
	f, err := os.Open(p)
	if err != nil {
		http.NotFound(w, r)
		return
	}
	defer f.Close()
	st, err := f.Stat()
	if err != nil || st.IsDir() {
		http.NotFound(w, r)
		return
	}
	if ct := mime.TypeByExtension(ext); ct != "" {
		w.Header().Set("Content-Type", ct)
	}
	w.Header().Set("Cache-Control", "max-age=3600")
	http.ServeContent(w, r, st.Name(), st.ModTime(), f)
}

var mediaExt = map[string]bool{".png": true, ".jpg": true, ".jpeg": true, ".gif": true, ".webp": true, ".svg": true, ".bmp": true,
	".mp4": true, ".webm": true, ".mkv": true, ".mp3": true, ".ogg": true, ".wav": true, ".pdf": true, ".cbz": false}

func init() {
	_ = mime.AddExtensionType(".svg", "image/svg+xml")
	_ = mime.AddExtensionType(".webp", "image/webp")
	_ = mime.AddExtensionType(".mp4", "video/mp4")
	_ = mime.AddExtensionType(".pdf", "application/pdf")
}

// ---------- the game that is running ----------

var game struct {
	sync.Mutex
	cmd     *exec.Cmd
	running bool
	started time.Time
}

func startGame(exe string, args []string, cwd string, shell bool) error {
	game.Lock()
	defer game.Unlock()
	if game.running {
		return errors.New("a game is already running")
	}
	p, err := osPath(exe)
	if err != nil {
		return err
	}
	if shell {
		// PC games: shortcuts (.lnk), web games (.url) and programs are opened like a double-click
		return openThing(exe)
	}
	cmd := exec.Command(p, args...)
	if cwd != "" {
		if d, err := osPath(cwd); err == nil {
			cmd.Dir = d
		}
	}
	hideConsole(cmd)
	logger.Printf("launch: %s %s", p, strings.Join(args, " "))
	if err := cmd.Start(); err != nil {
		return err
	}
	game.cmd, game.running, game.started = cmd, true, time.Now()
	go func() {
		err := cmd.Wait()
		game.Lock()
		game.running = false
		game.cmd = nil
		game.Unlock()
		logger.Printf("game closed after %s (%v)", time.Since(game.started).Round(time.Second), err)
		bringLauncherToFront()
	}()
	go watchLeaveButtons(cmd)
	return nil
}

func gameRunning() bool { game.Lock(); defer game.Unlock(); return game.running }

func stopGame() {
	game.Lock()
	c := game.cmd
	game.Unlock()
	if c != nil && c.Process != nil {
		killTree(c.Process.Pid)
	}
}

func fatal(msg string) {
	logger.Printf("%s", msg)
	showError(msg)
	os.Exit(1)
}
