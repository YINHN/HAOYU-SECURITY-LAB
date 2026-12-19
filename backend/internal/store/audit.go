package store

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

// auditChainLock 是审计链写入的全局咨询锁 ID，保证多进程下哈希链严格串行。
const auditChainLock int64 = 732_301

// AppendAudit 追加一条审计日志：先取链尾哈希，再计算本条哈希，最后落库。
func (db *DB) AppendAudit(ctx context.Context, in AuditInput) (*AuditEntry, error) {
	if err := in.Validate(); err != nil {
		return nil, err
	}
	detail, err := json.Marshal(in.Detail)
	if err != nil {
		return nil, fmt.Errorf("序列化审计明细失败: %w", err)
	}
	if string(detail) == "null" {
		detail = []byte(`{}`)
	}
	detail = canonicalJSON(detail)
	occurred := time.Now().UTC().Truncate(time.Microsecond)
	entry := &AuditEntry{
		ID:           uuid.New(),
		OccurredAt:   occurred,
		ActorID:      in.ActorID,
		ActorName:    in.ActorName,
		ActorRole:    in.ActorRole,
		Action:       in.Action,
		ResourceType: in.ResourceType,
		ResourceID:   in.ResourceID,
		Result:       in.Result,
		RequestID:    in.RequestID,
		ClientIP:     in.ClientIP,
		UserAgent:    in.UserAgent,
		Detail:       detail,
	}

	err = db.InTx(ctx, func(tx pgx.Tx) error {
		if _, err := tx.Exec(ctx, `SELECT pg_advisory_xact_lock($1)`, auditChainLock); err != nil {
			return err
		}
		var prev string
		if err := tx.QueryRow(ctx, `SELECT hash FROM audit_logs ORDER BY seq DESC LIMIT 1`).Scan(&prev); err != nil {
			if !errors.Is(err, pgx.ErrNoRows) {
				return err
			}
			prev = ""
		}
		entry.PrevHash = prev
		entry.Hash = auditHash(entry)
		return tx.QueryRow(ctx, `INSERT INTO audit_logs
			(id, occurred_at, actor_id, actor_name, actor_role, action, resource_type, resource_id, result,
			 request_id, client_ip, user_agent, detail, prev_hash, hash)
			VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)
			RETURNING seq`,
			entry.ID, entry.OccurredAt, entry.ActorID, entry.ActorName, entry.ActorRole, entry.Action, entry.ResourceType,
			entry.ResourceID, entry.Result, entry.RequestID, entry.ClientIP, entry.UserAgent, entry.Detail, entry.PrevHash, entry.Hash).
			Scan(&entry.Seq)
	})
	if err != nil {
		return nil, err
	}
	return entry, nil
}

// auditHash 计算条目哈希：H(prevHash | 规范化字段 | 规范化明细 JSON)。
// 明细先做键排序与紧凑化，避免 jsonb 存储格式差异导致校验误报。
func auditHash(e *AuditEntry) string {
	parts := []string{
		e.PrevHash,
		e.OccurredAt.UTC().Format(time.RFC3339Nano),
		e.ActorName,
		e.ActorRole,
		e.Action,
		e.ResourceType,
		e.ResourceID,
		e.Result,
		e.RequestID,
		e.ClientIP,
		e.UserAgent,
		string(canonicalJSON(e.Detail)),
	}
	sum := sha256.Sum256([]byte(strings.Join(parts, "\x1f")))
	return hex.EncodeToString(sum[:])
}

// canonicalJSON 将 JSON 规范化为「键有序 + 紧凑」形式；非法输入原样返回。
func canonicalJSON(raw []byte) []byte {
	if len(raw) == 0 {
		return []byte(`{}`)
	}
	decoder := json.NewDecoder(bytes.NewReader(raw))
	decoder.UseNumber()
	var value any
	if err := decoder.Decode(&value); err != nil {
		return raw
	}
	canonical, err := json.Marshal(value)
	if err != nil {
		return raw
	}
	return canonical
}

// AuditFilter 是审计查询条件。
type AuditFilter struct {
	ActorID      *uuid.UUID
	Action       string
	ResourceType string
	ResourceID   string
	Result       string
	From         *time.Time
	To           *time.Time
	Limit        int
	Offset       int
}

const auditColumns = `seq, id, occurred_at, actor_id, actor_name, actor_role, action, resource_type, resource_id,
	result, request_id, client_ip, user_agent, detail, prev_hash, hash`

