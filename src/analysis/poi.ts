import "./poi.css";
import { uid } from "./model";
import { hitIcon, ICONS, isBuiltinIcon } from "../icons";
import { t } from "../i18n";
import type { Camera } from "../camera";
import type { Frame, Pt, Route, Scene, Tools } from "./types";
import { MAX_EVENTS, MAX_LINKS, MAX_POIS, MAX_SECTIONS, type Quality } from "./poi-data";
import {
  areaStats,
  bottlenecks,
  box,
  centre,
  clearance,
  closest,
  curve,
  dist,
  doorChecks,
  lerp,
  pointAt,
  qualityOf,
} from "./poi-math";

const num = (v: number) =>
  v !== 0 && Math.abs(v) < 0.01 ? Number(v.toPrecision(2)).toString() : String(Number(v.toFixed(2)));
const meters = (v: number) => num(v) + " m";
const colors = { common: "#50d5ba", rare: "#8eb8ff", epic: "#e9a5ff", none: "#7a899b" };
const tr = (en: boolean) => (zh: string, eng: string) => (en ? eng : zh);
function routeOf(tools: Tools) {
  const data = tools.scene.data;
  return (
    data.routes.find((r) => r.id === data.poi.route) ??
    data.routes.find((r) => r.id === tools.selected) ??
    data.routes[0]
  );
}
type Visibility = "showAreas" | "showLinks" | "showEvents" | "showSections" | "showLoot";

function node<K extends keyof HTMLElementTagNameMap>(host: HTMLElement, tag: K, cls = "", label = "") {
  const el = document.createElement(tag);
  el.className = cls;
  el.textContent = label;
  host.append(el);
  return el;
}
const row = (el: HTMLElement) => node(el, "div", "llp-row");
const hint = (el: HTMLElement, label: string) => node(el, "div", "llp-hint", label);

function button(el: HTMLElement, label: string, onClick: () => void, active?: boolean) {
  const btn = node(el, "button", "", label);
  btn.type = "button";
  btn.onclick = onClick;
  if (active !== undefined) btn.setAttribute("aria-pressed", String(active));
  return btn;
}
function input(el: HTMLElement, label: string, value: string, change: (v: string) => void) {
  const field = node(el, "input");
  field.type = "text";
  field.maxLength = 64;
  field.value = value;
  field.placeholder = label;
  field.setAttribute("aria-label", label);
  field.onchange = () => change(field.value.trim());
  field.onkeydown = (e) => {
    if (e.key === "Enter") field.blur();
  };
  return field;
}
function numberField(el: HTMLElement, label: string, value: number, change: (v: number) => void, min = 0, max = 1e8) {
  const field = input(el, label, num(value), (str) => {
    const n = Number(str);
    if (str && Number.isFinite(n) && n >= min && n <= max) change(n);
    else field.value = num(value);
  });
  field.type = "number";
  field.min = String(min);
  field.max = String(max);
  field.step = "any";
}
function picker(
  el: HTMLElement,
  name: string,
  value: string,
  list: { id: string; name: string }[],
  fn: (id: string) => void,
) {
  const sel = node(el, "select");
  sel.setAttribute("aria-label", name);
  for (const entry of list) {
    const opt = node(sel, "option", "", entry.name);
    opt.value = entry.id;
  }
  sel.value = value;
  sel.onchange = () => fn(sel.value);
}

function addMark(tools: Tools, route: Route, at: number, score: number) {
  const l = tr(tools.en);
  if (tools.scene.data.poi.events.length >= MAX_EVENTS)
    return tools.message(l("事件数量已达上限", "Event limit reached"));
  tools.commit((d) => {
    const prior = d.poi.events.find((e) => e.route === route.id && Math.abs(e.at - at) < 0.003);
    const value = Math.round(Math.max(0, Math.min(100, score)));
    if (prior) prior.score = value;
    else
      d.poi.events.push({
        route: route.id,
        at,
        score: value,
        name: l("事件", "Event") + " " + (d.poi.events.length + 1),
      });
    d.show.poi = d.poi.showEvents = true;
  });
}

