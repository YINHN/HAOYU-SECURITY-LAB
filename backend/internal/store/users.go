package store

import (
	"context"
	"errors"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

// userAdminLock 串行化管理员角色/状态变更，避免并发操作把启用管理员降为零。
const userAdminLock int64 = 732_302

const userColumns = `id, username, display_name, role, password_hash, status, auth_version, created_at, updated_at, last_login_at`

func scanUser(row pgx.Row) (*User, error) {
	var u User
	if err := row.Scan(&u.ID, &u.Username, &u.DisplayName, &u.Role, &u.PasswordHash, &u.Status, &u.AuthVersion, &u.CreatedAt, &u.UpdatedAt, &u.LastLoginAt); err != nil {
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

// UserFilter 是用户列表查询条件。
type UserFilter struct {
	Search   string
	Role     string
	Page     int
	PageSize int
}

// ListUsersPage 按搜索词、角色分页查询用户。
func (db *DB) ListUsersPage(ctx context.Context, filter UserFilter) ([]User, int, error) {
	search := strings.TrimSpace(filter.Search)
	role := strings.TrimSpace(filter.Role)
	if filter.Page < 1 {
		filter.Page = 1
	}
	if filter.PageSize < 1 || filter.PageSize > 100 {
		filter.PageSize = 20
	}
	const where = `WHERE ($1 = '' OR username ILIKE '%' || $1 || '%' OR display_name ILIKE '%' || $1 || '%')
		AND ($2 = '' OR role = $2)`
	var total int
	if err := db.pool.QueryRow(ctx, `SELECT count(*) FROM users `+where, search, role).Scan(&total); err != nil {
		return nil, 0, err
	}
	rows, err := db.pool.Query(ctx, `SELECT `+userColumns+` FROM users `+where+`
		ORDER BY created_at DESC, username LIMIT $3 OFFSET $4`,
		search, role, filter.PageSize, (filter.Page-1)*filter.PageSize)
	if err != nil {
		return nil, 0, err
	}
	defer rows.Close()
	users := make([]User, 0, filter.PageSize)
	for rows.Next() {
		user, err := scanUser(rows)
		if err != nil {
			return nil, 0, err
		}
		users = append(users, *user)
	}
	return users, total, rows.Err()
}

// ListParticipants 返回全部启用账户，供演练/授权参与人选择器使用。
// 不再按角色收窄：管理员、审计员同样可能被加入参与人清单，列表为空通常意味着数据缺失而非角色不匹配。
func (db *DB) ListParticipants(ctx context.Context, search string) ([]User, error) {
	search = strings.TrimSpace(search)
	pattern := "%" + escapeLike(search) + "%"
	rows, err := db.pool.Query(ctx, `SELECT `+userColumns+` FROM users
		WHERE status = 'active'
		  AND ($1 = '' OR username ILIKE $2 ESCAPE '\' OR display_name ILIKE $2 ESCAPE '\')
		ORDER BY CASE role WHEN 'trainee' THEN 0 WHEN 'commander' THEN 1 WHEN 'observer' THEN 2
			WHEN 'auditor' THEN 3 ELSE 4 END, username
		LIMIT 500`, search, pattern)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	users := make([]User, 0, 32)
	for rows.Next() {
		user, err := scanUser(rows)
		if err != nil {
			return nil, err
		}
		users = append(users, *user)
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

// UpdateUserRole 修改角色；降级最后一名启用管理员会被拒绝，变更后撤销该用户刷新令牌。
func (db *DB) UpdateUserRole(ctx context.Context, id uuid.UUID, role string) (*User, error) {
	var updated *User
	err := db.InTx(ctx, func(tx pgx.Tx) error {
		if _, err := tx.Exec(ctx, `SELECT pg_advisory_xact_lock($1)`, userAdminLock); err != nil {
			return err
		}
		current, err := scanUser(tx.QueryRow(ctx, `SELECT `+userColumns+` FROM users WHERE id = $1 FOR UPDATE`, id))
		if err != nil {
			return err
		}
		if current.Role == role {
			updated = current
			return nil
		}
		if current.Role == "admin" && current.Status == "active" && role != "admin" {
			var others int
			if err := tx.QueryRow(ctx, `SELECT count(*) FROM users
				WHERE role = 'admin' AND status = 'active' AND id <> $1`, id).Scan(&others); err != nil {
				return err
			}
			if others == 0 {
				return ErrConflict
			}
		}
		if _, err := tx.Exec(ctx, `UPDATE users SET role = $2, auth_version = auth_version + 1, updated_at = now() WHERE id = $1`, id, role); err != nil {
			return err
		}
		if _, err := tx.Exec(ctx, `UPDATE refresh_tokens SET revoked_at = now()
			WHERE user_id = $1 AND revoked_at IS NULL`, id); err != nil {
			return err
		}
		updated, err = scanUser(tx.QueryRow(ctx, `SELECT `+userColumns+` FROM users WHERE id = $1`, id))
		return err
	})
	if err != nil {
		return nil, err
	}
	return updated, nil
}

// UpdateUserStatus 启用/禁用账户；禁用最后一名启用管理员会被拒绝，禁用后撤销刷新令牌。
func (db *DB) UpdateUserStatus(ctx context.Context, id uuid.UUID, status string) (*User, error) {
	var updated *User
	err := db.InTx(ctx, func(tx pgx.Tx) error {
		if _, err := tx.Exec(ctx, `SELECT pg_advisory_xact_lock($1)`, userAdminLock); err != nil {
			return err
		}
		current, err := scanUser(tx.QueryRow(ctx, `SELECT `+userColumns+` FROM users WHERE id = $1 FOR UPDATE`, id))
		if err != nil {
			return err
		}
		if current.Status == status {
			updated = current
			return nil
		}
		if status == "disabled" && current.Role == "admin" && current.Status == "active" {
			var others int
			if err := tx.QueryRow(ctx, `SELECT count(*) FROM users
				WHERE role = 'admin' AND status = 'active' AND id <> $1`, id).Scan(&others); err != nil {
				return err
			}
			if others == 0 {
				return ErrConflict
			}
		}
		if _, err := tx.Exec(ctx, `UPDATE users SET status = $2, auth_version = auth_version + 1, updated_at = now() WHERE id = $1`, id, status); err != nil {
			return err
		}
		if status == "disabled" {
			if _, err := tx.Exec(ctx, `UPDATE refresh_tokens SET revoked_at = now()
				WHERE user_id = $1 AND revoked_at IS NULL`, id); err != nil {
				return err
			}
		}
		updated, err = scanUser(tx.QueryRow(ctx, `SELECT `+userColumns+` FROM users WHERE id = $1`, id))
		return err
	})
	if err != nil {
		return nil, err
	}
	return updated, nil
}

// CreateRefreshToken 保存刷新令牌哈希。
func (db *DB) CreateRefreshToken(ctx context.Context, id, userID uuid.UUID, tokenHash string, expiresAt time.Time, userAgent, clientIP string) error {
	_, err := db.pool.Exec(ctx, `INSERT INTO refresh_tokens (id, user_id, token_hash, expires_at, user_agent, client_ip)
		VALUES ($1, $2, $3, $4, $5, $6)`, id, userID, tokenHash, expiresAt, userAgent, clientIP)
	return err
}

// RotateRefreshToken 校验并撤销旧令牌，返回对应用户。
// 撤销与校验在同一条 UPDATE 中完成，避免并发重放同一刷新令牌时两次都通过校验。
func (db *DB) RotateRefreshToken(ctx context.Context, tokenHash string) (*User, error) {
	var userID uuid.UUID
	err := db.pool.QueryRow(ctx, `UPDATE refresh_tokens SET revoked_at = now()
		WHERE token_hash = $1 AND revoked_at IS NULL AND expires_at > now()
		RETURNING user_id`, tokenHash).Scan(&userID)
	if err != nil {
		if !errors.Is(err, pgx.ErrNoRows) {
			return nil, err
		}
		// 未命中时区分「已撤销/已过期」与「不存在」，但两种情况都不再签发新令牌。
		var exists bool
		if scanErr := db.pool.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM refresh_tokens WHERE token_hash = $1)`, tokenHash).Scan(&exists); scanErr != nil {
			return nil, scanErr
		}
		if exists {
			return nil, ErrTokenRevoked
		}
		return nil, ErrNotFound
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
	tag, err := db.pool.Exec(ctx, `UPDATE users SET password_hash = $2, auth_version = auth_version + 1, updated_at = now() WHERE id = $1`, id, passwordHash)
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
