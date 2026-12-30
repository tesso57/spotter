function reviewPanel(data) {
  const topics = new Map(data.Topics.map((t) => [t.Key, t]));
  const total = (kind) => data.Findings.filter((f) => f.Kind === kind).length;
  const list = $("review-list"),
    kind = $("review-kind");
  const modules = data.Packages.filter((p) => p.HasModule).length;
  const minimum = data.MinTokens;
  const pattern = (p) => p.Exact.Tokens < minimum;
  const size = 4;
  const tabs = [
    ["pairs", "関数間の一致", data.Matches.length],
    ["findings", "呼び出し・宣言", data.Findings.length],
    ["packages", "パッケージ", data.Packages.length],
  ];
  const initial = data.Matches.length ? "pairs" : data.Findings.length ? "findings" : "packages";
  const hasMutual = data.Matches.some((m) => m.Mutual);
  $("review-mutual").checked = hasMutual;
  $("review-mutual").disabled = !hasMutual;
  let active = initial,
    offset = 0;
  const matches = (text) => text.toLowerCase().includes($("review-query").value.trim().toLowerCase());
  const lines = ({ Start, End }) => (Start === End ? Start : Start + "–" + End) + " 行";
  const uses = (entries) => (entries || []).map((s) => s.Name + "（" + s.Line + "行）").join("、");
  const available = (k) => !data.NotChecked.includes(k);
  const describe = (key) => topics.get(key).Hint;
  const where = (fn) => fn.File + ":" + fn.Line;
  for (const [id, text, n] of tabs) {
    const tab = button(text + " · " + n, () => {
      active = id;
      refresh();
    });
    tab.id = "view-" + id;
    $("review-modes").append(tab);
  }
  kind.add(new Option("すべての観点", ""));
  for (const { Key, Title } of data.Topics) {
    const option = new Option(Title + " · " + (available(Key) ? total(Key) : "対象外"), Key);
    option.disabled = !available(Key);
    kind.add(option);
  }

  function compareButton(...ids) {
    return button(ids.length === 2 ? "A / B を比較" : report.Metrics.length + "指標を見る", () => {
      pinned = ids.map((id) => all[id]);
      compare();
      rows();
      plot();
      $("compare").scrollIntoView();
      $("clear").focus({ preventScroll: true });
    });
  }
  function locationBlock(fn, letter, detail) {
    const div = el("div", "");
    div.className = "place";
    div.append(el("b", letter + "　" + fn.Name), el("small", where(fn)), el("p", detail));
    return div;
  }
  function cardTop(parent, tag, title) {
    const row = el("div", ""),
      box = el("div", ""),
      pill = el("span", tag);
    row.className = "row";
    pill.className = "pill";
    box.append(pill, el("b", title));
    row.append(box);
    parent.append(row);
    return row;
  }
  function pairCard(p) {
    const card = el("article", ""),
      places = el("div", "");
    const same = p.Exact.Tokens === p.SizeA && p.SizeA === p.SizeB;
    const title = "元の字句 " + p.Exact.Tokens + "　識別子を同一視 " + p.Pattern.Tokens;
    const tag = same ? "本体全体" : pattern(p) ? "構造の一致" : "字句の一致";
    cardTop(card, tag, title + (p.Mutual ? "　· 互いに最長" : "")).append(compareButton(p.A, p.B));
    places.className = "paired";
    for (const side of ["A", "B"]) {
      const fn = all[p[side]];
      places.append(
        locationBlock(
          fn,
          side,
          "元の字句 " +
            lines(p.Exact[side]) +
            " ／ 同一視 " +
            lines(p.Pattern[side]) +
            " · 本体 " +
            p["Size" + side] +
            " 字句",
        ),
      );
    }
    card.append(places);
    return card;
  }
  function findingCard(f) {
    const card = el("article", ""),
      top = cardTop(card, topics.get(f.Kind).Title, f.Name);
    if (f.Function !== undefined) {
      top.append(
        f.Target !== undefined ? compareButton(f.Function, f.Target) : compareButton(f.Function),
      );
    }
    card.append(el("small", f.File + " · " + lines({ Start: f.Line, End: f.End })));
    if (f.Sites?.length) {
      const s = el("p", uses(f.Sites));
      s.className = "sites";
      if (f.Sites.length > 5) {
        const more = el("details", "");
        more.append(el("summary", f.Sites.length + " 件の内訳"), s);
        card.append(more);
      } else card.append(s);
    }
    if (f.Target !== undefined) {
      card.append(locationBlock(all[f.Target], "候補", uses(f.TargetSites)));
    }
    if (!kind.value) card.append(el("small", describe(f.Kind)));
    return card;
  }
  function packageTable(items) {
    const table = el("table", ""),
      head = el("tr", ""),
      wrap = el("div", "");
    for (const name of [
      "ディレクトリ / パッケージ",
      "層",
      "ファイル",
      "関数",
      "依存先",
      "うち同一モジュール",
      "参照元",
    ])
      head.append(el("th", name));
    table.append(head);
    for (const p of items) {
      const row = el("tr", ""),
        name = el("td", p.Dir);
      name.append(el("small", p.Name));
      row.append(name);
      for (const value of [
        p.Layer || "—",
        p.Files,
        p.Functions,
        p.Imports,
        p.HasModule ? p.LocalImports : "—",
        p.Dependents ?? "—",
      ])
        row.append(el("td", value));
      table.append(row);
    }
    wrap.className = "scroll";
    wrap.append(table);
    list.append(wrap);
  }
  function refresh(reset = true) {
    if (reset) offset = 0;
    const pairs = active === "pairs",
      findings = active === "findings";
    for (const [id] of tabs) $("view-" + id).setAttribute("aria-pressed", String(active === id));
    $("review-kind-label").hidden = !findings;
    for (const id of ["review-mode-label", "review-mutual-label"]) $(id).hidden = !pairs;
    const hint = $("review-hint");
    let items;
    if (pairs) {
      const filter = $("review-mode").value;
      hint.textContent =
        "同じパッケージで " +
        minimum +
        " 字句以上が連続して一致した組です。元の字句で条件を満たす組はその長さで比べ、残りは識別子を同一視して比べます。互いに最長の組は、どちらにも同率の相手がいない組です。";
      items = data.Matches.filter(
        (p) =>
          (!$("review-mutual").checked || p.Mutual) &&
          (filter === "all" || filter === (pattern(p) ? "pattern" : "exact")) &&
          (matches(label(all[p.A])) || matches(label(all[p.B]))),
      );
      items.sort(
        (a, b) => (pattern(b) ? b.Pattern : b.Exact).Tokens - (pattern(a) ? a.Pattern : a.Exact).Tokens,
      );
    } else if (findings) {
      hint.textContent = kind.value
        ? describe(kind.value)
        : "該当する宣言と、その中で確認する行を示します。観点を切り替えると位置の意味を確認できます。";
      items = data.Findings.filter(
        (f) =>
          (!kind.value || f.Kind === kind.value) &&
          matches(
            [
              topics.get(f.Kind).Title,
              f.Name,
              f.File,
              uses(f.Sites),
              f.Target !== undefined ? label(all[f.Target]) : "",
              uses(f.TargetSites),
            ].join(" "),
          ),
      );
      const keys = [...topics.keys()];
      items.sort((a, b) => keys.indexOf(a.Kind) - keys.indexOf(b.Kind));
    } else {
      hint.textContent =
        "依存先は直接 import するパスの種類、参照元は入力内の同じモジュールから直接参照するパッケージ数です。— は層、モジュール、または参照先のパッケージを特定できない箇所です。";
      items = data.Packages.filter((p) => matches([p.Dir, p.Name, p.Layer].join(" ")));
      items.sort((a, b) => (b.Dependents ?? -1) - (a.Dependents ?? -1) || b.Imports - a.Imports);
    }
    const length = active === "packages" ? size * 3 : size,
      n = items.length;
    const chunk = items.slice(offset, offset + length);
    $("review-total").textContent = n
      ? offset + 1 + " – " + (offset + chunk.length) + " / " + n + (pairs ? " 組" : " 件")
      : "該当なし";
    $("review-prev").disabled = !offset;
    $("review-next").disabled = offset + length >= n;
    $("review-prev").onclick = () => {
      offset -= length;
      refresh(false);
    };
    $("review-next").onclick = () => {
      offset += length;
      refresh(false);
    };
    list.replaceChildren();
    if (!n)
      list.append(
        el(
          "p",
          pairs && $("review-mutual").checked
            ? "「互いに最長の組だけ」を外すと、同率や別の組も確認できます。"
            : "検索語や観点を変えてください。",
        ),
      );
    else if (active === "packages") packageTable(chunk);
    else list.append(...chunk.map(pairs ? pairCard : findingCard));
    $("review-note").textContent = pairs
      ? "識別子の同一視ではメソッド名やフィールド名の違いも消えます。処理の意図や共通化の必要性は両方の実装を読んで判断します。"
      : modules +
        " / " +
        data.Packages.length +
        " 単位でモジュール境界を確認。" +
        (data.SingleFile ? "単一ファイルのため参照なしの判定は対象外。" : "") +
        "型検査や呼び出し先の確定は行いません。";
  }
  for (const id of ["review-query", "review-kind", "review-mode", "review-mutual"])
    $(id).oninput = () => refresh();
  $("review-reset").onclick = () => {
    $("review-query").value = "";
    kind.value = "";
    $("review-mode").value = "all";
    $("review-mutual").checked = hasMutual;
    refresh();
  };
  refresh();
}
reviewPanel(report.Review);
