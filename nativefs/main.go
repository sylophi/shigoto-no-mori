package main

import (
	"bufio"
	"bytes"
	"cmp"
	"encoding/json"
	"flag"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"runtime"
	"sync"
)

func main() {
	os.Exit(run(os.Args[1:], os.Stdin, os.Stdout, os.Stderr))
}

type cloned struct {
	Path string `json:"path"`
}

type attributed struct {
	Path  string   `json:"path"`
	Names []string `json:"names"`
}

type statted struct {
	Path         string `json:"path"`
	Dev          uint32 `json:"dev"`
	Ino          uint64 `json:"ino"`
	Mode         uint32 `json:"mode"`
	UID          uint32 `json:"uid"`
	GID          uint32 `json:"gid"`
	Size         int64  `json:"size"`
	CtimeSec     int64  `json:"ctimeSec"`
	CtimeNsec    int64  `json:"ctimeNsec"`
	MtimeSec     int64  `json:"mtimeSec"`
	MtimeNsec    int64  `json:"mtimeNsec"`
	Flags        uint32 `json:"flags"`
	Blocks       int64  `json:"blocks"`
	Nlink        uint32 `json:"nlink"`
	PrivateBytes *int64 `json:"privateBytes,omitempty"`
}

type cloneability struct {
	Path      string `json:"path"`
	Cloneable bool   `json:"cloneable"`
}

type failed struct {
	Path  string     `json:"path"`
	Error entryError `json:"error"`
}

type entryError struct {
	Code    string `json:"code"`
	Message string `json:"message"`
}

func failure(rel string, err error) failed {
	if e, ok := errnoOf(err); ok {
		return failed{rel, e}
	}
	return failed{rel, entryError{"", err.Error()}}
}

const (
	sIFMT  = 0o170000
	sIFDIR = 0o040000
	sIFREG = 0o100000
	sIFLNK = 0o120000
)

type op func(roots []string, rel string) (any, error)

type verb struct {
	roots int
	walks bool
	op    func(set *flag.FlagSet) op
}

var verbs = map[string]verb{
	"clone": {roots: 2, op: func(*flag.FlagSet) op {
		return func(roots []string, rel string) (any, error) {
			return cloned{rel}, cloneTree(filepath.Join(roots[0], rel), filepath.Join(roots[1], rel))
		}
	}},
	"clear-flags": {roots: 1, walks: true, op: func(*flag.FlagSet) op {
		return func(roots []string, rel string) (any, error) {
			return cloned{rel}, clearFlags(filepath.Join(roots[0], rel))
		}
	}},
	"xattrs": {roots: 1, walks: true, op: func(set *flag.FlagSet) op {
		strip := set.Bool("strip", false, "remove every attribute the OS doesn't stamp")
		return func(roots []string, rel string) (any, error) {
			p := filepath.Join(roots[0], rel)
			names, err := listXattrs(p)
			if err == nil && *strip {
				err = stripXattrs(p, names)
			}
			return attributed{rel, names}, err
		}
	}},
	"lstat": {roots: 1, walks: true, op: func(set *flag.FlagSet) op {
		withPrivate := set.Bool("private", false, "add each regular file's private size")
		// Only cloneable filesystems share blocks, so skip privateSize elsewhere.
		var shares bool
		var asked sync.Once
		return func(roots []string, rel string) (any, error) {
			p := filepath.Join(roots[0], rel)
			out, err := lstat(p)
			if err != nil {
				return nil, err
			}
			out.Path = rel
			if *withPrivate && out.Mode&sIFMT == sIFREG && out.Blocks > 0 {
				asked.Do(func() { shares, _ = cloneable(roots[0]) })
				if shares {
					if n, ok := privateSize(p); ok {
						out.PrivateBytes = &n
					}
				}
			}
			return out, nil
		}
	}},
	"exchange": {roots: 2, op: func(*flag.FlagSet) op {
		return func(roots []string, rel string) (any, error) {
			return cloned{rel}, exchange(filepath.Join(roots[0], rel), filepath.Join(roots[1], rel))
		}
	}},
	"cloneable": {roots: 1, op: func(*flag.FlagSet) op {
		return func(roots []string, rel string) (any, error) {
			ok, err := cloneable(filepath.Join(roots[0], rel))
			return cloneability{rel, ok}, err
		}
	}},
}

