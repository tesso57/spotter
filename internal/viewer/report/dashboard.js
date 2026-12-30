const $ = (id) => document.getElementById(id),
  all = report.Functions,
  metrics = report.Metrics;
let filtered = [],
  pinned = [],
  page = 0,
  dots = [];
const display = new Intl.NumberFormat("ja", { maximumFractionDigits: 2, roundingMode: "halfExpand" });
const val = (n) => (n >= 1e21 ? n.toExponential(2) : display.format(n.toString()));
const el = (tag, text) => {
  const node = document.createElement(tag);
  node.textContent = text;
  return node;
};
const label = (f) => f.File + ":" + f.Line + " " + f.Name;
const areaOf = (file) => (file.includes("/") ? file.slice(0, file.indexOf("/")) : ".");
const key = (axis) => $(axis).value,
  info = (axis) => metrics.find((m) => m.Key === key(axis));
for (const s of [...new Set(all.map((f) => areaOf(f.File)))].sort())
  $("area").add(new Option(s === "." ? "直下" : s, s));
for (const a of ["x", "y"]) for (const m of metrics) $(a).add(new Option(m.ID + " " + m.Label, m.Key));
const byKey = new Map(metrics.map((m) => [m.Key, m]));
const viewByKey = new Map(views.map((v) => [v.Key, v]));
const lenses = new Map(report.Lenses.map((l) => [l.Key, l]));
const audit = report.Audit;
const sampleSize = Number($("audit").dataset.minimum);
const presets = views
  .filter((v) => v.Compare && byKey.has(v.Compare.With))
  .sort((a, b) => a.Compare.Order - b.Compare.Order)
  .map(({ Key, Compare: p }) => [p.Title, Key, p.With, p.Hint]);
