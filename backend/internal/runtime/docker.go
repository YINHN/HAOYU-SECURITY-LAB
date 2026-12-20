package runtime

import (
	"archive/tar"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"log/slog"
	"net"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"time"
)

// Docker 是基于 Docker Engine HTTP API 的运行时实现。
// 只依赖 unix socket / TCP，不引入 SDK，便于离线环境与版本可控。
type Docker struct {
	base       string
	client     *http.Client
	publicHost string
	bindHost   string
	network    string
	portStart  int
	portEnd    int
	portMu     sync.Mutex
	portNext   int
	log        *slog.Logger
}

// Option 调整 Docker 运行时行为。
type Option func(*Docker)

// WithPortRange 指定靶标容器使用的宿主端口段（闭区间）。
// 容器化 DinD 部署需要固定端口段，由 dind 统一发布到外层；start<=0 表示交给 Docker 随机分配。
func WithPortRange(start, end int) Option {
	return func(d *Docker) {
		if start > 0 && end >= start {
			d.portStart, d.portEnd, d.portNext = start, end, start
		}
	}
}

// NewDocker 构造 Docker 运行时。dockerHost 支持 unix:// 与 tcp://。
// bindHost 限制容器端口监听地址；容器化部署应使用 0.0.0.0，让 dind 的端口发布可到达。
func NewDocker(dockerHost, publicHost, bindHost, network string, logger *slog.Logger, opts ...Option) (*Docker, error) {
	dockerHost = strings.TrimSpace(dockerHost)
	if dockerHost == "" {
		dockerHost = "unix:///var/run/docker.sock"
	}
	bindHost = strings.TrimSpace(bindHost)
	if bindHost == "" {
		bindHost = "127.0.0.1"
	}

	docker := &Docker{publicHost: publicHost, bindHost: bindHost, network: network, log: logger}
	for _, opt := range opts {
		opt(docker)
	}

	dialer := &net.Dialer{Timeout: 5 * time.Second}
	switch {
	case strings.HasPrefix(dockerHost, "unix://"):
		socket := strings.TrimPrefix(dockerHost, "unix://")
		transport := &http.Transport{
			DialContext: func(ctx context.Context, _, _ string) (net.Conn, error) {
				return dialer.DialContext(ctx, "unix", socket)
			},
			MaxIdleConns:    16,
			IdleConnTimeout: 90 * time.Second,
		}
		docker.base = "http://docker"
		docker.client = &http.Client{Transport: transport}
		return docker, nil
	case strings.HasPrefix(dockerHost, "tcp://"), strings.HasPrefix(dockerHost, "http://"):
		addr := strings.TrimPrefix(strings.TrimPrefix(dockerHost, "tcp://"), "http://")
		docker.base = "http://" + addr
		// 不设置 Client.Timeout：终端 exec 为长连接，超时由各请求的 context 控制。
		docker.client = &http.Client{Transport: &http.Transport{MaxIdleConns: 16}}
		return docker, nil
	default:
		return nil, fmt.Errorf("不支持的 docker_host: %q", dockerHost)
	}
}

// Name 返回驱动名。
func (d *Docker) Name() string { return "docker" }

// Available 检查守护进程可达，且目标网络已存在。
func (d *Docker) Available(ctx context.Context) error {
	probeCtx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	if _, err := d.request(probeCtx, http.MethodGet, "/_ping", nil, nil); err != nil {
		return fmt.Errorf("docker daemon 不可达: %w", err)
	}
	if d.network == "" {
		return nil
	}
	resp, err := d.request(probeCtx, http.MethodGet, "/networks/"+url.PathEscape(d.network), nil, nil)
	if err != nil {
		return fmt.Errorf("容器网络 %s 不可用: %w", d.network, err)
	}
	defer func() { _ = resp.Body.Close() }()
	if resp.StatusCode == http.StatusNotFound {
		return fmt.Errorf("容器网络 %s 不存在（平台启动时会自动创建，请确认 dind 可用后重启 hysl-server）", d.network)
	}
	return nil
}