function pacing(host: HTMLElement, tools: Tools, route: Route | undefined) {
  const l = tr(tools.en),
    data = tools.scene.data.poi;
  const result = tools.frame.results.find((r) => r.id === route?.id);
  if (!route || !result || !result.length) {
    hint(host, l("先绘制一条动线，再查看体验曲线。", "Draw a route first to see the pacing curve."));
    return;
  }
  const events = data.events.filter((e) => e.route === route.id).sort((a, b) => a.at - b.at);
  const marks = curve(result, events);
  const title = row(host);
  node(title, "b", "", route.name);
  const summary = node(title, "span", "", meters(result.length));
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 280 100");
  svg.setAttribute("preserveAspectRatio", "none");
  svg.setAttribute("aria-label", l("点图添加事件，纵轴为紧张度", "Add an event, vertical axis is tension"));
  const xy = (e: { at: number; score: number }) => e.at * 270 + 5 + "," + (95 - e.score * 0.9);
  // Only validated numeric coordinates go into the SVG. User labels use textContent.
  const line = marks.map(xy).join(" ");
  svg.innerHTML =
    '<path d="M5 5h270M5 50h270M5 95h270" stroke="#465164" stroke-dasharray="4 3"/>' +
    '<polygon points="5,95 ' +
    line +
    ' 275,95" fill="#eda059" opacity=".16"/>' +
    '<polyline points="' +
    line +
    '" fill="none" stroke="#ffb975" stroke-width="2" stroke-linejoin="round"/>';
  for (const e of events) {
    const dot = document.createElementNS(svg.namespaceURI!, "circle");
    dot.setAttribute("cx", String(e.at * 270 + 5));
    dot.setAttribute("cy", String(95 - e.score * 0.9));
    dot.setAttribute("r", "4");
    dot.setAttribute("fill", "#faf8ee");
    const title = document.createElementNS(svg.namespaceURI!, "title");
    title.textContent = e.name + " · " + meters(e.at * result.length) + " · " + e.score;
    dot.append(title);
    svg.append(dot);
  }
  function position(e: MouseEvent) {
    const b = svg.getBoundingClientRect();
    const x = (((e.clientX - b.left) / b.width) * 280 - 5) / 270;
    const y = (95 - ((e.clientY - b.top) / b.height) * 100) / 0.9;
    return { at: Math.min(1, Math.max(0, x)), score: Math.round(Math.min(100, Math.max(0, y))) };
  }
  svg.onpointermove = (e) => {
    const { at, score } = position(e);
    summary.textContent = meters(at * result.length) + " · " + score + " / 100";
  };
  svg.onpointerleave = () => {
    summary.textContent = meters(result.length);
  };
  svg.onclick = (e) => {
    const { at, score } = position(e);
    addMark(tools, route, at, score);
  };
  host.append(svg);
  const axes = row(host);
  axes.classList.add("llp-hint");
  node(axes, "span", "", "0 m");
  node(axes, "span", "", l("紧张度 ↑", "Tension ↑"));
  node(axes, "span", "", meters(result.length));
  hint(
    host,
    l(
      "点图添加事件，按当前视听覆盖估算。可手调 0–100 分。",
      "Click to add an event. Tension is estimated from current exposure. Adjust scores from 0 to 100.",
    ),
  );
  if (!route.visible || !tools.scene.data.show.routes) {
    button(host, l("在地图上显示动线与事件", "Show route and events on map"), () =>
      tools.commit((d) => {
        d.show.routes = d.show.poi = d.poi.showEvents = true;
        const r = d.routes.find((r) => r.id === route.id);
        if (r) r.visible = true;
      }),
    );
  }
  if (events.length) {
    const labels = node(host, "div", "llp-event llp-hint");
    for (const s of [l("事件", "Event"), l("里程 m", "At m"), l("紧张度", "Score")]) node(labels, "span", "", s);
  }
  for (const e of events) {
    const eventRow = node(host, "div", "llp-event"),
      i = data.events.indexOf(e);
    input(eventRow, l("事件名", "Event name"), e.name, (v) =>
      tools.commit((d) => (d.poi.events[i].name = v || l("事件", "Event"))),
    );
    numberField(
      eventRow,
      l("里程", "Distance"),
      e.at * result.length,
      (v) => tools.commit((d) => (d.poi.events[i].at = Math.min(1, v / result.length))),
      0,
      Math.ceil(result.length * 100) / 100,
    );
    numberField(
      eventRow,
      l("紧张度", "Tension"),
      e.score,
      (v) => tools.commit((d) => (d.poi.events[i].score = Math.round(v))),
      0,
      100,
    );
    button(eventRow, "×", () => tools.commit((d) => d.poi.events.splice(i, 1))).title = l("移除事件", "Remove event");
  }
  button(host, l("+ 添加事件", "+ Add event"), () => {
    const fractions = [0, ...events.map((e) => e.at), 1];
    let start = 0,
      gap = -1;
    for (let j = 1; j < fractions.length; j++) {
      const next = fractions[j] - fractions[j - 1];
      if (next > gap) {
        start = fractions[j - 1];
        gap = next;
      }
    }
    addMark(tools, route, start + gap / 2, 50);
  });
}

