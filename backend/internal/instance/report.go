package instance

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
	"time"

	"github.com/google/uuid"

	"github.com/YINHN/HAOYU-SECURITY-LAB/backend/internal/auth"
	"github.com/YINHN/HAOYU-SECURITY-LAB/backend/internal/httpx"
	"github.com/YINHN/HAOYU-SECURITY-LAB/backend/internal/report"
	"github.com/YINHN/HAOYU-SECURITY-LAB/backend/internal/scene"
	"github.com/YINHN/HAOYU-SECURITY-LAB/backend/internal/store"
)

// ReportExport 是报告导出结果。
type ReportExport struct {
	ArchiveNo   string    `json:"archiveNo"`
	HTMLURL     string    `json:"htmlUrl"`
	PDFURL      string    `json:"pdfUrl"`
	Fingerprint string    `json:"fingerprint"`
	ExportedAt  time.Time `json:"exportedAt"`
}

// newReportRecord 构造待落库的报告：统一归档到实例 owner。
// 负责人或管理员代提交不改变归属，读取、复核与导出都按 owner 定位，避免代提交后查询 404。
func newReportRecord(item *store.Instance, content json.RawMessage) *store.Report {
	return &store.Report{InstanceID: item.ID, ActorID: item.OwnerID, Content: content}
}

// validateReportContent 校验报告正文按 FR-503 四段齐全，缺段时返回参数错误（400）。
func validateReportContent(raw json.RawMessage) error {
	var object map[string]any
	if err := json.Unmarshal(raw, &object); err != nil {
		return httpx.Newf(httpx.CodeValidation, "报告内容必须是 JSON 对象")
	}
	missing := make([]string, 0, len(report.ContentSections))
	for _, section := range report.ContentSections {
		found := false
		for _, key := range section.Keys {
			if sectionPresent(object[key]) {
				found = true
				break
			}
		}
		if !found {
			missing = append(missing, section.Label)
		}
	}
	if len(missing) > 0 {
		err := httpx.Newf(httpx.CodeValidation, "报告缺少以下段落：%s", strings.Join(missing, "、"))
		err.Details = map[string]any{"field": "content", "missing": missing}
		return err
	}
	return nil
}

// sectionPresent 判断段落是否已填写：字符串需非空白，数组至少一个非空字符串，对象非空。
func sectionPresent(value any) bool {
	switch v := value.(type) {
	case nil:
		return false
	case string:
		return strings.TrimSpace(v) != ""
	case []any:
		for _, item := range v {
			if text, ok := item.(string); ok && strings.TrimSpace(text) != "" {
				return true
			}
		}
		return false
	case map[string]any:
		return len(v) > 0
	default:
		return true
	}
}

// GetReport 读取实例报告；本人、演练负责人与评分只读角色可访问。
func (s *Service) GetReport(ctx context.Context, actor auth.Principal, instanceID uuid.UUID) (*store.Report, error) {
	item, err := s.loadReportInstance(ctx, actor, instanceID)
	if err != nil {
		return nil, err
	}
	reportItem, err := s.db.ReportByInstanceActor(ctx, item.ID, item.OwnerID)
	if err != nil {
		if errors.Is(err, store.ErrNotFound) {
			return nil, httpx.Newf(httpx.CodeNotFound, "该实例尚未提交演练报告")
		}
		return nil, err
	}
	return reportItem, nil
}

