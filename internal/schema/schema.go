// Package schema は言語非依存のコード指標レポートと YAML カタログ定義を扱う。
package schema

import (
	"encoding/json"
	"fmt"
	"math"
	"strings"
)

const (
	DefaultMinTokens    = 60
	DefaultMinBodyLines = 6
)

type Metric struct {
	Key        string `json:"Key"`
	ID         string `json:"ID"`
	Label      string `json:"Label"`
	Unit       string `json:"Unit"`
	Definition string `json:"Definition"`
	Group      string `json:"Group"`
}

type Chart string

const (
	ChartLine Chart = ""
	ChartBars Chart = "bars"
)

type Comparison struct {
	Order int    `json:"Order"`
	Title string `json:"Title"`
	With  string `json:"With"`
	Hint  string `json:"Hint"`
}

type Lens struct {
	Key   string `json:"Key"`
	Focus string `json:"Focus"`
	Other string `json:"Other"`
}

// Panel は HTML ビューアーへ渡す描画指定。
type Panel struct {
	Key       string      `json:"Key"`
	Section   string      `json:"Section"`
	Chart     Chart       `json:"Chart,omitempty"`
	Compare   *Comparison `json:"Compare,omitempty"`
	Rank      int         `json:"Rank,omitempty"`
	Reference bool        `json:"Reference,omitempty"`
	Notes     []string    `json:"Notes,omitempty"`
}

type Decisions struct {
	Controls int `json:"Controls"`
	Cases    int `json:"Cases"`
	Logical  int `json:"Logical"`
}

type Repetition struct {
	First int   `json:"First"`
	Focus []int `json:"Focus,omitempty"`
	Other []int `json:"Other,omitempty"`
}

type Sites struct {
	Focus  []int         `json:"Focus"`
	Other  []int         `json:"Other"`
	Groups []*Repetition `json:"Groups,omitempty"`
}

type Function struct {
	File      string             `json:"File"`
	Line      int                `json:"Line"`
	Name      string             `json:"Name"`
	Values    map[string]float64 `json:"Values"`
	Breakdown map[string]*Sites  `json:"Breakdown"`
	Decisions *Decisions         `json:"Decisions,omitempty"`
	Notes     map[string]string  `json:"Notes,omitempty"`
}

func (f *Function) UnmarshalJSON(src []byte) error {
	var raw struct {
		File      string              `json:"File"`
		Line      int                 `json:"Line"`
		Name      string              `json:"Name"`
		Values    map[string]*float64 `json:"Values"`
		Breakdown map[string]*Sites   `json:"Breakdown"`
		Decisions *Decisions          `json:"Decisions,omitempty"`
		Notes     map[string]string   `json:"Notes,omitempty"`
	}
	if err := json.Unmarshal(src, &raw); err != nil {
		return err
	}
	values := make(map[string]float64, len(raw.Values))
	for k, v := range raw.Values {
		if v == nil {
			return fmt.Errorf("関数 %q の指標 %q が null です", raw.Name, k)
		}
		values[k] = *v
	}
	*f = Function{
		File:      raw.File,
		Line:      raw.Line,
		Name:      raw.Name,
		Values:    values,
		Breakdown: raw.Breakdown,
		Decisions: raw.Decisions,
		Notes:     raw.Notes,
	}
	return nil
}

type Distribution struct {
	Median float64 `json:"Median"`
	P90    float64 `json:"P90"`
	Max    float64 `json:"Max"`
}

type Profile struct {
	NonZero  int `json:"NonZero"`
	Distinct int `json:"Distinct"`
}

type Association struct {
	X   string  `json:"X"`
	Y   string  `json:"Y"`
	Rho float64 `json:"Rho"`
}

type Split struct {
	Focus              int `json:"Focus"`
	Other              int `json:"Other"`
	FocusFunctions     int `json:"FocusFunctions"`
	OtherOnlyFunctions int `json:"OtherOnlyFunctions"`
}

