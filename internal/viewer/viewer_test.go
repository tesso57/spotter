package viewer

import (
	"bytes"
	"strings"
	"testing"

	"github.com/tesso57/spotter/internal/schema"
	"github.com/tesso57/spotter/internal/timeline"
)

func TestSnapshotTrendAudit(t *testing.T) {
	cfg, err := schema.ParseConfig([]byte(`
title: TypeScript コード観測
trend_title: TypeScript コードの推移
language: TypeScript
metrics:
  - key: lines
    id: B02
    label: 実コード行数
    unit: 行
    group: 規模
    view:
      rank: 1
  - key: any_casts
    id: T01
    label: any件数
    unit: 箇所
    group: 型安全
    view:
      chart: bars
      rank: 2
`))
	if err != nil {
		t.Fatal(err)
	}

	raw := []byte(`{
		"Label": "sample",
		"Functions": [
			{"File": "src/a.ts", "Line": 10, "Name": "alpha", "Values": {"lines": 30, "any_casts": 2}},
			{"File": "src/b.ts", "Line": 5, "Name": "beta", "Values": {"lines": 12, "any_casts": 0}}
		]
	}`)
	report, err := schema.ParseReport(raw, cfg, "")
	if err != nil {
		t.Fatal(err)
	}

	var html bytes.Buffer
	if err := Snapshot(&html, report, cfg); err != nil {
		t.Fatalf("Snapshot failed: %v", err)
	}
	gotHTML := html.String()
	for _, want := range []string{"TypeScript コード観測", "TYPESCRIPT / CODE METRICS", "規模 1 · 型安全 1", "alpha", "全体サマリー", "overview-table"} {
		if !strings.Contains(gotHTML, want) {
			t.Errorf("Snapshot HTML missing %q", want)
		}
	}
	overviewIdx := strings.Index(gotHTML, `id="overview"`)
	settingsIdx := strings.Index(gotHTML, `id="settings"`)
	if overviewIdx < 0 || settingsIdx < 0 || overviewIdx >= settingsIdx {
		t.Errorf("Snapshot HTML should contain #overview before #settings (overview=%d settings=%d)", overviewIdx, settingsIdx)
	}

	withReview := report
	withReview.Review = &schema.ReviewResult{
		Topics:     []schema.Topic{{Key: "loop_io", Title: "ループ内I/O", Hint: "hint"}},
		MinTokens:  60,
		NotChecked: []string{},
		Packages:   []schema.PackageStats{},
		Findings:   []schema.Finding{},
		Matches:    []schema.Match{},
	}
	var revHTML bytes.Buffer
	if err := Snapshot(&revHTML, withReview, cfg); err != nil {
		t.Fatalf("Snapshot with review failed: %v", err)
	}
	revStr := revHTML.String()
	revOverviewIdx := strings.Index(revStr, `<section id="overview">`)
	revSectionIdx := strings.Index(revStr, `<section id="review">`)
	if revOverviewIdx < 0 || revSectionIdx < 0 || revOverviewIdx >= revSectionIdx {
		t.Errorf("Snapshot HTML with review should place #overview before #review (overview=%d review=%d)", revOverviewIdx, revSectionIdx)
	}

	var diffHTML bytes.Buffer
	if err := SnapshotWithBaseline(&diffHTML, report, BaselineFrom(report), cfg); err != nil {
		t.Fatalf("SnapshotWithBaseline failed: %v", err)
	}
	if !strings.Contains(diffHTML.String(), `"Functions":2`) {
		t.Errorf("SnapshotWithBaseline HTML missing baseline payload")
	}

	// 比較元の単位または ID が異なる場合は拒否する
	badUnit := BaselineFrom(report)
	badUnit.Metrics["lines"] = BaselineMetric{ID: "B02", Unit: "ms"}
	if err := SnapshotWithBaseline(&bytes.Buffer{}, report, badUnit, cfg); err == nil || !strings.Contains(err.Error(), "単位") {
		t.Errorf("expected unit mismatch error, got %v", err)
	}

	// 比較元と IncludeTests が異なる場合は拒否する
	badTests := BaselineFrom(report)
	badTests.IncludeTests = true
	if err := SnapshotWithBaseline(&bytes.Buffer{}, report, badTests, cfg); err == nil || !strings.Contains(err.Error(), "テスト") {
		t.Errorf("expected IncludeTests mismatch error, got %v", err)
	}

	var md bytes.Buffer
	if err := Audit(&md, report, cfg); err != nil {
		t.Fatalf("Audit failed: %v", err)
	}
	if !strings.Contains(md.String(), "# TypeScript の指標点検 · 2 関数") {
		t.Errorf("unexpected audit output:\n%s", md.String())
	}

	series := timeline.New("sample trend", cfg)
	if err := series.AppendReport(report, "2026-12-30", "abc1234", cfg); err != nil {
		t.Fatal(err)
	}
	var trendHTML bytes.Buffer
	if err := Trend(&trendHTML, series, cfg); err != nil {
		t.Fatalf("Trend failed: %v", err)
	}
	trendStr := trendHTML.String()
	if !strings.Contains(trendStr, "TypeScript コードの推移") {
		t.Errorf("Trend HTML missing custom title")
	}
	tOverviewIdx := strings.Index(trendStr, `<section class="overview"`)
	tLayoutIdx := strings.Index(trendStr, `<div class="layout">`)
	if tOverviewIdx < 0 || tLayoutIdx < 0 || tOverviewIdx >= tLayoutIdx {
		t.Errorf("Trend HTML should place .overview before .layout (overview=%d layout=%d)", tOverviewIdx, tLayoutIdx)
	}
}
