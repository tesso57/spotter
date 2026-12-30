"use strict";
const $ = (id) => document.getElementById(id);
const M = trendModel;
const dom = (tag, value, className) => {
  const node = document.createElement(tag);
  if (value !== undefined) node.textContent = value;
  if (className) node.className = className;
  return node;
};
function button(title, onclick, className) {
  const node = dom("button", title, className);
  node.type = "button";
  node.onclick = onclick;
  return node;
}
function tableRow(values, tag = "td") {
  const row = dom("tr");
  for (const v of values) row.append(dom(tag, v));
  return row;
}
const source = JSON.parse($("data").textContent);
// 選択中のグラフを書き出すため、入力や描画結果を含まない初期画面を保持する。
$("data").textContent = "";
const templateRoot = document.documentElement.cloneNode(true);
const statistics = M.statistics;
const state = {
  from: 0,
  to: 0,
  area: "",
  metric: "",
  common: false,
  stat: "mean",
  tab: "changed",
  page: 0,
  search: "",
};
let frames = [],
  data,
  metrics,
  active,
  points = [],
  changes = [],
  selected = null;
let cache = new Map();
let overlay = null;
const frameName = (f, i) => (f.Date ? f.Date : "#" + (i + 1) + " " + f.Label);
function unit(m) {
  return m.review ? m.Unit : (statistics[state.stat].unit ?? m.Unit);
}
function valueOf(m) {
  return m.review ? "件数" : statistics[state.stat].label;
}
function statsFor(metric) {
  if (!cache.has(metric.Key)) cache.set(metric.Key, M.measure(data, metric, state));
  return cache.get(metric.Key);
}
function numberBox(host, values, measure, diffUnit) {
  host.replaceChildren();
  const a = values[state.from],
    b = values[state.to];
  const formatted = precision(a, b);
  for (const [j, i] of [state.from, state.to].entries()) {
    if (frames.length === 1 && !j) continue;
    if (j && frames.length > 1) host.append(dom("span", "→", "flow"));
    const node = dom("div", undefined, "num");
    const label = frameName(frames[i], i);
    const name = dom("small", label);
    name.title = label;
    const n = dom("b", formatted[j]);
    if (values[i] !== null) n.append(dom("em", measure));
    node.append(dom("span", j ? "B" : "A", j ? "badge b" : "badge a"), name, n);
    host.append(node);
  }
  let diff = "比較不可",
    style = "";
  if (a !== null && b !== null) {
    const delta = b - a;
    style = tone(delta);
    diff = delta === 0 ? "変化なし" : signed(delta) + " " + M.differenceUnit(measure, diffUnit);
  }
  if (frames.length > 1) host.append(dom("span", diff, "diff " + style));
}
function setOptions() {
  $("metric").replaceChildren();
  const groups = new Map();
  for (const m of metrics) {
    const group = m.review ? "レビューの観点" : m.section;
    if (!groups.has(group)) {
      const opt = dom("optgroup");
      opt.label = group;
      groups.set(group, opt);
      $("metric").append(opt);
    }
    groups.get(group).append(new Option((m.ID ? m.ID + "　" : "") + m.Label, m.Key));
  }
  $("area").replaceChildren(new Option("すべて", ""));
  for (const name of data.areas) $("area").add(new Option(name === "." ? "直下" : name, name));
  for (const key of ["from", "to"]) {
    $(key).replaceChildren(...frames.map((f, i) => new Option(frameName(f, i), i)));
  }
}
function loadSeries(next, title, skipped) {
  const index = M.indexFrames(next);
  data = index;
  frames = next;
  source.Title = title;
  const baseTitle = source.PageTitle || "コードの推移";
  document.title = title ? baseTitle + " | " + title : baseTitle;
  source.Skipped = skipped;
  $("subtitle").textContent = title || "計測結果の比較";
  $("snap-count").textContent = frames.length + " 時点";
  $("start").hidden = !!frames.length;
  $("workspace").hidden = !frames.length;
  $("download").disabled = $("save-page").disabled = !frames.length;
  metrics = M.availableMetrics(source, frames);
  if (!frames.length) return;
  setOptions();
  reset();
}
function reset() {
  const key = M.initialMetric(metrics, frames);
  Object.assign(state, {
    area: "",
    from: 0,
    to: frames.length - 1,
    metric: key,
    stat: "mean",
    common: false,
  });
  $("zero").checked = false;
  $("overlay").checked = true;
  refresh();
}
function setEndpoint(id, i) {
  if (id === "from") state.from = i;
  else state.to = i;
  refresh();
}
function selectPoint(i) {
  if (i === state.from || i === state.to) return;
  setEndpoint(Math.abs(i - state.from) < Math.abs(i - state.to) ? "from" : "to", i);
}
function countLabel(metric) {
  if (metric.pair) return "該当ディレクトリ数";
  return metric.review ? "該当ファイル数" : "対象関数";
}
function drawMain() {
  if (!frames.length) return;
  drawGraph(
    $("plot"),
    frames,
    points.map((p) => p.value),
    {
      from: state.from,
      to: state.to,
      chart: active.Chart,
      zero: $("zero").checked,
      unit: unit(active),
      choose: selectPoint,
      benchmark: overlay?.map((p) => p.value),
      caption: active.Label + "の推移",
      counts: points.map((p) => (p.n === null ? "未計測" : countLabel(active) + "　" + fmt(p.n))),
    },
  );
}
function renderMain() {
  const fixed =
    active.review || state.common || frames.length < 2
      ? null
      : M.measure(data, active, { ...state, common: true });
  const available = fixed && fixed.some((p) => p.n > 0) && points.some((p, i) => p.n !== fixed[i].n);
  $("legend").hidden = !available;
  $("cohort-label").textContent = available
    ? "全時点に共通する " + fmt(fixed.find((p) => p.n > 0)?.n) + " 関数"
    : "";
  overlay = available && $("overlay").checked ? fixed : null;
  $("stats").hidden = !!active.review;
  $("zero").closest("label").hidden = active.Chart === "bars";
  document.querySelector(".changes").hidden = frames.length < 2;
  document.querySelector(".range").hidden = frames.length < 2;
  for (const el of $("stats").children) el.setAttribute("aria-pressed", el.dataset.stat === state.stat);
  $("fixed").checked = state.common && !active.review;
  $("fixed-label").hidden = !!active.review;
  $("metric").value = state.metric;
  $("area").value = state.area;
  for (const side of ["from", "to"]) {
    $(side).value = state[side];
    for (const opt of $(side).options)
      opt.disabled =
        frames.length > 1 && (side === "from" ? +opt.value >= state.to : +opt.value <= state.from);
  }
  numberBox(
    $("numbers"),
    points.map((p) => p.value),
    unit(active),
    active.review ? undefined : statistics[state.stat].difference,
  );
  $("definition").textContent = active.Definition;
  $("how").textContent =
    (active.review
      ? "各時点の記録を集計します。対象外や追加分析のない時点は未計測です。"
      : statistics[state.stat].help) +
    " 横軸は時点の順に等間隔で並びます。計測できなかった値は「—」で示します。";
  const countUnit = countLabel(active);
  $("data-head").replaceChildren(
    tableRow(
      [
        "時点",
        "コミット",
        countUnit,
        valueOf(active) + "（" + unit(active) + "）",
        ...(overlay ? ["共通関数"] : []),
      ],
      "th",
    ),
  );
  $("data-body").replaceChildren(
    ...frames.map((f, i) =>
      tableRow([
        frameName(f, i),
        f.Commit?.slice(0, 10) || "—",
        fmt(points[i].n),
        fmt(points[i].value),
        ...(overlay ? [fmt(overlay[i].value)] : []),
      ]),
    ),
  );
  const count = countUnit + "　" + fmt(points[state.from].n) + " → " + fmt(points[state.to].n);
  $("chart-note").textContent =
    frames.length < 2
      ? "比較するには計測データを追加してください。"
      : count + (frames.length > 2 ? "　点を選ぶと近い側の A または B が移動します。" : "");
  $("coverage").textContent =
    frames.length +
    " 時点　" +
    (data.tests ? "テストを含む" : "テストを除外") +
    (source.Skipped.length ? "　対象なしで省略した日付　" + source.Skipped.join("、") : "");
}
function renderOthers() {
  const list = $("others");
  list.replaceChildren();
  const candidates = metrics
    .filter((m) => m.Key !== state.metric && !(state.common && m.review))
    .sort((a, b) => (a.Rank || Infinity) - (b.Rank || Infinity));
  list.closest("aside").hidden = !candidates.length;
  list.closest(".layout").classList.toggle("single", !candidates.length);
  const mode = state.common ? "共通関数" : "全関数";
  $("other-stat").textContent = mode + "・" + statistics[state.stat].label;
  for (const m of candidates) {
    const key = m.Key;
    const series = statsFor(m).map((p) => p.value),
      a = series[state.from],
      b = series[state.to];
    const delta = frames.length < 2 || a === null || b === null ? null : b - a;
    const node = button(
      "",
      () => {
        state.metric = key;
        refresh();
        $("metric").focus({ preventScroll: true });
      },
      "other",
    );
    const suffix = m.review ? null : statistics[state.stat].unit;
    const reading = fmt(b) + (suffix && b !== null ? suffix : "");
    const change =
      signed(delta) +
      (suffix && delta !== null
        ? " " + M.differenceUnit(suffix, statistics[state.stat].difference)
        : "");
    const name = dom("div");
    name.append(
      dom("small", m.Label + (m.review ? "（件数）" : "")),
      dom("b", reading),
      dom("span", change, tone(delta)),
    );
    const spark = dom("div", undefined, "mini");
    spark.append(miniChart(series, state.from, state.to, m.Chart));
    node.append(name, spark);
    node.setAttribute(
      "aria-label",
      m.Label + "を表示　B " + reading + (suffix || b === null ? "" : " " + unit(m)) + "　差 " + change,
    );
    list.append(node);
    if (list.children.length >= 5) break;
  }
}
function refresh() {
  cache = new Map();
  active = metrics.find((m) => m.Key === state.metric);
  if (active.review) state.common = false;
  points = statsFor(active);
  renderMain();
  renderOthers();
  changes = M.comparison(points, active, state.from, state.to, state, data);
  initComparison();
  drawMain();
}
