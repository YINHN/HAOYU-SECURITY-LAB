package scene

import (
	"context"
	"encoding/json"
	"fmt"
	"log/slog"
	"sync"
	"sync/atomic"
	"time"
)

// Version 是注册表中不可变的场景版本视图。
type Version struct {
	ID          string            `json:"id"`
	SceneID     string            `json:"sceneId"`
	SceneKey    string            `json:"sceneKey"`
	Semver      string            `json:"semver"`
	SHA256      string            `json:"sha256"`
	State       string            `json:"state"`
	GrayPercent int               `json:"grayPercent"`
	PackagePath string            `json:"-"`
	PublishedAt time.Time         `json:"publishedAt"`
	Manifest    *Manifest         `json:"manifest"`
	Objectives  []ObjectiveRecord `json:"objectives"`
	Targets     []TargetRecord    `json:"targets"`
}

// ObjectiveRecord 是关卡的可校验视图（不含明文 flag）。
type ObjectiveRecord struct {
	ID          string   `json:"id"`
	Key         string   `json:"key"`
	Name        string   `json:"name"`
	Points      int      `json:"points"`
	SkillPoints []string `json:"skillPoints"`
	FlagHash    string   `json:"-"`
}

// TargetRecord 是靶标的运行时视图。
type TargetRecord struct {
	ID           string `json:"id"`
	Key          string `json:"key"`
	Name         string `json:"name"`
	Image        string `json:"image"`
	Scheme       string `json:"scheme"`
	InternalPort int    `json:"internalPort"`
	Network      string `json:"network"`
	Channel      string `json:"channel"`
}

// Entry 是一个场景的线上版本组合。
type Entry struct {
	SceneKey string   `json:"sceneKey"`
	Live     *Version `json:"live,omitempty"`
	Gray     *Version `json:"gray,omitempty"`
}

// Snapshot 是不可变的场景注册表快照。
type Snapshot struct {
	entries  map[string]*Entry
	loadedAt time.Time
}

// Resolve 选出应使用的版本；bucket 由调用方按用户哈希给出，用于灰度分流。
func (s *Snapshot) Resolve(key string, bucket int) (*Version, bool) {
	entry, ok := s.entries[key]
	if !ok || (entry.Live == nil && entry.Gray == nil) {
		return nil, false
	}
	// 尚无正式上架版本时允许灰度版本兜底，避免灰度期无法开局。
	if entry.Live == nil {
		return entry.Gray, true
	}
	if entry.Gray != nil && entry.Gray.GrayPercent > 0 && bucket >= 0 && bucket < entry.Gray.GrayPercent {
		return entry.Gray, true
	}
	return entry.Live, true
}

// Get 返回场景条目。
func (s *Snapshot) Get(key string) (*Entry, bool) {
	entry, ok := s.entries[key]
	return entry, ok
}

// Entries 返回全部条目。
func (s *Snapshot) Entries() []*Entry {
	out := make([]*Entry, 0, len(s.entries))
	for _, entry := range s.entries {
		out = append(out, entry)
	}
	return out
}

// LoadedAt 返回快照构建时间。
func (s *Snapshot) LoadedAt() time.Time { return s.loadedAt }

// Registry 持有最新快照，上架/灰度通过原子替换实现零停机。
type Registry struct {
	snapshot atomic.Pointer[Snapshot]
	source   *Source
	log      *slog.Logger
	mu       sync.Mutex // 串行化 reload，避免并发重复构建

	reloadTotal   atomic.Int64
	reloadFailure atomic.Int64
}

// NewRegistry 创建空注册表。
func NewRegistry(source *Source, logger *slog.Logger) *Registry {
	registry := &Registry{source: source, log: logger}
	registry.snapshot.Store(&Snapshot{entries: map[string]*Entry{}, loadedAt: time.Now()})
	return registry
}

// Snapshot 返回当前快照，调用方只读，禁止修改。
func (r *Registry) Snapshot() *Snapshot { return r.snapshot.Load() }

// Reload 从数据源重建快照；构建成功后才替换，失败保留旧快照（可用性优先）。
func (r *Registry) Reload(ctx context.Context) error {
	r.mu.Lock()
	defer r.mu.Unlock()

	next, err := r.source.Load(ctx)
	if err != nil {
		r.reloadFailure.Add(1)
		return fmt.Errorf("重建场景快照失败: %w", err)
	}
	r.snapshot.Store(next)
	r.reloadTotal.Add(1)
	r.log.Info("scene registry reloaded", "scenes", len(next.entries), "took", time.Since(next.loadedAt).String())
	return nil
}

// StartWatcher 周期性重建快照，兜底多进程/人工改库场景。
func (r *Registry) StartWatcher(ctx context.Context, interval time.Duration) {
	go func() {
		ticker := time.NewTicker(interval)
		defer ticker.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-ticker.C:
				if err := r.Reload(ctx); err != nil {
					r.log.Warn("scene registry reload failed", "error", err)
				}
			}
		}
	}()
}

// Stats 返回注册表运行指标。
func (r *Registry) Stats() map[string]any {
	snapshot := r.Snapshot()
	return map[string]any{
		"scenes":        len(snapshot.entries),
		"loadedAt":      snapshot.loadedAt,
		"reloadTotal":   r.reloadTotal.Load(),
		"reloadFailure": r.reloadFailure.Load(),
	}
}

// Bucket 按用户 ID 计算稳定的灰度桶（0-99）。
func Bucket(userID string) int {
	sum := 0
	for _, c := range []byte(userID) {
		sum = (sum*31 + int(c)) % 100
	}
	return sum
}

// BuildSnapshot 从版本列表构建快照，供 Source 与离线工具复用。
func BuildSnapshot(live map[string][]*Version) *Snapshot {
	entries := make(map[string]*Entry, len(live))
	for key, versions := range live {
		entry := &Entry{SceneKey: key}
		for _, version := range versions {
			switch version.State {
			case "published":
				entry.Live = version
			case "gray":
				entry.Gray = version
			}
		}
		if entry.Live != nil || entry.Gray != nil {
			entries[key] = entry
		}
	}
	return &Snapshot{entries: entries, loadedAt: time.Now()}
}

// ManifestFromJSON 解析数据库中的 manifest 快照，供详情接口回退草稿/试跑版本。
func ManifestFromJSON(raw []byte) (*Manifest, error) {
	return manifestFromJSON(raw)
}

// manifestFromJSON 解析数据库中的 manifest 快照。
func manifestFromJSON(raw []byte) (*Manifest, error) {
	var m Manifest
	if err := json.Unmarshal(raw, &m); err != nil {
		return nil, fmt.Errorf("解析 manifest 快照失败: %w", err)
	}
	m.applyDefaults()
	return &m, nil
}
