// Package targetimage 提供管理端靶标镜像的目录、构建队列与导入能力。
package targetimage

import (
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strings"

	"github.com/YINHN/HAOYU-SECURITY-LAB/backend/internal/scene"
)

// CatalogEntry 是 scenes/images/images.txt 中的一条镜像声明。
type CatalogEntry struct {
	SceneKey     string
	SceneName    string
	SceneVersion string
	TargetKey    string
	TargetName   string
	Image        string
	Name         string
	Tag          string
	Context      string // 相对源码根目录
}

type sceneDecl struct {
	Key     string
	Name    string
	Version string
	Targets []scene.Target
}

// LoadCatalog 读取源码目录下的 scenes/images/images.txt。
// 该文件是镜像名、固定标签与构建上下文的唯一来源；场景声明用于补充展示信息。
func LoadCatalog(sourceDir string) ([]CatalogEntry, error) {
	sourceDir = strings.TrimSpace(sourceDir)
	if sourceDir == "" {
		return nil, fmt.Errorf("靶标镜像源码目录未配置")
	}
	base := filepath.Join(sourceDir, "scenes", "images")
	if info, err := os.Stat(base); err != nil || !info.IsDir() {
		return nil, fmt.Errorf("靶标构建目录不可用：%s 不存在或不是目录；请检查 target_image.source_dir", base)
	}
	manifestPath := filepath.Join(base, "images.txt")
	raw, err := os.ReadFile(manifestPath)
	if err != nil {
		return nil, fmt.Errorf("读取镜像清单失败：%s: %w", manifestPath, err)
	}
	decls := loadSceneDecls(sourceDir)
	entries := make([]CatalogEntry, 0, 32)
	seen := map[string]struct{}{}
	for lineNo, line := range strings.Split(string(raw), "\n") {
		line = strings.TrimSpace(line)
		if line == "" || strings.HasPrefix(line, "#") {
			continue
		}
		fields := strings.Fields(line)
		if len(fields) < 2 {
			return nil, fmt.Errorf("镜像清单第 %d 行格式错误（应为 镜像名<TAB>构建上下文）: %s", lineNo+1, line)
		}
		image := fields[0]
		context := filepath.Clean(filepath.FromSlash(fields[1]))
		if filepath.IsAbs(context) || context == ".." || strings.HasPrefix(context, ".."+string(os.PathSeparator)) {
			return nil, fmt.Errorf("镜像清单第 %d 行构建上下文越界: %s", lineNo+1, fields[1])
		}
		absolute := filepath.Join(sourceDir, context)
		if !pathWithin(sourceDir, absolute) {
			return nil, fmt.Errorf("镜像清单第 %d 行构建上下文越界: %s", lineNo+1, fields[1])
		}
		name, tag := splitImage(image)
		entry := CatalogEntry{
			SceneKey: sceneKeyFromContext(context),
			Image:    image,
			Tag:      tag,
			Context:  filepath.ToSlash(context),
			Name:     name,
		}
		enrichEntry(&entry, decls)
		entries = append(entries, entry)
		seen[image] = struct{}{}
	}
	if len(entries) == 0 {
		return nil, fmt.Errorf("镜像清单为空：%s", manifestPath)
	}
	// 场景可能声明了 images.txt 之外的镜像（如示例场景）：仍列入目录便于管理端
	// 看到就绪状态，但 Context 为空，构建接口会明确拒绝。
	for _, decl := range decls {
		for _, target := range decl.Targets {
			if _, ok := seen[target.Image]; ok {
				continue
			}
			seen[target.Image] = struct{}{}
			name, tag := splitImage(target.Image)
			entries = append(entries, CatalogEntry{
				SceneKey: decl.Key, SceneName: decl.Name, SceneVersion: decl.Version,
				TargetKey: target.Key, TargetName: target.Name,
				Image: target.Image, Name: name, Tag: tag,
			})
		}
	}
	return entries, nil
}

// loadSceneDecls 读取 scenes/*/scene.yaml 的场景名、版本与靶标声明。
func loadSceneDecls(sourceDir string) []sceneDecl {
	paths, err := filepath.Glob(filepath.Join(sourceDir, "scenes", "*", "scene.yaml"))
	if err != nil {
		return nil
	}
	sort.Strings(paths)
	decls := make([]sceneDecl, 0, 16)
	for _, path := range paths {
		raw, err := os.ReadFile(path)
		if err != nil {
			continue
		}
		manifest, err := scene.ParseManifest(raw)
		if err != nil {
			continue
		}
		decls = append(decls, sceneDecl{
			Key: manifest.Key, Name: manifest.Name, Version: manifest.Semver,
			Targets: manifest.Targets,
		})
	}
	return decls
}

// enrichEntry 用场景声明补齐场景名、版本与靶标 key/名称。
func enrichEntry(entry *CatalogEntry, decls []sceneDecl) {
	for _, decl := range decls {
		if decl.Key != entry.SceneKey {
			continue
		}
		entry.SceneName = decl.Name
		entry.SceneVersion = decl.Version
		for _, target := range decl.Targets {
			if target.Image == entry.Image {
				entry.TargetKey = target.Key
				entry.TargetName = target.Name
				return
			}
		}
		return
	}
}

// splitImage 拆分镜像名与固定标签，兼容 registry:5000/name:tag 形式。
func splitImage(ref string) (name, tag string) {
	lastSlash := strings.LastIndex(ref, "/")
	lastColon := strings.LastIndex(ref, ":")
	if lastColon > lastSlash {
		return ref[:lastColon], ref[lastColon+1:]
	}
	return ref, "latest"
}

// sceneKeyFromContext 从 scenes/<key>/... 推导场景 key。
func sceneKeyFromContext(context string) string {
	parts := strings.Split(filepath.ToSlash(context), "/")
	if len(parts) >= 2 && parts[0] == "scenes" {
		return parts[1]
	}
	return ""
}

func pathWithin(base, target string) bool {
	if target == base {
		return true
	}
	return strings.HasPrefix(target, base+string(os.PathSeparator))
}
