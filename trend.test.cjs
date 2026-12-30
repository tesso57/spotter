const { test } = require("node:test");
const { execFileSync } = require("node:child_process");
const { runInNewContext } = require("node:vm");
const assert = require("node:assert/strict");
const M = require("./internal/viewer/trend/model.js");
const distribution = require("./internal/viewer/report/distribution.js");

const metrics = [{ Key: "x", ID: "B01", Label: "行数", Unit: "行" }];
const topics = [
  {
    Key: "loop_io",
    Mode: "sites",
    Scope: "function",
    Unit: "か所",
    Title: "反復",
    Hint: "反復中の呼び出し",
  },
];
const schema = {
  Metrics: metrics,
  Topics: topics,
  MinTokens: 60,
  Pairs: [
    { Key: "pairs", Label: "部分一致", Unit: "組" },
    { Key: "mutual", Label: "互いに最長", Unit: "組", MutualOnly: true },
  ],
};
const [metric, io, pairs, mutual] = M.definitions(schema, true);
const options = { area: "", stat: "mean", common: false };
const row = (File, Name, value, Line = 1) => ({ File, Name, V: [value], Line });
const sample = (Rows, Review = null) => ({ Rows, Review, IncludeTests: false });
const report = (file = "pkg/x.go") => ({
  Version: 2,
  IncludeTests: false,
  Files: 1,
  Metrics: metrics,
  Functions: [{ File: file, Line: 2, Name: "F", Values: { x: 3 } }],
});
const checks = () => ({
  MinTokens: 60,
  Packages: [{ Dir: "pkg", Name: "p", Files: 1, TestFiles: 0, HasModule: false, Layer: "" }],
  NotChecked: [],
  Findings: [
    {
      File: "pkg/x.go",
      Line: 2,
      Kind: "loop_io",
      Name: "F",
      Sites: [
        { Line: 7, Name: "db.Query" },
        { Line: 8, Name: "db.Save" },
      ],
    },
  ],
  Matches: [],
});

test("中央値、P90、平均、最大、出現率を分け、対象なしを0で補わない", () => {
  const series = [1, 3, 2, 0, 4, 100, 2, 3, 4, 5];
  assert.equal(M.aggregate(series, "median"), 3);
  assert.equal(M.aggregate(series, "mean"), 12.4);
  assert.equal(M.aggregate(series, "p90"), 5);
  assert.equal(M.aggregate(series, "max"), 100);
  assert.equal(M.aggregate(series, "rate"), 90);
  assert.equal(M.aggregate([0, 5], "median"), 2.5);
  assert.equal(M.aggregate([0, 0], "rate"), 0);
  assert.equal(M.aggregate([], "max"), null);
  assert.equal(M.aggregate([], "rate"), null);
});

test("同じ名前でも別ファイルや別レシーバーを分け、位置の移動に追随する", () => {
  const a = sample([
    row("s/a.go", "(*A).Get", 3),
    row("s/a.go", "(*B).Get", 7),
    row("s/b.go", "(*A).Get", 8),
  ]);
  const b = sample([
    row("s/a.go", "(*A).Get", 12, 34),
    row("s/a.go", "(*B).Get", 4),
    row("s/c.go", "(*A).Get", 8),
  ]);
  const data = M.indexFrames([a, b]),
    points = M.measure(data, metric, options);
  const rows = M.comparison(points, metric, 0, 1, options, data);
  assert.deepEqual(
    rows.map((r) => r.delta),
    [9, -3, null, null],
  );
  assert.equal(rows[0].b[0].Line, 34);
  assert.deepEqual(
    rows.map((r) => r.state),
    ["up", "down", "gone", "new"],
  );
});

