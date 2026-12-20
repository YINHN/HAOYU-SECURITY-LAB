// Package config 负责平台配置的加载、默认值与校验。
//
// 优先级：默认值 < 配置文件(YAML) < 环境变量(HYSL_*)。
// 容器化部署下配置文件由 /etc/hysl/config.yaml（命名卷）提供，
// 密码等敏感项通过 /etc/hysl/hysl.env 注入；Docker endpoint 可用 HYSL_DOCKER_HOST 覆盖。
package config

import (
	"fmt"
	"os"
	"path/filepath"
	"reflect"
	"strconv"
	"strings"
	"time"

	"gopkg.in/yaml.v3"
)

// Duration 是支持 "30s" / "5m" / "24h" 书写的 time.Duration。
type Duration time.Duration

// Std 返回标准库时长。
func (d Duration) Std() time.Duration { return time.Duration(d) }

// UnmarshalYAML 解析 YAML 中的时长字符串。
func (d *Duration) UnmarshalYAML(node *yaml.Node) error {
	var raw string
	if err := node.Decode(&raw); err != nil {
		return err
	}
	parsed, err := time.ParseDuration(raw)
	if err != nil {
		return fmt.Errorf("invalid duration %q: %w", raw, err)
	}
	*d = Duration(parsed)
	return nil
}

// MarshalYAML 输出时长字符串。
func (d Duration) MarshalYAML() (any, error) { return time.Duration(d).String(), nil }

// String 输出时长字符串。
func (d Duration) String() string { return time.Duration(d).String() }

// Config 是平台完整配置。
type Config struct {
	Env         string            `yaml:"env" env:"HYSL_ENV"`
	HTTP        HTTPConfig        `yaml:"http"`
	Log         LogConfig         `yaml:"log"`
	Postgres    PostgresConfig    `yaml:"postgres"`
	Redis       RedisConfig       `yaml:"redis"`
	Storage     StorageConfig     `yaml:"storage"`
	Scene       SceneConfig       `yaml:"scene"`
	Auth        AuthConfig        `yaml:"auth"`
	Runtime     RuntimeConfig     `yaml:"runtime"`
	Scoring     ScoringConfig     `yaml:"scoring"`
	Recording   RecordingConfig   `yaml:"recording"`
	TargetImage TargetImageConfig `yaml:"target_image"`
	Bootstrap   BootstrapConfig   `yaml:"bootstrap"`
}

// HTTPConfig 是 HTTP 服务配置。
type HTTPConfig struct {
	Addr               string   `yaml:"addr" env:"HYSL_HTTP_ADDR"`
	PublicBaseURL      string   `yaml:"public_base_url" env:"HYSL_HTTP_PUBLIC_BASE_URL"`
	ReadHeaderTimeout  Duration `yaml:"read_header_timeout" env:"HYSL_HTTP_READ_HEADER_TIMEOUT"`
	ReadTimeout        Duration `yaml:"read_timeout" env:"HYSL_HTTP_READ_TIMEOUT"`
	WriteTimeout       Duration `yaml:"write_timeout" env:"HYSL_HTTP_WRITE_TIMEOUT"`
	IdleTimeout        Duration `yaml:"idle_timeout" env:"HYSL_HTTP_IDLE_TIMEOUT"`
	ShutdownTimeout    Duration `yaml:"shutdown_timeout" env:"HYSL_HTTP_SHUTDOWN_TIMEOUT"`
	MaxBodyBytes       int64    `yaml:"max_body_bytes" env:"HYSL_HTTP_MAX_BODY_BYTES"`
	TrustedProxyHeader string   `yaml:"trusted_proxy_header" env:"HYSL_HTTP_TRUSTED_PROXY_HEADER"`
}

// LogConfig 是日志配置。
type LogConfig struct {
	Level  string `yaml:"level" env:"HYSL_LOG_LEVEL"`
	Format string `yaml:"format" env:"HYSL_LOG_FORMAT"`
}

// SceneConfig 是场景包上传与校验限制。
type SceneConfig struct {
	MaxPackageBytes      int64 `yaml:"max_package_bytes" env:"HYSL_SCENE_MAX_PACKAGE_BYTES"`
	MaxUncompressedBytes int64 `yaml:"max_uncompressed_bytes" env:"HYSL_SCENE_MAX_UNCOMPRESSED_BYTES"`
	MaxPackageFiles      int   `yaml:"max_package_files" env:"HYSL_SCENE_MAX_PACKAGE_FILES"`
}

