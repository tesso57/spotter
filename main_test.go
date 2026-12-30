package main

import (
	"bytes"
	"os"
	"strings"
	"testing"
)

func TestCLISubcommandsWithExamples(t *testing.T) {
	t.Run("check", func(t *testing.T) {
		var out bytes.Buffer
		if err := run([]string{"check", "-config", "examples/ts-metrics.yaml"}, strings.NewReader(""), &out); err != nil {
			t.Fatalf("check failed: %v", err)
		}
		if !strings.Contains(out.String(), "metrics:  4") {
			t.Fatalf("unexpected check output: %s", out.String())
		}
	})

	t.Run("report", func(t *testing.T) {
		var out bytes.Buffer
		if err := run([]string{"report", "-config", "examples/ts-metrics.yaml", "examples/sample-before.json"}, strings.NewReader(""), &out); err != nil {
			t.Fatalf("report failed: %v", err)
		}
		if !strings.Contains(out.String(), "buildBoard") || !strings.Contains(out.String(), "TypeScript コード観測") {
			t.Fatalf("unexpected report HTML")
		}
	})

	t.Run("trend", func(t *testing.T) {
		var out bytes.Buffer
		if err := run([]string{"trend", "-config", "examples/ts-metrics.yaml", "examples/sample-before.json", "examples/sample-after.json"}, strings.NewReader(""), &out); err != nil {
			t.Fatalf("trend failed: %v", err)
		}
		if !strings.Contains(out.String(), "sample before") || !strings.Contains(out.String(), "sample after") {
			t.Fatalf("unexpected trend HTML")
		}
	})

	t.Run("trend empty", func(t *testing.T) {
		var out bytes.Buffer
		if err := run([]string{"trend", "-config", "examples/ts-metrics.yaml"}, strings.NewReader(""), &out); err != nil {
			t.Fatalf("trend empty failed: %v", err)
		}
		if !strings.Contains(out.String(), "TypeScript コードの推移") {
			t.Fatalf("unexpected empty trend HTML")
		}
	})

	t.Run("report trailing flag", func(t *testing.T) {
		outFile := t.TempDir() + "/out.html"
		var out bytes.Buffer
		if err := run([]string{"report", "examples/sample-before.json", "-config", "examples/ts-metrics.yaml", "-o", outFile}, strings.NewReader(""), &out); err != nil {
			t.Fatalf("report trailing flag failed: %v", err)
		}
	})

	t.Run("double dash preserves flag-like positional arg", func(t *testing.T) {
		var out bytes.Buffer
		err := run([]string{"report", "--", "-target", "."}, strings.NewReader(""), &out)
		if err == nil || !strings.Contains(err.Error(), "入力は 1 件だけ") {
			t.Fatalf("expected positional-arg error after --, got %v", err)
		}
	})

	t.Run("trailing value flag without argument errors", func(t *testing.T) {
		var out bytes.Buffer
		err := run([]string{"report", "examples/sample-before.json", "-config", "examples/ts-metrics.yaml", "-o"}, strings.NewReader(""), &out)
		if err == nil || !strings.Contains(err.Error(), "flag needs an argument") {
			t.Fatalf("expected missing-argument error, got %v", err)
		}
	})

	t.Run("trend empty without config errors", func(t *testing.T) {
		var out bytes.Buffer
		err := run([]string{"trend"}, strings.NewReader(""), &out)
		if err == nil || !strings.Contains(err.Error(), "-config") {
			t.Fatalf("expected config-required error, got %v", err)
		}
	})

	t.Run("check rejects extra positional args", func(t *testing.T) {
		var out bytes.Buffer
		err := run([]string{"check", "-config", "examples/ts-metrics.yaml", "extra"}, strings.NewReader(""), &out)
		if err == nil || !strings.Contains(err.Error(), "余分な引数") {
			t.Fatalf("expected extra-arg error, got %v", err)
		}
	})

	t.Run("subcommand help does not fail as missing arg", func(t *testing.T) {
		var out bytes.Buffer
		err := run([]string{"report", "--help"}, strings.NewReader(""), &out)
		if err == nil || !strings.Contains(err.Error(), "help requested") {
			t.Fatalf("expected flag.ErrHelp, got %v", err)
		}
	})

	t.Run("README YAML example passes check", func(t *testing.T) {
		readme, err := os.ReadFile("README.md")
		if err != nil {
			t.Fatal(err)
		}
		_, rest, ok := strings.Cut(string(readme), "```yaml\n")
		if !ok {
			t.Fatal("README.md missing yaml block")
		}
		yamlBlock, _, ok := strings.Cut(rest, "\n```")
		if !ok {
			t.Fatal("unterminated yaml block in README.md")
		}
		tmpYAML := t.TempDir() + "/readme.yaml"
		if err := os.WriteFile(tmpYAML, []byte(yamlBlock), 0o644); err != nil {
			t.Fatal(err)
		}
		var out bytes.Buffer
		if err := run([]string{"check", "-config", tmpYAML}, strings.NewReader(""), &out); err != nil {
			t.Fatalf("README YAML example failed check: %v", err)
		}
	})

	t.Run("audit stdin", func(t *testing.T) {
		stdin := `{"Label":"pipe","Functions":[{"File":"a.ts","Line":1,"Name":"fn","Values":{"code_lines":10,"cyclomatic":2,"depth":1,"any_casts":0}}]}`
		var out bytes.Buffer
		if err := run([]string{"audit", "-config", "examples/ts-metrics.yaml"}, strings.NewReader(stdin), &out); err != nil {
			t.Fatalf("audit stdin failed: %v", err)
		}
		if !strings.Contains(out.String(), "対象: pipe") {
			t.Fatalf("unexpected audit output:\n%s", out.String())
		}
	})
}
