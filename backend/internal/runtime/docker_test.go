package runtime

import (
	"context"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestDockerCreateBindsConfiguredHost(t *testing.T) {
	var captured map[string]any
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/containers/create" {
			t.Fatalf("unexpected path: %s", r.URL.Path)
		}
		body, _ := io.ReadAll(r.Body)
		if err := json.Unmarshal(body, &captured); err != nil {
			t.Fatalf("decode payload: %v", err)
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"Id":"container-1"}`))
	}))
	defer server.Close()

	docker, err := NewDocker(server.URL, "127.0.0.1", "192.0.2.10", "", slog.New(slog.NewTextHandler(io.Discard, nil)))
	if err != nil {
		t.Fatal(err)
	}
	if _, err := docker.Create(context.Background(), Spec{
		Name: "demo", Image: "hysl/demo:1.0.0", InternalPort: 8080,
	}); err != nil {
		t.Fatal(err)
	}
	hostConfig := captured["HostConfig"].(map[string]any)
	bindings := hostConfig["PortBindings"].(map[string]any)["8080/tcp"].([]any)
	binding := bindings[0].(map[string]any)
	if binding["HostIp"] != "192.0.2.10" {
		t.Fatalf("端口绑定应使用专用网卡地址，实际 %v", binding["HostIp"])
	}
}

func TestDockerDefaultsToLoopback(t *testing.T) {
	docker, err := NewDocker("unix:///tmp/does-not-exist.sock", "127.0.0.1", "", "", slog.New(slog.NewTextHandler(io.Discard, nil)))
	if err != nil {
		t.Fatal(err)
	}
	if docker.bindHost != "127.0.0.1" {
		t.Fatalf("默认端口绑定应为 127.0.0.1，实际 %s", docker.bindHost)
	}
}