test("同名重複、途中で欠測する関数、追加分を共通関数に含めない", () => {
  const origin = sample([
    row("a.go", "init", 1),
    row("a.go", "init", 2),
    row("a.go", "X", 5),
    row("a.go", "Y", 4),
  ]);
  const mid = sample([row("a.go", "init", 2), row("a.go", "X", 10)]);
  const end = sample([
    row("a.go", "init", 2),
    row("a.go", "X", 8),
    row("a.go", "Y", 7),
    row("b.go", "Z", 8),
  ]);
  const data = M.indexFrames([origin, mid, end]);
  const common = { ...options, common: true };
  const all = M.measure(data, metric, options),
    stable = M.measure(data, metric, common);
  assert.deepEqual(
    all.map((p) => p.n),
    [4, 2, 4],
  );
  assert.deepEqual(
    stable.map((p) => p.n),
    [1, 1, 1],
  );
  assert.deepEqual(
    stable.map((p) => p.value),
    [5, 10, 8],
  );
  const changes = M.comparison(all, metric, 0, 2, options, data);
  const dup = changes.find((c) => c.name === "init");
  assert.equal(dup.state, "ambiguous");
  assert.equal(dup.delta, null);
  assert.deepEqual(M.individual(all, dup.id, metric), [null, 2, 2]);
  assert.deepEqual(M.individual(all, changes.find((c) => c.name === "Y").id, metric), [4, null, 7]);
  assert.equal(M.comparison(stable, metric, 0, 2, common, data).length, 1);
});

test("追加分析の行数、組数、該当なし、未計測を区別する", () => {
  const a = checks(),
    b = checks(),
    c = checks();
  const rows = [row("pkg/x.go", "X", 1), row("pkg/y.go", "Y", 2), row("pkg/z.go", "Z", 3)];
  a.Matches = [
    { A: 0, B: 1, Mutual: true },
    { A: 1, B: 2, Mutual: false },
  ];
  b.Findings = [];
  c.NotChecked = ["loop_io"];
  c.Findings = [];
  const data = M.indexFrames([sample(rows, a), sample(rows, b), sample(rows, c), sample(rows)]);
  const point = M.measure(data, io, options);
  assert.deepEqual(
    point.map((p) => p.value),
    [2, 0, null, null],
  );
  assert.deepEqual(
    M.measure(data, pairs, options).map((p) => p.value),
    [2, 0, 0, null],
  );
  assert.deepEqual(
    M.measure(data, mutual, options).map((p) => p.value),
    [1, 0, 0, null],
  );
  const change = M.comparison(point, io, 0, 1, options, data)[0];
  assert.equal(change.delta, -2);
  assert.deepEqual(M.individual(point, change.id, io), [2, 0, null, null]);
  assert.equal(M.comparison(point, io, 0, 3, options, data).length, 0);
});

test("サービスがない時点は、対応する実装や観点も未計測になる", () => {
  const data = M.indexFrames([
    sample([row("other/q.go", "Q", 2)], {
      ...checks(),
      Findings: [],
      Packages: [{ Dir: "other", Files: 1 }],
    }),
    sample([row("pkg/x.go", "X", 1)], checks()),
  ]);
  const opts = { ...options, area: "pkg" };
  assert.deepEqual(
    M.measure(data, metric, opts).map((p) => p.value),
    [null, 1],
  );
  assert.deepEqual(
    M.measure(data, io, opts).map((p) => p.value),
    [null, 2],
  );
});

test("JSONの追加で条件が異なるときや欠測のある入力を拒否する", () => {
  const read = (obj) => M.loadReport(obj, "a.json", schema);
  const first = read(report());
  assert.equal(first.Label, "a.json");
  assert.equal(first.Rows[0].V[0], 3);
  assert.throws(() => M.indexFrames([first, { ...first, IncludeTests: true }]));
  for (const value of [null, -1, NaN, Infinity, "3", undefined]) {
    const r = report();
    r.Functions[0].Values.x = value;
    assert.throws(() => read(r));
  }
  assert.throws(() => read({ ...report(), Version: 8 }));
  assert.throws(() => read({ ...report(), Version: 3 }));
  assert.throws(() => read({ ...report(), Version: 3, Review: { ...checks(), MinTokens: 120 } }));
  const bad = checks();
  bad.Matches = [{ A: 0, B: 100, Mutual: true }];
  assert.throws(() => read({ ...report(), Version: 3, Review: bad }));
  assert.equal(read({ ...report(), Version: 3, Review: checks() }).Review.Findings[0].Sites[1].Line, 8);
});

