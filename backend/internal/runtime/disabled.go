package runtime

import (
	"context"
	"errors"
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