// EnsureNetwork 在缺失时创建桥接网络，保证实例间网络隔离策略可落地。
func (d *Docker) EnsureNetwork(ctx context.Context) error {
	if d.network == "" {
		return nil
	}
	resp, err := d.request(ctx, http.MethodGet, "/networks/"+url.PathEscape(d.network), nil, nil)
	if err != nil {
		return err
	}
	_ = resp.Body.Close()
	if resp.StatusCode == http.StatusOK {
		return nil
	}
	payload := map[string]any{
		"Name":           d.network,
		"Driver":         "bridge",
		"CheckDuplicate": true,
		"Options":        map[string]string{"com.docker.network.bridge.enable_icc": "true"},
		"Labels":         map[string]string{"hysl.managed": "true"},
	}
	resp, err = d.request(ctx, http.MethodPost, "/networks/create", payload, nil)
	if err != nil {
		return err
	}
	defer func() { _ = resp.Body.Close() }()
	if resp.StatusCode >= 300 {
		return fmt.Errorf("创建容器网络失败: HTTP %d", resp.StatusCode)
	}
	d.log.Info("docker network created", "network", d.network)
	return nil
}

// Create 创建容器（不启动），并解析端口映射。
// 配置了固定端口段时，在同一段内轮询分配宿主端口，冲突时自动重试。
func (d *Docker) Create(ctx context.Context, spec Spec) (*Handle, error) {
	portKey := fmt.Sprintf("%d/tcp", spec.InternalPort)
	env := make([]string, 0, len(spec.Env))
	for key, value := range spec.Env {
		env = append(env, key+"="+value)
	}

	attempts := 1
	if d.portStart > 0 && d.portEnd >= d.portStart {
		attempts = d.portEnd - d.portStart + 1
		if attempts > 256 {
			attempts = 256
		}
	}

	var lastErr error
	for attempt := 0; attempt < attempts; attempt++ {
		hostPort, ranged := d.nextHostPort()
		hostConfig := map[string]any{
			"PortBindings":  map[string]any{portKey: []map[string]string{{"HostIp": d.bindHost, "HostPort": hostPort}}},
			"AutoRemove":    false,
			"RestartPolicy": map[string]string{"Name": "no"},
			"NetworkMode":   d.networkOrDefault(),
		}
		if spec.CPU > 0 {
			hostConfig["NanoCpus"] = int64(spec.CPU * 1e9)
		}
		if spec.MemoryMB > 0 {
			hostConfig["Memory"] = int64(spec.MemoryMB) * 1024 * 1024
		}
		payload := map[string]any{
			"Image":        spec.Image,
			"Env":          env,
			"Labels":       spec.Labels,
			"ExposedPorts": map[string]any{portKey: struct{}{}},
			"Tty":          false,
			"HostConfig":   hostConfig,
		}
		var created struct {
			ID string `json:"Id"`
		}
		resp, err := d.request(ctx, http.MethodPost, "/containers/create?name="+url.QueryEscape(spec.Name), payload, &created)
		if err != nil {
			return nil, err
		}
		body, _ := io.ReadAll(io.LimitReader(resp.Body, 512))
		_ = resp.Body.Close()
		if resp.StatusCode < 300 {
			return &Handle{ID: created.ID}, nil
		}
		message := strings.TrimSpace(string(body))
		if message == "" {
			message = resp.Status
		}
		lastErr = fmt.Errorf("创建容器失败（镜像 %s）: HTTP %d: %s", spec.Image, resp.StatusCode, message)
		if !ranged || !portConflict(message) {
			return nil, lastErr
		}
	}
	return nil, lastErr
}

// nextHostPort 在配置的端口段内轮询取下一个候选端口；未配置时返回空串交给 Docker 分配。
func (d *Docker) nextHostPort() (string, bool) {
	if d.portStart <= 0 || d.portEnd < d.portStart {
		return "", false
	}
	d.portMu.Lock()
	defer d.portMu.Unlock()
	port := d.portNext
	if port < d.portStart || port > d.portEnd {
		port = d.portStart
	}
	d.portNext = port + 1
	if d.portNext > d.portEnd {
		d.portNext = d.portStart
	}
	return strconv.Itoa(port), true
}

