package scene

import (
	"archive/tar"
	"compress/gzip"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"os"
	pathpkg "path"
	"path/filepath"
	"sort"
	"strings"
	"time"
)

// ManifestFileName 是场景包内的规范入口文件。
const ManifestFileName = "scene.yaml"

// Package 是校验通过的场景包。
type Package struct {
	Manifest    *Manifest
	RawManifest []byte
	SHA256      string
	Size        int64
	Path        string
	Files       []string
}

// Pack 将目录打包为离线可导入的 .hyslpkg（tar.gz），并计算校验和。
func Pack(dir, outPath string) (*Package, error) {
	manifestPath := filepath.Join(dir, ManifestFileName)
	if _, err := os.Stat(manifestPath); errors.Is(err, os.ErrNotExist) {
		// 允许目录下只有一个顶层子目录，且 scene.yaml 位于该子目录。
		entries, readErr := os.ReadDir(dir)
		if readErr != nil {
			return nil, readErr
		}
		var candidate string
		for _, entry := range entries {
			if !entry.IsDir() {
				continue
			}
			nested := filepath.Join(dir, entry.Name(), ManifestFileName)
			if _, statErr := os.Stat(nested); statErr == nil {
				if candidate != "" {
					return nil, fmt.Errorf("场景目录包含多个 %s，无法确定入口", ManifestFileName)
				}
				candidate = nested
			}
		}
		if candidate == "" || len(entries) != 1 {
			return nil, fmt.Errorf("读取 %s 失败: 场景根目录需包含 %s 或单一顶层目录", manifestPath, ManifestFileName)
		}
		manifestPath = candidate
	}
	raw, err := os.ReadFile(manifestPath)
	if err != nil {
		return nil, fmt.Errorf("读取 %s 失败: %w", manifestPath, err)
	}
	manifest, err := ParseManifest(raw)
	if err != nil {
		return nil, err
	}
	if manifest.Key == "" {
		return nil, fmt.Errorf("场景包缺少 key")
	}

	files, err := collectFiles(dir)
	if err != nil {
		return nil, err
	}
	if err := os.MkdirAll(filepath.Dir(outPath), 0o755); err != nil {
		return nil, err
	}
	tmp, err := os.CreateTemp(filepath.Dir(outPath), ".pack-*")
	if err != nil {
		return nil, err
	}
	defer func() {
		_ = tmp.Close()
		_ = os.Remove(tmp.Name())
	}()

	gz := gzip.NewWriter(tmp)
	gz.Header.ModTime = time.Unix(0, 0)
	tw := tar.NewWriter(gz)
	for _, rel := range files {
		info, err := os.Stat(filepath.Join(dir, rel))
		if err != nil {
			return nil, err
		}
		if info.IsDir() {
			continue
		}
		header := &tar.Header{Name: filepath.ToSlash(rel), Mode: 0o644, Size: info.Size(), ModTime: time.Unix(0, 0), Typeflag: tar.TypeReg}
		if err := tw.WriteHeader(header); err != nil {
			return nil, err
		}
		f, err := os.Open(filepath.Join(dir, rel))
		if err != nil {
			return nil, err
		}
		if _, err := io.Copy(tw, f); err != nil {
			_ = f.Close()
			return nil, err
		}
		_ = f.Close()
	}
	if err := tw.Close(); err != nil {
		return nil, err
	}
	if err := gz.Close(); err != nil {
		return nil, err
	}
	if err := tmp.Close(); err != nil {
		return nil, err
	}
	if err := os.Rename(tmp.Name(), outPath); err != nil {
		return nil, err
	}
	return ReadPackage(outPath)
}

