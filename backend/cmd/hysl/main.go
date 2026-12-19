// hysl 是场景工具链：本地校验、打包、检查与发布场景包。
//
// 典型流程：
//
//	hysl validate ./scenes/demo-web-rce
//	hysl pack ./scenes/demo-web-rce -o dist/demo-web-rce.hyslpkg
//	hysl inspect dist/demo-web-rce.hyslpkg
//	hysl publish dist/demo-web-rce.hyslpkg --server http://127.0.0.1:8080 --token $TOKEN --publish
package main

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"mime/multipart"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/spf13/cobra"

	"github.com/YINHN/HAOYU-SECURITY-LAB/backend/internal/scene"
)

var version = "dev"

func main() {
	root := &cobra.Command{
		Use:           "hysl",
		Short:         "浩宇攻防实验室 场景工具链",
		Version:       version,
		SilenceUsage:  true,
		SilenceErrors: true,
	}
	root.AddCommand(validateCmd(), packCmd(), inspectCmd(), publishCmd())
	if err := root.Execute(); err != nil {
		fmt.Fprintln(os.Stderr, "错误:", err)
		os.Exit(1)
	}
}

func validateCmd() *cobra.Command {
	return &cobra.Command{
		Use:   "validate <目录|场景包>",
		Short: "校验 scene.yaml 或 .hyslpkg 的元数据与结构",
		Args:  cobra.ExactArgs(1),
		RunE: func(cmd *cobra.Command, args []string) error {
			manifest, err := loadManifest(args[0])
			if err != nil {
				return err
			}
			fmt.Printf("校验通过: %s %s (%s/%s/%s)\n", manifest.Key, manifest.Semver, manifest.Type, manifest.KnowledgeDomain, manifest.Depth)
			fmt.Printf("  靶标 %d 个, 关卡 %d 个, 技能点 %d 个, 攻击阶段 %d 个\n",
				len(manifest.Targets), len(manifest.Objectives), len(manifest.SkillPoints), len(manifest.AttackPath))
			return nil
		},
	}
}

func packCmd() *cobra.Command {
	var output string
	command := &cobra.Command{
		Use:   "pack <目录>",
		Short: "打包为可离线导入的 .hyslpkg",
		Args:  cobra.ExactArgs(1),
		RunE: func(cmd *cobra.Command, args []string) error {
			dir := args[0]
			if output == "" {
				manifest, err := loadManifest(dir)
				if err != nil {
					return err
				}
				output = filepath.Join(dir, "dist", fmt.Sprintf("%s-%s.hyslpkg", manifest.Key, manifest.Semver))
			}
			pkg, err := scene.Pack(dir, output)
			if err != nil {
				return err
			}
			fmt.Printf("打包完成: %s\n  sha256=%s\n  size=%d bytes\n", pkg.Path, pkg.SHA256, pkg.Size)
			return nil
		},
	}
	command.Flags().StringVarP(&output, "output", "o", "", "输出文件路径")
	return command
}

func inspectCmd() *cobra.Command {
	return &cobra.Command{
		Use:   "inspect <场景包>",
		Short: "查看场景包清单、校验和与文件列表",
		Args:  cobra.ExactArgs(1),
		RunE: func(cmd *cobra.Command, args []string) error {
			pkg, err := scene.ReadPackage(args[0])
			if err != nil {
				return err
			}
			manifest := pkg.Manifest
			fmt.Printf("场景: %s (%s)\n版本: %s\n类型: %s  知识域: %s  深度: %s\nSHA256: %s\n大小: %d bytes\n",
				manifest.Name, manifest.Key, manifest.Semver, manifest.Type, manifest.KnowledgeDomain, manifest.Depth, pkg.SHA256, pkg.Size)
			fmt.Println("靶标:")
			for _, target := range manifest.Targets {
				fmt.Printf("  - %-14s %s:%d (%s, %s)\n", target.Key, target.Image, target.InternalPort, target.Scheme, target.Channel)
			}
			fmt.Println("关卡:")
			for _, objective := range manifest.Objectives {
				fmt.Printf("  - %-14s %d 分 技能点=%s\n", objective.Key, objective.Points, strings.Join(objective.SkillPoints, ","))
			}
			fmt.Printf("文件 %d 个\n", len(pkg.Files))
			return nil
		},
	}
}

