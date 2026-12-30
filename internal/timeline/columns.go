package timeline

import (
	"fmt"
	"math"
	"slices"

	"github.com/tesso57/spotter/internal/schema"
)

type column struct {
	field
	present bool
}

// JSON の1時点につき一度だけ、表示する列の順序と検証だけを行う列を決める。
type columnPlan struct {
	visible []column
	hidden  []column
	missing []string
}

type declarations map[string]column

func indexColumns(saved []schema.Metric, omitted []string) (declarations, error) {
	index := make(declarations, len(saved)+len(omitted))
	for _, m := range saved {
		if m.Key == "" {
			return nil, fmt.Errorf("指標の定義が不足しています")
		}
		id := m.ID
		if id == "" {
			id = m.Key
		}
		unit := m.Unit
		if unit == "" {
			unit = "件"
		}
		if _, ok := index[m.Key]; ok {
			return nil, fmt.Errorf("指標 %q が重複しています", m.Key)
		}
		index[m.Key] = column{field: field{m.Key, id, unit}, present: true}
	}
	for _, key := range omitted {
		if _, ok := index[key]; ok || key == "" {
			return nil, fmt.Errorf("除外した指標が重複または不正です %q", key)
		}
		index[key] = column{field: field{Key: key, ID: key}}
	}
	return index, nil
}

func (index declarations) take(want field, optional bool) (column, error) {
	c, ok := index[want.Key]
	if (!ok && !optional) || (c.present && (c.ID != want.ID || c.Unit != want.Unit)) {
		return column{}, fmt.Errorf("指標 %s のキーまたは単位が異なります", want.ID)
	}
	delete(index, want.Key)
	return column{field: want, present: c.present}, nil
}

func (t Series) columns(saved []schema.Metric, omitted []string) (*columnPlan, error) {
	index, err := indexColumns(saved, omitted)
	if err != nil {
		return nil, err
	}
	plan := &columnPlan{visible: make([]column, len(t.Metrics))}
	for i, m := range t.Metrics {
		c, err := index.take(field{m.Key, m.ID, m.Unit}, slices.Contains(t.AdditionalKeys, m.Key))
		if err != nil {
			return nil, err
		}
		plan.visible[i] = c
		if !c.present {
			plan.missing = append(plan.missing, m.Key)
		}
	}
	plan.hidden, err = index.validationColumns(t.Hidden, saved, omitted, t.Projected)
	if err != nil {
		return nil, err
	}
	return plan, nil
}

func (index declarations) validationColumns(hidden []field, saved []schema.Metric, omitted []string, projected bool) ([]column, error) {
	cols := make([]column, 0, len(hidden))
	for _, m := range hidden {
		c, err := index.take(m, true)
		if err != nil {
			return nil, err
		}
		cols = append(cols, c)
	}
	for _, m := range saved {
		if c, ok := index[m.Key]; ok {
			if !projected {
				return nil, fmt.Errorf("未対応の指標が含まれます (%s)", m.Key)
			}
			cols = append(cols, c)
		}
	}
	for _, key := range omitted {
		if c, ok := index[key]; ok {
			cols = append(cols, c)
		}
	}
	return cols, nil
}

func (c column) value(values map[string]*float64) (*float64, error) {
	v, ok := values[c.Key]
	if !c.present {
		if ok {
			return nil, fmt.Errorf("定義のない指標 %s の値があります", c.ID)
		}
		return nil, nil
	}
	if v == nil || *v < 0 || math.IsInf(*v, 0) || math.IsNaN(*v) {
		return nil, fmt.Errorf("%s が欠けているか不正です", c.ID)
	}
	return v, nil
}

type savedFunction struct {
	File   string              `json:"File"`
	Name   string              `json:"Name"`
	Line   int                 `json:"Line"`
	Values map[string]*float64 `json:"Values"`
}

func (plan *columnPlan) row(fn savedFunction) (Row, error) {
	if fn.File == "" || fn.Name == "" || fn.Line < 1 {
		return Row{}, fmt.Errorf("位置を確認してください")
	}
	out := make([]*float64, len(plan.visible))
	for i, c := range plan.visible {
		v, err := c.value(fn.Values)
		if err != nil {
			return Row{}, err
		}
		out[i] = v
	}
	for _, c := range plan.hidden {
		if _, err := c.value(fn.Values); err != nil {
			return Row{}, err
		}
	}
	return Row{fn.File, fn.Name, fn.Line, out}, nil
}
