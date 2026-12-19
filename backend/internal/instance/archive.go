package instance

import (
	"archive/zip"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"time"

	"github.com/YINHN/HAOYU-SECURITY-LAB/backend/internal/auth"
	"github.com/YINHN/HAOYU-SECURITY-LAB/backend/internal/httpx"
	"github.com/YINHN/HAOYU-SECURITY-LAB/backend/internal/report"
	"github.com/YINHN/HAOYU-SECURITY-LAB/backend/internal/store"
)

// ArchiveExport 是批量导出结果（zip 落在系统临时目录，由接口层负责下载后清理）。
type ArchiveExport struct {
	Path        string    `json:"-"`
	Filename    string    `json:"filename"`
	Count       int       `json:"count"`
	GeneratedAt time.Time `json:"generatedAt"`
}

type archiveManifest struct {
	GeneratedAt time.Time                `json:"generatedAt"`
	Count       int                      `json:"count"`
	Filter      map[string]any           `json:"filter"`
	Reports     []archiveManifestEntry   `json:"reports"`
}

type archiveManifestEntry struct {
	ArchiveNo        string   `json:"archiveNo"`
	ExerciseCode     string   `json:"exerciseCode"`
	ExerciseName     string   `json:"exerciseName"`
	SceneKey         string   `json:"sceneKey"`
	OwnerUsername    string   `json:"ownerUsername"`
	OwnerDisplayName string   `json:"ownerDisplayName"`
	SubmittedAt      string   `json:"submittedAt"`
	ReviewedAt       *string  `json:"reviewedAt,omitempty"`
	ReviewScore      *float64 `json:"reviewScore,omitempty"`
	Fingerprint      string   `json:"fingerprint"`
	Files            []string `json:"files"`
}

// ExportReportArchives 按检索条件批量导出归档报告：每份报告包含 HTML/PDF 与统一清单。
func (s *Service) ExportReportArchives(ctx context.Context, actor auth.Principal, filter store.ReportArchiveFilter) (*ArchiveExport, error) {
	if !actor.Can(auth.PermReportArchive) {
		return nil, httpx.New(httpx.CodeAuthForbidden, nil)
	}
	rows, err := s.db.ReportArchiveExportRows(ctx, filter, 500)
	if err != nil {
		return nil, err
	}
	if len(rows) == 0 {
		return nil, httpx.Newf(httpx.CodeNotFound, "没有匹配的归档报告")
	}

	temp, err := os.CreateTemp("", "hysl-archives-*.zip")
	if err != nil {
		return nil, httpx.Wrap(httpx.CodeInternal, err, nil)
	}
	path := temp.Name()
	success := false
	defer func() {
		if !success {
			_ = temp.Close()
			_ = os.Remove(path)
		}
	}()

	zw := zip.NewWriter(temp)
	generatedAt := time.Now()
	manifest := archiveManifest{
		GeneratedAt: generatedAt,
		Count:       len(rows),
		Filter:      archiveFilterView(filter),
		Reports:     make([]archiveManifestEntry, 0, len(rows)),
	}
	for i := range rows {
		row := &rows[i]
		item, err := s.db.InstanceByID(ctx, row.InstanceID)
		if err != nil {
			return nil, fmt.Errorf("加载实例 %s 失败: %w", row.InstanceID, err)
		}
		reportItem, err := s.db.ReportByID(ctx, row.ReportID)
		if err != nil {
			return nil, fmt.Errorf("加载报告 %s 失败: %w", row.ArchiveNo, err)
		}
		archive, err := s.buildArchive(ctx, item, reportItem)
		if err != nil {
			return nil, fmt.Errorf("构建归档 %s 失败: %w", row.ArchiveNo, err)
		}
		htmlPath, pdfPath, err := s.reports.Render(archive)
		if err != nil {
			return nil, fmt.Errorf("渲染归档 %s 失败: %w", row.ArchiveNo, err)
		}
		base := report.FileBaseName(row.ArchiveNo)
		htmlName := "reports/" + base + "/" + base + ".html"
		pdfName := "reports/" + base + "/" + base + ".pdf"
		if err := addZipFile(zw, htmlPath, htmlName); err != nil {
			return nil, err
		}
		if err := addZipFile(zw, pdfPath, pdfName); err != nil {
			return nil, err
		}
		entry := archiveManifestEntry{
			ArchiveNo: row.ArchiveNo, ExerciseCode: row.ExerciseCode, ExerciseName: row.ExerciseName,
			SceneKey: row.SceneKey, OwnerUsername: row.OwnerUsername, OwnerDisplayName: row.OwnerDisplayName,
			SubmittedAt: row.SubmittedAt.Format(time.RFC3339), ReviewScore: row.ReviewScore,
			Fingerprint: report.Fingerprint(archive), Files: []string{htmlName, pdfName},
		}
		if row.ReviewedAt != nil {
			reviewedAt := row.ReviewedAt.Format(time.RFC3339)
			entry.ReviewedAt = &reviewedAt
		}
		manifest.Reports = append(manifest.Reports, entry)
	}

	raw, err := json.MarshalIndent(manifest, "", "  ")
	if err != nil {
		return nil, err
	}
	entry, err := zw.Create("manifest.json")
	if err != nil {
		return nil, err
	}
	if _, err := entry.Write(raw); err != nil {
		return nil, err
	}
	if err := zw.Close(); err != nil {
		return nil, err
	}
	if err := temp.Close(); err != nil {
		return nil, err
	}
	success = true
	return &ArchiveExport{
		Path: path, Count: len(rows), GeneratedAt: generatedAt,
		Filename: "HYSL-REPORTS-" + generatedAt.Format("20060102-150405") + ".zip",
	}, nil
}

func addZipFile(zw *zip.Writer, source, name string) error {
	file, err := os.Open(source)
	if err != nil {
		return fmt.Errorf("读取归档文件 %s 失败: %w", filepath.Base(source), err)
	}
	defer func() { _ = file.Close() }()
	writer, err := zw.Create(name)
	if err != nil {
		return err
	}
	if _, err := io.Copy(writer, file); err != nil {
		return fmt.Errorf("写入归档文件 %s 失败: %w", name, err)
	}
	return nil
}

func archiveFilterView(filter store.ReportArchiveFilter) map[string]any {
	view := map[string]any{}
	if filter.From != nil {
		view["from"] = filter.From.Format(time.RFC3339)
	}
	if filter.To != nil {
		view["to"] = filter.To.Format(time.RFC3339)
	}
	if filter.SceneKey != "" {
		view["sceneKey"] = filter.SceneKey
	}
	if filter.ParticipantID != nil {
		view["participantId"] = filter.ParticipantID.String()
	}
	if filter.ArchiveNo != "" {
		view["archiveNo"] = filter.ArchiveNo
	}
	return view
}
