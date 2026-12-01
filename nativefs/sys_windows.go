package main

import (
	"errors"
	"io"
	"os"
	"unsafe"

	"golang.org/x/sys/windows"
)

var osVerbs = map[string]func(args []string, stdout, stderr io.Writer) int{
	"processes": listProcesses,
	"end":       endProcesses,
	"job":       runInJob,
	"user-path": userPath,
}

var errnoNames = map[windows.Errno]string{
	windows.ERROR_FILE_NOT_FOUND: "ENOENT",
	windows.ERROR_PATH_NOT_FOUND: "ENOENT",
	windows.ERROR_ACCESS_DENIED:  "EPERM",
	windows.ERROR_ALREADY_EXISTS: "EEXIST",
	windows.ERROR_NOT_SUPPORTED:  "ENOTSUP",
}

func errnoOf(err error) (entryError, bool) {
	var errno windows.Errno
	if !errors.As(err, &errno) {
		return entryError{}, false
	}
	return entryError{errnoNames[errno], errno.Error()}, true
}

func cloneable(string) (bool, error) { return false, nil }

// Report EEXIST before ENOTSUP so callers do not delete an existing destination on fallback.
func cloneTree(_, dst string) error {
	if _, err := os.Lstat(dst); err == nil {
		return windows.ERROR_ALREADY_EXISTS
	}
	return windows.ERROR_NOT_SUPPORTED
}

func exchange(_, _ string) error { return windows.ERROR_NOT_SUPPORTED }

func privateSize(string) (int64, bool) { return 0, false }

func listXattrs(string) ([]string, error) { return nil, windows.ERROR_NOT_SUPPORTED }

func stripXattrs(string, []string) error { return windows.ERROR_NOT_SUPPORTED }

func clearFlags(string) error { return windows.ERROR_NOT_SUPPORTED }

// From <winbase.h>, missing from x/sys/windows.
type fileStandardInfo struct {
	AllocationSize, EndOfFile int64
	NumberOfLinks             uint32
	DeletePending, Directory  uint8
}

type fileAttributeTagInfo struct {
	FileAttributes, ReparseTag uint32
}

// Request zero access so locked or unreadable files still stat. ctime uses creation time to match git.
func lstat(p string) (statted, error) {
	name, err := windows.UTF16PtrFromString(p)
	if err != nil {
		return statted{}, err
	}
	h, err := windows.CreateFile(name, 0,
		windows.FILE_SHARE_READ|windows.FILE_SHARE_WRITE|windows.FILE_SHARE_DELETE,
		nil, windows.OPEN_EXISTING,
		windows.FILE_FLAG_BACKUP_SEMANTICS|windows.FILE_FLAG_OPEN_REPARSE_POINT, 0)
	if err != nil {
		return statted{}, err
	}
	defer windows.CloseHandle(h)
	var info windows.ByHandleFileInformation
	if err := windows.GetFileInformationByHandle(h, &info); err != nil {
		return statted{}, err
	}
	var std fileStandardInfo
	if err := windows.GetFileInformationByHandleEx(h, windows.FileStandardInfo,
		(*byte)(unsafe.Pointer(&std)), uint32(unsafe.Sizeof(std))); err != nil {
		return statted{}, err
	}
	link := false
	if info.FileAttributes&windows.FILE_ATTRIBUTE_REPARSE_POINT != 0 {
		var tag fileAttributeTagInfo
		if err := windows.GetFileInformationByHandleEx(h, windows.FileAttributeTagInfo,
			(*byte)(unsafe.Pointer(&tag)), uint32(unsafe.Sizeof(tag))); err != nil {
			return statted{}, err
		}
		link = tag.ReparseTag == windows.IO_REPARSE_TAG_SYMLINK ||
			tag.ReparseTag == windows.IO_REPARSE_TAG_MOUNT_POINT
	}
	mode := uint32(0o666)
	if info.FileAttributes&windows.FILE_ATTRIBUTE_READONLY != 0 {
		mode = 0o444
	}
	switch {
	case link:
		mode |= sIFLNK
	case info.FileAttributes&windows.FILE_ATTRIBUTE_DIRECTORY != 0:
		mode |= sIFDIR | 0o111
	default:
		mode |= sIFREG
	}
	ctimeSec, ctimeNsec := unixTime(info.CreationTime)
	mtimeSec, mtimeNsec := unixTime(info.LastWriteTime)
	return statted{
		Dev: info.VolumeSerialNumber,
		// Drop the top 16-bit sequence number so the 48-bit record number fits in JS safe integers.
		Ino:      (uint64(info.FileIndexHigh)<<32 | uint64(info.FileIndexLow)) & (1<<48 - 1),
		Mode:     mode,
		Size:     std.EndOfFile,
		CtimeSec: ctimeSec, CtimeNsec: ctimeNsec,
		MtimeSec: mtimeSec, MtimeNsec: mtimeNsec,
		Blocks: std.AllocationSize / 512,
		Nlink:  info.NumberOfLinks,
	}, nil
}

func unixTime(ft windows.Filetime) (int64, int64) {
	ns := ft.Nanoseconds()
	return ns / 1e9, ns % 1e9
}
