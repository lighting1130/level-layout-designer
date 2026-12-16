import { Camera } from "../camera";
import { CELL_SIZE, drawGrid, levelStep } from "../grid";
import { ICONS, customImageId, isBuiltinIcon, type MapIcon } from "../icons";
import { ORIENTED_ICONS } from "../engine";
import { drawNotes } from "../notes";
import { isImageDataUrl, refImageBounds } from "../refimages";
import { drawVectors, vectorBounds } from "../vectors";
import { baseLayers } from "./model";
import { drawAnalysis, drawRoutes } from "./engine";
import { drawPoi } from "./poi";
import { inks, type Layers, type Scene, type Tools } from "./types";
import { n, recordSvg, xml } from "./export-svg";

const labels = {
  reference: ["参考底图", "Reference"],
  structure: ["建筑结构", "Structure"],
  cover: ["掩体", "Cover"],
  grid: ["网格", "Grid"],
  heat: ["热力图", "Heatmap"],
  items: ["物资与图标", "Items & icons"],
  observer: ["玩家视野", "Player view"],
  vision: ["敌人视野", "Enemy view"],
  hearing: ["听觉圈", "Hearing"],
  poi: ["POI 与机关", "POIs & logic"],
  enemies: ["敌人", "Enemies"],
  routes: ["动线", "Routes"],
  colorize: ["视听分段", "Exposure"],
  notes: ["备注", "Notes"],
};
export type ExportOpts = Layers & { reference: boolean; grid: boolean; notes: boolean };
export type Key = keyof ExportOpts;
export const keys = Object.keys(labels) as Key[];
export const layerName = (k: Key, en: boolean) => labels[k][Number(en)];
export const statuses = (en: boolean) =>
  en ? ["Neither", "Seen only", "Heard only", "Seen & heard"] : ["均未察觉", "仅看见", "仅听见", "看见且听见"];
const none = Object.fromEntries(keys.map((k) => [k, false])) as unknown as ExportOpts;

// Deduplicate embedded bitmaps and never resolve network URLs from a project.
function rasterDefs(tools: Tools) {
  const ids = new Map<string, string>();
  function place(id: string, x: number, y: number, w: number, h: number, extra = "") {
    const uri = tools.images.srcs.get(id);
    if (!uri || !isImageDataUrl(uri)) return "";
    if (!ids.has(id)) ids.set(id, "bitmap" + ids.size);
    return (
      '<use href="#' +
      ids.get(id) +
      '" transform="translate(' +
      n(x) +
      " " +
      n(y) +
      ") scale(" +
      n(w) +
      " " +
      n(h) +
      ')"' +
      extra +
      "/>"
    );
  }
  function defs() {
    return [...ids]
      .map(
        ([id, key]) =>
          '<image id="' +
          key +
          '" width="1" height="1" preserveAspectRatio="none" href="' +
          tools.images.srcs.get(id) +
          '"/>',
      )
      .join("");
  }
  return { place, defs };
}

function iconSvg(ic: MapIcon, cam: Camera, rasters: ReturnType<typeof rasterDefs>, tools: Tools) {
  const { x, y } = cam.worldToScreen(ic.x, ic.y),
    s = Math.max(ic.size * cam.zoom, 4);
  const custom = customImageId(ic.kind);
  if (custom) {
    const img = tools.images.get(custom);
    const ratio = img ? img.naturalWidth / img.naturalHeight : 1;
    const w = Math.min(s, s * ratio),
      h = Math.min(s, s / ratio);
    return rasters.place(custom, x - w / 2, y - h / 2, w, h);
  }
  if (!isBuiltinIcon(ic.kind)) return "";
  const icon = ICONS[ic.kind];
  const marker =
    ORIENTED_ICONS.has(ic.kind) || ic.rot
      ? '<path transform="rotate(' + n(ic.rot ?? 0) + ')" fill="#fff" stroke="#222" d="M16 -4L23 0L16 4Z"/>'
      : "";
  return (
    '<g transform="translate(' +
    n(x) +
    " " +
    n(y) +
    ") scale(" +
    n(s / 30) +
    ')">' +
    '<rect x="-15" y="-15" width="30" height="30" rx="6" stroke="#121c27" fill="' +
    icon.color +
    '"/>' +
    '<path transform="translate(-12 -12)" d="' +
    icon.path +
    '" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>' +
    marker +
    "</g>"
  );
}