// portConflict 判断 Docker 返回是否为端口占用，占用时可换端口重试。
func portConflict(message string) bool {
	lower := strings.ToLower(message)
	return strings.Contains(lower, "port is already allocated") ||
		strings.Contains(lower, "address already in use") ||
		strings.Contains(lower, "bind for") ||
		strings.Contains(lower, "ports are not available")
}

// Start 启动容器并解析宿主端口，生成访问地址。
func (d *Docker) Start(ctx context.Context, id string) error {
	resp, err := d.request(ctx, http.MethodPost, "/containers/"+id+"/start", nil, nil)
	if err != nil {
		return err
	}
	defer func() { _ = resp.Body.Close() }()
	if resp.StatusCode >= 300 && resp.StatusCode != http.StatusNotModified {
		return fmt.Errorf("启动容器失败: HTTP %d", resp.StatusCode)
	}
	return nil
}

// Address 查询容器映射端口并拼装访问地址。
func (d *Docker) Address(ctx context.Context, id, scheme string, internalPort int) (string, error) {
	port, err := d.inspectPort(ctx, id, internalPort)
	if err != nil {
		return "", err
	}
	if scheme == "" {
		scheme = "http"
	}
	return fmt.Sprintf("%s://%s:%d", scheme, d.publicHost, port), nil
}

// inspectPort 查询容器映射到宿主机的端口。
func (d *Docker) inspectPort(ctx context.Context, id string, internalPort int) (int, error) {
	var detail struct {
		NetworkSettings struct {
			Ports map[string][]struct {
				HostIP   string `json:"HostIp"`
				HostPort string `json:"HostPort"`
			} `json:"Ports"`
		} `json:"NetworkSettings"`
	}
	resp, err := d.request(ctx, http.MethodGet, "/containers/"+id+"/json", nil, &detail)
	if err != nil {
		return 0, err
	}
	defer func() { _ = resp.Body.Close() }()
	bindings := detail.NetworkSettings.Ports[fmt.Sprintf("%d/tcp", internalPort)]
	if len(bindings) == 0 || bindings[0].HostPort == "" {
		return 0, fmt.Errorf("容器未暴露端口 %d", internalPort)
	}
	port, err := strconv.Atoi(bindings[0].HostPort)
	if err != nil {
		return 0, fmt.Errorf("解析宿主端口失败: %w", err)
	}
	return port, nil
}

// AccessURL 拼装靶标访问地址。
func (d *Docker) AccessURL(scheme string, port int) string {
	if scheme == "" {
		scheme = "http"
	}
	return fmt.Sprintf("%s://%s:%d", scheme, d.publicHost, port)
}

// ImageStatus 查询镜像是否已导入本机 Docker，作为离线构建产物的就绪状态。
func (d *Docker) ImageStatus(ctx context.Context, image string) (ImageStatus, error) {
	status := ImageStatus{Ref: image, CheckedAt: time.Now().UTC()}
	if strings.TrimSpace(image) == "" {
		status.State = "error"
		status.Message = "镜像引用为空"
		return status, nil
	}
	var detail struct {
		ID   string `json:"Id"`
		Size int64  `json:"Size"`
	}
	resp, err := d.request(ctx, http.MethodGet, "/images/"+url.PathEscape(image)+"/json", nil, &detail)
	if err != nil {
		status.State = "error"
		status.Message = err.Error()
		return status, nil
	}
	defer func() { _ = resp.Body.Close() }()
	switch {
	case resp.StatusCode == http.StatusOK:
		status.State = "ready"
		status.Present = true
		status.ImageID = detail.ID
		status.Size = detail.Size
	case resp.StatusCode == http.StatusNotFound:
		status.State = "missing"
		status.Message = "镜像未导入本机运行时，请先执行 scenes/images/build-all.sh 或离线导入"
	default:
		status.State = "error"
		status.Message = fmt.Sprintf("查询镜像失败: HTTP %d", resp.StatusCode)
	}
	return status, nil
}

