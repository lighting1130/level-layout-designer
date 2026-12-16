import { categories, colors, createActor, defaultProfile, sampleSpawns } from "./model";
import { heatAt, probe, sense, sightAngles, traversal } from "./engine";
import { inks, type Tools, type Actor, type Pt, type Profile, type Route, type Layers, type Result } from "./types";

export type Tab = "routes" | "actors" | "poi" | "layers" | "profile" | "export" | "visits";
export interface Panel extends Tools {
  actor: string;
  node: number;
  query?: Pt;
  sample: number;
  tab: Tab;
  pick: (id: string, actor?: boolean) => void;
  setSample: (value: number) => void;
  setTab: (tab: Tab) => void;
  setNode: (i: number) => void;
  showDemo: () => void;
  demo?: "arrivals" | "pursuit" | "atlas";
  showPursuit?: () => void;
  showAtlas?: () => void;
  draft: number;
  finish: () => void;
  back: () => void;
  focus: (p: Pt) => void;
  snap: boolean;
  toggleSnap: () => void;
}
export const fmt = (v: number, d = 2) => String(Number(v.toFixed(d)));
export const statusNames = (en: boolean) =>
  en ? ["Neither", "Seen only", "Heard only", "Both"] : ["均未察觉", "仅看见", "仅听见", "看见且听见"];
const dist = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y);

