package scene

import (
	"fmt"
	"strconv"
	"strings"
)

// Semver 是解析后的语义化版本。
type Semver struct {
	Major, Minor, Patch int
	Pre                 string
}

// ParseSemver 解析 1.2.3 或 1.2.3-rc.1。
func ParseSemver(raw string) (Semver, error) {
	matches := semverPattern.FindStringSubmatch(strings.TrimSpace(raw))
	if matches == nil {
		return Semver{}, fmt.Errorf("非法的 semver: %q", raw)
	}
	major, err := strconv.Atoi(matches[1])
	if err != nil {
		return Semver{}, err
	}
	minor, err := strconv.Atoi(matches[2])
	if err != nil {
		return Semver{}, err
	}
	patch, err := strconv.Atoi(matches[3])
	if err != nil {
		return Semver{}, err
	}
	return Semver{Major: major, Minor: minor, Patch: patch, Pre: strings.TrimPrefix(matches[4], "-")}, nil
}

// Compare 比较两个版本，返回 -1 / 0 / 1。预发布版本小于同号正式版本。
func Compare(a, b Semver) int {
	if a.Major != b.Major {
		return compareInt(a.Major, b.Major)
	}
	if a.Minor != b.Minor {
		return compareInt(a.Minor, b.Minor)
	}
	if a.Patch != b.Patch {
		return compareInt(a.Patch, b.Patch)
	}
	switch {
	case a.Pre == b.Pre:
		return 0
	case a.Pre == "":
		return 1
	case b.Pre == "":
		return -1
	default:
		return strings.Compare(a.Pre, b.Pre)
	}
}

// GreaterThan 判断 a > b。
func GreaterThan(a, b string) (bool, error) {
	pa, err := ParseSemver(a)
	if err != nil {
		return false, err
	}
	pb, err := ParseSemver(b)
	if err != nil {
		return false, err
	}
	return Compare(pa, pb) > 0, nil
}

func compareInt(a, b int) int {
	switch {
	case a > b:
		return 1
	case a < b:
		return -1
	default:
		return 0
	}
}