// PostgresConfig 是 PostgreSQL 配置。
type PostgresConfig struct {
	DSN            string   `yaml:"dsn" env:"HYSL_POSTGRES_DSN"`
	MaxConns       int32    `yaml:"max_conns" env:"HYSL_POSTGRES_MAX_CONNS"`
	MinConns       int32    `yaml:"min_conns" env:"HYSL_POSTGRES_MIN_CONNS"`
	ConnectTimeout Duration `yaml:"connect_timeout" env:"HYSL_POSTGRES_CONNECT_TIMEOUT"`
}

// RedisConfig 是 Redis 配置，用于终端票据、登录限流与实时事件去重。
type RedisConfig struct {
	Addr     string   `yaml:"addr" env:"HYSL_REDIS_ADDR"`
	Password string   `yaml:"password" env:"HYSL_REDIS_PASSWORD"`
	DB       int      `yaml:"db" env:"HYSL_REDIS_DB"`
	Timeout  Duration `yaml:"timeout" env:"HYSL_REDIS_TIMEOUT"`
}

// StorageConfig 是本地存储配置（场景包、报告、过程记录、备份）。
type StorageConfig struct {
	Root         string `yaml:"root" env:"HYSL_STORAGE_ROOT"`
	PackageDir   string `yaml:"package_dir" env:"HYSL_STORAGE_PACKAGE_DIR"`
	ReportDir    string `yaml:"report_dir" env:"HYSL_STORAGE_REPORT_DIR"`
	RecordingDir string `yaml:"recording_dir" env:"HYSL_STORAGE_RECORDING_DIR"`
}

// RecordingConfig 是终端/跳板机会话录制配置。
// 录制原始字节按实例落盘，留存周期从实例归档（销毁）时间起算。
type RecordingConfig struct {
	Retention Duration `yaml:"retention" env:"HYSL_RECORDING_RETENTION"`
}

// TargetImageConfig 是靶标镜像管理配置。
// SourceDir 指向部署源码目录（含 scenes/images/images.txt 与各场景构建上下文），
// 管理端构建任务只允许在该目录内解析上下文。
type TargetImageConfig struct {
	SourceDir      string   `yaml:"source_dir" env:"HYSL_TARGET_IMAGE_SOURCE_DIR"`
	BuildTimeout   Duration `yaml:"build_timeout" env:"HYSL_TARGET_IMAGE_BUILD_TIMEOUT"`
	MaxImportBytes int64    `yaml:"max_import_bytes" env:"HYSL_TARGET_IMAGE_MAX_IMPORT_BYTES"`
	LogTailLines   int      `yaml:"log_tail_lines" env:"HYSL_TARGET_IMAGE_LOG_TAIL_LINES"`
}

// AuthConfig 是鉴权配置。
type AuthConfig struct {
	Issuer      string   `yaml:"issuer" env:"HYSL_AUTH_ISSUER"`
	JWTSecret   string   `yaml:"jwt_secret" env:"HYSL_AUTH_JWT_SECRET"`
	AccessTTL   Duration `yaml:"access_ttl" env:"HYSL_AUTH_ACCESS_TTL"`
	RefreshTTL  Duration `yaml:"refresh_ttl" env:"HYSL_AUTH_REFRESH_TTL"`
	TicketTTL   Duration `yaml:"ticket_ttl" env:"HYSL_AUTH_TICKET_TTL"`
	LoginLimit  int      `yaml:"login_limit_per_minute" env:"HYSL_AUTH_LOGIN_LIMIT"`
	BcryptUnits uint32   `yaml:"argon2_memory_kib" env:"HYSL_AUTH_ARGON2_MEMORY_KIB"`
}