function project(scene: Scene, flags: Partial<Layers>): Scene {
  return { ...scene, data: { ...scene.data, show: { ...none, ...flags } } };
}

function layout(tools: Tools, opts: ExportOpts) {
  const scene = project(tools.scene, opts);
  const base = baseLayers(scene);
  let x0 = Infinity,
    y0 = Infinity,
    x1 = -Infinity,
    y1 = -Infinity;
  function push(x: number, y: number, r = 0) {
    x0 = Math.min(x0, x - r);
    x1 = Math.max(x1, x + r);
    y0 = Math.min(y0, y - r);
    y1 = Math.max(y1, y + r);
  }
  function rect(b: { x0: number; y0: number; x1: number; y1: number }) {
    push(b.x0, b.y0);
    push(b.x1, b.y1);
  }
  for (const c of base.cells) {
    const d = levelStep(c.k);
    push(c.i * d, c.j * d);
    push((c.i + 1) * d, (c.j + 1) * d);
  }
  base.vectors.forEach((v) => rect(vectorBounds(v)));
  base.icons.forEach((ic) => push(ic.x, ic.y, ic.size * 0.8));
  if (opts.reference) scene.images.forEach((img) => rect(refImageBounds(img)));
  if (opts.notes) scene.notes.forEach((note) => push(note.x, note.y));
  if (opts.poi) {
    scene.data.poi.regions.forEach(({ a, b }) => {
      push(a.x, a.y);
      push(b.x, b.y);
    });
    scene.data.poi.sections.forEach((s) => push(s.at.x, s.at.y));
    scene.icons.forEach((ic) => push(ic.x, ic.y));
  }
  if (opts.routes) scene.data.routes.filter((r) => r.visible).forEach((r) => r.points.forEach((p) => push(p.x, p.y)));
  for (const a of tools.frame.actors) {
    const enemy = a.kind === "enemy";
    if (enemy ? !(opts.enemies || opts.vision || opts.hearing || opts.heat) : !opts.observer) continue;
    push(a.x, a.y);
    if (!a.active) continue;
    if (enemy && opts.hearing) {
      const p = scene.data.profile;
      const factor = scene.data.weight >= p.threshold ? p.noiseFactor : 1;
      push(a.x, a.y, (Math.max(p.walkSound, p.runSound) * factor * a.hearing) / scene.scale);
    }
    if (!enemy || opts.vision) {
      for (let i = 0; i <= 36; i++) {
        const t = ((a.rot + a.fov * (i / 36 - 0.5)) * Math.PI) / 180;
        push(a.x + (Math.cos(t) * a.range) / scene.scale, a.y + (Math.sin(t) * a.range) / scene.scale);
      }
    }
  }
  if (![x0, x1, y0, y1].every(Number.isFinite)) return null;
  const dx = x1 - x0,
    dy = y1 - y0;
  const margin = Math.max(dx, dy) * 0.035 || CELL_SIZE * 2;
  const w = Math.max(1040, Math.min(1560, Math.round((1080 * (dx + 2 * margin)) / (dy + 2 * margin))));
  const h = Math.min(1080, Math.max(460, Math.round((w * (dy + 2 * margin)) / (dx + 2 * margin))));
  const cam = new Camera();
  cam.zoom = Math.min((w - 94) / (dx + 2 * margin), (h - 82) / (dy + 2 * margin));
  cam.centerOn((x0 + x1) / 2, (y0 + y1) / 2, w / 2, h / 2);
  if (opts.notes && scene.notes.length) {
    // Note callouts have fixed, pixel-sized offsets and can extend beyond the world bounds.
    const ctx = document.createElement("canvas").getContext("2d")!;
    for (let pass = 0; pass < 3; pass++) {
      for (const b of drawNotes(ctx, cam, scene.notes)) {
        const p = cam.screenToWorld(b.x0, b.y0),
          q = cam.screenToWorld(b.x1, b.y1);
        push(p.x, p.y);
        push(q.x, q.y);
      }
      cam.zoom = Math.min((w - 94) / (x1 - x0 + 2 * margin), (h - 82) / (y1 - y0 + 2 * margin));
      cam.centerOn((x0 + x1) / 2, (y0 + y1) / 2, w / 2, h / 2);
    }
  }
  return { cam, w, h, scene };
}

