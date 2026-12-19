package store

import (
	"context"
	"time"

	"github.com/google/uuid"
)

// Overview 是大屏与健康页使用的聚合指标。
type Overview struct {
	RunningInstances  int            `json:"runningInstances"`
	ActiveInstances   int            `json:"activeInstances"`
	ActiveExercises   int            `json:"activeExercises"`
	PublishedScenes   int            `json:"publishedScenes"`
	DomainScenes      map[string]int `json:"domainScenes"`
	InstanceStatuses  map[string]int `json:"instanceStatuses"`
	AuditEventsLast24 int            `json:"auditEventsLast24h"`
	SubmissionsLast24 int            `json:"submissionsLast24h"`
	ScoreTop          []TopScore     `json:"scoreTop"`
	GeneratedAt       time.Time      `json:"generatedAt"`
}

// TopScore 是排行榜条目。
type TopScore struct {
	ActorID     uuid.UUID `json:"actorId"`
	ActorName   string    `json:"actorName"`
	ExerciseID  uuid.UUID `json:"exerciseId"`
	SceneKey    string    `json:"sceneKey"`
	Depth       string    `json:"depth"`
	Total       float64   `json:"total"`
	ComputedAt  time.Time `json:"computedAt"`
}

// BuildOverview 汇总大屏指标。
func (db *DB) BuildOverview(ctx context.Context) (*Overview, error) {
	overview := &Overview{GeneratedAt: time.Now().UTC(), DomainScenes: map[string]int{}, InstanceStatuses: map[string]int{}}

	statuses, err := db.InstanceStatusCounts(ctx)
	if err != nil {
		return nil, err
	}
	overview.InstanceStatuses = statuses
	overview.RunningInstances = statuses[InstanceRunning]
	overview.ActiveInstances = statuses[InstancePending] + statuses[InstanceProvisioning] + statuses[InstanceRunning] + statuses[InstanceStopped]

	if overview.ActiveExercises, err = db.count(ctx, `SELECT count(*) FROM exercises WHERE status = 'active'`); err != nil {
		return nil, err
	}
	if overview.PublishedScenes, err = db.count(ctx, `SELECT count(DISTINCT scene_id) FROM scene_versions WHERE state IN ('published', 'gray')`); err != nil {
		return nil, err
	}
	if overview.AuditEventsLast24, err = db.count(ctx, `SELECT count(*) FROM audit_logs WHERE occurred_at > now() - interval '24 hours'`); err != nil {
		return nil, err
	}
	if overview.SubmissionsLast24, err = db.count(ctx, `SELECT count(*) FROM submissions WHERE created_at > now() - interval '24 hours'`); err != nil {
		return nil, err
	}

	domains, err := db.SceneDomainStats(ctx)
	if err != nil {
		return nil, err
	}
	overview.DomainScenes = domains

	top, err := db.TopScores(ctx, 8)
	if err != nil {
		return nil, err
	}
	overview.ScoreTop = top
	return overview, nil
}

// SceneDomainStats 统计线上场景在各知识域的分布。
func (db *DB) SceneDomainStats(ctx context.Context) (map[string]int, error) {
	rows, err := db.pool.Query(ctx, `SELECT s.knowledge_domain, count(DISTINCT s.id)
		FROM scenes s JOIN scene_versions sv ON sv.scene_id = s.id
		WHERE sv.state IN ('published', 'gray') GROUP BY s.knowledge_domain`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[string]int{}
	for rows.Next() {
		var domain string
		var count int
		if err := rows.Scan(&domain, &count); err != nil {
			return nil, err
		}
		out[domain] = count
	}
	return out, rows.Err()
}

// TopScores 返回最近评分排行。
func (db *DB) TopScores(ctx context.Context, limit int) ([]TopScore, error) {
	if limit <= 0 || limit > 50 {
		limit = 8
	}
	rows, err := db.pool.Query(ctx, `SELECT ss.actor_id, COALESCE(u.display_name, u.username), ss.exercise_id,
			COALESCE(i.scene_key, ''), ss.depth, ss.total, ss.computed_at
		FROM score_sheets ss
		JOIN users u ON u.id = ss.actor_id
		LEFT JOIN instances i ON i.id = ss.instance_id
		ORDER BY ss.total DESC, ss.computed_at DESC LIMIT $1`, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	items := make([]TopScore, 0, limit)
	for rows.Next() {
		var t TopScore
		if err := rows.Scan(&t.ActorID, &t.ActorName, &t.ExerciseID, &t.SceneKey, &t.Depth, &t.Total, &t.ComputedAt); err != nil {
			return nil, err
		}
		items = append(items, t)
	}
	return items, rows.Err()
}

func (db *DB) count(ctx context.Context, query string, args ...any) (int, error) {
	var value int
	if err := db.pool.QueryRow(ctx, query, args...).Scan(&value); err != nil {
		return 0, err
	}
	return value, nil
}
