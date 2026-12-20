package config

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestDefaultStoragePathsAreAbsolute(t *testing.T) {
	cfg := Default()
	for name, dir := range map[string]string{
		"root":          cfg.Storage.Root,
		"package_dir":   cfg.Storage.PackageDir,
		"report_dir":    cfg.Storage.ReportDir,
		"recording_dir": cfg.Storage.RecordingDir,
	} {
		if !filepath.IsAbs(dir) {
			t.Fatalf("默认 %s 必须是绝对路径，实际 %q", name, dir)
		}
	}
	if cfg.Storage.RecordingDir != "/var/lib/hysl/recordings" {
		t.Fatalf("默认录制目录 = %q", cfg.Storage.RecordingDir)
	}
}

func TestDefaultDockerHostPointsToComposeDind(t *testing.T) {
	cfg := Default()
	if cfg.Runtime.DockerHost != "tcp://dind:2375" {
		t.Fatalf("默认 docker_host = %q", cfg.Runtime.DockerHost)
	}
}

func TestLoadSupportsDockerHostAlias(t *testing.T) {
	t.Setenv("HYSL_AUTH_JWT_SECRET", "0123456789abcdef0123456789abcdef")
	t.Setenv("HYSL_DOCKER_HOST", "tcp://dind:2375")
	cfg, err := Load("")
	if err != nil {
		t.Fatal(err)
	}
	if cfg.Runtime.DockerHost != "tcp://dind:2375" {
		t.Fatalf("HYSL_DOCKER_HOST 未生效：%q", cfg.Runtime.DockerHost)
	}
}

func TestLoadPrefersExplicitRuntimeDockerHost(t *testing.T) {
	t.Setenv("HYSL_AUTH_JWT_SECRET", "0123456789abcdef0123456789abcdef")
	t.Setenv("HYSL_DOCKER_HOST", "tcp://alias:2375")
	t.Setenv("HYSL_RUNTIME_DOCKER_HOST", "unix:///var/run/docker.sock")
	cfg, err := Load("")
	if err != nil {
		t.Fatal(err)
	}
	if cfg.Runtime.DockerHost != "unix:///var/run/docker.sock" {
		t.Fatalf("显式 HYSL_RUNTIME_DOCKER_HOST 应优先，实际 %q", cfg.Runtime.DockerHost)
	}
}

func TestValidatePortRange(t *testing.T) {
	cfg := Default()
	cfg.Auth.JWTSecret = "0123456789abcdef0123456789abcdef"
	cfg.Runtime.PortRangeStart, cfg.Runtime.PortRangeEnd = 20000, 20199
	if err := cfg.Validate(); err != nil {
		t.Fatalf("合法端口段不应报错: %v", err)
	}
	cfg.Runtime.PortRangeStart, cfg.Runtime.PortRangeEnd = 20199, 20000
	if err := cfg.Validate(); err == nil {
		t.Fatal("端口段倒置应报错")
	}
}

func TestResolvePathsRelativeToDataRoot(t *testing.T) {
	root := t.TempDir()
	cfg := Default()
	cfg.Storage.Root = root
	cfg.Storage.PackageDir = "packages"
	cfg.Storage.ReportDir = "reports"
	cfg.Storage.RecordingDir = "recordings"

	if err := cfg.ResolvePaths(); err != nil {
		t.Fatal(err)
	}
	for name, got := range map[string]string{
		"package_dir":   cfg.Storage.PackageDir,
		"report_dir":    cfg.Storage.ReportDir,
		"recording_dir": cfg.Storage.RecordingDir,
	} {
		want := filepath.Join(root, filepath.Base(got))
		if got != want {
			t.Fatalf("%s = %q, want %q", name, got, want)
		}
		if !filepath.IsAbs(got) {
			t.Fatalf("%s 仍不是绝对路径: %q", name, got)
		}
	}
}

func TestResolvePathsLegacyRelativePrefixIsNotDoubled(t *testing.T) {
	temp := t.TempDir()
	t.Chdir(temp)
	cfg := Default()
	cfg.Storage.Root = "var/lib/hysl"
	cfg.Storage.PackageDir = "var/lib/hysl/packages"
	cfg.Storage.ReportDir = "var/lib/hysl/reports"
	cfg.Storage.RecordingDir = "var/lib/hysl/recordings"

	if err := cfg.ResolvePaths(); err != nil {
		t.Fatal(err)
	}
	wantRoot := filepath.Join(temp, "var/lib/hysl")
	if cfg.Storage.Root != wantRoot {
		t.Fatalf("root = %q, want %q", cfg.Storage.Root, wantRoot)
	}
	for _, dir := range []string{cfg.Storage.PackageDir, cfg.Storage.ReportDir, cfg.Storage.RecordingDir} {
		if strings.Contains(dir, filepath.Join("var", "lib", "hysl", "var")) {
			t.Fatalf("相对全路径被二次拼接: %q", dir)
		}
		if !filepath.IsAbs(dir) || !strings.HasPrefix(dir, wantRoot+string(filepath.Separator)) {
			t.Fatalf("目录未落在数据目录内: %q", dir)
		}
	}
}

func TestResolvePathsKeepsAbsoluteOverrides(t *testing.T) {
	cfg := Default()
	cfg.Storage.Root = "/var/lib/hysl"
	cfg.Storage.RecordingDir = "/mnt/hysl-recordings"
	if err := cfg.ResolvePaths(); err != nil {
		t.Fatal(err)
	}
	if cfg.Storage.RecordingDir != "/mnt/hysl-recordings" {
		t.Fatalf("绝对路径配置被改写: %q", cfg.Storage.RecordingDir)
	}
}

func TestValidateRejectsRelativeStoragePath(t *testing.T) {
	cfg := Default()
	cfg.Auth.JWTSecret = "0123456789abcdef0123456789abcdef"
	cfg.Storage.RecordingDir = "recordings"
	err := cfg.Validate()
	if err == nil || !strings.Contains(err.Error(), "storage.recording_dir") {
		t.Fatalf("应拒绝未解析的相对路径，实际 %v", err)
	}
}

func TestDefaultTargetImageSourceIsAbsolute(t *testing.T) {
	cfg := Default()
	if !filepath.IsAbs(cfg.TargetImage.SourceDir) {
		t.Fatalf("默认镜像源码目录必须是绝对路径，实际 %q", cfg.TargetImage.SourceDir)
	}
	cfg.TargetImage.SourceDir = ""
	if err := cfg.ResolvePaths(); err != nil {
		t.Fatal(err)
	}
	if !filepath.IsAbs(cfg.TargetImage.SourceDir) {
		t.Fatalf("空源码目录应回退为绝对路径，实际 %q", cfg.TargetImage.SourceDir)
	}
}

func TestLoadResolvesRelativePaths(t *testing.T) {
	root := t.TempDir()
	path := filepath.Join(root, "config.yaml")
	content := []byte("auth:\n  jwt_secret: \"0123456789abcdef0123456789abcdef\"\nstorage:\n  root: " + root + "\n  recording_dir: recordings\n")
	if err := os.WriteFile(path, content, 0o600); err != nil {
		t.Fatal(err)
	}
	cfg, err := Load(path)
	if err != nil {
		t.Fatal(err)
	}
	want := filepath.Join(root, "recordings")
	if cfg.Storage.RecordingDir != want {
		t.Fatalf("recording_dir = %q, want %q", cfg.Storage.RecordingDir, want)
	}
}
