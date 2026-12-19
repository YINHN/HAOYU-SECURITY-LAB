package targetimage

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func writeCatalog(t *testing.T, root string, lines ...string) {
	t.Helper()
	base := filepath.Join(root, "scenes", "images")
	if err := os.MkdirAll(base, 0o755); err != nil {
		t.Fatal(err)
	}
	content := "# image\tcontext\n" + strings.Join(lines, "\n") + "\n"
	if err := os.WriteFile(filepath.Join(base, "images.txt"), []byte(content), 0o644); err != nil {
		t.Fatal(err)
	}
}

func TestLoadCatalogParsesSceneNameAndTag(t *testing.T) {
	root := t.TempDir()
	writeCatalog(t, root, "hysl/target-a:1.0.0\tscenes/web-sqli/images/app")

	entries, err := LoadCatalog(root)
	if err != nil {
		t.Fatal(err)
	}
	if len(entries) != 1 {
		t.Fatalf("条目数 = %d, want 1", len(entries))
	}
	entry := entries[0]
	if entry.SceneKey != "web-sqli" || entry.Image != "hysl/target-a:1.0.0" ||
		entry.Name != "hysl/target-a" || entry.Tag != "1.0.0" ||
		entry.Context != "scenes/web-sqli/images/app" {
		t.Fatalf("解析结果异常: %+v", entry)
	}
}

func TestLoadCatalogMissingDirectory(t *testing.T) {
	_, err := LoadCatalog(t.TempDir())
	if err == nil || !strings.Contains(err.Error(), "scenes/images") {
		t.Fatalf("缺少构建目录时应返回明确错误，实际 %v", err)
	}
}

func TestLoadCatalogRejectsTraversal(t *testing.T) {
	root := t.TempDir()
	writeCatalog(t, root, "hysl/target-a:1.0.0\t../outside")
	_, err := LoadCatalog(root)
	if err == nil || !strings.Contains(err.Error(), "越界") {
		t.Fatalf("越界上下文应被拒绝，实际 %v", err)
	}
}

func TestLoadCatalogAddsSceneOnlyImages(t *testing.T) {
	root := t.TempDir()
	writeCatalog(t, root, "hysl/target-a:1.0.0\tscenes/foo/images/a")
	sceneDir := filepath.Join(root, "scenes", "demo")
	if err := os.MkdirAll(sceneDir, 0o755); err != nil {
		t.Fatal(err)
	}
	manifest := `apiVersion: hysl/v1
key: demo
name: 示例
type: REPRO
knowledgeDomain: K1
depth: L2
semver: 1.0.0
summary: 示例场景
skillPoints: [web.injection]
attackPath:
  - stage: 侦察
    technique: 探测
targets:
  - key: web
    name: 入口
    image: hysl/demo-only:2.0.0
    scheme: http
    internalPort: 8080
    network: 10.60.10.0/24
objectives:
  - key: flag-1
    name: 关卡
    points: 100
    skillPoints: [web.injection]
    flag: HYSL{demo_flag}
compliance:
  prohibitedActions: [禁止越界]
selfTest:
  - name: 探活
    expect: 返回 200
`
	if err := os.WriteFile(filepath.Join(sceneDir, "scene.yaml"), []byte(manifest), 0o644); err != nil {
		t.Fatal(err)
	}
	entries, err := LoadCatalog(root)
	if err != nil {
		t.Fatal(err)
	}
	if len(entries) != 2 {
		t.Fatalf("条目数 = %d, want 2: %+v", len(entries), entries)
	}
	if entries[1].SceneKey != "demo" || entries[1].Image != "hysl/demo-only:2.0.0" || entries[1].Context != "" {
		t.Fatalf("场景独有镜像解析异常: %+v", entries[1])
	}
}
