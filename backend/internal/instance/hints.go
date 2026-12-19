package instance

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"strings"
	"time"

	"github.com/google/uuid"

	"github.com/YINHN/HAOYU-SECURITY-LAB/backend/internal/auth"
	"github.com/YINHN/HAOYU-SECURITY-LAB/backend/internal/httpx"
	"github.com/YINHN/HAOYU-SECURITY-LAB/backend/internal/store"
)

// HintPenaltyPerUse 与前端提示扣分口径保持一致：每使用一条提示扣 2 分。
const HintPenaltyPerUse = 2.0

// HintView 是单条提示的对外结构。
type HintView struct {
	Index   int        `json:"index"`
	Level   int        `json:"level"`
	Title   string     `json:"title"`
	Text    string     `json:"text"`
	Penalty float64    `json:"penalty"`
	Used    bool       `json:"used"`
	UsedAt  *time.Time `json:"usedAt,omitempty"`
}

// HintState 是某关卡提示的完整状态。
type HintState struct {
	Objective     string     `json:"objective"`
	ObjectiveName string     `json:"objectiveName"`
	Hints         []HintView `json:"hints"`
	Hint          *HintView  `json:"hint,omitempty"`
	Used          int        `json:"used"`
	TotalPenalty  float64    `json:"totalPenalty"`
}

// HintUseResult 是使用提示后的结果，附带最新评分。
type HintUseResult struct {
	Objective     string            `json:"objective"`
	ObjectiveName string            `json:"objectiveName"`
	Hints         []HintView        `json:"hints"`
	Hint          HintView          `json:"hint"`
	Next          *HintView         `json:"next,omitempty"`
	Used          int               `json:"used"`
	TotalPenalty  float64           `json:"totalPenalty"`
	Created       bool              `json:"created"`
	Score         *store.ScoreSheet `json:"score,omitempty"`
}

// ListHints 返回某关卡的提示列表与使用状态；不传 objective 时返回全部关卡提示。
func (s *Service) ListHints(ctx context.Context, actor auth.Principal, instanceID uuid.UUID, objectiveKey string) ([]HintState, error) {
	item, err := s.loadHintInstance(ctx, actor, instanceID, false)
	if err != nil {
		return nil, err
	}
	objectives, err := s.db.ObjectivesByVersion(ctx, item.SceneVersionID)
	if err != nil {
		return nil, err
	}
	if strings.TrimSpace(objectiveKey) != "" {
		objective, err := s.db.ObjectiveByKey(ctx, item.SceneVersionID, strings.TrimSpace(objectiveKey))
		if err != nil {
			if errors.Is(err, store.ErrNotFound) {
				return nil, httpx.Newf(httpx.CodeNotFound, "关卡 %s 不存在", objectiveKey)
			}
			return nil, err
		}
		objectives = []store.Objective{*objective}
	}
	usages, err := s.db.ListHintUsages(ctx, item.ID, item.OwnerID)
	if err != nil {
		return nil, err
	}
	states := make([]HintState, 0, len(objectives))
	for _, objective := range objectives {
		states = append(states, buildHintState(objective, usages))
	}
	if strings.TrimSpace(objectiveKey) != "" && len(states) == 0 {
		return nil, httpx.Newf(httpx.CodeNotFound, "关卡 %s 不存在", objectiveKey)
	}
	return states, nil
}

// UseHint 记录一次提示使用，写入过程记录并重算扣分；重复使用同一提示不会重复扣分。
func (s *Service) UseHint(ctx context.Context, actor auth.Principal, instanceID uuid.UUID, objectiveKey string, index *int) (*HintUseResult, error) {
	if strings.TrimSpace(objectiveKey) == "" {
		return nil, httpx.Newf(httpx.CodeValidation, "缺少 objective 参数")
	}
	item, err := s.loadHintInstance(ctx, actor, instanceID, true)
	if err != nil {
		return nil, err
	}
	if err := s.ensureNotSealed(ctx, item.ID, item.OwnerID); err != nil {
		return nil, err
	}
	objective, err := s.db.ObjectiveByKey(ctx, item.SceneVersionID, strings.TrimSpace(objectiveKey))
	if err != nil {
		if errors.Is(err, store.ErrNotFound) {
			return nil, httpx.Newf(httpx.CodeNotFound, "关卡 %s 不存在", objectiveKey)
		}
		return nil, err
	}
	texts := hintTexts(objective)
	usages, err := s.db.ListHintUsages(ctx, item.ID, item.OwnerID)
	if err != nil {
		return nil, err
	}
	used := make(map[int]store.HintUsage, len(usages))
	for _, usage := range usages {
		if usage.ObjectiveID == objective.ID {
			used[usage.Index] = usage
		}
	}

	chosen := -1
	if index == nil {
		for i := range texts {
			if _, ok := used[i]; !ok {
				chosen = i
				break
			}
		}
		if chosen < 0 {
			return nil, httpx.Newf(httpx.CodeValidation, "关卡 %s 的提示已全部使用", objective.Key)
		}
	} else {
		chosen = *index
		if chosen < 0 || chosen >= len(texts) {
			return nil, httpx.Newf(httpx.CodeValidation, "提示序号必须在 0-%d 之间", len(texts)-1)
		}
	}

	created := false
	if _, already := used[chosen]; !already {
		usage := &store.HintUsage{
			InstanceID: item.ID, ActorID: item.OwnerID, ObjectiveID: objective.ID,
			Index: chosen, Text: texts[chosen], Penalty: HintPenaltyPerUse,
		}
		created, err = s.db.InsertHintUsage(ctx, usage)
		if err != nil {
			return nil, err
		}
		if !created {
			// 并发重复提交：重新读取，保证返回状态与库内一致。
			usages, err = s.db.ListHintUsages(ctx, item.ID, item.OwnerID)
			if err != nil {
				return nil, err
			}
			used = make(map[int]store.HintUsage, len(usages))
			for _, usageItem := range usages {
				if usageItem.ObjectiveID == objective.ID {
					used[usageItem.Index] = usageItem
				}
			}
		}
		if created {
			used[chosen] = *usage
			payload, _ := json.Marshal(map[string]any{
				"objective": objective.Key, "hint": usage.Text, "index": chosen,
				"penalty": usage.Penalty, "totalPenalty": sumPenalty(usages),
			})
			if err := s.db.AppendProcessEvent(ctx, &store.ProcessEvent{
				InstanceID: item.ID, ActorID: &item.OwnerID, Channel: "browser_terminal", Kind: "hint", Payload: payload,
			}); err != nil {
				s.log.Warn("record hint process event failed", "instance", item.ID, "error", err)
			}
			s.hub.Broadcast("instances", "instance.hint_used", map[string]any{
				"instanceId": item.ID, "objective": objective.Key, "index": chosen, "penalty": usage.Penalty,
			})
		}
	}

	state := buildHintState(*objective, values(used))
	sheet, err := s.computeFor(ctx, item, item.OwnerID)
	if err != nil {
		s.log.Warn("recompute score after hint failed", "instance", item.ID, "error", err)
	}
	return &HintUseResult{
		Objective: state.Objective, ObjectiveName: state.ObjectiveName,
		Hints: state.Hints, Hint: state.Hints[chosen], Next: state.Hint,
		Used: state.Used, TotalPenalty: state.TotalPenalty, Created: created, Score: sheet,
	}, nil
}

