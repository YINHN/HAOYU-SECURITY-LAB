// Package httpx 统一 HTTP 响应信封、错误码与通用中间件。
package httpx

import (
	"errors"
	"fmt"
	"net/http"
)

// Code 是平台统一错误码，格式 HYSL-<域>-<序号>。
type Code string

// 错误码清单：对外契约，新增只能追加，禁止复用旧码。
const (
	CodeOK Code = "HYSL-OK"

	CodeValidation       Code = "HYSL-VAL-1001" // 参数校验失败
	CodeNotFound         Code = "HYSL-VAL-1002" // 资源不存在
	CodeConflict         Code = "HYSL-VAL-1003" // 状态冲突
	CodePayloadTooLarge  Code = "HYSL-VAL-1004" // 请求体超限
	CodeRateLimited      Code = "HYSL-VAL-1005" // 触发限流
	CodeUnsupportedMedia Code = "HYSL-VAL-1006" // 不支持的媒体类型

	CodeAuthRequired      Code = "HYSL-AUTH-2001" // 未认证
	CodeAuthInvalid       Code = "HYSL-AUTH-2002" // 凭证无效
	CodeAuthExpired       Code = "HYSL-AUTH-2003" // 凭证过期
	CodeAuthForbidden     Code = "HYSL-AUTH-2004" // 无权限
	CodeAuthUserDisabled  Code = "HYSL-AUTH-2005" // 账号已停用
	CodeAuthTicketInvalid Code = "HYSL-AUTH-2006" // 终端/实时票据无效或已使用

	CodeAuthzMissing    Code = "HYSL-AUTHZ-3001" // 缺少已签署授权书
	CodeAuthzExpired    Code = "HYSL-AUTHZ-3002" // 授权已过期，不可续期
	CodeAuthzOutOfScope Code = "HYSL-AUTHZ-3003" // 目标网段/参与人/时间窗越界
	CodeAuthzRevoked    Code = "HYSL-AUTHZ-3004" // 授权已撤销

	CodeSceneInvalid       Code = "HYSL-SCENE-4001" // 场景包非法
	CodeSceneVersion       Code = "HYSL-SCENE-4002" // 版本不满足 semver 递增约束
	CodeSceneState         Code = "HYSL-SCENE-4003" // 场景/版本状态不允许该操作
	CodeScenePackageBroken Code = "HYSL-SCENE-4004" // 场景包校验和不匹配或已损坏

	CodeInstanceState   Code = "HYSL-INST-5001" // 实例状态不允许该操作
	CodeInstanceQuota   Code = "HYSL-INST-5002" // 实例配额超限
	CodeRuntimeUnavail  Code = "HYSL-INST-5003" // 容器运行时不可用
	CodeProvisionFailed Code = "HYSL-INST-5004" // 实例编排失败

	CodeExerciseState Code = "HYSL-EXER-6001" // 演练状态不允许该操作
	CodeExerciseGate  Code = "HYSL-EXER-6002" // 开局前置条件未满足

	CodeScoringLocked Code = "HYSL-SCORE-7001" // 评分已封存

	CodeImageInvalid Code = "HYSL-IMG-8001" // 镜像参数或构建上下文不合法
	CodeImageBusy    Code = "HYSL-IMG-8002" // 镜像正在构建中
	CodeImageFailed  Code = "HYSL-IMG-8003" // 镜像构建或导入失败

	CodeInternal Code = "HYSL-SYS-9001" // 内部错误
	CodeUnready  Code = "HYSL-SYS-9002" // 依赖未就绪
	// CodeStorageFull 表示平台数据目录所在文件系统已满（写入场景包/证据等失败）。
	CodeStorageFull Code = "HYSL-SYS-9003"
)

type spec struct {
	status  int
	message string
}

