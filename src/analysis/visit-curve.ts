import type { VisitBand, VisitConfig, VisitEvent, VisitRun } from "./visit-types";

type Reason = VisitEvent["kind"] | "quiet" | "heavy" | "hurt" | "easing";
interface CurvePoint {
  time: number;
  score: number;
  reason: Reason;
}
export interface VisitCurve {
  points: CurvePoint[];
  peak: number;
  peakTime: number;
  calmSeconds: number;
  average: number;
}

const bands: VisitBand[] = ["fight", "chase", "sweep", "support", "spot", "seen", "heard", "loot"];
const calm = 30,
  tense = 70;

// Design estimate, independent of replay speed. Sweep actual state changes
// and interpolate damage between fight boundaries, without replaying actors.
export function visitCurve(run: VisitRun, threshold: number): VisitCurve {
  const { duration, events, journey } = run;
  const tracks = { ...run.tracks, support: run.tracks.support ?? [] };
  const times = new Set<number>([0, duration]);
  const steps = Math.min(1500, Math.ceil(duration * 10));
  for (let i = 1; i < steps; i++) times.add((i / steps) * duration);
  function boundary(t: number) {
    times.add(t);
    // Include the response even when a very long run has sparse regular samples.
    if (duration > 150) for (const dt of [0.2, 0.6, 1.5, 4, 9]) if (t + dt < duration) times.add(t + dt);
  }
  for (const band of bands)
    for (const span of tracks[band]) {
      boundary(span.from);
      boundary(span.to);
    }
  const health: { time: number; hp: number }[] = [];
  for (const event of events) {
    boundary(event.time);
    if (event.time + 1 < duration && ["pickup", "escape", "defeat"].includes(event.kind)) times.add(event.time + 1);
    if (event.hp !== undefined) health.push({ time: event.time, hp: event.hp });
  }
  // Taking the quest case changes burden without adding an ordinary loot event.
  if (journey?.take !== undefined && journey.weightAfter !== journey.weightBefore) boundary(journey.take);

  const points: CurvePoint[] = [];
  const initial = run.at(0);
  let weight = initial.weight,
    hp = initial.hp,
    healthIndex = 0,
    eventIndex = 0;
  const cursors: Record<VisitBand, number> = {
    fight: 0, chase: 0, sweep: 0, support: 0, spot: 0, seen: 0, heard: 0, loot: 0,
  };
  const active = (band: VisitBand, time: number) => {
    const spans = tracks[band];
    let index = cursors[band];
    while (index < spans.length && spans[index].to <= time) index++;
    cursors[band] = index;
    return index < spans.length && spans[index].from <= time;
  };
  let previousTarget = 0,
    peak = -1,
    peakTime = 0,
    area = 0,
    calmSeconds = 0;
  let release: VisitEvent | undefined;
  for (const time of [...times].sort((a, b) => a - b)) {
    while (eventIndex < events.length && events[eventIndex].time <= time) {
      const event = events[eventIndex++];
      if (event.kind === "pickup" && event.weight !== undefined) weight = event.weight;
      if (event.kind === "pickup" || event.kind === "escape" || event.kind === "defeat") release = event;
    }
    if (journey?.take === time && journey.weightAfter !== undefined) weight = journey.weightAfter;
    while (healthIndex < health.length && health[healthIndex].time <= time) hp = health[healthIndex++].hp;
    const fight = active("fight", time),
      chase = active("chase", time),
      sweep = active("sweep", time),
      support = active("support", time),
      seen = active("seen", time),
      spot = active("spot", time),
      heard = active("heard", time),
      loot = active("loot", time);
    let currentHp = hp;
    if (fight && healthIndex < health.length) {
      const next = health[healthIndex],
        start = health[healthIndex - 1]?.time ?? 0;
      currentHp += ((next.hp - hp) * (time - start)) / (next.time - start);
    }

    // Overlapping senses influence one baseline, rather than multiplying
    // pressure by the number of observers. A quiet search can still offer relief.
    const baseline = fight
      ? 84
      : chase
        ? 60 + Number(seen) * 10
        : Math.max(sweep ? 42 : 0, 8 + Number(spot) * 20 + Number(seen) * 28 + Number(heard) * 9);
    // Responders share a pressure band while travelling and checking the
    // reported location. Waiting for a response adds no pressure.
    const danger = support ? (fight || chase ? baseline + 6 : Math.max(baseline, 50)) : baseline;
    const heavy = weight >= threshold;
    const burden = 4 * Math.min(1, weight / Math.max(1, threshold)) + (heavy ? 7 : 0);
    const injury = (100 - currentHp) * 0.16;
    const recent = release && time - release.time < 1 ? release.kind : undefined;
    const relief = recent && !fight && !chase && !support && !sweep && !seen && !spot ? 5 : 0;
    const target = Math.min(100, danger + burden + injury + (loot ? 8 : 0) - relief);
    const down = run.outcome === "down" && time === duration;
    const prev = points[points.length - 1];
    // Integrate the preceding interval only. A future fight must never
    // pull up the pre-encounter line. Ease out more slowly than we rise.
    const dt = prev ? time - prev.time : 0;
    const score = down
      ? 100
      : prev
        ? previousTarget + (prev.score - previousTarget) * Math.exp(-dt / (previousTarget > prev.score ? 0.38 : 1.8))
        : target;
    previousTarget = target;
    let reason: Reason;
    if (down) reason = "down";
    else if (fight) reason = "fight";
    else if (chase) reason = "chase";
    else if (support) reason = "support";
    else if (sweep) reason = "sweep";
    else if (seen) reason = "seen";
    else if (spot) reason = "spot";
    else if (recent) reason = recent;
    else if (heard) reason = "heard";
    else if (loot) reason = "loot";
    else if (score > target + 8) reason = "easing";
    else if (heavy) reason = "heavy";
    else if (currentHp < 60) reason = "hurt";
    else reason = "quiet";
    points.push({ time, score, reason });
    if (score > peak) {
      peak = score;
      peakTime = time;
    }
    if (prev) {
      area += ((prev.score + score) * dt) / 2;
      // Integrate the same polyline that is drawn, including partial intervals.
      const low = Math.min(score, prev.score),
        high = Math.max(score, prev.score);
      if (high < calm) calmSeconds += dt;
      else if (low < calm) calmSeconds += (dt * (calm - low)) / (high - low);
    }
  }
  return { points, peak, peakTime, calmSeconds, average: duration ? area / duration : peak };
}