type Audit struct {
	Profiles   map[string]Profile `json:"Profiles"`
	Breakdown  map[string]Split   `json:"Breakdown"`
	Related    []Association      `json:"Related"`
	BodyGroups [][]int            `json:"BodyGroups"`
}

type Topic struct {
	Key   string `json:"Key"`
	Title string `json:"Title"`
	Hint  string `json:"Hint"`
}

type Scope string

const (
	ScopeDomain      Scope = "domain"
	ScopeInner       Scope = "inner"
	ScopeBoundary    Scope = "boundary"
	ScopeReference   Scope = "reference"
	ScopeFunction    Scope = "function"
	ScopeDeclaration Scope = "declaration"
)

type Mode string

const (
	ModeRecord Mode = "record"
	ModeSites  Mode = "sites"
	ModeLinked Mode = "linked"
)

type TopicDefinition struct {
	Topic
	Unit      string `json:"Unit"`
	Scope     Scope  `json:"Scope"`
	Mode      Mode   `json:"Mode"`
	Added     bool   `json:"Added,omitempty"`
	Rank      int    `json:"Rank,omitempty"`
	Preferred bool   `json:"Preferred,omitempty"`
}

type PairMetric struct {
	Key        string `json:"Key"`
	Label      string `json:"Label"`
	Unit       string `json:"Unit"`
	Definition string `json:"Definition"`
	MutualOnly bool   `json:"MutualOnly"`
	Rank       int    `json:"Rank"`
}

func DefaultPairMetrics(minTokens int) []PairMetric {
	if minTokens <= 0 {
		minTokens = DefaultMinTokens
	}
	return []PairMetric{
		{
			Key:        "pairs",
			Label:      "関数間の部分一致",
			Unit:       "組",
			Definition: fmt.Sprintf("同じ単位で%d字句以上が連続して一致した組。識別子を同一視した一致も含みます。", minTokens),
		},
		{
			Key:        "mutual",
			Label:      "互いに最長の一致",
			Unit:       "組",
			Definition: fmt.Sprintf("元の字句で%d以上一致する場合はその長さで、それ以外は識別子を同一視した長さで比較します。その条件で、どちらにも同じ長さ以上の別の相手がいない組です。", minTokens),
			MutualOnly: true,
			Rank:       6,
		},
	}
}

type Site struct {
	Line int    `json:"Line"`
	Name string `json:"Name"`
}

type Finding struct {
	Kind        string `json:"Kind"`
	File        string `json:"File"`
	Name        string `json:"Name"`
	Line        int    `json:"Line"`
	End         int    `json:"End"`
	Function    *int   `json:"Function,omitempty"`
	Sites       []Site `json:"Sites,omitempty"`
	Target      *int   `json:"Target,omitempty"`
	TargetSites []Site `json:"TargetSites,omitempty"`
}

type Span struct {
	Start  int `json:"Start"`
	End    int `json:"End"`
	Tokens int `json:"Tokens"`
}

type Match struct {
	A       int  `json:"A"`
	B       int  `json:"B"`
	SizeA   int  `json:"SizeA"`
	SizeB   int  `json:"SizeB"`
	Exact   Span `json:"Exact"`
	Pattern Span `json:"Pattern"`
	Mutual  bool `json:"Mutual"`
}

type PackageStats struct {
	Dir          string `json:"Dir"`
	Name         string `json:"Name"`
	Layer        string `json:"Layer"`
	Files        int    `json:"Files"`
	TestFiles    int    `json:"TestFiles"`
	Functions    int    `json:"Functions"`
	Imports      int    `json:"Imports"`
	LocalImports int    `json:"LocalImports"`
	Dependents   *int   `json:"Dependents"`
	HasModule    bool   `json:"HasModule"`
}

