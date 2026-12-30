const metricStatistics = {
  mean: {
    label: "平均",
    help: "対象関数の値を合計し、関数の数で割ります。",
    sorted: true,
    reduce(sorted) {
      // 順序による差と、桁の違う値の加算誤差を抑える。
      let sum = 0,
        correction = 0;
      for (const v of sorted) {
        const y = v - correction,
          next = sum + y;
        if (!Number.isFinite(next)) {
          return sorted.reduce((mean, x, i) => mean + (x - mean) / (i + 1), 0);
        }
        correction = next - sum - y;
        sum = next;
      }
      return sum / sorted.length;
    },
  },
  median: {
    label: "中央値",
    help: "昇順で中央の値です。偶数件のときは中央2値の平均を取ります。",
    sorted: true,
    reduce(values) {
      const n = values.length;
      const a = values[(n - 1) >> 1],
        b = values[n >> 1];
      return Number.isFinite(a + b) ? (a + b) / 2 : a / 2 + b / 2;
    },
  },
  p90: {
    label: "P90",
    help: "昇順に並べ、件数の90%を切り上げた位置の値です。",
    sorted: true,
    reduce: (values) => values[Math.ceil(values.length * 0.9) - 1],
  },
  max: {
    label: "最大",
    help: "各時点で最も大きい値です。最大となる関数は時点により変わります。",
    reduce: (values) => values.reduce((v, n) => Math.max(v, n), 0),
  },
  rate: {
    label: "出現率",
    help: "指標が0より大きい関数の割合です。時点間の差はパーセントポイントです。",
    unit: "%",
    difference: "pt",
    reduce: (values) => (100 * values.reduce((s, v) => s + (v > 0), 0)) / values.length,
  },
};
if (typeof module !== "undefined") module.exports = metricStatistics;
