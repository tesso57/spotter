package schema

import (
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"strings"

	"gopkg.in/yaml.v3"
)

var validKeyPattern = regexp.MustCompile(`^[a-z][a-z0-9_]*$`)

// Config は YAML で定義する計測ツール・指標・表示指定のカタログ。
type Config struct {
	Title        string       `yaml:"title"`
	TrendTitle   string       `yaml:"trend_title"`
	Language     string       `yaml:"language"`
	Footer       string       `yaml:"footer"`
	MinTokens    int          `yaml:"min_tokens"`
	MinBodyLines int          `yaml:"min_body_lines"`
	Runner       *RunnerSpec  `yaml:"runner"`
	Metrics      []MetricSpec `yaml:"metrics"`
	Topics       []TopicSpec  `yaml:"topics"`

	BaseDir string `yaml:"-"`
}

type RunnerSpec struct {
	Command []string          `yaml:"command"`
	Dir     string            `yaml:"dir"`
	Env     map[string]string `yaml:"env"`
}

type MetricSpec struct {
	Key        string   `yaml:"key"`
	ID         string   `yaml:"id"`
	Label      string   `yaml:"label"`
	Unit       string   `yaml:"unit"`
	Group      string   `yaml:"group"`
	Definition string   `yaml:"definition"`
	View       ViewSpec `yaml:"view"`
}

type ViewSpec struct {
	Section   string      `yaml:"section"`
	Chart     string      `yaml:"chart"`
	Rank      int         `yaml:"rank"`
	Reference bool        `yaml:"reference"`
	Compare   *CompareRef `yaml:"compare"`
	Lens      *LensSpec   `yaml:"lens"`
}

type CompareRef struct {
	Order int    `yaml:"order"`
	Title string `yaml:"title"`
	With  string `yaml:"with"`
	Hint  string `yaml:"hint"`
}

type LensSpec struct {
	Focus string `yaml:"focus"`
	Other string `yaml:"other"`
}

type TopicSpec struct {
	Key       string `yaml:"key"`
	Title     string `yaml:"title"`
	Hint      string `yaml:"hint"`
	Unit      string `yaml:"unit"`
	Scope     string `yaml:"scope"`
	Mode      string `yaml:"mode"`
	Added     bool   `yaml:"added"`
	Rank      int    `yaml:"rank"`
	Preferred bool   `yaml:"preferred"`
}

func LoadConfig(path string) (*Config, error) {
	raw, err := os.ReadFile(path)
	if err != nil {
		return nil, err
	}
	cfg, err := ParseConfig(raw)
	if err != nil {
		return nil, fmt.Errorf("%s: %w", path, err)
	}
	abs, err := filepath.Abs(path)
	if err == nil {
		cfg.BaseDir = filepath.Dir(abs)
	}
	return cfg, nil
}

func ParseConfig(raw []byte) (*Config, error) {
	var cfg Config
	dec := yaml.NewDecoder(strings.NewReader(string(raw)))
	dec.KnownFields(true)
	if err := dec.Decode(&cfg); err != nil {
		return nil, err
	}
	if err := cfg.Validate(); err != nil {
		return nil, err
	}
	return &cfg, nil
}

