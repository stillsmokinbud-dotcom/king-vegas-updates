package main

// Downloading emulators and RetroArch cores from their official pages, and unpacking them
// into the emulators folder. Settings and saves already in that folder are kept.

import (
	"archive/zip"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strings"
	"sync"
	"time"
)

type job struct {
	Key   string `json:"key"`
	Label string `json:"label"`
	Stage string `json:"stage"` // starting, downloading, unpacking, done, error
	Done  int64  `json:"done"`
	Total int64  `json:"total"`
	Error string `json:"error,omitempty"`
}

var jobs struct {
	sync.Mutex
	list []*job
}

func jobList() []job {
	jobs.Lock()
	defer jobs.Unlock()
	out := make([]job, 0, len(jobs.list))
	for _, j := range jobs.list {
		out = append(out, *j)
	}
	return out
}

func (j *job) set(f func(j *job)) { jobs.Lock(); f(j); jobs.Unlock() }

// in: key, label, dest (Windows path of the folder to unpack into), and either url, or
// repo + match (+ exclude) for "the newest GitHub release", plus portable (a file to create).
func startInstall(in map[string]any) error {
	s := func(k string) string { v, _ := in[k].(string); return v }
	key := s("key")
	jobs.Lock()
	for _, j := range jobs.list {
		if j.Key == key && j.Stage != "done" && j.Stage != "error" {
			jobs.Unlock()
			return errors.New("already downloading")
		}
	}
	j := &job{Key: key, Label: s("label"), Stage: "starting"}
	// keep the list short: drop finished jobs older than this one
	kept := jobs.list[:0]
	for _, o := range jobs.list {
		if o.Key != key {
			kept = append(kept, o)
		}
	}
	jobs.list = append(kept, j)
	jobs.Unlock()
	go func() {
		err := install(j, s("url"), s("repo"), s("match"), s("exclude"), s("dest"), s("portable"))
		if err != nil {
			logger.Printf("install %s failed: %v", key, err)
			j.set(func(j *job) { j.Stage, j.Error = "error", err.Error() })
			return
		}
		logger.Printf("installed %s", key)
		j.set(func(j *job) { j.Stage = "done" })
	}()
	return nil
}

var httpClient = &http.Client{Timeout: 30 * time.Minute}