type ReviewResult struct {
	Topics     []Topic        `json:"Topics"`
	MinTokens  int            `json:"MinTokens"`
	SingleFile bool           `json:"SingleFile"`
	NotChecked []string       `json:"NotChecked"`
	Packages   []PackageStats `json:"Packages"`
	Findings   []Finding      `json:"Findings"`
	Matches    []Match        `json:"Matches"`
}

type Report struct {
	Version      int                     `json:"Version"`
	Label        string                  `json:"Label"`
	Language     string                  `json:"Language,omitempty"`
	IncludeTests bool                    `json:"IncludeTests"`
	Files        int                     `json:"Files"`
	Generated    int                     `json:"Generated"`
	TestsSkipped int                     `json:"TestsSkipped"`
	Metrics      []Metric                `json:"Metrics"`
	Views        []Panel                 `json:"Views,omitempty"`
	Lenses       []Lens                  `json:"Lenses"`
	Summary      map[string]Distribution `json:"Summary"`
	Functions    []Function              `json:"Functions"`
	Audit        Audit                   `json:"Audit"`
	Review       *ReviewResult           `json:"Review,omitempty"`
	Omitted      []string                `json:"Omitted,omitempty"`
}

// ParseReport は計測結果 JSON を読み込み、省略されたフィールドと集計値を補完する。
func ParseReport(src []byte, cfg *Config, labelOverride string) (Report, error) {
	trimmed := strings.TrimSpace(string(src))
	if !strings.HasPrefix(trimmed, "{") {
		return Report{}, fmt.Errorf("計測結果の JSON オブジェクトを指定してください")
	}
	var r Report
	if err := json.Unmarshal(src, &r); err != nil {
		return Report{}, err
	}
	if r.Functions == nil {
		return Report{}, fmt.Errorf("計測結果に Functions 配列がありません")
	}
	if labelOverride != "" {
		r.Label = labelOverride
	}
	if err := r.Normalize(cfg); err != nil {
		return Report{}, err
	}
	return r, nil
}

