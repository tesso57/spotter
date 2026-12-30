const trendModel = (() => {
  const areaOf = (name) => (name.includes("/") ? name.slice(0, name.indexOf("/")) : ".");
  const parent = (name) => (name.includes("/") ? name.slice(0, name.lastIndexOf("/")) : ".");
  const identity = (row) => JSON.stringify([row.File, row.Name]);
  const matchesArea = (name, area) => !area || areaOf(name) === area;
  const loadReport = typeof module === "undefined" ? readTrendReport : require("./load.js");

  function definitions({ Metrics, Topics, Views = [], Pairs = [] }, hasReview) {
    const cards = new Map(Views.map((view) => [view.Key, view]));
    const all = Metrics.map((m, column) => {
      const view = cards.get(m.Key);
      return { ...m, column, section: view?.Section ?? m.Group, Rank: view?.Rank, Chart: view?.Chart };
    });
    if (hasReview) {
      for (const t of Topics) all.push({ ...t, Label: t.Title, Definition: t.Hint, review: true });
      for (const pair of Pairs) all.push({ ...pair, review: true, pair: true });
    }
    return all;
  }

  function availableMetrics(schema, frames) {
    const all = definitions(
      schema,
      frames.some((f) => f.Review),
    );
    const available = all.filter((m) => m.review || frames.some((f) => !f.Missing?.includes(m.Key)));
    return available.some((m) => !m.review) ? available : all;
  }
  function initialMetric(metrics, frames) {
    if (!frames.some((f) => f.Rows.length)) {
      const fallback = metrics.find((m) => m.review && m.Preferred);
      if (fallback) return fallback.Key;
    }
    const numeric = metrics.filter((m) => !m.review);
    const first = numeric.filter((m) => m.Rank > 0).sort((a, b) => a.Rank - b.Rank)[0];
    return (first ?? numeric[0] ?? metrics[0]).Key;
  }

  function indexFrames(frames) {
    const areas = new Set();
    const tests = frames[0]?.IncludeTests;
    const series = frames.map((frame) => {
      if (frame.IncludeTests !== tests) throw Error("テストを含める条件をそろえてください。");
      const rows = new Map();
      for (const row of frame.Rows) {
        areas.add(areaOf(row.File));
        const id = identity(row);
        if (!rows.has(id)) rows.set(id, []);
        rows.get(id).push(row);
      }
      for (const p of frame.Review?.Packages || []) areas.add(areaOf(p.Dir + "/"));
      return { frame, rows };
    });
    // 同名の init などを位置の近さで結び付けない。
    const shared = new Set(series[0]?.rows.keys());
    for (const { rows } of series) {
      for (const id of shared) if (rows.get(id)?.length !== 1) shared.delete(id);
    }
    return { series, shared, areas: [...areas].sort(), tests };
  }

  const statistics = typeof module === "undefined" ? metricStatistics : require("../statistics.js");
  function aggregate(values, key) {
    if (!values.length) return null;
    const stat = statistics[key];
    return stat.reduce(stat.sorted ? values.slice().sort((a, b) => a - b) : values);
  }

  function differenceUnit(unit, override) {
    return override ?? (unit === "%" || unit === "％" ? "pt" : unit);
  }

  function applicable(frame, metric, area) {
    const review = frame.Review;
    if (!review || review.NotChecked.includes(metric.Key)) return false;
    const pkgs = (review.Packages || []).filter((p) => matchesArea(p.Dir + "/", area));
    const inner = (p) => p.Layer === "Domain" || p.Layer === "Usecase";
    switch (metric.Scope) {
      case "boundary":
        return pkgs.some((p) => inner(p) && p.HasModule && p.Files > (p.TestFiles || 0));
      case "domain":
        return pkgs.some((p) => p.Layer === "Domain");
      case "inner":
        return pkgs.some(inner);
      case "declaration":
        return !!pkgs.length;
      default:
        return frame.Rows.some((f) => matchesArea(f.File, area));
    }
  }

  const position = (f) => f.File.split("/").pop() + ":" + f.Line + "　" + f.Name;
  function reviewGroups(frame, metric, area) {
    if (!applicable(frame, metric, area)) return null;
    const groups = new Map();
    const add = (key, entry) => {
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(entry);
    };
    if (metric.pair) {
      for (const p of frame.Review.Matches) {
        if (metric.MutualOnly && !p.Mutual) continue;
        const a = frame.Rows[p.A],
          b = frame.Rows[p.B];
        if (matchesArea(a.File, area)) add(parent(a.File), position(a) + " ↔ " + position(b));
      }
    } else {
      for (const item of frame.Review.Findings) {
        if (item.Kind !== metric.Key || !matchesArea(item.File, area)) continue;
        if (metric.Mode === "sites") {
          for (const s of item.Sites) add(item.File, s.Line + "行　" + s.Name);
        } else if (metric.Mode === "linked") {
          const call = item.Sites[0],
            target = frame.Rows[item.Target];
          const sites = item.TargetSites.map((s) => s.Line + "行 " + s.Name).join("、");
          add(
            item.File,
            call.Line +
              "行　" +
              call.Name +
              " ／ 実装候補 " +
              target.File +
              ":" +
              target.Line +
              " " +
              target.Name +
              "（" +
              sites +
              "）",
          );
        } else add(item.File, item.Line + "行　" + item.Name);
      }
    }
    return groups;
  }

  function measure(data, metric, { area, common, stat }) {
    return data.series.map(({ frame, rows }) => {
      if (metric.review) {
        const groups = reviewGroups(frame, metric, area);
        const value =
          groups === null ? null : [...groups.values()].reduce((n, items) => n + items.length, 0);
        return { value, groups, n: groups?.size ?? null };
      }
      if (frame.Missing?.includes(metric.Key)) {
        return { value: null, groups: null, n: null };
      }
      const subset = frame.Rows.filter(
        (r) => matchesArea(r.File, area) && (!common || data.shared.has(identity(r))),
      );
      const values = subset.map((r) => r.V[metric.column]);
      return { value: aggregate(values, stat), n: values.length, groups: rows };
    });
  }

  function comparison(points, metric, from, to, { area, common }, data) {
    const left = points[from].groups,
      right = points[to].groups;
    if (!left || !right) return [];
    const rows = [];
    for (const id of new Set([...left.keys(), ...right.keys()])) {
      const a = left.get(id) || [],
        b = right.get(id) || [];
      const source = a[0] || b[0];
      if (!metric.review && (!matchesArea(source.File, area) || (common && !data.shared.has(id))))
        continue;
      const ambiguous = !metric.review && (a.length > 1 || b.length > 1);
      const number = (items) =>
        metric.review ? items.length : items.length === 1 ? items[0].V[metric.column] : null;
      const before = number(a),
        after = number(b);
      const delta = before === null || after === null ? null : after - before;
      const state = ambiguous
        ? "ambiguous"
        : before === null
          ? "new"
          : after === null
            ? "gone"
            : delta > 0
              ? "up"
              : delta < 0
                ? "down"
                : "same";
      rows.push({
        id,
        file: metric.review ? id : source.File,
        name: metric.review ? id : source.Name,
        a,
        b,
        before,
        after,
        delta,
        state,
      });
    }
    return rows.sort(
      (x, y) =>
        Math.abs(y.delta || 0) - Math.abs(x.delta || 0) ||
        x.name.localeCompare(y.name, "ja") ||
        x.file.localeCompare(y.file, "ja"),
    );
  }
  function individual(points, id, metric) {
    return points.map(({ groups }) => {
      const rows = groups?.get(id) || [];
      if (metric.review) return groups === null ? null : rows.length;
      return rows.length === 1 ? rows[0].V[metric.column] : null;
    });
  }

  function csv(rows) {
    const cell = (v) => {
      if (v === null || v === undefined) return "";
      if (typeof v === "number") return String(v);
      const s = String(v);
      return '"' + (/^\s*[=@+\-]/.test(s) ? "'" : "") + s.replaceAll('"', '""') + '"';
    };
    return "\ufeff" + rows.map((row) => row.map(cell).join(",")).join("\r\n") + "\r\n";
  }
  return {
    statistics,
    aggregate,
    differenceUnit,
    areaOf,
    loadReport,
    definitions,
    availableMetrics,
    initialMetric,
    indexFrames,
    measure,
    comparison,
    individual,
    csv,
  };
})();
if (typeof module !== "undefined") module.exports = trendModel;
