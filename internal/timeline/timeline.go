// Package timeline は複数時点の計測結果を検証し推移データへまとめる。
package timeline

import (
	"encoding/json"
	"fmt"

	"github.com/tesso57/spotter/internal/schema"
)

type Row struct {
	File string     `json:"File"`
	Name string     `json:"Name"`
	Line int        `json:"Line"`
	V    []*float64 `json:"V"`
}

type relatedFunctions struct {
	A      int  `json:"A"`
	B      int  `json:"B"`
	Mutual bool `json:"Mutual"`
}

func (m *relatedFunctions) UnmarshalJSON(src []byte) error {
	var record struct {
		A      *int  `json:"A"`
		B      *int  `json:"B"`
		Mutual *bool `json:"Mutual"`
	}
	if err := json.Unmarshal(src, &record); err != nil {
		return err
	}
	if record.A == nil || record.B == nil || record.Mutual == nil {
		return fmt.Errorf("部分一致の情報が欠けています")
	}
	*m = relatedFunctions{*record.A, *record.B, *record.Mutual}
	return nil
}

type trendPackage struct {
	Dir       string  `json:"Dir"`
	Name      string  `json:"Name"`
	Files     int     `json:"Files"`
	TestFiles *int    `json:"TestFiles"`
	HasModule *bool   `json:"HasModule"`
	Layer     *string `json:"Layer"`
}

type trendReview struct {
	Topics     []schema.Topic     `json:"Topics,omitempty"`
	MinTokens  int                `json:"MinTokens"`
	NotChecked []string           `json:"NotChecked"`
	Packages   []trendPackage     `json:"Packages"`
	Findings   []schema.Finding   `json:"Findings"`
	Matches    []relatedFunctions `json:"Matches"`
}

type Frame struct {
	Missing      []string     `json:"Missing,omitempty"`
	Label        string       `json:"Label"`
	Date         string       `json:"Date"`
	Commit       string       `json:"Commit"`
	Version      int          `json:"Version"`
	Files        int          `json:"Files"`
	IncludeTests bool         `json:"IncludeTests"`
	Rows         []Row        `json:"Rows"`
	Review       *trendReview `json:"Review"`
}

type field struct {
	Key  string `json:"Key"`
	ID   string `json:"ID"`
	Unit string `json:"Unit"`
}

type Series struct {
	Projected      bool                     `json:"Projected,omitempty"`
	Hidden         []field                  `json:"Hidden,omitempty"`
	AdditionalKeys []string                 `json:"AdditionalKeys,omitempty"`
	MinTokens      int                      `json:"MinTokens"`
	Title          string                   `json:"Title"`
	Language       string                   `json:"Language,omitempty"`
	Metrics        []schema.Metric          `json:"Metrics"`
	Views          []schema.Panel           `json:"Views,omitempty"`
	Topics         []schema.TopicDefinition `json:"Topics"`
	Frames         []Frame                  `json:"Frames"`
	Skipped        []string                 `json:"Skipped"`
}

// New は YAML カタログから空の Series を作る。cfg が nil の場合は最初の入力 JSON から列を決める。
func New(title string, cfg *schema.Config) Series {
	s := Series{
		Title:   title,
		Metrics: []schema.Metric{},
		Topics:  []schema.TopicDefinition{},
		Frames:  []Frame{},
		Skipped: []string{},
	}
	if cfg != nil {
		if cfg.MinTokens > 0 {
			s.MinTokens = cfg.MinTokens
		}
		s.Language = cfg.Language
		if len(cfg.Metrics) > 0 {
			s.Metrics = cfg.MetricList()
			s.Views = schema.BuildPanels(s.Metrics, nil, nil, cfg)
		}
		if len(cfg.Topics) > 0 {
			s.Topics = cfg.TopicDefinitions()
		}
	}
	return s
}

// AppendReport は実行結果の Report を1時点の Frame として追加する。
func (t *Series) AppendReport(r schema.Report, date, commit string, cfg *schema.Config) error {
	raw, err := json.Marshal(r)
	if err != nil {
		return err
	}
	f, err := t.parseFrame(raw, r.Label, date, commit, cfg)
	if err != nil {
		return err
	}
	if len(t.Frames) > 0 && f.IncludeTests != t.Frames[0].IncludeTests {
		return fmt.Errorf("テストを含める条件をそろえてください")
	}
	t.Frames = append(t.Frames, f)
	return nil
}