// The chart and exported SVG share the same scales, line and semantic colors.
const NS = "http://www.w3.org/2000/svg";
const left = 25,
  right = 291,
  top = 10,
  bottom = 102;
const width = 300,
  height = 126;
const mint = "#6de5c0",
  gold = "#ffcf74",
  coral = "#ff807b",
  sub = "#aebfce";
const color = (value: number) => (value >= tense ? coral : value >= calm ? gold : mint);
const y = (value: number) => bottom - ((bottom - top) * value) / 100;
const seconds = (value: number) => value.toFixed(2) + " s";
const compact = (value: number) =>
  value >= 10000 ? value.toExponential(1) : String(Number(value.toFixed(value < 10 ? 2 : 1)));
const clamp = (n: number, duration: number) => Math.max(0, Math.min(duration, n));
let chartId = 0;

function svg<K extends keyof SVGElementTagNameMap>(
  host: Element,
  tag: K,
  attrs: Record<string, number | string>,
  text?: string,
) {
  const node = document.createElementNS(NS, tag);
  for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, String(value));
  if (text !== undefined) node.textContent = text;
  host.append(node);
  return node;
}

export function chartAt(points: CurvePoint[], time: number) {
  let lo = 0,
    hi = points.length;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;
    if (points[mid].time <= time) lo = mid;
    else hi = mid;
  }
  const a = points[lo],
    b = points[hi];
  const score = b ? a.score + ((b.score - a.score) * (time - a.time)) / (b.time - a.time) : a.score;
  return { score, reason: a.reason };
}

