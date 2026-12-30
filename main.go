package main

import (
	"bytes"
	"flag"
	"fmt"
	"io"
	"os"
	"path/filepath"

	"github.com/tesso57/spotter/internal/runner"
	"github.com/tesso57/spotter/internal/schema"
	"github.com/tesso57/spotter/internal/timeline"
	"github.com/tesso57/spotter/internal/viewer"
)

func main() {
	if err := run(os.Args[1:], os.Stdin, os.Stdout); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}

func run(args []string, stdin io.Reader, stdout io.Writer) error {
	if len(args) == 0 {
		printUsage(stdout)
		return nil
	}
	switch args[0] {
	case "report":
		return runSnapshot("report", args[1:], stdin, stdout)
	case "audit":
		return runSnapshot("audit", args[1:], stdin, stdout)
	case "trend":
		return runTrend(args[1:], stdout)
	case "check":
		return runCheck(args[1:], stdout)
	case "-h", "--help", "help":
		printUsage(stdout)
		return nil
	default:
		return fmt.Errorf("未対応のサブコマンド %q です（report / trend / audit / check を指定してください）", args[0])
	}
}

func printUsage(w io.Writer) {
	fmt.Fprint(w, `spotter - YAML で計測ツールを定義する言語非依存のコード指標ビューアー

使い方:
  spotter report [-config tools.yaml] [-baseline prev.json] [-label '...'] [-o out.html] [report.json | -target <dir>]
  spotter trend  [-config tools.yaml] [-label '...'] [-o out.html] [before.json after.json ...]
  spotter trend  -config tools.yaml -history <ref> [-months 12] [-o out.html] <dir>
  spotter audit  [-config tools.yaml] [-label '...'] [-o audit.md] [report.json | -target <dir>]
  spotter check  -config tools.yaml
`)
}

func loadOptionalConfig(path string) (*schema.Config, error) {
	if path == "" {
		return nil, nil
	}
	return schema.LoadConfig(path)
}

func writeOutput(path string, data []byte, stdout io.Writer) error {
	if path == "" || path == "-" {
		_, err := stdout.Write(data)
		return err
	}
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return err
	}
	return os.WriteFile(path, data, 0o644)
}

func parseFlags(fs *flag.FlagSet, args []string) error {
	var flags, positional []string
	boolFlags := map[string]bool{}
	fs.VisitAll(func(f *flag.Flag) {
		if bf, ok := f.Value.(interface{ IsBoolFlag() bool }); ok && bf.IsBoolFlag() {
			boolFlags[f.Name] = true
		}
	})
	for i := 0; i < len(args); i++ {
		arg := args[i]
		if arg == "--" {
			positional = append(positional, args[i+1:]...)
			break
		}
		if len(arg) > 1 && arg[0] == '-' {
			flags = append(flags, arg)
			name := arg[1:]
			if len(name) > 0 && name[0] == '-' {
				name = name[1:]
			}
			if indexByte(name, '=') >= 0 || name == "h" || name == "help" {
				continue
			}
			if !boolFlags[name] {
				if i+1 >= len(args) {
					return fmt.Errorf("flag needs an argument: %s", arg)
				}
				i++
				flags = append(flags, args[i])
			}
			continue
		}
		positional = append(positional, arg)
	}
	if len(positional) > 0 {
		flags = append(flags, "--")
		flags = append(flags, positional...)
	}
	return fs.Parse(flags)
}

func indexByte(s string, b byte) int {
	for i := 0; i < len(s); i++ {
		if s[i] == b {
			return i
		}
	}
	return -1
}

func runSnapshot(mode string, args []string, stdin io.Reader, stdout io.Writer) error {
	fs := flag.NewFlagSet(mode, flag.ContinueOnError)
	configPath := fs.String("config", "", "YAML 計測ツール定義ファイル")
	label := fs.String("label", "", "画面に表示するラベル")
	target := fs.String("target", "", "runner.command へ渡す計測対象パス")
	baselinePath := fs.String("baseline", "", "前回差分を表示するための比較元 JSON ファイル（report のみ）")
	tests := fs.Bool("tests", false, "runner 実行時にテストを含める")
	review := fs.Bool("review", false, "runner 実行時に追加分析を含める")
	outPath := fs.String("o", "", "出力先ファイル（省略時は標準出力）")
	if err := parseFlags(fs, args); err != nil {
		return err
	}
	if mode == "audit" && *baselinePath != "" {
		return fmt.Errorf("-baseline は report でのみ指定できます")
	}

	cfg, err := loadOptionalConfig(*configPath)
	if err != nil {
		return err
	}

	var base *viewer.Baseline
	if *baselinePath != "" {
		rawBase, err := os.ReadFile(*baselinePath)
		if err != nil {
			return fmt.Errorf("比較元 JSON を読めません: %w", err)
		}
		baseReport, err := schema.ParseReport(rawBase, cfg, "")
		if err != nil {
			return fmt.Errorf("比較元 JSON (%s): %w", *baselinePath, err)
		}
		if baseReport.Label == "" {
			baseReport.Label = filepath.Base(*baselinePath)
		}
		base = viewer.BaselineFrom(baseReport)
	}

	report, err := loadOrRunReport(cfg, *target, *label, *tests, *review, fs.Args(), stdin)
	if err != nil {
		return err
	}

	var buf bytes.Buffer
	if mode == "audit" {
		if err := viewer.Audit(&buf, report, cfg); err != nil {
			return err
		}
	} else {
		if err := viewer.SnapshotWithBaseline(&buf, report, base, cfg); err != nil {
			return err
		}
	}
	return writeOutput(*outPath, buf.Bytes(), stdout)
}

