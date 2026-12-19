package instance

import "testing"

func TestPlayableVersionState(t *testing.T) {
	cases := map[string]bool{
		"published":  true,
		"gray":       true,
		"uploaded":   false,
		"trial":      false,
		"deprecated": false,
		"offline":    false,
	}
	for state, want := range cases {
		if got := playableVersionState(state); got != want {
			t.Fatalf("state=%s got=%v want=%v", state, got, want)
		}
	}
}