// ReadPackage 读取并校验场景包：校验和、清单、必备文件。
func ReadPackage(path string) (*Package, error) {
	f, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	defer func() { _ = f.Close() }()

	sum := sha256.New()
	info, err := f.Stat()
	if err != nil {
		return nil, err
	}
	if _, err := io.Copy(sum, f); err != nil {
		return nil, err
	}
	if _, err := f.Seek(0, io.SeekStart); err != nil {
		return nil, err
	}

	gz, err := gzip.NewReader(f)
	if err != nil {
		return nil, fmt.Errorf("场景包不是合法 gzip: %w", err)
	}
	defer func() { _ = gz.Close() }()

	var rootManifest, nestedManifest []byte
	nestedDir := ""
	topLevel := map[string]struct{}{}
	files := make([]string, 0, 16)
	tr := tar.NewReader(gz)
	for {
		header, err := tr.Next()
		if err == io.EOF {
			break
		}
		if err != nil {
			return nil, fmt.Errorf("场景包内容损坏: %w", err)
		}
		name := pathpkg.Clean(strings.TrimPrefix(filepath.ToSlash(header.Name), "./"))
		if name == "." {
			continue
		}
		if strings.HasPrefix(name, "/") || name == ".." || strings.HasPrefix(name, "../") {
			return nil, fmt.Errorf("场景包包含非法路径: %s", name)
		}
		files = append(files, name)
		parts := strings.Split(name, "/")
		topLevel[parts[0]] = struct{}{}
		switch {
		case name == ManifestFileName:
			content, err := io.ReadAll(io.LimitReader(tr, 1<<20))
			if err != nil {
				return nil, err
			}
			rootManifest = content
		case len(parts) == 2 && parts[1] == ManifestFileName:
			if nestedManifest != nil {
				return nil, fmt.Errorf("场景包包含多个 %s，无法确定入口", ManifestFileName)
			}
			content, err := io.ReadAll(io.LimitReader(tr, 1<<20))
			if err != nil {
				return nil, err
			}
			nestedManifest = content
			nestedDir = parts[0]
		}
	}
	if rootManifest != nil && nestedManifest != nil {
		return nil, fmt.Errorf("场景包同时包含根目录与子目录 %s，无法确定入口", ManifestFileName)
	}
	rawManifest := rootManifest
	if rawManifest == nil && nestedManifest != nil {
		if len(topLevel) != 1 {
			return nil, fmt.Errorf("场景包使用顶层目录时不能包含其它顶层文件或目录")
		}
		for _, name := range files {
			if name == nestedDir || strings.HasPrefix(name, nestedDir+"/") {
				continue
			}
			return nil, fmt.Errorf("场景包使用顶层目录时不能包含其它顶层文件: %s", name)
		}
		rawManifest = nestedManifest
	}
	if rawManifest == nil {
		return nil, fmt.Errorf("场景包缺少 %s（支持根目录或单一顶层目录）", ManifestFileName)
	}
	manifest, err := ParseManifest(rawManifest)
	if err != nil {
		return nil, err
	}
	return &Package{
		Manifest:    manifest,
		RawManifest: rawManifest,
		SHA256:      hex.EncodeToString(sum.Sum(nil)),
		Size:        info.Size(),
		Path:        path,
		Files:       files,
	}, nil
}

// SaveUpload 流式接收上传的场景包并落盘，返回校验后的包信息。
// 文件名由内容哈希决定，天然支持去重与完整性校验。
func SaveUpload(r io.Reader, dir string, maxBytes int64) (*Package, error) {
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return nil, err
	}
	tmp, err := os.CreateTemp(dir, ".upload-*")
	if err != nil {
		return nil, err
	}
	defer func() {
		_ = tmp.Close()
		_ = os.Remove(tmp.Name())
	}()

	hasher := sha256.New()
	written, err := io.Copy(io.MultiWriter(tmp, hasher), io.LimitReader(r, maxBytes+1))
	if err != nil {
		return nil, err
	}
	if written > maxBytes {
		return nil, fmt.Errorf("场景包超出大小限制 %d 字节", maxBytes)
	}
	if err := tmp.Sync(); err != nil {
		return nil, err
	}
	if err := tmp.Close(); err != nil {
		return nil, err
	}
	sha := hex.EncodeToString(hasher.Sum(nil))

	pkg, err := ReadPackage(tmp.Name())
	if err != nil {
		return nil, err
	}
	if pkg.SHA256 != sha {
		return nil, fmt.Errorf("场景包校验和不匹配，可能传输损坏")
	}
	finalPath := filepath.Join(dir, fmt.Sprintf("%s-%s-%s.hyslpkg", pkg.Manifest.Key, pkg.Manifest.Semver, sha[:12]))
	if err := os.Rename(tmp.Name(), finalPath); err != nil {
		return nil, err
	}
	pkg.Path = finalPath
	return pkg, nil
}