// ExportReport 生成归档编号与 HTML/PDF 双份文件，并回写导出路径。
func (s *Service) ExportReport(ctx context.Context, actor auth.Principal, instanceID uuid.UUID) (*ReportExport, error) {
	item, err := s.loadReportInstance(ctx, actor, instanceID)
	if err != nil {
		return nil, err
	}
	reportItem, err := s.db.ReportByInstanceActor(ctx, item.ID, item.OwnerID)
	if err != nil {
		if errors.Is(err, store.ErrNotFound) {
			return nil, httpx.Newf(httpx.CodeNotFound, "该实例尚未提交演练报告")
		}
		return nil, err
	}
	if reportItem.ArchiveNo == nil || *reportItem.ArchiveNo == "" {
		reportItem, err = s.db.AssignReportArchive(ctx, item.ID, item.OwnerID)
		if err != nil {
			return nil, err
		}
	}

	archive, err := s.buildArchive(ctx, item, reportItem)
	if err != nil {
		return nil, err
	}
	htmlPath, pdfPath, err := s.reports.Render(archive)
	if err != nil {
		return nil, httpx.Wrap(httpx.CodeInternal, err, nil)
	}
	updated, err := s.db.UpdateReportArtifacts(ctx, reportItem.ID, htmlPath, pdfPath)
	if err != nil {
		return nil, err
	}
	exportedAt := time.Now()
	if updated.ExportedAt != nil {
		exportedAt = *updated.ExportedAt
	}
	return &ReportExport{
		ArchiveNo:   archive.ArchiveNo,
		HTMLURL:     "/api/v1/instances/" + item.ID.String() + "/report/export/html",
		PDFURL:      "/api/v1/instances/" + item.ID.String() + "/report/export/pdf",
		Fingerprint: report.Fingerprint(archive),
		ExportedAt:  exportedAt,
	}, nil
}

// ReportFile 确保导出文件存在并返回磁盘路径与下载文件名。
func (s *Service) ReportFile(ctx context.Context, actor auth.Principal, instanceID uuid.UUID, format string) (string, string, error) {
	if format != "html" && format != "pdf" {
		return "", "", httpx.Newf(httpx.CodeValidation, "导出格式仅支持 html 或 pdf")
	}
	if _, err := s.ExportReport(ctx, actor, instanceID); err != nil {
		return "", "", err
	}
	item, err := s.loadReportInstance(ctx, actor, instanceID)
	if err != nil {
		return "", "", err
	}
	reportItem, err := s.db.ReportByInstanceActor(ctx, item.ID, item.OwnerID)
	if err != nil {
		return "", "", err
	}
	if reportItem.ArchiveNo == nil {
		return "", "", httpx.New(httpx.CodeInternal, nil)
	}
	base := report.FileBaseName(*reportItem.ArchiveNo)
	if format == "html" {
		if reportItem.HTMLPath == nil {
			return "", "", httpx.New(httpx.CodeInternal, nil)
		}
		return *reportItem.HTMLPath, base + ".html", nil
	}
	if reportItem.PDFPath == nil {
		return "", "", httpx.New(httpx.CodeInternal, nil)
	}
	return *reportItem.PDFPath, base + ".pdf", nil
}

// loadReportInstance 按报告访问策略加载实例：本人、实例管理员或归档只读角色。
func (s *Service) loadReportInstance(ctx context.Context, actor auth.Principal, instanceID uuid.UUID) (*store.Instance, error) {
	item, err := s.db.InstanceByID(ctx, instanceID)
	if err != nil {
		if errors.Is(err, store.ErrNotFound) {
			return nil, httpx.New(httpx.CodeNotFound, nil)
		}
		return nil, err
	}
	// 本人、负责人/管理员（instance:manage:all）、复盘复核角色（report:review）、
	// 归档检索角色（report:archive:read）可读；观察者与其它队员无报告权限。
	// 注意不能按 report:export 放行：队员同样持有该权限（用于导出自己的报告），
	// 仅凭它会退化为“任何队员都能读取任意实例的报告”。
	if item.OwnerID == actor.UserID ||
		actor.Can(auth.PermInstanceAll) || actor.Can(auth.PermReportReview) || actor.Can(auth.PermReportArchive) {
		return item, nil
	}
	return nil, httpx.New(httpx.CodeAuthForbidden, nil)
}