test("CSVに改行・引用符を含め、ラベルの先頭を表計算の式として解釈させない", () => {
  assert.equal(
    M.csv([["A", "b,c", 'x"y', "=7+2", " @name", "line\nbreak", -3, null]]),
    '\ufeff"A","b,c","x""y","\'=7+2","\' @name","line\nbreak",-3,\r\n',
  );
});

test("並びを変えただけなら実数の平均に差が出ない", () => {
  const a = [3.8365916681089787, 3.932138039759374, 3.8230679822736606];
  assert.equal(M.aggregate(a, "mean"), M.aggregate([a[0], a[2], a[1]], "mean"));
});

test("間接呼び出しは同一関数内の2箇所を呼び出し行と名前で区別する", () => {
  const declaration = {
    Kind: "loop_method",
    File: "pkg/x.go",
    Name: "Run",
    Line: 5,
    Target: 1,
    TargetSites: [{ Line: 16, Name: "store.Fetch" }],
  };
  const entry = report();
  entry.Version = 3;
  entry.Functions.push({ ...entry.Functions[0], Name: "Resize", Line: 15 });
  entry.Review = {
    ...checks(),
    Findings: [
      { ...declaration, Sites: [{ Line: 7, Name: "first.Resize" }] },
      { ...declaration, Sites: [{ Line: 8, Name: "second.Resize" }] },
    ],
  };
  const kinds = [
    ...topics,
    {
      Key: "loop_method",
      Mode: "linked",
      Scope: "function",
      Unit: "か所",
      Title: "間接",
      Hint: "呼び出し先",
    },
  ];
  const frame = M.loadReport(entry, "source", { ...schema, Topics: kinds });
  const view = M.indexFrames([frame]);
  const metric = M.definitions({ ...schema, Topics: kinds }, true).find((m) => m.Key === "loop_method");
  const first = M.measure(view, metric, options)[0];
  assert.equal(first.value, 2);
  const lines = first.groups.get("pkg/x.go");
  assert.match(lines[0], /7行.*first\.Resize/);
  assert.match(lines[1], /8行.*second\.Resize/);
  assert.match(lines[1], /16行.*store\.Fetch/);
  entry.Review.Findings[0].Target = 9;
  assert.throws(() => M.loadReport(entry, "source", { ...schema, Topics: kinds }));
});

test("テスト用ファイルの件数は0からパッケージ内のファイル総数までとする", () => {
  const load = (TestFiles) => {
    const review = checks();
    review.Packages[0].TestFiles = TestFiles;
    return M.loadReport({ ...report(), Version: 3, Review: review }, "input", schema);
  };
  for (const n of [-1, 2, 1.5, "1"]) assert.throws(() => load(n), /パッケージ/);
  for (const n of [0, 1]) assert.equal(load(n).Review.Packages[0].TestFiles, n);
});

test("層判定に必要な記録が欠けた場合と null の場合を除外する", () => {
  const read = (r) =>
    M.loadReport({ ...report(), Version: 3, IncludeTests: true, Review: r }, "test.json", schema);
  for (const key of ["TestFiles", "HasModule", "Layer"]) {
    const r = checks();
    delete r.Packages[0][key];
    assert.throws(() => read(r), /パッケージ/);
    r.Packages[0][key] = null;
    assert.throws(() => read(r), /パッケージ/);
  }
});

test("後から追加した項目だけがない旧版は未計測にし、0件と区別する", () => {
  const extra = { Key: "extra", ID: "T01", Label: "追加", Unit: "回" };
  const newTopic = {
    Key: "new_check",
    Added: true,
    Unit: "関数",
    Mode: "record",
    Scope: "function",
    Title: "テスト",
    Hint: "追加の観点",
  };
  const extended = {
    ...schema,
    Metrics: [...metrics, extra],
    AdditionalKeys: ["extra"],
    Topics: [...topics, newTopic],
  };
  const first = M.loadReport({ ...report(), Version: 3, Review: checks() }, "first", extended);
  const current = {
    ...report(),
    Version: 3,
    Review: { ...checks(), Topics: extended.Topics },
    Metrics: extended.Metrics.slice().reverse(),
  };
  current.Functions[0].Values.extra = 0;
  const second = M.loadReport(current, "second", extended);
  assert.deepEqual(first.Rows[0].V, [3, null]);
  assert.deepEqual(second.Rows[0].V, [3, 0]);
  const all = M.indexFrames([first, second]);
  const definitions = M.definitions(extended, true);
  for (const key of ["extra", "new_check"]) {
    const column = definitions.find((m) => m.Key === key);
    const results = M.measure(all, column, options);
    assert.deepEqual(
      results.map((p) => p.value),
      [null, 0],
    );
    assert.deepEqual(M.comparison(results, column, 0, 1, options, all), []);
  }
  assert.throws(() => M.loadReport({ ...current, Metrics: metrics }, "missing-definition", extended));
  delete current.Functions[0].Values.extra;
  assert.throws(() => M.loadReport(current, "broken", extended));
  assert.throws(() => M.loadReport({ ...report(), Metrics: [metrics[0], metrics[0]] }, "dup", extended));
  assert.throws(() => M.loadReport({ ...report(), Metrics: [extra] }, "missing", extended));
});

