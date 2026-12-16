import "./visit.css";
import type { Camera } from "../camera";
import type { Panel } from "./panels";
import type { Pt, Scene } from "./types";
import { uid } from "./model";
import { drawVisit } from "./visit-draw";
import { normalizeVisit, rollVisit, enemyName, lootName, enemyColor } from "./visit-rules";
import { simulateVisit } from "./visit-sim";
import { compareVisits, stages, stats, summarize, nextSeed, sampleSize, type VisitSample } from "./visit-batch";
import type { Stage, EnemyKind, LootKind, VisitConfig, VisitEvent, VisitPoint, VisitRun } from "./visit-types";

function el<K extends keyof HTMLElementTagNameMap>(host: HTMLElement, tag: K, label = "", css = "") {
  const node = document.createElement(tag);
  node.textContent = label;
  node.className = css;
  host.append(node);
  return node;
}
const row = (parent: HTMLElement) => el(parent, "div", "", "an-row");
const help = (parent: HTMLElement, label: string) => el(parent, "p", label, "an-help");
function btn(parent: HTMLElement, label: string, click: () => void, css = "") {
  const b = el(parent, "button", label, css);
  b.type = "button";
  b.onclick = click;
  return b;
}
function select(parent: HTMLElement, label: string, choices: string[][], value: string, change: (v: string) => void) {
  const s = el(parent, "select");
  s.setAttribute("aria-label", label);
  for (const [v, k] of choices) s.add(new Option(k, v));
  s.value = value;
  s.onchange = () => change(s.value);
  return s;
}
function input(
  parent: HTMLElement,
  label: string,
  value: number,
  min: number,
  max: number,
  change: (n: number) => void,
  step = 1,
) {
  const i = el(el(parent, "label", label, "an-field"), "input");
  i.type = "number";
  i.min = String(min);
  i.max = String(max);
  i.step = String(step);
  i.value = String(value);
  i.onchange = () => {
    if (!Number.isFinite(i.valueAsNumber)) {
      i.value = String(value);
      return;
    }
    const n = Math.min(max, Math.max(min, i.valueAsNumber));
    change(step === 1 ? Math.round(n) : n);
  };
  return i;
}
function check(parent: HTMLElement, label: string, checked: boolean, change: (v: boolean) => void) {
  const l = el(parent, "label", "", "an-check");
  const i = el(l, "input");
  i.type = "checkbox";
  i.checked = checked;
  i.onchange = () => change(i.checked);
  l.append(label);
  return i;
}
function section(parent: HTMLElement, title: string) {
  const d = el(parent, "details", "", "an-fold");
  el(d, "summary", title);
  return d;
}
const timeText = (n?: number) => (n === undefined ? "—" : n.toFixed(2) + " s");
const eventColors = { spot: "#6be7cc", seen: "#ff8b7d", heard: "#c1a6ff", loot: "#ffcf6a" };
const enemyTypes: EnemyKind[] = ["scavenger", "scout", "guard", "elite"];
const lootTypes: LootKind[] = ["supplies", "medical", "parts", "valuable", "key"];