// Stop 停止容器，已停止视为成功。
func (d *Docker) Stop(ctx context.Context, id string) error {
	resp, err := d.request(ctx, http.MethodPost, "/containers/"+id+"/stop?t=5", nil, nil)
	if err != nil {
		return err
	}
	defer func() { _ = resp.Body.Close() }()
	if resp.StatusCode >= 300 && resp.StatusCode != http.StatusNotModified && resp.StatusCode != http.StatusNotFound {
		return fmt.Errorf("停止容器失败: HTTP %d", resp.StatusCode)
	}
	return nil
}

// Remove 强制删除容器与匿名卷，保证授权到期不可残留。
func (d *Docker) Remove(ctx context.Context, id string) error {
	resp, err := d.request(ctx, http.MethodDelete, "/containers/"+id+"?force=1&v=1", nil, nil)
	if err != nil {
		return err
	}
	defer func() { _ = resp.Body.Close() }()
	if resp.StatusCode >= 300 && resp.StatusCode != http.StatusNotFound {
		return fmt.Errorf("删除容器失败: HTTP %d", resp.StatusCode)
	}
	return nil
}

// Exec 附着交互式终端（TTY 模式，原始字节流）。
func (d *Docker) Exec(ctx context.Context, id string, opts ExecOptions) (Session, error) {
	cmd := opts.Cmd
	if len(cmd) == 0 {
		cmd = []string{"/bin/sh", "-lc", "exec bash 2>/dev/null || exec sh"}
	}
	payload := map[string]any{
		"AttachStdin":  true,
		"AttachStdout": true,
		"AttachStderr": true,
		"Tty":          true,
		"Cmd":          cmd,
	}
	if len(opts.Env) > 0 {
		payload["Env"] = opts.Env
	}
	var created struct {
		ID string `json:"Id"`
	}
	resp, err := d.request(ctx, http.MethodPost, "/containers/"+id+"/exec", payload, &created)
	if err != nil {
		return nil, err
	}
	_ = resp.Body.Close()
	if resp.StatusCode >= 300 || created.ID == "" {
		return nil, fmt.Errorf("创建终端会话失败: HTTP %d", resp.StatusCode)
	}

	body, err := json.Marshal(map[string]any{"Detach": false, "Tty": true})
	if err != nil {
		return nil, err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, d.base+"/exec/"+created.ID+"/start", bytes.NewReader(body))
	if err != nil {
		return nil, err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Connection", "Upgrade")
	req.Header.Set("Upgrade", "tcp")

	upgradeResp, err := d.client.Do(req)
	if err != nil {
		return nil, fmt.Errorf("附着终端失败: %w", err)
	}
	// Docker 对 hijack 请求返回 101，响应体即双向连接。
	stream, ok := upgradeResp.Body.(io.ReadWriteCloser)
	if upgradeResp.StatusCode != http.StatusSwitchingProtocols || !ok {
		_ = upgradeResp.Body.Close()
		return nil, fmt.Errorf("终端附着未升级为双向流: HTTP %d", upgradeResp.StatusCode)
	}
	session := &dockerSession{stream: stream, execID: created.ID, docker: d}
	if opts.Cols > 0 && opts.Rows > 0 {
		if err := session.Resize(ctx, opts.Cols, opts.Rows); err != nil {
			d.log.Warn("initial terminal resize failed", "error", err)
		}
	}
	return session, nil
}

func (d *Docker) networkOrDefault() string {
	if d.network == "" {
		return "bridge"
	}
	return d.network
}

// request 发送 JSON 请求；out 非空时解析响应体。
func (d *Docker) request(ctx context.Context, method, path string, payload any, out any) (*http.Response, error) {
	var body io.Reader
	if payload != nil {
		raw, err := json.Marshal(payload)
		if err != nil {
			return nil, err
		}
		body = bytes.NewReader(raw)
	}
	req, err := http.NewRequestWithContext(ctx, method, d.base+path, body)
	if err != nil {
		return nil, err
	}
	if payload != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	resp, err := d.client.Do(req)
	if err != nil {
		return nil, err
	}
	if out != nil && resp.StatusCode < 300 {
		defer func() { _ = resp.Body.Close() }()
		if err := json.NewDecoder(resp.Body).Decode(out); err != nil && err != io.EOF {
			return resp, err
		}
	}
	return resp, nil
}

// BuildImage 通过 Docker Engine /build 接口构建镜像。
// 上下文目录会被打包为 tar 流式发送，避免在宿主机依赖 docker CLI。
func (d *Docker) BuildImage(ctx context.Context, image, contextDir string, logf func(string)) error {
	if strings.TrimSpace(image) == "" {
		return fmt.Errorf("镜像名为空")
	}
	if strings.TrimSpace(contextDir) == "" {
		return fmt.Errorf("构建上下文为空")
	}
	if info, err := os.Stat(filepath.Join(contextDir, "Dockerfile")); err != nil || info.IsDir() {
		return fmt.Errorf("构建上下文缺少 Dockerfile: %s", contextDir)
	}
	body, err := tarDirectory(ctx, contextDir)
	if err != nil {
		return fmt.Errorf("打包构建上下文失败: %w", err)
	}
	defer func() { _ = body.Close() }()

	query := url.Values{}
	query.Set("t", image)
	query.Set("dockerfile", "Dockerfile")
	query.Set("rm", "1")
	query.Set("forcerm", "1")
	query.Set("pull", "0")
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, d.base+"/build?"+query.Encode(), body)
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/x-tar")
	resp, err := d.client.Do(req)
	if err != nil {
		return err
	}
	defer func() { _ = resp.Body.Close() }()
	if resp.StatusCode >= 300 {
		raw, _ := io.ReadAll(io.LimitReader(resp.Body, 1024))
		return fmt.Errorf("构建镜像 %s 失败: HTTP %d: %s", image, resp.StatusCode, strings.TrimSpace(string(raw)))
	}

	var failure string
	decoder := json.NewDecoder(resp.Body)
	for {
		var event struct {
			Stream      string `json:"stream"`
			Error       string `json:"error"`
			ErrorDetail *struct {
				Message string `json:"message"`
			} `json:"errorDetail"`
		}
		if err := decoder.Decode(&event); err != nil {
			if errors.Is(err, io.EOF) {
				break
			}
			return fmt.Errorf("解析镜像构建输出失败: %w", err)
		}
		emitImageLog(logf, event.Stream)
		if event.Error != "" {
			failure = event.Error
		} else if event.ErrorDetail != nil && event.ErrorDetail.Message != "" {
			failure = event.ErrorDetail.Message
		}
	}
	if failure != "" {
		return fmt.Errorf("构建镜像 %s 失败: %s", image, failure)
	}
	return nil
}

