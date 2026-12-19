package api

import (
	"testing"
	"time"

	"github.com/google/uuid"

	"github.com/YINHN/HAOYU-SECURITY-LAB/backend/internal/targetimage"
)

func TestTargetImageJobViewMatchesFrontendContract(t *testing.T) {
	now := time.Now().UTC()
	started := now.Add(-2 * time.Second)
	finished := now
	job := targetimage.Job{
		ID: uuid.New(), Status: targetimage.JobRunning, SceneKeys: []string{"web-sqli"},
		Images: []string{"hysl/target-shop-sqli:1.0.0"}, Total: 4, Completed: 1,
		CreatedAt: now, StartedAt: &started, Current: "hysl/target-shop-sqli:1.0.0",
		Logs: []string{"step 1"},
	}
	view := targetImageJobView(job)
	if view["progress"] != 25 {
		t.Fatalf("进度 = %v, want 25", view["progress"])
	}
	if len(view["imageIds"].([]string)) != 1 || len(view["sceneKeys"].([]string)) != 1 {
		t.Fatalf("任务镜像/场景字段异常: %#v", view)
	}
	if view["message"] != "正在构建 hysl/target-shop-sqli:1.0.0" {
		t.Fatalf("运行中消息异常: %v", view["message"])
	}
	if view["elapsedMs"].(int64) <= 0 {
		t.Fatalf("耗时未计算: %v", view["elapsedMs"])
	}

	job.Status = targetimage.JobSucceeded
	job.FinishedAt = &finished
	job.Completed = 4
	view = targetImageJobView(job)
	if view["progress"] != 100 || view["message"] != "镜像构建完成" {
		t.Fatalf("完成任务字段异常: %#v", view)
	}
}
