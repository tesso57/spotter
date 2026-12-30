function distribution(values) {
  if (!values.length) return [];
  const counts = new Map();
  for (const n of values) counts.set(n, (counts.get(n) || 0) + 1);
  const keys = [...counts.keys()].sort((a, b) => a - b);
  const max = keys.at(-1);
  const bins = new Map();
  for (const n of keys) {
    const bucket = keys.length <= 12 ? n : Math.min(11, Math.floor((n / max) * 12));
    if (!bins.has(bucket)) bins.set(bucket, { first: n, last: n, n: 0 });
    const bin = bins.get(bucket);
    bin.last = n;
    bin.n += counts.get(n);
  }

  const shown = [...bins.values()];
  const endpoints = [...new Set(shown.flatMap((bin) => [bin.first, bin.last]))];
  let format = String;
  for (const digits of [2, 4, 6, 9]) {
    const decimal = new Intl.NumberFormat("ja", {
      maximumFractionDigits: digits,
      roundingMode: "halfExpand",
    });
    const candidate = (value) =>
      value >= 1e6 || (value > 0 && value < 0.01)
        ? value.toExponential(digits)
        : decimal.format(value.toString());
    if (new Set(endpoints.map(candidate)).size === endpoints.length) {
      format = candidate;
      break;
    }
  }
  return shown.map(({ first, last, n }) => ({
    label: first === last ? format(first) : format(first) + " 〜 " + format(last),
    exact: first === last ? String(first) : first + " 〜 " + last,
    n,
  }));
}

function showDistribution(host, values) {
  host.replaceChildren();
  const bins = distribution(values);
  const peak = Math.max(1, ...bins.map((b) => b.n));
  for (const { label, exact, n } of bins) {
    const row = el("div", "");
    row.className = "frequency";
    const track = el("i", ""),
      bar = el("i", "");
    track.className = "track";
    track.setAttribute("aria-hidden", "true");
    bar.className = "bar";
    bar.style.width = (n / peak) * 100 + "%";
    track.append(bar);
    row.append(el("span", label), track, el("b", n + " 関数"));
    row.title = exact + "　" + n + " 関数";
    host.append(row);
  }
}

if (typeof module !== "undefined") module.exports = distribution;