func loadOrRunReport(cfg *schema.Config, target, label string, tests, review bool, pos []string, stdin io.Reader) (schema.Report, error) {
	if target != "" {
		if len(pos) > 0 {
			return schema.Report{}, fmt.Errorf("-target と JSON ファイルは同時に指定できません")
		}
		return runner.Run(cfg, runner.Options{Target: target, Label: label, Tests: tests, Review: review})
	}
	if len(pos) > 1 {
		return schema.Report{}, fmt.Errorf("入力は 1 件だけ指定してください")
	}
	if len(pos) == 1 {
		arg := pos[0]
		if arg == "-" {
			raw, err := io.ReadAll(stdin)
			if err != nil {
				return schema.Report{}, err
			}
			return schema.ParseReport(raw, cfg, label)
		}
		info, err := os.Stat(arg)
		if err != nil {
			return schema.Report{}, err
		}
		if info.IsDir() {
			return runner.Run(cfg, runner.Options{Target: arg, Label: label, Tests: tests, Review: review})
		}
		raw, err := os.ReadFile(arg)
		if err != nil {
			return schema.Report{}, err
		}
		report, err := schema.ParseReport(raw, cfg, label)
		if err != nil {
			return schema.Report{}, err
		}
		if report.Label == "" {
			report.Label = filepath.Base(arg)
		}
		return report, nil
	}
	// 引数なしの場合は標準入力を読む（パイプ入力対応）
	raw, err := io.ReadAll(stdin)
	if err != nil {
		return schema.Report{}, err
	}
	if len(raw) == 0 {
		return schema.Report{}, fmt.Errorf("計測 JSON ファイルか -target <dir> を指定してください")
	}
	return schema.ParseReport(raw, cfg, label)
}

func runTrend(args []string, stdout io.Writer) error {
	fs := flag.NewFlagSet("trend", flag.ContinueOnError)
	configPath := fs.String("config", "", "YAML 計測ツール定義ファイル")
	label := fs.String("label", "", "画面に表示するタイトル")
	history := fs.String("history", "", "Git 履歴の起点（ブランチ・タグ・コミット）")
	months := fs.Int("months", 12, "Git 履歴でさかのぼる月数")
	tests := fs.Bool("tests", false, "runner 実行時にテストを含める")
	review := fs.Bool("review", false, "runner 実行時に追加分析を含める")
	outPath := fs.String("o", "", "出力先ファイル（省略時は標準出力）")
	if err := parseFlags(fs, args); err != nil {
		return err
	}

	cfg, err := loadOptionalConfig(*configPath)
	if err != nil {
		return err
	}

	series := timeline.New(*label, cfg)
	pos := fs.Args()

	if *history != "" {
		if len(pos) != 1 {
			return fmt.Errorf("-history を使うときは対象ディレクトリを 1 つ指定してください")
		}
		entries, skipped, err := runner.History(cfg, pos[0], *history, *months, *tests, *review)
		if err != nil {
			return err
		}
		for _, entry := range entries {
			if err := series.AppendReport(entry.Report, entry.Revision.Date, entry.Revision.Hash, cfg); err != nil {
				return fmt.Errorf("%s: %w", entry.Revision.Date, err)
			}
		}
		series.Skipped = append(series.Skipped, skipped...)
		if series.Title == "" {
			series.Title = filepath.Base(filepath.Clean(pos[0])) + " · " + *history
		}
	} else if len(pos) > 0 {
		if err := series.Load(pos, cfg); err != nil {
			return err
		}
	} else if len(series.Metrics) == 0 {
		return fmt.Errorf("空の推移ビューアーを生成するには -config <yaml> で指標を定義してください")
	}

	var buf bytes.Buffer
	if err := viewer.Trend(&buf, series, cfg); err != nil {
		return err
	}
	return writeOutput(*outPath, buf.Bytes(), stdout)
}

func runCheck(args []string, stdout io.Writer) error {
	fs := flag.NewFlagSet("check", flag.ContinueOnError)
	configPath := fs.String("config", "", "YAML 計測ツール定義ファイル")
	if err := parseFlags(fs, args); err != nil {
		return err
	}
	path := *configPath
	if path != "" {
		if fs.NArg() > 0 {
			return fmt.Errorf("余分な引数があります: %v", fs.Args())
		}
	} else if fs.NArg() == 1 {
		path = fs.Arg(0)
	} else {
		return fmt.Errorf("-config <yaml> を 1 件だけ指定してください")
	}
	cfg, err := schema.LoadConfig(path)
	if err != nil {
		return err
	}
	fmt.Fprintf(stdout, "OK: %s\n", path)
	if cfg.Language != "" {
		fmt.Fprintf(stdout, "  language: %s\n", cfg.Language)
	}
	if cfg.Runner != nil && len(cfg.Runner.Command) > 0 {
		fmt.Fprintf(stdout, "  runner:   %s (%d args)\n", cfg.Runner.Command[0], len(cfg.Runner.Command)-1)
	}
	fmt.Fprintf(stdout, "  metrics:  %d\n", len(cfg.Metrics))
	fmt.Fprintf(stdout, "  topics:   %d\n", len(cfg.Topics))
	return nil
}