var catalog = map[Code]spec{
	CodeOK:                 {http.StatusOK, "ok"},
	CodeValidation:         {http.StatusBadRequest, "参数校验失败"},
	CodeNotFound:           {http.StatusNotFound, "资源不存在"},
	CodeConflict:           {http.StatusConflict, "状态冲突"},
	CodePayloadTooLarge:    {http.StatusRequestEntityTooLarge, "请求体超出限制"},
	CodeRateLimited:        {http.StatusTooManyRequests, "请求过于频繁，请稍后重试"},
	CodeUnsupportedMedia:   {http.StatusUnsupportedMediaType, "不支持的媒体类型"},
	CodeAuthRequired:       {http.StatusUnauthorized, "请先登录"},
	CodeAuthInvalid:        {http.StatusUnauthorized, "用户名或密码错误"},
	CodeAuthExpired:        {http.StatusUnauthorized, "登录状态已过期"},
	CodeAuthForbidden:      {http.StatusForbidden, "无权执行该操作"},
	CodeAuthUserDisabled:   {http.StatusForbidden, "账号已停用"},
	CodeAuthTicketInvalid:  {http.StatusUnauthorized, "访问票据无效或已使用"},
	CodeAuthzMissing:       {http.StatusForbidden, "未签署授权书，禁止开局"},
	CodeAuthzExpired:       {http.StatusForbidden, "授权已到期，必须销毁且不可续期"},
	CodeAuthzOutOfScope:    {http.StatusForbidden, "操作超出授权范围"},
	CodeAuthzRevoked:       {http.StatusForbidden, "授权已被撤销"},
	CodeSceneInvalid:       {http.StatusBadRequest, "场景包不合法"},
	CodeSceneVersion:       {http.StatusConflict, "场景版本不满足 semver 递增约束"},
	CodeSceneState:         {http.StatusConflict, "场景当前状态不允许该操作"},
	CodeScenePackageBroken: {http.StatusBadRequest, "场景包校验失败"},
	CodeInstanceState:      {http.StatusConflict, "实例当前状态不允许该操作"},
	CodeInstanceQuota:      {http.StatusTooManyRequests, "实例配额已用尽"},
	CodeRuntimeUnavail:     {http.StatusServiceUnavailable, "容器运行时不可用"},
	CodeProvisionFailed:    {http.StatusBadGateway, "实例编排失败"},
	CodeExerciseState:      {http.StatusConflict, "演练当前状态不允许该操作"},
	CodeExerciseGate:       {http.StatusForbidden, "开局前置条件未满足"},
	CodeScoringLocked:      {http.StatusConflict, "评分已封存，不可修改"},
	CodeImageInvalid:       {http.StatusBadRequest, "镜像参数或构建上下文不合法"},
	CodeImageBusy:          {http.StatusConflict, "镜像正在构建中"},
	CodeImageFailed:        {http.StatusBadGateway, "镜像构建或导入失败"},
	CodeInternal:           {http.StatusInternalServerError, "内部错误"},
	CodeUnready:            {http.StatusServiceUnavailable, "依赖未就绪"},
	CodeStorageFull:        {http.StatusInsufficientStorage, "服务端存储空间不足，请联系管理员清理数据目录"},
}

// Error 是带错误码的平台错误。
type Error struct {
	Code    Code
	Message string
	Details any
	cause   error
}

// Error 实现 error 接口。
func (e *Error) Error() string {
	if e.cause != nil {
		return fmt.Sprintf("%s: %s: %v", e.Code, e.Message, e.cause)
	}
	return fmt.Sprintf("%s: %s", e.Code, e.Message)
}

// Unwrap 暴露底层错误。
func (e *Error) Unwrap() error { return e.cause }

// Status 返回该错误对应的 HTTP 状态码。
func (e *Error) Status() int {
	if s, ok := catalog[e.Code]; ok {
		return s.status
	}
	return http.StatusInternalServerError
}

// New 构造平台错误。
func New(code Code, details any) *Error {
	message := "请求失败"
	if s, ok := catalog[code]; ok {
		message = s.message
	}
	return &Error{Code: code, Message: message, Details: details}
}

// Newf 构造带自定义消息的平台错误。
func Newf(code Code, format string, args ...any) *Error {
	message := fmt.Sprintf(format, args...)
	return &Error{Code: code, Message: message}
}

// Wrap 包装底层错误。
func Wrap(code Code, cause error, details any) *Error {
	err := New(code, details)
	err.cause = cause
	return err
}

// As 将任意错误归一化为平台错误。
func As(err error) *Error {
	var target *Error
	if errors.As(err, &target) {
		return target
	}
	return Wrap(CodeInternal, err, nil)
}
