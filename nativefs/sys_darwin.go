package main

import (
	"encoding/binary"
	"syscall"
	"unsafe"

	"golang.org/x/sys/unix"
)

func cloneTree(src, dst string) error {
	return unix.Clonefile(src, dst, unix.CLONE_NOFOLLOW)
}

func exchange(a, b string) error {
	return unix.RenamexNp(a, b, unix.RENAME_SWAP)
}

func cloneable(p string) (bool, error) {
	var st unix.Statfs_t
	if err := unix.Statfs(p, &st); err != nil {
		return false, err
	}
	return unix.ByteSliceToString(st.Fstypename[:]) == "apfs", nil
}

const keptFlags = unix.UF_COMPRESSED | unix.UF_TRACKED

func statFlags(st *unix.Stat_t) uint32 {
	return st.Flags &^ keptFlags
}

// Only clear user-settable flags. Clearing system flags fails without root.
const clearedFlags = unix.UF_SETTABLE &^ keptFlags

func clearFlags(p string) error {
	var st unix.Stat_t
	if err := unix.Lstat(p, &st); err != nil {
		return err
	}
	if st.Flags&clearedFlags == 0 {
		return nil
	}
	return chflagsNoFollow(p, st.Flags&^clearedFlags)
}

// chflags(2) follows symlinks and open(2) blocks on FIFOs, so use setattrlist(2).
func chflagsNoFollow(p string, flags uint32) error {
	attrs := unix.Attrlist{
		Bitmapcount: unix.ATTR_BIT_MAP_COUNT,
		Commonattr:  unix.ATTR_CMN_FLAGS,
	}
	var buf [4]byte
	binary.NativeEndian.PutUint32(buf[:], flags)
	return unix.Setattrlist(p, &attrs, buf[:], unix.FSOPT_NOFOLLOW)
}

// Stamped by macOS on files we write, so ignore it when listing or stripping.
const stampedXattr = "com.apple.provenance"

const errNoXattr = unix.ENOATTR

// ATTR_CMNEXT_PRIVATESIZE from <sys/attr.h>, missing from x/sys/unix.
const attrCmnextPrivateSize = 0x8

func privateSize(path string) (int64, bool) {
	p, err := syscall.BytePtrFromString(path)
	if err != nil {
		return 0, false
	}
	attrs := unix.Attrlist{
		Bitmapcount: unix.ATTR_BIT_MAP_COUNT,
		Commonattr:  unix.ATTR_CMN_RETURNED_ATTRS,
		Forkattr:    attrCmnextPrivateSize,
	}
	// Layout: u_int32_t length, attribute_set_t (5 x u_int32_t), off_t private size.
	var buf [32]byte
	_, _, errno := syscall.Syscall6(syscall.SYS_GETATTRLIST,
		uintptr(unsafe.Pointer(p)),
		uintptr(unsafe.Pointer(&attrs)),
		uintptr(unsafe.Pointer(&buf[0])),
		uintptr(len(buf)),
		uintptr(unix.FSOPT_NOFOLLOW|unix.FSOPT_ATTR_CMN_EXTENDED),
		0)
	if errno != 0 {
		return 0, false
	}
	returnedForkAttrs := binary.NativeEndian.Uint32(buf[20:24])
	if returnedForkAttrs&attrCmnextPrivateSize == 0 {
		return 0, false
	}
	return int64(binary.NativeEndian.Uint64(buf[24:32])), true
}
