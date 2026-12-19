// Package store 封装 PostgreSQL 连接、迁移与各领域仓储。
package store

import (
	"context"
	"fmt"
	"log/slog"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/YINHN/HAOYU-SECURITY-LAB/backend/internal/config"
)

// DB 持有连接池，所有仓储方法都挂在 DB 上，便于事务复用。
type DB struct {
	pool *pgxpool.Pool
	log  *slog.Logger
}

// Open 建立连接池并完成一次连通性检查。
func Open(ctx context.Context, cfg config.PostgresConfig, logger *slog.Logger) (*DB, error) {
	poolCfg, err := pgxpool.ParseConfig(cfg.DSN)
	if err != nil {
		return nil, fmt.Errorf("parse postgres dsn: %w", err)
	}
	poolCfg.MaxConns = cfg.MaxConns
	poolCfg.MinConns = cfg.MinConns
	poolCfg.ConnConfig.ConnectTimeout = cfg.ConnectTimeout.Std()
	poolCfg.MaxConnLifetime = time.Hour
	poolCfg.HealthCheckPeriod = 30 * time.Second

	pool, err := pgxpool.NewWithConfig(ctx, poolCfg)
	if err != nil {
		return nil, fmt.Errorf("create postgres pool: %w", err)
	}
	pingCtx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	if err := pool.Ping(pingCtx); err != nil {
		pool.Close()
		return nil, fmt.Errorf("ping postgres: %w", err)
	}
	logger.Info("postgres connected", "max_conns", cfg.MaxConns)
	return &DB{pool: pool, log: logger}, nil
}

// Pool 暴露底层连接池，供需要自行控制事务的组件使用。
func (db *DB) Pool() *pgxpool.Pool { return db.pool }

// Ping 检查数据库可用性。
func (db *DB) Ping(ctx context.Context) error { return db.pool.Ping(ctx) }

// Close 关闭连接池。
func (db *DB) Close() { db.pool.Close() }