// RuntimeConfig 是容器运行时配置。
// DockerHost 支持 unix:// 与 tcp://；容器化部署默认连接 compose 内的 dind 服务。
// PortRangeStart/End 用于 dind 场景：平台在固定端口段内为靶标分配宿主端口，
// 由 dind 统一发布到外层，0 表示交给 Docker 随机分配（裸机 unix socket 模式）。
type RuntimeConfig struct {
	Driver          string   `yaml:"driver" env:"HYSL_RUNTIME_DRIVER"`
	DockerHost      string   `yaml:"docker_host" env:"HYSL_RUNTIME_DOCKER_HOST"`
	PublicHost      string   `yaml:"public_host" env:"HYSL_RUNTIME_PUBLIC_HOST"`
	BindHost        string   `yaml:"bind_host" env:"HYSL_RUNTIME_BIND_HOST"`
	Network         string   `yaml:"network" env:"HYSL_RUNTIME_NETWORK"`
	PortRangeStart  int      `yaml:"port_range_start" env:"HYSL_RUNTIME_PORT_RANGE_START"`
	PortRangeEnd    int      `yaml:"port_range_end" env:"HYSL_RUNTIME_PORT_RANGE_END"`
	MaxInstances    int      `yaml:"max_instances" env:"HYSL_RUNTIME_MAX_INSTANCES"`
	MaxPerUser      int      `yaml:"max_instances_per_user" env:"HYSL_RUNTIME_MAX_PER_USER"`
	InstanceTTL     Duration `yaml:"instance_ttl" env:"HYSL_RUNTIME_INSTANCE_TTL"`
	ProvisionTimout Duration `yaml:"provision_timeout" env:"HYSL_RUNTIME_PROVISION_TIMEOUT"`
	SweepInterval   Duration `yaml:"sweep_interval" env:"HYSL_RUNTIME_SWEEP_INTERVAL"`
	CPULimit        float64  `yaml:"cpu_limit" env:"HYSL_RUNTIME_CPU_LIMIT"`
	MemoryLimitMB   int      `yaml:"memory_limit_mb" env:"HYSL_RUNTIME_MEMORY_LIMIT_MB"`
}

// ScoringConfig 是评分权重配置。
type ScoringConfig struct {
	SkillCoverageWeight float64            `yaml:"skill_coverage_weight" env:"HYSL_SCORING_SKILL_WEIGHT"`
	ProcessMax          float64            `yaml:"process_max" env:"HYSL_SCORING_PROCESS_MAX"`
	ReportMax           float64            `yaml:"report_max" env:"HYSL_SCORING_REPORT_MAX"`
	ProhibitedPenalty   float64            `yaml:"prohibited_penalty" env:"HYSL_SCORING_PROHIBITED_PENALTY"`
	DepthCoefficients   map[string]float64 `yaml:"depth_coefficients"`
}

// BootstrapConfig 是初始化配置。
// 首次部署会为五类角色各创建一个初始账号；口令为空时跳过对应账号。
type BootstrapConfig struct {
	AdminUsername     string `yaml:"admin_username" env:"HYSL_BOOTSTRAP_ADMIN_USERNAME"`
	AdminPassword     string `yaml:"admin_password" env:"HYSL_BOOTSTRAP_ADMIN_PASSWORD"`
	CommanderUsername string `yaml:"commander_username" env:"HYSL_BOOTSTRAP_COMMANDER_USERNAME"`
	CommanderPassword string `yaml:"commander_password" env:"HYSL_BOOTSTRAP_COMMANDER_PASSWORD"`
	TraineeUsername   string `yaml:"trainee_username" env:"HYSL_BOOTSTRAP_TRAINEE_USERNAME"`
	TraineePassword   string `yaml:"trainee_password" env:"HYSL_BOOTSTRAP_TRAINEE_PASSWORD"`
	AuditorUsername   string `yaml:"auditor_username" env:"HYSL_BOOTSTRAP_AUDITOR_USERNAME"`
	AuditorPassword   string `yaml:"auditor_password" env:"HYSL_BOOTSTRAP_AUDITOR_PASSWORD"`
	ObserverUsername  string `yaml:"observer_username" env:"HYSL_BOOTSTRAP_OBSERVER_USERNAME"`
	ObserverPassword  string `yaml:"observer_password" env:"HYSL_BOOTSTRAP_OBSERVER_PASSWORD"`
	DevSeed           bool   `yaml:"dev_seed" env:"HYSL_BOOTSTRAP_DEV_SEED"`
}

