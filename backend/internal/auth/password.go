package auth

import (
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"fmt"
	"strconv"
	"strings"

	"golang.org/x/crypto/argon2"
)

// argon2 参数：内存 64 MiB、3 轮、2 线程，符合 OWASP 建议。
const (
	argonMemory  = 64 * 1024
	argonTime    = 3
	argonThreads = 2
	argonKeyLen  = 32
	argonSaltLen = 16
)

// HashPassword 使用 Argon2id 生成口令哈希，格式 PHC 字符串。
func HashPassword(password string) (string, error) {
	if len(password) < 10 {
		return "", errors.New("口令长度至少 10 位")
	}
	salt := make([]byte, argonSaltLen)
	if _, err := rand.Read(salt); err != nil {
		return "", fmt.Errorf("生成盐失败: %w", err)
	}
	key := argon2.IDKey([]byte(password), salt, argonTime, argonMemory, argonThreads, argonKeyLen)
	return fmt.Sprintf("$argon2id$v=%d$m=%d,t=%d,p=%d$%s$%s",
		argon2.Version, argonMemory, argonTime, argonThreads,
		base64.RawStdEncoding.EncodeToString(salt),
		base64.RawStdEncoding.EncodeToString(key)), nil
}

// VerifyPassword 校验口令，比较过程为常量时间。
func VerifyPassword(password, encoded string) bool {
	parts := strings.Split(encoded, "$")
	if len(parts) != 6 || parts[1] != "argon2id" {
		return false
	}
	var version int
	if _, err := fmt.Sscanf(parts[2], "v=%d", &version); err != nil || version != argon2.Version {
		return false
	}
	var memory uint32
	var timeCost uint32
	var threads uint8
	if _, err := fmt.Sscanf(parts[3], "m=%d,t=%d,p=%d", &memory, &timeCost, &threads); err != nil {
		return false
	}
	salt, err := base64.RawStdEncoding.DecodeString(parts[4])
	if err != nil {
		return false
	}
	want, err := base64.RawStdEncoding.DecodeString(parts[5])
	if err != nil {
		return false
	}
	got := argon2.IDKey([]byte(password), salt, timeCost, memory, threads, uint32(len(want)))
	return subtle.ConstantTimeCompare(got, want) == 1
}

// NewOpaqueToken 生成随机不透明令牌（刷新令牌、终端票据）。
func NewOpaqueToken(bytesLen int) (string, error) {
	buf := make([]byte, bytesLen)
	if _, err := rand.Read(buf); err != nil {
		return "", err
	}
	return base64.RawURLEncoding.EncodeToString(buf), nil
}

// HashToken 计算令牌的 SHA-256，落库只保存哈希。
func HashToken(token string) string {
	sum := sha256.Sum256([]byte(token))
	return hex.EncodeToString(sum[:])
}

// HashFlag 计算关卡答案的哈希，用于比对而不保存明文。
func HashFlag(salt, value string) string {
	sum := sha256.Sum256([]byte(salt + "\x1f" + value))
	return hex.EncodeToString(sum[:])
}

// ParseArgonParams 从哈希串中读出内存参数，用于运维排查。
func ParseArgonParams(encoded string) (memory uint32, timeCost uint32, threads uint8, err error) {
	parts := strings.Split(encoded, "$")
	if len(parts) != 6 {
		return 0, 0, 0, errors.New("非法的口令哈希格式")
	}
	fields := strings.Split(parts[3], ",")
	if len(fields) != 3 {
		return 0, 0, 0, errors.New("非法的 Argon2 参数")
	}
	mem, err := strconv.Atoi(strings.TrimPrefix(fields[0], "m="))
	if err != nil {
		return 0, 0, 0, err
	}
	iter, err := strconv.Atoi(strings.TrimPrefix(fields[1], "t="))
	if err != nil {
		return 0, 0, 0, err
	}
	par, err := strconv.Atoi(strings.TrimPrefix(fields[2], "p="))
	if err != nil {
		return 0, 0, 0, err
	}
	return uint32(mem), uint32(iter), uint8(par), nil
}