const homeX = presets[0]?.[1] ?? metrics[0].Key;
const homeY = presets[0]?.[2] ?? metrics[1]?.Key ?? homeX;
const single = metrics.length === 1;
const axes = single ? ["x"] : ["x", "y"];
function reference(key) {
  return (
    views.find((v) => v.Reference && v.Key !== key)?.Key ??
    metrics.find((m) => m.Key !== key)?.Key ??
    key
  );
}
$("x").value = homeX;
$("y").value = homeY;
$("preset").closest("section").hidden = !presets.length;
$("focus").closest("label").hidden = !lenses.size;
$("split-note").hidden = !lenses.size;
$("parts").closest(".scroll").hidden = !lenses.size;
$("plot").hidden = single;
$("distribution").hidden = !single;
$("y").closest("label").hidden = single;
$("hy").hidden = single;
$("order").hidden = single;
if (single) $("x").closest("label").hidden = true;
function button(title, action) {
  const b = el("button", title);
  b.type = "button";
  b.onclick = action;
  return b;
}
function setAxes(x, y, focus = false) {
  $("x").value = x;
  $("y").value = y;
  $("focus").checked = focus;
  $("only").checked = false;
  $("order").value = "x";
  update();
}
function explore(x, y, focus = false) {
  $("area").value = "";
  $("query").value = "";
  setAxes(x, y, focus);
  $("settings").scrollIntoView();
}
for (const [text, x, y] of presets) {
  $("preset").append(button(text, () => setAxes(x, y)));
}
$("reset").onclick = () => {
  $("area").value = "";
  $("query").value = "";
  setAxes(homeX, homeY);
};
function focused(k) {
  return $("focus").checked && lenses.has(k);
}
function breakdown(f, k) {
  return Object.hasOwn(f.Breakdown, k) ? f.Breakdown[k] : null;
}
function value(f, k) {
  return focused(k) ? (breakdown(f, k)?.Focus.length ?? 0) : f.Values[k];
}
function locations(lines) {
  const counts = new Map();
  for (const line of lines) counts.set(line, (counts.get(line) || 0) + 1);
  return Array.from(counts, ([n, c]) => (c === 1 ? n : n + "×" + c)).join("、");
}
function trace(part, field) {
  if (!part.Groups) return "行 " + locations(part[field]);
  const groups = part.Groups.filter((g) => g[field]?.length).map(
    (g) => g.First + " → " + locations(g[field]),
  );
  return "初出 → 再登場（行） " + groups.join(" ／ ");
}
function explain(f, letter) {
  const node = el("article", "");
  node.append(el("b", letter + "　" + f.Name));
  const index = all.indexOf(f);
  for (const view of views) {
    const note = view.Notes?.[index];
    if (note) node.append(el("p", note));
  }
  for (const l of report.Lenses) {
    const part = breakdown(f, l.Key);
    if (!part) continue;
    const m = byKey.get(l.Key);
    node.append(el("p", m.ID + " " + m.Label + "　" + f.Values[l.Key] + "件"));
    for (const field of ["Focus", "Other"]) {
      const lines = part[field];
      if (!lines.length) continue;
      node.append(
        el(
          "small",
          (field === "Focus" ? "注目" : "別枠") +
            " " +
            lines.length +
            "件 · " +
            l[field] +
            " ／ " +
            trace(part, field),
        ),
      );
    }
  }
  return node;
}
function card(title, body, id) {
  const box = el("div", "");
  box.className = "summary-card";
  box.append(el("strong", title), el("p", body));
  box.append(
    button("一覧を開く", () => {
      const d = $(id).closest("details");
      d.open = true;
      d.scrollIntoView();
    }),
  );
  $("highlights").append(box);
}
function populateAudit() {
  const rare = metrics.filter((m) => audit.Profiles[m.Key].NonZero / all.length < 0.01);
  card(audit.BodyGroups.length + " 組", "別の関数と同じ本体", "groups");
  card(all.length < sampleSize ? "保留" : audit.Related.length + " 組", "強く相関する指標", "related");
  card(rare.length + " 指標", "非ゼロの関数が 1% 未満", "rare");
  for (const l of report.Lenses) {
    const m = byKey.get(l.Key),
      s = audit.Breakdown[l.Key],
      tr = el("tr", ""),
      name = el("td", "");
    name.append(button(m.ID + " " + m.Label, () => explore(m.Key, reference(m.Key), true)));
    tr.append(
      name,
      el("td", l.Focus + " / " + l.Other),
      el("td", s.Focus + s.Other),
      el("td", s.Focus),
      el("td", s.Other),
      el("td", audit.Profiles[l.Key].NonZero + " → " + s.FocusFunctions),
    );
    $("parts").append(tr);
  }
  for (const g of audit.BodyGroups) {
    const article = el("article", "");
    article.append(
      button(g.length + " 関数 · 先頭2件を比較", () => {
        pinned = g.slice(0, 2).map((i) => all[i]);
        compare();
        rows();
        plot();
        $("compare").scrollIntoView();
      }),
    );
    for (const i of g) article.append(button(label(all[i]), () => select(all[i])));
    $("groups").append(article);
  }
  if (!audit.BodyGroups.length) $("groups").textContent = "該当なし";
  for (const pair of audit.Related) {
    const x = byKey.get(pair.X),
      y = byKey.get(pair.Y);
    $("related").append(
      button(x.Label + " × " + y.Label + " ρ=" + pair.Rho.toFixed(3), () => explore(pair.X, pair.Y)),
    );
  }
  if (!audit.Related.length)
    $("related").textContent =
      all.length < sampleSize ? "対象が" + sampleSize + "関数未満のため保留" : "該当なし";
  for (const m of rare) {
    $("rare").append(
      button(m.ID + " " + m.Label + " · " + audit.Profiles[m.Key].NonZero + " 関数", () =>
        explore(m.Key, reference(m.Key)),
      ),
    );
  }
  if (!rare.length) $("rare").textContent = "該当なし";
}
function explainAxes() {
  const x = key("x"),
    y = key("y");
  const active = presets.findIndex((p) => p[1] === x && p[2] === y);
  Array.from($("preset").children).forEach((b, i) =>
    b.setAttribute("aria-pressed", String(i === active)),
  );
  $("reason").textContent =
    active < 0 ? "二つの値を比較し、関数名か ＋ で比較対象を選びます。" : presets[active][3];
  const split = [...new Set([x, y])].filter((k) => lenses.has(k));
  $("focus").disabled = !split.length;
  if (!split.length) $("focus").checked = false;
  $("split-note").textContent = split.length
    ? split
        .map(
          (k) =>
            byKey.get(k).ID +
            "　注目は「" +
            lenses.get(k).Focus +
            "」、別枠は「" +
            lenses.get(k).Other +
            "」。",
        )
        .join(" ")
    : "内訳を切り替えられる指標は " +
      report.Lenses.map((l) => byKey.get(l.Key).ID).join("、") +
      " です。";
}
function select(f) {
  pinned = pinned.includes(f) ? pinned.filter((p) => p !== f) : [...pinned, f].slice(-2);
  compare();
  rows();
  plot();
}
function comparisonValues(a, b) {
  const formatted = [a, b].map((n) => (n === undefined ? "—" : val(n)));
  if (a === b || formatted[0] !== formatted[1]) return formatted;
  for (const digits of [3, 4, 6]) {
    const detail = [a, b].map((n) => n.toLocaleString("ja", { maximumFractionDigits: digits }));
    if (detail[0] !== detail[1]) return detail;
  }
  return [String(a), String(b)];
}
function compare() {
  $("group-selection").textContent = pinned.length
    ? pinned.map((f, i) => (i ? "B " : "A ") + label(f)).join(" / ")
    : "比較する関数を2つ選びます。";
  $("goto").textContent = pinned.length
    ? "比較を表示（" + pinned.length + "件）"
    : metrics.length + " 指標の定義を見る";
  $("details").replaceChildren(...pinned.map((f, i) => explain(f, i ? "B" : "A")));
  $("selected").replaceChildren(...pinned.map((f, i) => el("p", (i ? "B　" : "A　") + label(f))));
  if (report.Review && pinned.length) {
    const back = el("a", "関数と宣言の関係に戻る");
    back.href = "#review";
    $("selected").append(back);
  }
  const head = el("tr", "");
  for (const n of ["指標", "A", "B", "数え方"]) head.append(el("th", n));
  $("names").replaceChildren(head);
  $("catalog").replaceChildren();
  for (const m of metrics) {
    const tr = el("tr", ""),
      name = el("td", m.ID + " " + m.Label);
    name.append(el("small", m.Group + " / " + m.Unit));
    tr.append(name);
    const a = pinned[0]?.Values[m.Key],
      b = pinned[1]?.Values[m.Key];
    for (const text of comparisonValues(a, b)) tr.append(el("td", text));
    if (pinned.length === 2 && a !== b) tr.className = "changed";
    tr.append(el("td", m.Definition));
    $("catalog").append(tr);
  }
}
function rows() {
  const start = page * 15;
  $("list").replaceChildren();
  for (const f of filtered.slice(start, start + 15)) {
    const tr = el("tr", ""),
      td = el("td", ""),
      b = el("button", f.Name);
    b.onclick = () => select(f);
    td.append(b, el("small", f.File + ":" + f.Line));
    tr.append(td);
    if (pinned.includes(f)) tr.className = "chosen";
    for (const a of axes) {
      const k = key(a),
        cell = el("td", val(value(f, k)));
      if (focused(k)) cell.append(el("small", "全 " + f.Values[k]));
      tr.append(cell);
    }
    const pick = el("button", pinned.includes(f) ? (pinned[0] === f ? "A" : "B") : "＋");
    pick.onclick = b.onclick;
    for (const control of [pick, b]) control.setAttribute("aria-pressed", String(pinned.includes(f)));
    pick.setAttribute("aria-label", f.Name + " の比較を切り替える");
    const cell = el("td", "");
    cell.append(pick);
    tr.append(cell);
    $("list").append(tr);
  }
  $("num").textContent = filtered.length
    ? start + 1 + " – " + Math.min(filtered.length, start + 15) + " / " + filtered.length
    : "該当なし";
  $("prev").disabled = page === 0;
  $("next").disabled = start + 15 >= filtered.length;
}
function plot() {
  if (single) {
    $("hint").textContent = filtered.length
      ? "値ごとの関数数。種類が多いときは範囲ごとにまとめます。"
      : "検索条件を変更してください。";
    showDistribution(
      $("distribution"),
      filtered.map((f) => value(f, key("x"))),
    );
    return;
  }

  const c = $("plot"),
    w = c.clientWidth,
    h = c.clientHeight,
    d = window.devicePixelRatio || 1;
  c.width = w * d;
  c.height = h * d;
  const ctx = c.getContext("2d");
  ctx.scale(d, d);
  dots = [];
  $("hint").textContent = "点にカーソルを合わせて関数名を確認。重なる点は一覧で確認できます。";
  if (!filtered.length) {
    $("hint").textContent = "検索条件を変更してください。";
    return;
  }
  const mx = (a) => filtered.reduce((v, f) => Math.max(v, value(f, key(a))), 1),
    X = mx("x"),
    Y = mx("y");
  const px = (x) => 64 + (x / X) * (w - 98),
    py = (y) => h - 30 - (y / Y) * (h - 50);
  ctx.font = "11px system-ui";
  ctx.fillStyle = "#496168";
  ctx.strokeStyle = "#dfebeb";
  for (let i = 0; i <= 4; i++) {
    const fraction = i / 4,
      x = px(fraction * X),
      y = py(fraction * Y);
    ctx.beginPath();
    ctx.moveTo(64, y);
    ctx.lineTo(w - 34, y);
    ctx.moveTo(x, 20);
    ctx.lineTo(x, h - 30);
    ctx.stroke();
    ctx.textAlign = "right";
    ctx.fillText(val(fraction * Y), 59, y + 4);
    ctx.textAlign = "center";
    ctx.fillText(val(fraction * X), x, h - 10);
  }
  const visible = new Set(filtered);
  const foreground = pinned.filter((f) => visible.has(f));
  for (const f of filtered.filter((f) => !pinned.includes(f)).concat(foreground)) {
    const x = px(value(f, key("x"))),
      y = py(value(f, key("y"))),
      i = pinned.indexOf(f);
    dots.push({ x, y, f });
    ctx.fillStyle = i < 0 ? "#097e7170" : i === 0 ? "#df6d25" : "#542ea7";
    ctx.beginPath();
    ctx.arc(x, y, i < 0 ? 3 : 6, 0, Math.PI * 2);
    ctx.fill();
  }
}
function update() {
  explainAxes();
  page = 0;
  const q = key("query").trim().toLowerCase(),
    area = key("area");
  filtered = all.filter(
    (f) =>
      (!area || areaOf(f.File) === area) &&
      label(f).toLowerCase().includes(q) &&
      (!$("only").checked || value(f, key("x")) > 0),
  );
  const k = key(key("order"));
  filtered.sort((a, b) => value(b, k) - value(a, k));
  $("caption").textContent = axes
    .map((a) => info(a).Label + (focused(key(a)) ? "（注目）" : ""))
    .join(" × ");
  $("count").textContent = filtered.length + " 関数";
  $("stats").replaceChildren();
  for (const a of axes) {
    const m = info(a),
      v = filtered.map((f) => value(f, m.Key)).sort((a, b) => a - b),
      n = v.length;
    $("h" + a).textContent = m.Label + (focused(m.Key) ? "（注目）" : "");
    const box = el("div", "");
    box.className = "metric";
    box.append(
      el("b", (single ? "" : a.toUpperCase() + "　") + m.Label + "（" + m.Unit + "）"),
      el("p", focused(m.Key) ? "注目のみ · " + lenses.get(m.Key).Focus : m.Definition),
    );
    if (n)
      box.append(
        el("strong", val(metricStatistics.median.reduce(v))),
        el("span", " 中央値　 P90 " + val(metricStatistics.p90.reduce(v)) + "　最大 " + val(v[n - 1])),
      );
    if (n)
      box.append(
        el(
          "p",
          "非ゼロ " +
            v.filter((x) => x !== 0).length +
            " / " +
            n +
            " 関数 · " +
            new Set(v).size +
            " 種類の値",
        ),
      );
    $("stats").append(box);
  }
  rows();
  plot();
}
$("plot").onmousemove = (e) => {
  let p,
    best = 36;
  for (const point of dots) {
    const distance = (point.x - e.offsetX) ** 2 + (point.y - e.offsetY) ** 2;
    if (distance <= best) {
      p = point;
      best = distance;
    }
  }
  if (!p) {
    $("hint").textContent = "点にカーソルを合わせて関数名を確認。重なる点は一覧で確認できます。";
    return;
  }
  const same = dots.filter((q) => q.x === p.x && q.y === p.y).length;
  const details = same > 1 ? "　同じ位置に " + same + " 関数" : "";
  $("hint").textContent =
    label(p.f) + "　(" + val(value(p.f, key("x"))) + ", " + val(value(p.f, key("y"))) + ")" + details;
};
for (const id of ["x", "y", "area", "order", "query", "focus", "only"]) $(id).oninput = update;
$("prev").onclick = () => {
  page--;
  rows();
};
$("next").onclick = () => {
  page++;
  rows();
};
$("clear").onclick = () => {
  pinned = [];
  compare();
  rows();
  plot();
};
function signedDiff(delta) {
  if (delta === null || delta === undefined || !Number.isFinite(delta)) return "";
  if (delta === 0) return "±0";
  const abs = Math.abs(delta);
  let text = val(abs);
  if (text === "0") {
    text = abs >= 1e-6 ? Number(abs.toPrecision(2)).toString() : abs.toExponential(1);
  }
  return (delta > 0 ? "+" : "−") + text;
}
function deltaTag(delta, suffix = "") {
  if (delta === null || delta === undefined || !Number.isFinite(delta)) return null;
  const tag = el("span", signedDiff(delta) + suffix);
  tag.className = "delta " + (delta > 0 ? "up" : delta < 0 ? "down" : "flat");
  return tag;
}
function sectionOf(m) {
  return viewByKey.get(m.Key)?.Section || m.Group || "指標";
}
function maxFunctionOf(metricKey) {
  let best = null,
    bestVal = -1;
  for (const f of all) {
    const v = f.Values[metricKey];
    if (v > bestVal) {
      bestVal = v;
      best = f;
    }
  }
  return bestVal > 0 ? best : null;
}
function baselineMetricDelta(metricKey) {
  if (!baseline || !baseline.Summary || !Object.hasOwn(baseline.Summary, metricKey)) return null;
  const cur = report.Summary[metricKey],
    prev = baseline.Summary[metricKey];
  const curP = audit.Profiles[metricKey],
    prevP = baseline.Profiles && Object.hasOwn(baseline.Profiles, metricKey) ? baseline.Profiles[metricKey] : null;
  const curRate = all.length ? (100 * curP.NonZero) / all.length : 0;
  const prevRate = prevP && baseline.Functions > 0 ? (100 * prevP.NonZero) / baseline.Functions : null;
  return {
    median: cur.Median - prev.Median,
    p90: cur.P90 - prev.P90,
    max: cur.Max - prev.Max,
    rate: prevRate !== null ? curRate - prevRate : null,
  };
}
function hasBaselineChange(d) {
  if (!d) return false;
  return d.median !== 0 || d.p90 !== 0 || d.max !== 0 || (d.rate !== null && Math.abs(d.rate) > 1e-9);
}
function populateOverview() {
  const hasBase = !!(baseline && baseline.Summary);
  if (hasBase) {
    const fileDiff = report.Files - baseline.Files,
      fnDiff = all.length - baseline.Functions;
    const badge = $("overview-baseline");
    badge.hidden = false;
    badge.textContent =
      "前回比: " +
      (baseline.Label || "前回") +
      " → " +
      (report.Label || "今回") +
      "（ファイル " +
      signedDiff(fileDiff) +
      " · 関数 " +
      signedDiff(fnDiff) +
      "）";
    $("overview-changed-label").hidden = false;
    $("overview-sort").querySelector('option[value="diff"]').hidden = false;
  }

  // 主要指標カード（Rank 優先、最大 6 件）
  const ranked = metrics
    .map((m, idx) => ({ m, idx, rank: viewByKey.get(m.Key)?.Rank || 0 }))
    .sort((a, b) => {
      if (a.rank > 0 && b.rank > 0) return a.rank - b.rank;
      if (a.rank > 0) return -1;
      if (b.rank > 0) return 1;
      return a.idx - b.idx;
    })
    .slice(0, 6);
  $("overview-cards").replaceChildren();
  for (const { m } of ranked) {
    const s = report.Summary[m.Key],
      p = audit.Profiles[m.Key],
      d = baselineMetricDelta(m.Key),
      topFn = maxFunctionOf(m.Key);
    const card = el("article", "");
    card.className = "overview-card";
    const head = el("div", "");
    head.className = "card-head";
    head.append(
      button(m.ID + " " + m.Label, () => explore(m.Key, reference(m.Key))),
      el("small", m.Unit),
    );
    const nums = el("div", "");
    nums.className = "card-nums";
    const p90El = el("span", "");
    p90El.append(el("small", "P90 "), el("strong", val(s.P90)));
    if (d) {
      const t = deltaTag(d.p90);
      if (t) p90El.append(t);
    }
    const maxEl = el("span", "");
    maxEl.append(el("small", "最大 "), el("b", val(s.Max)));
    if (d) {
      const t = deltaTag(d.max);
      if (t) maxEl.append(t);
    }
    const medEl = el("span", "");
    medEl.append(el("small", "中央値 " + val(s.Median)));
    nums.append(p90El, maxEl, medEl);
    const rate = Math.round((100 * p.NonZero) / all.length);
    const top = el("div", "");
    top.className = "card-top";
    top.append(el("span", "非ゼロ " + p.NonZero + "/" + all.length + " (" + rate + "%)"));
    if (topFn) {
      top.append(
        el("span", " · 最大: "),
        button(topFn.Name, () => {
          select(topFn);
          $("compare").scrollIntoView();
        }),
      );
    }
    card.append(head, nums, top);
    $("overview-cards").append(card);
  }

  // グループ選択肢
  const groups = [...new Set(metrics.map(sectionOf))];
  $("overview-group").replaceChildren(new Option("すべて (" + metrics.length + ")", ""));
  for (const g of groups) {
    const count = metrics.filter((m) => sectionOf(m) === g).length;
    $("overview-group").add(new Option(g + " (" + count + ")", g));
  }

  // ディレクトリ別概況
  const areaMap = new Map();
  for (const f of all) {
    const a = areaOf(f.File);
    if (!areaMap.has(a)) areaMap.set(a, { files: new Set(), fns: [] });
    const entry = areaMap.get(a);
    entry.files.add(f.File);
    entry.fns.push(f);
  }
  const repMetrics = ranked.slice(0, 2).map((r) => r.m);
  const headRow = $("overview-areas-head");
  headRow.replaceChildren(el("th", "対象"), el("th", "ファイル"), el("th", "関数"));
  for (const rm of repMetrics) headRow.append(el("th", rm.Label + "（P90 / 最大）"));
  const areaBody = $("overview-areas");
  areaBody.replaceChildren();
  const sortedAreas = [...areaMap.entries()].sort((a, b) => b[1].fns.length - a[1].fns.length);
  $("overview-areas-wrap").hidden = sortedAreas.length <= 1;
  for (const [areaName, info] of sortedAreas) {
    const tr = el("tr", "");
    const tdName = el("td", "");
    tdName.append(
      button(areaName === "." ? "直下" : areaName, () => {
        $("area").value = areaName;
        update();
        $("settings").scrollIntoView();
      }),
    );
    tr.append(tdName, el("td", String(info.files.size)), el("td", String(info.fns.length)));
    for (const rm of repMetrics) {
      const vals = info.fns.map((f) => f.Values[rm.Key]).sort((a, b) => a - b);
      const p90 = metricStatistics.p90.reduce(vals);
      const mx = vals[vals.length - 1];
      tr.append(el("td", val(p90) + " / " + val(mx)));
    }
    areaBody.append(tr);
  }

  renderOverviewTable();
}

