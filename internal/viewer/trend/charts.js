const svgNS = "http://www.w3.org/2000/svg";
function svgNode(name, attributes = {}, text) {
  const node = document.createElementNS(svgNS, name);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
  if (text !== undefined) node.textContent = text;
  return node;
}
const decimal = new Intl.NumberFormat("ja", { maximumFractionDigits: 2, roundingMode: "halfExpand" });
function fmt(n) {
  if (n == null) return "—";
  const a = Math.abs(n);
  if (a !== 0 && (a < 0.01 || a >= 1000000)) return n.toExponential(2);
  return decimal.format(n.toString());
}
function signed(n) {
  if (n == null) return "—";
  return (n > 0 ? "+" : n < 0 ? "−" : "") + fmt(Math.abs(n));
}
const tone = (n) => (n > 0 ? "up" : n < 0 ? "down" : "");
function precision(a, b) {
  if (a == null || b == null || a === b || fmt(a) !== fmt(b)) return [fmt(a), fmt(b)];
  for (const digits of [4, 6, 9]) {
    const values = [a, b].map((v) => v.toLocaleString("ja", { maximumFractionDigits: digits }));
    if (values[0] !== values[1]) return values;
  }
  return [String(a), String(b)];
}

function bounds(values, zero) {
  const valid = values.filter((v) => v !== null);
  const min = valid.length ? Math.min(...valid) : 0;
  const max = valid.length ? Math.max(...valid) : 0;
  if (!max) return { low: 0, high: 1, divisions: 4 };
  const spread = Math.max(max - min, max * 1e-9);
  const padding = max === min ? max * 0.12 : spread * 0.06;
  const floor = zero ? 0 : Math.max(0, min - padding);
  const top = max + padding;
  const approx = (top - floor) / 5;
  const scale = 10 ** Math.floor(Math.log10(approx));
  const unit = [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].find((x) => x * scale >= approx) * scale;
  const bottom = Math.floor(floor / unit);
  const ceiling = Math.ceil(top / unit);
  const low = unit * bottom,
    high = unit * ceiling;
  if (!Number.isFinite(high) || !(low < high)) return { low: 0, high: max, divisions: 1 };
  return { low, high, divisions: ceiling - bottom };
}
function segments(values, x, y) {
  const parts = [];
  let line = [];
  for (let i = 0; i < values.length; i++) {
    if (values[i] !== null) line.push([x(i), y(values[i])]);
    else if (line.length) {
      parts.push(line);
      line = [];
    }
  }
  if (line.length) parts.push(line);
  return parts;
}

function plotLines(svg, parts, bottom, id, stroke) {
  if (id) {
    const gradient = svgNode("linearGradient", { id, x1: 0, y1: 0, x2: 0, y2: 1 });
    gradient.append(
      svgNode("stop", { offset: 0, "stop-color": stroke, "stop-opacity": 0.17 }),
      svgNode("stop", { offset: 1, "stop-color": stroke, "stop-opacity": 0.015 }),
    );
    svg.append(gradient);
  }
  for (const part of parts) {
    const [start, y0] = part[0],
      end = part[part.length - 1][0];
    if (part.length === 1) {
      svg.append(svgNode("circle", { cx: start, cy: y0, r: id ? 3 : 2, fill: stroke }));
      continue;
    }
    const path = "M" + part.map((p) => p.join(" ")).join(" L");
    if (id)
      svg.append(
        svgNode("path", { d: path + " V" + bottom + " H" + start + "Z", fill: "url(#" + id + ")" }),
      );
    svg.append(
      svgNode("path", {
        d: path,
        fill: "none",
        stroke,
        "stroke-linejoin": "round",
        "stroke-linecap": "round",
        "stroke-width": id ? 2.8 : 2,
      }),
    );
  }
}
function plotBars(svg, values, x, y, bottom, step, stroke) {
  const width = Math.max(1, Math.min(90, step * 0.56));
  for (const [i, v] of values.entries()) {
    if (v === null) continue;
    const height = Math.max(0, bottom - y(v));
    svg.append(
      svgNode("rect", {
        class: "bar",
        x: x(i) - width / 2,
        y: bottom - height,
        width,
        height,
        fill: stroke,
        opacity: 0.8,
        rx: Math.min(3, width / 4),
      }),
    );
  }
}