// Default 返回带默认值的配置。
func Default() *Config {
	return &Config{
		Env: "dev",
		HTTP: HTTPConfig{
			Addr:               ":8080",
			PublicBaseURL:      "http://127.0.0.1:8080",
			ReadHeaderTimeout:  Duration(10 * time.Second),
			ReadTimeout:        Duration(30 * time.Second),
			WriteTimeout:       Duration(0),
			IdleTimeout:        Duration(120 * time.Second),
			ShutdownTimeout:    Duration(15 * time.Second),
			MaxBodyBytes:       512 << 20,
			TrustedProxyHeader: "X-Forwarded-For",
		},
		Log: LogConfig{Level: "info", Format: "json"},
		Scene: SceneConfig{
			MaxPackageBytes:      512 << 20,
			MaxUncompressedBytes: 2 << 30,
			MaxPackageFiles:      20000,
		},
		Postgres: PostgresConfig{
			DSN:            "postgres://hysl:hysl_dev_pass@127.0.0.1:5432/hysl?sslmode=disable",
			MaxConns:       40,
			MinConns:       4,
			ConnectTimeout: Duration(5 * time.Second),
		},
		Redis: RedisConfig{Addr: "127.0.0.1:6379", DB: 0, Timeout: Duration(3 * time.Second)},
		Storage: StorageConfig{
			Root:         "/var/lib/hysl",
			PackageDir:   "/var/lib/hysl/packages",
			ReportDir:    "/var/lib/hysl/reports",
			RecordingDir: "/var/lib/hysl/recordings",
		},
		Auth: AuthConfig{
			Issuer:     "hysl",
			AccessTTL:  Duration(30 * time.Minute),
			RefreshTTL: Duration(12 * time.Hour),
			TicketTTL:  Duration(45 * time.Second),
			LoginLimit: 10,
		},
		Runtime: RuntimeConfig{
			Driver:          "docker",
			DockerHost:      "tcp://dind:2375",
			PublicHost:      "127.0.0.1",
			BindHost:        "127.0.0.1",
			Network:         "hysl-targets",
			MaxInstances:    60,
			MaxPerUser:      6,
			InstanceTTL:     Duration(4 * time.Hour),
			ProvisionTimout: Duration(90 * time.Second),
			SweepInterval:   Duration(20 * time.Second),
			CPULimit:        2,
			MemoryLimitMB:   2048,
		},
		Scoring: ScoringConfig{
			SkillCoverageWeight: 20,
			ProcessMax:          10,
			ReportMax:           20,
			ProhibitedPenalty:   5,
			DepthCoefficients:   map[string]float64{"L1": 1.0, "L2": 1.2, "L3": 1.5, "L4": 2.0},
		},
		Recording: RecordingConfig{Retention: Duration(720 * time.Hour)},
		TargetImage: TargetImageConfig{
			SourceDir:      "/opt/hysl/src",
			BuildTimeout:   Duration(30 * time.Minute),
			MaxImportBytes: 4 << 30,
			LogTailLines:   200,
		},
		Bootstrap: BootstrapConfig{
			AdminUsername:     "admin",
			CommanderUsername: "commander1",
			TraineeUsername:   "trainee1",
			AuditorUsername:   "auditor1",
			ObserverUsername:  "observer1",
		},
	}
}

// Load 读取配置文件（可为空）并叠加环境变量。
func Load(path string) (*Config, error) {
	cfg := Default()
	if path != "" {
		raw, err := os.ReadFile(path)
		if err != nil {
			return nil, fmt.Errorf("read config %s: %w", path, err)
		}
		if err := yaml.Unmarshal(raw, cfg); err != nil {
			return nil, fmt.Errorf("parse config %s: %w", path, err)
		}
	}
	if err := applyEnv(cfg); err != nil {
		return nil, err
	}
	// HYSL_DOCKER_HOST 是部署脚本使用的短别名；显式的 HYSL_RUNTIME_DOCKER_HOST 优先。
	if alias := strings.TrimSpace(os.Getenv("HYSL_DOCKER_HOST")); alias != "" &&
		strings.TrimSpace(os.Getenv("HYSL_RUNTIME_DOCKER_HOST")) == "" {
		cfg.Runtime.DockerHost = alias
	}
	if err := cfg.ResolvePaths(); err != nil {
		return nil, err
	}
	if err := cfg.Validate(); err != nil {
		return nil, err
	}
	return cfg, nil
}

