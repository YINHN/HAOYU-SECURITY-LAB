package store

import "testing"

func TestReportArchiveFilterNormalize(t *testing.T) {
	filter := ReportArchiveFilter{}
	filter.Normalize()
	if filter.Page != 1 || filter.PageSize != 20 {
		t.Fatalf("默认分页不正确: %+v", filter)
	}
	large := ReportArchiveFilter{Page: -3, PageSize: 1000}
	large.Normalize()
	if large.Page != 1 || large.PageSize != 100 {
		t.Fatalf("分页上限不正确: %+v", large)
	}
}

func TestEscapeLike(t *testing.T) {
	if got := escapeLike(`50%_off\`); got != `50\%\_off\\` {
		t.Fatalf("通配符转义不正确: %q", got)
	}
}
