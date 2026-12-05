//go:build !windows

package main

// Stand-ins so the program can be built and tested on Linux. The real ones are in win_windows.go.

import (
	"os/exec"
	"syscall"
)

func singleInstance() bool                           { return true }
func showError(msg string)                           {}
func openWindow(url, profile string) <-chan struct{} { return make(chan struct{}) }
func closeWindow()                                   {}
func hideConsole(cmd *exec.Cmd)                      {}
func killTree(pid int)                               { _ = syscall.Kill(pid, syscall.SIGKILL) }
func openThing(target string) error                  { logger.Printf("open: %s", target); return nil }
func bringLauncherToFront()                          {}
func padName() string                                { return "" }
func watchLeaveButtons(cmd *exec.Cmd)                {}
func screens() []map[string]any                      { return []map[string]any{} }
func setPresence(game, system string)                {}
func makeShortcuts()                                 {}