func (s *Service) buildArchive(ctx context.Context, item *store.Instance, reportItem *store.Report) (report.Archive, error) {
	exercise, err := s.db.ExerciseByID(ctx, item.ExerciseID)
	if err != nil {
		return report.Archive{}, err
	}
	version, err := s.db.SceneVersionByID(ctx, item.SceneVersionID)
	if err != nil {
		return report.Archive{}, err
	}
	owner, err := s.db.UserByID(ctx, item.OwnerID)
	if err != nil {
		return report.Archive{}, err
	}
	authz, err := s.db.AuthorizationByID(ctx, exercise.AuthorizationID)
	if err != nil {
		return report.Archive{}, err
	}
	manifest := &scene.Manifest{}
	if err := json.Unmarshal(version.Manifest, manifest); err != nil {
		return report.Archive{}, err
	}

	objectives, err := s.db.ObjectivesByVersion(ctx, item.SceneVersionID)
	if err != nil {
		return report.Archive{}, err
	}
	submissions, err := s.db.ListSubmissions(ctx, item.ID, item.OwnerID)
	if err != nil {
		return report.Archive{}, err
	}
	achieved := make(map[uuid.UUID]struct{}, len(submissions))
	for _, submission := range submissions {
		if submission.Correct {
			achieved[submission.ObjectiveID] = struct{}{}
		}
	}
	objectiveViews := make([]report.Objective, 0, len(objectives))
	for _, objective := range objectives {
		_, ok := achieved[objective.ID]
		objectiveViews = append(objectiveViews, report.Objective{
			Key: objective.Key, Name: objective.Name, Points: objective.Points,
			Achieved: ok, SkillPoints: objective.SkillPoints,
		})
	}

	stats, err := s.db.ProcessStatsFor(ctx, item.ID, item.OwnerID)
	if err != nil {
		return report.Archive{}, err
	}
	minutes := 0
	if stats.FirstAt != nil && stats.LastAt != nil {
		minutes = int(stats.LastAt.Sub(*stats.FirstAt).Minutes())
	}

	violations, err := s.db.ListViolations(ctx, item.ID)
	if err != nil {
		return report.Archive{}, err
	}
	violationViews := make([]report.Violation, 0, len(violations))
	for _, violation := range violations {
		violationViews = append(violationViews, report.Violation{
			Action: violation.Action, Detail: violation.Detail, OccurredAt: violation.OccurredAt,
		})
	}

	sheet, scoreErr := s.db.ScoreSheetByInstanceActor(ctx, item.ID, item.OwnerID)
	if scoreErr != nil {
		if errors.Is(scoreErr, store.ErrNotFound) {
			sheet, _ = s.computeFor(ctx, item, item.OwnerID)
		}
	}
	var scoreView *report.Score
	if sheet != nil {
		scoreView = &report.Score{
			LevelScore: sheet.LevelScore, DepthCoefficient: sheet.DepthCoefficient,
			SkillCoverage: sheet.SkillCoverage, Deductions: sheet.Deductions,
			ProcessScore: sheet.ProcessScore, ReportScore: sheet.ReportScore,
			Total: sheet.Total, Sealed: sheet.SealedAt != nil,
		}
	}

	archiveNo := ""
	if reportItem.ArchiveNo != nil {
		archiveNo = *reportItem.ArchiveNo
	}
	return report.Archive{
		ArchiveNo:         archiveNo,
		GeneratedAt:       time.Now(),
		ExerciseCode:      exercise.Code,
		ExerciseName:      exercise.Name,
		SceneKey:          item.SceneKey,
		SceneName:         manifest.Name,
		SceneType:         manifest.Type,
		Depth:             manifest.Depth,
		KnowledgeDomain:   manifest.KnowledgeDomain,
		TargetKey:         item.TargetKey,
		TargetNetwork:     item.TargetNetwork,
		OwnerUsername:     owner.Username,
		OwnerDisplayName:  owner.DisplayName,
		AuthorizationCode: authz.Code,
		AuthorizationName: authz.Title,
		AuthorizationSign: authz.SignerName + " / " + authz.SignerOrg,
		WindowStart:       authz.WindowStart,
		WindowEnd:         authz.WindowEnd,
		InstanceCreatedAt: item.CreatedAt,
		InstanceExpiresAt: item.ExpiresAt,
		ReportSubmittedAt: reportItem.SubmittedAt,
		ReviewScore:       reportItem.ReviewScore,
		ReviewedAt:        reportItem.ReviewedAt,
		ReportContent:     reportItem.Content,
		Score:             scoreView,
		Objectives:        objectiveViews,
		Process: report.Process{
			Events: stats.Events, Channels: stats.Channels,
			FirstAt: stats.FirstAt, LastAt: stats.LastAt, DurationMinutes: minutes,
		},
		Violations:        violationViews,
		ProhibitedActions: authz.ProhibitedActions,
	}, nil
}
