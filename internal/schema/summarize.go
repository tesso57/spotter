package schema

import (
	"cmp"
	"math"
	"slices"
)

const (
	MinCorrelationSample = 30
	CorrelationThreshold = 0.90
)

// 同値には平均順位を使う。定数列は順位相関を定義できないため nil とする。
func centeredRanks(data []float64) ([]float64, int) {
	indices := make([]int, len(data))
	for i := range indices {
		indices[i] = i
	}
	slices.SortFunc(indices, func(a, b int) int { return cmp.Compare(data[a], data[b]) })
	out := make([]float64, len(data))
	distinct := 0

	for i := 0; i < len(indices); {
		j := i + 1
		for j < len(indices) && data[indices[j]] == data[indices[i]] {
			j++
		}
		distinct++
		centered := float64(i+j-len(data)) / 2
		for _, idx := range indices[i:j] {
			out[idx] = centered
		}
		i = j
	}
	if distinct < 2 {
		return nil, distinct
	}
	return out, distinct
}

func relatedPairs(ranks map[string][]float64, metrics []Metric) []Association {
	squares := make(map[string]float64, len(ranks))
	for key, series := range ranks {
		for _, r := range series {
			squares[key] += r * r
		}
	}
	pairs := []Association{}
	for i, left := range metrics {
		a := ranks[left.Key]
		if len(a) < MinCorrelationSample {
			continue
		}
		for _, right := range metrics[i+1:] {
			b := ranks[right.Key]
			if len(b) != len(a) {
				continue
			}
			var rho float64
			for j, x := range a {
				rho += x * b[j]
			}
			rho /= math.Sqrt(squares[left.Key] * squares[right.Key])
			if math.Abs(rho) >= CorrelationThreshold {
				pairs = append(pairs, Association{left.Key, right.Key, min(1, max(-1, rho))})
			}
		}
	}
	slices.SortStableFunc(pairs, func(a, b Association) int {
		return cmp.Compare(math.Abs(b.Rho), math.Abs(a.Rho))
	})
	return pairs
}

func splitCounts(functions []Function, key string) Split {
	var s Split
	for _, f := range functions {
		part := f.Breakdown[key]
		if part == nil {
			continue
		}
		s.Focus += len(part.Focus)
		s.Other += len(part.Other)
		if len(part.Focus) > 0 {
			s.FocusFunctions++
		} else if len(part.Other) > 0 {
			s.OtherOnlyFunctions++
		}
	}
	return s
}

// Summarize は全関数の生値から分布・非ゼロ率・Spearman 順位相関・内訳を集計する。
func (r *Report) Summarize() {
	n := len(r.Functions)
	r.Summary = make(map[string]Distribution, len(r.Metrics))
	r.Audit.Profiles = make(map[string]Profile, len(r.Metrics))
	r.Audit.Breakdown = make(map[string]Split, len(r.Lenses))
	if r.Audit.BodyGroups == nil {
		r.Audit.BodyGroups = [][]int{}
	}
	if n == 0 {
		r.Audit.Related = []Association{}
		return
	}
	ranks := make(map[string][]float64, len(r.Metrics))
	data := make([]float64, n)
	for _, m := range r.Metrics {
		var p Profile
		for i, f := range r.Functions {
			data[i] = f.Values[m.Key]
			if data[i] != 0 {
				p.NonZero++
			}
		}
		ranks[m.Key], p.Distinct = centeredRanks(data)
		r.Audit.Profiles[m.Key] = p
		slices.Sort(data)
		a, b := data[(n-1)/2], data[n/2]
		median := (a + b) / 2
		if math.IsInf(median, 1) {
			median = a/2 + b/2
		}
		r.Summary[m.Key] = Distribution{
			Median: median,
			P90:    data[int(math.Ceil(float64(n)*0.9))-1],
			Max:    data[n-1],
		}
	}
	for _, l := range r.Lenses {
		r.Audit.Breakdown[l.Key] = splitCounts(r.Functions, l.Key)
	}
	r.Audit.Related = relatedPairs(ranks, r.Metrics)
}
