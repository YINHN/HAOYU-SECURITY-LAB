package runtime

import (
	"archive/tar"
	"context"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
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

func TestDockerCreateAllocatesConfiguredPortRange(t *testing.T) {
	var hostPorts []string
	attempt := 0
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		body, _ := io.ReadAll(r.Body)
		var payload map[string]any
		if err := json.Unmarshal(body, &payload); err != nil {
			t.Fatalf("decode payload: %v", err)
		}
		hostConfig := payload["HostConfig"].(map[string]any)
		binding := hostConfig["PortBindings"].(map[string]any)["8080/tcp"].([]any)[0].(map[string]any)
		hostPorts = append(hostPorts, binding["HostPort"].(string))
		attempt++
		w.Header().Set("Content-Type", "application/json")
		if attempt == 1 {
			w.WriteHeader(http.StatusInternalServerError)
			_, _ = w.Write([]byte(`{"message":"Bind for 0.0.0.0:20000 failed: port is already allocated"}`))
			return
		}
		_, _ = w.Write([]byte(`{"Id":"container-2"}`))
	}))
	defer server.Close()

	docker, err := NewDocker(server.URL, "127.0.0.1", "0.0.0.0", "", slog.New(slog.NewTextHandler(io.Discard, nil)), WithPortRange(20000, 20002))
	if err != nil {
		t.Fatal(err)
	}
	handle, err := docker.Create(context.Background(), Spec{Name: "demo", Image: "hysl/demo:1.0.0", InternalPort: 8080})
	if err != nil {
		t.Fatal(err)
	}
	if handle.ID != "container-2" {
		t.Fatalf("容器 ID = %q", handle.ID)
	}
	if len(hostPorts) != 2 || hostPorts[0] != "20000" || hostPorts[1] != "20001" {
		t.Fatalf("端口分配不符合预期: %v", hostPorts)
	}
}

func TestDockerImageStatus(t *testing.T) {
	cases := []struct {
		name       string
		statusCode int
		body       string
		wantState  string
	}{
		{"已导入", http.StatusOK, `{"Id":"sha256:abc","Size":123456}`, "ready"},
		{"未导入", http.StatusNotFound, `{"message":"no such image"}`, "missing"},
		{"查询异常", http.StatusInternalServerError, `{"message":"boom"}`, "error"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				if r.Method != http.MethodGet || !strings.HasSuffix(r.URL.Path, "/json") {
					t.Fatalf("unexpected request: %s %s", r.Method, r.URL.Path)
				}
				w.Header().Set("Content-Type", "application/json")
				w.WriteHeader(tc.statusCode)
				_, _ = w.Write([]byte(tc.body))
			}))
			defer server.Close()

			docker, err := NewDocker(server.URL, "127.0.0.1", "127.0.0.1", "", slog.New(slog.NewTextHandler(io.Discard, nil)))
			if err != nil {
				t.Fatal(err)
			}
			status, err := docker.ImageStatus(context.Background(), "hysl/target-web:1.0.0")
			if err != nil {
				t.Fatalf("ImageStatus 不应返回错误: %v", err)
			}
			if status.State != tc.wantState {
				t.Fatalf("状态 = %s, want %s", status.State, tc.wantState)
			}
			if tc.wantState == "ready" {
				if !status.Present || status.ImageID != "sha256:abc" || status.Size != 123456 {
					t.Fatalf("镜像就绪信息不完整: %+v", status)
				}
			}
		})
	}
}

func TestDockerCreateErrorIncludesImageAndBody(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusNotFound)
		_, _ = w.Write([]byte(`{"message":"No such image: hysl/target-web:9.9.9"}`))
	}))
	defer server.Close()

	docker, err := NewDocker(server.URL, "127.0.0.1", "127.0.0.1", "", slog.New(slog.NewTextHandler(io.Discard, nil)))
	if err != nil {
		t.Fatal(err)
	}
	_, err = docker.Create(context.Background(), Spec{
		Name: "hysl-test", Image: "hysl/target-web:9.9.9", InternalPort: 80,
	})
	if err == nil {
		t.Fatal("创建容器应返回错误")
	}
	for _, want := range []string{"hysl/target-web:9.9.9", "404", "No such image"} {
		if !strings.Contains(err.Error(), want) {
			t.Fatalf("创建错误缺少 %q: %s", want, err)
		}
	}
}

func TestDockerBuildImageStreamsContextAndLogs(t *testing.T) {
	contextDir := t.TempDir()
	if err := os.WriteFile(filepath.Join(contextDir, "Dockerfile"), []byte("FROM scratch\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(contextDir, "app.txt"), []byte("hello"), 0o644); err != nil {
		t.Fatal(err)
	}
	found := map[string]bool{}
	var image string
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/build" {
			t.Fatalf("unexpected path: %s", r.URL.Path)
		}
		image = r.URL.Query().Get("t")
		reader := tar.NewReader(r.Body)
		for {
			header, err := reader.Next()
			if err == io.EOF {
				break
			}
			if err != nil {
				t.Fatalf("读取构建上下文失败: %v", err)
			}
			found[header.Name] = true
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"stream":"Step 1/2 : FROM scratch\n"}` + "\n" + `{"stream":"Successfully built abc123\n"}` + "\n"))
	}))
	defer server.Close()

	docker, err := NewDocker(server.URL, "127.0.0.1", "127.0.0.1", "", slog.New(slog.NewTextHandler(io.Discard, nil)))
	if err != nil {
		t.Fatal(err)
	}
	var logs []string
	if err := docker.BuildImage(context.Background(), "hysl/target-a:1.0.0", contextDir, func(line string) {
		logs = append(logs, line)
	}); err != nil {
		t.Fatal(err)
	}
	if image != "hysl/target-a:1.0.0" {
		t.Fatalf("构建镜像参数 = %q", image)
	}
	if !found["Dockerfile"] || !found["app.txt"] {
		t.Fatalf("构建上下文缺少文件: %v", found)
	}
	if len(logs) < 2 || !strings.Contains(strings.Join(logs, "\n"), "Successfully built") {
		t.Fatalf("构建日志未透出: %v", logs)
	}
}

func TestDockerLoadImageParsesLoadedRefs(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/images/load" {
			t.Fatalf("unexpected path: %s", r.URL.Path)
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"stream":"Loaded image: hysl/target-a:1.0.0\n"}` + "\n" + `{"stream":"Loaded image: hysl/target-b:1.0.0\n"}` + "\n"))
	}))
	defer server.Close()

	docker, err := NewDocker(server.URL, "127.0.0.1", "127.0.0.1", "", slog.New(slog.NewTextHandler(io.Discard, nil)))
	if err != nil {
		t.Fatal(err)
	}
	refs, err := docker.LoadImage(context.Background(), strings.NewReader("tar"))
	if err != nil {
		t.Fatal(err)
	}
	if len(refs) != 2 || refs[0] != "hysl/target-a:1.0.0" || refs[1] != "hysl/target-b:1.0.0" {
		t.Fatalf("导入镜像解析异常: %v", refs)
	}
}
