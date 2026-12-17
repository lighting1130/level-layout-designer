import "./editor.css";
import { VisitPanel } from "./visit-ui";
import { Camera } from "../camera";
import { CellLayer } from "../cells";
import { CELL_SIZE, drawGrid, levelStep, finestLevel } from "../grid";
import { drawVectors, vectorBounds } from "../vectors";
import { drawNotes } from "../notes";
import { drawRefImages, refImageBounds } from "../refimages";
import { drawIcons } from "../icons";
import { PROJECT_FORMAT, PROJECT_VERSION, floorName } from "../project";
import { analyze, atDistance, drawAnalysis, sense } from "./engine";
import { baseLayers, createActor, motion, sanitizeAnalysis, uid } from "./model";
import { drawPoi, drawPoiDraft, poiClick, poiPanel } from "./poi";
import { exportTab } from "./exports";
import { fmt, panel, liveStats, statusNames, type Panel, type Tab } from "./panels";
import { inks, type Analysis, type Pt, type Scene, type Tools } from "./types";
import { example, pursuitExample, sampleViews, setEntryView, type EntryView } from "./sample";
import { atlasExample } from "./atlas";

interface Host extends Pick<Tools, "scene" | "title" | "level" | "en" | "images"> {
  view: Pt & { zoom: number };
  preview: boolean;
  close(preview: boolean): void;
  save(data: Analysis): void;
  exportProject(): Promise<void>;
}
const dist = (p: Pt, q: Pt) => Math.hypot(p.x - q.x, p.y - q.y);
const copy = <T>(o: T): T => JSON.parse(JSON.stringify(o));
export function paintPreview(ctx: CanvasRenderingContext2D, cam: Camera, s: Scene, w: number, h: number) {
  const f = analyze(s, 0);
  ctx.save();
  drawAnalysis(ctx, cam, s, f, w, h);
  drawPoi(ctx, cam, s, f);
  ctx.restore();
}
function closest(p: Pt, a: Pt, b: Pt) {
  const dx = b.x - a.x,
    dy = b.y - a.y;
  const t = Math.min(1, Math.max(0, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy || 1)));
  return { x: a.x + t * dx, y: a.y + t * dy };
}