test("集計の選択肢には表示名と説明と計算方法がそろう", () => {
  for (const [key, stat] of Object.entries(M.statistics)) {
    assert.ok(stat.label && stat.help);
    assert.ok(Number.isFinite(M.aggregate([1, 2, 3], key)));
    assert.equal(M.aggregate([], key), null);
  }
});

test("型の宣言だけの時点は関数0件とし、追加前の項目は未計測として分ける", () => {
  const empty = {
    ...report(),
    Version: 3,
    Functions: [],
    Review: { ...checks(), Findings: [], NotChecked: ["loop_io"] },
  };
  const extended = {
    ...schema,
    Metrics: [...metrics, { Key: "extra", ID: "E01", Label: "追加", Unit: "回" }],
    AdditionalKeys: ["extra"],
  };
  const first = M.loadReport(empty, "first", extended);
  const next = { ...report(), Metrics: extended.Metrics };
  next.Functions[0].Values.extra = 1;
  const data = M.indexFrames([first, M.loadReport(next, "second", extended)]);
  const [base, added] = M.definitions(extended, false);
  const points = M.measure(data, base, options);
  assert.equal(points[0].n, 0);
  assert.equal(points[0].value, null);
  assert.equal(M.comparison(points, base, 0, 1, options, data)[0].state, "new");
  const extra = M.measure(data, added, options);
  assert.equal(extra[0].n, null);
  assert.equal(extra[0].value, null);
  assert.deepEqual(M.comparison(extra, added, 0, 1, options, data), []);
});

test("有限の指標をまとめても平均と中央値が上限を超えない", () => {
  for (const key of ["mean", "median"]) {
    for (const v of [Number.MAX_VALUE, Number.MIN_VALUE]) {
      assert.equal(M.aggregate([v, v], key), v);
      assert.equal(M.aggregate([v], key), v);
    }
    assert.equal(M.aggregate([0, Number.MAX_VALUE], key), Number.MAX_VALUE / 2);
  }
});

test("保存した観点が不明か重複しているときは件数を決めない", () => {
  const read = (r) => M.loadReport({ ...report(), Version: 3, Review: r }, "invalid", schema);
  const r = checks();
  assert.throws(() => read({ ...r, Topics: [...topics, ...topics] }), /重複/);
  assert.throws(() => read({ ...r, Topics: [{ Key: "unknown" }] }), /不明/);
  assert.throws(() => read({ ...r, Findings: [], NotChecked: ["loop_io", "loop_io"] }), /重複/);
});

test("追加指標が基本や論文と同じ接頭辞でも登録した分類を使う", () => {
  const Metrics = ["B01", "R01", "X01", "B11", "R11", "X31"].map((ID, index) => ({
    ID,
    Key: "m" + index,
    Group: index < 3 ? "分岐" : "並行処理",
  }));
  const Views = Metrics.map(({ Key, Group }, i) => ({ Key, Section: ["基本", "論文由来"][i] ?? Group }));
  const result = M.definitions({ Metrics, Views }, false);
  assert.deepEqual(
    result.map((m) => m.section),
    ["基本", "論文由来", "分岐", "並行処理", "並行処理", "並行処理"],
  );
});

