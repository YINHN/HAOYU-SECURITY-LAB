package runtime

import (
	"context"
	"errors"
	"io"
	"time"
)

// ErrDisabled 表示运行时被配置为关闭。
var ErrDisabled = errors.New("容器运行时已关闭（runtime.driver=disabled）")

// Disabled 是显式关闭容器运行的实现，用于纯控制面联调与文档演示。
type Disabled struct{}

// Name 返回驱动名。
func (Disabled) Name() string { return "disabled" }

// Available 始终返回不可用。
func (Disabled) Available(context.Context) error { return ErrDisabled }

// Create 返回不可用错误。
func (Disabled) Create(context.Context, Spec) (*Handle, error) { return nil, ErrDisabled }

// Start 返回不可用错误。
func (Disabled) Start(context.Context, string) error { return ErrDisabled }

// Address 返回不可用错误。
func (Disabled) Address(context.Context, string, string, int) (string, error) { return "", ErrDisabled }

// Stop 返回不可用错误。
func (Disabled) Stop(context.Context, string) error { return ErrDisabled }

// Remove 返回不可用错误。
func (Disabled) Remove(context.Context, string) error { return ErrDisabled }

// Exec 返回不可用错误。
func (Disabled) Exec(context.Context, string, ExecOptions) (Session, error) { return nil, ErrDisabled }

// ImageStatus 在运行时关闭时返回不可用状态，便于控制面联调时展示原因。
func (Disabled) ImageStatus(_ context.Context, image string) (ImageStatus, error) {
	return ImageStatus{
		Ref: image, State: "unavailable", Present: false,
		Message: ErrDisabled.Error(), CheckedAt: time.Now().UTC(),
	}, nil
}

// BuildImage 返回不可用错误。
func (Disabled) BuildImage(context.Context, string, string, func(string)) error {
	return ErrDisabled
}

// LoadImage 返回不可用错误。
func (Disabled) LoadImage(context.Context, io.Reader) ([]string, error) {
	return nil, ErrDisabled
}