export function poiPanel(host: HTMLElement, tools: Tools & { focus?: (p: Pt) => void }) {
  const { scene, mode, commit, setMode } = tools,
    l = tr(tools.en);
  const data = scene.data.poi,
    route = routeOf(tools),
    scale = scene.scale;
  const base = node(host, "div", "llp-panel");
  const group = (name: string, key: Visibility) => {
    const el = node(base, "div", "llp-block"),
      head = row(el);
    node(head, "strong", "", name);
    const label = node(head, "label"),
      cb = node(label, "input");
    cb.type = "checkbox";
    cb.checked = data[key];
    label.append(l("显示", "Show"));
    cb.onchange = () =>
      commit((d) => {
        d.poi[key] = cb.checked;
        if (cb.checked) d.show.poi = true;
      });
    return el;
  };
  const tool = (el: HTMLElement, name: string, id: string) => {
    const active = mode === id || mode.startsWith(id + ":");
    return button(el, name, () => setMode(active ? "" : id), active);
  };
  if (!scene.data.show.poi) {
    button(base, l("显示 POI 分析图层", "Show POI overlays"), () => commit((d) => (d.show.poi = true)));
  }
  const routeRow = row(base);
  node(routeRow, "span", "", l("分析动线", "Route"));
  if (route)
    picker(routeRow, l("分析动线", "Route"), route.id, scene.data.routes, (id) => commit((d) => (d.poi.route = id)));
  else node(routeRow, "span", "llp-hint", l("暂无动线", "No routes"));
  const area = group(l("POI 区域", "POI regions"), "showAreas");
  const pick = row(area),
    region = data.regions.find((r) => r.id === data.focus) ?? data.regions[0];
  tool(pick, l("+ 框定区域", "+ New area"), "poi:box");
  if (region) picker(pick, "POI", region.id, data.regions, (id) => commit((d) => (d.poi.focus = id)));
  if (mode.startsWith("poi:box")) {
    hint(
      area,
      mode === "poi:box"
        ? l("点击第一个角点。", "Click the first corner.")
        : l("再点对角，完成矩形。", "Click the opposite corner."),
    );
  }
  const stats = areaStats(data, scene.icons, scale, region);
  if (region) {
    const i = data.regions.indexOf(region);
    const edit = row(area);
    input(edit, l("区域名", "POI name"), region.name, (v) => commit((d) => (d.poi.regions[i].name = v || "POI")));
    if (tools.focus) button(edit, l("定位", "Locate"), () => tools.focus?.(centre(region)));
    button(edit, l("删除", "Delete"), () => commit((d) => d.poi.regions.splice(i, 1)));
    const b = box(region);
    const dims = row(area);
    node(dims, "b", "", num(b.w * scale) + " × " + meters(b.h * scale));
    node(dims, "span", "", num(stats.area) + " m²");
    node(dims, "span", "", l("门 ", "Doors ") + stats.doors);
    const resize = row(area);
    for (const key of ["x", "y"] as const) {
      const label = key === "x" ? l("宽 m", "W m") : l("高 m", "H m");
      node(resize, "span", "", label);
      numberField(
        resize,
        label,
        Math.abs(region.b[key] - region.a[key]) * scale,
        (v) =>
          commit((d) => {
            d.poi.regions[i].b[key] = region.a[key] + (Math.sign(region.b[key] - region.a[key]) * v) / scale;
          }),
        1e-9,
      );
    }
    hint(area, l("按区域内的门和锁门图标计数。", "Counts door and locked-door markers inside."));
    if (data.regions.length > 1) {
      const lines = node(area, "div", "llp-table");
      for (const s of [l("到达区域", "To"), l("直线", "Direct"), l("沿动线", "Route")]) node(lines, "b", "", s);
      const origin = centre(region),
        start = route && closest(route, origin, region);
      for (const r of data.regions) {
        if (r === region) continue;
        const dest = centre(r),
          end = route && closest(route, dest, r);
        node(lines, "span", "", r.name);
        node(lines, "span", "", meters(dist(origin, dest) * scale));
        node(lines, "span", "", start && end ? meters(Math.abs(start.along - end.along) * scale) : "—");
      }
      hint(
        area,
        l(
          "直线取两中心。沿线取区内离中心最近的点，未经过时显示横线。",
          "Direct uses centers. Route uses nearest points within each area. A dash means the route misses one.",
        ),
      );
    }
  } else
    hint(
      area,
      l("依次点两个对角。添加两处后可比较距离。", "Click opposite corners. Add a second area to compare distances."),
    );
  const loot = group(l("物资分布", "Loot distribution"), "showLoot");
  const quantity = row(loot);
  node(quantity, "b", "", (region?.name || l("本层", "Floor")) + " · " + stats.total);
  if (stats.density !== null) node(quantity, "span", "", num(stats.density) + " / 100 m²");
  const qualities = row(loot);
  for (const [q, name] of [
    ["common", l("普通", "Base")],
    ["rare", l("稀有", "Rare")],
    ["epic", l("史诗", "Epic")],
    ["none", l("排除", "Skip")],
  ] as const) {
    const btn = tool(qualities, name + (q === "none" ? "" : " " + stats.loot[q]), "poi:loot:" + q);
    btn.style.color = colors[q];
  }
  hint(
    loot,
    l(
      "选品质再点图标。默认统计宝箱、道具、回复和钥匙，每个图标计 1 件。",
      "Choose a tier, then click icons. Each chest, item, heal or key counts as one by default.",
    ),
  );
  const logic = group(l("机关依赖", "Dependencies"), "showLinks");
  tool(logic, l("+ 连接两个图标", "+ Link two icons"), "poi:link");
  hint(
    logic,
    mode.startsWith("poi:link:")
      ? l("点选受影响的图标。", "Select the target icon.")
      : l("先点钥匙或开关，再点门或任务目标。", "Click a key or switch, then a door or objective."),
  );
  const names = new Map(
    scene.icons.map((ic, i) => [
      ic.id,
      (isBuiltinIcon(ic.kind) ? t(ICONS[ic.kind].label) : t("自定义图标")) + " #" + (i + 1),
    ]),
  );
  data.links.forEach((link, index) => {
    const unknown = l("已移除", "Missing");
    node(logic, "span", "llp-hint", (names.get(link.from) ?? unknown) + " → " + (names.get(link.to) ?? unknown));
    const wrap = row(logic);
    input(wrap, l("触发条件", "Condition"), link.label, (v) => commit((d) => (d.poi.links[index].label = v)));
    button(wrap, "×", () => commit((d) => d.poi.links.splice(index, 1))).title = l("移除连线", "Remove link");
  });
  const check = group(l("通行宽度", "Clearance"), "showSections");
  const diameter = row(check);
  const label = l("角色直径 m", "Character Ø m");
  node(diameter, "span", "", label);
  numberField(diameter, label, data.diameter, (v) => commit((d) => (d.poi.diameter = v)), 0.000001, 1e5);
  const controls = row(check);
  tool(controls, l("横向", "Across X"), "poi:width:x");
  tool(controls, l("纵向", "Across Y"), "poi:width:y");
  tool(controls, l("垂直动线", "Normal"), "poi:width:n").disabled = !route;
  hint(
    check,
    l(
      "选方向再点通道。测量两侧墙体间距，含低墙。自动测门取横、纵向较窄的有效间距。",
      "Choose an axis and click a passage. Low walls count. Door scan uses the narrower enclosed X or Y gap.",
    ),
  );
  const scan = row(check);
  button(scan, l("筛查动线", "Scan path"), () => {
    if (!route) return;
    const result = bottlenecks(scene, route, MAX_SECTIONS);
    const summary =
      result.valid + " / " + result.count + l(" 个截面可测，间隔 ", " enclosed, step ") + meters(result.spacing);
    if (!result.valid) return tools.message(l("取样处缺少两侧墙体。", "No enclosed samples on this route."));
    if (!result.sections.length) return tools.message(summary + l("。取样未发现过窄处。", ". No narrow samples."));
    const additions = result.sections.filter((s) => !data.sections.some((cur) => dist(cur.at, s.at) < 1e-8));
    if (data.sections.length + additions.length > MAX_SECTIONS)
      return tools.message(l("请先移除部分测点", "Remove some probes first"));
    if (additions.length)
      commit((d) => {
        d.poi.sections.push(...additions);
        d.show.poi = d.poi.showSections = true;
      });
    tools.message(summary + l("。过窄段 ", ". Narrow runs ") + result.sections.length);
  }).disabled = !route;
  button(scan, l("自动测门", "Scan doors"), () => {
    const found = doorChecks(scene, MAX_SECTIONS);
    if (!found.length) return tools.message(l("未找到两侧有墙的门图标", "No door icons between walls"));
    const existing = data.sections.map((s) => s.at);
    const additions = found.filter((s) => !existing.some((p) => p.x === s.at.x && p.y === s.at.y));
    if (!additions.length) return tools.message(l("这些门已测量", "Doors already checked"));
    if (data.sections.length + additions.length > MAX_SECTIONS)
      return tools.message(l("请先移除部分测点", "Remove some probes first"));
    commit((d) => {
      d.poi.sections.push(...additions);
      d.show.poi = d.poi.showSections = true;
    });
  });
  if (data.sections.length) button(scan, l("清空测点", "Clear probes"), () => commit((d) => (d.poi.sections = [])));
  if (route)
    hint(
      check,
      l(
        "筛查沿动线取样，标出过窄段的最窄测点。改线后请清空重测。",
        "Path scan marks the tightest sample in each narrow run. Clear and rescan after edits.",
      ),
    );
  data.sections.forEach((s, index) => {
    const wrap = row(check),
      gap = clearance(s, scene);
    const narrow = gap && gap.width < data.diameter;
    node(wrap, "span", "", "#" + (index + 1) + "　" + (gap ? meters(gap.width) : l("未找到两侧墙体", "Unbounded")));
    if (gap) node(wrap, "b", narrow ? "llp-bad" : "llp-good", narrow ? l("过窄", "Narrow") : l("宽度足够", "Fits"));
    button(wrap, "×", () => commit((d) => d.poi.sections.splice(index, 1))).title = l("移除测点", "Remove probe");
  });
  pacing(group(l("紧张与放松", "Tension and rest"), "showEvents"), tools, route);
}

