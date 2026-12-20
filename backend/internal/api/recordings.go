package api

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"os"
	"sort"
	"time"

	"github.com/google/uuid"

	"github.com/YINHN/HAOYU-SECURITY-LAB/backend/internal/auth"
	"github.com/YINHN/HAOYU-SECURITY-LAB/backend/internal/httpx"
	"github.com/YINHN/HAOYU-SECURITY-LAB/backend/internal/instance"
	"github.com/YINHN/HAOYU-SECURITY-LAB/backend/internal/recording"
	"github.com/YINHN/HAOYU-SECURITY-LAB/backend/internal/store"
)

// activeRecording 是一次进行中的录制：文件句柄 + 索引行 + 实例快照。
type activeRecording struct {
	session   *recording.Session
	row       *store.SessionRecording
	item      *store.Instance
	principal auth.Principal
}

// startRecording 创建录制文件并写入索引。录制不可用时返回错误，调用方应拒绝建立会话。
func (a *API) startRecording(ctx context.Context, principal auth.Principal, item *store.Instance, channel string) (*activeRecording, error) {
	session, err := recording.Open(a.cfg.Storage.RecordingDir, item.ID, channel)
	if err != nil {
		return nil, httpx.Wrap(httpx.CodeInternal, err, nil)
	}
	row := &store.SessionRecording{
		ID: session.ID(), InstanceID: item.ID, Channel: channel,
		ActorID: &principal.UserID, ActorName: principal.Username,
		StoragePath: session.Path(), StartedAt: session.StartedAt(),
	}
	if err := a.db.CreateSessionRecording(ctx, row); err != nil {
		summary, _ := session.Close()
		_ = removeFile(summary.Path)
		return nil, err
	}
	return &activeRecording{session: session, row: row, item: item, principal: principal}, nil
}

// finishRecording 封存录制并写索引、过程记录与审计元数据（不记录任何录制内容）。
func (a *API) finishRecording(ctx context.Context, rec *activeRecording) {
	summary, err := rec.session.Close()
	if err != nil {
		a.log.Warn("close recording failed", "instance", rec.item.ID, "error", err)
		return
	}
	retainUntil := instance.RetainUntil(rec.item, a.cfg.Recording.Retention.Std())
	if err := a.db.SealSessionRecording(ctx, rec.row.ID, summary.EndedAt, summary.Bytes, summary.Events, summary.SHA256, retainUntil); err != nil {
		a.log.Warn("seal recording failed", "recording", rec.row.ID, "error", err)
	}
	meta := map[string]any{
		"recordingId": rec.row.ID, "channel": rec.row.Channel, "bytes": summary.Bytes,
		"events": summary.Events, "retainUntil": retainUntil,
	}
	_ = a.db.AppendProcessEvent(ctx, &store.ProcessEvent{
		InstanceID: rec.item.ID, ActorID: &rec.principal.UserID, Channel: rec.row.Channel,
		Kind: "recording.sealed", Payload: mustJSONBytes(meta),
	})
	a.auditCtx(ctx, "terminal.recorded", "instance", rec.item.ID.String(), "success", map[string]any{
		"actorId": rec.principal.UserID, "actor": rec.principal.Username,
		"recordingId": rec.row.ID, "channel": rec.row.Channel, "bytes": summary.Bytes,
		"events": summary.Events, "sha256": summary.SHA256, "retainUntil": retainUntil,
	})
}

// recordJumpboxIssuance 将跳板机凭证下发写成一条独立的控制事件录制。
// 跳板机为直连 SSH，平台只能记录凭证下发事件；原始字节录制需接入 SSH 代理后再扩展。
func (a *API) recordJumpboxIssuance(ctx context.Context, principal auth.Principal, item *store.Instance, detail map[string]any) (uuid.UUID, error) {
	rec, err := a.startRecording(ctx, principal, item, recording.ChannelJumpbox)
	if err != nil {
		return uuid.Nil, err
	}
	if err := rec.session.Record(recording.DirControl, nil, mustJSONString(detail)); err != nil {
		a.log.Warn("record jumpbox event failed", "instance", item.ID, "error", err)
	}
	a.finishRecording(ctx, rec)
	return rec.row.ID, nil
}

// handleListRecordings 列出实例的录制索引。
func (a *API) handleListRecordings(w http.ResponseWriter, r *http.Request) {
	principal := a.principal(r)
	id, err := parseUUIDParam(r, "id")
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	item, err := a.instances.Get(r.Context(), principal, id)
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	from, to, err := parseTimeRange(r)
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	items, err := a.db.ListSessionRecordings(r.Context(), item.ID, from, to)
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	a.audit(r, &principal, "recording.list", "instance", id.String(), "success", map[string]any{
		"from": from, "to": to, "total": len(items),
	})
	httpx.Write(w, r, http.StatusOK, map[string]any{"recordings": items, "total": len(items)})
}

