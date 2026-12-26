package webprobe

import (
	"regexp"
	"slices"
	"strings"
)

var publicPath = regexp.MustCompile("^[A-Za-z0-9_./~-]{0,256}$")

func ValidPath(path string) bool {
	if path == "" {
		return true
	}
	if !strings.HasPrefix(path, "/") || !publicPath.MatchString(path) || strings.Contains(path, "//") {
		return false
	}
	parts := strings.Split(path, "/")
	return !slices.Contains(parts, "..") && !slices.Contains(parts, ".")
}

type Heartbeat struct {
	Control string
	Paths   bool `json:",omitempty"`
}

type Job struct {
	Lease string
	Target
	Path string `json:",omitempty"`
}

// Split the stored website name before validating its domain.
func (j *Job) SplitName() {
	if domain, path, ok := strings.Cut(j.Domain, "/"); ok {
		j.Domain = domain
		j.Path = "/" + path
	}
}

func (j Job) Valid() bool {
	return j.Target.Valid() && (j.Path == "" || j.Kind == "http" && j.Path != "/" && ValidPath(j.Path))
}

func (j Job) Scope() string {
	if j.Path == "" {
		return j.Domain
	}
	return j.Scheme + "://" + j.Domain + j.Path
}

type Batch struct {
	Jobs []Job
}

type Report struct {
	Lease  string
	Result Result
}
