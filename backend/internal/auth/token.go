package auth

import (
	"errors"
	"fmt"
	"time"

	"github.com/golang-jwt/jwt/v5"
	"github.com/google/uuid"

	"github.com/YINHN/HAOYU-SECURITY-LAB/backend/internal/httpx"
)

// TokenTTL 定义访问令牌有效期。
type TokenTTL time.Duration

// claims 是访问令牌载荷，仅放鉴权必需信息，不放敏感数据。
type claims struct {
	Role        string `json:"role"`
	Name        string `json:"name"`
	Username    string `json:"username"`
	AuthVersion int    `json:"ver"`
	jwt.RegisteredClaims
}

// TokenPair 是登录后返回的令牌对。
type TokenPair struct {
	AccessToken  string `json:"accessToken"`
	RefreshToken string `json:"refreshToken"`
	TokenType    string `json:"tokenType"`
	ExpiresIn    int    `json:"expiresIn"`
}

// IssueAccess 签发访问令牌。
func (s *Service) IssueAccess(userID uuid.UUID, username, displayName string, role Role, authVersion int, now time.Time) (string, time.Time, error) {
	expires := now.Add(s.cfg.AccessTTL.Std())
	payload := claims{
		Role:        string(role),
		Name:        displayName,
		Username:    username,
		AuthVersion: authVersion,
		RegisteredClaims: jwt.RegisteredClaims{
			Issuer:    s.cfg.Issuer,
			Subject:   userID.String(),
			ID:        uuid.NewString(),
			IssuedAt:  jwt.NewNumericDate(now),
			NotBefore: jwt.NewNumericDate(now.Add(-5 * time.Second)),
			ExpiresAt: jwt.NewNumericDate(expires),
		},
	}
	token := jwt.NewWithClaims(jwt.SigningMethodHS256, payload)
	signed, err := token.SignedString([]byte(s.cfg.JWTSecret))
	if err != nil {
		return "", time.Time{}, fmt.Errorf("签发访问令牌失败: %w", err)
	}
	return signed, expires, nil
}

// ParseAccess 校验访问令牌并返回主体。
func (s *Service) ParseAccess(raw string) (Principal, error) {
	parsed, err := jwt.ParseWithClaims(raw, &claims{}, func(t *jwt.Token) (any, error) {
		if _, ok := t.Method.(*jwt.SigningMethodHMAC); !ok {
			return nil, fmt.Errorf("不支持的签名算法: %v", t.Header["alg"])
		}
		return []byte(s.cfg.JWTSecret), nil
	}, jwt.WithIssuer(s.cfg.Issuer), jwt.WithValidMethods([]string{"HS256"}), jwt.WithLeeway(30*time.Second))
	if err != nil {
		if errors.Is(err, jwt.ErrTokenExpired) {
			return Principal{}, httpx.New(httpx.CodeAuthExpired, nil)
		}
		return Principal{}, httpx.Wrap(httpx.CodeAuthInvalid, err, nil)
	}
	payload, ok := parsed.Claims.(*claims)
	if !ok || !parsed.Valid {
		return Principal{}, httpx.New(httpx.CodeAuthInvalid, nil)
	}
	userID, err := uuid.Parse(payload.Subject)
	if err != nil {
		return Principal{}, httpx.New(httpx.CodeAuthInvalid, nil)
	}
	role := Role(payload.Role)
	if !role.Valid() {
		return Principal{}, httpx.New(httpx.CodeAuthInvalid, nil)
	}
	return Principal{
		UserID: userID, Username: payload.Username, DisplayName: payload.Name,
		Role: role, AuthVersion: payload.AuthVersion,
	}, nil
}