// handleRecordingEvents 按录制 ID 回放事件流（原始字节以 base64 输出）。
func (a *API) handleRecordingEvents(w http.ResponseWriter, r *http.Request) {
	principal := a.principal(r)
	id, err := parseUUIDParam(r, "id")
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	recordingID, err := parseUUIDParam(r, "recordingID")
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	item, err := a.instances.Get(r.Context(), principal, id)
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	row, err := a.db.SessionRecordingByID(r.Context(), recordingID)
	if err != nil {
		if errors.Is(err, store.ErrNotFound) {
			httpx.WriteError(w, r, httpx.New(httpx.CodeNotFound, map[string]string{"recordingId": recordingID.String()}))
			return
		}
		httpx.WriteError(w, r, err)
		return
	}
	if row.InstanceID != item.ID {
		httpx.WriteError(w, r, httpx.New(httpx.CodeNotFound, map[string]string{"recordingId": recordingID.String()}))
		return
	}
	from, to, err := parseTimeRange(r)
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	events, err := recording.ReadEvents(row.StoragePath, from, to, int64(queryInt(r, "afterSeq", 0)), queryInt(r, "limit", 500))
	if err != nil {
		httpx.WriteError(w, r, httpx.Wrap(httpx.CodeInternal, err, nil))
		return
	}
	a.audit(r, &principal, "recording.replay", "instance", id.String(), "success", map[string]any{
		"recordingId": recordingID, "channel": row.Channel, "events": len(events), "from": from, "to": to,
	})
	httpx.Write(w, r, http.StatusOK, map[string]any{"recording": row, "events": events, "total": len(events)})
}

type replayEvent struct {
	RecordingID uuid.UUID `json:"recordingId"`
	Channel     string    `json:"channel"`
	recording.Event
}

// handleInstanceReplay 按实例与时间窗合并所有录制，返回按时间排序的事件流。
func (a *API) handleInstanceReplay(w http.ResponseWriter, r *http.Request) {
	principal := a.principal(r)
	id, err := parseUUIDParam(r, "id")
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	item, err := a.instances.Get(r.Context(), principal, id)
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	from, to, err := parseTimeRange(r)
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	channel := r.URL.Query().Get("channel")
	limit := queryInt(r, "limit", 1000)
	if limit <= 0 || limit > 5000 {
		limit = 1000
	}
	recordings, err := a.db.ListSessionRecordings(r.Context(), item.ID, from, to)
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	events := make([]replayEvent, 0, limit)
	// 每次读取都扣减剩余配额：否则每个录制都按 limit 读取，会话数多时会把内存放大到 N×limit。
	remaining := limit
	for i := range recordings {
		if remaining <= 0 {
			break
		}
		if channel != "" && recordings[i].Channel != channel {
			continue
		}
		batch, err := recording.ReadEvents(recordings[i].StoragePath, from, to, 0, remaining)
		if err != nil {
			a.log.Warn("read recording events failed", "recording", recordings[i].ID, "error", err)
			continue
		}
		remaining -= len(batch)
		for _, event := range batch {
			events = append(events, replayEvent{RecordingID: recordings[i].ID, Channel: recordings[i].Channel, Event: event})
		}
	}
	sort.SliceStable(events, func(i, j int) bool {
		if events[i].At.Equal(events[j].At) {
			if events[i].RecordingID == events[j].RecordingID {
				return events[i].Seq < events[j].Seq
			}
			return events[i].RecordingID.String() < events[j].RecordingID.String()
		}
		return events[i].At.Before(events[j].At)
	})
	if len(events) > limit {
		events = events[:limit]
	}
	a.audit(r, &principal, "recording.replay", "instance", id.String(), "success", map[string]any{
		"channel": channel, "sessions": len(recordings), "events": len(events), "from": from, "to": to,
	})
	httpx.Write(w, r, http.StatusOK, map[string]any{
		"instanceId": item.ID, "recordings": recordings, "events": events, "total": len(events),
	})
}

// parseTimeRange 解析 from/to（RFC3339），并校验先后顺序。
func parseTimeRange(r *http.Request) (*time.Time, *time.Time, error) {
	parse := func(name string) (*time.Time, error) {
		raw := r.URL.Query().Get(name)
		if raw == "" {
			return nil, nil
		}
		parsed, err := time.Parse(time.RFC3339, raw)
		if err != nil {
			return nil, httpx.Newf(httpx.CodeValidation, "%s 不是合法的 RFC3339 时间", name)
		}
		return &parsed, nil
	}
	from, err := parse("from")
	if err != nil {
		return nil, nil, err
	}
	to, err := parse("to")
	if err != nil {
		return nil, nil, err
	}
	if from != nil && to != nil && to.Before(*from) {
		return nil, nil, httpx.Newf(httpx.CodeValidation, "to 必须晚于 from")
	}
	return from, to, nil
}

// mustJSONString 将元数据序列化为 JSON 文本，用于录制控制事件（不包含任何凭据）。
func mustJSONString(value any) string {
	raw, err := json.Marshal(value)
	if err != nil {
		return "{}"
	}
	return string(raw)
}

func removeFile(path string) error {
	if path == "" {
		return nil
	}
	if err := os.Remove(path); err != nil && !errors.Is(err, os.ErrNotExist) {
		return err
	}
	return nil
}
