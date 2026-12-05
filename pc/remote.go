package main

// Phone remote: a small page your phone opens (by scanning the code on the TV) to move
// around, search and start games on the PC. It only answers phones that know the key in
// the code, and only while the King Vegas window has it switched on.

import (
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"io"
	"io/fs"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"time"
)

type remoteCmd struct {
	ID   string         `json:"rid"`
	Type string         `json:"type"`
	Data map[string]any `json:"data"`
}

var remote struct {
	sync.Mutex
	on      bool
	key     string
	url     string
	queue   []remoteCmd
	wake    chan struct{}
	replies map[string]chan any
}

func lanIP() string {
	conn, err := net.Dial("udp", "192.168.0.1:9")
	if err == nil {
		defer conn.Close()
		if a, ok := conn.LocalAddr().(*net.UDPAddr); ok && !a.IP.IsLoopback() {
			return a.IP.String()
		}
	}
	addrs, _ := net.InterfaceAddrs()
	for _, a := range addrs {
		if n, ok := a.(*net.IPNet); ok && n.IP.To4() != nil && !n.IP.IsLoopback() {
			return n.IP.String()
		}
	}
	return "127.0.0.1"
}

func remoteStart() (map[string]any, error) {
	remote.Lock()
	defer remote.Unlock()
	if remote.on {
		return map[string]any{"url": remote.url}, nil
	}
	b := make([]byte, 6)
	_, _ = rand.Read(b)
	remote.key = hex.EncodeToString(b)
	remote.wake = make(chan struct{}, 1)
	remote.replies = map[string]chan any{}
	ln, err := net.Listen("tcp", "0.0.0.0:47900")
	if err != nil {
		ln, err = net.Listen("tcp", "0.0.0.0:0")
		if err != nil {
			return nil, err
		}
	}
	port := ln.Addr().(*net.TCPAddr).Port
	mux := http.NewServeMux()
	web, _ := fs.Sub(webFS, "web")
	mux.HandleFunc("/r/", remoteHandler(web))
	go func() { _ = http.Serve(ln, mux) }()
	remote.on = true
	remote.url = "http://" + lanIP() + ":" + itoa(port) + "/r/" + remote.key + "/"
	logger.Printf("phone remote on at port %d", port)
	return map[string]any{"url": remote.url}, nil
}

func itoa(n int) string { return strconv.Itoa(n) }

func remoteHandler(web fs.FS) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		parts := strings.SplitN(strings.TrimPrefix(r.URL.Path, "/r/"), "/", 2)
		remote.Lock()
		key := remote.key
		remote.Unlock()
		if len(parts) < 1 || parts[0] != key || key == "" {
			http.Error(w, "This code is old. Scan the code on the TV again.", http.StatusForbidden)
			return
		}
		rest := ""
		if len(parts) == 2 {
			rest = parts[1]
		}
		switch {
		case rest == "" || rest == "index.html":
			b, _ := fs.ReadFile(web, "remote.html")
			w.Header().Set("Content-Type", "text/html; charset=utf-8")
			_, _ = w.Write(b)
		case rest == "cmd" && r.Method == http.MethodPost:
			var c remoteCmd
			if err := json.NewDecoder(io.LimitReader(r.Body, 1<<16)).Decode(&c); err != nil {
				http.Error(w, "bad", http.StatusBadRequest)
				return
			}
			b := make([]byte, 6)
			_, _ = rand.Read(b)
			c.ID = hex.EncodeToString(b)
			ch := make(chan any, 1)
			remote.Lock()
			remote.replies[c.ID] = ch
			remote.queue = append(remote.queue, c)
			remote.Unlock()
			select {
			case remote.wake <- struct{}{}:
			default:
			}
			var out any
			select {
			case out = <-ch:
			case <-time.After(6 * time.Second):
				out = map[string]any{"error": "The TV did not answer. Is King Vegas open?"}
			}
			remote.Lock()
			delete(remote.replies, c.ID)
			remote.Unlock()
			w.Header().Set("Content-Type", "application/json")
			_ = json.NewEncoder(w).Encode(out)
		case strings.HasPrefix(rest, "media"):
			p, err := osPath(r.URL.Query().Get("p"))
			if err != nil || !mediaExt[strings.ToLower(filepath.Ext(p))] {
				http.NotFound(w, r)
				return
			}
			f, err := os.Open(p)
			if err != nil {
				http.NotFound(w, r)
				return
			}
			defer f.Close()
			st, _ := f.Stat()
			http.ServeContent(w, r, st.Name(), st.ModTime(), f)
		default:
			http.NotFound(w, r)
		}
	}
}

// The window asks for waiting commands (it waits up to 20 seconds for one).
func remotePoll() []remoteCmd {
	remote.Lock()
	on := remote.on
	wake := remote.wake
	remote.Unlock()
	if !on {
		return nil
	}
	select {
	case <-wake:
	case <-time.After(20 * time.Second):
	}
	remote.Lock()
	defer remote.Unlock()
	q := remote.queue
	remote.queue = nil
	return q
}

func remoteReply(id string, data any) {
	remote.Lock()
	ch := remote.replies[id]
	remote.Unlock()
	if ch != nil {
		select {
		case ch <- data:
		default:
		}
	}
}
