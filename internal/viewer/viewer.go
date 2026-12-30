// Package viewer は言語非依存の計測結果と表示指定から HTML / Markdown を生成する。
package viewer

import (
	"embed"
	"fmt"
	"html/template"
	"io"
	"slices"
	"strings"

	"github.com/tesso57/spotter/internal/schema"
	"github.com/tesso57/spotter/internal/timeline"
)

//go:embed statistics.js report/*.html report/*.js report/*.css trend/*.html trend/*.js trend/*.css
var pages embed.FS

// BaselineMetric は比較元の指標定義（ID と単位の整合性検証用）。
type BaselineMetric struct {
	ID   string `json:"ID"`
	Unit string `json:"Unit"`
}

// Baseline は単一時点レポートへ前回差分を表示するための比較元サマリー。
type Baseline struct {
	Label        string                         `json:"Label"`
	IncludeTests bool                           `json:"IncludeTests"`
	Files        int                            `json:"Files"`
	Functions    int                            `json:"Functions"`
	Metrics      map[string]BaselineMetric      `json:"Metrics"`
	Summary      map[string]schema.Distribution `json:"Summary"`
	Profiles     map[string]schema.Profile      `json:"Profiles"`
}

func BaselineFrom(r schema.Report) *Baseline {
	metrics := make(map[string]BaselineMetric, len(r.Metrics))
	for _, m := range r.Metrics {
		metrics[m.Key] = BaselineMetric{ID: m.ID, Unit: m.Unit}
	}
	summary := make(map[string]schema.Distribution, len(r.Summary))
	for k, v := range r.Summary {
		summary[k] = v
	}
	profiles := make(map[string]schema.Profile, len(r.Audit.Profiles))
	for k, v := range r.Audit.Profiles {
		profiles[k] = v
	}
	return &Baseline{
		Label:        r.Label,
		IncludeTests: r.IncludeTests,
		Files:        r.Files,
		Functions:    len(r.Functions),
		Metrics:      metrics,
		Summary:      summary,
		Profiles:     profiles,
	}
}

func validateBaseline(r schema.Report, base *Baseline) error {
	if base == nil {
		return nil
	}
	if r.IncludeTests != base.IncludeTests {
		return fmt.Errorf("比較元とテストを含める条件が異なります")
	}
	for _, m := range r.Metrics {
		prev, ok := base.Metrics[m.Key]
		if !ok {
			continue
		}
		if prev.ID != m.ID || prev.Unit != m.Unit {
			return fmt.Errorf("比較元の指標 %q の ID または単位が異なります (%s/%s != %s/%s)", m.Key, prev.ID, prev.Unit, m.ID, m.Unit)
		}
	}
	return nil
}

type snapshotPage struct {
	schema.Report
	Views        []schema.Panel
	Baseline     *Baseline
	PageTitle    string
	BannerTag    string
	FooterNote   string
	MinBodyLines int
}

type trendPage struct {
	timeline.Series
	Views     []schema.Panel      `json:"Views"`
	Pairs     []schema.PairMetric `json:"Pairs"`
	PageTitle string              `json:"PageTitle"`
}

func Snapshot(out io.Writer, r schema.Report, cfg *schema.Config) error {
	return SnapshotWithBaseline(out, r, nil, cfg)
}

func SnapshotWithBaseline(out io.Writer, r schema.Report, base *Baseline, cfg *schema.Config) error {
	if err := validateBaseline(r, base); err != nil {
		return err
	}
	views := r.Views
	if len(views) == 0 {
		views = schema.BuildPanels(r.Metrics, r.Functions, nil, cfg)
	}
	page := snapshotPage{
		Report:       r,
		Views:        views,
		Baseline:     base,
		PageTitle:    snapshotTitle(r, cfg),
		BannerTag:    bannerTag(r, cfg),
		FooterNote:   footerNote(cfg),
		MinBodyLines: cfg.EffectiveMinBodyLines(),
	}
	return render(out, "report", page, page.MinBodyLines)
}

