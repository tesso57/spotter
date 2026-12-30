package schema

import (
	"math"
	"strings"
	"testing"
)

func TestParseConfigAndMinimalReport(t *testing.T) {
	cfg, err := ParseConfig([]byte(`
title: Rust コード観測
language: Rust
metrics:
  - key: lines
    id: R01
    label: 行数
    unit: 行
    group: 規模
    view:
      rank: 2
      reference: true
  - key: unwraps
    id: R02
    label: unwrap回数
    unit: 回
    group: 安全性
    view:
      chart: bars
      rank: 1
      compare:
        order: 1
        title: 規模とunwrap
        with: lines
        hint: 大きい関数にunwrapが集中していないか確認
`))
	if err != nil {
		t.Fatalf("ParseConfig failed: %v", err)
	}

	raw := []byte(`{
		"Label": "sample-rust",
		"Functions": [
			{"File": "src/main.rs", "Line": 10, "Name": "run", "Values": {"lines": 40, "unwraps": 3}, "Notes": {"unwraps": "line 12, 18, 25"}},
			{"File": "src/main.rs", "Line": 60, "Name": "helper", "Values": {"lines": 10, "unwraps": 0}},
			{"File": "src/db.rs", "Line": 5, "Name": "open", "Values": {"lines": 20, "unwraps": 1}}
		]
	}`)

	r, err := ParseReport(raw, cfg, "")
	if err != nil {
		t.Fatalf("ParseReport failed: %v", err)
	}
	if r.Language != "Rust" {
		t.Fatalf("Language = %q, want Rust", r.Language)
	}
	if r.Files != 2 {
		t.Fatalf("Files = %d, want 2", r.Files)
	}
	if r.Version != 2 {
		t.Fatalf("Version = %d, want 2", r.Version)
	}
	if got := r.Summary["lines"]; got.Median != 20 || got.Max != 40 {
		t.Fatalf("Summary[lines] = %+v, want median=20 max=40", got)
	}
	if got := r.Audit.Profiles["unwraps"]; got.NonZero != 2 || got.Distinct != 3 {
		t.Fatalf("Profiles[unwraps] = %+v, want NonZero=2 Distinct=3", got)
	}
	if len(r.Views) != 2 {
		t.Fatalf("len(Views) = %d, want 2", len(r.Views))
	}
	if r.Views[1].Chart != ChartBars || r.Views[1].Compare == nil || r.Views[1].Compare.With != "lines" {
		t.Fatalf("Views[1] = %+v", r.Views[1])
	}
	if len(r.Views[1].Notes) != 3 || r.Views[1].Notes[0] != "line 12, 18, 25" {
		t.Fatalf("Views[1].Notes = %+v", r.Views[1].Notes)
	}
}

func TestParseConfigRejectsInvalid(t *testing.T) {
	cases := []struct {
		name string
		yaml string
		want string
	}{
		{"unknown field", "unknown_key: 1\n", "not found"},
		{"bad metric key", "metrics:\n  - key: BadKey\n    label: X\n    unit: u\n", "英小文字"},
		{"reserved key", "metrics:\n  - key: pairs\n    label: X\n    unit: u\n", "予約語"},
		{"bad chart", "metrics:\n  - key: a\n    label: A\n    unit: u\n    view:\n      chart: pie\n", "line または bars"},
		{"unknown compare.with", "metrics:\n  - key: a\n    label: A\n    unit: u\n    view:\n      compare:\n        title: T\n        with: missing\n", "定義されていません"},
		{"self compare.with", "metrics:\n  - key: a\n    label: A\n    unit: u\n    view:\n      compare:\n        title: T\n        with: a\n", "自分自身"},
		{"duplicate topic", "metrics:\n  - key: a\n    label: A\n    unit: u\ntopics:\n  - key: a\n    title: A\n", "重複"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			_, err := ParseConfig([]byte(tc.yaml))
			if err == nil || !strings.Contains(err.Error(), tc.want) {
				t.Fatalf("got err=%v, want substring %q", err, tc.want)
			}
		})
	}
}

func TestSpearmanCorrelation(t *testing.T) {
	r := Report{
		Metrics: []Metric{
			{Key: "x", ID: "M1", Label: "X", Unit: "u"},
			{Key: "y", ID: "M2", Label: "Y", Unit: "u"},
		},
	}
	for i := 1; i <= 35; i++ {
		r.Functions = append(r.Functions, Function{
			File: "a.ts", Line: i, Name: "fn",
			Values: map[string]float64{"x": float64(i), "y": float64(i * 2)},
		})
	}
	r.Summarize()
	if len(r.Audit.Related) != 1 || math.Abs(r.Audit.Related[0].Rho-1.0) > 1e-9 {
		t.Fatalf("Related = %+v, want rho=1.0", r.Audit.Related)
	}
}

