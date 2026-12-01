package main

import "strings"

func hasEntry(path, dir string) bool {
	for _, entry := range strings.Split(path, ";") {
		if strings.EqualFold(entry, dir) {
			return true
		}
	}
	return false
}

// Preserve a trailing separator so adding then removing round-trips.
func withEntry(path, dir string) string {
	switch {
	case hasEntry(path, dir):
		return path
	case path == "":
		return dir
	case strings.HasSuffix(path, ";"):
		return path + dir + ";"
	default:
		return path + ";" + dir
	}
}

func withoutEntry(path, dir string) string {
	var kept []string
	for _, entry := range strings.Split(path, ";") {
		if !strings.EqualFold(entry, dir) {
			kept = append(kept, entry)
		}
	}
	return strings.Join(kept, ";")
}