function renderOverviewTable() {
  const group = $("overview-group").value,
    q = $("overview-query").value.trim().toLowerCase(),
    sortBy = $("overview-sort").value,
    onlyChanged = $("overview-changed").checked;
  let list = metrics.map((m, idx) => {
    const s = report.Summary[m.Key],
      p = audit.Profiles[m.Key],
      d = baselineMetricDelta(m.Key);
    return { m, idx, s, p, d, sec: sectionOf(m) };
  });
  if (group) list = list.filter((item) => item.sec === group);
  if (q) {
    list = list.filter((item) =>
      (item.m.ID + " " + item.m.Label + " " + item.m.Definition + " " + item.sec)
        .toLowerCase()
        .includes(q),
    );
  }
  if (onlyChanged) list = list.filter((item) => hasBaselineChange(item.d));
  if (sortBy === "nonzero") {
    list.sort((a, b) => b.p.NonZero - a.p.NonZero || a.idx - b.idx);
  } else if (sortBy === "distinct") {
    list.sort((a, b) => b.p.Distinct - a.p.Distinct || a.idx - b.idx);
  } else if (sortBy === "diff") {
    const mag = (d) =>
      d ? Math.max(Math.abs(d.max), Math.abs(d.p90), Math.abs(d.median), Math.abs(d.rate || 0)) : -1;
    list.sort((a, b) => mag(b.d) - mag(a.d) || a.idx - b.idx);
  }

  $("overview-count").textContent = list.length + " / " + metrics.length + " 指標を表示";
  const body = $("overview-table");
  body.replaceChildren();
  for (const { m, s, p, d, sec } of list) {
    const tr = el("tr", "");
    const tdName = el("td", "");
    tdName.append(
      button(m.ID + " " + m.Label, () => explore(m.Key, reference(m.Key))),
      el("small", sec + " · " + m.Unit + (m.Definition ? " — " + m.Definition : "")),
    );

    const ratePct = (100 * p.NonZero) / all.length;
    const tdRate = el("td", "");
    tdRate.className = "rate-cell";
    const rateText = el("span", p.NonZero + "/" + all.length + " (" + Math.round(ratePct) + "%)");
    tdRate.append(rateText);
    if (d && d.rate !== null) {
      const t = deltaTag(Math.abs(d.rate) <= 1e-9 ? 0 : d.rate, "pt");
      if (t) tdRate.append(t);
    }
    const track = el("span", ""),
      fill = el("span", "");
    track.className = "rate-track";
    fill.className = "rate-fill";
    fill.style.width = ratePct.toFixed(1) + "%";
    track.append(fill);
    tdRate.append(track);

    const numCell = (v, delta) => {
      const td = el("td", val(v));
      if (delta !== null && delta !== undefined) {
        const t = deltaTag(delta);
        if (t) td.append(t);
      }
      return td;
    };

    const tdTop = el("td", "");
    const topFn = maxFunctionOf(m.Key);
    if (topFn) {
      tdTop.append(
        button(topFn.Name, () => {
          select(topFn);
          $("compare").scrollIntoView();
        }),
        el("small", topFn.File + ":" + topFn.Line),
      );
    } else {
      tdTop.textContent = "—";
    }

    tr.append(
      tdName,
      tdRate,
      numCell(s.Median, d?.median),
      numCell(s.P90, d?.p90),
      numCell(s.Max, d?.max),
      tdTop,
    );
    body.append(tr);
  }
}

for (const id of ["overview-group", "overview-query", "overview-sort", "overview-changed"]) {
  $(id).oninput = renderOverviewTable;
}

if (all.length) {
  window.onresize = plot;
  populateOverview();
  populateAudit();
  compare();
  update();
}