function firstCorner(mode: string) {
  const values = mode.split(":");
  if (values.length !== 4) return null;
  return { x: Number(values[2]), y: Number(values[3]) };
}

function sectionAxis(tools: Tools, p: Pt) {
  const route = routeOf(tools);
  if (tools.mode === "poi:width:n") return route && closest(route, p)?.normal;
  return tools.mode === "poi:width:x" ? { x: 1, y: 0 } : { x: 0, y: 1 };
}

function pickedIcon(scene: Scene, p: Pt) {
  for (let index = scene.icons.length - 1; index >= 0; index--) {
    const ic = scene.icons[index];
    if (!["enemy", "boss", "npc"].includes(ic.kind) && hitIcon(ic, p.x, p.y)) return ic;
  }
  return null;
}

export function poiClick(tools: Tools, p: Pt) {
  const { scene, commit, setMode, message, mode } = tools;
  const data = scene.data.poi,
    l = tr(tools.en),
    raw = mode.split(":");
  switch (raw[1]) {
    case "box": {
      if (data.regions.length >= MAX_POIS) return message(l("区域已达上限", "Region limit reached"));
      const a = firstCorner(mode);
      if (!a) return setMode("poi:box:" + p.x + ":" + p.y);
      if (a.x === p.x || a.y === p.y) return message(l("需要非零宽高", "Width and height must be positive"));
      commit((d) => {
        const id = uid();
        d.poi.regions.push({ id, name: "POI " + (d.poi.regions.length + 1), a, b: { x: p.x, y: p.y } });
        d.poi.focus = id;
        d.show.poi = d.poi.showAreas = true;
      });
      setMode("");
      return;
    }
    case "link":
    case "loot": {
      if (!scene.data.show.items) return message(l("请先显示物资和机关图层。", "Show the items layer first."));
      const ic = pickedIcon(scene, p);
      if (!ic?.id) return message(l("请点击本层已有的图标。", "Click an existing icon on this floor."));
      const id = ic.id;
      if (raw[1] === "loot") {
        commit((d) => {
          d.poi.loot[id] = raw[2] as Quality;
          d.show.poi = d.poi.showLoot = true;
        });
        return;
      }
      const from = raw.slice(2).join(":");
      if (!from) return setMode("poi:link:" + id);
      if (from === id) return message(l("请选另一个图标", "Select a different icon"));
      if (data.links.length >= MAX_LINKS) return message(l("连线数量已达上限", "Link limit reached"));
      if (data.links.some((e) => e.from === from && e.to === id)) return message(l("连线已存在", "Already linked"));
      commit((d) => {
        d.poi.links.push({ from, to: id, label: "" });
        d.show.poi = d.poi.showLinks = true;
      });
      setMode("");
      return;
    }
    case "width": {
      if (data.sections.length >= MAX_SECTIONS) return message(l("测点数量已达上限", "Probe limit reached"));
      const axis = sectionAxis(tools, p);
      if (!axis) return message(l("请选择一条动线", "Select a route"));
      const section = { at: { x: p.x, y: p.y }, axis };
      if (!clearance(section, scene))
        return message(l("未找到两侧墙体，请换个方向。", "No wall on both sides. Try another axis."));
      commit((d) => {
        d.poi.sections.push(section);
        d.show.poi = d.poi.showSections = true;
      });
    }
  }
}

