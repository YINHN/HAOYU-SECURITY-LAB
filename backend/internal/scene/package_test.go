package scene

import (
	"archive/tar"
	"compress/gzip"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"syscall"
	"testing"
)

func writePackage(t *testing.T, entries map[string]string) string {
	t.Helper()
	target := filepath.Join(t.TempDir(), "scene.hyslpkg")
	f, err := os.Create(target)
	if err != nil {
		t.Fatal(err)
	}
	gz := gzip.NewWriter(f)
	tw := tar.NewWriter(gz)
	for name, content := range entries {
		if err := tw.WriteHeader(&tar.Header{Name: name, Mode: 0o644, Size: int64(len(content)), Typeflag: tar.TypeReg}); err != nil {
			t.Fatal(err)
		}
		if _, err := tw.Write([]byte(content)); err != nil {
			t.Fatal(err)
		}
	}
	if err := tw.Close(); err != nil {
		t.Fatal(err)
	}
	if err := gz.Close(); err != nil {
		t.Fatal(err)
	}
	if err := f.Close(); err != nil {
		t.Fatal(err)
	}
	return target
}

func TestReadPackageLayouts(t *testing.T) {
	cases := []struct {
		name    string
		entries map[string]string
		ok      bool
	}{
		{"root", map[string]string{"scene.yaml": manifestSample}, true},
		{"dot root", map[string]string{"./scene.yaml": manifestSample}, true},
		{"single top dir", map[string]string{
			"demo/scene.yaml": manifestSample,
			"demo/README.md":  "demo",
		}, true},
		{"extra root file", map[string]string{
			"demo/scene.yaml": manifestSample,
			"README.md":       "top",
		}, false},
		{"two top dirs", map[string]string{
			"a/scene.yaml": manifestSample,
			"b/scene.yaml": manifestSample,
		}, false},
		{"path traversal", map[string]string{"../scene.yaml": manifestSample}, false},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			pkg, err := ReadPackage(writePackage(t, tc.entries))
			if tc.ok && err != nil {
				t.Fatalf("应解析成功: %v", err)
			}
			if !tc.ok && err == nil {
				t.Fatalf("应拒绝该布局: %+v", pkg)
			}
		})
	}
}

func TestPackSingleTopDirectory(t *testing.T) {
	root := t.TempDir()
	bundle := filepath.Join(root, "demo")
	if err := os.MkdirAll(bundle, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(bundle, ManifestFileName), []byte(manifestSample), 0o644); err != nil {
		t.Fatal(err)
	}
	out := filepath.Join(t.TempDir(), "demo.hyslpkg")
	if _, err := Pack(root, out); err != nil {
		t.Fatalf("单顶层目录打包失败: %v", err)
	}
	if _, err := ReadPackage(out); err != nil {
		t.Fatalf("打包结果无法回读: %v", err)
	}
}

func TestReadPackageRejectsOversizedUncompressed(t *testing.T) {
	path := writePackage(t, map[string]string{
		"scene.yaml":  manifestSample,
		"payload.bin": string(make([]byte, 4096)),
	})
	_, err := ReadPackageWithLimits(path, Limits{MaxUncompressedBytes: 1024, MaxFiles: 100})
	if err == nil {
		t.Fatal("超解压上限的场景包应被拒绝")
	}
	if !strings.Contains(err.Error(), "超过上限") {
		t.Fatalf("错误信息应说明超限，实际：%v", err)
	}
}

func TestReadPackageRejectsTooManyFiles(t *testing.T) {
	path := writePackage(t, map[string]string{
		"scene.yaml": manifestSample,
		"a.txt":      "a",
		"b.txt":      "b",
	})
	_, err := ReadPackageWithLimits(path, Limits{MaxUncompressedBytes: 1 << 20, MaxFiles: 2})
	if err == nil {
		t.Fatal("文件数超限的场景包应被拒绝")
	}
	if !strings.Contains(err.Error(), "文件数超过上限") {
		t.Fatalf("错误信息应说明文件数超限，实际：%v", err)
	}
}

func TestReadPackageUsesDefaultLimitsWhenUnset(t *testing.T) {
	path := writePackage(t, map[string]string{"scene.yaml": manifestSample})
	if _, err := ReadPackageWithLimits(path, Limits{}); err != nil {
		t.Fatalf("零值上限应回落到默认值: %v", err)
	}
}

func TestSaveUploadWritesTempUnderIncomingDir(t *testing.T) {
	root := t.TempDir()
	packageDir := filepath.Join(root, "packages")
	incoming := IncomingDir(packageDir)

	src := filepath.Join(t.TempDir(), "upload.hyslpkg")
	if _, err := Pack(writeSceneDir(t), src); err != nil {
		t.Fatalf("打包失败: %v", err)
	}
	f, err := os.Open(src)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = f.Close() }()

	pkg, err := SaveUpload(f, packageDir, incoming, 8<<20, DefaultLimits())
	if err != nil {
		t.Fatalf("上传落盘失败: %v", err)
	}
	if filepath.Dir(pkg.Path) != packageDir {
		t.Fatalf("最终包应落在 %s，实际 %s", packageDir, pkg.Path)
	}
	entries, err := os.ReadDir(incoming)
	if err != nil {
		t.Fatalf("读取临时目录失败: %v", err)
	}
	if len(entries) != 0 {
		t.Fatalf("临时目录应已清空，剩余 %d 个文件", len(entries))
	}
}

func TestIsStorageFull(t *testing.T) {
	if !IsStorageFull(fmt.Errorf("write failed: %w", syscall.ENOSPC)) {
		t.Fatal("ENOSPC 应被识别为存储写满")
	}
	if IsStorageFull(errors.New("boom")) {
		t.Fatal("普通错误不应被识别为存储写满")
	}
}

// writeSceneDir 生成含合法 scene.yaml 的场景目录，用于 SaveUpload 测试。
func writeSceneDir(t *testing.T) string {
	t.Helper()
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, ManifestFileName), []byte(manifestSample), 0o644); err != nil {
		t.Fatal(err)
	}
	return dir
}