// ResolvePaths 把所有存储目录统一解析为绝对路径。
//
// 规则：storage.root 相对时按当前工作目录转绝对（systemd 下为 /，即 /var/lib/hysl）；
// 子目录相对时基于数据目录（storage.root）拼接。历史配置中写成
// "var/lib/hysl/packages" 这类相对全路径时，若其绝对形式仍落在数据目录内则保持不变，
// 避免被二次拼接成 /var/lib/hysl/var/lib/hysl/packages。
func (c *Config) ResolvePaths() error {
	root, err := filepath.Abs(strings.TrimSpace(c.Storage.Root))
	if err != nil {
		return fmt.Errorf("解析 storage.root 失败: %w", err)
	}
	c.Storage.Root = filepath.Clean(root)

	sourceDir := strings.TrimSpace(c.TargetImage.SourceDir)
	if sourceDir == "" {
		sourceDir = "/opt/hysl/src"
	}
	sourceAbs, err := filepath.Abs(sourceDir)
	if err != nil {
		return fmt.Errorf("解析 target_image.source_dir 失败: %w", err)
	}
	c.TargetImage.SourceDir = filepath.Clean(sourceAbs)

	dirs := []struct {
		name  string
		value *string
	}{
		{"storage.package_dir", &c.Storage.PackageDir},
		{"storage.report_dir", &c.Storage.ReportDir},
		{"storage.recording_dir", &c.Storage.RecordingDir},
	}
	for _, dir := range dirs {
		value := strings.TrimSpace(*dir.value)
		if value == "" {
			continue
		}
		if filepath.IsAbs(value) {
			*dir.value = filepath.Clean(value)
			continue
		}
		abs, absErr := filepath.Abs(value)
		if absErr == nil && pathWithin(c.Storage.Root, abs) {
			*dir.value = filepath.Clean(abs)
			continue
		}
		*dir.value = filepath.Join(c.Storage.Root, value)
	}
	if c.Scene.MaxPackageBytes <= 0 {
		return fmt.Errorf("scene.max_package_bytes 必须为正数")
	}
	if c.Scene.MaxUncompressedBytes <= 0 {
		return fmt.Errorf("scene.max_uncompressed_bytes 必须为正数")
	}
	if c.Scene.MaxPackageFiles <= 0 {
		return fmt.Errorf("scene.max_package_files 必须为正数")
	}
	return nil
}

// validatePortRange 校验 dind 固定端口段配置；两项都为 0 表示使用 Docker 随机端口。
func validatePortRange(start, end int) error {
	if start == 0 && end == 0 {
		return nil
	}
	if start < 1024 || end < 1024 {
		return fmt.Errorf("runtime.port_range_start/end 必须 ≥1024（当前 %d-%d）", start, end)
	}
	if end > 65535 {
		return fmt.Errorf("runtime.port_range_end 不能大于 65535（当前 %d）", end)
	}
	if start > end {
		return fmt.Errorf("runtime.port_range_start 不能大于 port_range_end（当前 %d-%d）", start, end)
	}
	return nil
}

// pathWithin 判断 target 是否等于 base 或位于 base 目录内。
func pathWithin(base, target string) bool {
	if target == base {
		return true
	}
	return strings.HasPrefix(target, base+string(os.PathSeparator))
}

func applyEnv(target any) error {
	value := reflect.ValueOf(target).Elem()
	return walkEnv(value)
}

func walkEnv(value reflect.Value) error {
	typ := value.Type()
	for i := 0; i < typ.NumField(); i++ {
		field := typ.Field(i)
		if !field.IsExported() {
			continue
		}
		fv := value.Field(i)
		if fv.Kind() == reflect.Struct && fv.Type() != reflect.TypeOf(Duration(0)) {
			if err := walkEnv(fv); err != nil {
				return err
			}
			continue
		}
		key := field.Tag.Get("env")
		if key == "" {
			continue
		}
		raw, ok := os.LookupEnv(key)
		if !ok || raw == "" {
			continue
		}
		if err := setField(fv, raw, key); err != nil {
			return err
		}
	}
	return nil
}