// LoadImage 通过 Docker Engine /images/load 流式导入镜像 tar（支持 gzip）。
func (d *Docker) LoadImage(ctx context.Context, body io.Reader) ([]string, error) {
	if body == nil {
		return nil, fmt.Errorf("镜像文件为空")
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, d.base+"/images/load", body)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Content-Type", "application/x-tar")
	resp, err := d.client.Do(req)
	if err != nil {
		return nil, err
	}
	defer func() { _ = resp.Body.Close() }()
	if resp.StatusCode >= 300 {
		raw, _ := io.ReadAll(io.LimitReader(resp.Body, 1024))
		return nil, fmt.Errorf("导入镜像失败: HTTP %d: %s", resp.StatusCode, strings.TrimSpace(string(raw)))
	}

	var failure string
	refs := make([]string, 0, 4)
	seen := map[string]struct{}{}
	decoder := json.NewDecoder(resp.Body)
	for {
		var event struct {
			Stream      string `json:"stream"`
			Error       string `json:"error"`
			ErrorDetail *struct {
				Message string `json:"message"`
			} `json:"errorDetail"`
		}
		if err := decoder.Decode(&event); err != nil {
			if errors.Is(err, io.EOF) {
				break
			}
			return nil, fmt.Errorf("解析镜像导入输出失败: %w", err)
		}
		if event.Error != "" {
			failure = event.Error
		} else if event.ErrorDetail != nil && event.ErrorDetail.Message != "" {
			failure = event.ErrorDetail.Message
		}
		for _, line := range strings.Split(event.Stream, "\n") {
			line = strings.TrimSpace(line)
			ref := ""
			switch {
			case strings.HasPrefix(line, "Loaded image: "):
				ref = strings.TrimSpace(strings.TrimPrefix(line, "Loaded image: "))
			case strings.HasPrefix(line, "Loaded image ID: "):
				ref = strings.TrimSpace(strings.TrimPrefix(line, "Loaded image ID: "))
			}
			if ref == "" {
				continue
			}
			if _, ok := seen[ref]; ok {
				continue
			}
			seen[ref] = struct{}{}
			refs = append(refs, ref)
		}
	}
	if failure != "" {
		return nil, fmt.Errorf("导入镜像失败: %s", failure)
	}
	return refs, nil
}

