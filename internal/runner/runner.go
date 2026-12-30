// Package runner は YAML で定義した外部計測ツールを実行し、必要に応じて Git 履歴をたどる。
package runner

import (
	"archive/tar"
	"bytes"
	"errors"
	"fmt"
	"io"
	"maps"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/tesso57/spotter/internal/schema"
)

type Options struct {
	Target string
	Label  string
	Tests  bool
	Review bool
}

type Revision struct {
	Date string
	Hash string
}

type HistoryEntry struct {
	Revision Revision
	Report   schema.Report
}

var ErrNoRunner = errors.New("YAML に runner.command が定義されていません")

// Run は YAML で定義された計測ツールを実行し、stdout の JSON を Report として返す。
func Run(cfg *schema.Config, opts Options) (schema.Report, error) {
	if cfg == nil || cfg.Runner == nil || len(cfg.Runner.Command) == 0 {
		return schema.Report{}, ErrNoRunner
	}
	target := opts.Target
	if target != "" {
		if abs, err := filepath.Abs(target); err == nil {
			target = abs
		}
	}
	replacer := strings.NewReplacer(
		"{{target}}", target,
		"{{label}}", opts.Label,
		"{{tests}}", strconv.FormatBool(opts.Tests),
		"{{review}}", strconv.FormatBool(opts.Review),
	)
	args := make([]string, len(cfg.Runner.Command))
	for i, part := range cfg.Runner.Command {
		args[i] = replacer.Replace(part)
	}

	cmd := exec.Command(args[0], args[1:]...)
	if cfg.Runner.Dir != "" {
		dir := cfg.Runner.Dir
		if !filepath.IsAbs(dir) && cfg.BaseDir != "" {
			dir = filepath.Join(cfg.BaseDir, dir)
		}
		cmd.Dir = dir
	}
	env := append(os.Environ(),
		"SPOTTER_TARGET="+target,
		"SPOTTER_LABEL="+opts.Label,
		"SPOTTER_TESTS="+strconv.FormatBool(opts.Tests),
		"SPOTTER_REVIEW="+strconv.FormatBool(opts.Review),
	)
	for k, v := range cfg.Runner.Env {
		env = append(env, k+"="+replacer.Replace(v))
	}
	cmd.Env = env

	var stdout, stderr bytes.Buffer
	cmd.Stdout = &stdout
	cmd.Stderr = &stderr
	if err := cmd.Run(); err != nil {
		msg := strings.TrimSpace(stderr.String())
		if msg != "" {
			return schema.Report{}, fmt.Errorf("計測ツールの実行に失敗しました (%s): %w: %s", args[0], err, msg)
		}
		return schema.Report{}, fmt.Errorf("計測ツールの実行に失敗しました (%s): %w", args[0], err)
	}

	report, err := schema.ParseReport(stdout.Bytes(), cfg, opts.Label)
	if err != nil {
		return schema.Report{}, fmt.Errorf("計測ツールの JSON 出力を読めません: %w", err)
	}
	return report, nil
}

// History は Git 履歴から月別の先端コミットを抽出し、一時展開ツリーに対して runner を実行する。
func History(cfg *schema.Config, targetDir, ref string, months int, tests, review bool) ([]HistoryEntry, []string, error) {
	if cfg == nil || cfg.Runner == nil || len(cfg.Runner.Command) == 0 {
		return nil, nil, ErrNoRunner
	}
	absTarget, err := filepath.Abs(targetDir)
	if err != nil {
		return nil, nil, err
	}
	if resolved, err := filepath.EvalSymlinks(absTarget); err == nil {
		absTarget = resolved
	}
	info, err := os.Lstat(absTarget)
	if err != nil {
		return nil, nil, err
	}
	if !info.IsDir() {
		return nil, nil, fmt.Errorf("履歴の対象にはディレクトリを指定してください")
	}

	repoTop, err := gitTopLevel(absTarget)
	if err != nil {
		return nil, nil, err
	}
	if resolved, err := filepath.EvalSymlinks(repoTop); err == nil {
		repoTop = resolved
	}
	relPath, err := filepath.Rel(repoTop, absTarget)
	if err != nil {
		return nil, nil, err
	}
	relSlash := filepath.ToSlash(relPath)

	revs, err := monthlyRevisions(repoTop, ref, months)
	if err != nil {
		return nil, nil, err
	}
	if len(revs) == 0 {
		return nil, nil, fmt.Errorf("対象の履歴にコミットがありません")
	}

	var entries []HistoryEntry
	var skipped []string
	for _, rev := range revs {
		tmpDir, err := os.MkdirTemp("", "spotter-history-*")
		if err != nil {
			return nil, nil, err
		}
		measureTarget, hasFiles, extractErr := extractArchive(repoTop, rev.Hash, relSlash, tmpDir)
		if extractErr != nil {
			_ = os.RemoveAll(tmpDir)
			return nil, nil, fmt.Errorf("%s (%s): %w", rev.Date, rev.Hash[:min(10, len(rev.Hash))], extractErr)
		}
		if !hasFiles {
			_ = os.RemoveAll(tmpDir)
			skipped = append(skipped, rev.Date)
			continue
		}
		report, runErr := Run(cfg, Options{
			Target: measureTarget,
			Label:  rev.Date,
			Tests:  tests,
			Review: review,
		})
		_ = os.RemoveAll(tmpDir)
		if runErr != nil {
			return nil, nil, fmt.Errorf("%s (%s): %w", rev.Date, rev.Hash[:min(10, len(rev.Hash))], runErr)
		}
		if len(report.Functions) == 0 && report.Review == nil {
			skipped = append(skipped, rev.Date)
			continue
		}
		entries = append(entries, HistoryEntry{Revision: rev, Report: report})
	}
	if len(entries) == 0 {
		return nil, skipped, fmt.Errorf("計測対象となる時点がありません")
	}
	return entries, skipped, nil
}

