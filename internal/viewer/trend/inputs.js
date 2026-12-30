let draft = [],
  replaceFiles = false,
  busy = false,
  editID = 0;
function showSources() {
  const list = $("sources");
  list.replaceChildren();
  for (const [i, f] of draft.entries()) {
    const row = dom("li", undefined, "spread"),
      info = dom("div");
    info.append(
      dom("b", frameName(f, i)),
      dom(
        "small",
        [
          f.Commit?.slice(0, 10),
          fmt(f.Rows.length) + " 関数",
          f.IncludeTests ? "テストあり" : "テストなし",
          f.Review ? "追加分析あり" : "",
        ]
          .filter(Boolean)
          .join("　"),
      ),
    );
    const actions = dom("div", undefined, "actions");
    for (const [title, offset] of [
      ["↑", -1],
      ["↓", 1],
      ["削除", 0],
    ]) {
      const move = button(title, () => {
        if (!offset) draft.splice(i, 1);
        else [draft[i + offset], draft[i]] = [draft[i], draft[i + offset]];
        showSources();
        const next = list.children[Math.min(draft.length - 1, i + offset)];
        next?.querySelector("button:not(:disabled)")?.focus();
      });
      move.setAttribute(
        "aria-label",
        f.Label + "を" + (offset < 0 ? "上へ" : offset > 0 ? "下へ" : "削除"),
      );
      move.disabled = busy || i + offset < 0 || i + offset >= draft.length;
      actions.append(move);
    }
    row.append(info, actions);
    list.append(row);
  }
  $("append").disabled = $("replace").disabled = busy;
  $("apply").disabled = busy || !draft.length;
}
function manage() {
  editID++;
  draft = frames.slice();
  $("upload-status").textContent = "";
  showSources();
  $("files").showModal();
  $("files").scrollTop = 0;
}
function chooseFiles(replace) {
  replaceFiles = replace;
  $("pick").value = "";
  $("pick").click();
}
async function addFiles(files, replace) {
  if (busy || !files.length) return;
  const edit = editID;
  busy = true;
  const status = $("upload-status");
  status.textContent = "読み込んでいます…";
  showSources();
  let name = "";
  try {
    const next = replace ? [] : draft.slice();
    for (const file of files) {
      name = file.name;
      const frame = M.loadReport(JSON.parse((await file.text()).replace(/^\uFEFF/, "")), name, source);
      if (edit !== editID) return;
      if (next.length && frame.IncludeTests !== next[0].IncludeTests)
        throw Error("テストを含める条件が異なります。");
      next.push(frame);
    }
    draft = next;
    status.textContent = draft.length < 2 ? "比較するファイルをもう一つ追加してください。" : "";
  } catch (error) {
    if (edit === editID)
      status.textContent =
        name +
        "　" +
        (error instanceof SyntaxError || error instanceof TypeError
          ? "JSON の形式を確認してください。"
          : error.message) +
        " 今回の読み込みは反映していません。";
  } finally {
    if (edit === editID) {
      busy = false;
      showSources();
    }
  }
}
$("files").onclose = () => {
  editID++;
  busy = false;
  draft = [];
};
$("manage").onclick = manage;
$("start-open").onclick = () => {
  manage();
  chooseFiles(false);
};
$("append").onclick = () => chooseFiles(false);
$("replace").onclick = () => chooseFiles(true);
$("pick").onchange = (e) => addFiles(Array.from(e.target.files), replaceFiles);
document.addEventListener("dragover", (e) => e.preventDefault());
document.addEventListener("drop", (e) => {
  e.preventDefault();
  if ($("detail").open || busy || !e.dataTransfer.files.length) return;
  if (!$("files").open) manage();
  addFiles(Array.from(e.dataTransfer.files), false);
});
$("apply").onclick = () => {
  const next = draft.slice();
  const unchanged = next.length === frames.length && next.every((f, i) => f === frames[i]);
  if (!unchanged) loadSeries(next, "選択した計測データ", []);
  $("files").close();
};
for (const el of document.querySelectorAll("[data-dismiss]"))
  el.onclick = () => $(el.dataset.dismiss).close();
$("detail").onclose = () => {
  selected = null;
};
$("download").onclick = exportSeries;
$("reset").onclick = reset;
$("area").onchange = (e) => {
  state.area = e.target.value;
  refresh();
};
$("metric").onchange = (e) => {
  state.metric = e.target.value;
  refresh();
};
$("fixed").onchange = (e) => {
  state.common = e.target.checked;
  refresh();
};
$("zero").onchange = drawMain;
$("overlay").onchange = () => {
  renderMain();
  drawMain();
};
for (const key of ["from", "to"]) $(key).onchange = (e) => setEndpoint(key, Number(e.target.value));
for (const [key, stat] of Object.entries(statistics)) {
  const item = dom("button", stat.label);
  item.dataset.stat = key;
  $("stats").append(item);
}
for (const btn of $("stats").children)
  btn.onclick = () => {
    state.stat = btn.dataset.stat;
    refresh();
  };
$("filter").oninput = (e) => {
  state.search = e.target.value;
  state.page = 0;
  renderChanges();
};
$("previous").onclick = () => {
  state.page--;
  renderChanges();
};
$("next").onclick = () => {
  state.page++;
  renderChanges();
};
$("save-page").onclick = () => {
  const root = templateRoot.cloneNode(true);
  root.querySelector("title").textContent = document.title;
  const { from, to, metric, stat, area, common } = state;
  const Settings = {
    from,
    to,
    metric,
    stat,
    area,
    common,
    zero: $("zero").checked,
    overlay: $("overlay").checked,
  };
  const payload = JSON.stringify({ ...source, Frames: frames, Settings }).replaceAll("<", "\\u003c");
  root.querySelector("#data").textContent = payload;
  downloadFile("spotter-trend.html", "text/html", "<!doctype html>\n" + root.outerHTML);
};
loadSeries(source.Frames, source.Title, source.Skipped);
source.Frames = [];
if (frames.length && source.Settings) {
  const { from, to, metric, stat, area, common, zero, overlay: show } = source.Settings;
  if (
    Number.isInteger(from) &&
    Number.isInteger(to) &&
    from >= 0 &&
    from <= to &&
    to < frames.length &&
    metrics.some((m) => m.Key === metric) &&
    Object.hasOwn(statistics, stat) &&
    (!area || data.areas.includes(area))
  ) {
    Object.assign(state, { from, to, metric, stat, area, common });
    $("zero").checked = zero;
    $("overlay").checked = show;
    refresh();
  }
}
const resize = new ResizeObserver(() => {
  drawMain();
  drawDetail();
});
resize.observe($("plot"));
resize.observe($("detail-plot"));
