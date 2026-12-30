package viewer

import (
	"fmt"
	"io"
	"math/big"
	"slices"
	"strconv"
	"strings"

	"github.com/tesso57/spotter/internal/schema"
)

func roundForDisplay(v float64) string {
	decimal := strconv.FormatFloat(v, 'f', -1, 64)
	r, ok := new(big.Rat).SetString(decimal)
	if !ok {
		return decimal
	}
	return r.FloatString(2)
}

var tableText = strings.NewReplacer("\\", "\\\\", "|", "\\|", "\r\n", " ", "\r", " ", "\n", " ")

func Audit(out io.Writer, r schema.Report, cfg *schema.Config) error {
	var b strings.Builder
	n := len(r.Functions)
	heading := "指標点検"
	if r.Language != "" {
		heading = r.Language + " の指標点検"
	} else if cfg != nil && cfg.Title != "" {
		heading = cfg.Title
	}
	fmt.Fprintf(&b, "# %s · %d 関数\n\n", heading, n)
	if r.Label != "" {
		fmt.Fprintf(&b, "対象: %s\n\n", r.Label)
	}
	b.WriteString("この集計は全関数の生値に基づく。値の大きさは欠陥の判定を意味しない。\n\n")
	if r.Review != nil {
		writeReview(&b, r.Review)
	}
	if n == 0 {
		fmt.Fprintf(&b, "関数の実装がないため、%d指標は集計していません。\n", len(r.Metrics))
		_, err := io.WriteString(out, b.String())
		return err
	}
	byKey := map[string]schema.Metric{}
	for _, m := range r.Metrics {
		byKey[m.Key] = m
	}
	if len(r.Lenses) > 0 {
		b.WriteString("## 内訳\n\n| ID | 注目する構文 | 件数 | 別に見る構文 | 件数 | 元の該当関数 | 注目する構文がある関数 |\n|---|---|---:|---|---:|---:|---:|\n")
		for _, l := range r.Lenses {
			s := r.Audit.Breakdown[l.Key]
			fmt.Fprintf(&b, "| %s | %s | %d | %s | %d | %d | %d |\n",
				tableText.Replace(byKey[l.Key].ID),
				tableText.Replace(l.Focus), s.Focus,
				tableText.Replace(l.Other), s.Other,
				r.Audit.Profiles[l.Key].NonZero, s.FocusFunctions)
		}
	}
	if len(r.Audit.BodyGroups) > 0 {
		fmt.Fprintf(&b, "\n## 関数間の一致\n\n本体が実コード%d行以上で字句列の一致したグループは%d組。対応箇所は HTML で確認する。\n", cfg.EffectiveMinBodyLines(), len(r.Audit.BodyGroups))
	}
	fmt.Fprintf(&b, "\n## 動きが似た指標\n\n%d関数以上で、同順位を平均した Spearman 順位相関の絶対値が %.2f 以上の組を示す。定数列は除く。\n\n", schema.MinCorrelationSample, schema.CorrelationThreshold)
	if n < schema.MinCorrelationSample {
		b.WriteString("対象が少ないため判定を保留。\n")
	} else if len(r.Audit.Related) == 0 {
		b.WriteString("該当なし。\n")
	}
	for _, pair := range r.Audit.Related {
		x, y := byKey[pair.X], byKey[pair.Y]
		fmt.Fprintf(&b, "- %s %s × %s %s　ρ = %.4f\n", x.ID, x.Label, y.ID, y.Label, pair.Rho)
	}
	b.WriteString("\n## 分布\n\n| ID | 指標 | 非ゼロ関数数 | 値の種類 | 中央値 | P90 | 最大 |\n|---|---|---:|---:|---:|---:|---:|\n")
	for _, m := range r.Metrics {
		p, d := r.Audit.Profiles[m.Key], r.Summary[m.Key]
		fmt.Fprintf(&b, "| %s | %s | %d | %d | %s | %s | %s |\n",
			tableText.Replace(m.ID), tableText.Replace(m.Label), p.NonZero, p.Distinct,
			roundForDisplay(d.Median), roundForDisplay(d.P90), roundForDisplay(d.Max))
	}
	_, err := io.WriteString(out, b.String())
	return err
}

func writeReview(b *strings.Builder, d *schema.ReviewResult) {
	counts := map[string]int{}
	for _, f := range d.Findings {
		counts[f.Kind]++
	}
	var exact, withModule, mutual int
	for _, m := range d.Matches {
		if m.Mutual {
			mutual++
		}
		if m.Exact.Tokens >= d.MinTokens {
			exact++
		}
	}
	for _, p := range d.Packages {
		if p.HasModule {
			withModule++
		}
	}
	if len(d.Packages) > 0 {
		fmt.Fprintf(b, "## 関数と宣言の関係\n\n%d 単位中 %d 件でモジュール境界を確認。依存方向の検査はこの範囲に限る。\n\n", len(d.Packages), withModule)
	} else {
		b.WriteString("## 関数と宣言の関係\n\n")
	}
	if len(d.Matches) > 0 {
		fmt.Fprintf(b, "本体が連続 %d 字句以上一致した関数は %d 組。うち識別子の同一視で初めて条件に届くのは %d 組。\n\n", d.MinTokens, len(d.Matches), len(d.Matches)-exact)
		fmt.Fprintf(b, "互いに最長で同率の相手がいない組は %d 組。元の字句で条件に届く組は元の長さを、残りは識別子を同一視した長さを使う。\n\n", mutual)
	}
	if len(d.Topics) > 0 {
		b.WriteString("表は観点ごとの記録数。同じ関数が複数の観点に含まれる。候補の採否はコードを読んで判断する。\n\n| 観点 | 記録数 |\n|---|---:|\n")
		for _, t := range d.Topics {
			title := tableText.Replace(t.Title)
			if slices.Contains(d.NotChecked, t.Key) {
				fmt.Fprintf(b, "| %s | 対象外 |\n", title)
			} else {
				fmt.Fprintf(b, "| %s | %d |\n", title, counts[t.Key])
			}
		}
		b.WriteString("\n")
	}
}