func Trend(out io.Writer, series timeline.Series, cfg *schema.Config) error {
	if series.MinTokens == 0 {
		series.MinTokens = cfg.EffectiveMinTokens()
	}
	views := series.Views
	if len(views) == 0 {
		views = schema.BuildPanels(series.Metrics, nil, nil, cfg)
	}
	page := trendPage{
		Series:    series,
		Views:     views,
		Pairs:     schema.DefaultPairMetrics(series.MinTokens),
		PageTitle: trendTitle(series, cfg),
	}
	return render(out, "trend", page, cfg.EffectiveMinBodyLines())
}

func snapshotTitle(r schema.Report, cfg *schema.Config) string {
	if cfg != nil && cfg.Title != "" {
		return cfg.Title
	}
	lang := r.Language
	if lang == "" && cfg != nil {
		lang = cfg.Language
	}
	if lang != "" {
		return lang + " コード観測"
	}
	return "コード観測"
}

func trendTitle(s timeline.Series, cfg *schema.Config) string {
	if cfg != nil && cfg.TrendTitle != "" {
		return cfg.TrendTitle
	}
	lang := s.Language
	if lang == "" && cfg != nil {
		lang = cfg.Language
	}
	if lang != "" {
		return lang + " コードの推移"
	}
	return "コードの推移"
}

func bannerTag(r schema.Report, cfg *schema.Config) string {
	lang := r.Language
	if lang == "" && cfg != nil {
		lang = cfg.Language
	}
	if lang != "" {
		return strings.ToUpper(lang) + " / CODE METRICS"
	}
	return "CODE METRICS"
}

func footerNote(cfg *schema.Config) string {
	if cfg != nil && strings.TrimSpace(cfg.Footer) != "" {
		return cfg.Footer
	}
	return "P90 は昇順で上位10%の境界となる値。数値の大小だけでコードの良否は決まりません。"
}

func render(out io.Writer, dir string, data any, minBodyLines int) error {
	tmpl, err := template.New("index.html").Funcs(template.FuncMap{
		"groups":     metricGroups,
		"sampleSize": func() int { return schema.MinCorrelationSample },
		"rho":        func() string { return fmt.Sprintf("%.2f", schema.CorrelationThreshold) },
		"bodyLines":  func() int { return minBodyLines },
	}).ParseFS(pages, "statistics.js", dir+"/*")
	if err != nil {
		return err
	}
	return tmpl.ExecuteTemplate(out, "index.html", data)
}

func metricGroups(metrics []schema.Metric) string {
	if len(metrics) == 0 {
		return ""
	}
	brx := map[byte]int{}
	isBRX := true
	for _, m := range metrics {
		if len(m.ID) >= 2 && (m.ID[0] == 'B' || m.ID[0] == 'R' || m.ID[0] == 'X') && m.ID[1] >= '0' && m.ID[1] <= '9' {
			brx[m.ID[0]]++
		} else {
			isBRX = false
		}
	}
	if isBRX && (brx['B'] > 0 || brx['R'] > 0 || brx['X'] > 0) {
		var parts []string
		if brx['B'] > 0 {
			parts = append(parts, fmt.Sprintf("B 基本%d", brx['B']))
		}
		if brx['R'] > 0 {
			parts = append(parts, fmt.Sprintf("R 論文由来%d", brx['R']))
		}
		if brx['X'] > 0 {
			parts = append(parts, fmt.Sprintf("X 独自%d", brx['X']))
		}
		return strings.Join(parts, " · ")
	}

	var order []string
	counts := map[string]int{}
	for _, m := range metrics {
		g := m.Group
		if g == "" {
			g = "指標"
		}
		if !slices.Contains(order, g) {
			order = append(order, g)
		}
		counts[g]++
	}
	parts := make([]string, 0, len(order))
	for _, g := range order {
		parts = append(parts, fmt.Sprintf("%s %d", g, counts[g]))
	}
	return strings.Join(parts, " · ")
}
