package recording

import (
	"bytes"
	"os"
	"testing"
	"time"

	"github.com/google/uuid"
)

func TestSessionRecordsRawBytesAndReplay(t *testing.T) {
	dir := t.TempDir()
	session, err := Open(dir, uuid.New(), ChannelBrowserTerminal)
	if err != nil {
		t.Fatalf("打开录制失败: %v", err)
	}
	input := []byte("whoami\n")
	output := []byte("root\n")
	if err := session.Record(DirIn, input, ""); err != nil {
		t.Fatalf("写入输入失败: %v", err)
	}
	if err := session.Record(DirOut, output, ""); err != nil {
		t.Fatalf("写入输出失败: %v", err)
	}
	if err := session.Record(DirControl, nil, `{"event":"open"}`); err != nil {
		t.Fatalf("写入控制事件失败: %v", err)
	}
	summary, err := session.Close()
	if err != nil {
		t.Fatalf("封存录制失败: %v", err)
	}
	if summary.Bytes != int64(len(input)+len(output)) {
		t.Fatalf("原始字节数 = %d, want %d", summary.Bytes, len(input)+len(output))
	}
	if summary.Events != 3 {
		t.Fatalf("事件数 = %d, want 3", summary.Events)
	}
	if len(summary.SHA256) != 64 {
		t.Fatalf("文件哈希长度异常: %q", summary.SHA256)
	}
	if _, err := os.Stat(summary.Path); err != nil {
		t.Fatalf("录制文件不存在: %v", err)
	}

	events, err := ReadEvents(summary.Path, nil, nil, 0, 100)
	if err != nil {
		t.Fatalf("回放失败: %v", err)
	}
	if len(events) != 3 {
		t.Fatalf("回放事件数 = %d, want 3", len(events))
	}
	if events[0].Dir != DirIn || !bytes.Equal(events[0].Data, input) {
		t.Fatalf("输入事件不正确: %+v", events[0])
	}
	if events[1].Dir != DirOut || !bytes.Equal(events[1].Data, output) {
		t.Fatalf("输出事件不正确: %+v", events[1])
	}
	if events[2].Dir != DirControl || events[2].Note != `{"event":"open"}` {
		t.Fatalf("控制事件不正确: %+v", events[2])
	}

	// 时间窗之外不返回事件。
	future := time.Now().Add(time.Hour)
	if filtered, _ := ReadEvents(summary.Path, &future, nil, 0, 100); len(filtered) != 0 {
		t.Fatalf("未来时间窗应无事件，实际 %d", len(filtered))
	}
	// 游标之后只返回后续事件。
	if tail, _ := ReadEvents(summary.Path, nil, nil, 2, 100); len(tail) != 1 || tail[0].Seq != 3 {
		t.Fatalf("游标回放不正确: %+v", tail)
	}
}

func TestSessionChunksLargePayload(t *testing.T) {
	dir := t.TempDir()
	session, err := Open(dir, uuid.New(), ChannelJumpbox)
	if err != nil {
		t.Fatal(err)
	}
	payload := bytes.Repeat([]byte("x"), 40<<10)
	if err := session.Record(DirOut, payload, ""); err != nil {
		t.Fatal(err)
	}
	summary, err := session.Close()
	if err != nil {
		t.Fatal(err)
	}
	if summary.Events != 3 {
		t.Fatalf("40 KiB 应拆成 3 条事件，实际 %d", summary.Events)
	}
	if summary.Bytes != int64(len(payload)) {
		t.Fatalf("字节数 = %d, want %d", summary.Bytes, len(payload))
	}
}

func TestCloseIsIdempotent(t *testing.T) {
	session, err := Open(t.TempDir(), uuid.New(), ChannelBrowserTerminal)
	if err != nil {
		t.Fatal(err)
	}
	first, err := session.Close()
	if err != nil {
		t.Fatal(err)
	}
	second, err := session.Close()
	if err != nil {
		t.Fatalf("重复关闭应返回同一摘要: %v", err)
	}
	if second.SHA256 != first.SHA256 || second.Events != first.Events {
		t.Fatalf("重复关闭摘要不一致: %+v vs %+v", first, second)
	}
	if err := session.Record(DirIn, []byte("x"), ""); err == nil {
		t.Fatal("关闭后写入应失败")
	}
}