// ReadUpload 校验上传的场景包但不落盘（「只校验不上传」）。
// 临时文件在系统临时目录创建并立即删除，不会写入场景包目录或数据库。
func ReadUpload(r io.Reader, maxBytes int64) (*Package, error) {
	tmp, err := os.CreateTemp("", "hysl-validate-*.hyslpkg")
	if err != nil {
		return nil, err
	}
	defer func() {
		_ = tmp.Close()
		_ = os.Remove(tmp.Name())
	}()
	written, err := io.Copy(tmp, io.LimitReader(r, maxBytes+1))
	if err != nil {
		return nil, err
	}
	if written > maxBytes {
		return nil, fmt.Errorf("场景包超出大小限制 %d 字节", maxBytes)
	}
	if err := tmp.Sync(); err != nil {
		return nil, err
	}
	if err := tmp.Close(); err != nil {
		return nil, err
	}
	pkg, err := ReadPackage(tmp.Name())
	if err != nil {
		return nil, err
	}
	pkg.Path = ""
	return pkg, nil
}

// Extract 解包到目标目录，用于离线自测与镜像导入。
func Extract(pkgPath, destDir string) error {
	f, err := os.Open(pkgPath)
	if err != nil {
		return err
	}
	defer func() { _ = f.Close() }()
	gz, err := gzip.NewReader(f)
	if err != nil {
		return err
	}
	defer func() { _ = gz.Close() }()

	base, err := filepath.Abs(destDir)
	if err != nil {
		return err
	}
	tr := tar.NewReader(gz)
	for {
		header, err := tr.Next()
		if err == io.EOF {
			return nil
		}
		if err != nil {
			return err
		}
		target := filepath.Join(base, filepath.Clean(header.Name))
		if !strings.HasPrefix(target, base+string(os.PathSeparator)) && target != base {
			return fmt.Errorf("解包路径越界: %s", header.Name)
		}
		if header.Typeflag == tar.TypeDir {
			if err := os.MkdirAll(target, 0o755); err != nil {
				return err
			}
			continue
		}
		if err := os.MkdirAll(filepath.Dir(target), 0o755); err != nil {
			return err
		}
		out, err := os.OpenFile(target, os.O_CREATE|os.O_TRUNC|os.O_WRONLY, 0o644)
		if err != nil {
			return err
		}
		if _, err := io.Copy(out, tr); err != nil {
			_ = out.Close()
			return err
		}
		if err := out.Close(); err != nil {
			return err
		}
	}
}

// collectFiles 收集目录内文件，scene.yaml 置顶，其余按字典序，保证打包可复现。
func collectFiles(dir string) ([]string, error) {
	base, err := filepath.Abs(dir)
	if err != nil {
		return nil, err
	}
	var files []string
	err = filepath.Walk(base, func(path string, info os.FileInfo, err error) error {
		if err != nil {
			return err
		}
		if info.IsDir() {
			if name := info.Name(); name == ".git" || name == "dist" {
				return filepath.SkipDir
			}
			return nil
		}
		rel, err := filepath.Rel(base, path)
		if err != nil {
			return err
		}
		files = append(files, rel)
		return nil
	})
	if err != nil {
		return nil, err
	}
	sort.Slice(files, func(i, j int) bool {
		if files[i] == ManifestFileName {
			return true
		}
		if files[j] == ManifestFileName {
			return false
		}
		return files[i] < files[j]
	})
	return files, nil
}