function marker(ctx: CanvasRenderingContext2D, p: Pt, label: string, color: string) {
  ctx.font = 'bold 12px system-ui, "Microsoft YaHei", sans-serif';
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  const width = ctx.measureText(label).width + 12;
  ctx.fillStyle = "#182531";
  ctx.fillRect(p.x - width / 2, p.y - 10, width, 20);
  ctx.fillStyle = color;
  ctx.fillText(label, p.x, p.y);
}
function stroke(ctx: CanvasRenderingContext2D, a: Pt, b: Pt, color: string) {
  ctx.strokeStyle = color;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(a.x, a.y);
  ctx.lineTo(b.x, b.y);
  ctx.stroke();
}
function drawBox(ctx: CanvasRenderingContext2D, a: Pt, b: Pt, active: boolean) {
  const { x, y, w, h } = box({ a, b });
  ctx.fillStyle = active ? "rgba(67,210,214,.075)" : "rgba(135,164,242,.05)";
  ctx.fillRect(x, y, w, h);
  ctx.lineWidth = active ? 2 : 1.5;
  ctx.strokeStyle = active ? "#60e8df" : "#8aaeff";
  ctx.setLineDash([7, 4]);
  ctx.strokeRect(x, y, w, h);
  ctx.setLineDash([]);
}

