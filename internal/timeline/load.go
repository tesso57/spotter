package timeline

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"

	"github.com/tesso57/spotter/internal/schema"
)

type savedReport struct {
	Version      int             `json:"Version"`
	Files        int             `json:"Files"`
	Label        string          `json:"Label"`
	Language     string          `json:"Language"`
	IncludeTests *bool           `json:"IncludeTests"`
	Metrics      []schema.Metric `json:"Metrics"`
	Views        []schema.Panel  `json:"Views"`
	Omitted      []string        `json:"Omitted"`
	Functions    []savedFunction `json:"Functions"`
	Review       *trendReview    `json:"Review"`
}

func (t *Series) readFrame(file string, cfg *schema.Config) (Frame, error) {
	src, err := os.ReadFile(file)
	if err != nil {
		return Frame{}, err
	}
	return t.parseFrame(src, filepath.Base(file), "", "", cfg)
}

func (t *Series) parseFrame(src []byte, fallbackLabel, date, commit string, cfg *schema.Config) (Frame, error) {
	var saved savedReport
	if err := json.Unmarshal(src, &saved); err != nil {
		return Frame{}, err
	}
	if saved.Functions == nil {
		return Frame{}, fmt.Errorf("計測結果の形式（Functions）を確認してください")
	}

	// YAML に指標が定義されていて JSON に Metrics が省略されている場合は補完する。
	if len(saved.Metrics) == 0 && cfg != nil && len(cfg.Metrics) > 0 {
		saved.Metrics = cfg.MetricList()
	}
	normalizeMetrics(saved.Metrics, cfg)

	// Series が未初期化なら最初の JSON から指標定義を自動採用する。
	if len(t.Metrics) == 0 {
		if len(saved.Metrics) == 0 {
			return Frame{}, fmt.Errorf("指標の定義（Metrics）がありません")
		}
		t.Metrics = saved.Metrics
		t.Views = schema.BuildPanels(t.Metrics, nil, saved.Views, cfg)
	}
	if t.Language == "" && saved.Language != "" {
		t.Language = saved.Language
	}

	// 省略可能なメタのデフォルト補完
	version := saved.Version
	if version == 0 {
		if saved.Review != nil {
			version = 3
		} else {
			version = 2
		}
	}
	includeTests := false
	if saved.IncludeTests != nil {
		includeTests = *saved.IncludeTests
	}
	files := saved.Files
	if files == 0 && len(saved.Functions) > 0 {
		uniq := map[string]bool{}
		for _, fn := range saved.Functions {
			uniq[fn.File] = true
		}
		files = len(uniq)
	}
	if version < 1 || version > 3 || files < 1 {
		return Frame{}, fmt.Errorf("計測結果の形式や対象ファイル数を確認してください")
	}

	plan, err := t.columns(saved.Metrics, saved.Omitted)
	if err != nil {
		return Frame{}, err
	}
	f := Frame{
		Label:        strings.TrimSpace(saved.Label),
		Date:         date,
		Commit:       commit,
		Version:      version,
		IncludeTests: includeTests,
		Files:        files,
		Rows:         make([]Row, len(saved.Functions)),
		Review:       saved.Review,
	}
	if f.Label == "" {
		f.Label = fallbackLabel
	}
	f.Missing = plan.missing
	for i, fn := range saved.Functions {
		row, err := plan.row(fn)
		if err != nil {
			return Frame{}, fmt.Errorf("関数 %d: %w", i+1, err)
		}
		f.Rows[i] = row
	}
	if f.Review != nil {
		t.ensureTopicsFromReview(f.Review)
	}
	if err := t.prepareReview(f); err != nil {
		return Frame{}, err
	}
	return f, nil
}