func (c *Config) Validate() error {
	if c.MinTokens < 0 {
		return fmt.Errorf("min_tokens は 0 以上で指定してください")
	}
	if c.MinBodyLines < 0 {
		return fmt.Errorf("min_body_lines は 0 以上で指定してください")
	}
	if c.Runner != nil && len(c.Runner.Command) == 0 {
		return fmt.Errorf("runner.command を 1 要素以上指定してください")
	}

	metricKeys := map[string]bool{}
	metricIDs := map[string]bool{}
	for i := range c.Metrics {
		m := &c.Metrics[i]
		if !validKeyPattern.MatchString(m.Key) {
			return fmt.Errorf("metrics[%d].key %q は英小文字で始まる英小文字・数字・下線にしてください", i, m.Key)
		}
		if m.Key == "pairs" || m.Key == "mutual" {
			return fmt.Errorf("metrics[%d].key %q は予約語のため使えません", i, m.Key)
		}
		if metricKeys[m.Key] {
			return fmt.Errorf("metrics[%d].key %q が重複しています", i, m.Key)
		}
		metricKeys[m.Key] = true
		if m.ID == "" {
			m.ID = m.Key
		}
		if metricIDs[m.ID] {
			return fmt.Errorf("metrics[%d].id %q が重複しています", i, m.ID)
		}
		metricIDs[m.ID] = true
		if m.Label == "" {
			return fmt.Errorf("metrics[%d] (%s): label を指定してください", i, m.Key)
		}
		if m.Unit == "" {
			return fmt.Errorf("metrics[%d] (%s): unit を指定してください", i, m.Key)
		}
		if m.Group == "" {
			m.Group = "指標"
		}
		switch m.View.Chart {
		case "", "line", "bars":
		default:
			return fmt.Errorf("metrics[%d] (%s): view.chart は line または bars を指定してください", i, m.Key)
		}
		if m.View.Compare != nil {
			if m.View.Compare.Title == "" || m.View.Compare.With == "" {
				return fmt.Errorf("metrics[%d] (%s): view.compare には title と with が必要です", i, m.Key)
			}
		}
		if m.View.Lens != nil {
			if m.View.Lens.Focus == "" || m.View.Lens.Other == "" {
				return fmt.Errorf("metrics[%d] (%s): view.lens には focus と other が必要です", i, m.Key)
			}
		}
	}

	for i, m := range c.Metrics {
		if m.View.Compare != nil {
			if m.View.Compare.With == m.Key {
				return fmt.Errorf("metrics[%d] (%s): view.compare.with に自分自身は指定できません", i, m.Key)
			}
			if !metricKeys[m.View.Compare.With] {
				return fmt.Errorf("metrics[%d] (%s): view.compare.with %q が metrics に定義されていません", i, m.Key, m.View.Compare.With)
			}
		}
	}

	topicKeys := map[string]bool{}
	for i := range c.Topics {
		t := &c.Topics[i]
		if !validKeyPattern.MatchString(t.Key) {
			return fmt.Errorf("topics[%d].key %q は英小文字で始まる英小文字・数字・下線にしてください", i, t.Key)
		}
		if t.Key == "pairs" || t.Key == "mutual" || metricKeys[t.Key] || topicKeys[t.Key] {
			return fmt.Errorf("topics[%d].key %q が予約語または他の定義と重複しています", i, t.Key)
		}
		topicKeys[t.Key] = true
		if t.Title == "" {
			return fmt.Errorf("topics[%d] (%s): title を指定してください", i, t.Key)
		}
		if t.Unit == "" {
			t.Unit = "件"
		}
		if t.Scope == "" {
			t.Scope = string(ScopeFunction)
		}
		switch Scope(t.Scope) {
		case ScopeDomain, ScopeInner, ScopeBoundary, ScopeReference, ScopeFunction, ScopeDeclaration:
		default:
			return fmt.Errorf("topics[%d] (%s): 未対応の scope %q です", i, t.Key, t.Scope)
		}
		if t.Mode == "" {
			t.Mode = string(ModeRecord)
		}
		switch Mode(t.Mode) {
		case ModeRecord, ModeSites, ModeLinked:
		default:
			return fmt.Errorf("topics[%d] (%s): mode %q は record / sites / linked を指定してください", i, t.Key, t.Mode)
		}
	}
	return nil
}

func (c *Config) MetricList() []Metric {
	if c == nil {
		return nil
	}
	out := make([]Metric, 0, len(c.Metrics))
	for _, m := range c.Metrics {
		out = append(out, Metric{
			Key:        m.Key,
			ID:         m.ID,
			Label:      m.Label,
			Unit:       m.Unit,
			Definition: m.Definition,
			Group:      m.Group,
		})
	}
	return out
}

func (c *Config) MetricsByKey() map[string]MetricSpec {
	out := make(map[string]MetricSpec, len(c.Metrics))
	for _, m := range c.Metrics {
		out[m.Key] = m
	}
	return out
}

func (c *Config) LensesFor(metrics []Metric) []Lens {
	if c == nil {
		return []Lens{}
	}
	present := map[string]bool{}
	for _, m := range metrics {
		present[m.Key] = true
	}
	out := []Lens{}
	for _, m := range c.Metrics {
		if m.View.Lens != nil && present[m.Key] {
			out = append(out, Lens{Key: m.Key, Focus: m.View.Lens.Focus, Other: m.View.Lens.Other})
		}
	}
	return out
}

func (c *Config) TopicDefinitions() []TopicDefinition {
	if c == nil {
		return []TopicDefinition{}
	}
	out := make([]TopicDefinition, 0, len(c.Topics))
	for _, t := range c.Topics {
		out = append(out, TopicDefinition{
			Topic:     Topic{Key: t.Key, Title: t.Title, Hint: t.Hint},
			Unit:      t.Unit,
			Scope:     Scope(t.Scope),
			Mode:      Mode(t.Mode),
			Added:     t.Added,
			Rank:      t.Rank,
			Preferred: t.Preferred,
		})
	}
	return out
}

func (c *Config) EffectiveMinTokens() int {
	if c != nil && c.MinTokens > 0 {
		return c.MinTokens
	}
	return DefaultMinTokens
}

func (c *Config) EffectiveMinBodyLines() int {
	if c != nil && c.MinBodyLines > 0 {
		return c.MinBodyLines
	}
	return DefaultMinBodyLines
}

func (c *Config) ResolveCompare(m MetricSpec) *Comparison {
	if m.View.Compare == nil {
		return nil
	}
	return &Comparison{
		Order: m.View.Compare.Order,
		Title: m.View.Compare.Title,
		With:  m.View.Compare.With,
		Hint:  m.View.Compare.Hint,
	}
}