test("百分率の差はポイントで表し、集計方法で指定した単位を優先する", () => {
  assert.equal(M.differenceUnit("%"), "pt");
  assert.equal(M.differenceUnit("％"), "pt");
  assert.equal(M.differenceUnit("件"), "件");
  assert.equal(M.differenceUnit("%", "ポイント"), "ポイント");
});

test("選択した指標の欠測と0を区別し、出力にない指標を勝手に補わない", () => {
  const y = { Key: "y", ID: "E01", Unit: "回", Label: "追加" };
  const full = { ...schema, Metrics: [...metrics, y] };
  const before = M.loadReport({ ...report(), Omitted: ["y"] }, "before", full);
  const newer = { ...report(), Metrics: full.Metrics };
  newer.Functions[0].Values.y = 0;
  const after = M.loadReport(newer, "after", full);
  assert.deepEqual(before.Rows[0].V, [3, null]);
  assert.deepEqual(after.Rows[0].V, [3, 0]);
  assert.deepEqual(M.loadReport(newer, "only", { ...schema, Hidden: [y] }).Rows[0].V, [3]);
  for (const Omitted of [["x"], ["y", "y"], ["z"], []]) {
    assert.throws(() => M.loadReport({ ...report(), Omitted }, "bad", full));
  }
});

test("表示側は利用できるツールだけを使い、1件の場合も既定の指標を仮定しない", () => {
  const values = [
    { Key: "u", ID: "E01" },
    { Key: "v", ID: "E02" },
  ];
  const schema = {
    Metrics: values,
    Views: [
      { Key: "u", Rank: 1 },
      { Key: "v", Chart: "bars" },
    ],
  };
  const frames = [{ Rows: [{ V: [null, 0] }], Missing: ["u"] }];
  const available = M.availableMetrics(schema, frames);
  assert.equal(available.length, 1);
  assert.equal(available[0].column, 1);
  assert.equal(available[0].Chart, "bars");
  assert.equal(M.initialMetric(available, frames), "v");
  assert.equal(M.initialMetric(M.definitions(schema, false), frames), "u");
});

test("観点を外していた時点と、対象があって0件だった時点を分ける", () => {
  const read = (values) =>
    M.loadReport(
      { ...report(), Version: 3, Review: { ...checks(), Findings: [], ...values } },
      "sample",
      schema,
    );
  const first = read({ Topics: [] }),
    zero = read({ Topics: topics }),
    previous = read({});
  const data = M.indexFrames([first, zero, previous]);
  const points = M.measure(data, io, options);
  assert.deepEqual(
    points.map((p) => p.value),
    [null, 0, 0],
  );
  assert.deepEqual(M.comparison(points, io, 0, 1, options, data), []);
  assert.throws(() => read({ Topics: [], Findings: checks().Findings }));
});
test("非表示の指標でも計測済みの値が欠けていれば受け付けない", () => {
  const raw = report();
  const hidden = { Key: "y", ID: "B02", Unit: "個" };
  raw.Metrics = [...metrics, hidden];
  const limited = { ...schema, Hidden: [hidden] };
  assert.throws(() => M.loadReport(raw, "bad", limited));
  raw.Functions[0].Values.y = 0;
  assert.deepEqual(M.loadReport(raw, "ok", limited).Rows[0].V, [3]);
});

test("比較対象を選べば別構成の計測結果から共通列を抽出できる", () => {
  const y = { Key: "y", ID: "B02", Unit: "個" };
  const selected = { ...schema, Hidden: [y], Projected: true };
  const extra = { Key: "z", ID: "E01", Unit: "個" };
  const flags = { ...report(), Omitted: ["y", "z"] };
  assert.deepEqual(M.loadReport(flags, "saved", selected).Rows[0].V, [3]);
  assert.deepEqual(M.loadReport({ ...report(), Omitted: ["z"] }, "saved", schema).Rows[0].V, [3]);
  const other = { ...report(), Metrics: [metrics[0], extra] };
  assert.throws(() => M.loadReport(other, "other", selected));
  other.Functions[0].Values.z = 4;
  assert.deepEqual(M.loadReport(other, "other", selected).Rows[0].V, [3]);
  assert.throws(() => M.loadReport(other, "unknown", schema));
});