// Normalize は YAML カタログの適用・デフォルト補完・値検証・集計を行う。
func (r *Report) Normalize(cfg *Config) error {
	if r.Functions == nil {
		r.Functions = []Function{}
	}
	if r.Lenses == nil {
		r.Lenses = []Lens{}
	}
	if r.Audit.BodyGroups == nil {
		r.Audit.BodyGroups = [][]int{}
	}
	if r.Audit.Related == nil {
		r.Audit.Related = []Association{}
	}

	if cfg != nil {
		if r.Language == "" {
			r.Language = cfg.Language
		}
		if len(r.Metrics) == 0 && len(cfg.Metrics) > 0 {
			r.Metrics = cfg.MetricList()
		} else if len(cfg.Metrics) > 0 {
			byKey := cfg.MetricsByKey()
			for i, m := range r.Metrics {
				spec, ok := byKey[m.Key]
				if !ok {
					continue
				}
				if m.ID == "" {
					r.Metrics[i].ID = spec.ID
				}
				if m.Label == "" {
					r.Metrics[i].Label = spec.Label
				}
				if m.Unit == "" {
					r.Metrics[i].Unit = spec.Unit
				}
				if m.Group == "" {
					r.Metrics[i].Group = spec.Group
				}
				if m.Definition == "" {
					r.Metrics[i].Definition = spec.Definition
				}
			}
		}
		if len(r.Lenses) == 0 {
			r.Lenses = cfg.LensesFor(r.Metrics)
		}
	}

	if len(r.Metrics) == 0 {
		return fmt.Errorf("指標の定義（Metrics）が空です")
	}
	seen := make(map[string]bool, len(r.Metrics))
	for i := range r.Metrics {
		m := &r.Metrics[i]
		if strings.TrimSpace(m.Key) == "" {
			return fmt.Errorf("Metrics[%d]: Key が空です", i)
		}
		if seen[m.Key] {
			return fmt.Errorf("指標キー %q が重複しています", m.Key)
		}
		seen[m.Key] = true
		if m.ID == "" {
			m.ID = m.Key
		}
		if m.Label == "" {
			m.Label = m.Key
		}
		if m.Unit == "" {
			m.Unit = "件"
		}
		if m.Group == "" {
			m.Group = "指標"
		}
	}
	seenLenses := make(map[string]bool, len(r.Lenses))
	for i, l := range r.Lenses {
		if l.Key == "" || !seen[l.Key] || seenLenses[l.Key] {
			return fmt.Errorf("Lenses[%d]: 指標 %q が Metrics に存在しないか重複しています", i, l.Key)
		}
		seenLenses[l.Key] = true
	}

	files := map[string]bool{}
	for i := range r.Functions {
		fn := &r.Functions[i]
		if fn.File == "" || fn.Name == "" || fn.Line < 1 {
			return fmt.Errorf("関数 %d: File, Name, Line (>=1) を確認してください", i+1)
		}
		files[fn.File] = true
		if fn.Values == nil {
			fn.Values = map[string]float64{}
		}
		if fn.Breakdown == nil {
			fn.Breakdown = map[string]*Sites{}
		}
		for bk, sites := range fn.Breakdown {
			if sites == nil {
				delete(fn.Breakdown, bk)
				continue
			}
			if sites.Focus == nil {
				sites.Focus = []int{}
			}
			if sites.Other == nil {
				sites.Other = []int{}
			}
		}
		for _, m := range r.Metrics {
			v, ok := fn.Values[m.Key]
			if !ok {
				return fmt.Errorf("関数 %d (%s): 指標 %q の値がありません", i+1, fn.Name, m.Key)
			}
			if math.IsNaN(v) || math.IsInf(v, 0) || v < 0 {
				return fmt.Errorf("関数 %d (%s): 指標 %q の値が不正です (%v)", i+1, fn.Name, m.Key, v)
			}
		}
	}

	if r.Files == 0 && len(files) > 0 {
		r.Files = len(files)
	}
	if r.Version == 0 {
		if r.Review != nil {
			r.Version = 3
		} else {
			r.Version = 2
		}
	}
	if r.Review != nil {
		if len(r.Review.Topics) == 0 && cfg != nil && len(cfg.Topics) > 0 {
			for _, t := range cfg.Topics {
				r.Review.Topics = append(r.Review.Topics, Topic{Key: t.Key, Title: t.Title, Hint: t.Hint})
			}
		}
		if r.Review.Topics == nil {
			r.Review.Topics = []Topic{}
		}
		if r.Review.NotChecked == nil {
			r.Review.NotChecked = []string{}
		}
		if r.Review.Packages == nil {
			r.Review.Packages = []PackageStats{}
		}
		if r.Review.Findings == nil {
			r.Review.Findings = []Finding{}
		}
		if r.Review.Matches == nil {
			r.Review.Matches = []Match{}
		}
		if r.Review.MinTokens == 0 {
			if cfg != nil && cfg.MinTokens > 0 {
				r.Review.MinTokens = cfg.MinTokens
			} else {
				r.Review.MinTokens = DefaultMinTokens
			}
		}
		if err := validateReviewResult(r.Review, len(r.Functions)); err != nil {
			return err
		}
	}

	if err := validateBodyGroups(r.Audit.BodyGroups, len(r.Functions)); err != nil {
		return err
	}

	if len(r.Functions) > 0 {
		r.Summarize()
	} else {
		r.Summary = map[string]Distribution{}
		r.Audit.Profiles = map[string]Profile{}
		r.Audit.Breakdown = map[string]Split{}
		r.Audit.Related = []Association{}
	}

	r.Views = BuildPanels(r.Metrics, r.Functions, r.Views, cfg)
	return nil
}

func validateBodyGroups(groups [][]int, fnCount int) error {
	for i, group := range groups {
		if len(group) < 2 {
			return fmt.Errorf("Audit.BodyGroups[%d]: 2件以上の関数参照が必要です", i)
		}
		seen := make(map[int]bool, len(group))
		for _, idx := range group {
			if idx < 0 || idx >= fnCount || seen[idx] {
				return fmt.Errorf("Audit.BodyGroups[%d]: 関数参照 %d が範囲外または重複しています", i, idx)
			}
			seen[idx] = true
		}
	}
	return nil
}

