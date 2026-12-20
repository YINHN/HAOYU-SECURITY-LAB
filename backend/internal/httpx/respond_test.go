package httpx

import (
	"net/http/httptest"
	"testing"
)

func TestClientIPIgnoresForwardedHeaderFromPublicPeer(t *testing.T) {
	r := httptest.NewRequest("POST", "/api/v1/auth/login", nil)
	r.RemoteAddr = "203.0.113.7:51234"
	r.Header.Set("X-Forwarded-For", "10.9.9.9")
	if got := ClientIP(r, "X-Forwarded-For"); got != "203.0.113.7" {
		t.Fatalf("公网直连不应采信转发头，want 203.0.113.7, got %s", got)
	}
}

func TestClientIPUsesForwardedHeaderFromProxyPeer(t *testing.T) {
	r := httptest.NewRequest("POST", "/api/v1/auth/login", nil)
	r.RemoteAddr = "172.18.0.4:41234"
	r.Header.Set("X-Forwarded-For", "198.51.100.20, 172.18.0.4")
	if got := ClientIP(r, "X-Forwarded-For"); got != "198.51.100.20" {
		t.Fatalf("容器网络反代应采信转发头，want 198.51.100.20, got %s", got)
	}
}

func TestClientIPIgnoresForwardedHeaderWhenNotConfigured(t *testing.T) {
	r := httptest.NewRequest("POST", "/api/v1/auth/login", nil)
	r.RemoteAddr = "127.0.0.1:41234"
	r.Header.Set("X-Forwarded-For", "10.9.9.9")
	if got := ClientIP(r, ""); got != "127.0.0.1" {
		t.Fatalf("未配置可信反代时应返回直连地址，got %s", got)
	}
}

func TestTrustedPeer(t *testing.T) {
	cases := map[string]bool{
		"127.0.0.1":   true,
		"::1":         true,
		"10.1.2.3":    true,
		"172.18.0.4":  true,
		"192.168.1.9": true,
		"fd00::1":     true,
		"203.0.113.7": false,
		"not-an-ip":   false,
	}
	for peer, want := range cases {
		if got := trustedPeer(peer); got != want {
			t.Errorf("trustedPeer(%q) = %v, want %v", peer, got, want)
		}
	}
}