function miniChart(values, from, to, chart) {
  const svg = svgNode("svg", { viewBox: "0 0 100 40", "aria-hidden": "true" });
  const { low, high } = bounds(values, chart === "bars");
  const x = (i) => (values.length < 2 ? 50 : 4 + (92 * i) / (values.length - 1)),
    y = (v) => 36 - ((v - low) / (high - low)) * 32;
  svg.append(svgNode("path", { d: "M3 37 H97", stroke: "#dfebea" }));
  if (chart === "bars") plotBars(svg, values, x, y, 36, Math.min(10, 92 / values.length), "#377f82");
  else plotLines(svg, segments(values, x, y), 37, "", "#377f82");
  for (const i of [from, to]) {
    if (values[i] !== null)
      svg.append(
        svgNode("circle", {
          cx: x(i),
          cy: y(values[i]),
          r: 3.4,
          stroke: "white",
          fill: i === to ? "#007566" : "#5d6ca9",
        }),
      );
  }
  return svg;
}

function axisLabel(frame, index, width) {
  if (frame.Date) return Number(frame.Date.slice(5, 7)) + "/" + Number(frame.Date.slice(8));
  return "#" + (index + 1);
}

function drawGraph(
  host,
  frames,
  values,
  { from, to, unit, zero, choose, counts, caption, benchmark, chart },
) {
  const w = host.clientWidth,
    h = host.clientHeight,
    n = frames.length;
  if (!w || !h || !n) return;
  host.replaceChildren();
  const svg = svgNode("svg", { viewBox: "0 0 " + w + " " + h, role: "group", "aria-label": caption });
  const tip = dom("div", "", "floater");
  tip.hidden = true;
  host.append(svg, tip);
  const { low, high, divisions } = bounds(
      benchmark ? values.concat(benchmark) : values,
      zero || chart === "bars",
    ),
    top = 29,
    bottom = h - 30;
  const ticks = Array.from({ length: divisions + 1 }, (_, i) =>
    i === divisions ? high : low + (high - low) * (i / divisions),
  );
  const roundTick = (v, digits) => Math.min(Number.MAX_VALUE, Number(v.toPrecision(digits)));
  const labels = ticks.map((v) => roundTick(v, 9));
  const tickText =
    new Set(labels.map(fmt)).size === labels.length
      ? labels.map(fmt)
      : ticks.map((v) => String(roundTick(v, 11)));
  const left = Math.max(39, Math.min(85, 9 + Math.max(...tickText.map((t) => t.length)) * 7));
  const right = w - 24,
    span = Math.max(right - left, 1);
  const inset = chart === "bars" && n > 1 ? span / (2 * n) : 0;
  const step = (span - 2 * inset) / Math.max(1, n - 1);
  const x = (i) => (n === 1 ? left + span / 2 : left + inset + step * i);
  const y = (v) => bottom - ((v - low) / (high - low)) * (bottom - top);
  for (const [i, v] of ticks.entries()) {
    svg.append(
      svgNode("path", {
        d: "M" + left + " " + y(v) + " H" + right,
        stroke: "#dae7e7",
        "stroke-dasharray": i ? "3 4" : "none",
      }),
    );
    svg.append(
      svgNode("text", { x: left - 9, y: y(v) + 4, "text-anchor": "end", class: "tick" }, tickText[i]),
    );
  }
  if (n > 1) {
    for (const [a, b] of [
      [left, x(from) - inset],
      [x(to) + inset, right],
    ]) {
      if (b > a)
        svg.append(
          svgNode("rect", {
            x: a,
            y: top,
            width: b - a,
            height: bottom - top,
            fill: "#f3f7f7",
            opacity: 0.7,
          }),
        );
    }
  }
  const markEvery = Math.max(1, Math.ceil(48 / step));
  frames.forEach((f, i) => {
    const visible = i === 0 || i === n - 1 || (i % markEvery === 0 && i <= n - 1 - markEvery);
    if (visible)
      svg.append(
        svgNode(
          "text",
          { x: x(i), y: bottom + 22, "text-anchor": "middle", class: "tick" },
          axisLabel(f, i, Math.min(48, step)),
        ),
      );
  });
  const stroke = "#00796c";
  if (chart === "bars") plotBars(svg, values, x, y, bottom, n === 1 ? span : step, stroke);
  else plotLines(svg, segments(values, x, y), bottom, host.id + "-fill", stroke);
  if (benchmark) {
    for (const pts of segments(benchmark, x, y)) {
      svg.append(
        svgNode("polyline", {
          points: pts.map((p) => p.join(",")).join(" "),
          fill: "none",
          stroke: "#687899",
          "stroke-width": 2,
          "stroke-dasharray": "5 4",
        }),
      );
      for (const [a, b] of pts) svg.append(svgNode("circle", { cx: a, cy: b, r: 2.2, fill: "#687899" }));
    }
  }
  const focus = svgNode("path", {
    stroke: "#43656e",
    "stroke-dasharray": "3 3",
    "pointer-events": "none",
  });
  svg.append(focus);
  const hitWidth = n === 1 ? span : step;
  for (const [i, v] of values.entries()) {
    const letter = i === to ? "B" : i === from ? "A" : "",
      color = letter === "A" ? "#5d6ca9" : stroke;
    const cy = v === null ? bottom : y(v);
    if (letter) {
      svg.append(
        svgNode("path", {
          d: "M" + x(i) + " 24 V" + bottom,
          stroke: color,
          "stroke-dasharray": "4 4",
          opacity: 0.7,
        }),
      );
      if (step * (to - from) >= 23 || i === to) {
        svg.append(
          svgNode("rect", { x: x(i) - 10, y: 1, width: 20, height: 20, rx: 5, fill: color }),
          svgNode(
            "text",
            {
              x: x(i),
              y: 15,
              "text-anchor": "middle",
              fill: "#fff",
              "font-size": 12,
              "font-weight": 700,
            },
            letter,
          ),
        );
      }
    }
    if (v !== null && (step >= 12 || letter)) {
      svg.append(
        svgNode("circle", {
          cx: x(i),
          cy,
          r: letter ? 5.3 : 3.6,
          fill: letter ? color : "white",
          stroke: letter ? "white" : stroke,
          "stroke-width": letter ? 2 : 1.9,
        }),
      );
    }
    if (v === null)
      svg.append(
        svgNode("text", { x: x(i), y: bottom - 4, "text-anchor": "middle", class: "tick" }, "—"),
      );
  }
  if (values.every((v) => v === null)) {
    svg.append(
      svgNode(
        "text",
        { x: left + span / 2, y: h / 2, "text-anchor": "middle", class: "tick" },
        "この対象では計測できません",
      ),
    );
  }
  for (const [i, f] of frames.entries()) {
    const v = values[i],
      value = v === null ? "未計測" : fmt(v) + " " + unit;
    const hit = svgNode("rect", {
      x: x(i) - hitWidth / 2,
      y: 0,
      width: Math.max(1, hitWidth),
      height: h - 1,
      class: "hit",
      role: choose ? "button" : "img",
      tabindex: 0,
      "aria-label": f.Label + "　" + value,
    });
    if (n > 1 && chart !== "bars") {
      if (!i) {
        hit.setAttribute("x", String(left - 14));
        hit.setAttribute("width", String(step / 2 + 14));
      }
      if (i === n - 1) hit.setAttribute("width", String(step / 2 + 14));
    }
    function show() {
      tip.replaceChildren(dom("span", f.Label), dom("b", value));
      if (benchmark) tip.append(dom("div", "共通関数　" + fmt(benchmark[i]) + " " + unit));
      if (counts && v !== null) tip.append(dom("small", counts[i]));
      if (f.Commit) tip.append(dom("small", "　" + f.Commit.slice(0, 10)));
      tip.hidden = false;
      const px = x(i) + 14 + tip.offsetWidth < w ? x(i) + 14 : x(i) - 14 - tip.offsetWidth;
      tip.style.left = Math.max(0, Math.min(w - tip.offsetWidth, px)) + "px";
      tip.style.top =
        Math.max(
          0,
          Math.min(h - tip.offsetHeight - 4, (v === null ? h / 2 : y(v)) - tip.offsetHeight / 2),
        ) + "px";
      focus.setAttribute("d", "M" + x(i) + " " + top + " V" + bottom);
    }
    function hide() {
      tip.hidden = true;
      focus.removeAttribute("d");
    }
    hit.onmouseenter = hit.onfocus = show;
    hit.onmouseleave = hit.onblur = hide;
    if (choose) hit.onclick = () => choose(i);
    else hit.style.cursor = "default";
    hit.onkeydown = (e) => {
      if (e.key === "Escape") hide();
      if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
        e.preventDefault();
        const nodes = svg.querySelectorAll(".hit");
        nodes[Math.max(0, Math.min(n - 1, i + (e.key === "ArrowRight" ? 1 : -1)))].focus();
      }
      if (choose && (e.key === "Enter" || e.key === " ")) {
        e.preventDefault();
        choose(i);
        host.querySelectorAll(".hit")[i]?.focus();
      }
    };
    svg.append(hit);
  }
}