export function drawPoi(ctx: CanvasRenderingContext2D, cam: Camera, scene: Scene, _frame: Frame) {
  const { poi, show, routes } = scene.data;
  if (!show.poi) return;
  const screen = (p: Pt) => cam.worldToScreen(p.x, p.y);
  ctx.save();
  ctx.globalAlpha = 1;
  ctx.setLineDash([]);
  if (poi.showAreas)
    for (const reg of poi.regions) {
      const a = screen(reg.a),
        b = screen(reg.b);
      const active = reg.id === poi.focus;
      drawBox(ctx, a, b, active);
      const r = box({ a, b });
      marker(ctx, { x: r.x + r.w / 2, y: r.y }, reg.name, active ? "#60e8df" : "#a9beff");
    }
  if (show.items && poi.showLoot)
    for (const ic of scene.icons) {
      const q = qualityOf(poi, ic);
      if (q === "none") continue;
      const p = screen(ic),
        half = (ic.size * cam.zoom) / 2;
      ctx.beginPath();
      ctx.arc(p.x + half, p.y - half, 5, 0, Math.PI * 2);
      ctx.fillStyle = colors[q];
      ctx.fill();
      ctx.strokeStyle = "#102132";
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }
  if (show.items && poi.showLinks && poi.links.length) {
    const icons = new Map(scene.icons.map((i) => [i.id, i]));
    for (const e of poi.links) {
      const from = icons.get(e.from),
        to = icons.get(e.to);
      if (!from || !to) continue;
      const a = screen(from),
        b = screen(to),
        d = dist(a, b);
      if (d < 2) continue;
      const start = lerp(a, b, Math.min(0.25, (from.size * cam.zoom * 0.55) / d));
      const tip = lerp(b, a, Math.min(0.25, (to.size * cam.zoom * 0.55) / d));
      const color = "#ffdd76";
      ctx.setLineDash([6, 4]);
      stroke(ctx, start, tip, color);
      ctx.setLineDash([]);
      const u = (b.x - a.x) / d,
        v = (b.y - a.y) / d;
      for (const sign of [-1, 1])
        stroke(ctx, tip, { x: tip.x - u * 9 + sign * v * 5, y: tip.y - v * 9 - sign * u * 5 }, color);
      if (e.label && d > 45) marker(ctx, lerp(a, b, 0.5), e.label, color);
    }
  }
  if (poi.showSections)
    poi.sections.forEach((s, i) => {
      const sample = clearance(s, scene);
      const p = screen(s.at);
      const color = !sample ? "#bdc5d2" : sample.width < poi.diameter ? "#ff8c85" : "#60e8bd";
      if (sample) {
        const a = screen(sample.a),
          b = screen(sample.b);
        stroke(ctx, a, b, color);
        for (const end of [a, b]) {
          const x = s.axis.y * 7,
            y = -s.axis.x * 7;
          stroke(ctx, { x: end.x - x, y: end.y - y }, { x: end.x + x, y: end.y + y }, color);
        }
      }
      marker(ctx, { x: p.x, y: p.y - 14 }, "#" + (i + 1) + "  " + (sample ? meters(sample.width) : "—"), color);
    });
  if (poi.showEvents && show.routes && poi.events.length) {
    const byId = new Map(routes.filter((r) => r.visible).map((r) => [r.id, r]));
    for (const e of poi.events) {
      const route = byId.get(e.route),
        at = route && pointAt(route, e.at);
      if (!at) continue;
      const p = screen(at);
      stroke(ctx, p, { x: p.x, y: p.y - 18 }, "#ffb975");
      marker(ctx, { x: p.x, y: p.y - 23 }, e.name + " · " + e.score, "#ffbf88");
    }
  }
  ctx.restore();
}

