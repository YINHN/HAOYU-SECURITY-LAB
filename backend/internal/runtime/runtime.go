// Package runtime 抽象靶标容器运行时，平台只依赖该接口，便于替换实现。
package runtime

import (
	"context"
	"io"
	"time"
)

// Spec 是实例化靶标所需的规格。
type Spec struct {
	Name         string
	Image        string
	Env          map[string]string
	Labels       map[string]string
	Network      string
	Scheme       string
	InternalPort int
	CPU          float64
	MemoryMB     int
}

// Handle 是已创建的容器句柄。
type Handle struct {
	ID        string
	AccessURL string
	HostPort  int
}

// ExecOptions 是进入容器终端的参数。
type ExecOptions struct {
	Cmd  []string
	Env  []string
	Cols uint16
	Rows uint16
}

// Session 是双向终端会话。
type Session interface {
	io.ReadWriteCloser
	Resize(ctx context.Context, cols, rows uint16) error
}

// ImageStatus 是靶标镜像在本机运行时中的构建产物状态。
// 离线环境由 scenes/images/build-all.sh 构建并导入，接口反映的是「是否已就绪」。
type ImageStatus struct {
	Ref       string    `json:"ref"`
	State     string    `json:"state"` // ready | missing | unavailable | error
	Present   bool      `json:"present"`
	ImageID   string    `json:"imageId,omitempty"`
	Size      int64     `json:"size,omitempty"`
	Message   string    `json:"message,omitempty"`
	CheckedAt time.Time `json:"checkedAt"`
}

// Runtime 是容器运行时能力集合。
type Runtime interface {
	// Name 返回驱动名，用于健康检查与审计。
	Name() string
	// Available 检查运行时是否可用（socket 可达、网络存在）。
	Available(ctx context.Context) error
	// Create 创建容器但不启动。
	Create(ctx context.Context, spec Spec) (*Handle, error)
	// Start 启动容器。
	Start(ctx context.Context, id string) error
	// Address 返回靶标对演练网络暴露的访问地址。
	Address(ctx context.Context, id, scheme string, internalPort int) (string, error)
	// Stop 停止容器。
	Stop(ctx context.Context, id string) error
	// Remove 删除容器及其匿名卷。
	Remove(ctx context.Context, id string) error
	// Exec 创建并附着交互式终端。
	Exec(ctx context.Context, id string, opts ExecOptions) (Session, error)
	// ImageStatus 查询镜像是否已在本机就绪（构建产物状态）。
	ImageStatus(ctx context.Context, image string) (ImageStatus, error)
	// BuildImage 使用本地构建上下文构建镜像，日志通过 logf 逐行回调。
	BuildImage(ctx context.Context, image, contextDir string, logf func(string)) error
	// LoadImage 流式导入 docker save 产物（tar 或 tar.gz），返回载入的镜像引用。
	LoadImage(ctx context.Context, body io.Reader) ([]string, error)
}
