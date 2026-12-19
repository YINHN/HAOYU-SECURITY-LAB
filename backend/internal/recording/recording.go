// Package recording 将终端/跳板机会话的原始字节按实例落盘，供合规回放。
//
// 文件为 NDJSON：每行一条事件，包含序号、时间戳、方向与原始字节（base64）。
// 数据库只保存索引与文件哈希，录制内容不进入审计明文。
package recording

import (
	"bufio"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"hash"
	"io"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"github.com/google/uuid"
)

// 事件方向。
const (
	DirIn      = "in"      // 浏览器/跳板机输入
	DirOut     = "out"     // 容器/靶标输出
	DirControl = "control" // 会话控制事件（仅元数据，不含凭据）
)

// 频道常量，与 session_recordings.channel 约束一致。
const (
	ChannelBrowserTerminal = "browser_terminal"
	ChannelJumpbox         = "jumpbox"
)

// chunkSize 是单条事件的原始字节上限，避免单行过大。
const chunkSize = 16 << 10

// Event 是录制文件中的一条事件。
type Event struct {
	Seq  int64     `json:"seq"`
	At   time.Time `json:"at"`
	Dir  string    `json:"dir"`
	Data []byte    `json:"data,omitempty"`
	Note string    `json:"note,omitempty"`
}

// Summary 是会话结束后的落盘摘要。
type Summary struct {
	ID        uuid.UUID
	Path      string
	Channel   string
	StartedAt time.Time
	EndedAt   time.Time
	Bytes     int64
	Events    int64
	SHA256    string
}

// Session 是一个正在录制的会话。
type Session struct {
	mu        sync.Mutex
	id        uuid.UUID
	path      string
	channel   string
	file      *os.File
	writer    *bufio.Writer
	hasher    hash.Hash
	startedAt time.Time
	bytes     int64
	events    int64
	seq       int64
	closed    bool
	summary   Summary
}

// Open 创建会话录制文件。文件按实例分目录，权限 0600，仅本机平台进程可读。
func Open(baseDir string, instanceID uuid.UUID, channel string) (*Session, error) {
	if channel != ChannelBrowserTerminal && channel != ChannelJumpbox {
		return nil, fmt.Errorf("不支持的录制通道: %s", channel)
	}
	dir := filepath.Join(baseDir, instanceID.String())
	if err := os.MkdirAll(dir, 0o750); err != nil {
		return nil, fmt.Errorf("创建录制目录失败: %w", err)
	}
	id := uuid.New()
	name := time.Now().UTC().Format("20060102T150405.000000000") + "-" + sanitize(channel) + "-" + id.String()[:8] + ".ndjson"
	path := filepath.Join(dir, name)
	file, err := os.OpenFile(path, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0o600)
	if err != nil {
		return nil, fmt.Errorf("创建录制文件失败: %w", err)
	}
	hasher := sha256.New()
	return &Session{
		id: id, path: path, channel: channel,
		file: file, writer: bufio.NewWriterSize(io.MultiWriter(file, hasher), 32<<10),
		hasher: hasher, startedAt: time.Now().UTC(),
	}, nil
}

// ID 返回录制 ID。
func (s *Session) ID() uuid.UUID { return s.id }

// Path 返回录制文件路径。
func (s *Session) Path() string { return s.path }

// StartedAt 返回会话开始时间。
func (s *Session) StartedAt() time.Time { return s.startedAt }

// Record 写入一段原始字节或控制事件。空输入会被忽略。
func (s *Session) Record(dir string, payload []byte, note string) error {
	if dir != DirIn && dir != DirOut && dir != DirControl {
		return fmt.Errorf("不支持的录制方向: %s", dir)
	}
	if len(payload) == 0 && note == "" {
		return nil
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.closed {
		return errors.New("录制会话已关闭")
	}
	if len(payload) == 0 {
		return s.writeEvent(Event{At: time.Now().UTC(), Dir: dir, Note: note})
	}
	for offset := 0; offset < len(payload); offset += chunkSize {
		end := offset + chunkSize
		if end > len(payload) {
			end = len(payload)
		}
		if err := s.writeEvent(Event{At: time.Now().UTC(), Dir: dir, Data: payload[offset:end]}); err != nil {
			return err
		}
	}
	return nil
}

func (s *Session) writeEvent(event Event) error {
	s.seq++
	event.Seq = s.seq
	raw, err := json.Marshal(event)
	if err != nil {
		return err
	}
	if _, err := s.writer.Write(raw); err != nil {
		return err
	}
	if err := s.writer.WriteByte('\n'); err != nil {
		return err
	}
	s.events++
	s.bytes += int64(len(event.Data))
	return nil
}

// Close 刷盘并返回摘要；重复调用返回同一次结果。
func (s *Session) Close() (Summary, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.closed {
		return s.summary, nil
	}
	s.closed = true
	endedAt := time.Now().UTC()
	if err := s.writer.Flush(); err != nil {
		_ = s.file.Close()
		return Summary{}, fmt.Errorf("刷新录制文件失败: %w", err)
	}
	if err := s.file.Sync(); err != nil {
		_ = s.file.Close()
		return Summary{}, fmt.Errorf("同步录制文件失败: %w", err)
	}
	if err := s.file.Close(); err != nil {
		return Summary{}, fmt.Errorf("关闭录制文件失败: %w", err)
	}
	s.summary = Summary{
		ID: s.id, Path: s.path, Channel: s.channel, StartedAt: s.startedAt, EndedAt: endedAt,
		Bytes: s.bytes, Events: s.events, SHA256: hex.EncodeToString(s.hasher.Sum(nil)),
	}
	return s.summary, nil
}

// ReadEvents 读取录制事件，按时间窗（含边界）与序号过滤，最多返回 limit 条。
func ReadEvents(path string, from, to *time.Time, afterSeq int64, limit int) ([]Event, error) {
	if limit <= 0 || limit > 5000 {
		limit = 500
	}
	file, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	defer func() { _ = file.Close() }()

	reader := bufio.NewReaderSize(file, 64<<10)
	events := make([]Event, 0, limit)
	for {
		line, readErr := reader.ReadBytes('\n')
		if len(line) > 0 {
			trimmed := strings.TrimSpace(string(line))
			if trimmed != "" {
				var event Event
				if err := json.Unmarshal([]byte(trimmed), &event); err != nil {
					return nil, fmt.Errorf("解析录制事件失败: %w", err)
				}
				if event.Seq > afterSeq && inWindow(event.At, from, to) {
					events = append(events, event)
					if len(events) >= limit {
						return events, nil
					}
				}
			}
		}
		if readErr != nil {
			if errors.Is(readErr, io.EOF) {
				return events, nil
			}
			return nil, readErr
		}
	}
}

func inWindow(at time.Time, from, to *time.Time) bool {
	if from != nil && at.Before(*from) {
		return false
	}
	if to != nil && at.After(*to) {
		return false
	}
	return true
}

func sanitize(value string) string {
	var b strings.Builder
	for _, r := range value {
		if (r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z') || (r >= '0' && r <= '9') || r == '-' || r == '_' {
			b.WriteRune(r)
		}
	}
	if b.Len() == 0 {
		return "session"
	}
	return b.String()
}
