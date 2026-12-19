// hysl-server 是浩宇攻防实验室的平台服务进程。
//
// 用法：
//
//	hysl-server serve      -config /etc/hysl/config.yaml
//	hysl-server migrate    -config /etc/hysl/config.yaml
//	hysl-server seed-demo  -config /etc/hysl/config.yaml
//	hysl-server version
package main

import (
	"context"
	"flag"
	"fmt"
	"os"
	"os/signal"
	"syscall"

	"github.com/YINHN/HAOYU-SECURITY-LAB/backend/internal/config"
	"github.com/YINHN/HAOYU-SECURITY-LAB/backend/internal/observability"
	"github.com/YINHN/HAOYU-SECURITY-LAB/backend/internal/platform"
	"github.com/YINHN/HAOYU-SECURITY-LAB/backend/internal/store"
)

// version 由构建脚本通过 -ldflags 注入。
var version = "dev"

func main() {
	if len(os.Args) < 2 {
		usage()
		os.Exit(2)
	}
	command := os.Args[1]
	flagSet := flag.NewFlagSet(command, flag.ExitOnError)
	configPath := flagSet.String("config", os.Getenv("HYSL_CONFIG"), "配置文件路径（YAML），密码类配置建议走环境变量")
	if err := flagSet.Parse(os.Args[2:]); err != nil {
		os.Exit(2)
	}

	cfg, err := config.Load(*configPath)
	if err != nil {
		fmt.Fprintln(os.Stderr, "配置加载失败:", err)
		os.Exit(1)
	}
	logger := observability.NewLogger(cfg.Log)

	switch command {
	case "version":
		fmt.Printf("hysl-server %s\n", version)
	case "migrate":
		ctx, cancel := context.WithTimeout(context.Background(), cfg.HTTP.ShutdownTimeout.Std())
		defer cancel()
		db, err := store.Open(ctx, cfg.Postgres, logger)
		if err != nil {
			logger.Error("打开数据库失败", "error", err)
			os.Exit(1)
		}
		defer db.Close()
		if err := db.Migrate(ctx); err != nil {
			logger.Error("迁移失败", "error", err)
			os.Exit(1)
		}
		logger.Info("迁移完成")
	case "seed-demo":
		ctx, cancel := context.WithTimeout(context.Background(), 2*cfg.HTTP.ShutdownTimeout.Std())
		defer cancel()
		if err := platform.SeedDemo(ctx, cfg, logger); err != nil {
			logger.Error("演示数据初始化失败", "error", err)
			os.Exit(1)
		}
	case "serve":
		ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
		defer stop()
		app, err := platform.New(ctx, cfg, version)
		if err != nil {
			logger.Error("服务启动失败", "error", err)
			os.Exit(1)
		}
		if err := app.Run(ctx); err != nil {
			logger.Error("服务异常退出", "error", err)
			os.Exit(1)
		}
	default:
		usage()
		os.Exit(2)
	}
}

func usage() {
	fmt.Fprintf(os.Stderr, `浩宇攻防实验室 平台服务 %s

用法:
  hysl-server serve      [-config path]   启动平台
  hysl-server migrate    [-config path]   执行数据库迁移
  hysl-server seed-demo  [-config path]   导入示例场景/授权书/演练
  hysl-server version                     打印版本
`, version)
}
