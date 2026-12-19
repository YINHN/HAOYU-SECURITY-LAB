// Package scoring 实现评分口径：关卡分 × 深度系数 + 技能点覆盖 − 扣分 + 过程分 + 报告分。
package scoring

import (
	"math"
	"sort"
	"time"
)

// Config 是评分权重，来源于平台配置，可按演练口径调整。
type Config struct {
	SkillCoverageWeight float64
	ProcessMax          float64
	ReportMax           float64
	ProhibitedPenalty   float64
	DepthCoefficients   map[string]float64
}

// ObjectiveResult 是单个关卡的完成情况。
type ObjectiveResult struct {
	Key         string
	Name        string
	Points      int
	Achieved    bool
	SkillPoints []string
}

// ProcessInput 是过程分输入：操作密度、通道覆盖、用时。
type ProcessInput struct {
	Events   int
	Channels []string
	Elapsed  time.Duration
}

// Input 是评分输入。
type Input struct {
	Depth                string
	Objectives           []ObjectiveResult
	DeclaredSkillPoints  []string
	ProhibitedViolations int
	HintUsages           int
	HintPenalty          float64
	ExtraDeduction       float64
	Process              ProcessInput
	ReportScore          *float64 // 报告复核分 0-100，未复核为空
}

// Output 是评分明细。
type Output struct {
	LevelScore       float64        `json:"levelScore"`
	DepthCoefficient float64        `json:"depthCoefficient"`
	SkillCoverage    float64        `json:"skillCoverage"`
	Deductions       float64        `json:"deductions"`
	ProcessScore     float64        `json:"processScore"`
	ReportScore      float64        `json:"reportScore"`
	Total            float64        `json:"total"`
	Detail           map[string]any `json:"detail"`
}

// 过程分内部权重：操作密度 50%、通道覆盖 30%、时效 20%。
const (
	processDensityWeight    = 0.5
	processChannelWeight    = 0.3
	processTimelinessWeight = 0.2
	densitySaturation       = 40 // 40 条以上过程记录记满
	timelyThreshold         = 90 * time.Minute
	fullTimelinessWindow    = 4 * time.Hour
)

// Compute 计算评分明细，结果保留两位小数。
func Compute(cfg Config, in Input) Output {
	coefficient, ok := cfg.DepthCoefficients[in.Depth]
	if !ok {
		coefficient = 1
	}

	levelScore := 0.0
	covered := map[string]struct{}{}
	for _, objective := range in.Objectives {
		if !objective.Achieved {
			continue
		}
		levelScore += float64(objective.Points)
		for _, skill := range objective.SkillPoints {
			covered[skill] = struct{}{}
		}
	}

	coverageRatio := 0.0
	if len(in.DeclaredSkillPoints) > 0 {
		declared := map[string]struct{}{}
		for _, skill := range in.DeclaredSkillPoints {
			declared[skill] = struct{}{}
		}
		hit := 0
		for skill := range covered {
			if _, ok := declared[skill]; ok {
				hit++
			}
		}
		coverageRatio = float64(hit) / float64(len(declared))
	}
	skillCoverage := round2(coverageRatio * cfg.SkillCoverageWeight)

	deductions := round2(float64(in.ProhibitedViolations)*cfg.ProhibitedPenalty + in.HintPenalty + in.ExtraDeduction)
	processScore := round2(processScore(cfg.ProcessMax, in.Process))

	reportScore := 0.0
	reportReviewed := in.ReportScore != nil
	if reportReviewed {
		reportScore = round2(math.Min(100, math.Max(0, *in.ReportScore)) / 100 * cfg.ReportMax)
	}

	total := levelScore*coefficient + skillCoverage - deductions + processScore + reportScore
	if total < 0 {
		total = 0
	}
	total = round2(total)

	coveredList := make([]string, 0, len(covered))
	for skill := range covered {
		coveredList = append(coveredList, skill)
	}
	sort.Strings(coveredList)

	return Output{
		LevelScore:       round2(levelScore),
		DepthCoefficient: coefficient,
		SkillCoverage:    skillCoverage,
		Deductions:       deductions,
		ProcessScore:     processScore,
		ReportScore:      reportScore,
		Total:            total,
		Detail: map[string]any{
			"formula":              "关卡分 × 深度系数 + 技能点覆盖 − 扣分 + 过程分 + 报告分",
			"depth":                in.Depth,
			"achievedObjectives":   achievedKeys(in.Objectives),
			"coveredSkillPoints":   coveredList,
			"declaredSkillPoints":  in.DeclaredSkillPoints,
			"skillCoverageRatio":   round4(coverageRatio),
			"processEvents":        in.Process.Events,
			"processChannels":      in.Process.Channels,
			"prohibitedViolations": in.ProhibitedViolations,
			"hintUsages":           in.HintUsages,
			"hintPenalty":          round2(in.HintPenalty),
			"reportReviewed":       reportReviewed,
		},
	}
}

func processScore(max float64, in ProcessInput) float64 {
	if max <= 0 {
		return 0
	}
	density := math.Min(1, float64(in.Events)/densitySaturation)
	channel := 0.0
	switch len(in.Channels) {
	case 0:
		channel = 0
	case 1:
		channel = 0.5
	default:
		channel = 1
	}
	timeliness := 0.0
	switch {
	case in.Elapsed <= 0:
		timeliness = 0
	case in.Elapsed <= timelyThreshold:
		timeliness = 1
	case in.Elapsed <= fullTimelinessWindow:
		timeliness = 0.5
	}
	score := max * (density*processDensityWeight + channel*processChannelWeight + timeliness*processTimelinessWeight)
	return math.Min(max, score)
}

func achievedKeys(objectives []ObjectiveResult) []string {
	out := make([]string, 0, len(objectives))
	for _, o := range objectives {
		if o.Achieved {
			out = append(out, o.Key)
		}
	}
	sort.Strings(out)
	return out
}

func round2(v float64) float64 { return math.Round(v*100) / 100 }
func round4(v float64) float64 { return math.Round(v*10000) / 10000 }
