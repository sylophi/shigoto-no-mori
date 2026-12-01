//go:build unix

package main

import (
	"os"
	"time"
)

// Polled because macOS has no parent-death signal.
func watchParent(interval time.Duration) {
	parent := os.Getppid()
	go func() {
		for {
			time.Sleep(interval)
			if os.Getppid() != parent {
				hostGone()
			}
		}
	}()
}