export function curveReasons(en: boolean): Record<Reason, string> {
  return en
    ? {
        quiet: "Clear",
        heavy: "Heavy load",
        hurt: "Low HP",
        easing: "Recovering",
        down: "Down",
        defeat: "Enemy defeated",
        lost: "Enemy lost contact",
        alert: "Call for backup",
        support: "Responding",
        sweep: "Enemy searching",
        reacquire: "Enemy regained contact",
        escape: "Pursuit ended",
        pickup: "Loot collected",
        fight: "In combat",
        chase: "Pursued",
        spot: "Enemy in sight",
        seen: "Seen",
        heard: "Heard",
        loot: "Looting",
      }
    : {
        quiet: "周围安静",
        heavy: "高负重",
        hurt: "生命偏低",
        easing: "压力回落",
        down: "倒地",
        defeat: "击败敌人",
        lost: "敌人丢失目标",
        alert: "收到求援",
        support: "支援中",
        sweep: "敌人搜寻",
        reacquire: "敌人重新发现你",
        escape: "敌人放弃追击",
        pickup: "物资入包",
        fight: "交战中",
        chase: "被追击",
        spot: "发现敌人",
        seen: "被看见",
        heard: "被听见",
        loot: "搜索物资",
      };
}

export function renderCurve(
  host: HTMLElement,
  run: VisitRun,
  curve: VisitCurve,
  en: boolean,
  seek: (time: number) => void,
  meta?: Pick<VisitConfig, "seed" | "stage"> & { support?: boolean },
) {
  const { points, peak, peakTime, calmSeconds, average } = curve;
  const { duration } = run;
  const tr = (zh: string, eng: string) => (en ? eng : zh);
  const title = tr("紧张与放松", "Tension & relief");
  const estimate = tr("设计估算", "Estimate");
  const reasons = curveReasons(en);
  const wrap = document.createElement("section");
  wrap.className = "vr-curve";
  host.append(wrap);
  function html<K extends keyof HTMLElementTagNameMap>(root: HTMLElement, tag: K, label = "", cls = "") {
    const el = document.createElement(tag);
    el.textContent = label;
    if (cls) el.className = cls;
    root.append(el);
    return el;
  }
  const head = html(wrap, "div");
  html(head, "strong", title);
  html(head, "span", estimate);
  const save = html(head, "button", "↓ SVG");
  save.type = "button";
  save.dataset.visit = "curve-svg";
  save.title = tr("下载本局体验曲线", "Save this run’s chart");
  save.setAttribute("aria-label", save.title + " (SVG)");

  const x = (time: number) => left + (duration ? time / duration : 0) * (right - left);
  const chart = svg(wrap, "svg", {
    viewBox: "0 0 " + width + " " + height,
    tabindex: 0,
    role: "slider",
    "data-visit": "curve",
    "aria-label": tr("体验曲线，左右键跳转", "Experience curve, use arrow keys to seek"),
    "aria-valuemin": 0,
    "aria-valuemax": duration,
    "font-family": "system-ui, sans-serif",
    "font-size": 10,
    fill: sub,
  });
  const hints = tr(
    "点按或拖动回看。低于 30 放松，70 以上紧张。",
    "Click or drag to seek. Calm below 30, tense at 70 or higher.",
  );
  svg(chart, "title", {}, hints);
  const plot = svg(chart, "g", {});
  const id = "vr-gradient-" + ++chartId;
  const grad = svg(svg(plot, "defs", {}), "linearGradient", {
    id,
    x1: 0,
    x2: 0,
    y1: top,
    y2: bottom,
    gradientUnits: "userSpaceOnUse",
  });
  for (const [offset, tone] of [
    ["0%", coral],
    ["27%", coral],
    ["48%", gold],
    ["66%", gold],
    ["74%", mint],
    ["100%", mint],
  ])
    svg(grad, "stop", { offset, "stop-color": tone });
  const paint = "url(#" + id + ")";
  for (const [max, min, tone] of [
    [100, tense, coral],
    [tense, calm, gold],
    [calm, 0, mint],
  ] as const)
    svg(plot, "rect", { x: left, y: y(max), width: right - left, height: y(min) - y(max), fill: tone, opacity: 0.055 });
  for (const marker of [0, calm, tense, 100]) {
    const yy = y(marker);
    svg(plot, "path", {
      d: "M" + left + " " + yy + "H" + right,
      stroke: "#7893a7",
      "stroke-width": 0.7,
      "stroke-dasharray": marker === calm || marker === tense ? "3 3" : "none",
      opacity: 0.42,
    });
    svg(plot, "text", { x: left - 4, y: yy + 3.3, "text-anchor": "end" }, String(marker));
  }
  for (const f of duration ? [0, 0.5, 1] : [0]) {
    const anchor = f === 0 ? "start" : f === 1 ? "end" : "middle";
    const xx = x(duration * f);
    svg(plot, "text", { x: xx, y: 117, "text-anchor": anchor }, compact(duration * f) + " s");
  }
  const line = "M" + points.map((p) => x(p.time).toFixed(2) + " " + y(p.score).toFixed(2)).join("L");
  svg(plot, "path", { d: line + "V" + bottom + "H" + left + "Z", fill: paint, opacity: 0.16 });
  svg(plot, "path", {
    d: line,
    fill: "none",
    stroke: paint,
    "stroke-width": 2.2,
    "stroke-linejoin": "round",
    "stroke-linecap": "round",
  });
  svg(plot, "circle", {
    cx: x(peakTime),
    cy: y(peak),
    r: 3.3,
    fill: color(peak),
    stroke: "#152331",
    "stroke-width": 1.4,
  });
  const cursor = svg(chart, "g", {});
  const marker = svg(cursor, "line", {
    y1: top - 2,
    y2: bottom + 3,
    stroke: "#f4faff",
    "stroke-width": 1,
    opacity: 0.8,
  });
  const dot = svg(cursor, "circle", { r: 4, stroke: "#fff", "stroke-width": 1.6 });
  const live = html(wrap, "div", "", "vc-live");
  const current = html(live, "b");
  const why = html(live, "span");
  const stamp = html(live, "time");
  const foot = html(wrap, "div", "", "vc-foot");
  const peakText = tr("峰值 ", "Peak ") + Math.round(peak) + " · " + seconds(peakTime);
  const jump = html(foot, "button", peakText);
  jump.dataset.visit = "peak";
  jump.type = "button";
  jump.onclick = () => seek(peakTime);
  jump.title = tr("跳到压力最高的时刻", "Jump to peak tension");
  const calmText = tr("放松 ", "Calm ") + compact(calmSeconds) + " s";
  const relax = html(foot, "span", calmText);
  relax.title = hints;
  save.onclick = () => {
    const page = document.createElementNS(NS, "svg");
    const showSupport = !!meta?.support || !!run.tracks.support?.length;
    const extra = showSupport ? 14 : 0;
    const exportHeight = 282 + extra;
    page.setAttribute("viewBox", "0 0 320 " + exportHeight);
    page.setAttribute("width", "1280");
    page.setAttribute("height", String(exportHeight * 4));
    page.setAttribute("font-family", "system-ui, sans-serif");
    page.setAttribute("font-size", "10");
    page.setAttribute("fill", sub);
    svg(page, "title", {}, run.route.name + " · " + title);
    svg(page, "rect", { width: 320, height: exportHeight, fill: "#14212c" });
    svg(page, "text", { x: 12, y: 19, "font-size": 12, fill: "#eff7fd", "font-weight": 700 }, title + " · " + estimate);
    const route = Array.from(run.route.name);
    svg(
      page,
      "text",
      { x: 306, y: 19, "text-anchor": "end" },
      route.slice(0, 12).join("") + (route.length > 12 ? "…" : ""),
    );
    if (meta) {
      const stage = { early: tr("前期", "Early"), mid: tr("中期", "Mid"), late: tr("后期", "Late") }[meta.stage];
      svg(page, "text", { x: 12, y: 36 }, stage + " · " + tr("种子 ", "Seed ") + meta.seed);
    }
    const final = run.at(duration);
    const hp = final.hp > 0 ? Math.max(1, Math.round(final.hp)) : 0;
    svg(
      page,
      "text",
      { x: 306, y: 36, "text-anchor": "end" },
      hp + " HP · " + tr("负重 ", "Load ") + Number(final.weight.toFixed(1)) + "%",
    );
    svg(page, "g", { transform: "translate(10 44)" }).append(plot.cloneNode(true));
    const lanes: [VisitBand, string, string][] = [
      ["chase", tr("追击", "Chase"), "#ffb05c"],
      ["sweep", tr("敌人搜寻", "Sweep"), "#c3a0ff"],
      ["fight", tr("交战", "Fight"), coral],
      ["loot", tr("搜索物资", "Loot"), gold],
    ];
    if (showSupport) lanes.splice(1, 0, ["support", tr("支援中", "Support"), "#ff93d4"]);
    lanes.forEach(([kind, label, tone], i) => {
      const yy = 176 + i * 14;
      const fontSize = en && kind !== "support" ? 8.5 : 7;
      svg(page, "text", { x: 31.5, y: yy + 3, "font-size": fontSize, "text-anchor": "end" }, label);
      svg(page, "rect", { x: 10 + left, y: yy - 3, width: right - left, height: 6, rx: 1.5, fill: "#2c4353" });
      for (const span of run.tracks[kind] ?? []) {
        svg(page, "rect", {
          x: 10 + x(span.from),
          y: yy - 3,
          width: Math.max(0.8, x(span.to) - x(span.from)),
          height: 6,
          rx: 1.5,
          fill: tone,
        });
      }
    });
    svg(page, "text", { x: 12, y: 244 + extra, fill: color(peak) }, peakText);
    svg(page, "text", { x: 167, y: 244 + extra, "text-anchor": "middle" }, tr("平均 ", "Mean ") + Math.round(average));
    svg(page, "text", { x: 306, y: 244 + extra, fill: mint, "text-anchor": "end" }, calmText);
    svg(
      page,
      "text",
      { x: 12, y: 268 + extra, "font-size": 9.5 },
      tr("0–100 分　低于 30 为放松，70 及以上为紧张", "0–100 scale   ·   Below 30 calm   ·   70 and above tense"),
    );
    const data = new XMLSerializer().serializeToString(page);
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob([data], { type: "image/svg+xml;charset=utf-8" }));
    link.download =
      "poi-curve-" +
      run.route.name.replace(/[^\p{L}\p{N}._ -]/gu, "_").slice(0, 60) +
      (meta ? "-" + meta.stage + "-" + meta.seed : "") +
      ".svg";
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 3000);
  };

  let position = 0;
  function update(t: number) {
    position = clamp(t, duration);
    const { score, reason } = chartAt(points, position);
    const xx = String(x(position));
    marker.setAttribute("x1", xx);
    marker.setAttribute("x2", xx);
    dot.setAttribute("cx", xx);
    dot.setAttribute("cy", String(y(score)));
    dot.setAttribute("fill", color(score));
    const band = score >= tense ? tr("紧张", "Tense") : score >= calm ? tr("警觉", "Alert") : tr("放松", "Calm");
    current.textContent = band + " " + Math.round(score);
    current.style.color = color(score);
    why.textContent = reasons[reason];
    stamp.textContent = seconds(position);
    chart.setAttribute("aria-valuenow", String(position));
    chart.setAttribute("aria-valuetext", [stamp.textContent, current.textContent, why.textContent].join(", "));
  }
  const move = (e: PointerEvent) => {
    const bounds = chart.getBoundingClientRect();
    const fraction = (((e.clientX - bounds.left) / bounds.width) * width - left) / (right - left);
    seek(clamp(fraction * duration, duration));
  };
  chart.onpointerdown = (e) => {
    if (e.button !== 0 || !e.isPrimary) return;
    chart.focus({ preventScroll: true });
    chart.setPointerCapture(e.pointerId);
    move(e);
  };
  chart.onpointermove = (e) => {
    if (chart.hasPointerCapture(e.pointerId)) move(e);
  };
  chart.onkeydown = (e) => {
    const step = e.shiftKey ? 2 : 0.25;
    switch (e.key) {
      case "Home":
        seek(0);
        break;
      case "End":
        seek(duration);
        break;
      case "ArrowLeft":
      case "ArrowDown":
        seek(Math.max(0, position - step));
        break;
      case "ArrowRight":
      case "ArrowUp":
        seek(Math.min(duration, position + step));
        break;
      default:
        return;
    }
    e.preventDefault();
    e.stopPropagation();
  };
  update(0);
  return update;
}