func gitEnvironment() []string {
	return slices.DeleteFunc(os.Environ(), func(v string) bool {
		name, _, _ := strings.Cut(v, "=")
		return strings.HasPrefix(strings.ToUpper(name), "GIT_")
	})
}

func runGit(dir string, args ...string) ([]byte, error) {
	cmd := exec.Command("git", append([]string{"-C", dir, "--no-pager", "--no-replace-objects"}, args...)...)
	cmd.Env = append(gitEnvironment(), "GIT_NO_LAZY_FETCH=1", "GIT_TERMINAL_PROMPT=0")
	out, err := cmd.Output()
	if exit, ok := err.(*exec.ExitError); ok {
		return nil, fmt.Errorf("git %s: %w: %s", args[0], err, strings.TrimSpace(string(exit.Stderr)))
	}
	return out, err
}

func gitTopLevel(dir string) (string, error) {
	out, err := runGit(dir, "rev-parse", "--show-toplevel")
	if err != nil {
		return "", err
	}
	return strings.TrimSpace(string(out)), nil
}

func monthlyRevisions(repoTop, ref string, months int) ([]Revision, error) {
	if months < 1 {
		return nil, fmt.Errorf("-months は 1 以上で指定してください")
	}
	oid, err := runGit(repoTop, "rev-parse", "--verify", "--end-of-options", ref+"^{commit}")
	if err != nil {
		return nil, err
	}
	logOut, err := runGit(repoTop, "log", "--first-parent", "--no-show-signature", "--format=%ct %H", strings.TrimSpace(string(oid)), "--")
	if err != nil {
		return nil, err
	}
	return monthEnds(logOut, months)
}

func monthEnds(log []byte, months int) ([]Revision, error) {
	jst := time.FixedZone("JST", 9*60*60)
	var latest int
	selected := map[int]Revision{}
	for line := range bytes.Lines(log) {
		fields := bytes.Fields(line)
		if len(fields) == 0 {
			continue
		}
		if len(fields) != 2 {
			return nil, fmt.Errorf("履歴の形式を確認してください")
		}
		stamp, err := strconv.ParseInt(string(fields[0]), 10, 64)
		if err != nil {
			return nil, err
		}
		t := time.Unix(stamp, 0).In(jst)
		serial := t.Year()*12 + int(t.Month())
		if len(selected) == 0 {
			latest = serial
		}
		if serial > latest || latest-serial >= months {
			continue
		}
		if _, already := selected[serial]; !already {
			selected[serial] = Revision{Date: t.Format("2006-01-02"), Hash: string(fields[1])}
		}
	}
	result := make([]Revision, 0, len(selected))
	for _, month := range slices.Sorted(maps.Keys(selected)) {
		result = append(result, selected[month])
	}
	return result, nil
}

func extractArchive(repoTop, hash, relSlash, dstDir string) (string, bool, error) {
	args := []string{"archive", "--format=tar", hash}
	if relSlash != "" && relSlash != "." {
		// 対象パスがそのコミットに存在するか確認する。
		if _, err := runGit(repoTop, "cat-file", "-e", hash+":"+relSlash); err != nil {
			return "", false, nil
		}
		args = append(args, "--", relSlash)
	}
	tarBytes, err := runGit(repoTop, args...)
	if err != nil {
		return "", false, err
	}

	tr := tar.NewReader(bytes.NewReader(tarBytes))
	count := 0
	for {
		hdr, err := tr.Next()
		if errors.Is(err, io.EOF) {
			break
		}
		if err != nil {
			return "", false, err
		}
		clean := filepath.Clean(hdr.Name)
		if clean == "." || strings.HasPrefix(clean, "..") || filepath.IsAbs(clean) {
			continue
		}
		full := filepath.Join(dstDir, clean)
		if !strings.HasPrefix(full, filepath.Clean(dstDir)+string(os.PathSeparator)) {
			continue
		}
		switch hdr.Typeflag {
		case tar.TypeDir:
			if err := os.MkdirAll(full, 0o755); err != nil {
				return "", false, err
			}
		case tar.TypeReg:
			if err := os.MkdirAll(filepath.Dir(full), 0o755); err != nil {
				return "", false, err
			}
			f, err := os.OpenFile(full, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, os.FileMode(hdr.Mode)&0o755|0o600)
			if err != nil {
				return "", false, err
			}
			if _, err := io.Copy(f, tr); err != nil {
				_ = f.Close()
				return "", false, err
			}
			if err := f.Close(); err != nil {
				return "", false, err
			}
			count++
		}
	}
	if count == 0 {
		return "", false, nil
	}
	if relSlash != "" && relSlash != "." {
		return filepath.Join(dstDir, filepath.FromSlash(relSlash)), true, nil
	}
	return dstDir, true, nil
}