export function panel(host: HTMLElement, t: Panel) {
  const { en, scene, frame, commit } = t,
    d = scene.data,
    profile = d.profile;
  const tr = (zh: string, eng: string) => (en ? eng : zh);
  const route = d.routes.find((r) => r.id === t.selected),
    actor = d.actors.find((a) => a.id === t.actor);
  const result = frame.results.find((r) => r.id === t.selected);
  const labels = en ? ["Main", "Side", "Search", "Exit", "Patrol"] : ["主任务", "支线", "搜索", "撤离", "巡逻"];
  const states = statusNames(en);
  function el<K extends keyof HTMLElementTagNameMap>(root: HTMLElement, tag: K, content = "", css = "") {
    const node = document.createElement(tag);
    if (content) node.textContent = content;
    if (css) node.className = css;
    root.append(node);
    return node;
  }
  const row = (a = host) => el(a, "div", "", "an-row");
  const head = (s: string, root = host) => el(root, "h3", s, "an-head");
  const help = (a: string, root = host) => el(root, "p", a, "an-help");
  function btn(root: HTMLElement, name: string, action: () => void, css = "") {
    const b = el(root, "button", name, css);
    b.type = "button";
    b.onclick = action;
    return b;
  }
  function num(
    root: HTMLElement,
    label: string,
    value: number,
    set: (x: number) => void,
    min = 0,
    max = 1e4,
    step = 0.1,
  ) {
    const l = el(root, "label", "", "an-field");
    el(l, "span", label);
    const n = el(l, "input");
    n.type = "number";
    n.min = String(min);
    n.max = String(max);
    n.step = String(step);
    n.value = fmt(value, 5);
    n.onchange = () => {
      if (!Number.isFinite(n.valueAsNumber)) {
        n.value = String(value);
        return;
      }
      set(Math.min(max, Math.max(min, n.valueAsNumber)));
    };
    return n;
  }
  function text(root: HTMLElement, label: string, value: string, set: (x: string) => void) {
    const l = el(root, "label", "", "an-field");
    el(l, "span", label);
    const i = el(l, "input");
    i.type = "text";
    i.maxLength = 64;
    i.value = value;
    i.onchange = () => set(i.value.trim());
    return i;
  }
  function check(root: HTMLElement, label: string, on: boolean, set: (x: boolean) => void) {
    const l = el(root, "label", "", "an-check");
    const n = el(l, "input");
    n.type = "checkbox";
    n.checked = on;
    n.onchange = () => set(n.checked);
    el(l, "span", label);
  }
  function select(root: HTMLElement, title: string, opts: string[][], id: string, on: (x: string) => void) {
    const sel = el(root, "select");
    sel.setAttribute("aria-label", title);
    for (const [val, name] of opts) sel.add(new Option(name, val));
    sel.value = id;
    sel.onchange = () => on(sel.value);
    return sel;
  }
  function section(title: string, open = false) {
    const a = el(host, "details", "", "an-fold");
    el(a, "summary", title);
    a.open = open;
    return a;
  }
  function layer(root: HTMLElement, k: keyof Layers, name: string) {
    check(root, name, d.show[k], (v) => commit((o) => (o.show[k] = v)));
  }
  function travel() {
    const m = row();
    for (const g of ["walk", "run"] as const)
      btn(
        m,
        g === "walk" ? tr("步行", "Walk") : tr("奔跑", "Run"),
        () => commit((o) => (o.gait = g)),
        g === d.gait ? "is-on" : "",
      );
    num(m, tr("负重 %", "Load %"), d.weight, (n) => commit((o) => (o.weight = n)), 0, 500, 1);
    help(
      (d.weight >= profile.threshold ? tr("高负重", "Heavy") : tr("普通", "Normal")) +
        " · " +
        fmt(scene.speed) +
        " m/s · " +
        tr("脚步声", "Footsteps") +
        " " +
        fmt(scene.radius) +
        " m",
    );
  }
  function editRoute(fn: (r: Route) => void) {
    commit((o) => fn(o.routes.find((r) => r.id === t.selected)!));
  }
  function editActor(fn: (a: Actor) => void) {
    commit((o) => fn(o.actors.find((a) => a.id === t.actor)!));
  }
  function summary(r: Result) {
    const area = el(host, "div", "", "an-summary");
    area.dataset.live = "summary";
    liveStats(area, r, scene.speed, en);
  }
  if (t.tab === "routes") {
    const running = d.gait === "run";
    const rates = running ? [profile.run, profile.heavyRun] : [profile.walk, profile.heavyWalk];
    if (route && result && !t.mode) {
      const trip = el(host, "div", "", "an-trip");
      const title = el(trip, "div");
      el(title, "span", route.name).title = route.name;
      el(title, "strong", fmt(result.length) + " m");
      const heavy = d.weight >= profile.threshold;
      const labels = [tr("普通", "Normal"), tr("高负重", "Heavy")];
      rates.forEach((speed, i) => {
        const current = i === Number(heavy);
        const cell = el(trip, "div", "", current ? "is-current" : "");
        const gait = running ? tr("奔跑", "Run") : tr("步行", "Walk");
        el(cell, "span", labels[i] + " · " + gait);
        el(cell, "strong", fmt(result.length / speed) + " s");
        cell.title = fmt(speed) + " m/s";
        if (current) cell.setAttribute("aria-current", "true");
      });
      if (!route.visible || !d.show.routes) {
        btn(
          host,
          tr("显示已选动线", "Show selected route"),
          () =>
            commit((o) => {
              o.show.routes = true;
              o.routes.find((r) => r.id === route.id)!.visible = true;
            }),
          "an-wide",
        );
      }
    }
    if (t.mode === "route") {
      head(tr("绘制动线", "Draw route") + " · " + t.draft);
      help(
        tr(
          "逐点单击，双击或回车完成。右键回退，Esc 取消。",
          "Click vertices, double-click or Enter to finish. Right-click to undo, Esc cancels.",
        ),
      );
      const m = row();
      btn(m, tr("完成", "Finish"), t.finish, "an-primary").disabled = t.draft < 2;
      btn(m, tr("撤回一点", "Back"), t.back);
      btn(m, tr("取消", "Cancel"), () => t.setMode(""));
    } else {
      const m = row();
      btn(m, tr("＋ 新建动线", "＋ Draw route"), () => t.setMode("route"), "an-primary");
      check(m, tr("吸附网格", "Snap"), t.snap, t.toggleSnap);
      if (!d.routes.length) {
        help(
          tr(
            "在地图上依次点击起点、转角和终点。可先添加敌人，也可以只测距和计时。",
            "Place a start, turns and destination. Add an enemy to measure exposure, or just check distance and time.",
          ),
        );
        btn(host, tr("试用示例关卡", "Try a sample level"), t.showDemo, "an-wide");
      }
    }
    if (d.routes.length) {
      const controls = row();
      layer(controls, "routes", tr("显示动线", "Routes"));
      layer(controls, "colorize", tr("视听着色", "Sense colors"));
      if (new Set(d.routes.map((r) => r.category)).size > 1) {
        const filters = section(tr("按类型显隐", "Filter by type"));
        for (const [index, cat] of categories.entries()) {
          const items = d.routes.filter((r) => r.category === cat);
          if (!items.length) continue;
          const line = row(filters);
          check(
            line,
            labels[index],
            items.every((r) => r.visible),
            (v) =>
              commit((o) => {
                for (const r of o.routes) if (r.category === cat) r.visible = v;
              }),
          );
          line.querySelector("input")!.indeterminate = items.some((r) => r.visible) && items.some((r) => !r.visible);
          el(line, "small", items.filter((r) => r.visible).length + " / " + items.length);
        }
      }
      const list = el(host, "div", "", "an-list");
      for (const r of d.routes) {
        const line = row(list);
        check(line, "", r.visible, (v) => commit((o) => (o.routes.find((x) => x.id === r.id)!.visible = v)));
        line.querySelector("input")!.setAttribute("aria-label", tr("显示 ", "Show ") + r.name);
        const b = btn(line, r.name, () => t.pick(r.id), r === route ? "an-name is-on" : "an-name");
        b.style.borderLeft = "4px solid " + r.color;
        const len = r.points.slice(1).reduce((s, p, i) => s + dist(p, r.points[i]), 0) * scene.scale;
        el(line, "small", fmt(len) + " m");
      }
    }
    if (route) {
      travel();
      if (result) {
        summary(result);
        if (frame.actors.some((a) => a.kind === "enemy" && a.patrol)) {
          help(
            tr(
              "上表是当前时刻的视听范围。可同时模拟双方移动，估算一次跑完全程的暴露时长。",
              "The table uses the current frame. Simulate both player and patrols to estimate exposure over a full trip.",
            ),
          );
          const output = el(host, "div");
          btn(
            output,
            tr("计算双方同时移动的结果", "Simulate full trip"),
            () => {
              const trip = traversal(scene, route);
              if (!trip) return;
              output.replaceChildren();
              const report = el(output, "div", "", "an-summary");
              liveStats(report, trip.result, scene.speed, en);
              help(tr("从 0 秒出发 · 取样 ", "Start at 0 s · Samples ") + trip.samples, output);
            },
            "an-wide",
          );
        }
      }
      const edit = section(tr("路线与节点", "Style & vertices"), true);
      const line = row(edit);
      text(line, tr("名称", "Name"), route.name, (n) => editRoute((r) => (r.name = n || route.name)));
      const color = el(line, "input");
      color.type = "color";
      color.value = route.color;
      color.title = tr("原始线色", "Route color");
      color.onchange = () =>
        commit((o) => {
          o.routes.find((r) => r.id === route.id)!.color = color.value;
          o.show.colorize = false;
        });
      const style = row(edit);
      select(
        style,
        tr("类型", "Category"),
        categories.map((k, i) => [k, labels[i]]),
        route.category,
        (v) =>
          editRoute((r) => {
            r.category = v as Route["category"];
            r.color = colors[categories.indexOf(r.category)];
          }),
      );
      check(style, tr("虚线", "Dash"), route.dashed, (v) => editRoute((r) => (r.dashed = v)));
      check(style, tr("箭头", "Arrows"), route.arrows, (v) => editRoute((r) => (r.arrows = v)));
      help(tr("拖动节点可改线，双击线段可插入节点。", "Drag vertices or double-click a segment to insert."), edit);
      const nodeLine = row(edit);
      select(
        nodeLine,
        tr("节点", "Vertex"),
        route.points.map((_, i) => [String(i), "#" + (i + 1)]),
        String(t.node),
        (n) => t.setNode(+n),
      );
      const p = route.points[t.node];
      if (p)
        for (const k of ["x", "y"] as const)
          num(
            nodeLine,
            k.toUpperCase() + " m",
            p[k] * scene.scale,
            (v) => editRoute((r) => (r.points[t.node][k] = v / scene.scale)),
            -1e8,
            1e8,
          );
      const ops = row(edit);
      btn(ops, tr("反向", "Reverse"), () =>
        commit((o) => {
          o.routes.find((r) => r.id === route.id)!.points.reverse();
          for (const ev of o.poi.events) if (ev.route === route.id) ev.at = 1 - ev.at;
        }),
      );
      btn(ops, tr("删节点", "Drop point"), () => editRoute((r) => r.points.splice(t.node, 1))).disabled =
        route.points.length <= 2;
      btn(
        ops,
        tr("删除路线", "Delete route"),
        () =>
          commit((o) => {
            o.routes = o.routes.filter((r) => r.id !== route.id);
            o.poi.events = o.poi.events.filter((e) => e.route !== route.id);
            if (o.poi.route === route.id) o.poi.route = "";
          }),
        "an-danger",
      );
      if (result) {
        const split = section(tr("分段距离与计时", "Legs & timing"));
        const table = el(split, "table");
        const top = el(table, "tr");
        for (const v of en ? ["Leg", "Length", "Normal", "Heavy"] : ["路段", "长度", "普通", "负重"]) el(top, "th", v);
        const put = (key: string, m: number) => {
          const line = el(table, "tr");
          for (const v of [key, fmt(m) + " m", ...rates.map((s) => fmt(m / s) + " s")]) el(line, "td", v);
        };
        route.points.slice(1).forEach((p, i) => put(i + 1 + "→" + (i + 2), dist(p, route.points[i]) * scene.scale));
        put("Σ", result.length);
        const ranges = section(tr("视听变化里程", "Sense intervals"));
        for (const part of result.spans) {
          const r = row(ranges);
          const sw = el(r, "i", "", "an-swatch");
          sw.style.background = inks[part.state];
          el(r, "span", states[part.state]);
          el(r, "small", fmt(part.from) + " – " + fmt(part.to) + " m");
        }
      }
      const compare = section(tr("路线对比", "Compare routes"), true);
      const tbl = el(compare, "table");
      const th = el(tbl, "tr");
      for (const v of en ? ["Route", "m", "s", "Exposed m"] : ["路线", "米", "秒", "暴露 m"]) el(th, "th", v);
      for (const item of frame.results) {
        const r = d.routes.find((x) => x.id === item.id)!;
        const line = el(tbl, "tr");
        btn(el(line, "td"), r.name, () => t.pick(r.id), "an-text");
        for (const n of [item.length, item.length / scene.speed, item.length - item.totals[0]]) el(line, "td", fmt(n));
      }
      help(
        tr("按当前帧的敌人位置计算。重叠只算一次。", "Snapshot of the current frame. Overlap counted once."),
        compare,
      );
    }
  }
  if (t.tab === "actors") {
    const add = row();
    btn(add, tr("＋ 敌人", "＋ Enemy"), () => t.setMode("enemy"), t.mode === "enemy" ? "is-on" : "");
    btn(add, tr("＋ 观察点", "＋ Observer"), () => t.setMode("observer"), t.mode === "observer" ? "is-on" : "");
    btn(
      add,
      tr("取点", "Probe"),
      () => t.setMode(t.mode === "probe" ? "" : "probe"),
      t.mode === "probe" ? "is-on" : "",
    );
    const doors = scene.icons.filter((ic) => ic.kind === "door" || ic.kind === "locked");
    if (doors.length) {
      const entry = row();
      select(
        entry,
        tr("选入口", "Door"),
        [
          ["", tr("从门口建立观察点…", "Observe from a door…")],
          ...doors.map((p, i) => [
            String(i),
            tr("门 ", "Door ") + (i + 1) + " · " + fmt(p.x * scene.scale) + ", " + fmt(p.y * scene.scale) + " m",
          ]),
        ],
        "",
        (id) => {
          if (id === "") return;
          const door = doors[+id],
            yaw = door.rot ?? 0,
            angle = (yaw * Math.PI) / 180;
          const a = createActor(
            "observer",
            { x: door.x + (0.5 * Math.cos(angle)) / scene.scale, y: door.y + (0.5 * Math.sin(angle)) / scene.scale },
            profile,
            tr("入口 ", "Entry ") + (+id + 1),
          );
          a.rot = yaw;
          commit((o) => {
            o.actors.push(a);
            o.show.observer = true;
          });
          t.pick(a.id, true);
        },
      );
    }
    if (t.mode === "enemy" || t.mode === "observer")
      help(tr("单击画布放置，随后拖动或编辑参数。", "Click the canvas to place, then drag or edit."));
    if (t.mode === "probe")
      help(tr("选择观察点或敌人后，单击画布读取视线。", "Choose a viewpoint and click on the map."));
    if (!d.actors.length)
      help(
        tr("主画布里的敌人和 Boss 会自动出现在这里。", "Enemy and Boss icons from the map are linked automatically."),
      );
    if (actor) {
      help(
        tr(
          "绿色为玩家可见区，灰蓝色为遮挡盲区，红色为敌人视野。",
          "Teal is visible to the player, slate blue marks blind spots and red marks enemy vision.",
        ),
      );
      const sel = row();
      select(
        sel,
        tr("选择对象", "Actor"),
        d.actors.map((a) => [a.id, (a.active ? "● " : "○ ") + a.name]),
        actor.id,
        (id) => t.pick(id, true),
      );
      btn(sel, tr("定位", "Locate"), () => t.focus(frame.actors.find((a) => a.id === actor.id) ?? actor));
      const basic = row();
      text(basic, tr("名称", "Name"), actor.name, (s) => editActor((a) => (a.name = s || actor.name)));
      check(basic, tr("启用", "Active"), actor.active, (on) => editActor((a) => (a.active = on)));
      const f = (
        root: HTMLElement,
        field: "eye" | "range" | "rot" | "fov" | "hearing" | "speed" | "wait" | "turn",
        label: string,
        min = 0,
        max = 10000,
      ) =>
        num(
          root,
          label,
          actor[field],
          (v) => editActor((a) => (a[field] = v)),
          min,
          max,
          field === "fov" || field === "rot" ? 1 : 0.1,
        );
      const line = row();
      f(line, "rot", tr("朝向 °", "Heading °"), 0, 360);
      f(line, "fov", tr("视角 °", "FOV °"), 1, 360);
      f(line, "range", tr("视距 m", "Range m"), 0.01);
      const line2 = row();
      f(line2, "eye", tr("视点高度 m", "Eye level m"), 0.01);
      if (actor.kind === "enemy") f(line2, "hearing", tr("听力倍率", "Hearing ×"), 0, 100);
      if (!actor.iconId)
        btn(
          line2,
          tr("删除", "Delete"),
          () => commit((o) => (o.actors = o.actors.filter((a) => a.id !== actor.id))),
          "an-danger",
        );
      help(
        tr("0° 朝右，顺时针增加。", "0° points right, clockwise.") +
          (actor.iconId ? tr(" 已关联主画布图标。", " Linked to map icon.") : ""),
      );
      const eye = frame.actors.find((x) => x.id === actor.id) ?? actor;
      if (t.query) {
        const q = t.query,
          test = probe(scene, eye, q);
        const report = el(host, "div", "", "an-summary");
        const labels = {
          visible: tr("可见", "Visible"),
          far: tr("视距外", "Too far"),
          outside: tr("视角外", "Outside FOV"),
          blocked: tr("被遮挡", "Blocked"),
        };
        el(report, "b", labels[test.state] + " · " + fmt(test.distance) + " m · " + fmt(test.angle, 1) + "°");
        if (test.state === "blocked" && test.hit != null)
          help(
            tr("首次遮挡 ", "First blocker ") + fmt(test.hit) + " m" + (test.blocker ? " · " + test.blocker : ""),
            report,
          );
        help(tr("敌人感知　", "Enemies · ") + states[sense(scene, frame, q)], report);
        if (d.show.heat) {
          const h = heatAt(scene, q);
          help(tr("累计覆盖 ", "Covered ") + fmt(h.seconds) + " s · " + tr("峰值 ", "Peak ") + h.peak, report);
        }
      }
      if (actor.kind === "observer") {
        const angles = section(tr("入口视线与盲区", "Entry angles"), true);
        num(
          row(angles),
          tr("取样距离 m", "Sample distance m"),
          Math.min(actor.range, t.sample),
          t.setSample,
          0.01,
          actor.range,
        );
        for (const z of sightAngles(scene, eye, Math.min(actor.range, t.sample))) {
          const line = row(angles);
          el(line, "span", z.visible ? tr("看见", "Visible") : tr("盲区", "Blind"));
          el(line, "small", fmt(z.from, 1) + "°  →  " + fmt(z.to, 1) + "°");
        }
      } else {
        const patrol = section(tr("巡逻与转向", "Patrol"), true);
        select(
          row(patrol),
          tr("巡逻路线", "Patrol path"),
          [["", tr("原地站立", "Stationary")], ...d.routes.map((r) => [r.id, r.name])],
          actor.patrol,
          (s) => editActor((a) => (a.patrol = s)),
        );
        if (actor.patrol) {
          const path = row(patrol);
          f(path, "speed", tr("速度 m/s", "m/s"), 0.01);
          f(path, "wait", tr("停留 s", "Wait s"));
          f(path, "turn", tr("转向 s", "Turn s"));
          help(tr("从第一点开始，按路线往返。", "Starts at the first point and patrols back and forth."), patrol);
        }
        const spawn = section(tr("刷新组", "Spawn groups"), true);
        const g = row(spawn);
        text(g, tr("组名", "Group"), actor.group, (name) => editActor((a) => (a.group = name))).placeholder = tr(
          "留空固定",
          "Blank = fixed",
        );
        if (actor.group) {
          const total = d.actors.filter((a) => a.group === actor.group).length;
          num(
            g,
            tr("抽取", "Pick") + " / " + total,
            Math.min(total, d.groups[actor.group] ?? 1),
            (n) => commit((o) => (o.groups[actor.group] = Math.round(n))),
            0,
            total,
            1,
          );
        }
        btn(spawn, tr("重新抽取各组", "Reroll groups"), () => commit((o) => sampleSpawns(o)), "an-wide");
      }
    }
    travel();
  }
  if (t.tab === "layers") {
    head(tr("楼层内容", "Floor content"));
    const names: Record<keyof Layers, string> = en
      ? {
          structure: "Structure",
          cover: "Low cover",
          enemies: "Enemies",
          items: "Loot & mechanisms",
          routes: "Paths",
          vision: "Enemy vision",
          observer: "Player vision",
          hearing: "Hearing",
          colorize: "Sense colors",
          heat: "Heat map",
          poi: "POI & links",
        }
      : {
          structure: "建筑结构",
          cover: "低矮掩体",
          enemies: "敌人",
          items: "物资与机关",
          routes: "玩家动线",
          vision: "敌人视野",
          observer: "玩家视野",
          hearing: "听力范围",
          colorize: "动线分段",
          heat: "热力图",
          poi: "POI 与机关连线",
        };
    const base: (keyof Layers)[] = ["structure", "cover", "enemies", "items"];
    const order = row();
    base.forEach((_, i) =>
      btn(order, "0" + (i + 1), () => commit((o) => base.forEach((k, j) => (o.show[k] = j <= i)))),
    );
    help(tr("按顺序叠加 1–4 层，或单独勾选。", "Stack layers 1–4 or toggle them individually."));
    for (const k of base) layer(host, k, names[k]);
    head(tr("分析图层", "Analysis overlays"));
    for (const k of ["routes", "colorize", "observer", "vision", "hearing", "heat", "poi"] as const)
      layer(host, k, names[k]);
    if (d.show.heat) {
      num(row(), tr("统计时长 s", "Heat window s"), d.heatSeconds, (n) => commit((o) => (o.heatSeconds = n)), 1, 300);
      help(
        tr(
          "颜色越实，覆盖越久。紫色表示多人重叠。取点可查时长和人数。",
          "Deeper color means longer coverage. Violet marks overlap. Probe for duration and count.",
        ),
      );
    }
    help(
      tr(
        "开关只控制显示。要排除某名敌人，请在感知页取消启用。低于默认视点高度的墙体归为低掩体。",
        "Layers only affect display. Disable an actor in Senses to exclude it. Low walls are below the default eye height.",
      ),
    );
  }
  if (t.tab === "profile") {
    head(tr("移动参数", "Movement"));
    travel();
    const fields: [keyof Omit<Profile, "name">, string, string][] = [
      ["walk", "步行 m/s", "Walk m/s"],
      ["run", "奔跑 m/s", "Run m/s"],
      ["heavyWalk", "负重步行 m/s", "Heavy walk m/s"],
      ["heavyRun", "负重奔跑 m/s", "Heavy run m/s"],
      ["walkSound", "步行声 m", "Walk sound m"],
      ["runSound", "奔跑声 m", "Run sound m"],
      ["threshold", "负重阈值 %", "Heavy at %"],
      ["noiseFactor", "负重声倍率", "Noise ×"],
      ["playerRange", "玩家视距 m", "Player range m"],
      ["playerFov", "玩家视角 °", "Player FOV °"],
      ["enemyRange", "敌人视距 m", "Enemy range m"],
      ["enemyFov", "敌人视角 °", "Enemy FOV °"],
      ["eye", "视点高度 m", "Eye height m"],
    ];
    const grid = el(host, "div", "", "an-grid");
    for (const [k, z, e] of fields) num(grid, tr(z, e), profile[k], (v) => commit((o) => (o.profile[k] = v)));
    help(
      tr(
        "视野参数用于新对象。可统一套用到已放置的对象。",
        "Vision settings apply to new actors. Apply to existing actors below.",
      ),
    );
    btn(
      host,
      tr("更新已有对象的视野", "Update existing actors"),
      () =>
        commit((o) =>
          o.actors.forEach((a) => {
            a.eye = profile.eye;
            a.range = a.kind === "enemy" ? profile.enemyRange : profile.playerRange;
            a.fov = a.kind === "enemy" ? profile.enemyFov : profile.playerFov;
          }),
        ),
      "an-wide",
    );
    head(tr("工程预设", "Profile library"));
    const line = row();
    const name = text(line, tr("预设名称", "Name"), profile.name, () => {});
    btn(
      line,
      tr("保存", "Save"),
      () => {
        const value = name.value.trim() || profile.name;
        commit((o) => {
          o.profile.name = value;
          o.presets = [...o.presets.filter((p) => p.name !== value), { ...o.profile }];
        });
      },
      "an-primary",
    );
    for (const p of d.presets) {
      const line = row();
      btn(line, p.name, () => commit((o) => (o.profile = { ...p })), "an-name");
      btn(line, tr("移除", "Remove"), () => commit((o) => (o.presets = o.presets.filter((a) => a.name !== p.name))));
    }
    btn(
      host,
      tr("恢复 T2 默认值", "Restore T2 defaults"),
      () => commit((o) => (o.profile = { ...defaultProfile })),
      "an-wide",
    );
    help(
      tr(
        "T2 为设计示例。速度与感知数值均可调整，听见不等于锁定。",
        "T2 is a design example. Speeds and ranges are adjustable. Hearing is not a guaranteed lock.",
      ),
    );
  }
}
export function liveStats(host: HTMLElement, r: Result, speed: number, en: boolean) {
  const labels = statusNames(en);
  const bar = document.createElement("div");
  bar.className = "an-strip";
  const table = document.createElement("table");
  const title = document.createElement("strong");
  title.textContent = host.dataset.live
    ? (en ? "Sense coverage · " : "视听分布 · ") + fmt(r.length) + " m"
    : fmt(r.length) + " m   /   " + fmt(r.length / speed) + " s";
  for (const { state, from, to } of r.spans) {
    const i = document.createElement("i");
    i.style.width = ((to - from) * 100) / (r.length || 1) + "%";
    i.style.background = inks[state];
    bar.append(i);
  }
  for (const k of [1, 2, 3, 0]) {
    const m = r.totals[k],
      row = table.insertRow();
    const label = row.insertCell();
    const mark = document.createElement("i");
    mark.className = "an-swatch";
    mark.style.background = inks[k];
    label.append(mark, labels[k]);
    for (const text of [fmt(m) + " m", fmt(m / speed) + " s", fmt((m * 100) / (r.length || 1), 1) + "%"])
      row.insertCell().textContent = text;
  }
  host.replaceChildren(title, bar, table);
}