// loadHintInstance 校验提示访问权限：读取允许本人或实例管理员，使用仅限实例所有者。
func (s *Service) loadHintInstance(ctx context.Context, actor auth.Principal, instanceID uuid.UUID, forUse bool) (*store.Instance, error) {
	item, err := s.db.InstanceByID(ctx, instanceID)
	if err != nil {
		if errors.Is(err, store.ErrNotFound) {
			return nil, httpx.New(httpx.CodeNotFound, nil)
		}
		return nil, err
	}
	if forUse {
		if item.OwnerID != actor.UserID {
			return nil, httpx.New(httpx.CodeAuthForbidden, map[string]string{"hint": "仅实例所有者可使用提示"})
		}
	} else if item.OwnerID != actor.UserID && !actor.Can(auth.PermInstanceAll) {
		return nil, httpx.New(httpx.CodeAuthForbidden, nil)
	}
	if item.Status != store.InstanceRunning {
		return nil, httpx.Newf(httpx.CodeInstanceState, "实例状态为 %s，提示不可用", item.Status)
	}
	return item, nil
}

func buildHintState(objective store.Objective, usages []store.HintUsage) HintState {
	texts := hintTexts(&objective)
	byIndex := make(map[int]store.HintUsage, len(usages))
	for _, usage := range usages {
		if usage.ObjectiveID == objective.ID {
			byIndex[usage.Index] = usage
		}
	}
	hints := make([]HintView, 0, len(texts))
	var next *HintView
	usedCount := 0
	total := 0.0
	for i, text := range texts {
		view := HintView{Index: i, Level: i + 1, Title: fmt.Sprintf("提示 %d", i+1), Text: text, Penalty: HintPenaltyPerUse}
		if usage, ok := byIndex[i]; ok {
			usedAt := usage.UsedAt
			view.Used = true
			view.UsedAt = &usedAt
			view.Penalty = usage.Penalty
			usedCount++
			total += usage.Penalty
		} else if next == nil {
			candidate := view
			next = &candidate
		}
		hints = append(hints, view)
	}
	return HintState{
		Objective: objective.Key, ObjectiveName: objective.Name,
		Hints: hints, Hint: next, Used: usedCount, TotalPenalty: round2(total),
	}
}

// hintTexts 优先使用场景声明的提示；未声明时按关卡名称与技能点生成一条保底提示。
func hintTexts(objective *store.Objective) []string {
	declared := make([]string, 0, len(objective.Hints))
	for _, hint := range objective.Hints {
		if trimmed := strings.TrimSpace(hint); trimmed != "" {
			declared = append(declared, trimmed)
		}
	}
	if len(declared) > 0 {
		return declared
	}
	skills := strings.Join(objective.SkillPoints, "、")
	if skills != "" {
		return []string{fmt.Sprintf("提示：本关「%s」考察 %s。先确认授权靶标入口与可利用输入点，结合回显逐步验证，操作不要越出授权网段。", objective.Name, skills)}
	}
	return []string{fmt.Sprintf("提示：本关「%s」。先确认授权靶标入口与可利用输入点，结合回显逐步验证，操作不要越出授权网段。", objective.Name)}
}

func sumPenalty(usages []store.HintUsage) float64 {
	total := 0.0
	for _, usage := range usages {
		total += usage.Penalty
	}
	return round2(total)
}

func values(usages map[int]store.HintUsage) []store.HintUsage {
	out := make([]store.HintUsage, 0, len(usages))
	for _, usage := range usages {
		out = append(out, usage)
	}
	return out
}

func round2(value float64) float64 {
	return math.Round(value*100) / 100
}