func validateReviewResult(d *ReviewResult, fnCount int) error {
	knownTopics := make(map[string]bool, len(d.Topics))
	for _, t := range d.Topics {
		if t.Key == "" || knownTopics[t.Key] {
			return fmt.Errorf("Review.Topics に空または重複したキー %q があります", t.Key)
		}
		knownTopics[t.Key] = true
	}
	for i, m := range d.Matches {
		if m.A < 0 || m.B <= m.A || m.B >= fnCount {
			return fmt.Errorf("Review.Matches[%d]: 関数参照 (%d, %d) が範囲外です", i, m.A, m.B)
		}
	}
	for i, f := range d.Findings {
		if f.File == "" || f.Name == "" || f.Line < 1 {
			return fmt.Errorf("Review.Findings[%d]: File, Name, Line (>=1) を確認してください", i)
		}
		if !knownTopics[f.Kind] {
			return fmt.Errorf("Review.Findings[%d]: 未定義の観点 %q です", i, f.Kind)
		}
		if f.Function != nil && (*f.Function < 0 || *f.Function >= fnCount) {
			return fmt.Errorf("Review.Findings[%d]: Function 参照 %d が範囲外です", i, *f.Function)
		}
		if f.Target != nil && (*f.Target < 0 || *f.Target >= fnCount) {
			return fmt.Errorf("Review.Findings[%d]: Target 参照 %d が範囲外です", i, *f.Target)
		}
	}
	return nil
}

// BuildPanels は JSON 側の Views・YAML の view 定義・関数ごとの Notes を合成する。
func BuildPanels(metrics []Metric, functions []Function, embedded []Panel, cfg *Config) []Panel {
	fromJSON := make(map[string]Panel, len(embedded))
	for _, p := range embedded {
		fromJSON[p.Key] = p
	}
	var fromCFG map[string]MetricSpec
	if cfg != nil {
		fromCFG = cfg.MetricsByKey()
	}

	panels := make([]Panel, 0, len(metrics))
	for _, m := range metrics {
		p := Panel{Key: m.Key, Section: m.Group}
		if ep, ok := fromJSON[m.Key]; ok {
			p = ep
			if p.Section == "" {
				p.Section = m.Group
			}
		}
		if spec, ok := fromCFG[m.Key]; ok {
			p = mergePanelFromSpec(p, m, spec)
		}
		if len(p.Notes) == 0 && len(functions) > 0 {
			if notes := collectNotes(functions, m.Key); len(notes) > 0 {
				p.Notes = notes
			}
		}
		panels = append(panels, p)
	}
	return panels
}

func mergePanelFromSpec(p Panel, m Metric, spec MetricSpec) Panel {
	v := spec.View
	if v.Section != "" {
		p.Section = v.Section
	} else if p.Section == "" {
		p.Section = m.Group
	}
	if v.Chart != "" {
		if v.Chart == "bars" {
			p.Chart = ChartBars
		} else {
			p.Chart = ChartLine
		}
	}
	if v.Compare != nil {
		p.Compare = &Comparison{
			Order: v.Compare.Order,
			Title: v.Compare.Title,
			With:  v.Compare.With,
			Hint:  v.Compare.Hint,
		}
	}
	if v.Rank != 0 {
		p.Rank = v.Rank
	}
	if v.Reference {
		p.Reference = true
	}
	return p
}

func collectNotes(functions []Function, key string) []string {
	hasAny := false
	notes := make([]string, len(functions))
	for i, fn := range functions {
		if fn.Notes != nil {
			if text := fn.Notes[key]; text != "" {
				notes[i] = text
				hasAny = true
			}
		}
	}
	if !hasAny {
		return nil
	}
	return notes
}