function baseSvg(base: ReturnType<typeof baseLayers>, cam: Camera, w: number, h: number) {
  // Merge adjacent runs of same-colour cells without changing their paint order.
  const paths: string[] = [];
  let color = "",
    d = "";
  const flush = () => {
    if (d) paths.push('<path fill="' + xml(color) + '" d="' + d + '"/>');
    d = "";
  };
  for (const c of base.cells) {
    const s = levelStep(c.k),
      p = cam.worldToScreen(s * c.i, s * c.j),
      a = n(s * cam.zoom);
    if (color !== c.color || d.length > 160000) {
      flush();
      color = c.color;
    }
    d += "M" + n(p.x) + " " + n(p.y) + "h" + a + "v" + a + "h" + -a + "Z";
  }
  flush();
  return (
    '<g shape-rendering="crispEdges">' +
    paths.join("") +
    "</g>" +
    recordSvg(w, h, (ctx) => drawVectors(ctx, cam, base.vectors))
  );
}

export function renderMap(tools: Tools, opts: ExportOpts) {
  const view = layout(tools, opts);
  if (!view) return null;
  const { scene, w, h, cam } = view,
    { frame, en } = tools;
  const draw = (fn: (ctx: CanvasRenderingContext2D) => void) => recordSvg(w, h, fn);
  const rasters = rasterDefs(tools);
  const layers: { key: Key; svg: string }[] = [];
  const visible = opts.routes ? scene.data.routes.filter((r) => r.visible) : [];
  const colors = new Set<string>();
  for (const key of keys) {
    if (!opts[key]) continue;
    let svg = "";
    const sub = project(scene, { [key]: true });
    if (key === "reference") {
      svg = scene.images
        .map((img) => {
          const p = cam.worldToScreen(img.x, img.y),
            rw = img.w * cam.zoom,
            rh = img.h * cam.zoom;
          return (
            '<g opacity="' +
            n(img.opacity) +
            '" transform="rotate(' +
            n(img.rot ?? 0) +
            " " +
            n(p.x + rw / 2) +
            " " +
            n(p.y + rh / 2) +
            ')">' +
            rasters.place(img.id, p.x, p.y, rw, rh) +
            "</g>"
          );
        })
        .join("");
    }
    if (key === "grid") svg = draw((ctx) => drawGrid(ctx, cam, w, h, { axes: false }));
    if (key === "notes") svg = draw((ctx) => drawNotes(ctx, cam, scene.notes));
    if (key === "structure" || key === "cover" || key === "items" || key === "enemies") {
      const base = baseLayers(sub);
      base.cells.forEach((c) => colors.add(c.color));
      base.vectors.forEach((v) => colors.add(v.color));
      svg = baseSvg(base, cam, w, h) + base.icons.map((ic) => iconSvg(ic, cam, rasters, tools)).join("");
    }
    if (key === "poi") svg = draw((ctx) => drawPoi(ctx, cam, scene, frame));
    if (["vision", "observer", "hearing", "heat", "enemies"].includes(key))
      svg += draw((ctx) => drawAnalysis(ctx, cam, sub, frame, w, h));
    if (key === "routes") {
      svg = visible
        .map((route, index) => {
          const only = { ...scene, data: { ...scene.data, routes: [route] } };
          const result = frame.results.filter((r) => r.id === route.id);
          const art = draw((ctx) => drawRoutes(ctx, cam, only, { ...frame, results: result }));
          const line = route.points
            .map((pt) => {
              const p = cam.worldToScreen(pt.x, pt.y);
              return n(p.x) + "," + n(p.y);
            })
            .join(" ");
          return (
            '<g data-route="' +
            index +
            '"><title>' +
            xml(route.name) +
            "</title>" +
            art +
            '<polyline points="' +
            line +
            '" fill="none" stroke="transparent" stroke-width="16"/></g>'
          );
        })
        .join("");
    }
    if (svg) layers.push({ key, svg });
  }
  const style = 'font-family="Microsoft YaHei,PingFang SC,Arial,sans-serif"';
  const defs = rasters.defs();
  const map =
    "<defs>" +
    defs +
    '</defs><rect width="' +
    w +
    '" height="' +
    h +
    '" fill="#1e2127"/>' +
    layers
      .map(
        ({ key, svg }) =>
          '<g id="layer-' + key + '" data-layer="' + key + '"><title>' + layerName(key, en) + "</title>" + svg + "</g>",
      )
      .join("");
  const len = (135 * scene.scale) / cam.zoom;
  const order = 10 ** Math.floor(Math.log10(len));
  const scale = (len >= 5 * order ? 5 : len >= 2 * order ? 2 : 1) * order;
  const scalePx = n((scale * cam.zoom) / scene.scale);
  const legend: [string, string][] = [];
  const exposure = opts.colorize && frame.actors.some((a) => a.kind === "enemy" && a.active);
  if (exposure && visible.some((r) => r.category !== "patrol"))
    statuses(en).forEach((s, i) => legend.push([inks[i], s]));
  if (opts.vision && frame.actors.some((a) => a.active && a.kind === "enemy"))
    legend.push(["#ef705d", layerName("vision", en)]);
  if (opts.hearing && frame.actors.some((a) => a.active && a.kind === "enemy"))
    legend.push(["#b58af0", layerName("hearing", en)]);
  if (opts.observer && frame.actors.some((a) => a.active && a.kind === "observer"))
    legend.push(["#5fd5bc", layerName("observer", en)]);
  if (opts.heat && frame.actors.some((a) => a.active && a.kind === "enemy"))
    legend.push(["#f1c464", layerName("heat", en) + " · " + scene.data.heatSeconds + " s"]);
  visible.filter((r) => !exposure || r.category === "patrol").forEach((r) => legend.push([r.color, r.name]));
  scene.legend.forEach((c) => {
    if (colors.has(c.color)) legend.push([c.color, c.name]);
  });
  const label = tools.title + "   /   " + (en ? "Floor " : "楼层 ") + tools.level;
  const init = '<svg xmlns="http://www.w3.org/2000/svg" ' + style + ' width="' + w + '" height="';
  const mapSvg = init + h + '" viewBox="0 0 ' + w + " " + h + '">' + map + "</svg>";
  const caption =
    (scene.data.gait === "walk" ? (en ? "Walk" : "步行") : en ? "Run" : "奔跑") +
    "   ·   " +
    (en ? "Load " : "负重 ") +
    n(scene.data.weight) +
    "%   ·   " +
    n(scene.speed) +
    " m/s   ·   " +
    (en ? "Footsteps " : "脚步声 ") +
    n(scene.radius) +
    " m";
  function plate() {
    const ctx = document.createElement("canvas").getContext("2d")!;
    ctx.font = '600 18px "Microsoft YaHei",Arial,sans-serif';
    let x = 29,
      y = h + 115,
      chips = "";
    for (const [c, t] of legend) {
      const text = t.length > 30 ? t.slice(0, 29) + "…" : t;
      const width = Math.ceil(ctx.measureText(text).width) + 64;
      if (x + width > w - 22) {
        x = 29;
        y += 37;
      }
      chips +=
        '<rect x="' +
        x +
        '" y="' +
        (y - 15) +
        '" width="23" height="13" rx="3" fill="' +
        xml(c) +
        '"/>' +
        '<text x="' +
        (x + 32) +
        '" y="' +
        y +
        '">' +
        xml(text) +
        "</text>";
      x += width;
    }
    const height = y + 29;
    const name = tools.title.length > 20 ? tools.title.slice(0, 19) + "…" : tools.title;
    return (
      init +
      height +
      '" viewBox="0 0 ' +
      w +
      " " +
      height +
      '"><title>' +
      xml(label) +
      "</title>" +
      '<rect width="' +
      w +
      '" height="' +
      height +
      '" fill="#151b26"/><g fill="#f0f6fc" font-weight="600">' +
      '<text x="26" y="33" font-size="24">' +
      xml(name) +
      "　/　" +
      (en ? "Floor " : "楼层 ") +
      tools.level +
      "</text>" +
      '<text x="26" y="62" font-size="17" fill="#a9bed4">' +
      caption +
      "</text>" +
      '<text x="' +
      (w - 25) +
      '" y="33" font-size="18" text-anchor="end">' +
      scale +
      " m</text>" +
      '<path d="M' +
      (w - 26 - scalePx) +
      " 46v10h" +
      scalePx +
      'v-10" stroke="white" fill="none" stroke-width="3"/>' +
      '<g font-size="18">' +
      chips +
      '</g></g><g transform="translate(0 80)">' +
      map +
      "</g></svg>"
    );
  }
  return { w, h, plate, mapSvg, layers, legend, label, visible, caption, scale, scalePx };
}

export type MapSheet = NonNullable<ReturnType<typeof renderMap>>;