func scanAudit(row pgx.Row) (*AuditEntry, error) {
	var e AuditEntry
	if err := row.Scan(&e.Seq, &e.ID, &e.OccurredAt, &e.ActorID, &e.ActorName, &e.ActorRole, &e.Action, &e.ResourceType,
		&e.ResourceID, &e.Result, &e.RequestID, &e.ClientIP, &e.UserAgent, &e.Detail, &e.PrevHash, &e.Hash); err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, ErrNotFound
		}
		return nil, err
	}
	return &e, nil
}

// ListAudit 分页查询审计日志，返回当页数据与总数。
func (db *DB) ListAudit(ctx context.Context, f AuditFilter) ([]AuditEntry, int, error) {
	where := make([]string, 0, 8)
	args := make([]any, 0, 8)
	add := func(clause string, value any) {
		args = append(args, value)
		where = append(where, fmt.Sprintf(clause, len(args)))
	}
	if f.ActorID != nil {
		add("actor_id = $%d", *f.ActorID)
	}
	if f.Action != "" {
		add("action = $%d", f.Action)
	}
	if f.ResourceType != "" {
		add("resource_type = $%d", f.ResourceType)
	}
	if f.ResourceID != "" {
		add("resource_id = $%d", f.ResourceID)
	}
	if f.Result != "" {
		add("result = $%d", f.Result)
	}
	if f.From != nil {
		add("occurred_at >= $%d", *f.From)
	}
	if f.To != nil {
		add("occurred_at <= $%d", *f.To)
	}
	clause := ""
	if len(where) > 0 {
		clause = " WHERE " + strings.Join(where, " AND ")
	}

	var total int
	if err := db.pool.QueryRow(ctx, `SELECT count(*) FROM audit_logs`+clause, args...).Scan(&total); err != nil {
		return nil, 0, err
	}

	limit := f.Limit
	if limit <= 0 || limit > 500 {
		limit = 100
	}
	offset := f.Offset
	if offset < 0 {
		offset = 0
	}
	args = append(args, limit, offset)
	query := `SELECT ` + auditColumns + ` FROM audit_logs` + clause + fmt.Sprintf(" ORDER BY seq DESC LIMIT $%d OFFSET $%d", len(args)-1, len(args))
	rows, err := db.pool.Query(ctx, query, args...)
	if err != nil {
		return nil, 0, err
	}
	defer rows.Close()
	items := make([]AuditEntry, 0, limit)
	for rows.Next() {
		e, err := scanAudit(rows)
		if err != nil {
			return nil, 0, err
		}
		items = append(items, *e)
	}
	return items, total, rows.Err()
}

// AuditBySeq 按序号查询单条审计。
func (db *DB) AuditBySeq(ctx context.Context, seq int64) (*AuditEntry, error) {
	return scanAudit(db.pool.QueryRow(ctx, `SELECT `+auditColumns+` FROM audit_logs WHERE seq = $1`, seq))
}

// AuditVerifyResult 是哈希链校验结果。
type AuditVerifyResult struct {
	Checked    int       `json:"checked"`
	Valid      bool      `json:"valid"`
	BrokenSeq  int64     `json:"brokenSeq,omitempty"`
	HeadHash   string    `json:"headHash"`
	VerifiedAt time.Time `json:"verifiedAt"`
}

// VerifyAuditChain 从头重算哈希链，发现断点立即返回。
func (db *DB) VerifyAuditChain(ctx context.Context, limit int) (*AuditVerifyResult, error) {
	if limit <= 0 || limit > 200_000 {
		limit = 200_000
	}
	rows, err := db.pool.Query(ctx, `SELECT `+auditColumns+` FROM audit_logs ORDER BY seq ASC LIMIT $1`, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	result := &AuditVerifyResult{Valid: true, VerifiedAt: time.Now().UTC()}
	prev := ""
	for rows.Next() {
		entry, err := scanAudit(rows)
		if err != nil {
			return nil, err
		}
		result.Checked++
		if entry.PrevHash != prev || auditHash(entry) != entry.Hash {
			result.Valid = false
			result.BrokenSeq = entry.Seq
			result.HeadHash = entry.Hash
			return result, nil
		}
		prev = entry.Hash
		result.HeadHash = entry.Hash
	}
	return result, rows.Err()
}
