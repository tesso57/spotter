const tabNames = {
  changed: "増減あり",
  up: "増加",
  down: "減少",
  same: "変化なし",
  new: "B のみ",
  gone: "A のみ",
  ambiguous: "同名複数",
};
const pageSize = 10;
const isTab = (r, key) => (key === "changed" ? r.state === "up" || r.state === "down" : r.state === key);
function initComparison() {
  $("filter").value = "";
  state.search = "";
  state.page = 0;
  state.tab = Object.keys(tabNames).find((k) => changes.some((r) => isTab(r, k))) || "changed";
  $("change-title").textContent =
    (active.pair ? "ディレクトリ" : active.review ? "ファイル" : "関数") + "ごとの変化";
  let description = active.review
    ? "A・B の記録数を比較します。計測済みで候補のない箇所は0件です。"
    : "A・B の各関数の値を比較します。増減の大きい順に表示します。";
  if (!active.review && state.common) description += " 全時点で一意に追える関数に限定しています。";
  if (!active.review && statistics[state.stat].unit)
    description +=
      " " + statistics[state.stat].label + "を選んでいるときも下の一覧は各関数の元の値です。";
  $("change-note").textContent = description;
  $("filter").placeholder = active.review ? "パスで絞り込み" : "関数名・パスで絞り込み";
  renderChanges();
}
function visibleRows() {
  const key = state.search.trim().toLowerCase();
  return changes.filter((row) => (row.name + " " + row.file).toLowerCase().includes(key));
}
function rowButton(row, maxDelta) {
  const hit = button("", () => openDetail(row), "change");
  const first = dom("span");
  first.append(dom("b", row.name));
  if (!active.review)
    first.append(
      dom(
        "small",
        row.file +
          "　" +
          [
            ["A", row.a],
            ["B", row.b],
          ]
            .map(([id, rs]) => id + " " + (rs.length ? rs.map((r) => r.Line).join("・") + "行" : "—"))
            .join(" ／ "),
      ),
    );
  hit.append(first);
  for (const value of precision(row.before, row.after)) hit.append(dom("span", value));
  hit.append(
    dom("strong", row.delta === null ? tabNames[row.state] : signed(row.delta), tone(row.delta)),
  );
  const bar = dom("span", undefined, "delta-bar " + tone(row.delta));
  if (row.delta) {
    const inner = dom("i"),
      width = (Math.abs(row.delta) / maxDelta) * 50;
    inner.style.width = width + "%";
    inner.style.left = (row.delta > 0 ? 50 : 50 - width) + "%";
    bar.append(inner);
  }
  bar.setAttribute("aria-hidden", "true");
  hit.append(bar);
  return hit;
}
function renderChanges(focus = false) {
  const subset = visibleRows();
  const tabs = $("tabs");
  tabs.replaceChildren();
  for (const [k, name] of Object.entries(tabNames)) {
    if (active.review && ["new", "gone", "ambiguous"].includes(k)) continue;
    const n = subset.filter((row) => isTab(row, k)).length;
    if (k === "ambiguous" && !n && state.tab !== k) continue;
    const tab = button(name, () => {
      state.tab = k;
      state.page = 0;
      renderChanges(true);
    });
    tab.append(dom("span", fmt(n)));
    tab.dataset.tab = k;
    tab.setAttribute("aria-pressed", state.tab === k);
    tabs.append(tab);
  }
  if (focus) tabs.querySelector('[aria-pressed="true"]')?.focus({ preventScroll: true });
  const rows = subset.filter((r) => isTab(r, state.tab));
  const start = state.page * pageSize;
  $("page-info").textContent = rows.length
    ? start + 1 + " – " + Math.min(start + pageSize, rows.length) + " / " + fmt(rows.length) + " 件"
    : "0 件";
  $("previous").disabled = !state.page;
  $("next").disabled = start + pageSize >= rows.length;
  const list = $("change-list");
  list.replaceChildren();
  if (!rows.length) {
    const missing = !points[state.from].groups || !points[state.to].groups;
    list.append(
      dom(
        "div",
        missing
          ? "選んだ時点の一方が未計測です。A と B を変更してください。"
          : "該当する項目がありません。絞り込みや比較時点を変えてください。",
        "empty",
      ),
    );
    return;
  }
  const top = dom("div", undefined, "change-head"),
    legend = dom("span", undefined, "bar-legend");
  legend.append(dom("span", "減少"), dom("span", "増加"));
  for (const s of [active.Label + "（" + active.Unit + "）", "A", "B", "差"]) top.append(dom("span", s));
  top.append(legend);
  list.append(top);
  const maxDelta = subset.reduce((v, r) => Math.max(v, Math.abs(r.delta || 0)), 0);
  for (const row of rows.slice(start, start + pageSize)) list.append(rowButton(row, maxDelta));
}
function openDetail(row) {
  selected = row;
  $("detail-title").textContent = row.name;
  $("detail-path").textContent =
    (active.review ? "" : row.file + "　／　") + active.Label + "（" + active.Unit + "）";
  const values = M.individual(points, row.id, active);
  numberBox($("detail-numbers"), values, active.Unit);
  const body = $("detail-data");
  body.replaceChildren();
  if (!active.review && row.state === "ambiguous")
    body.append(
      dom("p", "同じパスと名前の関数が複数あります。一意に区別できない時点は値を表示しません。", "note"),
    );
  const locations = dom("div", undefined, "locations");
  for (const [tag, items] of [
    ["A", row.a],
    ["B", row.b],
  ]) {
    const side = dom("article");
    side.append(dom("b", tag + "　" + frames[tag === "A" ? state.from : state.to].Label));
    const entries = dom("ul");
    if (!items.length) entries.append(dom("li", active.review ? "該当なし" : "記録なし"));
    else
      for (const item of items)
        entries.append(dom("li", active.review ? item : item.Line + "行　" + item.Name));
    side.append(entries);
    locations.append(side);
  }
  body.append(locations);
  if (!active.review && row.a.length === 1 && row.b.length === 1) {
    const table = dom("table"),
      scroller = dom("div", undefined, "table-scroll");
    table.append(tableRow(["指標", "A", "B", "差"], "th"));
    const displayed = metrics.filter((m) => !m.review);
    for (const m of displayed) {
      const a = row.a[0].V[m.column],
        b = row.b[0].V[m.column];
      const delta = a === null || b === null ? null : b - a;
      const tr = tableRow([
        m.ID + " " + m.Label + "（" + m.Unit + "）",
        ...precision(a, b),
        signed(delta),
      ]);
      tr.lastChild.className = tone(delta);
      table.append(tr);
    }
    scroller.append(table);
    body.append(dom("h3", displayed.length + "指標の比較"), scroller);
  }
  const details = dom("details"),
    t = dom("table");
  const scope = active.review ? [] : ["記録位置"];
  t.append(tableRow(["時点", ...scope, active.Label + "（" + active.Unit + "）"], "th"));
  for (const [i, v] of values.entries()) {
    const location = active.review
      ? []
      : [
          points[i].groups
            ?.get(row.id)
            ?.map((item) => item.Line + "行")
            .join("、") || "—",
        ];
    t.append(tableRow([frameName(frames[i], i), ...location, fmt(v)]));
  }
  const scroll = dom("div", undefined, "table-scroll");
  scroll.append(t);
  details.append(
    dom("summary", active.review ? "すべての時点の値" : "すべての時点の値と行番号"),
    scroll,
  );
  body.append(details);
  $("detail").showModal();
  $("detail").scrollTop = 0;
  drawDetail();
}
function drawDetail() {
  if (!selected || !$("detail").open) return;
  drawGraph($("detail-plot"), frames, M.individual(points, selected.id, active), {
    from: state.from,
    to: state.to,
    unit: active.Unit,
    chart: active.Chart,
    zero: $("zero").checked,
    caption: selected.name + "の" + active.Label,
  });
}
function exportSeries() {
  const csv = [
    [
      "順序",
      "時点",
      "コミット",
      "集計対象",
      "テストを含む",
      "全時点で共通の関数のみ",
      "指標",
      "集計方法",
      "単位",
      "値",
      countLabel(active),
      "集計範囲の単位",
      "共通関数の値",
      "共通関数の数",
      "比較時点",
    ],
  ];
  frames.forEach((f, i) =>
    csv.push([
      i + 1,
      f.Label,
      f.Commit || "",
      state.area || "すべて",
      String(f.IncludeTests),
      String(state.common),
      active.Label,
      valueOf(active),
      unit(active),
      points[i].value,
      points[i].n,
      active.pair ? "ディレクトリ" : active.review ? "ファイル" : "関数",
      overlay?.[i].value,
      overlay?.[i].n,
      i === state.to ? "B" : i === state.from ? "A" : "",
    ]),
  );
  downloadFile("go-trend-" + active.Key + ".csv", "text/csv", M.csv(csv));
}
function downloadFile(filename, mime, text) {
  const blob = new Blob([text], { type: mime + ";charset=utf-8" });
  const link = dom("a");
  link.href = URL.createObjectURL(blob);
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}
