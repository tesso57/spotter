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
	for _, want := range []string{"TypeScript コード観測", "TYPESCRIPT / CODE METRICS", "規模 1 · 型安全 1", "alpha"} {
		if !strings.Contains(gotHTML, want) {
			t.Errorf("Snapshot HTML missing %q", want)
		}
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
	if !strings.Contains(trendHTML.String(), "TypeScript コードの推移") {
		t.Errorf("Trend HTML missing custom title")
	}
}