func publishCmd() *cobra.Command {
	var (
		server      string
		token       string
		grayPercent int
		publish     bool
		insecureTLS bool
	)
	command := &cobra.Command{
		Use:   "publish <场景包>",
		Short: "上传场景包到平台，可选灰度与直接上架",
		Args:  cobra.ExactArgs(1),
		RunE: func(cmd *cobra.Command, args []string) error {
			if token == "" {
				token = os.Getenv("HYSL_TOKEN")
			}
			if token == "" {
				return fmt.Errorf("缺少访问令牌：使用 --token 或设置 HYSL_TOKEN")
			}
			client := &http.Client{Timeout: 5 * time.Minute}
			upload, err := uploadPackage(client, server, token, args[0])
			if err != nil {
				return err
			}
			fmt.Printf("上传成功: scene=%s semver=%s state=%s versionId=%s\n",
				upload["sceneKey"], upload["semver"], upload["state"], upload["versionId"])

			versionID, _ := upload["versionId"].(string)
			if grayPercent > 0 {
				if err := postJSON(client, server, token, fmt.Sprintf("/api/v1/scenes/versions/%s/gray", versionID), map[string]any{"percent": grayPercent}); err != nil {
					return err
				}
				fmt.Printf("已进入灰度: %d%%\n", grayPercent)
			}
			if publish {
				if err := postJSON(client, server, token, fmt.Sprintf("/api/v1/scenes/versions/%s/publish", versionID), nil); err != nil {
					return err
				}
				fmt.Println("已上架，流量原子切换，无需重启")
			}
			return nil
		},
	}
	command.Flags().StringVar(&server, "server", "http://127.0.0.1:8080", "平台地址")
	command.Flags().StringVar(&token, "token", "", "访问令牌（或 HYSL_TOKEN）")
	command.Flags().IntVar(&grayPercent, "gray", 0, "灰度比例 0-100")
	command.Flags().BoolVar(&publish, "publish", false, "上传后直接上架")
	command.Flags().BoolVar(&insecureTLS, "insecure", false, "跳过 TLS 校验（仅内网自签证书）")
	return command
}

func loadManifest(path string) (*scene.Manifest, error) {
	info, err := os.Stat(path)
	if err != nil {
		return nil, err
	}
	if info.IsDir() {
		raw, err := os.ReadFile(filepath.Join(path, scene.ManifestFileName))
		if err != nil {
			return nil, err
		}
		return scene.ParseManifest(raw)
	}
	pkg, err := scene.ReadPackage(path)
	if err != nil {
		return nil, err
	}
	return pkg.Manifest, nil
}

func uploadPackage(client *http.Client, server, token, path string) (map[string]any, error) {
	file, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	defer func() { _ = file.Close() }()

	body := &bytes.Buffer{}
	writer := multipart.NewWriter(body)
	part, err := writer.CreateFormFile("package", filepath.Base(path))
	if err != nil {
		return nil, err
	}
	if _, err := io.Copy(part, file); err != nil {
		return nil, err
	}
	if err := writer.Close(); err != nil {
		return nil, err
	}

	request, err := http.NewRequest(http.MethodPost, strings.TrimRight(server, "/")+"/api/v1/scenes/packages", body)
	if err != nil {
		return nil, err
	}
	request.Header.Set("Content-Type", writer.FormDataContentType())
	request.Header.Set("Authorization", "Bearer "+token)
	response, err := client.Do(request)
	if err != nil {
		return nil, err
	}
	defer func() { _ = response.Body.Close() }()
	return decodeEnvelope(response)
}

func postJSON(client *http.Client, server, token, path string, payload any) error {
	var body io.Reader
	if payload != nil {
		raw, err := json.Marshal(payload)
		if err != nil {
			return err
		}
		body = bytes.NewReader(raw)
	}
	request, err := http.NewRequest(http.MethodPost, strings.TrimRight(server, "/")+path, body)
	if err != nil {
		return err
	}
	request.Header.Set("Authorization", "Bearer "+token)
	if payload != nil {
		request.Header.Set("Content-Type", "application/json")
	}
	response, err := client.Do(request)
	if err != nil {
		return err
	}
	defer func() { _ = response.Body.Close() }()
	_, err = decodeEnvelope(response)
	return err
}

func decodeEnvelope(response *http.Response) (map[string]any, error) {
	var envelope struct {
		Code    string         `json:"code"`
		Message string         `json:"message"`
		Data    map[string]any `json:"data"`
	}
	if err := json.NewDecoder(response.Body).Decode(&envelope); err != nil {
		return nil, fmt.Errorf("响应解析失败 (HTTP %d): %w", response.StatusCode, err)
	}
	if response.StatusCode >= 300 {
		return nil, fmt.Errorf("%s: %s", envelope.Code, envelope.Message)
	}
	return envelope.Data, nil
}
