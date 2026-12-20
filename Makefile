SHELL := /bin/bash
VERSION ?= 1.0.0
GO ?= go
NPM ?= npm
BIN_DIR := bin
BACKEND := backend
FRONTEND := frontend
DEV_CONFIG := deploy/config.dev.yaml

.PHONY: help deps build backend web test lint run web-dev demo pack compose-up compose-down clean

help:
	@echo "浩宇攻防实验室 · 常用目标"
	@echo "  make deps        安装前后端依赖"
	@echo "  make build       构建 hysl-server / hysl / 前端静态资源"
	@echo "  make test        运行 Go 测试"
	@echo "  make lint        go vet + 前端类型检查"
	@echo "  make compose-up  拉起 PostgreSQL 与 Redis（本地开发）"
	@echo "  make run         启动后端（使用 deploy/config.dev.yaml）"
	@echo "  make web-dev     启动前端开发服务器（代理 /api、/ws）"
	@echo "  make demo        导入示例场景、授权书与演练"
	@echo "  make pack        打包示例场景包"

deps:
	cd $(BACKEND) && $(GO) mod download
	cd $(FRONTEND) && $(NPM) ci

build: backend web

backend:
	@mkdir -p $(BIN_DIR)
	cd $(BACKEND) && $(GO) build -trimpath -ldflags "-s -w -X main.version=$(VERSION)" -o ../$(BIN_DIR)/hysl-server ./cmd/hysl-server
	cd $(BACKEND) && $(GO) build -trimpath -ldflags "-s -w -X main.version=$(VERSION)" -o ../$(BIN_DIR)/hysl ./cmd/hysl

web:
	cd $(FRONTEND) && $(NPM) run build

test:
	cd $(BACKEND) && $(GO) test ./...

lint:
	cd $(BACKEND) && $(GO) vet ./...
	cd $(FRONTEND) && npx tsc --noEmit

run:
	./$(BIN_DIR)/hysl-server serve -config $(DEV_CONFIG)

migrate:
	./$(BIN_DIR)/hysl-server migrate -config $(DEV_CONFIG)

demo:
	./$(BIN_DIR)/hysl-server seed-demo -config $(DEV_CONFIG)

web-dev:
	cd $(FRONTEND) && $(NPM) run dev

compose-up:
	HYSL_PG_PASSWORD=$${HYSL_PG_PASSWORD:-hysl_dev_pass} docker compose -f deploy/docker-compose.yml -f deploy/docker-compose.dev.yml up -d postgres redis

compose-down:
	HYSL_PG_PASSWORD=$${HYSL_PG_PASSWORD:-hysl_dev_pass} docker compose -f deploy/docker-compose.yml -f deploy/docker-compose.dev.yml down

pack:
	./$(BIN_DIR)/hysl pack scenes/demo-web-rce -o dist/demo-web-rce.hyslpkg

clean:
	rm -rf $(BIN_DIR) $(FRONTEND)/dist
