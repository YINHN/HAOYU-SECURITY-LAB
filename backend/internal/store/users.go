package store

import (
	"context"
	"errors"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

const userColumns = `id, username, display_name, role, password_hash, status, created_at, updated_at, last_login_at`

func scanUser(row pgx.Row) (*User, error) {
	var u User
	if err := row.Scan(&u.ID, &u.Username, &u.DisplayName, &u.Role, &u.PasswordHash, &u.Status, &u.CreatedAt, &u.UpdatedAt, &u.LastLoginAt); err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, ErrNotFound
		}
		return nil, err
	}
	return &u, nil
}

// CreateUser 插入用户。
func (db *DB) CreateUser(ctx context.Context, u *User) error {
	if u.ID == uuid.Nil {
		u.ID = uuid.New()
	}
	_, err := db.pool.Exec(ctx, `INSERT INTO users (id, username, display_name, role, password_hash, status)
		VALUES ($1, $2, $3, $4, $5, COALESCE(NULLIF($6, ''), 'active'))`,
		u.ID, u.Username, u.DisplayName, u.Role, u.PasswordHash, u.Status)
	return err
}

// UserByUsername 按用户名查询。
func (db *DB) UserByUsername(ctx context.Context, username string) (*User, error) {
	return scanUser(db.pool.QueryRow(ctx, `SELECT `+userColumns+` FROM users WHERE username = $1`, username))
}

// UserByID 按 ID 查询。
func (db *DB) UserByID(ctx context.Context, id uuid.UUID) (*User, error) {
	return scanUser(db.pool.QueryRow(ctx, `SELECT `+userColumns+` FROM users WHERE id = $1`, id))
}

// ListUsers 列出用户，供管理员查看。
func (db *DB) ListUsers(ctx context.Context) ([]User, error) {
	rows, err := db.pool.Query(ctx, `SELECT `+userColumns+` FROM users ORDER BY created_at`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	users := make([]User, 0, 16)
	for rows.Next() {
		u, err := scanUser(rows)
		if err != nil {
			return nil, err
		}
		users = append(users, *u)
	}
	return users, rows.Err()
}

// CountUsers 返回用户总数，用于首次启动引导管理员。
func (db *DB) CountUsers(ctx context.Context) (int, error) {
	var count int
	err := db.pool.QueryRow(ctx, `SELECT count(*) FROM users`).Scan(&count)
	return count, err
}

// UsersByIDs 批量查询用户，用于授权书参与人展示。
func (db *DB) UsersByIDs(ctx context.Context, ids []uuid.UUID) ([]User, error) {
	if len(ids) == 0 {
		return []User{}, nil
	}
	rows, err := db.pool.Query(ctx, `SELECT `+userColumns+` FROM users WHERE id = ANY($1) ORDER BY username`, ids)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	users := make([]User, 0, len(ids))
	for rows.Next() {
		user, err := scanUser(rows)
		if err != nil {
			return nil, err
		}
		users = append(users, *user)
	}
	return users, rows.Err()
}

// TouchLogin 记录最近登录时间。
func (db *DB) TouchLogin(ctx context.Context, id uuid.UUID) error {
	_, err := db.pool.Exec(ctx, `UPDATE users SET last_login_at = now(), updated_at = now() WHERE id = $1`, id)
	return err
}

// CreateRefreshToken 保存刷新令牌哈希。
func (db *DB) CreateRefreshToken(ctx context.Context, id, userID uuid.UUID, tokenHash string, expiresAt time.Time, userAgent, clientIP string) error {
	_, err := db.pool.Exec(ctx, `INSERT INTO refresh_tokens (id, user_id, token_hash, expires_at, user_agent, client_ip)
		VALUES ($1, $2, $3, $4, $5, $6)`, id, userID, tokenHash, expiresAt, userAgent, clientIP)
	return err
}

// RotateRefreshToken 校验并撤销旧令牌，返回对应用户。
func (db *DB) RotateRefreshToken(ctx context.Context, tokenHash string) (*User, error) {
	var userID uuid.UUID
	var revokedAt *time.Time
	err := db.pool.QueryRow(ctx, `SELECT user_id, revoked_at FROM refresh_tokens
		WHERE token_hash = $1 AND expires_at > now()`, tokenHash).Scan(&userID, &revokedAt)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, ErrNotFound
		}
		return nil, err
	}
	if revokedAt != nil {
		return nil, ErrTokenRevoked
	}
	if _, err := db.pool.Exec(ctx, `UPDATE refresh_tokens SET revoked_at = now() WHERE token_hash = $1`, tokenHash); err != nil {
		return nil, err
	}
	user, err := db.UserByID(ctx, userID)
	if err != nil {
		return nil, err
	}
	if user.Status != "active" {
		return nil, ErrUserDisabled
	}
	return user, nil
}

// UpdatePassword 更新用户口令哈希。
func (db *DB) UpdatePassword(ctx context.Context, id uuid.UUID, passwordHash string) error {
	tag, err := db.pool.Exec(ctx, `UPDATE users SET password_hash = $2, updated_at = now() WHERE id = $1`, id, passwordHash)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return ErrNotFound
	}
	return nil
}

// RevokeUserRefreshTokens 撤销某用户全部未撤销的刷新令牌（改密后其它会话需重新登录）。
func (db *DB) RevokeUserRefreshTokens(ctx context.Context, userID uuid.UUID) error {
	_, err := db.pool.Exec(ctx,
		`UPDATE refresh_tokens SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL`, userID)
	return err
}

// RevokeRefreshToken 撤销刷新令牌（登出）。
func (db *DB) RevokeRefreshToken(ctx context.Context, tokenHash string) error {
	tag, err := db.pool.Exec(ctx, `UPDATE refresh_tokens SET revoked_at = now() WHERE token_hash = $1 AND revoked_at IS NULL`, tokenHash)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return ErrTokenRevoked
	}
	return nil
}

// 仓储层错误。
var (
	ErrNotFound     = errors.New("store: not found")
	ErrTokenRevoked = errors.New("store: refresh token revoked")
	ErrUserDisabled = errors.New("store: user disabled")
	ErrConflict     = errors.New("store: conflict")
)
