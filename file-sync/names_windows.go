package main

import (
	"regexp"
	"strings"
)

var deviceName = regexp.MustCompile(`(?i)^(con|prn|aux|nul|conin\$|conout\$|com[0-9¹²³]|lpt[0-9¹²³]) *(\.|$)`)

func unkeepable(name string) string {
	if strings.HasSuffix(name, ".") || strings.HasSuffix(name, " ") {
		return "Windows can't save a name that ends in a dot or a space"
	}
	if deviceName.MatchString(name) {
		return "Windows keeps this name for a device"
	}
	return ""
}
