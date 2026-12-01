package main

import (
	"context"
	"flag"
	"fmt"
	"os"
	"os/signal"
	"path/filepath"
	"strings"
	"syscall"
	"time"

	"github.com/mutagen-io/mutagen/pkg/housekeeping"
)

func main() {
	os.Exit(run(os.Args[1:]))
}

func hostGone() {
	fmt.Fprintln(os.Stderr, "file-sync: host process is gone, exiting")
	os.Exit(0)
}

func usage() {
	fmt.Fprintln(os.Stderr, "Usage: file-sync serve --root <dir> --data-dir <dir> | file-sync daemon --gateway <host:port> --data-dir <dir>")
}

func run(args []string) int {
	if len(args) == 0 {
		usage()
		return 2
	}
	switch args[0] {
	case "serve":
		watchParent(2 * time.Second)
		flags := flag.NewFlagSet("serve", flag.ContinueOnError)
		flags.SetOutput(os.Stderr)
		root := flags.String("root", "", "absolute directory the stream may reach")
		dataDir := flags.String("data-dir", "", "absolute directory the engine caches and stages in")
		if err := flags.Parse(args[1:]); err != nil {
			return 2
		}
		if !filepath.IsAbs(*root) || !filepath.IsAbs(*dataDir) {
			usage()
			return 2
		}
		if err := os.Setenv("MUTAGEN_DATA_DIRECTORY", *dataDir); err != nil {
			fmt.Fprintln(os.Stderr, "file-sync serve:", err)
			return 1
		}
		go housekeeping.Housekeep()
		err := serveMirrorEndpoint(stdioStream{in: os.Stdin, out: os.Stdout}, *root, os.Stderr)
		// Mutagen reports normal client hangup as an EOF error.
		if err != nil && !strings.Contains(err.Error(), "EOF") {
			fmt.Fprintln(os.Stderr, "file-sync serve:", err)
			return 1
		}
		return 0
	case "daemon":
		watchParent(2 * time.Second)
		flags := flag.NewFlagSet("daemon", flag.ContinueOnError)
		flags.SetOutput(os.Stderr)
		gateway := flags.String("gateway", "", "loopback host:port the host's mirror gateway listens on")
		dataDir := flags.String("data-dir", "", "absolute directory sessions persist under")
		if err := flags.Parse(args[1:]); err != nil {
			return 2
		}
		ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
		defer stop()
		err := runMirrorDaemon(ctx, os.Stdin, os.Stdout, *gateway, *dataDir, os.Stderr)
		if err != nil {
			fmt.Fprintln(os.Stderr, "file-sync daemon:", err)
			return 1
		}
		return 0
	case "-h", "--help", "help":
		usage()
		return 0
	default:
		usage()
		return 2
	}
}
