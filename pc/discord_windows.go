//go:build windows

package main

// Discord "Playing" status: shows the game you are in on your Discord profile, through the
// Discord app's local connection (nothing goes over the internet from King Vegas itself).
// It needs a Discord application ID in discord.txt next to the settings (see the guide).

import (
	"bytes"
	"encoding/binary"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"
)

var discord struct {
	sync.Mutex
	f *os.File
}

func discordID() string {
	b, err := os.ReadFile(filepath.Join(dataDir, "discord.txt"))
	if err != nil {
		return ""
	}
	return strings.TrimSpace(string(b))
}

func discordFrame(op uint32, v any) []byte {
	payload, _ := json.Marshal(v)
	var buf bytes.Buffer
	_ = binary.Write(&buf, binary.LittleEndian, op)
	_ = binary.Write(&buf, binary.LittleEndian, uint32(len(payload)))
	buf.Write(payload)
	return buf.Bytes()
}

func discordConnect(id string) *os.File {
	for i := 0; i < 10; i++ {
		f, err := os.OpenFile(`\\.\pipe\discord-ipc-`+string(rune('0'+i)), os.O_RDWR, 0)
		if err != nil {
			continue
		}
		if _, err := f.Write(discordFrame(0, map[string]any{"v": 1, "client_id": id})); err != nil {
			f.Close()
			continue
		}
		hdr := make([]byte, 8)
		_ = f.SetReadDeadline(time.Now().Add(2 * time.Second))
		if _, err := f.Read(hdr); err != nil {
			f.Close()
			continue
		}
		n := binary.LittleEndian.Uint32(hdr[4:])
		_, _ = f.Read(make([]byte, n))
		return f
	}
	return nil
}

func discordPresence(game, system string) {
	id := discordID()
	if id == "" {
		return
	}
	discord.Lock()
	defer discord.Unlock()
	if discord.f == nil {
		discord.f = discordConnect(id)
		if discord.f == nil {
			return
		}
	}
	var activity any
	if game != "" {
		activity = map[string]any{"details": game, "state": system, "timestamps": map[string]any{"start": time.Now().Unix()},
			"assets": map[string]any{"large_image": "kingvegas", "large_text": "King Vegas"}}
	}
	msg := map[string]any{"cmd": "SET_ACTIVITY", "args": map[string]any{"pid": os.Getpid(), "activity": activity}, "nonce": time.Now().Format(time.RFC3339Nano)}
	if _, err := discord.f.Write(discordFrame(1, msg)); err != nil {
		discord.f.Close()
		discord.f = nil
		return
	}
	hdr := make([]byte, 8)
	_ = discord.f.SetReadDeadline(time.Now().Add(2 * time.Second))
	if _, err := discord.f.Read(hdr); err == nil {
		_, _ = discord.f.Read(make([]byte, binary.LittleEndian.Uint32(hdr[4:])))
	}
}
