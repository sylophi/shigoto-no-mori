package main

import (
	"os"
	"time"

	"golang.org/x/sys/windows"
)

// Windows does not reparent on parent exit and may reuse the PID.
// Check creation time to confirm the handle is still our parent.
func watchParent(time.Duration) {
	host, err := windows.OpenProcess(windows.SYNCHRONIZE|windows.PROCESS_QUERY_LIMITED_INFORMATION, false, uint32(os.Getppid()))
	if err != nil || born(host) >= born(windows.CurrentProcess()) {
		hostGone()
	}
	go func() {
		_, _ = windows.WaitForSingleObject(host, windows.INFINITE)
		hostGone()
	}()
}

func born(process windows.Handle) int64 {
	var created, exited, kernel, user windows.Filetime
	_ = windows.GetProcessTimes(process, &created, &exited, &kernel, &user)
	return created.Nanoseconds()
}