func normalizeMetrics(metrics []schema.Metric, cfg *schema.Config) {
	var byKey map[string]schema.MetricSpec
	if cfg != nil {
		byKey = cfg.MetricsByKey()
	}
	for i := range metrics {
		m := &metrics[i]
		if spec, ok := byKey[m.Key]; ok {
			if m.ID == "" {
				m.ID = spec.ID
			}
			if m.Label == "" {
				m.Label = spec.Label
			}
			if m.Unit == "" {
				m.Unit = spec.Unit
			}
			if m.Group == "" {
				m.Group = spec.Group
			}
			if m.Definition == "" {
				m.Definition = spec.Definition
			}
		}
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
}

// YAML で Topics を宣言していない場合、入力 JSON の Review.Topics から自動補完する。
func (t *Series) ensureTopicsFromReview(d *trendReview) {
	if d == nil {
		return
	}
	if t.MinTokens == 0 {
		if d.MinTokens > 0 {
			t.MinTokens = d.MinTokens
		} else {
			t.MinTokens = schema.DefaultMinTokens
		}
	}
	if len(t.Topics) > 0 {
		return
	}
	modes := inferTopicModes(d.Findings)
	for _, topic := range d.Topics {
		mode := modes[topic.Key]
		if mode == "" {
			mode = schema.ModeRecord
		}
		t.Topics = append(t.Topics, schema.TopicDefinition{
			Topic: topic,
			Unit:  "件",
			Scope: schema.ScopeFunction,
			Mode:  mode,
		})
	}
}

func inferTopicModes(findings []schema.Finding) map[string]schema.Mode {
	modes := map[string]schema.Mode{}
	for _, f := range findings {
		switch {
		case f.Target != nil && len(f.TargetSites) > 0:
			modes[f.Kind] = schema.ModeLinked
		case len(f.Sites) > 0 && modes[f.Kind] != schema.ModeLinked:
			modes[f.Kind] = schema.ModeSites
		case modes[f.Kind] == "":
			modes[f.Kind] = schema.ModeRecord
		}
	}
	return modes
}

func (t Series) prepareReview(f Frame) error {
	d := f.Review
	if f.Version < 3 {
		if d != nil || len(f.Rows) == 0 {
			return fmt.Errorf("計測結果の版と関数または追加分析の有無が一致しません")
		}
		return nil
	}
	if d == nil || d.Matches == nil || d.Findings == nil || d.Packages == nil || d.NotChecked == nil {
		return fmt.Errorf("追加分析の形式を確認してください")
	}
	if d.MinTokens == 0 {
		d.MinTokens = t.MinTokens
	}
	if d.MinTokens != t.MinTokens {
		return fmt.Errorf("部分一致の最小字句数が異なります (%d != %d)", d.MinTokens, t.MinTokens)
	}
	if err := d.validateReferences(len(f.Rows)); err != nil {
		return err
	}
	modes, err := d.activeTopics(t.Topics)
	if err != nil {
		return err
	}
	return d.validateFindings(modes, len(f.Rows))
}

func (d *trendReview) validateReferences(size int) error {
	for _, p := range d.Packages {
		if p.Name == "" || p.Dir == "" || p.Files < 1 || p.TestFiles == nil || *p.TestFiles < 0 || *p.TestFiles > p.Files || p.HasModule == nil || p.Layer == nil {
			return fmt.Errorf("パッケージの情報が不正です")
		}
	}
	for _, m := range d.Matches {
		if m.A < 0 || m.B <= m.A || m.B >= size {
			return fmt.Errorf("比較対象の関数が不正です")
		}
	}
	return nil
}

func (d *trendReview) activeTopics(topics []schema.TopicDefinition) (map[string]schema.Mode, error) {
	modes := make(map[string]schema.Mode, len(topics))
	for _, def := range topics {
		modes[def.Key] = def.Mode
	}
	declared := make(map[string]bool, len(d.Topics))
	for _, entry := range d.Topics {
		if _, ok := modes[entry.Key]; !ok || declared[entry.Key] {
			return nil, fmt.Errorf("観点の定義が不明または重複しています %q", entry.Key)
		}
		declared[entry.Key] = true
	}
	explicit := d.Topics != nil
	d.Topics = nil
	for _, key := range d.NotChecked {
		if _, ok := modes[key]; !ok {
			return nil, fmt.Errorf("適用範囲の観点が不正です")
		}
		delete(modes, key)
	}
	for _, def := range topics {
		if (explicit || def.Added) && !declared[def.Key] && modes[def.Key] != "" {
			d.NotChecked = append(d.NotChecked, def.Key)
			delete(modes, def.Key)
		}
	}
	return modes, nil
}

func (d *trendReview) validateFindings(modes map[string]schema.Mode, size int) error {
	for _, item := range d.Findings {
		if item.Line < 1 || item.File == "" || item.Name == "" {
			return fmt.Errorf("追加分析の項目が不正です")
		}
		switch modes[item.Kind] {
		case schema.ModeRecord:
			continue
		case schema.ModeSites:
			if !validSites(item.Sites) {
				return fmt.Errorf("該当箇所の位置が不正です")
			}
		case schema.ModeLinked:
			if len(item.Sites) != 1 || !validSites(item.Sites) || item.Target == nil || *item.Target < 0 || *item.Target >= size || !validSites(item.TargetSites) {
				return fmt.Errorf("実装候補の参照先が不正です")
			}
		default:
			return fmt.Errorf("追加分析の観点が不正です %q", item.Kind)
		}
	}
	return nil
}

func validSites(sites []schema.Site) bool {
	for _, s := range sites {
		if s.Line < 1 || s.Name == "" {
			return false
		}
	}
	return len(sites) > 0
}

func (t *Series) Load(paths []string, cfg *schema.Config) error {
	pending := make([]Frame, 0, len(paths))
	for _, name := range paths {
		f, err := t.readFrame(name, cfg)
		if err != nil {
			return fmt.Errorf("%s: %w", name, err)
		}
		if (len(t.Frames) > 0 && f.IncludeTests != t.Frames[0].IncludeTests) || (len(pending) > 0 && f.IncludeTests != pending[0].IncludeTests) {
			return fmt.Errorf("テストを含める条件をそろえてください")
		}
		pending = append(pending, f)
	}
	t.Frames = append(t.Frames, pending...)
	return nil
}
