package scene

import (
	"archive/tar"
	"compress/gzip"
	"os"
	"path/filepath"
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
