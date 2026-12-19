package auth

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/redis/go-redis/v9"

	"github.com/YINHN/HAOYU-SECURITY-LAB/backend/internal/config"
	"github.com/YINHN/HAOYU-SECURITY-LAB/backend/internal/httpx"
	"github.com/YINHN/HAOYU-SECURITY-LAB/backend/internal/store"
)

// Service 提供登录、令牌轮换与鉴权中间件的依赖。
type Service struct {
	db      *store.DB
	redis   *redis.Client
	cfg     config.AuthConfig
	log     *slog.Logger
}

// NewService 构造鉴权服务。
func NewService(db *store.DB, rdb *redis.Client, cfg config.AuthConfig, logger *slog.Logger) *Service {
	return &Service{db: db, redis: rdb, cfg: cfg, log: logger}
}

// UserStore 暴露仓储，供 API 层查询用户资料。
func (s *Service) UserStore() *store.DB { return s.db }

// Login 校验口令并签发令牌对。
func (s *Service) Login(ctx context.Context, username, password, userAgent, clientIP string) (*TokenPair, *store.User, error) {
	username = strings.TrimSpace(username)
	if username == "" || password == "" {
		return nil, nil, httpx.New(httpx.CodeValidation, map[string]string{"field": "username/password"})
	}
	if err := s.checkLoginRate(ctx, username, clientIP); err != nil {
		return nil, nil, err
	}

	user, err := s.db.UserByUsername(ctx, username)
	if err != nil {
		if errors.Is(err, store.ErrNotFound) {
			// 统一错误信息，避免用户名枚举。
			return nil, nil, httpx.New(httpx.CodeAuthInvalid, nil)
		}
		return nil, nil, err
	}
	if !VerifyPassword(password, user.PasswordHash) {
		return nil, nil, httpx.New(httpx.CodeAuthInvalid, nil)
	}
	if user.Status != "active" {
		return nil, nil, httpx.New(httpx.CodeAuthUserDisabled, nil)
	}

	pair, err := s.issuePair(ctx, user, userAgent, clientIP)
	if err != nil {
		return nil, nil, err
	}
	if err := s.db.TouchLogin(ctx, user.ID); err != nil {
		s.log.Warn("touch login failed", "error", err)
	}
	return pair, user, nil
}

// Refresh 轮换刷新令牌，旧的立即失效。
func (s *Service) Refresh(ctx context.Context, refreshToken, userAgent, clientIP string) (*TokenPair, error) {
	if refreshToken == "" {
		return nil, httpx.New(httpx.CodeAuthRequired, nil)
	}
	user, err := s.db.RotateRefreshToken(ctx, HashToken(refreshToken))
	if err != nil {
		switch {
		case errors.Is(err, store.ErrTokenRevoked), errors.Is(err, store.ErrNotFound):
			return nil, httpx.New(httpx.CodeAuthExpired, nil)
		case errors.Is(err, store.ErrUserDisabled):
			return nil, httpx.New(httpx.CodeAuthUserDisabled, nil)
		}
		return nil, err
	}
	return s.issuePair(ctx, user, userAgent, clientIP)
}

// Logout 撤销刷新令牌。
func (s *Service) Logout(ctx context.Context, refreshToken string) error {
	if refreshToken == "" {
		return nil
	}
	if err := s.db.RevokeRefreshToken(ctx, HashToken(refreshToken)); err != nil && !errors.Is(err, store.ErrTokenRevoked) {
		return err
	}
	return nil
}

// EnsureBootstrapAdmin 在空库时创建初始管理员，口令来自环境变量，避免硬编码。
func (s *Service) EnsureBootstrapAdmin(ctx context.Context, username, password string) error {
	count, err := s.db.CountUsers(ctx)
	if err != nil {
		return err
	}
	if count > 0 {
		return nil
	}
	if username == "" || password == "" {
		s.log.Warn("数据库为空且未配置引导管理员，请设置 HYSL_BOOTSTRAP_ADMIN_USERNAME/PASSWORD")
		return nil
	}
	hash, err := HashPassword(password)
	if err != nil {
		return fmt.Errorf("引导管理员口令不合规: %w", err)
	}
	user := &store.User{ID: uuid.New(), Username: username, DisplayName: "初始化管理员", Role: store.RoleAdmin, PasswordHash: hash, Status: "active"}
	if err := s.db.CreateUser(ctx, user); err != nil {
		return fmt.Errorf("创建引导管理员失败: %w", err)
	}
	s.log.Info("bootstrap admin created", "username", username)
	return nil
}

func (s *Service) issuePair(ctx context.Context, user *store.User, userAgent, clientIP string) (*TokenPair, error) {
	now := time.Now()
	access, expires, err := s.IssueAccess(user.ID, user.Username, user.DisplayName, Role(user.Role), now)
	if err != nil {
		return nil, err
	}
	refresh, err := NewOpaqueToken(32)
	if err != nil {
		return nil, fmt.Errorf("生成刷新令牌失败: %w", err)
	}
	refreshExpires := now.Add(s.cfg.RefreshTTL.Std())
	if err := s.db.CreateRefreshToken(ctx, uuid.New(), user.ID, HashToken(refresh), refreshExpires, userAgent, clientIP); err != nil {
		return nil, err
	}
	return &TokenPair{
		AccessToken:  access,
		RefreshToken: refresh,
		TokenType:    "Bearer",
		ExpiresIn:    int(time.Until(expires).Seconds()),
	}, nil
}

// checkLoginRate 基于 Redis 的滑动窗口限流，防止口令爆破。
func (s *Service) checkLoginRate(ctx context.Context, username, clientIP string) error {
	if s.redis == nil || s.cfg.LoginLimit <= 0 {
		return nil
	}
	key := fmt.Sprintf("hysl:login:%s:%s", HashToken(username)[:16], clientIP)
	pipe := s.redis.Pipeline()
	countCmd := pipe.Incr(ctx, key)
	pipe.Expire(ctx, key, time.Minute)
	if _, err := pipe.Exec(ctx); err != nil {
		s.log.Warn("login rate limit unavailable", "error", err)
		return nil
	}
	if countCmd.Val() > int64(s.cfg.LoginLimit) {
		return httpx.New(httpx.CodeRateLimited, nil)
	}
	return nil
}

// ResolvePrincipal 按用户 ID 加载最新主体，用于令牌签发后角色变更即时生效的场景。
func (s *Service) ResolvePrincipal(ctx context.Context, userID uuid.UUID) (Principal, error) {
	user, err := s.db.UserByID(ctx, userID)
	if err != nil {
		return Principal{}, err
	}
	if user.Status != "active" {
		return Principal{}, httpx.New(httpx.CodeAuthUserDisabled, nil)
	}
	return Principal{UserID: user.ID, Username: user.Username, DisplayName: user.DisplayName, Role: Role(user.Role)}, nil
}