export function drawPoiDraft(ctx: CanvasRenderingContext2D, cam: Camera, tools: Tools, p: Pt) {
  const { scene, mode } = tools;
  if (!mode.startsWith("poi:")) return;
  const screen = (p: Pt) => cam.worldToScreen(p.x, p.y);
  ctx.save();
  if (mode.startsWith("poi:box:")) {
    const a = firstCorner(mode);
    if (a) {
      const b = screen(p);
      drawBox(ctx, screen(a), b, true);
      marker(
        ctx,
        { x: b.x, y: b.y + 18 },
        num(Math.abs(p.x - a.x) * scene.scale) + " × " + meters(Math.abs(p.y - a.y) * scene.scale),
        "#60e8df",
      );
    }
  } else if (mode.startsWith("poi:width:")) {
    const axis = sectionAxis(tools, p);
    if (axis) {
      const q = screen(p),
        diameter = scene.data.poi.diameter;
      const sample = clearance({ at: p, axis }, scene);
      const color = !sample ? "#bdc5d2" : sample.width < diameter ? "#ff8c85" : "#60e8bd";
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = color;
      ctx.beginPath();
      ctx.arc(q.x, q.y, Math.max(1, (diameter * cam.zoom) / scene.scale / 2), 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([5, 3]);
      if (sample) stroke(ctx, screen(sample.a), screen(sample.b), color);
      else
        stroke(
          ctx,
          { x: q.x - 50 * axis.x, y: q.y - 50 * axis.y },
          { x: q.x + 50 * axis.x, y: q.y + 50 * axis.y },
          color,
        );
      marker(ctx, { x: q.x, y: q.y - 18 }, sample ? meters(sample.width) : "—", color);
    }
  } else if ((mode.startsWith("poi:link") || mode.startsWith("poi:loot:")) && scene.data.show.items) {
    const icon = pickedIcon(scene, p);
    if (icon) {
      const q = screen(icon),
        r = (icon.size * cam.zoom) / 2 + 3;
      ctx.strokeStyle = mode.startsWith("poi:loot:") ? colors[mode.split(":")[2] as Quality] : "#ffdd76";
      ctx.lineWidth = 2;
      ctx.strokeRect(q.x - r, q.y - r, r * 2, r * 2);
    }
    if (mode.startsWith("poi:link:")) {
      const a = scene.icons.find((i) => i.id === mode.slice("poi:link:".length));
      if (a) {
        ctx.setLineDash([5, 3]);
        stroke(ctx, screen(a), screen(icon ?? p), "#ffdd76");
      }
    }
  }
  ctx.restore();
}