test("単一指標の異なる棒が同じ表示に丸められる場合は桁を増やす", () => {
  const bins = distribution([1, 1, 1.003968253968254]);
  assert.deepEqual(
    bins.map((b) => b.label),
    ["1", "1.004"],
  );
  assert.deepEqual(
    bins.map((b) => b.n),
    [2, 1],
  );
  for (const pair of [
    [1, 1 + Number.EPSILON],
    [1e8, 1e8 + 1],
    [1e-8, 1e-8 + 1e-14],
  ]) {
    const [a, b] = distribution(pair);
    assert.notEqual(a.label, b.label);
  }
  const grouped = distribution(Array.from({ length: 31 }, (_, i) => i));
  assert.ok(grouped.length <= 12);
  assert.equal(
    grouped.reduce((count, bin) => count + bin.n, 0),
    31,
  );
  assert.deepEqual(distribution([]), []);
});

const samples = require("./testdata/columns.json");
for (const example of samples.cases) {
  test("保存した列 / " + example.name, () => {
    const schema = {
      Metrics: samples.metrics,
      Hidden: samples.hidden,
      AdditionalKeys: samples.additional,
      Projected: !!example.projected,
    };
    const raw = {
      Version: 2,
      IncludeTests: false,
      Files: 1,
      Metrics: example.metrics,
      Omitted: example.omitted,
      Functions: [{ File: "f.go", Line: 1, Name: "F", Values: example.values }],
    };
    const load = () => M.loadReport(raw, "input.json", schema);
    if (example.invalid) {
      assert.throws(load);
      return;
    }
    const frame = load();
    assert.deepEqual(frame.Rows[0].V, example.expected);
    assert.deepEqual(
      frame.Missing,
      samples.metrics.filter((_, i) => example.expected[i] === null).map((m) => m.Key),
    );
  });
}

test("生成した HTML の読み込み処理で、同じ YAML 定義の計測 JSON を集計できる", () => {
  const run = (...args) =>
    execFileSync("go", ["run", ".", ...args], {
      cwd: __dirname,
      encoding: "utf8",
      env: { ...process.env, GOWORK: "off", GOPROXY: "off" },
    });
  const html = run("trend", "-config", "examples/ts-metrics.yaml");
  const source = html.match(/<script id="trend-model">([\s\S]*?)<\/script>/);
  const data = html.match(/<script id="data" type="application\/json">([\s\S]*?)<\/script>/);
  assert.ok(source && data, "HTML に集計処理か定義がありません");
  const model = runInNewContext(source[1] + "\ntrendModel", {}, { timeout: 5000 });
  const schema = JSON.parse(data[1]);
  const before = require("./examples/sample-before.json");
  const after = require("./examples/sample-after.json");
  const frameBefore = model.loadReport(before, "sample-before.json", schema);
  const frameAfter = model.loadReport(after, "sample-after.json", schema);
  const series = model.indexFrames([frameBefore, frameAfter]);
  const definitions = model.definitions(schema, false);
  assert.equal(definitions.length, 4);
  assert.deepEqual(
    Array.from(definitions, (m) => m.Key),
    schema.Metrics.map((m) => m.Key),
  );
  const expectedBefore = { code_lines: 58, cyclomatic: 14, depth: 4, any_casts: 3 };
  const expectedAfter = { code_lines: 32, cyclomatic: 7, depth: 2, any_casts: 1 };
  for (const metric of definitions) {
    const [p0, p1] = model.measure(series, metric, { ...options, stat: "max" });
    assert.equal(p0.value, expectedBefore[metric.Key], metric.Key + " before");
    assert.equal(p1.value, expectedAfter[metric.Key], metric.Key + " after");
  }
  const keyOnly = {
    ...before,
    Metrics: schema.Metrics.map(({ Key }) => ({ Key })),
  };
  const frameKeyOnly = model.loadReport(keyOnly, "key-only.json", schema);
  assert.equal(frameKeyOnly.Rows.length, before.Functions.length);
  assert.throws(() =>
    model.loadReport({ ...before, Metrics: [{ Key: "code_lines", ID: "", Unit: "行" }] }, "bad-id.json", schema),
  );
});