// tarDirectory 将目录打包为 tar 流，供 Docker /build 使用。
func tarDirectory(ctx context.Context, root string) (io.ReadCloser, error) {
	reader, writer := io.Pipe()
	go func() {
		archive := tar.NewWriter(writer)
		walkErr := filepath.WalkDir(root, func(path string, entry fs.DirEntry, err error) error {
			if err != nil {
				return err
			}
			if ctxErr := ctx.Err(); ctxErr != nil {
				return ctxErr
			}
			rel, err := filepath.Rel(root, path)
			if err != nil {
				return err
			}
			if rel == "." {
				return nil
			}
			info, err := entry.Info()
			if err != nil {
				return err
			}
			link := ""
			if info.Mode()&os.ModeSymlink != 0 {
				link, err = os.Readlink(path)
				if err != nil {
					return err
				}
			}
			header, err := tar.FileInfoHeader(info, link)
			if err != nil {
				return err
			}
			header.Name = filepath.ToSlash(rel)
			if entry.IsDir() {
				header.Name += "/"
			}
			if err := archive.WriteHeader(header); err != nil {
				return err
			}
			if !entry.Type().IsRegular() {
				return nil
			}
			file, err := os.Open(path)
			if err != nil {
				return err
			}
			_, copyErr := io.Copy(archive, file)
			closeErr := file.Close()
			if copyErr != nil {
				return copyErr
			}
			return closeErr
		})
		if walkErr != nil {
			_ = writer.CloseWithError(walkErr)
			return
		}
		if err := archive.Close(); err != nil {
			_ = writer.CloseWithError(err)
			return
		}
		_ = writer.Close()
	}()
	return reader, nil
}

func emitImageLog(logf func(string), chunk string) {
	if logf == nil || chunk == "" {
		return
	}
	for _, line := range strings.Split(strings.TrimRight(chunk, "\n"), "\n") {
		line = strings.TrimSpace(line)
		if line != "" {
			logf(line)
		}
	}
}

// dockerSession 是 hijack 后的双向流。
type dockerSession struct {
	stream io.ReadWriteCloser
	execID string
	docker *Docker
}

// Read 读取终端输出。
func (s *dockerSession) Read(p []byte) (int, error) { return s.stream.Read(p) }

// Write 写入终端输入。
func (s *dockerSession) Write(p []byte) (int, error) { return s.stream.Write(p) }

// Close 关闭终端流。
func (s *dockerSession) Close() error { return s.stream.Close() }

// Resize 调整终端窗口大小。
func (s *dockerSession) Resize(ctx context.Context, cols, rows uint16) error {
	path := fmt.Sprintf("/exec/%s/resize?h=%d&w=%d", s.execID, rows, cols)
	resp, err := s.docker.request(ctx, http.MethodPost, path, nil, nil)
	if err != nil {
		return err
	}
	return resp.Body.Close()
}