export function openAnalysis(host: Host, preset: Panel["demo"] | boolean = false) {
  const demo = preset === true ? "arrivals" : preset || undefined;
  const { en } = host,
    tr = (a: string, b: string) => (en ? b : a);
  const samples = {
    arrivals: { scene: example, title: tr("示例 · 到达厅", "Sample · Arrivals"), id: "analysis-sample" },
    pursuit: { scene: pursuitExample, title: tr("示例 · 追击与搜寻", "Sample · Pursuit"), id: "analysis-pursuit" },
    atlas: { scene: atlasExample, title: tr("图册示例 · T2 航站楼", "Atlas · T2 terminal"), id: "analysis-atlas" },
  };
  const source = demo ? samples[demo].scene(en) : host.scene;
  const title = demo ? samples[demo].title : host.title;
  const level = demo ? 1 : host.level;
  const root = document.createElement("dialog");
  root.id = demo ? samples[demo].id : "analysis-editor";
  root.className = "an-editor";
  root.lang = en ? "en" : "zh-CN";
  root.setAttribute("aria-label", tr("关卡分析", "Level analysis"));
  const tabs: Record<Tab, string> = {
    routes: tr("动线", "Routes"),
    actors: tr("感知", "Senses"),
    poi: tr("点位", "POI"),
    layers: tr("图层", "Layers"),
    profile: tr("参数", "Profiles"),
    export: tr("导出", "Export"),
    visits: tr("进场模拟", "POI runs"),
  };
  root.innerHTML = `
  <div class="an-top">
   <button data-act="close">← ${demo ? tr("退出示例", "Exit sample") : tr("返回绘图", "Back")}</button>
   <strong>${tr("关卡分析", "Analysis")}</strong><span class="an-file"></span>
   <div class="an-history"><button data-act="undo" aria-label="${tr("撤销", "Undo")}">↶</button><button data-act="redo" aria-label="${tr("重做", "Redo")}">↷</button></div>
   <button data-act="demo">${tr("试用示例", "Sample")}</button><button data-act="save" class="an-primary">${tr("导出工程", "Save JSON")}</button>
  </div>
  <div class="an-workspace">
   <div class="an-left">
    <div class="an-stage"><canvas tabindex="0" aria-label="${tr("分析画布", "Analysis canvas")}"></canvas>
     <div class="an-hud"><button data-act="fit">${tr("全图", "Fit")}</button><button data-act="minus">−</button><button data-act="plus">＋</button><output class="an-scale"></output></div>
     <div class="an-tip"></div><div class="an-msg" role="status" hidden></div>
    </div>
    <div class="an-key"></div>
    <div class="an-play">
     <button data-act="play" class="an-primary"></button><button data-act="rewind" aria-label="${tr("回到起点", "Rewind")}">↤</button>
     <input type="range" aria-label="${tr("模拟时间", "Time")}" min="0" step=".01" value="0"><output class="an-time"></output>
     <select aria-label="${tr("倍速", "Rate")}">${[0.25, 0.5, 1, 2, 4].map((n) => '<option value="' + n + '">' + n + "×</option>").join("")}</select><b class="an-state"></b>
    </div>
   </div>
   <aside class="an-rail">
    <div class="an-tabs">${Object.entries(tabs)
      .map(([id, name]) => '<button data-tab="' + id + '">' + name + "</button>")
      .join("")}</div>
    <div class="an-panel"></div>
    <div class="an-tail"><label><input type="checkbox"> ${tr("在绘图时预览分析结果", "Preview while drawing")}</label></div>
   </aside>
  </div>`;
  document.body.append(root);
  const get = <T extends HTMLElement = HTMLElement>(s: string) => root.querySelector<T>(s)!;
  const cmd = (k: string) => get<HTMLButtonElement>('[data-act="' + k + '"]');
  const canvas = get<HTMLCanvasElement>("canvas"),
    ctx = canvas.getContext("2d")!;
  const side = get(".an-panel"),
    timeline = get<HTMLInputElement>(".an-play input"),
    rate = get<HTMLSelectElement>(".an-play select"),
    preview = get<HTMLInputElement>(".an-tail input");
  type Snapshot = { data: Analysis; selected: string; actor: string };
  const cam = new Camera(),
    history: Snapshot[] = [],
    future: Snapshot[] = [];
  let width = 0,
    height = 0,
    pixelRatio = 1,
    scene = source,
    time = 0,
    frame = analyze(scene, time);
  let selected = scene.data.routes[0]?.id ?? "",
    actor = scene.data.actors[0]?.id ?? "",
    node = 0,
    query: Pt | undefined;
  let tab: Tab = demo === "pursuit" || demo === "atlas" ? "visits" : "routes",
    mode = "",
    sample = 10,
    snap = false,
    draft: Pt[] = [],
    cursor: Pt | undefined;
  let dirty = true,
    playing = false,
    prev = 0,
    lastUpdate = 0,
    raf = 0,
    msgTimer = 0;
  let press:
    | {
        start: Pt;
        base: Pt;
        type: "vertex" | "actor" | "pan" | "other";
        before: Analysis;
        dragged: boolean;
        id: number;
      }
    | undefined;
  type Hit = { index: number; id: string; type: "actor" | "vertex" | "edge"; projected?: Pt };
  let filtered = baseLayers(scene);
  const base = new CellLayer();
  base.load(filtered.cells);
  const stage = get(".an-stage"),
    status = statusNames(en);
  const target = () => scene.data.routes.find((r) => r.id === selected);
  const visit = new VisitPanel(en, stage);
  const duration = () =>
    tab === "visits"
      ? (visit.run?.duration ?? 0)
      : (frame.results.find((x) => x.id === selected)?.length ?? 0) / scene.speed || scene.data.heatSeconds;
  const toScreen = (p: Pt) => cam.worldToScreen(p.x, p.y);
  const toWorld = (p: Pt) => cam.screenToWorld(p.x, p.y);
  const screen = (e: MouseEvent) => {
    const b = canvas.getBoundingClientRect();
    return { x: e.clientX - b.left, y: e.clientY - b.top };
  };
  const gridPoint = (p: Pt) => {
    const step = levelStep(finestLevel(cam.zoom));
    return snap ? { x: Math.round(p.x / step) * step, y: Math.round(p.y / step) * step } : p;
  };
  let autoFit = true;
  const widthKey = () => width + "x" + height;
  function notify(msg: string) {
    const e = get(".an-msg");
    e.textContent = msg;
    e.hidden = false;
    clearTimeout(msgTimer);
    msgTimer = window.setTimeout(() => (e.hidden = true), 3500);
  }
  function resize() {
    const before = widthKey(),
      center = toWorld({ x: width / 2, y: height / 2 });
    width = stage.clientWidth;
    height = stage.clientHeight;
    pixelRatio = Math.min(devicePixelRatio || 1, 2);
    if (width && height) {
      canvas.width = Math.round(width * pixelRatio);
      canvas.height = Math.round(height * pixelRatio);
      if (autoFit) fit();
      else if (before !== "0x0") cam.centerOn(center.x, center.y, width / 2, height / 2);
    }
    dirty = true;
  }
  function fit() {
    autoFit = true;
    let x = Infinity,
      y = Infinity,
      X = -Infinity,
      Y = -Infinity;
    const add = (a: number, b: number) => {
      x = Math.min(x, a);
      y = Math.min(y, b);
      X = Math.max(X, a);
      Y = Math.max(Y, b);
    };
    for (const c of scene.cells) {
      const s = levelStep(c.k);
      add(c.i * s, c.j * s);
      add((c.i + 1) * s, (c.j + 1) * s);
    }
    for (const b of [...scene.vectors.map(vectorBounds), ...scene.images.map(refImageBounds)]) {
      add(b.x0, b.y0);
      add(b.x1, b.y1);
    }
    for (const p of [...scene.icons, ...scene.notes, ...scene.data.actors]) add(p.x, p.y);
    for (const r of scene.data.routes) for (const p of r.points) add(p.x, p.y);
    if (tab === "visits") for (const p of scene.data.visit.points) add(p.x, p.y);
    for (const r of scene.data.poi.regions) {
      add(r.a.x, r.a.y);
      add(r.b.x, r.b.y);
    }
    if (Number.isFinite(x)) {
      cam.zoom = Math.max(
        1e-6,
        Math.min(1e9, (width - 70) / Math.max(X - x, 128), (height - 100) / Math.max(Y - y, 128)),
      );
      cam.centerOn((x + X) / 2, (y + Y) / 2, width / 2, height / 2);
    } else {
      cam.zoom = host.view.zoom;
      cam.centerOn(host.view.x, host.view.y, width / 2, height / 2);
    }
    dirty = true;
  }
  function changeScene(data: Analysis) {
    const linked = new Map(data.actors.filter((a) => a.iconId).map((a) => [a.iconId, a]));
    const icons = source.icons.map((ic) => {
      const a = linked.get(ic.id);
      return a ? { ...ic, x: a.x, y: a.y, rot: a.rot } : ic;
    });
    scene = { ...source, data, ...motion(data), icons };
    frame = analyze(scene, time);
    filtered = baseLayers(scene);
    base.load(filtered.cells);
    dirty = true;
  }
  function chooseNext() {
    const d = scene.data;
    if (!target()) selected = d.routes[0]?.id ?? "";
    if (!d.actors.some((a) => a.id === actor)) actor = d.actors[0]?.id ?? "";
    node = Math.max(0, Math.min(node, (target()?.points.length ?? 1) - 1));
  }
  function apply(data: Analysis) {
    pause();
    time = 0;
    query = undefined;
    changeScene(data);
    chooseNext();
    if (!demo) host.save(data);
    refresh();
  }
  function record(before: Analysis, data: Analysis) {
    const updated = sanitizeAnalysis(data);
    if (
      updated.routes.length !== data.routes.length ||
      updated.routes.some((r, i) => r.points.length !== data.routes[i].points.length)
    ) {
      changeScene(before);
      notify(tr("相邻节点不能重合", "Adjacent vertices must differ"));
      refresh();
      return;
    }
    if (JSON.stringify(before) === JSON.stringify(updated)) {
      changeScene(before);
      refresh();
      return;
    }
    history.push({ data: before, selected, actor });
    if (history.length > 100) history.shift();
    future.length = 0;
    apply(updated);
  }
  function commit(fn: (data: Analysis) => void) {
    const before = scene.data,
      next = copy(before);
    next.groups = Object.assign(Object.create(null), before.groups);
    fn(next);
    record(before, next);
  }
  function undo(from: Snapshot[], to: Snapshot[]) {
    const back = from.pop();
    if (!back) return;
    to.push({ data: scene.data, selected, actor });
    selected = back.selected;
    actor = back.actor;
    mode = "";
    draft = [];
    apply(back.data);
  }
  function pick(id: string, who = false) {
    pause();
    mode = "";
    draft = [];
    query = undefined;
    if (tab === "visits") visit.leave();
    if (who) {
      actor = id;
      tab = "actors";
    } else {
      selected = id;
      tab = "routes";
      node = 0;
      time = 0;
      frame = analyze(scene, 0);
    }
    refresh(true);
  }
  function setMode(v: string) {
    pause();
    mode = v;
    query = undefined;
    cursor = undefined;
    draft = [];
    refresh();
    canvas.focus({ preventScroll: true });
  }
  function setTab(k: Tab) {
    pause();
    if (tab === "visits" || k === "visits") {
      visit.leave();
      time = 0;
      frame = analyze(scene, 0);
    }
    tab = k;
    mode = "";
    draft = [];
    query = undefined;
    refresh(true);
  }
  function back() {
    draft.pop();
    refresh();
  }
  function finish() {
    if (draft.length < 2) {
      notify(tr("至少需要两个不同的点", "Add at least two different points"));
      return;
    }
    const points = draft;
    draft = [];
    mode = "";
    selected = uid();
    node = 0;
    commit((d) => {
      d.show.routes = true;
      d.routes.push({
        id: selected,
        name: tr("动线 ", "Route ") + (d.routes.length + 1),
        points,
        visible: true,
        category: "main",
        arrows: true,
        dashed: false,
        color: "#5ca7fa",
      });
    });
  }
  function sampleOpener(id: "pursuit" | "atlas") {
    if (document.getElementById(samples[id].id)) return;
    return () => {
      pause();
      openAnalysis(host, id);
    };
  }
  function tools(): Panel {
    return {
      scene,
      get frame() {
        return frame;
      },
      selected,
      mode,
      en,
      title,
      level,
      images: host.images,
      actor,
      node,
      query,
      sample,
      tab,
      commit,
      refresh,
      setMode,
      pick,
      setTab,
      setNode(i) {
        node = i;
        refresh();
      },
      setSample(m) {
        sample = m;
        refresh();
      },
      message: notify,
      showDemo: () => cmd("demo").click(),
      demo,
      showPursuit: sampleOpener("pursuit"),
      showAtlas: sampleOpener("atlas"),
      draft: draft.length,
      finish,
      back,
      snap,
      toggleSnap() {
        snap = !snap;
        refresh();
      },
      focus(p) {
        autoFit = false;
        cam.centerOn(p.x, p.y, width / 2, height / 2);
        dirty = true;
      },
    };
  }
  const entries: [EntryView, HTMLButtonElement][] = [];
  if (demo === "arrivals") {
    const bar = document.createElement("div");
    bar.className = "an-entries";
    bar.setAttribute("role", "group");
    bar.setAttribute("aria-label", tr("入口视角", "Entry views"));
    get(".an-history").before(bar);
    const views = {
      south: tr("南门视角", "South view"),
      east: tr("东门视角", "East view"),
      both: tr("双线对比", "Both routes"),
    };
    for (const view of Object.keys(views) as EntryView[]) {
      const b = document.createElement("button");
      b.type = "button";
      b.textContent = views[view];
      b.dataset.entry = view;
      b.title =
        view === "both"
          ? tr("保留当前敌人，显示两条进场路线", "Show both routes with the current enemies")
          : tr("切换入口路线、观察点和敌人", "Switch entry route, observer and enemy");
      b.onclick = () => {
        if (tab === "visits" && view !== "both") {
          mode = "";
          selected = view;
          actor = sampleViews[view].guard;
          commit((data) => {
            setEntryView(data, view);
            data.visit.route = view;
          });
          fit();
          return;
        }
        commit((data) => setEntryView(data, view));
        if (view !== "both") actor = sampleViews[view].guard;
        pick(view === "both" ? (selected === "east" ? "east" : "south") : view);
        fit();
      };
      bar.append(b);
      entries.push([view, b]);
    }
  }
  function refresh(reset = false) {
    const scroll = reset ? 0 : side.scrollTop;
    const folds = Array.from(side.querySelectorAll("details")).map((a) => a.open);
    cmd("undo").disabled = !history.length;
    cmd("redo").disabled = !future.length;
    if (demo === "arrivals") {
      const { actors, routes, show } = scene.data;
      const visible = (id: string) => show.routes && routes.some((r) => r.id === id && r.visible);
      for (const [view, b] of entries) {
        const pair = view === "both" ? undefined : sampleViews[view];
        const required = pair ? [view] : ["south", "east"];
        b.disabled =
          !required.every((id) => routes.some((r) => r.id === id)) ||
          !!(pair && !actors.some((a) => a.id === pair.observer));
        const on =
          required.every(visible) &&
          (!pair ||
            (!visible(view === "south" ? "east" : "south") &&
              [pair.guard, pair.observer].every((id) => actors.some((a) => a.id === id && a.active))));
        b.setAttribute("aria-pressed", String(tab === "visits" ? (scene.data.visit.route || selected) === view : on));
      }
    }
    root
      .querySelectorAll<HTMLButtonElement>("[data-tab]")
      .forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.tab === tab)));
    side.replaceChildren();
    const t = tools();
    if (tab === "visits")
      visit.render(side, t, (value) => {
        pause();
        time = value;
      }, play, pause);
    else if (tab === "poi") poiPanel(side, t);
    else if (tab === "export") exportTab(side, t);
    else panel(side, t);
    if (!reset && tab !== "poi")
      side.querySelectorAll("details").forEach((a, i) => {
        if (i < folds.length) a.open = folds[i];
      });
    side.scrollTop = scroll;
    const key = get(".an-key");
    key.replaceChildren();
    if (scene.data.show.colorize && scene.data.show.routes && frame.actors.some((a) => a.kind === "enemy")) {
      for (const i of [1, 2, 3, 0]) {
        const span = document.createElement("span"),
          icon = document.createElement("i");
        icon.style.background = inks[i];
        span.append(icon, status[i]);
        key.append(span);
      }
    }
    const hint = document.createElement("span");
    hint.textContent = tr("听力　实线步行 · 虚线奔跑", "Hearing · walk solid / run dashed");
    if (scene.data.show.hearing && frame.actors.some((a) => a.kind === "enemy")) key.append(hint);
    if (!key.children.length)
      key.textContent = tr("空白处拖动平移 · 滚轮缩放", "Drag empty space to pan · Wheel to zoom");
    if (tab === "visits") visit.key(key);
    const tip = get(".an-tip");
    tip.textContent =
      mode === "route"
        ? tr("点选路径 · 双击完成", "Click vertices · Double-click to finish")
        : mode === "probe"
          ? tr("点击取点", "Click to probe")
          : mode.startsWith("poi:")
            ? tr("按面板提示在画布取点", "Pick points as shown in the panel")
            : mode
              ? tr("点选位置", "Click to place")
              : "";
    tip.hidden = !mode;
    canvas.style.cursor = mode ? "crosshair" : "grab";
    timeline.max = String(duration());
    cmd("play").disabled = timeline.disabled = tab === "visits" && (!visit.run || visit.editing);
    cmd("rewind").disabled = timeline.disabled;
    dirty = true;
    if (!root.contains(document.activeElement)) canvas.focus({ preventScroll: true });
  }
  function pause() {
    playing = false;
    dirty = true;
  }
  function play() {
    if (cmd("play").disabled) return;
    if (playing) {
      pause();
      if (tab !== "export" && tab !== "visits") refresh();
      return;
    }
    if (mode) setMode("");
    if (tab !== "visits" && target() && (!target()?.visible || !scene.data.show.routes)) {
      commit((d) => {
        d.show.routes = true;
        d.routes.find((r) => r.id === selected)!.visible = true;
      });
    }
    if (time >= duration() - 0.001) {
      time = 0;
      visit.reviewing = false;
    }
    playing = true;
    prev = performance.now();
    dirty = true;
  }
  function draw() {
    if (!width || !height) return;
    ctx.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
    ctx.fillStyle = "#161e26";
    ctx.fillRect(0, 0, width, height);
    ctx.save();
    if (scene.data.show.structure) drawRefImages(ctx, cam, scene.images, host.images);
    base.draw(ctx, cam, width, height);
    drawGrid(ctx, cam, width, height);
    drawVectors(ctx, cam, filtered.vectors);
    const state = get(".an-state");
    state.textContent = "";
    state.style.color = "";
    if (tab === "visits") {
      if (scene.data.show.structure) drawNotes(ctx, cam, scene.notes);
      visit.draw(ctx, cam, time, width, height, state);
    } else {
      drawIcons(ctx, cam, filtered.icons, (id) => host.images.get(id));
      drawAnalysis(ctx, cam, scene, frame, width, height);
      if (scene.data.show.structure) drawNotes(ctx, cam, scene.notes);
      drawPoi(ctx, cam, scene, frame);
    }
    ctx.restore();
    ctx.save();
    const dot = (p: Pt, r: number, color: string) => {
      const q = toScreen(p);
      ctx.beginPath();
      ctx.arc(q.x, q.y, r, 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.fill();
      ctx.strokeStyle = "#fff";
      ctx.lineWidth = 2;
      ctx.stroke();
    };
    const line = (pts: Pt[]) => {
      ctx.beginPath();
      pts.forEach((p, i) => {
        const q = toScreen(p);
        if (!i) ctx.moveTo(q.x, q.y);
        else ctx.lineTo(q.x, q.y);
      });
      ctx.setLineDash([6, 5]);
      ctx.strokeStyle = "#82eced";
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.setLineDash([]);
    };
    const r = target(),
      obs = frame.actors.find((a) => a.id === actor) ?? scene.data.actors.find((a) => a.id === actor);
    if (tab !== "visits" && r && r.visible && scene.data.show.routes) {
      if (tab === "routes" && !mode && !playing && time === 0)
        r.points.forEach((p, i) => dot(p, i === node ? 6 : 4, i === node ? "#10bdb4" : "#182737"));
      if (playing || time > 0) {
        const p = atDistance(r, time * scene.speed, scene.scale),
          s = sense(scene, frame, p);
        dot(p, 8, inks[s]);
        state.textContent = status[s];
        state.style.color = s === 0 ? "#bacbd4" : inks[s];
      }
    }
    if (tab === "actors" && obs) {
      if (!obs.active) dot(obs, 6, "#394855");
      const q = toScreen(obs);
      ctx.beginPath();
      ctx.arc(q.x, q.y, 16, 0, Math.PI * 2);
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = "#e1eef6";
      ctx.stroke();
      if (query) {
        line([obs, query]);
        dot(query, 5, "#276493");
      }
      if (obs.kind === "observer" && obs.active && scene.data.show.observer) {
        ctx.beginPath();
        ctx.arc(
          q.x,
          q.y,
          (Math.min(sample, obs.range) * cam.zoom) / scene.scale,
          ((obs.rot - obs.fov / 2) * Math.PI) / 180,
          ((obs.rot + obs.fov / 2) * Math.PI) / 180,
        );
        ctx.setLineDash([5, 5]);
        ctx.strokeStyle = "#6eeddd";
        ctx.stroke();
        ctx.setLineDash([]);
      }
    }
    if (draft.length) {
      line([...draft, ...(cursor ? [gridPoint(cursor)] : [])]);
      draft.forEach((p) => dot(p, 4, "#139997"));
    }
    if (mode.startsWith("poi:") && cursor) drawPoiDraft(ctx, cam, tools(), cursor);
    ctx.restore();
    get(".an-scale").textContent =
      fmt(cam.zoom * 100, 1) + "%　" + fmt(CELL_SIZE * scene.scale, 6) + " m " + tr("/ 格", "/ cell");
    timeline.value = String(time);
    const precision = tab === "visits" ? 2 : 1;
    get(".an-time").textContent = fmt(time, precision) + " / " + fmt(duration(), precision) + " s";
    cmd("play").textContent = playing ? tr("暂停", "Pause") : tr("播放", "Play");
  }
  function tick(now: number) {
    if (playing) {
      time = Math.min(duration(), time + Math.min((now - prev) / 1000, 0.2) * +rate.value);
      prev = now;
      dirty = true;
      if (time >= duration()) {
        pause();
        if (tab !== "visits") {
          frame = analyze(scene, time);
          if (tab !== "export") refresh();
        }
      }
    }
    if (dirty) {
      dirty = false;
      if (tab !== "visits") frame = analyze(scene, time);
      draw();
      if ((playing || time > 0) && now - lastUpdate > 180) {
        lastUpdate = now;
        const s = get("[data-live=summary]"),
          r = frame.results.find((x) => x.id === selected);
        if (s && r) liveStats(s, r, scene.speed, en);
      }
    }
    raf = requestAnimationFrame(tick);
  }
  function hit(p: Pt): Hit | undefined {
    if (tab === "visits") return;
    const tol = 10 / cam.zoom;
    const r = target();
    if (tab === "routes" && r?.visible && scene.data.show.routes) {
      const i = r.points.findIndex((v) => dist(v, p) < tol);
      if (i >= 0) return { type: "vertex", index: i, id: r.id };
    }
    for (const a of frame.actors) {
      if ((a.kind === "enemy" ? scene.data.show.enemies : scene.data.show.observer) && dist(a, p) < tol * 1.45)
        return { type: "actor", id: a.id, index: 0 };
    }
    if (scene.data.show.routes)
      for (const route of [...scene.data.routes].reverse()) {
        if (!route.visible) continue;
        for (let i = 1; i < route.points.length; i++) {
          const projected = closest(p, route.points[i - 1], route.points[i]);
          if (dist(projected, p) < tol) return { type: "edge", id: route.id, index: i, projected };
        }
      }
  }
  function pointClick(p: Pt) {
    if (tab === "visits") return visit.click(tools(), p, 14 / cam.zoom);
    if (mode.startsWith("poi:")) {
      poiClick(tools(), p);
      return;
    }
    if (mode === "probe") {
      query = p;
      refresh();
      return;
    }
    p = gridPoint(p);
    if (mode === "route") {
      if (!draft.length || dist(draft[draft.length - 1], p) * cam.zoom > 2) draft.push(p);
      refresh();
      return;
    }
    if (mode === "enemy" || mode === "observer") {
      const a = createActor(
        mode,
        p,
        scene.data.profile,
        (mode === "enemy" ? tr("敌人 ", "Enemy ") : tr("观察点 ", "View ")) + String(scene.data.actors.length + 1),
      );
      actor = a.id;
      mode = "";
      commit((d) => {
        d.actors.push(a);
        if (a.kind === "enemy") d.show.enemies = true;
        else d.show.observer = true;
      });
    }
  }
  let lastEdge: { time: number; id: string; p: Pt } | undefined;
  const touches = new Map<number, Pt>();
  let pinch: { gap: number; mid: Pt } | undefined;
  const gesture = () => {
    const [a, b] = Array.from(touches.values());
    return { gap: Math.max(1, dist(a, b)), mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } };
  };
  function stopPress() {
    if (press?.dragged && (press.type === "actor" || press.type === "vertex")) changeScene(press.before);
    press = undefined;
    dirty = true;
  }
  canvas.onpointerdown = (e) => {
    if (e.button === 2) {
      if (mode === "route") back();
      else if (mode) setMode("");
      return;
    }
    canvas.focus({ preventScroll: true });
    canvas.setPointerCapture(e.pointerId);
    const s = screen(e),
      p = toWorld(s);
    if (e.pointerType === "touch") {
      touches.set(e.pointerId, s);
      if (touches.size >= 2) {
        stopPress();
        pinch = gesture();
        return;
      }
    }
    if (press) return;
    const h = !mode && e.button === 0 ? hit(p) : undefined;
    let type: "vertex" | "actor" | "pan" | "other" =
      (mode || (tab === "visits" && visit.editing)) && e.button === 0 ? "other" : "pan";
    if (h) {
      pause();
      if (h.type === "actor") {
        pick(h.id, true);
        if (!scene.data.actors.find((a) => a.id === h.id)?.patrol) type = "actor";
      } else if (h.type === "vertex") {
        node = h.index;
        type = "vertex";
        refresh();
      } else {
        pick(h.id);
        if (lastEdge?.id === h.id && e.timeStamp - lastEdge.time < 450 && dist(s, lastEdge.p) < 8 && h.projected) {
          node = h.index;
          commit((d) => d.routes.find((v) => v.id === h.id)!.points.splice(h.index, 0, h.projected!));
          lastEdge = undefined;
        } else lastEdge = { time: e.timeStamp, id: h.id, p: s };
      }
    }
    press = { start: s, base: { x: cam.x, y: cam.y }, before: scene.data, type, id: e.pointerId, dragged: false };
  };
  canvas.onpointermove = (e) => {
    const s = screen(e);
    cursor = toWorld(s);
    if (touches.has(e.pointerId)) touches.set(e.pointerId, s);
    if (pinch && touches.size >= 2) {
      autoFit = false;
      const g = gesture();
      cam.panBy(g.mid.x - pinch.mid.x, g.mid.y - pinch.mid.y);
      cam.zoomAt(g.mid.x, g.mid.y, (cam.zoom * g.gap) / pinch.gap);
      pinch = g;
      dirty = true;
      return;
    }
    if (!press || press.id !== e.pointerId) {
      if (mode) dirty = true;
      return;
    }
    if (!press.dragged && dist(s, press.start) < 4) return;
    press.dragged = true;
    if (press.type === "pan" || press.type === "other") {
      autoFit = false;
      cam.x = press.base.x + (press.start.x - s.x) / cam.zoom;
      cam.y = press.base.y + (press.start.y - s.y) / cam.zoom;
    } else {
      const next = copy(press.before),
        p = gridPoint(cursor);
      if (press.type === "vertex") next.routes.find((r) => r.id === selected)!.points[node] = p;
      else Object.assign(next.actors.find((a) => a.id === actor)!, p);
      changeScene(next);
    }
    dirty = true;
  };
  canvas.onpointerup = (e) => {
    if (e.pointerType === "touch") cursor = undefined;
    touches.delete(e.pointerId);
    if (touches.size < 2) pinch = undefined;
    if (!press || press.id !== e.pointerId) return;
    const { dragged, type, before } = press;
    press = undefined;
    if (dragged && (type === "actor" || type === "vertex")) {
      const pts = target()?.points;
      if (type === "vertex" && pts?.some((p, i) => i && dist(p, pts[i - 1]) < 1e-8)) {
        changeScene(before);
        notify(tr("相邻节点不能重合", "Adjacent vertices must differ"));
        refresh();
      } else record(before, scene.data);
    } else if (!dragged && type === "other") pointClick(toWorld(screen(e)));
  };
  canvas.onpointercancel = (e) => {
    cursor = undefined;
    touches.delete(e.pointerId);
    pinch = undefined;
    stopPress();
  };
  canvas.oncontextmenu = (e) => e.preventDefault();
  canvas.ondblclick = (e) => {
    e.preventDefault();
    if (mode === "route" && draft.length > 1) finish();
  };
  canvas.onwheel = (e) => {
    autoFit = false;
    e.preventDefault();
    const p = screen(e);
    cam.zoomAt(p.x, p.y, cam.zoom * Math.exp(-e.deltaY * (e.deltaMode ? 0.03 : 0.0015)));
    dirty = true;
  };
  const resizeObserver = new ResizeObserver(resize);
  function leave() {
    visit.leave();
    stopPress();
    pause();
    cancelAnimationFrame(raf);
    clearTimeout(msgTimer);
    resizeObserver.disconnect();
    root.close();
    root.remove();
    if (!demo) host.close(preview.checked);
  }
  root.oncancel = (e) => {
    e.preventDefault();
    if (mode) setMode("");
    else leave();
  };
  root.onkeydown = (e) => {
    e.stopPropagation();
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
      e.preventDefault();
      if (e.target instanceof HTMLInputElement) e.target.blur();
      cmd("save").click();
      return;
    }
    if (
      e.target instanceof HTMLInputElement ||
      e.target instanceof HTMLTextAreaElement ||
      e.target instanceof HTMLSelectElement
    ) {
      if (e.key === "Enter" && e.target instanceof HTMLInputElement) e.target.blur();
      return;
    }
    if (e.key === "Enter" && mode === "route") {
      e.preventDefault();
      finish();
    }
    if (e.key === "Backspace" && mode === "route") {
      e.preventDefault();
      back();
    }
    if (e.key === " " && e.target === canvas) {
      e.preventDefault();
      play();
    }
    if ((e.ctrlKey || e.metaKey) && ["z", "y"].includes(e.key.toLowerCase())) {
      e.preventDefault();
      cmd(e.shiftKey || e.key.toLowerCase() === "y" ? "redo" : "undo").click();
    }
  };
  cmd("undo").onclick = () => undo(history, future);
  cmd("redo").onclick = () => undo(future, history);
  cmd("save").onclick = () => {
    if (!demo) {
      void host.exportProject();
      return;
    }
    const project = {
      format: PROJECT_FORMAT,
      version: PROJECT_VERSION,
      name: title,
      exportedAt: new Date().toISOString(),
      currentFloor: 1,
      grid: { cellSize: 32, subdivision: 10 },
      view: { ...toWorld({ x: width / 2, y: height / 2 }), zoom: cam.zoom },
      metersPerCell: 1,
      legend: scene.legend,
      floors: [
        {
          level: 1,
          cells: scene.cells,
          vectors: scene.vectors,
          icons: scene.icons,
          notes: [],
          images: [],
          analysis: scene.data,
        },
      ],
      images: {},
      customIcons: [],
      iconLabels: {},
    };
    const url = URL.createObjectURL(new Blob([JSON.stringify(project, null, 2)], { type: "application/json" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = demo + ".json";
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 3000);
  };
  cmd("close").onclick = leave;
  cmd("demo").hidden = !!demo;
  cmd("demo").onclick = () => {
    pause();
    if (!demo) openAnalysis(host, "arrivals");
  };
  cmd("fit").onclick = fit;
  for (const k of ["minus", "plus"])
    cmd(k).onclick = () => {
      autoFit = false;
      cam.zoomAt(width / 2, height / 2, cam.zoom * (k === "minus" ? 0.8 : 1.25));
      dirty = true;
    };
  cmd("play").onclick = play;
  cmd("rewind").onclick = () => {
    visit.reviewing = false;
    pause();
    time = 0;
    if (tab !== "visits") {
      frame = analyze(scene, 0);
      refresh();
    }
  };
  timeline.oninput = () => {
    pause();
    time = timeline.valueAsNumber;
    if (tab !== "visits") frame = analyze(scene, time);
    else if (time + 0.01 >= duration()) time = duration();
    dirty = true;
  };
  timeline.onchange = () => {
    if (tab !== "export" && tab !== "visits") refresh();
  };
  rate.value = "1";
  preview.checked = host.preview;
  get(".an-tail").hidden = !!demo;
  root
    .querySelectorAll<HTMLButtonElement>("[data-tab]")
    .forEach((b) => (b.onclick = () => setTab(b.dataset.tab as Tab)));
  get(".an-file").textContent = title + "  /  " + floorName(level);
  root.showModal();
  resize();
  fit();
  refresh(true);
  resizeObserver.observe(stage);
  raf = requestAnimationFrame(tick);
  if (scene.images.length) Promise.all(scene.images.map((img) => host.images.ready(img.id))).then(() => (dirty = true));
}
