# spotter

YAML で計測ツール・指標・表示指定を定義し、どの言語の計測 JSON からでも単一時点ダッシュボード・推移グラフ・Markdown 点検表を生成できる言語非依存のコード指標ビューアーです。

数値だけで合否やスコアを決めるのではなく、複数の指標を見比べながら「どこを読み返すべきか」を探すために使います。生成される HTML は外部リソースに依存せず、ブラウザだけで完結します。

## 特徴

- **言語非依存**：Go / TypeScript / Rust / Python など、任意の計測スクリプトが吐く JSON を同じ UI で可視化できる
- **YAML による棲み分け**：指標定義・表示指定（折れ線／棒グラフ、おすすめ比較ペア、優先順位、内訳レンズ）・外部計測コマンド（`runner`）を YAML で宣言できる
- **自動集計**：中央値・P90・最大値・非ゼロ率・Spearman 順位相関・内訳件数（`Summary` / `Audit`）が JSON に省略されていても自動計算する
- **単一時点・前後比較・Git 月別推移**：散布図と A/B 比較（`report`）、複数時点の比較・推移グラフと CSV 保存（`trend`）、Markdown 点検表（`audit`）を出力できる

## インストール

Go 1.24 以上が必要です。

```sh
go install github.com/tesso57/spotter@latest
```

リポジトリから直接実行する場合：

```sh
go run . --help
```

## 使い方

```sh
# 1. YAML 定義の検証
spotter check -config examples/ts-metrics.yaml

# 2. 単一時点の HTML ダッシュボード生成（全指標サマリー付き）
spotter report -config examples/ts-metrics.yaml examples/sample-before.json -o out/report.html

# 2b. 前回との差分つき単一時点レポート生成
spotter report -config examples/ts-metrics.yaml -baseline examples/sample-before.json examples/sample-after.json -o out/report-diff.html

# 3. 2 時点（変更前後など）の比較・推移 HTML 生成（全指標の前回差分＋スパークライン付き）
spotter trend -config examples/ts-metrics.yaml examples/sample-before.json examples/sample-after.json -o out/trend.html

# 4. 空の推移ビューアー生成（ブラウザへ JSON をドロップして比較）
spotter trend -config examples/ts-metrics.yaml -o out/viewer.html

# 5. Markdown の指標点検表を出力
spotter audit -config examples/ts-metrics.yaml examples/sample-before.json

# 6. YAML に runner.command を書いた場合は、対象ディレクトリや Git 履歴から直接生成できる
spotter report -config my-tool.yaml -target ./src -o out/report.html
spotter trend  -config my-tool.yaml -history main -months 12 ./src -o out/trend.html
```

`-config` を省略し、`Metrics` 定義を含む計測 JSON をそのまま渡すこともできます。

```sh
spotter report report.json -o out/report.html
spotter trend before.json after.json -o out/trend.html
```

## YAML 定義の仕様

```yaml
title: TypeScript コード観測          # 任意: report HTML のタイトル
trend_title: TypeScript コードの推移  # 任意: trend HTML のタイトル
language: TypeScript                  # 任意: ヘッダの言語ラベル
footer: ""                            # 任意: フッターの補足文
min_tokens: 60                        # 任意: 部分一致の最小字句数（既定 60）
min_body_lines: 6                     # 任意: 同一本体グループの最小行数（既定 6）

runner:                               # 任意: 外部計測ツールを実行する場合
  command: ["node", "scripts/measure.mjs", "{{target}}"]
  dir: "."                            # 任意: 実行ディレクトリ（相対パスは YAML 基準）
  env:                                # 任意: 追加の環境変数
    NODE_ENV: production

metrics:
  - key: cyclomatic                   # 英小文字で始まる [a-z0-9_]
    id: B06                           # 表示 ID（省略時は key）
    label: 循環的複雑度
    unit: 分岐
    group: 制御
    definition: 条件分岐の合計に1を加えた値。
    view:
      section: 基本                   # 任意: セクション名（省略時は group）
      chart: line                     # 任意: line（既定） | bars
      rank: 1                         # 任意: 推移画面での優先順位
      reference: false                # 任意: 単一比較時の基準軸候補
      compare:                        # 任意: 散布図のプリセットボタン
        order: 1
        title: 分岐の複雑さと深さ
        with: depth
        hint: 同じ複雑度でも深さで読みどころが変わります。
      lens:                           # 任意: 注目 / 別枠の内訳レンズ
        focus: 注目する構文
        other: 別枠の構文

  - key: depth
    id: B07
    label: 最大制御深度
    unit: 段
    group: 制御
    definition: 関数内で最も深い制御構造の入れ子段数。
    view:
      section: 基本
      chart: bars
      rank: 2

topics:                               # 任意: Review.Findings の観点定義
  - key: loop_io
    title: ループ内の入出力候補
    hint: 反復処理の中で外部呼び出しを行う箇所。
    unit: 関数
    scope: function                   # function | declaration | boundary | domain | inner | reference
    mode: sites                       # record | sites | linked
    rank: 2
    preferred: false
```

`runner.command` と `runner.env` では `{{target}}` / `{{label}}` / `{{tests}}` / `{{review}}` が展開されます。あわせて環境変数 `SPOTTER_TARGET` / `SPOTTER_LABEL` / `SPOTTER_TESTS` / `SPOTTER_REVIEW` も渡されます。

> **注意**
> - `runner.command` は呼び出し元の環境変数を継承してコマンドを実行します。信頼できる YAML ファイルのみを指定してください。
> - `report` / `audit` で位置引数にディレクトリを指定した場合も `-target <dir>` と同様に `runner.command` を実行します。
> - 空の推移ビューアー（`spotter trend -config <yaml>`）は、YAML に定義した指標に一致する最小 JSON（`Version` / `IncludeTests` / `Metrics` 省略可）もそのままブラウザへドロップして比較できます。

## 最小 JSON フォーマット

`-config` に `metrics` を定義してあれば、計測ツールが返す JSON はこれだけで動きます。

```json
{
  "Label": "before",
  "Functions": [
    {
      "File": "src/board.ts",
      "Line": 12,
      "Name": "buildBoard",
      "Values": {
        "code_lines": 58,
        "cyclomatic": 14,
        "depth": 4,
        "any_casts": 2
      }
    }
  ]
}
```

## 開発とテスト

```sh
go vet ./...
go test -race ./...
node --test trend.test.cjs
```

## ライセンス

[MIT](LICENSE)
