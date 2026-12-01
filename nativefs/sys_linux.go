package main

import (
	"cmp"
	"encoding/binary"
	"os"
	"path/filepath"
	"runtime"
	"sync"
	"unsafe"

	"golang.org/x/sys/unix"
)

func cloneTree(src, dst string) error {
	var st unix.Stat_t
	if err := unix.Lstat(src, &st); err != nil {
		return err
	}
	switch st.Mode & unix.S_IFMT {
	case unix.S_IFREG:
		return cloneFile(src, dst, &st)
	case unix.S_IFLNK:
		target, err := os.Readlink(src)
		if err != nil {
			return err
		}
		if err := unix.Symlink(target, dst); err != nil {
			return err
		}
		return keepTimes(dst, &st)
	case unix.S_IFDIR:
		return cloneDir(src, dst, &st)
	}
	return unix.EOPNOTSUPP
}

func cloneFile(src, dst string, st *unix.Stat_t) error {
	in, err := unix.Open(src, unix.O_RDONLY|unix.O_NOFOLLOW|unix.O_NONBLOCK|unix.O_CLOEXEC, 0)
	if err != nil {
		return err
	}
	defer unix.Close(in)
	out, err := unix.Open(dst, unix.O_WRONLY|unix.O_CREAT|unix.O_EXCL|unix.O_NOFOLLOW|unix.O_CLOEXEC, 0o600)
	if err != nil {
		return err
	}
	err = unix.IoctlFileClone(out, in)
	if err == nil {
		err = unix.Fchmod(out, st.Mode&0o7777)
	}
	if closeErr := unix.Close(out); err == nil {
		err = closeErr
	}
	if err == nil {
		err = keepTimes(dst, st)
	}
	if err != nil {
		_ = unix.Unlink(dst)
	}
	return err
}

// Non-blocking send falls back to the caller goroutine so deep recursion cannot deadlock.
var cloneSlots = make(chan struct{}, runtime.NumCPU()*2)

func cloneDir(src, dst string, st *unix.Stat_t) error {
	// Create writable first, then apply source mode and timestamps after populating.
	if err := unix.Mkdir(dst, 0o700); err != nil {
		return err
	}
	entries, err := os.ReadDir(src)
	if err != nil {
		return err
	}
	var wg sync.WaitGroup
	var mu sync.Mutex
	var first error
	note := func(err error) {
		if err != nil {
			mu.Lock()
			first = cmp.Or(first, err)
			mu.Unlock()
		}
	}
	failed := func() bool {
		mu.Lock()
		defer mu.Unlock()
		return first != nil
	}
	for _, entry := range entries {
		if failed() {
			break
		}
		from, to := filepath.Join(src, entry.Name()), filepath.Join(dst, entry.Name())
		select {
		case cloneSlots <- struct{}{}:
			wg.Go(func() {
				defer func() { <-cloneSlots }()
				note(cloneTree(from, to))
			})
		default:
			note(cloneTree(from, to))
		}
	}
	wg.Wait()
	if first != nil {
		return first
	}
	if err := unix.Fchmodat(unix.AT_FDCWD, dst, st.Mode&0o7777, 0); err != nil {
		return err
	}
	return keepTimes(dst, st)
}

func keepTimes(p string, st *unix.Stat_t) error {
	return unix.UtimesNanoAt(unix.AT_FDCWD, p, []unix.Timespec{st.Atim, st.Mtim}, unix.AT_SYMLINK_NOFOLLOW)
}

func exchange(a, b string) error {
	return unix.Renameat2(unix.AT_FDCWD, a, unix.AT_FDCWD, b, unix.RENAME_EXCHANGE)
}

func cloneable(p string) (bool, error) {
	var st unix.Statfs_t
	if err := unix.Statfs(p, &st); err != nil {
		return false, err
	}
	switch st.Type {
	case unix.BTRFS_SUPER_MAGIC:
		return true, nil
	case unix.XFS_SUPER_MAGIC:
		return xfsReflink(p)
	}
	return false, nil
}

// XFS_IOC_FSGEOMETRY_V4 from <xfs/xfs_fs.h> (112 bytes, flags at offset 92), missing from x/sys/unix.
const (
	xfsIocFsgeometryV4  = 0x8070587c
	xfsGeomFlagsReflink = 1 << 20
)

func xfsReflink(p string) (bool, error) {
	fd, err := unix.Open(p, unix.O_RDONLY|unix.O_NONBLOCK|unix.O_CLOEXEC, 0)
	if err != nil {
		return false, err
	}
	defer unix.Close(fd)
	var geom [112]byte
	_, _, errno := unix.Syscall(unix.SYS_IOCTL, uintptr(fd), xfsIocFsgeometryV4, uintptr(unsafe.Pointer(&geom[0])))
	if errno != 0 {
		return false, errno
	}
	return binary.NativeEndian.Uint32(geom[92:96])&xfsGeomFlagsReflink != 0, nil
}

// Only root can set Linux chattr flags, so checkouts never carry them.
func statFlags(*unix.Stat_t) uint32 { return 0 }

// Verify path exists since Linux has no user-clearable flags.
func clearFlags(p string) error {
	var st unix.Stat_t
	return unix.Lstat(p, &st)
}

// Stamped by SELinux on files we write, so ignore it when listing or stripping.
const stampedXattr = "security.selinux"

const errNoXattr = unix.ENODATA

// FS_IOC_FIEMAP and struct fiemap/fiemap_extent layout from <linux/fs.h> and <linux/fiemap.h>.
const (
	fsIocFiemap        = 0xc020660b
	fiemapExtentLast   = 0x1
	fiemapExtentShared = 0x2000
	fiemapHeaderSize   = 32
	fiemapExtentSize   = 56
	fiemapExtents      = 64
)

func privateSize(path string) (int64, bool) {
	fd, err := unix.Open(path, unix.O_RDONLY|unix.O_NOFOLLOW|unix.O_NONBLOCK|unix.O_CLOEXEC, 0)
	if err != nil {
		return 0, false
	}
	defer unix.Close(fd)
	var buf [fiemapHeaderSize + fiemapExtents*fiemapExtentSize]byte
	var private int64
	var start uint64
	for {
		clear(buf[:])
		binary.NativeEndian.PutUint64(buf[0:], start)
		binary.NativeEndian.PutUint64(buf[8:], ^uint64(0))
		binary.NativeEndian.PutUint32(buf[24:], fiemapExtents)
		_, _, errno := unix.Syscall(unix.SYS_IOCTL, uintptr(fd), fsIocFiemap, uintptr(unsafe.Pointer(&buf[0])))
		if errno != 0 {
			return 0, false
		}
		mapped := binary.NativeEndian.Uint32(buf[20:24])
		if mapped == 0 {
			return private, true
		}
		for i := range int(mapped) {
			extent := buf[fiemapHeaderSize+i*fiemapExtentSize:]
			logical := binary.NativeEndian.Uint64(extent[0:8])
			length := binary.NativeEndian.Uint64(extent[16:24])
			flags := binary.NativeEndian.Uint32(extent[40:44])
			if flags&fiemapExtentShared == 0 {
				private += int64(length)
			}
			if flags&fiemapExtentLast != 0 {
				return private, true
			}
			start = logical + length
		}
	}
}