const usage = "usage: nativefs clone|exchange|clear-flags|xattrs|cloneable|lstat [-stdin] [-strip|-private] <root> [<dst>]\n" +
	"       nativefs processes [<pid>...] | end [<pid>:<birth>...] | job <program> [<arg>...] | user-path has|add|remove <dir> (Windows)"

func run(args []string, stdin io.Reader, stdout, stderr io.Writer) int {
	if len(args) == 0 {
		fmt.Fprintln(stderr, usage)
		return 2
	}
	if osVerb, ok := osVerbs[args[0]]; ok {
		return osVerb(args[1:], stdout, stderr)
	}
	v, ok := verbs[args[0]]
	if !ok {
		fmt.Fprintf(stderr, "nativefs: unknown verb %q\n%s\n", args[0], usage)
		return 2
	}
	set := flag.NewFlagSet("nativefs "+args[0], flag.ContinueOnError)
	set.SetOutput(stderr)
	fromStdin := set.Bool("stdin", false, "answer for the NUL-separated relative paths on stdin")
	skip := map[string]bool{}
	if v.walks {
		set.Func("skip", "a folder under the root the walk steps over, repeatable", func(rel string) error {
			skip[filepath.Clean(rel)] = true
			return nil
		})
	}
	do := v.op(set)
	if err := set.Parse(args[1:]); err != nil {
		return 2
	}
	roots := set.Args()
	if len(roots) != v.roots {
		fmt.Fprintln(stderr, usage)
		return 2
	}

	paths := make(chan string, 256)
	lines := make(chan any, 64)
	var workers sync.WaitGroup
	for range runtime.NumCPU() * 2 {
		workers.Go(func() {
			for rel := range paths {
				out, err := do(roots, rel)
				if err != nil {
					out = failure(rel, err)
				}
				lines <- out
			}
		})
	}
	written := make(chan error, 1)
	go func() { written <- write(stdout, lines) }()

	var readErr error
	switch {
	case *fromStdin:
		readErr = readPaths(stdin, paths)
	case v.walks:
		walk(roots[0], skip, paths, lines)
	default:
		paths <- "."
	}
	close(paths)
	workers.Wait()
	close(lines)
	writeErr := <-written

	if err := cmp.Or(readErr, writeErr); err != nil {
		fmt.Fprintf(stderr, "nativefs: %v\n", err)
		return 1
	}
	return 0
}

func walk(root string, skip map[string]bool, paths chan<- string, lines chan<- any) {
	_ = filepath.WalkDir(root, func(p string, d fs.DirEntry, err error) error {
		rel, _ := filepath.Rel(root, p)
		if d != nil && d.IsDir() && skip[rel] {
			return filepath.SkipDir
		}
		rel = filepath.ToSlash(rel)
		if err != nil {
			lines <- failure(rel, err)
			return nil
		}
		paths <- rel
		return nil
	})
}

func readPaths(stdin io.Reader, paths chan<- string) error {
	scanner := bufio.NewScanner(stdin)
	scanner.Buffer(nil, 1<<20)
	scanner.Split(func(data []byte, atEOF bool) (int, []byte, error) {
		if i := bytes.IndexByte(data, 0); i >= 0 {
			return i + 1, data[:i], nil
		}
		if atEOF && len(data) > 0 {
			return len(data), data, nil
		}
		return 0, nil, nil
	})
	for scanner.Scan() {
		if rel := scanner.Text(); rel != "" {
			paths <- rel
		}
	}
	return scanner.Err()
}

func write(stdout io.Writer, lines <-chan any) error {
	buf := bufio.NewWriter(stdout)
	enc := json.NewEncoder(buf)
	enc.SetEscapeHTML(false)
	var err error
	for line := range lines {
		if err != nil {
			continue
		}
		if err = enc.Encode(line); err == nil && len(lines) == 0 {
			err = buf.Flush()
		}
	}
	if err != nil {
		return err
	}
	return buf.Flush()
}
