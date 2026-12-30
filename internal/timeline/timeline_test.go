package timeline

import (
	"os"
	"path/filepath"
	"testing"

	"github.com/tesso57/spotter/internal/schema"
)

func TestLoadMinimalWithoutConfigAndWithConfig(t *testing.T) {
	tmp := t.TempDir()
	a := filepath.Join(tmp, "a.json")
	b := filepath.Join(tmp, "b.json")

	srcA := `{
		"Label": "before",
		"Metrics": [{"Key": "lines", "ID": "M1", "Label": "行数", "Unit": "行", "Group": "規模"}],
		"Functions": [{"File": "a.ts", "Line": 1, "Name": "f", "Values": {"lines": 20}}]
	}`
	srcB := `{
		"Label": "after",
		"Metrics": [{"Key": "lines", "ID": "M1", "Label": "行数", "Unit": "行", "Group": "規模"}],
		"Functions": [{"File": "a.ts", "Line": 1, "Name": "f", "Values": {"lines": 12}}]
	}`
	if err := os.WriteFile(a, []byte(srcA), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(b, []byte(srcB), 0o644); err != nil {
		t.Fatal(err)
	}

	s := New("compare", nil)
	if err := s.Load([]string{a, b}, nil); err != nil {
		t.Fatalf("Load failed: %v", err)
	}
	if len(s.Frames) != 2 || len(s.Metrics) != 1 {
		t.Fatalf("Frames=%d Metrics=%d", len(s.Frames), len(s.Metrics))
	}
	if *s.Frames[0].Rows[0].V[0] != 20 || *s.Frames[1].Rows[0].V[0] != 12 {
		t.Fatalf("unexpected row values: %v, %v", *s.Frames[0].Rows[0].V[0], *s.Frames[1].Rows[0].V[0])
	}
}

func TestLoadRejectsTestFlagMismatch(t *testing.T) {
	tmp := t.TempDir()
	a := filepath.Join(tmp, "a.json")
	b := filepath.Join(tmp, "b.json")
	cfg, _ := schema.ParseConfig([]byte("metrics:\n  - key: lines\n    label: 行数\n    unit: 行\n"))

	_ = os.WriteFile(a, []byte(`{"IncludeTests":false,"Functions":[{"File":"a.ts","Line":1,"Name":"f","Values":{"lines":1}}]}`), 0o644)
	_ = os.WriteFile(b, []byte(`{"IncludeTests":true,"Functions":[{"File":"a.ts","Line":1,"Name":"f","Values":{"lines":1}}]}`), 0o644)

	s := New("mismatch", cfg)
	if err := s.Load([]string{a, b}, cfg); err == nil {
		t.Fatal("expected error for IncludeTests mismatch")
	}
}