func setField(fv reflect.Value, raw, key string) error {
	switch fv.Type() {
	case reflect.TypeOf(Duration(0)):
		parsed, err := time.ParseDuration(raw)
		if err != nil {
			return fmt.Errorf("env %s: %w", key, err)
		}
		fv.Set(reflect.ValueOf(Duration(parsed)))
	case reflect.TypeOf([]string{}):
		fv.Set(reflect.ValueOf(strings.Split(raw, ",")))
	default:
		switch fv.Kind() {
		case reflect.String:
			fv.SetString(raw)
		case reflect.Bool:
			parsed, err := strconv.ParseBool(raw)
			if err != nil {
				return fmt.Errorf("env %s: %w", key, err)
			}
			fv.SetBool(parsed)
		case reflect.Int, reflect.Int32, reflect.Int64:
			parsed, err := strconv.ParseInt(raw, 10, 64)
			if err != nil {
				return fmt.Errorf("env %s: %w", key, err)
			}
			fv.SetInt(parsed)
		case reflect.Float64:
			parsed, err := strconv.ParseFloat(raw, 64)
			if err != nil {
				return fmt.Errorf("env %s: %w", key, err)
			}
			fv.SetFloat(parsed)
		default:
			return fmt.Errorf("env %s: unsupported config field type %s", key, fv.Type())
		}
	}
	return nil
}

// Validate 校验关键配置项。
func (c *Config) Validate() error {
	if c.Postgres.DSN == "" {
		return fmt.Errorf("postgres.dsn 不能为空")
	}
	if c.Storage.Root == "" || c.Storage.PackageDir == "" || c.Storage.RecordingDir == "" {
		return fmt.Errorf("storage.root / storage.package_dir / storage.recording_dir 不能为空")
	}
	for name, dir := range map[string]string{
		"storage.root":          c.Storage.Root,
		"storage.package_dir":   c.Storage.PackageDir,
		"storage.report_dir":    c.Storage.ReportDir,
		"storage.recording_dir": c.Storage.RecordingDir,
	} {
		if !filepath.IsAbs(dir) {
			return fmt.Errorf("%s 必须是绝对路径（当前 %q）；相对路径会基于数据目录自动解析，请检查配置与环境变量", name, dir)
		}
	}
	if c.Recording.Retention.Std() <= 0 {
		return fmt.Errorf("recording.retention 必须大于 0")
	}
	if c.TargetImage.SourceDir == "" || !filepath.IsAbs(c.TargetImage.SourceDir) {
		return fmt.Errorf("target_image.source_dir 必须是绝对路径（当前 %q），默认 /opt/hysl/src", c.TargetImage.SourceDir)
	}
	if c.TargetImage.BuildTimeout.Std() <= 0 {
		return fmt.Errorf("target_image.build_timeout 必须大于 0")
	}
	if c.TargetImage.MaxImportBytes <= 0 {
		return fmt.Errorf("target_image.max_import_bytes 必须大于 0")
	}
	if c.TargetImage.LogTailLines < 10 || c.TargetImage.LogTailLines > 2000 {
		return fmt.Errorf("target_image.log_tail_lines 必须在 10–2000 之间")
	}
	if c.Runtime.Driver != "docker" && c.Runtime.Driver != "disabled" {
		return fmt.Errorf("runtime.driver 仅支持 docker / disabled，当前 %q", c.Runtime.Driver)
	}
	if c.Runtime.Driver == "docker" && strings.TrimSpace(c.Runtime.DockerHost) == "" {
		return fmt.Errorf("runtime.docker_host 不能为空（可用 HYSL_DOCKER_HOST 或 HYSL_RUNTIME_DOCKER_HOST 覆盖）")
	}
	if err := validatePortRange(c.Runtime.PortRangeStart, c.Runtime.PortRangeEnd); err != nil {
		return err
	}
	if c.Auth.JWTSecret == "" {
		return fmt.Errorf("auth.jwt_secret 不能为空")
	}
	if len(c.Auth.JWTSecret) < 32 {
		return fmt.Errorf("auth.jwt_secret 长度必须 ≥ 32 字节")
	}
	if c.Auth.JWTSecret == "dev-only-change-me-0123456789abcdef" && c.Env == "prod" {
		return fmt.Errorf("生产环境禁止使用默认 JWT 密钥")
	}
	if c.Scoring.DepthCoefficients == nil {
		c.Scoring.DepthCoefficients = Default().Scoring.DepthCoefficients
	}
	for _, level := range []string{"L1", "L2", "L3", "L4"} {
		if _, ok := c.Scoring.DepthCoefficients[level]; !ok {
			return fmt.Errorf("scoring.depth_coefficients 缺少 %s", level)
		}
	}
	return nil
}