func TestParseReportRejectsNullValueAndRecomputesMismatchedSummary(t *testing.T) {
	cfg, err := ParseConfig([]byte(`
metrics:
  - key: lines
    label: 行数
    unit: 行
`))
	if err != nil {
		t.Fatal(err)
	}

	// null 値は 0 に丸めずエラーにする
	_, err = ParseReport([]byte(`{"Functions":[{"File":"a.ts","Line":1,"Name":"f","Values":{"lines":null}}]}`), cfg, "")
	if err == nil || !strings.Contains(err.Error(), "null") {
		t.Fatalf("expected null error, got %v", err)
	}

	// 別キーの Summary / Profiles が同数入っていても対象キーが欠けていれば再集計する
	raw := []byte(`{
		"Functions": [{"File":"a.ts","Line":1,"Name":"f","Values":{"lines":7}}],
		"Summary": {"other": {"Median": 0, "P90": 0, "Max": 0}},
		"Audit": {"Profiles": {"other": {"NonZero": 0, "Distinct": 0}}}
	}`)
	r, err := ParseReport(raw, cfg, "")
	if err != nil {
		t.Fatalf("ParseReport failed: %v", err)
	}
	if r.Summary["lines"].Max != 7 || r.Audit.Profiles["lines"].NonZero != 1 {
		t.Fatalf("expected recomputed summary/profiles for lines=7, got summary=%+v profiles=%+v", r.Summary, r.Audit.Profiles)
	}
}

func TestParseReportValidationAndReviewTopicsFromYAML(t *testing.T) {
	cfg, err := ParseConfig([]byte(`
metrics:
  - key: lines
    label: 行数
    unit: 行
topics:
  - key: loop_io
    title: ループ内の入出力候補
    hint: 反復内で外部I/Oを行う候補
    mode: sites
`))
	if err != nil {
		t.Fatal(err)
	}

	// JSON 全体が null または Functions 欠落・null の入力は拒否する
	for _, bad := range []string{`null`, `{}`, `{"Functions":null}`} {
		if _, err := ParseReport([]byte(bad), cfg, ""); err == nil {
			t.Fatalf("expected error for %s", bad)
		}
	}

	// Breakdown の片側スライスが省略されても空スライスに正規化される
	rawBreakdown := []byte(`{
		"Functions": [{"File":"a.ts","Line":1,"Name":"f","Values":{"lines":7},"Breakdown":{"lines":{"Other":[3]}}}]
	}`)
	rb, err := ParseReport(rawBreakdown, cfg, "")
	if err != nil {
		t.Fatalf("ParseReport breakdown failed: %v", err)
	}
	if rb.Functions[0].Breakdown["lines"].Focus == nil || len(rb.Functions[0].Breakdown["lines"].Focus) != 0 {
		t.Fatalf("expected non-nil empty Focus slice, got %#v", rb.Functions[0].Breakdown["lines"].Focus)
	}

	// Metrics に存在しない Lenses.Key は拒否する
	rawBadLens := []byte(`{
		"Functions": [{"File":"a.ts","Line":1,"Name":"f","Values":{"lines":7}}],
		"Lenses": [{"Key":"missing","Focus":"a","Other":"b"}]
	}`)
	if _, err := ParseReport(rawBadLens, cfg, ""); err == nil || !strings.Contains(err.Error(), "Lenses") {
		t.Fatalf("expected Lenses error, got %v", err)
	}

	// Summary や Profiles の値が null でも生値から再集計する
	rawNullSummary := []byte(`{
		"Functions": [{"File":"a.ts","Line":1,"Name":"f","Values":{"lines":7}}],
		"Summary": {"lines": null},
		"Audit": {"Profiles": {"lines": null}}
	}`)
	r, err := ParseReport(rawNullSummary, cfg, "")
	if err != nil {
		t.Fatalf("ParseReport failed: %v", err)
	}
	if r.Summary["lines"].Max != 7 || r.Audit.Profiles["lines"].NonZero != 1 {
		t.Fatalf("expected recomputed values, got summary=%+v profiles=%+v", r.Summary, r.Audit.Profiles)
	}

	// Audit.BodyGroups の範囲外インデックスは拒否する
	rawBadGroup := []byte(`{
		"Functions": [{"File":"a.ts","Line":1,"Name":"f","Values":{"lines":7}}],
		"Audit": {"BodyGroups": [[0, 1]]}
	}`)
	if _, err := ParseReport(rawBadGroup, cfg, ""); err == nil || !strings.Contains(err.Error(), "BodyGroups") {
		t.Fatalf("expected BodyGroups bounds error, got %v", err)
	}

	// Review.Topics が省略されていても YAML topics から補完される
	rawReview := []byte(`{
		"Functions": [{"File":"a.ts","Line":1,"Name":"f","Values":{"lines":7}}],
		"Review": {
			"Findings": [{"Kind":"loop_io","File":"a.ts","Name":"f","Line":1,"End":5}]
		}
	}`)
	r, err = ParseReport(rawReview, cfg, "")
	if err != nil {
		t.Fatalf("ParseReport with YAML topics failed: %v", err)
	}
	if len(r.Review.Topics) != 1 || r.Review.Topics[0].Title != "ループ内の入出力候補" {
		t.Fatalf("unexpected Review.Topics: %+v", r.Review.Topics)
	}

	// YAML にも JSON にもない Kind は拒否する
	rawUnknownKind := []byte(`{
		"Functions": [{"File":"a.ts","Line":1,"Name":"f","Values":{"lines":7}}],
		"Review": {
			"Findings": [{"Kind":"unknown_kind","File":"a.ts","Name":"f","Line":1,"End":5}]
		}
	}`)
	if _, err := ParseReport(rawUnknownKind, cfg, ""); err == nil || !strings.Contains(err.Error(), "未定義の観点") {
		t.Fatalf("expected unknown topic error, got %v", err)
	}
}
