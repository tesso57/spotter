const readTrendReport = (() => {
  const positive = (n) => Number.isSafeInteger(n) && n > 0;
  const text = (v) => typeof v === "string" && !!v.length;
  const assert = (valid, message) => {
    if (!valid) throw Error(message);
  };
  const isIndex = (n, length) => Number.isInteger(n) && n >= 0 && n < length;
  const validSites = (sites) =>
    Array.isArray(sites) &&
    sites.length > 0 &&
    sites.every((s) => s && positive(s.Line) && text(s.Name));
  const copySites = (sites) => sites.map(({ Line, Name }) => ({ Line, Name }));
  function indexColumns(saved, omitted = []) {
    assert(Array.isArray(saved), "指標の定義がありません。");
    const byKey = new Map();
    for (const m of saved) {
      assert(text(m?.Key) && text(m.ID) && text(m.Unit), "指標の定義がありません。");
      assert(!byKey.has(m.Key), "指標のキーが重複しています。");
      byKey.set(m.Key, { Key: m.Key, ID: m.ID, Unit: m.Unit, present: true });
    }
    assert(Array.isArray(omitted), "除外した指標の一覧が不正です。");
    for (const key of omitted) {
      assert(text(key) && !byKey.has(key), "除外した指標が重複または不正です。");
      byKey.set(key, { Key: key, ID: key, present: false });
    }
    return byKey;
  }

  function metricColumns(raw, { Metrics, AdditionalKeys = [], Hidden = [], Projected = false }) {
    const byKey = indexColumns(raw.Metrics, raw.Omitted);
    const extra = new Set(AdditionalKeys);
    function take({ Key, ID, Unit }, optional) {
      const declared = byKey.get(Key);
      byKey.delete(Key);
      if ((!declared && optional) || declared?.present === false) return { Key, ID, present: false };
      assert(declared?.ID === ID && declared.Unit === Unit, ID + " のキーか単位が異なります。");
      return declared;
    }
    const visible = Metrics.map((m) => take(m, extra.has(m.Key)));
    const hidden = Hidden.map((m) => take(m, true));
    for (const other of byKey.values()) {
      assert(!other.present || Projected, "未対応の指標が含まれます。");
      hidden.push(other);
    }
    const missing = visible.filter((c) => !c.present).map((c) => c.Key);
    return { visible, hidden, missing };
  }

  function readValue({ Key, ID, present }, values, number) {
    if (!present) {
      assert(!Object.hasOwn(values ?? {}, Key), "定義のない指標 " + ID + " の値があります。");
      return null;
    }
    const v = values?.[Key];
    assert(Number.isFinite(v) && v >= 0, "関数 " + number + " の " + ID + " が不正です。");
    return v;
  }

  function readRow({ File, Line, Name, Values }, number, plan) {
    assert(text(File) && text(Name) && positive(Line), "関数 " + number + " の位置が不正です。");
    const V = plan.visible.map((c) => readValue(c, Values, number));
    for (const c of plan.hidden) readValue(c, Values, number);
    return { File, Name, Line, V };
  }

  function copyFinding(item, mode, length) {
    const { Kind, File, Line, Name, Sites, Target, TargetSites } = item;
    assert(text(File) && text(Name) && positive(Line), "追加分析の記録が不正です。");
    const v = { Kind, File, Line, Name };
    if (mode === "sites" || mode === "linked") {
      assert(validSites(Sites), "入出力の位置が不正です。");
      v.Sites = copySites(Sites);
    }
    if (mode === "linked") {
      assert(
        Sites.length === 1 && isIndex(Target, length) && validSites(TargetSites),
        "実装候補の参照先が不正です。",
      );
      v.Target = Target;
      v.TargetSites = copySites(TargetSites);
    }
    return v;
  }

  function copyPackage({ Dir, Name, Files, TestFiles, Layer, HasModule }) {
    assert(
      text(Dir) &&
        text(Name) &&
        positive(Files) &&
        Number.isSafeInteger(TestFiles) &&
        TestFiles >= 0 &&
        TestFiles <= Files &&
        typeof Layer === "string" &&
        typeof HasModule === "boolean",
      "パッケージの情報が不正です。",
    );
    return { Dir, Name, Files, TestFiles, Layer, HasModule };
  }

  function loadReview(raw, { Topics, MinTokens }, length) {
    assert(
      raw &&
        Array.isArray(raw.Findings) &&
        Array.isArray(raw.Matches) &&
        Array.isArray(raw.NotChecked) &&
        Array.isArray(raw.Packages) &&
        raw.Packages.length,
      "追加分析が不完全です。",
    );
    assert(raw.MinTokens === MinTokens, "部分一致の最小字句数が異なります。");
    const rules = new Map(Topics.map((t) => [t.Key, t]));
    const declared = new Set();
    for (const { Key } of raw.Topics ?? []) {
      assert(rules.has(Key) && !declared.has(Key), "観点の定義が不明または重複しています。");
      declared.add(Key);
    }
    const skip = new Set(raw.NotChecked);
    assert(skip.size === raw.NotChecked.length, "対象外の観点が重複しています。");
    for (const t of Topics) if ((raw.Topics != null || t.Added) && !declared.has(t.Key)) skip.add(t.Key);
    for (const k of skip) assert(rules.has(k), "対象外の観点が不正です。");
    return {
      MinTokens,
      NotChecked: [...skip],
      Packages: raw.Packages.map(copyPackage),
      Matches: raw.Matches.map(({ A, B, Mutual }) => {
        assert(
          isIndex(A, length) && isIndex(B, length) && A < B && typeof Mutual === "boolean",
          "部分一致の参照先が不正です。",
        );
        return { A, B, Mutual };
      }),
      Findings: raw.Findings.map((item) => {
        const rule = rules.get(item.Kind);
        assert(rule && !skip.has(item.Kind), "追加分析の観点が不正です。");
        return copyFinding(item, rule.Mode, length);
      }),
    };
  }

  function loadReport(raw, name, schema) {
    assert(raw && typeof raw === "object" && Array.isArray(raw.Functions), "指標の JSON を指定してください。");
    const version = raw.Version === undefined ? (raw.Review ? 3 : 2) : raw.Version;
    const includeTests = raw.IncludeTests === undefined ? false : raw.IncludeTests;
    const files =
      raw.Files === undefined
        ? new Set(raw.Functions.map((f) => f?.File).filter((f) => text(f))).size
        : raw.Files;
    const schemaByKey = new Map((schema?.Metrics || []).map((m) => [m.Key, m]));
    let metrics = raw.Metrics;
    if (metrics === undefined && Array.isArray(schema?.Metrics)) {
      metrics = schema.Metrics;
    } else if (Array.isArray(metrics)) {
      metrics = metrics.map((m) => {
        if (!m || typeof m !== "object") return m;
        const base = schemaByKey.get(m.Key);
        if (!base) return m;
        return {
          ...m,
          ID: m.ID === undefined ? base.ID : m.ID,
          Unit: m.Unit === undefined ? base.Unit : m.Unit,
        };
      });
    }
    assert(
      [1, 2, 3].includes(version) && typeof includeTests === "boolean" && positive(files),
      "指標の JSON を指定してください。",
    );
    const plan = metricColumns({ ...raw, Metrics: metrics }, schema);
    const Rows = raw.Functions.map((entry, i) => readRow(entry, i + 1, plan));
    if (version < 3) assert(!raw.Review && Rows.length, "計測した関数がありません。");
    return {
      Label: (typeof raw.Label === "string" && raw.Label.trim()) || name,
      Date: "",
      Commit: "",
      IncludeTests: includeTests,
      Version: version,
      Files: files,
      Rows,
      Missing: plan.missing,
      Review: version === 3 ? loadReview(raw.Review, schema, Rows.length) : null,
    };
  }

  return loadReport;
})();
if (typeof module !== "undefined") module.exports = readTrendReport;
