package store

import (
	"context"
	"encoding/json"
	"errors"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

const authzColumns = `id, code, title, target_cidrs, window_start, window_end, participants, prohibited_actions, status,
	signer_name, signer_org, signature_hash, signed_by, signed_at, closed_at, created_by, created_at, updated_at`

func scanAuthorization(row pgx.Row) (*Authorization, error) {
	var a Authorization
	var prohibited []byte
	if err := row.Scan(&a.ID, &a.Code, &a.Title, &a.TargetCIDRs, &a.WindowStart, &a.WindowEnd, &a.Participants,
		&prohibited, &a.Status, &a.SignerName, &a.SignerOrg, &a.SignatureHash, &a.SignedBy, &a.SignedAt,
		&a.ClosedAt, &a.CreatedBy, &a.CreatedAt, &a.UpdatedAt); err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, ErrNotFound
		}
		return nil, err
	}
	if len(prohibited) > 0 {
		if err := json.Unmarshal(prohibited, &a.ProhibitedActions); err != nil {
			return nil, err
		}
	}
	return &a, nil
}

// CreateAuthorization 创建授权书草稿。
func (db *DB) CreateAuthorization(ctx context.Context, a *Authorization) error {
	if a.ID == uuid.Nil {
		a.ID = uuid.New()
	}
	prohibited, err := json.Marshal(a.ProhibitedActions)
	if err != nil {
		return err
	}
	_, err = db.pool.Exec(ctx, `INSERT INTO authorizations
		(id, code, title, target_cidrs, window_start, window_end, participants, prohibited_actions, status, created_by)
		VALUES ($1, $2, $3, $4, $5, $6, $7, $8, COALESCE(NULLIF($9, ''), 'draft'), $10)`,
		a.ID, a.Code, a.Title, a.TargetCIDRs, a.WindowStart, a.WindowEnd, a.Participants, prohibited, a.Status, a.CreatedBy)
	return err
}

// AuthorizationByID 按 ID 查询授权书。
func (db *DB) AuthorizationByID(ctx context.Context, id uuid.UUID) (*Authorization, error) {
	return scanAuthorization(db.pool.QueryRow(ctx, `SELECT `+authzColumns+` FROM authorizations WHERE id = $1`, id))
}

// AuthorizationByCode 按编号查询授权书。
func (db *DB) AuthorizationByCode(ctx context.Context, code string) (*Authorization, error) {
	return scanAuthorization(db.pool.QueryRow(ctx, `SELECT `+authzColumns+` FROM authorizations WHERE code = $1`, code))
}

// ListAuthorizations 列出授权书（最新在前）。
func (db *DB) ListAuthorizations(ctx context.Context, limit int) ([]Authorization, error) {
	if limit <= 0 || limit > 500 {
		limit = 100
	}
	rows, err := db.pool.Query(ctx, `SELECT `+authzColumns+` FROM authorizations ORDER BY created_at DESC LIMIT $1`, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	items := make([]Authorization, 0, limit)
	for rows.Next() {
		a, err := scanAuthorization(rows)
		if err != nil {
			return nil, err
		}
		items = append(items, *a)
	}
	return items, rows.Err()
}

// SignAuthorization 签署授权书：仅草稿可签，签署后内容哈希固化，不可续期。
func (db *DB) SignAuthorization(ctx context.Context, id, signerID uuid.UUID, signerName, signerOrg, signatureHash string, now time.Time) error {
	tag, err := db.pool.Exec(ctx, `UPDATE authorizations
		SET status = 'signed', signer_name = $2, signer_org = $3, signature_hash = $4, signed_by = $5, signed_at = now(), updated_at = now()
		WHERE id = $1 AND status = 'draft' AND window_end > $6`, id, signerName, signerOrg, signatureHash, signerID, now)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return ErrConflict
	}
	return nil
}

// RevokeAuthorization 撤销授权书；closed_at 留给实例销毁完成后再写入。
func (db *DB) RevokeAuthorization(ctx context.Context, id uuid.UUID) error {
	tag, err := db.pool.Exec(ctx, `UPDATE authorizations SET status = 'revoked', updated_at = now()
		WHERE id = $1 AND status IN ('draft', 'signed')`, id)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return ErrConflict
	}
	return nil
}

// MarkAuthorizationDestroyed 记录授权关联实例销毁完成；撤销状态保留 revoked，仅写入 closed_at。
func (db *DB) MarkAuthorizationDestroyed(ctx context.Context, id uuid.UUID) error {
	_, err := db.pool.Exec(ctx, `UPDATE authorizations
		SET status = CASE WHEN status = 'revoked' THEN 'revoked' ELSE 'destroyed' END,
			closed_at = now(), updated_at = now()
		WHERE id = $1 AND status IN ('signed', 'expired', 'revoked')`, id)
	return err
}

// ExpireAuthorizations 把已过时间窗的授权书置为 expired，返回受影响条数。
func (db *DB) ExpireAuthorizations(ctx context.Context, now time.Time) (int64, error) {
	// 仅标记过期，closed_at 留空表示尚未完成实例销毁。
	tag, err := db.pool.Exec(ctx, `UPDATE authorizations SET status = 'expired', updated_at = now()
		WHERE status = 'signed' AND window_end <= $1`, now)
	if err != nil {
		return 0, err
	}
	return tag.RowsAffected(), nil
}

// AuthorizationsPendingDestroy 返回已过期或已撤销、但实例销毁尚未完成（closed_at 为空）的授权书。
func (db *DB) AuthorizationsPendingDestroy(ctx context.Context) ([]Authorization, error) {
	rows, err := db.pool.Query(ctx, `SELECT `+authzColumns+` FROM authorizations
		WHERE status IN ('expired', 'revoked') AND closed_at IS NULL ORDER BY updated_at`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	items := make([]Authorization, 0, 8)
	for rows.Next() {
		a, err := scanAuthorization(rows)
		if err != nil {
			return nil, err
		}
		items = append(items, *a)
	}
	return items, rows.Err()
}