export class VisitPanel {
  run?: VisitRun;
  private scene?: Scene;
  private route = "";
  private config = normalizeVisit();
  private focus = "";
  editing = false;
  private blind = false;
  private buttons: HTMLButtonElement[] = [];
  private reveals: { time: number; row: HTMLElement }[] = [];
  private report?: HTMLElement;
  private curtain?: HTMLElement;
  private cancelBatch?: () => void;
  private samples?: VisitSample[];
  private tr: (zh: string, en: string) => string;
  constructor(private en: boolean) {
    this.tr = (zh, eng) => (en ? eng : zh);
  }
  leave() {
    this.cancelBatch?.();
    this.cancelBatch = undefined;
    this.editing = false;
    this.focus = "";
    this.buttons = [];
    this.reveals = [];
    this.report = this.curtain = undefined;
  }
  private label(e: VisitEvent) {
    if (e.kind === "loot") {
      const item = this.run!.roll.items.find((i) => i.id === e.id)!;
      return (item.rare ? "★ " : "") + item.name;
    }
    const enemy = this.run!.roll.enemies.find((v) => v.actor.id === e.id)!;
    const name = enemyName(enemy.kind, this.en);
    return enemy.actor.name && name !== enemy.actor.name ? name + " · " + enemy.actor.name : name;
  }
  private action(kind: VisitEvent["kind"]) {
    const tr = this.tr;
    return {
      spot: tr("你看见", "You see"),
      seen: tr("被看见", "Seen by"),
      heard: tr("被听见", "Heard by"),
      loot: tr("搜到", "Found"),
    }[kind];
  }
  draw(ctx: CanvasRenderingContext2D, cam: Camera, time: number, w: number, h: number, state: HTMLElement) {
    const { scene, run, config, editing, blind, tr } = this;
    if (!scene) return;
    drawVisit(ctx, cam, scene, config, run, time, this.en, editing, editing ? this.focus : "", w, h, blind);
    if (!run) return;
    if (editing) {
      state.textContent = tr("布点中", "Editing");
      return;
    }
    const hidden = blind && time < run.duration;
    if (!hidden) this.report?.style.setProperty("--vr-time", (time / run.duration) * 100 + "%");
    if (this.report) this.report.hidden = hidden;
    if (this.curtain) this.curtain.hidden = !hidden;
    if (hidden) for (const entry of this.reveals) entry.row.hidden = entry.time > time;
    let recent: VisitEvent | undefined;
    for (let i = 0; i < run.events.length; i++) {
      const e = run.events[i],
        active = e.time <= time && time - e.time < 0.9;
      this.buttons[i]?.classList.toggle("is-now", active);
      if (active && (!blind || e.kind === "spot" || e.kind === "loot")) recent = e;
    }
    const searching = run.events.some((e) => e.kind === "loot" && time >= e.time && time < e.time + config.search);
    state.textContent = recent
      ? this.action(recent.kind)
      : searching
        ? tr("搜索中", "Searching")
        : time >= run.duration
          ? tr("已走完", "Finished")
          : tr("行进中", "Moving");
    state.style.color = recent ? eventColors[recent.kind] : "#a7dace";
  }
  key(parent: HTMLElement) {
    const tr = this.tr;
    parent.replaceChildren();
    for (const [color, label] of [
      ["#62efc9", tr("玩家", "Player")],
      ["#ec7970", tr("圆标 · 敌人", "Enemy ○")],
      ["#86d8ff", tr("物资", "Loot")],
      ["#ffcf6a", tr("稀有 / 钥匙", "Rare / key")],
      ["#a6b6be", tr("已搜", "Found")],
    ]) {
      const s = el(parent, "span");
      const i = el(s, "i");
      i.style.background = color;
      s.append(label);
    }
  }
  click(t: Panel, p: Pt, tolerance: number) {
    if (!this.editing) return;
    const { mode, commit } = t;
    if (mode === "visit:move") {
      t.setMode("");
      commit((d) => {
        const point = d.visit.points.find((v) => v.id === this.focus);
        if (point) Object.assign(point, p);
      });
    } else if (mode === "visit:loot" || mode === "visit:enemy") {
      this.focus = uid();
      commit((d) =>
        d.visit.points.push({ ...p, id: this.focus, kind: mode === "visit:loot" ? "loot" : "enemy", type: "random" }),
      );
    } else {
      const near = this.config.points.find((v) => Math.hypot(v.x - p.x, v.y - p.y) < tolerance);
      if (near) {
        this.focus = near.id;
        t.refresh();
      }
    }
  }
  render(host: HTMLElement, t: Panel, seek: (time: number) => void) {
    const { tr, en } = this,
      { scene, commit, setMode } = t,
      d = scene.data;
    const routes = d.routes.filter((r) => r.category !== "patrol");
    const route = routes.find((r) => r.id === d.visit.route) ?? routes.find((r) => r.id === t.selected) ?? routes[0];
    const regions = d.poi.regions;
    const c = {
      ...d.visit,
      route: route?.id ?? "",
      area: regions.some((r) => r.id === d.visit.area) ? d.visit.area : "",
    };
    const set = (changes: Partial<VisitConfig>) => commit((o) => Object.assign(o.visit, changes));
    this.cancelBatch?.();
    this.cancelBatch = undefined;
    if (this.scene !== scene || this.route !== c.route) {
      this.scene = scene;
      this.route = c.route;
      this.run = route && simulateVisit(scene, route, c, rollVisit(scene, c, en));
      this.samples = undefined;
    }
    this.config = c;
    this.buttons = [];
    this.reveals = [];
    const { run } = this;
    const names: Record<Stage, string> = {
      early: tr("前期", "Early"),
      mid: tr("中期", "Mid"),
      late: tr("后期", "Late"),
    };
    const root = el(host, "div", "", "vr-panel");
    if (route) {
      const choices = row(root);
      select(
        choices,
        tr("模拟动线", "Run route"),
        routes.map((r) => [r.id, r.name]),
        route.id,
        (v) => set({ route: v }),
      ).dataset.visit = "route";
      select(
        choices,
        tr("计时区域", "Timed area"),
        [["", tr("整条动线", "Full route")], ...regions.map((r) => [r.id, r.name])],
        c.area,
        (v) => set({ area: v }),
      ).dataset.visit = "area";
      if (!run) {
        help(
          root,
          tr(
            "这条路线没有穿过所选区域。换一条动线，或选「整条动线」。",
            "This route misses the selected area. Choose another route or Full route.",
          ),
        );
      }
    } else {
      help(
        root,
        tr(
          "先在「动线」里画一条玩家路线，再放置敌人和物资。巡逻线只供敌人移动。",
          "Draw a player route first, then place enemies and loot. Patrols are reserved for enemies.",
        ),
      );
      btn(root, tr("去画动线", "Create a route"), () => t.setTab("routes"), "an-primary");
    }
    const stagesRow = row(root);
    for (const v of stages) {
      const b = btn(stagesRow, names[v], () => set({ stage: v }), c.stage === v ? "is-on" : "");
      b.dataset.stage = v;
      b.setAttribute("aria-pressed", String(c.stage === v));
    }
    const rule = c.rules[c.stage];
    const control = row(root);
    input(control, tr("种子", "Seed"), c.seed, 1, 2147483647, (seed) => set({ seed })).dataset.visit = "seed";
    btn(
      control,
      tr("再进一次", "New run"),
      () => {
        this.editing = false;
        if (t.mode) setMode("");
        set({ seed: nextSeed(c.seed) });
      },
      "an-primary",
    ).dataset.visit = "next";
    const quick = row(root);
    check(quick, tr("玩家视角", "Player view"), this.blind, (v) => {
      this.blind = v;
      this.editing = false;
      seek(0);
      setMode("");
    }).dataset.visit = "blind";
    btn(
      quick,
      this.editing ? tr("完成布点", "Done") : tr("布置点位", "Edit spawns"),
      () => {
        this.editing = !this.editing;
        seek(0);
        setMode("");
      },
      this.editing ? "is-on" : "",
    ).dataset.visit = "edit";
    if (this.editing) this.points(root, t, c);
    const rules = section(
      root,
      tr("本档规则", "Stage rules") +
        " · " +
        tr("敌人 ", "Enemy ") +
        rule.enemy +
        "%  " +
        tr("物资 ", "Loot ") +
        rule.loot +
        "%",
    );
    const odds = (parent: HTMLElement, key: keyof typeof rule, text: string) => {
      input(
        parent,
        text,
        rule[key],
        0,
        100,
        (v) => commit((o) => (o.visit.rules[c.stage][key] = v)),
        0.1,
      ).dataset.visit = key;
    };
    const a = row(rules),
      b = row(rules);
    odds(a, "enemy", tr("敌人出现 %", "Enemy spawn %"));
    odds(a, "elite", tr("其中队长 %", "Captain share %"));
    odds(b, "loot", tr("物资出现 %", "Loot spawn %"));
    odds(b, "rare", tr("其中稀有 %", "Rare share %"));
    help(
      rules,
      tr(
        "每个点先抽是否出现，再抽类型和品质。固定类型保留，钥匙必出。改进程时种子不变。",
        "Roll for presence first, then type or rarity. Fixed types stay fixed. Keys always spawn. Stage changes keep the seed.",
      ),
    );
    btn(rules, tr("重置本档概率", "Reset stage odds"), () =>
      commit((o) => (o.visit.rules[c.stage] = normalizeVisit().rules[c.stage])),
    );
    check(rules, tr("纳入地图已有敌人和物资", "Include map enemies and loot"), c.existing, (existing) =>
      set({ existing }),
    );
    help(
      rules,
      tr(
        "地图上的启用敌人、物资也按出现率抽取，保留原类型、感知、分组上限和地图物资品质。",
        "Enabled map enemies and loot use spawn odds, keeping their types, senses, group limits and map loot quality.",
      ),
    );
    const params = row(rules);
    input(params, tr("每件搜索 s", "Search s/item"), c.search, 0, 60, (search) => set({ search }), 0.1).dataset.visit =
      "search";
    input(params, tr("搜索半径 m", "Reach m"), c.radius, 0.1, 100, (radius) => set({ radius }), 0.1).dataset.visit =
      "radius";
    const gait = row(rules);
    select(
      gait,
      tr("移动", "Movement"),
      [
        ["walk", tr("步行", "Walk")],
        ["run", tr("奔跑", "Run")],
      ],
      d.gait,
      (v) => commit((o) => (o.gait = v === "walk" ? "walk" : "run")),
    );
    input(gait, tr("负重 %", "Load %"), d.weight, 0, 500, (n) => commit((o) => (o.weight = n)));
    help(
      rules,
      tr(
        "移动与负重跟动线共用。进区时开始巡逻，停下搜索时仍按当前动作音量计算。",
        "Movement and load are shared with Routes. Patrols start on entry. Searches use the same sound radius as movement.",
      ),
    );
    if (!run || this.editing) return;
    const curtain = (this.curtain = el(root, "div", "", "vr-card"));
    el(curtain, "strong", tr("沿动线探索", "Explore the route"));
    help(
      curtain,
      tr(
        "按播放开始。走完再看整局记录，或关闭玩家视角提前查看。",
        "Press Play. Finish to reveal the log or turn off Player view to review now.",
      ),
    );
    if (this.blind) {
      for (const e of run.events) {
        if (e.kind !== "spot" && e.kind !== "loot") continue;
        const line = el(
          curtain,
          "div",
          timeText(e.time) + " · " + this.action(e.kind) + " " + this.label(e),
          "vr-reveal",
        );
        line.style.color = eventColors[e.kind];
        line.hidden = true;
        this.reveals.push({ time: e.time, row: line });
      }
    }
    const report = (this.report = el(root, "div", "", "vr-report"));
    report.hidden = this.blind;
    curtain.hidden = !report.hidden;
    this.results(report, run, seek);
    this.compare(report, scene, c, run, names);
  }
  private points(root: HTMLElement, t: Panel, c: VisitConfig) {
    const { tr, en } = this;
    const box = el(root, "div", "", "vr-card vr-points");
    const actions = row(box);
    const mode = (m: string, title: string, host = actions) => {
      const active = t.mode === m;
      const b = btn(host, title, () => t.setMode(active ? "" : m), active ? "is-on" : "");
      b.dataset.mode = m;
    };
    mode("visit:enemy", tr("＋敌人点", "+ Enemy"));
    mode("visit:loot", tr("＋物资点", "+ Loot"));
    if (t.mode) btn(actions, tr("停止", "Stop"), () => t.setMode(""));
    help(
      box,
      t.mode === "visit:move"
        ? tr("点击新位置。", "Click a new location.")
        : t.mode
          ? tr("点击地图连续添加，按 Esc 停止。", "Click repeatedly to place. Use Esc to stop.")
          : tr(
              "点击虚线点编辑。敌人点放在巡逻线起点 0.5 m 内，会自动沿线巡逻。",
              "Select a dashed marker to edit. Place enemies within 0.5 m of a patrol start to follow it.",
            ),
    );
    const name = (p: VisitPoint) =>
      p.type === "random"
        ? tr("随机", "Random")
        : p.kind === "enemy"
          ? enemyName(p.type as EnemyKind, en)
          : lootName(p.type as LootKind, en);
    const p = c.points.find((v) => v.id === this.focus) ?? c.points[0];
    if (!p) return;
    this.focus = p.id;
    const fields = row(box);
    select(
      fields,
      tr("模拟点位", "Spawn point"),
      c.points.map((v, i) => [
        v.id,
        i + 1 + " · " + (v.kind === "enemy" ? tr("敌人", "Enemy") : tr("物资", "Loot")) + " · " + name(v),
      ]),
      p.id,
      (v) => {
        this.focus = v;
        t.focus(c.points.find((x) => x.id === v)!);
        t.setMode("");
      },
    ).dataset.visit = "point";
    select(
      fields,
      tr("类型", "Type"),
      [
        ["random", tr("随机", "Random")],
        ...(p.kind === "enemy"
          ? enemyTypes.map((k) => [k, enemyName(k, en)])
          : lootTypes.map((k) => [k, lootName(k, en)])),
      ],
      p.type,
      (v) => t.commit((o) => (o.visit.points.find((x) => x.id === p.id)!.type = v as VisitPoint["type"])),
    ).dataset.visit = "type";
    const edit = row(box);
    btn(edit, tr("定位", "Locate"), () => t.focus(p));
    mode("visit:move", tr("移动", "Move"), edit);
    btn(edit, tr("删除", "Delete"), () => {
      if (t.mode) t.setMode("");
      t.commit((o) => (o.visit.points = o.visit.points.filter((x) => x.id !== p.id)));
    }).dataset.visit = "remove";
  }
  private results(parent: HTMLElement, run: VisitRun, seek: (time: number) => void) {
    const { tr, config: c } = this;
    const summary = summarize(run, c.stage, c.seed);
    const spot = run.events.find((e) => e.kind === "spot");
    const card = el(parent, "div", "", "vr-card");
    const top = el(card, "div", "", "vr-stat");
    el(top, "span", tr("首次目击", "First sight"));
    el(top, "strong", spot ? timeText(spot.time) : tr("未目击", "None")).dataset.visit = "first";
    if (spot) el(top, "b", this.label(spot));
    const details = el(card, "div", "", "vr-numbers");
    for (const [label, value] of [
      [tr("被听见", "Heard"), timeText(summary.heard)],
      [tr("被看见", "Seen"), timeText(summary.seen)],
      [tr("总用时", "Total"), timeText(summary.duration)],
    ]) {
      const v = el(details, "span", label);
      el(v, "b", value);
    }
    const spots = run.events.filter((e) => e.kind === "spot").length;
    help(
      card,
      (c.area ? tr("首次入区", "First pass") : tr("全程", "Route")) +
        " " +
        (run.endM - run.startM).toFixed(1) +
        " m · " +
        tr("看到 ", "Saw ") +
        spots +
        tr(" 名敌人", spots === 1 ? " enemy" : " enemies") +
        " · " +
        tr("搜到 ", "Found ") +
        summary.items +
        tr(" 件", summary.items === 1 ? " item" : " items"),
    );
    const timeline = el(card, "div", "", "vr-tracks");
    const labels = {
      spot: tr("看见敌人", "In view"),
      seen: tr("被看见", "Seen"),
      heard: tr("被听见", "Heard"),
      loot: tr("搜索中", "Search"),
    };
    const percent = (v: number) => (v / run.duration) * 100 + "%";
    for (const kind of ["spot", "seen", "heard", "loot"] as const) {
      const line = el(timeline, "div", "", "vr-track");
      const spans = run.tracks[kind];
      const total = spans.reduce((sum, s) => sum + s.to - s.from, 0);
      el(line, "span", labels[kind]);
      const bar = el(line, "button");
      bar.type = "button";
      bar.title = labels[kind] + " · " + timeText(total) + " · " + tr("点选时刻", "Seek");
      bar.setAttribute("aria-label", bar.title);
      bar.style.setProperty("--ev-color", eventColors[kind]);
      for (const span of spans) {
        const mark = el(bar, "i");
        mark.style.left = percent(span.from);
        mark.style.width = percent(span.to - span.from);
      }
      bar.onclick = (e) => {
        const rect = bar.getBoundingClientRect();
        const fraction = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
        seek(e.detail ? fraction * run.duration : (spans[0]?.from ?? 0));
      };
      el(line, "time", timeText(total));
    }
    const comparison = el(parent, "div", "", "vr-comparison");
    const head = row(parent);
    el(head, "strong", tr("进场记录", "Run log"));
    el(head, "small", tr("点一条记录回看", "Click to replay"));
    const log = el(parent, "div", "", "vr-log");
    if (!run.events.length)
      help(
        log,
        tr(
          "本次没有接触或搜取。可以再进一次，或沿途布置点位。",
          "No encounters or items found. Try a new run or place spawns along the route.",
        ),
      );
    for (const e of run.events) {
      const b = btn(log, "", () => seek(e.time));
      b.dataset.event = e.kind;
      b.style.setProperty("--ev-color", eventColors[e.kind]);
      el(b, "time", timeText(e.time));
      el(b, "b", this.action(e.kind));
      el(b, "span", this.label(e));
      this.buttons.push(b);
    }
    const { enemies, items } = run.roll;
    const roster = section(
      parent,
      tr("全图生成", "Map spawns") +
        " · " +
        enemies.length +
        tr(" 敌人", " enemies") +
        " / " +
        items.length +
        tr(" 物资", " items"),
    );
    const encountered = new Set(run.events.filter((e) => e.kind === "spot" || e.kind === "loot").map((e) => e.id));
    const list = el(roster, "div", "", "vr-list");
    function badge(label: string, color: string, met: boolean) {
      const n = el(list, "span", label + (met ? " ✓" : ""));
      n.style.color = color;
    }
    for (const v of enemies) badge(enemyName(v.kind, this.en), enemyColor(v.kind), encountered.has(v.actor.id));
    for (const v of items) badge(v.name, v.rare ? "#ffcf6a" : "#86d8ff", encountered.has(v.id));
    help(
      roster,
      tr(
        "✓ 表示本次已目击或搜到。时间按入区或起点计，搜索记录标记开始时间。采样间隔约 ",
        "✓ means spotted or found. Timing starts on entry or at route start. Loot times mark search start. Sampling ≈ ",
      ) + timeText(run.step),
    );
    comparison.dataset.visit = "comparison";
  }
  private compare(parent: HTMLElement, scene: Scene, c: VisitConfig, run: VisitRun, names: Record<Stage, string>) {
    const { tr, en } = this;
    const box = parent.querySelector<HTMLElement>(".vr-comparison")!;
    const draw = (rows: VisitSample[]) => {
      box.replaceChildren();
      const head = row(box);
      el(head, "strong", tr("各档 20 局", "20 runs per stage"));
      btn(head, tr("导出 CSV", "Save CSV"), () => saveSamples(rows, en, names)).dataset.visit = "csv";
      const table = el(box, "table");
      const header = table.createTHead().insertRow();
      for (const v of [
        tr("阶段", "Stage"),
        tr("首见中位", "Median"),
        tr("未见", "None"),
        tr("件/局", "Items"),
        tr("稀有局", "Rare"),
      ])
        el(header, "th", v);
      const body = table.createTBody();
      for (const stage of stages) {
        const { median, missed, items, rare } = stats(rows.filter((s) => s.stage === stage));
        const r = body.insertRow();
        if (stage === c.stage) r.className = "vr-current";
        for (const value of [names[stage], timeText(median), String(missed), items.toFixed(1), String(rare)])
          el(r, "td", value);
      }
      help(
        box,
        tr(
          "同一组种子。首见只统计看到敌人的局。未见和稀有按局计，物资按每局平均搜到的件数计。",
          "Same seeds. Median excludes runs without sightings. None and Rare count runs. Items is the mean found per run.",
        ),
      );
    };
    if (this.samples) {
      draw(this.samples);
      return;
    }
    const compare = btn(box, tr("对比进程 · 每档模拟 20 局", "Compare stages · 20 runs each"), () => {
      compare.disabled = true;
      this.cancelBatch = compareVisits(scene, run.route, c, en, (n, rows) => {
        if (!rows) {
          compare.textContent = n + " / " + sampleSize * stages.length;
          return;
        }
        this.samples = rows;
        draw(rows);
      });
    });
    compare.dataset.visit = "compare";
  }
}

function saveSamples(rows: VisitSample[], en: boolean, names: Record<Stage, string>) {
  const title = en
    ? "Stage,Seed,First sight (s),Enemy,Heard (s),Seen (s),Loot,Rare,Duration (s)"
    : "阶段,种子,首次目击秒,首次目击类型,被听见秒,被看见秒,搜到件数,其中稀有,总秒数";
  const data = rows.map((r) =>
    [
      names[r.stage],
      r.seed,
      r.time?.toFixed(2),
      r.type ? enemyName(r.type, en) : "",
      r.heard?.toFixed(2),
      r.seen?.toFixed(2),
      r.items,
      r.rare,
      r.duration.toFixed(2),
    ].join(","),
  );
  const link = document.createElement("a");
  link.download = "poi-runs-" + rows[0].seed + ".csv";
  link.href = URL.createObjectURL(
    new Blob(["\ufeff" + [title, ...data].join("\r\n")], { type: "text/csv;charset=utf-8" }),
  );
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 3000);
}