func githubAsset(repo, match, exclude string) (string, error) {
	req, _ := http.NewRequest("GET", "https://api.github.com/repos/"+repo+"/releases?per_page=10", nil)
	req.Header.Set("User-Agent", "KingVegas")
	resp, err := httpClient.Do(req)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()
	if resp.StatusCode != 200 {
		return "", fmt.Errorf("GitHub answered %s", resp.Status)
	}
	var rel []struct {
		Draft  bool `json:"draft"`
		Assets []struct {
			Name string `json:"name"`
			URL  string `json:"browser_download_url"`
		} `json:"assets"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&rel); err != nil {
		return "", err
	}
	m, err := regexp.Compile(match)
	if err != nil {
		return "", err
	}
	var x *regexp.Regexp
	if exclude != "" {
		x, _ = regexp.Compile(exclude)
	}
	for _, r := range rel {
		if r.Draft {
			continue
		}
		for _, a := range r.Assets {
			if m.MatchString(a.Name) && (x == nil || !x.MatchString(a.Name)) {
				return a.URL, nil
			}
		}
	}
	return "", errors.New("no Windows download found in the newest releases")
}

func install(j *job, url, repo, match, exclude, dest, portable string) error {
	if url == "" && repo != "" {
		u, err := githubAsset(repo, match, exclude)
		if err != nil {
			return err
		}
		url = u
	}
	if url == "" {
		return errors.New("no download address")
	}
	d, err := osPath(dest)
	if err != nil {
		return err
	}
	tmp := filepath.Join(dataDir, "downloads")
	_ = os.MkdirAll(tmp, 0o755)
	file := filepath.Join(tmp, filepath.Base(strings.Split(url, "?")[0]))
	j.set(func(j *job) { j.Stage = "downloading" })
	req, _ := http.NewRequest("GET", url, nil)
	req.Header.Set("User-Agent", "KingVegas")
	resp, err := httpClient.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode != 200 {
		return fmt.Errorf("download failed: %s", resp.Status)
	}
	j.set(func(j *job) { j.Total = resp.ContentLength })
	out, err := os.Create(file)
	if err != nil {
		return err
	}
	buf := make([]byte, 256<<10)
	for {
		n, rerr := resp.Body.Read(buf)
		if n > 0 {
			if _, werr := out.Write(buf[:n]); werr != nil {
				out.Close()
				return werr
			}
			j.set(func(j *job) { j.Done += int64(n) })
		}
		if rerr == io.EOF {
			break
		}
		if rerr != nil {
			out.Close()
			return rerr
		}
	}
	out.Close()
	defer os.Remove(file)
	j.set(func(j *job) { j.Stage = "unpacking" })
	// unpack next to the emulator folder first, then lay it over the old copy
	stage := d + ".kvnew"
	_ = os.RemoveAll(stage)
	if err := os.MkdirAll(stage, 0o755); err != nil {
		return err
	}
	defer os.RemoveAll(stage)
	switch strings.ToLower(filepath.Ext(file)) {
	case ".zip":
		err = unzip(file, stage)
	case ".7z":
		// Windows 10 and 11 come with tar.exe, which can read .7z files
		c := exec.Command("tar", "-xf", file, "-C", stage)
		hideConsole(c)
		if b, e := c.CombinedOutput(); e != nil {
			err = fmt.Errorf("could not unpack the .7z file (%v): %s", e, strings.TrimSpace(string(b)))
		}
	default:
		err = errors.New("unknown file type " + filepath.Ext(file))
	}
	if err != nil {
		return err
	}
	flattenSingleFolder(stage)
	if err := mergeInto(stage, d); err != nil {
		return err
	}
	if portable != "" {
		_ = os.WriteFile(filepath.Join(d, portable), nil, 0o644)
	}
	return nil
}

func unzip(file, dest string) error {
	r, err := zip.OpenReader(file)
	if err != nil {
		return err
	}
	defer r.Close()
	root, _ := filepath.Abs(dest)
	for _, f := range r.File {
		p := filepath.Join(root, filepath.FromSlash(f.Name))
		if !strings.HasPrefix(p, root+string(os.PathSeparator)) && p != root {
			continue // a bad file name trying to escape the folder
		}
		if f.FileInfo().IsDir() {
			_ = os.MkdirAll(p, 0o755)
			continue
		}
		_ = os.MkdirAll(filepath.Dir(p), 0o755)
		rc, err := f.Open()
		if err != nil {
			return err
		}
		w, err := os.Create(p)
		if err != nil {
			rc.Close()
			return err
		}
		_, err = io.Copy(w, rc)
		w.Close()
		rc.Close()
		if err != nil {
			return err
		}
	}
	return nil
}

// Many downloads put everything inside one folder ("RetroArch-Win64\..."); move it up a level.
func flattenSingleFolder(d string) {
	items, err := os.ReadDir(d)
	if err != nil || len(items) != 1 || !items[0].IsDir() {
		return
	}
	inner := filepath.Join(d, items[0].Name())
	kids, _ := os.ReadDir(inner)
	for _, k := range kids {
		_ = os.Rename(filepath.Join(inner, k.Name()), filepath.Join(d, k.Name()))
	}
	_ = os.Remove(inner)
}

// moves every file from src into dst, replacing files with the same name and keeping the rest
func mergeInto(src, dst string) error {
	return filepath.Walk(src, func(p string, info os.FileInfo, err error) error {
		if err != nil {
			return err
		}
		rel, _ := filepath.Rel(src, p)
		t := filepath.Join(dst, rel)
		if info.IsDir() {
			return os.MkdirAll(t, 0o755)
		}
		_ = os.Remove(t)
		return os.Rename(p, t)
	})
}
