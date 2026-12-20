package scene

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

const manifestSample = `apiVersion: hysl/v1
key: unit-demo
name: 单元测试场景
type: REPRO
knowledgeDomain: K1
depth: L2
semver: 1.0.0
summary: 用于校验解析与打包
skillPoints: [web.injection]
attackPath:
  - stage: 侦察
    technique: 探测
targets:
  - key: edge-web
    name: 入口
    image: hysl/demo:1.0.0
    scheme: http
    internalPort: 8080
    network: 10.60.10.0/24
objectives:
  - key: flag-1
    name: 拿到权限
    points: 100
    skillPoints: [web.injection]
    flag: HYSL{unit_test_flag}
compliance:
  prohibitedActions: [禁止越界]
selfTest:
  - name: 探活
    expect: 返回 200
`

func TestParseManifestValid(t *testing.T) {
	manifest, err := ParseManifest([]byte(manifestSample))
	if err != nil {
		t.Fatalf("解析失败: %v", err)
	}
	if manifest.Key != "unit-demo" || manifest.Depth != "L2" || manifest.Type != TypeRepro {
		t.Fatalf("字段解析异常: %+v", manifest)
	}
	if manifest.Targets[0].Channel != "both" {
		t.Fatalf("channel 默认值未生效: %s", manifest.Targets[0].Channel)
	}
}

func TestParseManifestRejectsBrokenMetadata(t *testing.T) {
	cases := map[string]string{
		"非法 key":    strings.Replace(manifestSample, "key: unit-demo", "key: Unit_Demo", 1),
		"非法知识域":     strings.Replace(manifestSample, "knowledgeDomain: K1", "knowledgeDomain: K11", 1),
		"非法深度":      strings.Replace(manifestSample, "depth: L2", "depth: L5", 1),
		"缺少禁止行为":    strings.Replace(manifestSample, "prohibitedActions: [禁止越界]", "prohibitedActions: []", 1),
		"缺少 target": strings.Replace(manifestSample, "targets:", "targetsRemoved:", 1),
	}
	for name, raw := range cases {
		if _, err := ParseManifest([]byte(raw)); err == nil {
			t.Errorf("%s 应校验失败", name)
		}
	}
}

func TestResolveGrayFallbackWithoutLive(t *testing.T) {
	gray := &Version{ID: "gray", SceneKey: "demo", State: "gray", GrayPercent: 10}
	snapshot := BuildSnapshot(map[string][]*Version{"demo": {gray}})
	version, ok := snapshot.Resolve("demo", 99)
	if !ok || version == nil || version.ID != "gray" {
		t.Fatalf("无 Live 时应由 Gray 兜底: %+v %v", version, ok)
	}
}

func TestSemverOrdering(t *testing.T) {
	cases := []struct {
		a, b string
		want bool
	}{
		{"1.0.1", "1.0.0", true},
		{"1.10.0", "1.9.9", true},
		{"2.0.0", "1.99.99", true},
		{"1.0.0", "1.0.0", false},
		{"1.0.0-rc.1", "1.0.0", false},
	}
	for _, tc := range cases {
		got, err := GreaterThan(tc.a, tc.b)
		if err != nil {
			t.Fatalf("比较 %s/%s 失败: %v", tc.a, tc.b, err)
		}
		if got != tc.want {
			t.Errorf("GreaterThan(%s,%s)=%v want %v", tc.a, tc.b, got, tc.want)
		}
	}
}

func TestPackAndReadPackage(t *testing.T) {
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, ManifestFileName), []byte(manifestSample), 0o644); err != nil {
		t.Fatal(err)
	}
	sub := filepath.Join(dir, "images", "web")
	if err := os.MkdirAll(sub, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(sub, "Dockerfile"), []byte("FROM scratch\n"), 0o644); err != nil {
		t.Fatal(err)
	}

	pkgPath := filepath.Join(dir, "dist", "unit-demo.hyslpkg")
	packed, err := Pack(dir, pkgPath)
	if err != nil {
		t.Fatalf("打包失败: %v", err)
	}
	if packed.Manifest.Key != "unit-demo" || len(packed.SHA256) != 64 {
		t.Fatalf("打包结果异常: %+v", packed)
	}

	read, err := ReadPackage(pkgPath)
	if err != nil {
		t.Fatalf("读取失败: %v", err)
	}
	if read.SHA256 != packed.SHA256 {
		t.Fatalf("校验和不一致")
	}

	extractDir := filepath.Join(dir, "extract")
	if err := Extract(pkgPath, extractDir); err != nil {
		t.Fatalf("解包失败: %v", err)
	}
	if _, err := os.Stat(filepath.Join(extractDir, ManifestFileName)); err != nil {
		t.Fatalf("解包后缺少 scene.yaml: %v", err)
	}
}

func TestReadUploadValidatesWithoutPersisting(t *testing.T) {
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, ManifestFileName), []byte(manifestSample), 0o644); err != nil {
		t.Fatal(err)
	}
	pkgPath := filepath.Join(dir, "dist", "unit-demo.hyslpkg")
	if _, err := Pack(dir, pkgPath); err != nil {
		t.Fatalf("打包失败: %v", err)
	}
	file, err := os.Open(pkgPath)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = file.Close() }()

	pkg, err := ReadUpload(file, t.TempDir(), 8<<20, DefaultLimits())
	if err != nil {
		t.Fatalf("只校验上传失败: %v", err)
	}
	if pkg.Manifest.Key != "unit-demo" || pkg.Path != "" {
		t.Fatalf("只校验结果异常: %+v", pkg)
	}
	if len(pkg.SHA256) != 64 {
		t.Fatalf("校验和长度异常: %q", pkg.SHA256)
	}
	// 原始包仍在，说明只校验不移动/不改写上传内容。
	if _, err := os.Stat(pkgPath); err != nil {
		t.Fatalf("原始场景包不应被移除: %v", err)
	}
}
