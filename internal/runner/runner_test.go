package runner

import (
	"os"
	"os/exec"
	"path/filepath"
	"testing"

	"github.com/tesso57/spotter/internal/schema"
)

func TestRunAndHistory(t *testing.T) {
	tmp := t.TempDir()

	// 簡易計測スクリプト: 対象ディレクトリ内の .txt ファイル数と行数を JSON で返す
	script := filepath.Join(tmp, "measure.sh")
	body := `#!/bin/sh
set -eu
target="$1"
files=0
items=""
for f in "$target"/*.txt; do
  [ -f "$f" ] || continue
  files=$((files + 1))
  lines=$(wc -l < "$f" | tr -d ' ')
  name=$(basename "$f")
  [ -n "$items" ] && items="$items,"
  items="$items{\"File\":\"$name\",\"Line\":1,\"Name\":\"$name\",\"Values\":{\"lines\":$lines}}"
done
printf '{"Label":"%s","Files":%d,"Functions":[%s]}\n' "${SPOTTER_LABEL:-run}" "$files" "$items"
`
	if err := os.WriteFile(script, []byte(body), 0o755); err != nil {
		t.Fatal(err)
	}

	cfg, err := schema.ParseConfig([]byte(`
language: Text
runner:
  command: ["/bin/sh", "` + script + `", "{{target}}"]
metrics:
  - key: lines
    id: T01
    label: 行数
    unit: 行
    group: 規模
`))
	if err != nil {
		t.Fatal(err)
	}

	// 一時 Git リポジトリに 2 か月分のコミットを作成
	repo := filepath.Join(tmp, "repo")
	srcDir := filepath.Join(repo, "src")
	if err := os.MkdirAll(srcDir, 0o755); err != nil {
		t.Fatal(err)
	}
	gitRun := func(date string, args ...string) {
		t.Helper()
		cmd := exec.Command("git", append([]string{"-C", repo, "-c", "commit.gpgsign=false", "-c", "tag.gpgsign=false"}, args...)...)
		cmd.Env = append(gitEnvironment(),
			"GIT_AUTHOR_NAME=tester",
			"GIT_AUTHOR_EMAIL=tester@example.com",
			"GIT_COMMITTER_NAME=tester",
			"GIT_COMMITTER_EMAIL=tester@example.com",
		)
		if date != "" {
			cmd.Env = append(cmd.Env, "GIT_AUTHOR_DATE="+date, "GIT_COMMITTER_DATE="+date)
		}
		if out, err := cmd.CombinedOutput(); err != nil {
			t.Fatalf("git %v: %v\n%s", args, err, out)
		}
	}

	gitRun("", "init", "-b", "main")
	if err := os.WriteFile(filepath.Join(srcDir, "a.txt"), []byte("1\n2\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	gitRun("2026-10-15T12:00:00+09:00", "add", ".")
	gitRun("2026-10-15T12:00:00+09:00", "commit", "-m", "oct")

	if err := os.WriteFile(filepath.Join(srcDir, "a.txt"), []byte("1\n2\n3\n4\n5\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	gitRun("2026-11-20T12:00:00+09:00", "add", ".")
	gitRun("2026-11-20T12:00:00+09:00", "commit", "-m", "nov")

	// 単発 Run
	single, err := Run(cfg, Options{Target: srcDir, Label: "now"})
	if err != nil {
		t.Fatalf("Run failed: %v", err)
	}
	if len(single.Functions) != 1 || single.Functions[0].Values["lines"] != 5 {
		t.Fatalf("single Functions = %+v, want lines=5", single.Functions)
	}

	// 月別 History
	entries, skipped, err := History(cfg, srcDir, "main", 6, false, false)
	if err != nil {
		t.Fatalf("History failed: %v", err)
	}
	if len(skipped) != 0 || len(entries) != 2 {
		t.Fatalf("entries=%d skipped=%v, want 2 entries and 0 skipped", len(entries), skipped)
	}
	if entries[0].Revision.Date != "2026-10-15" || entries[0].Report.Functions[0].Values["lines"] != 2 {
		t.Fatalf("entry[0] = %+v", entries[0])
	}
	if entries[1].Revision.Date != "2026-11-20" || entries[1].Report.Functions[0].Values["lines"] != 5 {
		t.Fatalf("entry[1] = %+v", entries[1])
	}
}
