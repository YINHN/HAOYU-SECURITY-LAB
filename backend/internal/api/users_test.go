package api

import (
	"strings"
	"testing"
)

func TestValidUsernameLength(t *testing.T) {
	cases := []struct {
		name  string
		value string
		ok    bool
	}{
		{"shortest", "abc", true},
		{"longest", strings.Repeat("a", 32), true},
		{"too short", "ab", false},
		{"too long", strings.Repeat("a", 33), false},
		{"invalid char", "user name", false},
	}
	for _, tc := range cases {
		if got := validUsername(tc.value); got != tc.ok {
			t.Fatalf("%s: validUsername(%q) = %v, want %v", tc.name, tc.value, got, tc.ok)
		}
	}
}
