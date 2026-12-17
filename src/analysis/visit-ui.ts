import "./visit.css";
import { openSweepReplay } from "./atlas-sweep-ui";
import { addSweepControl } from "./visit-sweep";
import "./visit-curve.css";
import { curveReasons, renderCurve } from "./visit-curve";
import type { Camera } from "../camera";
import type { Panel } from "./panels";
import type { Pt, Scene } from "./types";
import { motion, uid } from "./model";
import { drawVisit, outdoorColor, supportColor } from "./visit-draw";
import { setEntryView } from "./sample";
import { atlasReport, atlasResponse } from "./atlas-response";
import { atlasComparison, caseChange } from "./atlas-comparison";
import { DEFAULT_CASE_LOAD, normalizeVisit, rollVisit, visitCandidates, enemyName, lootName, enemyColor } from "./visit-rules";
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
const eventColors: Record<VisitEvent["kind"], string> = {
  spot: "#6be7cc",
  seen: "#ff8b7d",
  heard: "#c1a6ff",
  loot: "#ffcf6a",
  pickup: "#91d5ff",
  chase: "#ffb05c",
  lost: "#b4c6dc",
  sweep: "#c3a0ff",
  alert: "#ffc1e6",
  support: supportColor,
  reacquire: "#ff9e64",
  fight: "#ff7878",
  escape: "#83eada",
  defeat: "#95e99f",
  down: "#ff868f",
};
const numberText = (n: number) => String(Number(n.toFixed(1)));
const healthText = (n: number) => String(n > 0 ? Math.max(1, Math.round(n)) : 0);
const enemyTypes: EnemyKind[] = ["scavenger", "scout", "guard", "elite"];
const lootTypes: LootKind[] = ["supplies", "medical", "parts", "valuable", "key"];

export class VisitPanel {
  run?: VisitRun;
  private scene?: Scene;
  private route = "";
  private config = normalizeVisit();
  private focus = "";
  private enemyNumbers = new Map<string, number>();
  editing = false;
  private readOnlySpawns = false;
  private blind = false;
  private buttons: HTMLButtonElement[] = [];
  private checkpoints: { time: number; button: HTMLButtonElement }[] = [];
  private reveals: { time: number; row: HTMLElement }[] = [];
  private report?: HTMLElement;
  private curtain?: HTMLElement;
  private cancelBatch?: () => void;
  private samples?: VisitSample[];
  private tr: (zh: string, en: string) => string;
  private updateCurve?: (time: number) => void;
  private hud: HTMLElement;
  private status: HTMLElement;
  private hp: HTMLElement;
  private load: HTMLElement;
  private speed: HTMLElement;
  private selecting = false;
  reviewing = false;
  constructor(
    private en: boolean,
    stage: HTMLElement,
  ) {
    this.tr = (zh, eng) => (en ? eng : zh);
    this.hud = el(stage, "div", "", "vr-hud");
    this.hud.hidden = true;
    this.status = el(this.hud, "b", "", "vr-status");
    this.hp = el(this.hud, "span");
    this.load = el(this.hud, "span");
    this.speed = el(this.hud, "span");
  }
  leave() {
    this.hud.hidden = true;
    this.updateCurve = undefined;
    this.reviewing = false;
    this.cancelBatch?.();
    this.cancelBatch = undefined;
    this.editing = false;
    this.focus = "";
    this.buttons = [];
    this.checkpoints = [];
    this.reveals = [];
    this.report = this.curtain = undefined;
  }
  private enemyLabel(id: string, numbered: boolean, showName = true) {
    const enemies = this.run!.roll.enemies;
    const index = enemies.findIndex((v) => v.actor.id === id);
    if (index < 0) return "";
    const enemy = enemies[index];
    const name = enemyName(enemy.kind, this.en);
    const title = showName && enemy.actor.name && name !== enemy.actor.name ? name + " · " + enemy.actor.name : name;
    return numbered ? "#" + this.enemyNumbers.get(id) + " " + title : title;
  }
  private label(e: VisitEvent, reveal = true) {
    if (e.kind === "loot" || e.kind === "pickup") {
      const item = this.run!.roll.items.find((i) => i.id === e.id)!;
      const extra =
        e.kind === "pickup" && e.delta ? " +" + numberText(e.delta) + "% → " + numberText(e.weight!) + "%" : "";
      return (item.rare ? "★ " : "") + item.name + extra;
    }
    if (e.kind === "down") return this.tr("生命耗尽，行程中止", "Out of HP · run ended");
    const title = this.enemyLabel(e.id, reveal && (this.config.support || this.config.selection === "quota"), reveal || !this.readOnlySpawns);
    if (reveal && e.sourceId) {
      if (e.kind === "alert") return this.enemyLabel(e.sourceId, true) + " → " + title;
      const caller = "#" + this.enemyNumbers.get(e.sourceId);
      return title + this.tr("（应 " + caller + " 求援）", " · called by " + caller);
    }
    return e.kind === "defeat" && e.hp !== undefined ? title + " · " + healthText(e.hp) + " HP" : title;
  }
  private action(kind: VisitEvent["kind"]) {
    const tr = this.tr;
    return {
      spot: tr("你看见", "You see"),
      seen: tr("被看见", "Seen by"),
      heard: tr("被听见", "Heard by"),
      loot: tr("搜索物资", "Looting"),
      pickup: tr("拾取", "Picked up"),
      chase: tr("追击", "Pursuit"),
      alert: tr("发出求援", "Call"),
      support: tr("前往支援", "Respond"),
      lost: tr("丢失目标", "Lost you"),
      sweep: tr("敌人搜寻", "Sweep"),
      reacquire: tr("重新发现", "Found you"),
      escape: tr("放弃追击", "Gave up"),
      fight: tr("交战", "Combat"),
      defeat: tr("击败", "Defeated"),
      down: tr("倒下", "Down"),
    }[kind];
  }
  draw(ctx: CanvasRenderingContext2D, cam: Camera, time: number, w: number, h: number, state: HTMLElement) {
    const { scene, run, config, editing, blind, tr } = this;
    if (!scene) return;
    drawVisit(ctx, cam, scene, config, run, time, this.en, editing, editing ? this.focus : "", w, h, blind, this.enemyNumbers, this.readOnlySpawns);
    this.hud.hidden = !run || editing;
    if (!run) return;
    if (editing) {
      state.textContent = this.readOnlySpawns ? tr("候选点", "Spawns") : tr("布点中", "Editing");
      return;
    }
    const hidden = blind && !this.reviewing && time < run.duration;
    if (!hidden) {
      this.report?.style.setProperty("--vr-time", (time / run.duration) * 100 + "%");
      this.updateCurve?.(time);
      this.checkpoints.forEach(({ button, time: start }, i) => {
        const active = time >= start && time < (this.checkpoints[i + 1]?.time ?? Infinity);
        button.classList.toggle("is-on", active);
      });
    }
    if (this.report) this.report.hidden = hidden;
    if (this.curtain) this.curtain.hidden = !hidden;
    if (hidden) for (const entry of this.reveals) entry.row.hidden = entry.time > time;
    for (let i = 0; i < run.events.length; i++) {
      const e = run.events[i],
        active = e.time <= time && time - e.time < 0.9;
      this.buttons[i]?.classList.toggle("is-now", active);
    }
    const f = run.at(time),
      finished = time >= run.duration,
      heavy = f.weight >= scene.data.profile.threshold;
    const combat = f.fighting.length > 0,
      incoming = blind ? 0 : f.supporting.length,
      chased = !blind && f.chasing.length > 0,
      sweeping = !blind && f.sweeping.length > 0;
    const j = run.journey;
    const hold = j?.holds.find((h) => h.from <= time && time < h.to);
    const carrying = j?.take !== undefined && time >= j.take;
    const task = hold && {
      desk: tr("启动转盘", "Starting"),
      wait: tr("等箱", "Waiting"),
      case: tr("取箱", "Taking case"),
    }[hold.kind];
    const label = finished
      ? run.outcome === "down"
        ? tr("已倒下", "Down")
        : tr("已走完", "Finished")
      : combat
        ? tr("交战中", "Combat")
        : task ?? (f.searching
          ? tr("搜索物资", "Looting")
          : chased
            ? tr("被追击", "Chased")
            : sweeping
              ? tr("敌人搜寻", "Sweep")
              : carrying ? tr("携箱撤离", "Carrying") : tr("行进中", "Moving"));
    const support = tr("支援中", "Support");
    state.textContent = incoming && !combat && !finished && !f.searching && !hold ? support : label;
    state.style.color =
      f.hp <= 0 || combat
        ? eventColors.fight
        : incoming && !finished
          ? supportColor
          : chased
            ? eventColors.chase
            : sweeping
              ? eventColors.sweep
              : "#a7dace";
    this.status.textContent = label;
    if (!finished && !blind) {
      if (combat) this.status.textContent += " ×" + f.fighting.length;
      if (incoming) {
        this.status.textContent = (combat || hold ? this.status.textContent + " · " : "") + support + " ×" + incoming;
      } else if (!combat && !hold && !chased && sweeping) this.status.textContent = tr("敌人搜寻", "Sweep");
    }
    this.status.style.color = state.style.color;
    this.hp.textContent = healthText(f.hp) + " HP";
    this.hp.style.color = f.hp <= 30 ? eventColors.fight : "#83eace";
    this.hud.style.setProperty("--vr-hp", f.hp + "%");
    this.load.textContent = (heavy ? tr("高负重 ", "Heavy ") : tr("负重 ", "Load ")) + numberText(f.weight) + "%";
    this.load.style.color = heavy ? "#ffd37b" : "";
    this.speed.textContent = numberText(combat || f.searching || hold || finished ? 0 : f.speed) + " m/s";
    this.hud.classList.toggle("vr-compact", w < 570);
  }
  key(parent: HTMLElement) {
    const tr = this.tr;
    parent.replaceChildren();
    const legend = this.readOnlySpawns && this.editing ? [
      [enemyColor("guard"), tr("楼内 3 选 1", "Inside · 1 of 3")],
      [outdoorColor, this.config.enemyCount === 2 ? tr("楼外 3 选 1", "Outside · 1 of 3") : tr("楼外未启用", "Outside · off")],
      ["#86d8ff", tr("物资 8 选 4", "Loot · 4 of 8")],
    ] : [
      ["#62efc9", tr("玩家", "Player")],
      [eventColors.chase, tr("追击", "Pursuit")],
      ...(this.config.support ? [[supportColor, tr("支援", "Support")]] : []),
      [eventColors.sweep, tr("敌人搜寻", "Sweep")],
      [eventColors.fight, tr("交战", "Combat")],
      ["#86d8ff", tr("物资", "Loot")],
      ["#ffcf6a", tr("稀有 / 钥匙", "Rare / key")],
      ["#a6b6be", tr("已拾取", "Taken")],
    ];
    for (const [color, label] of legend) {
      const s = el(parent, "span");
      const i = el(s, "i");
      i.style.background = color;
      s.append(label);
    }
  }
  click(t: Panel, p: Pt, tolerance: number) {
    if (!this.editing || this.readOnlySpawns) return;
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
  render(host: HTMLElement, t: Panel, seek: (time: number) => void, play: () => void, pause: () => void) {
    const { tr, en } = this,
      { scene, commit, setMode } = t,
      d = scene.data;
    const atlas = t.demo === "atlas";
    this.readOnlySpawns = atlas;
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
      // Quota comparisons keep the numbers of missing candidates reserved.
      const ids = c.selection === "quota"
        ? visitCandidates(scene, c).filter((p) => p.kind === "enemy").map((p) => p.id)
        : this.run?.roll.enemies.map((v) => v.actor.id) ?? [];
      this.enemyNumbers = new Map(ids.map((id, i) => [id, i + 1]));
      if (!this.selecting) this.samples = undefined;
      this.reviewing = false;
    }
    this.updateCurve = undefined;
    this.config = c;
    this.buttons = [];
    this.checkpoints = [];
    this.reveals = [];
    const { run } = this;
    const names: Record<Stage, string> = {
      early: tr("前期", "Early"),
      mid: tr("中期", "Mid"),
      late: tr("后期", "Late"),
    };
    const root = el(host, "div", "", "vr-panel");
    btn(root, tr("▶  T2 全楼搜索回放", "▶  T2 full sweep replay"), () => {
      pause();
      openSweepReplay(en);
    }, "vr-atlas-run").dataset.visit = "atlas-sweep";
    if (route) {
      const choices = row(root);
      select(
        choices,
        tr("模拟动线", "Run route"),
        routes.map((r) => [r.id, r.name]),
        route.id,
        (v) => set({ route: v }),
      ).dataset.visit = "route";
      if (!atlas || regions.length) select(
        choices,
        tr("计时区域", "Timed area"),
        [["", tr("整条动线", "Full route")], ...regions.map((r) => [r.id, r.name])],
        c.area,
        (v) => set({ area: v }),
      ).dataset.visit = "area";
      if (!atlas) addSweepControl(root, t, c, route, en, () => {
        this.editing = this.reviewing = false;
        seek(0);
        if (t.mode) setMode("");
      });
      if (atlas && route.id.endsWith("-full")) help(root, tr(
        "先查完 8 个候选点，再去服务台 Q。每局只在刷出物资的点位停留。",
        "Check all eight spots before reaching desk Q. Stop only where loot spawned.",
      ));
      if (atlas) {
        const exits = row(root);
        exits.classList.add("vr-atlas-exit");
        for (const [id, title] of [
          ["Q", tr("仅进场 Q", "To Q only")],
          ["A", tr("A 西取南撤", "A West → S")],
          ["B", tr("B 东取东撤", "B East → E")],
        ] as const) {
          const on = (c.atlasExit ?? "A") === id;
          const b = btn(exits, title, () => {
            this.editing = false;
            this.reviewing = false;
            seek(0);
            set({ atlasExit: id });
          }, on ? "is-on" : "");
          b.dataset.visit = "atlas-" + id;
          b.setAttribute("aria-pressed", String(on));
        }
      }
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
      this.reviewing = false;
      this.editing = false;
      seek(0);
      setMode("");
    }).dataset.visit = "blind";
    const editLabel = this.editing ? tr("完成布点", "Done") : tr("布置点位", "Edit spawns");
    const atlasLabel = this.editing ? tr("返回试跑", "Back to run") : tr("查看候选", "View spawns");
    const edit = btn(
      quick,
      atlas ? atlasLabel : editLabel,
      () => {
        this.editing = !this.editing;
        seek(0);
        setMode("");
      },
      this.editing ? "is-on" : "",
    );
    edit.dataset.visit = "edit";
    edit.disabled = atlas && this.blind;
    if (t.showAtlas || t.showPursuit) {
      const demos = row(root);
      if (t.showAtlas) btn(demos, tr("图册示例", "Atlas demo"), t.showAtlas).dataset.visit = "atlas-demo";
      if (t.showPursuit) btn(demos, tr("追击示例", "Chase demo"), t.showPursuit).dataset.visit = "pursuit-demo";
    }
    if (this.editing && !atlas) this.points(root, t, c);
    if (atlas) {
      const presets = el(root, "div", "", "vr-atlas");
      help(
        presets,
        tr(
          "楼内巡查 3 选 1，普通物资 8 选 4，任务黄箱另计。启用楼外巡查时，另外 3 选 1。",
          "Pick 1 of 3 guards inside and 4 of 8 loot spots, excluding the quest case. Outside adds 1 of 3 guards.",
        ),
      );
      const choices = row(presets);
      for (const count of [1, 2]) {
        const active = c.enemyCount === count;
        const title = count === 1 ? tr("仅楼内", "Inside only") : tr("楼内 + 楼外", "Inside + outside");
        const b = btn(choices, title, () => {
          this.editing = false;
          seek(0);
          set({ enemyCount: count });
        }, active ? "is-on" : "");
        b.dataset.visit = count === 1 ? "atlas-single" : "atlas-duo";
        b.setAttribute("aria-pressed", String(active));
      }
      const demos = row(presets);
      for (const [door, title, route, seed] of [
        ["south", tr("南门支援", "South support"), "south-search", 58],
        ["east", tr("东门支援", "East support"), "east-search", 55],
      ] as const) {
        const b = btn(demos, "▷ " + title, () => {
          this.editing = false;
          this.reviewing = false;
          seek(0);
          commit((o) => {
            o.gait = "run";
            o.weight = 0;
            o.visit = {
              ...normalizeVisit(), points: o.visit.points, route, seed, support: true,
              selection: "quota", enemyCount: 2, lootCount: 4, atlasExit: door === "south" ? "A" : "B",
            };
          });
          play();
        }, "vr-atlas-run");
        b.dataset.visit = "atlas-" + door;
        b.title = (door === "south" ? "A" : "B") + tr(" · 中期 · 种子 ", " · Mid · Seed ") + seed;
      }
    }
    // Apply the preset only in the disposable arrivals hall.
    if (t.demo === "arrivals" && routes.some((r) => r.id === "south") && !this.editing) {
      const demo = row(root);
      demo.classList.add("vr-support-demo");
      btn(demo, tr("随机联动示例", "Random support"), () => {
        this.blind = false;
        seek(0);
        if (t.mode) setMode("");
        commit((o) => {
          setEntryView(o, "south");
          o.gait = "run";
          o.weight = 0;
          o.visit = { ...normalizeVisit(), points: o.visit.points, seed: 56, route: "south", support: true };
        });
      }).dataset.visit = "support-demo";
      el(demo, "small", tr("南门 · 中期 · 种子 56", "South · Mid · Seed 56"));
    }
    const quota = c.selection === "quota";
    const rules = section(
      root,
      tr("本档规则", "Stage rules") +
        " · " +
        tr("敌人 ", "Enemy ") +
        (quota ? c.enemyCount : rule.enemy + "%") +
        tr("  物资 ", "  Loot ") +
        (quota ? c.lootCount : rule.loot + "%"),
    );
    if (atlas) {
      if (c.atlasExit !== "Q") help(
        rules,
        tr(
          "在 Q 按住 2 秒启动转盘。前 4 秒可在 A 取箱，错过则改去 B，启动后第 12 秒可取。取箱需按住 1 秒，交战会打断操作，需重新按住。",
          "Hold Q for 2 s. Take the case at A within 4 s or follow it to B, available 12 s after activation. Pickup takes 1 s. Combat resets either hold.",
        ),
      );
      help(
        rules,
        tr(
          "楼外巡查员的听力系数为 0.25。默认能听到 4 m 内的普通跑步和 6 m 内的超重跑步。求援半径独立计算。",
          "The outside guard has 0.25× hearing. By default, running carries 4 m, or 6 m with a heavy load. Calls use a separate radius.",
        ),
      );
    } else {
      const selection = row(rules);
      el(selection, "span", tr("抽取方式", "Spawn rule"), "an-help");
      select(
        selection,
        tr("抽取方式", "Spawn rule"),
        [["chance", tr("按概率", "Chance")], ["quota", tr("定数量", "Fixed count")]],
        c.selection,
        (v) => set({ selection: v === "quota" ? "quota" : "chance" }),
      ).dataset.visit = "selection";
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
      if (quota) {
        input(a, tr("敌人数", "Enemies"), c.enemyCount, 0, 500, (enemyCount) => set({ enemyCount })).dataset.visit = "enemyCount";
        input(a, tr("物资数", "Loot items"), c.lootCount, 0, 500, (lootCount) => set({ lootCount })).dataset.visit = "lootCount";
      } else {
        odds(a, "enemy", tr("敌人出现 %", "Enemy spawn %"));
        odds(a, "loot", tr("物资出现 %", "Loot spawn %"));
      }
      odds(b, "elite", tr("其中队长 %", "Captain share %"));
      odds(b, "rare", tr("其中稀有 %", "Rare share %"));
      help(
        rules,
        quota
          ? tr(
              "各阶段按指定数量抽取，受候选数和分组上限限制。钥匙也参与抽取。随机类型和稀有率仍按阶段计算。",
              "Fixed counts apply across stages, limited by available slots and groups. Keys share the loot pool. Random types and rarity still vary by stage.",
            )
          : tr(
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
          "启用的敌人和物资也参与抽取，保留原类型、感知、分组上限和地图物资品质。",
          "Map enemies and loot join the draw with their types, senses, group limits and loot quality.",
        ),
      );
    }
    const params = row(rules);
    input(
      params,
      tr("每件物资耗时 s", "Loot s/item"),
      c.search,
      0,
      60,
      (search) => set({ search }),
      0.1,
    ).dataset.visit = "search";
    input(
      params,
      tr("拾取半径 m", "Loot reach m"),
      c.radius,
      0.1,
      100,
      (radius) => set({ radius }),
      0.1,
    ).dataset.visit = "radius";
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
    el(gait, "span", numberText(scene.speed) + " m/s", "an-help");
    help(
      rules,
      tr(
        "移动与负重跟动线共用。进区时开始巡逻，停下搜索时仍按当前动作音量计算。",
        "Movement and load are shared with Routes. Patrols start on entry. Searches use the same sound radius as movement.",
      ),
    );
    this.encounters(root, t, c);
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
      const revealed = new Set<string>();
      for (const e of run.events) {
        if (e.kind === "spot") revealed.add(e.id);
        if ((e.kind === "fight" || e.kind === "defeat") && !revealed.has(e.id)) continue;
        if (!["spot", "loot", "pickup", "fight", "defeat", "down"].includes(e.kind)) continue;
        const line = el(
          curtain,
          "div",
          timeText(e.time) + " · " + this.action(e.kind) + " " + this.label(e, false),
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
    if (atlas && !this.blind && run.journey) this.journeyReport(report, run.journey, scene, seek);
    if (atlas && !this.blind && c.enemyCount === 2) {
      const outside = atlasReport(run, en);
      if (outside) {
        const line = el(report, "div", tr("楼外巡查 · ", "Outside · ") + outside, "vr-atlas-report");
        line.dataset.visit = "atlas-report";
        const j = run.journey;
        const fight = j && atlasResponse(run)?.fight;
        if (j && fight !== undefined) {
          const phase = j.take === undefined || fight < j.take
            ? tr("取箱前交战", "Fight before pickup")
            : j.exit === undefined || fight < j.exit
              ? tr("携箱出门前交战", "Fight while carrying inside")
              : tr("楼外交战", "Fight outside");
          el(line, "strong", phase).dataset.visit = "atlas-phase";
        }
      }
    }
    if (atlas && !this.blind && run.journey) atlasComparison(report, scene, run, c, en);
    this.results(report, run, (time) => {
      this.reviewing = true;
      seek(time);
    });
    this.compare(report, scene, c, run, names, t);
  }
  private journeyReport(parent: HTMLElement, j: NonNullable<VisitRun["journey"]>, scene: Scene, seek: (time: number) => void) {
    const tr = this.tr;
    const block = el(parent, "div", "", "vr-journey");
    block.dataset.visit = "atlas-journey";
    const header = row(block);
    const elapsed = j.desk !== undefined && j.station !== undefined ? j.station - j.desk : undefined;
    el(header, "strong", "Q → T  " + (elapsed !== undefined ? timeText(elapsed) : tr("未到站", "Not reached")))
      .dataset.visit = "atlas-elapsed";
    el(header, "small", tr("点时间回看", "Select a time"));
    const steps = el(block, "div", "", "vr-atlas-steps");
    for (const [key, label, missing] of [
      ["desk", tr("抵达 Q", "At Q"), tr("未到", "—")],
      ["start", tr("启动", "Start"), tr("未启动", "—")],
      ["take", tr("取箱 ", "Take ") + j.actual, tr("未取", "—")],
      ["exit", j.actual === "A" ? tr("出南门", "Exit S") : tr("出东门", "Exit E"), tr("未出门", "—")],
      ["station", tr("到达 T", "At T"), tr("未到", "—")],
    ] as const) {
      const time = j[key];
      const b = btn(steps, "", () => { if (time !== undefined) seek(time); });
      b.dataset.visit = "atlas-" + key;
      b.disabled = time === undefined;
      el(b, "span", label);
      el(b, "time", time === undefined ? missing : timeText(time));
      if (time !== undefined) this.checkpoints.push({ time, button: b });
    }
    const miss = j.miss;
    if (miss !== undefined) {
      const b = btn(block, tr("错过 A，改去 B", "Missed A, diverted to B") + " · " + timeText(miss), () => seek(miss), "vr-atlas-miss");
      b.dataset.visit = "atlas-miss";
    }
    const threshold = scene.data.profile.threshold;
    const change = caseChange(j, threshold);
    if (change) {
      const { before: weightBefore, after: weightAfter, crossed } = change;
      const label = crossed ? tr("取箱后超重", "Heavy after pickup")
        : weightBefore >= threshold ? tr("取箱前已超重", "Already heavy") : tr("取箱前后", "Case pickup");
      const load = el(block, "div", "", "vr-case-result");
      load.dataset.visit = "atlas-load";
      el(load, "b", label + " · " + numberText(weightBefore) + "% → " + numberText(weightAfter) + "%");
      if (crossed) {
        load.classList.add("vr-crossed");
        const before = motion({ ...scene.data, weight: weightBefore });
        const after = motion({ ...scene.data, weight: weightAfter });
        el(load, "span", numberText(before.speed) + " → " + numberText(after.speed) + " m/s" +
          tr(" · 脚步 ", " · Noise ") + numberText(before.radius) + " → " + numberText(after.radius) + " m");
      }
    }
    el(
      block, "small",
      tr("等箱 ", "Wait ") + timeText(j.wait) + tr(" · 操作中断 ", " · Hold resets ") + j.resets +
        tr(" 次 · 从进场计时", " · Times from entry"),
    );
  }
  private encounters(root: HTMLElement, t: Panel, c: VisitConfig) {
    const { tr, en } = this;
    const { commit, scene } = t;
    const controls = el(root, "div", "", "vr-switches");
    for (const [key, label] of [
      ["combat", tr("交战", "Combat")],
      ["pursuit", tr("追击", "Pursuit")],
      ["support", tr("敌人联动", "Support")],
      ["dynamicLoad", tr("动态负重", "Auto load")],
    ] as const) {
      check(controls, label, c[key], (v) => commit((o) => (o.visit[key] = v))).dataset.visit = key;
    }
    if (c.support && (!c.pursuit || !c.combat)) {
      help(root, tr("同时开启交战和追击，附近敌人才会支援。", "Enable Combat and Pursuit to allow support calls."));
    }
    const { weight, profile } = scene.data;
    if (t.demo === "atlas" && c.atlasExit !== "Q") {
      const line = row(root);
      const value = c.caseLoad ?? DEFAULT_CASE_LOAD;
      const field = input(line, tr("黄箱占容量 %", "Case load %"), value, 0, 100,
        (n) => commit((o) => (o.visit.caseLoad = n)), 0.1);
      field.dataset.visit = "caseLoad";
      field.disabled = !c.dynamicLoad;
      const note = el(line, "div", "", "an-help vr-case-note");
      if (c.dynamicLoad) {
        const kg = Number((45 * value / 100).toFixed(3));
        el(note, "b", kg + tr(" kg（按 45 kg 容量）", " kg in a 45 kg pack"));
        el(note, "div", tr("取箱后 ≥ ", "Heavy at ≥ ") + numberText(profile.threshold) + tr("% 超重", "% load"));
      } else {
        note.textContent = tr("开启动态负重后计入黄箱。", "Enable Auto load to count the case.");
      }
    }
    const settings = section(
      root,
      tr("遭遇与拾取", "Encounters") +
        " · " +
        tr("起始负重 ", "Start ") +
        numberText(weight) +
        "% / " +
        tr("阈值 ", "Heavy ") +
        numberText(profile.threshold) +
        "%",
    );
    settings.dataset.visit = "settings";
    const pair = row(settings);
    input(
      pair,
      tr("基础交战 s", "Base fight s"),
      c.fightSeconds,
      0.1,
      30,
      (n) => commit((o) => (o.visit.fightSeconds = n)),
      0.1,
    ).dataset.visit = "fightSeconds";
    input(
      pair,
      tr("丢失后最短追击 s", "Min pursuit s"),
      c.chaseSeconds,
      0.1,
      30,
      (n) => commit((o) => (o.visit.chaseSeconds = n)),
      0.1,
    ).dataset.visit = "chaseSeconds";
    const sweep = row(settings);
    input(
      sweep,
      tr("敌人搜寻半径 m", "Enemy sweep m"),
      c.searchRadius,
      0.5,
      20,
      (n) => commit((o) => (o.visit.searchRadius = n)),
      0.1,
    ).dataset.visit = "searchRadius";
    input(
      sweep,
      tr("敌人搜寻时长 s", "Enemy sweep s"),
      c.searchSeconds,
      0,
      30,
      (n) => commit((o) => (o.visit.searchSeconds = n)),
      0.1,
    ).dataset.visit = "searchSeconds";
    help(
      settings,
      tr(
        "敌人会绕过墙体和掩体。看不见也听不见你后，敌人先追到最后感知的位置，再在附近搜寻。搜寻时长设为 0 可关闭搜寻。",
        "Enemies navigate around walls and cover. After losing sight and sound, they move to the last known position and search nearby. Set the sweep time to 0 to skip the search.",
      ),
    );
    help(
      settings,
      tr("交战时暂停移动和搜索物资，生命归零就结束本局。", "Combat pauses movement and looting. At 0 HP the run ends."),
    );
    const support = row(settings);
    input(
      support,
      tr("求援半径 m", "Call radius m"),
      c.supportRadius,
      0,
      100,
      (n) => commit((o) => (o.visit.supportRadius = n)),
      0.1,
    ).dataset.visit = "supportRadius";
    input(
      support,
      tr("支援延迟 s", "Response delay s"),
      c.supportDelay,
      0,
      10,
      (n) => commit((o) => (o.visit.supportDelay = n)),
      0.1,
    ).dataset.visit = "supportDelay";
    help(
      settings,
      tr(
        "开启联动、交战和追击后，开战的敌人会向附近的空闲同伴求援。粉色点线表示求援，虚线是支援路线。援军前往当时的交战点，发现玩家后改为追击。",
        "With Support, Combat and Pursuit on, combat alerts nearby idle allies. Pink dots show the call. Pink dashes show the route to the reported location. Sensing the player takes priority.",
      ),
    );
    const starting = row(settings);
    input(starting, tr("起始负重 %", "Start load %"), weight, 0, 500, (n) =>
      commit((o) => (o.weight = n)),
    ).dataset.visit = "weight";
    const near = Math.max(0, Math.ceil(profile.threshold) - 5);
    btn(starting, tr("试跑 ", "Try ") + near + "%", () => commit((o) => (o.weight = near))).dataset.visit = "threshold";
    help(
      settings,
      tr(
        "拾取后按下列数值累加负重。达到阈值时切换为高负重移速和声音范围。",
        "Each pickup adds the points below. Reaching the load threshold changes speed and noise.",
      ),
    );
    const top = row(settings),
      bottom = row(settings);
    lootTypes.forEach((type, index) => {
      input(
        index < 3 ? top : bottom,
        lootName(type, en) + " %",
        c.loads[type],
        0,
        100,
        (n) => commit((o) => (o.visit.loads[type] = n)),
        0.1,
      ).dataset.visit = "load-" + type;
    });
    const defaults = normalizeVisit();
    btn(settings, tr("恢复遭遇与拾取默认值", "Reset encounter defaults"), () =>
      commit((o) => {
        if (t.demo === "atlas") o.visit.caseLoad = DEFAULT_CASE_LOAD;
        const { combat, pursuit, dynamicLoad, loads, chaseSeconds, searchRadius, searchSeconds, fightSeconds } =
          defaults;
        Object.assign(o.visit, {
          combat,
          pursuit,
          support: defaults.support,
          supportRadius: defaults.supportRadius,
          supportDelay: defaults.supportDelay,
          dynamicLoad,
          loads,
          chaseSeconds,
          searchRadius,
          searchSeconds,
          fightSeconds,
        });
      }),
    );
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
    const summary = summarize(run, c.stage, c.seed, this.scene!.data.profile.threshold);
    const outcome = el(parent, "div", "", "vr-result");
    const down = summary.result === "down";
    el(outcome, "strong", down ? tr("倒下", "Down") : tr("走完", "Complete"), down ? "vr-failed" : "");
    el(outcome, "span", tr("击败 ", "Defeated ") + summary.defeated);
    el(outcome, "span", healthText(summary.hp) + " HP");
    el(
      outcome,
      "span",
      tr("负重 ", "Load ") + numberText(this.scene!.data.weight) + " → " + numberText(summary.load) + "%",
    );
    this.updateCurve = renderCurve(parent, run, summary.curve, this.en, seek, c);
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
      (down ? tr("已走", "Covered") : c.area ? tr("首次入区", "First pass") : tr("全程", "Route")) +
        " " +
        summary.metres.toFixed(1) +
        " m · " +
        tr("看到 ", "Saw ") +
        spots +
        tr(" 名敌人", spots === 1 ? " enemy" : " enemies") +
        " · " +
        tr("拾取 ", "Picked up ") +
        summary.items +
        tr(" 件", summary.items === 1 ? " item" : " items"),
    );
    if (c.support && c.combat && c.pursuit) {
      const chain = el(card, "div", "", "vr-support");
      el(
        chain,
        "b",
        tr("收到求援 ", "Alerts ") + summary.alerts +
          tr("  ·  出发 ", "  ·  Sent ") + summary.supports +
          tr("  ·  参战 ", "  ·  Joined ") + summary.supportFights,
      );
      el(chain, "span", tr("同时交战最多 ", "Peak opponents ") + summary.maxFighting + tr(" 名", ""));
    }
    const timeline = el(card, "div", "", "vr-tracks");
    const labels = {
      spot: tr("看见敌人", "In view"),
      seen: tr("被看见", "Seen"),
      heard: tr("被听见", "Heard"),
      loot: tr("搜索物资", "Looting"),
      sweep: tr("敌人搜寻", "Sweep"),
      fight: tr("交战中", "Combat"),
      chase: tr("被追击", "Chased"),
      support: tr("支援中", "Support"),
    };
    const percent = (v: number) => (v / run.duration) * 100 + "%";
    for (const kind of ["spot", "seen", "heard", "chase", "support", "sweep", "fight", "loot"] as const) {
      if (kind === "support" && !c.support) continue;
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
      el(b, "b", e.kind === "fight" && e.sourceId ? tr("支援参战", "Joined") : this.action(e.kind));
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
    const encountered = new Set(run.events.filter((e) => e.kind === "spot" || e.kind === "pickup").map((e) => e.id));
    const list = el(roster, "div", "", "vr-list");
    function badge(label: string, color: string, met: boolean) {
      const n = el(list, "span", label + (met ? " ✓" : ""));
      n.style.color = color;
    }
    for (const v of enemies)
      badge(this.enemyLabel(v.actor.id, c.support || c.selection === "quota"), enemyColor(v.kind), encountered.has(v.actor.id));
    for (const v of items) badge(v.name, v.rare ? "#ffcf6a" : "#86d8ff", encountered.has(v.id));
    help(
      roster,
      tr(
        "✓ 表示已目击或已拾取。时间按入区或起点计。搜索中断后会续搜，拾取时才计入背包。采样间隔约 ",
        "✓ means spotted or found. Timing starts on entry or at route start. Loot times mark search start. Sampling ≈ ",
      ) + timeText(run.step),
    );
    comparison.dataset.visit = "comparison";
  }
  private compare(
    parent: HTMLElement,
    scene: Scene,
    c: VisitConfig,
    run: VisitRun,
    names: Record<Stage, string>,
    t: Panel,
  ) {
    const { tr, en } = this;
    const box = parent.querySelector<HTMLElement>(".vr-comparison")!;
    const draw = (rows: VisitSample[]) => {
      box.replaceChildren();
      const head = row(box);
      el(head, "strong", tr("各档 20 局", "20 per stage"));
      const threshold = scene.data.profile.threshold;
      btn(head, tr("曲线 CSV", "Curves CSV"), () => saveSamples(rows, en, names, threshold, true)).dataset.visit = "curves-csv";
      btn(head, tr("导出 CSV", "Save CSV"), () => saveSamples(rows, en, names, threshold)).dataset.visit = "csv";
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
      const outcomes = el(box, "table");
      const cols = outcomes.createTHead().insertRow();
      for (const title of [
        tr("阶段", "Stage"),
        tr("交战/局", "Fights"),
        tr("倒下", "Down"),
        tr("平均峰值", "Peak"),
        tr("放松/局", "Calm"),
      ])
        el(cols, "th", title);
      const lines = outcomes.createTBody();
      for (const stage of stages) {
        const { down, fights, peak, calm } = stats(rows.filter((s) => s.stage === stage));
        const line = lines.insertRow();
        if (stage === c.stage) line.className = "vr-current";
        for (const v of [names[stage], fights.toFixed(1), String(down), peak.toFixed(1), calm.toFixed(1) + " s"])
          el(line, "td", v);
      }
      if (c.support && c.combat && c.pursuit) {
        const calls = el(box, "table");
        const cols = calls.createTHead().insertRow();
        for (const title of [
          tr("阶段", "Stage"),
          tr("支援出发/局", "Sent/run"),
          tr("支援参战/局", "Joined/run"),
        ]) el(cols, "th", title);
        const body = calls.createTBody();
        for (const stage of stages) {
          const avg = stats(rows.filter((s) => s.stage === stage));
          const line = body.insertRow();
          if (stage === c.stage) line.className = "vr-current";
          for (const v of [names[stage], avg.supports.toFixed(2), avg.supportFights.toFixed(2)]) el(line, "td", v);
        }
      }
      help(
        box,
        tr(
          "未见、稀有和倒下按局数统计。首见中位只计目击局，放松为每局低于 30 分的平均时长。",
          "None, Rare and Down count runs. Median excludes runs with no sighting. Calm is the mean time below 30.",
        ),
      );
      const swap = row(box);
      const match = rows.findIndex((r) => r.stage === c.stage && r.seed === c.seed);
      const list = select(
        swap,
        tr("逐局查看", "Review a run"),
        rows.map((r, i) => [
          String(i),
          names[r.stage] +
            " #" +
            r.seed +
            " · " +
            tr("峰值 ", "Peak ") +
            Math.round(r.curve.peak) +
            (r.result === "down" ? tr(" · 倒下", " · Down") : ""),
        ]),
        String(Math.max(0, match)),
        () => {},
      );
      list.dataset.visit = "replay-select";
      btn(swap, tr("看本局", "View run"), () => {
        const entry = rows[Number(list.value)];
        this.selecting = true;
        try {
          if (entry.seed !== c.seed || entry.stage !== c.stage)
            t.commit((d) => {
              d.visit.stage = entry.stage;
              d.visit.seed = entry.seed;
            });
          this.reviewing = true;
          if (this.report) this.report.hidden = false;
          if (this.curtain) this.curtain.hidden = true;
          this.report?.querySelector(".vr-curve")?.scrollIntoView({ block: "nearest" });
        } finally {
          this.selecting = false;
        }
      }).dataset.visit = "replay";
    };
    if (this.samples) {
      draw(this.samples);
      return;
    }
    const compare = btn(box, tr("对比进程 · 每档模拟 20 局", "Compare stages · 20 runs each"), () => {
      compare.disabled = true;
      this.cancelBatch = compareVisits(scene, run.journey?.ingress ?? run.route, c, en, (n, rows) => {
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

function saveSamples(rows: VisitSample[], en: boolean, names: Record<Stage, string>, threshold: number, curves = false) {
  if (curves) {
    const reasons = curveReasons(en);
    const labels = en ? "Stage,Seed,Time (s),Tension (0-100),Driver" : "阶段,种子,时间秒,紧张度（0至100）,影响因素";
    downloadCSV("poi-curves-" + rows[0].seed, [
      labels,
      ...rows.flatMap((r) =>
        r.curve.points.map((p) =>
          [names[r.stage], r.seed, p.time.toFixed(4), p.score.toFixed(2), reasons[p.reason]].join(","),
        ),
      ),
    ]);
    return;
  }
  const mission = rows.some((r) => r.journey);
  const extra = en
    ? ",Plan,Case,Desk (s),Activated (s),Missed A (s),Case taken (s),Wait (s),Hold resets,Exit,Left building (s),Shuttle (s),Desk to shuttle (s),Outside actor,Response (s),Fight (s),Joined via support,Case added (pp),Before case %,After case %,Heavy threshold %,Newly heavy at pickup"
    : ",计划取箱口,实际取箱口,抵达Q秒,启动完成秒,错过A秒,取箱完成秒,净等箱秒,按住中断次数,实际出口,出楼秒,接驳站秒,Q到T用时秒,楼外角色,楼外支援出发秒,楼外角色交战秒,楼外支援参战,黄箱实增百分点,取箱前负重%,取箱后负重%,超重阈值%,因取箱超重";
  const title = en
    ? "Stage,Seed,First sight (s),Enemy,Heard (s),Seen (s),Loot,Rare,Duration (s),Distance (m),Outcome,Chases,Fights,Combat (s),Defeated,End HP,End load %,Peak,Peak (s),Mean tension,Calm (s),Enemy sweeps,Enemy sweep (s),Reacquisitions,Alerts,Support departures,Support fights,Support (s),Peak simultaneous opponents"
    : "阶段,种子,首次目击秒,首次目击类型,被听见秒,被看见秒,拾取件数,其中稀有,总秒数,已走米数,结果,追击次数,交战次数,交战秒数,击败数量,剩余生命,最终负重百分比,紧张峰值,峰值秒,平均紧张度,放松秒数,敌人搜寻次数,敌人搜寻秒数,重新发现次数,收到求援次数,支援出发次数,支援参战次数,支援秒数,同时交战人数峰值";
  const data = rows.map((r) => {
    const change = caseChange(r.journey, threshold);
    return [
      names[r.stage],
      r.seed,
      r.time?.toFixed(2),
      r.type ? enemyName(r.type, en) : "",
      r.heard?.toFixed(2),
      r.seen?.toFixed(2),
      r.items,
      r.rare,
      r.duration.toFixed(2),
      r.metres.toFixed(2),
      en ? r.result : r.result === "down" ? "倒下" : "走完",
      r.chases,
      r.fights,
      r.fightSeconds.toFixed(2),
      r.defeated,
      r.hp.toFixed(2),
      r.load.toFixed(2),
      r.curve.peak.toFixed(2),
      r.curve.peakTime.toFixed(2),
      r.curve.average.toFixed(2),
      r.curve.calmSeconds.toFixed(2),
      r.sweeps,
      r.sweepSeconds.toFixed(2),
      r.reacquisitions,
      r.alerts,
      r.supports,
      r.supportFights,
      r.supportSeconds.toFixed(2),
      r.maxFighting,
      ...(mission ? [
        r.journey?.choice,
        r.journey?.take !== undefined ? r.journey.actual : "",
        r.journey?.desk?.toFixed(2),
        r.journey?.start?.toFixed(2),
        r.journey?.miss?.toFixed(2),
        r.journey?.take?.toFixed(2),
        r.journey?.wait.toFixed(2),
        r.journey?.resets,
        r.journey?.exit !== undefined ? (r.journey.actual === "A" ? "S" : "E") : "",
        r.journey?.exit?.toFixed(2),
        r.journey?.station?.toFixed(2),
        r.journey?.station !== undefined && r.journey.desk !== undefined ? (r.journey.station - r.journey.desk).toFixed(2) : "",
        r.outside?.id,
        r.outside?.sent?.toFixed(2),
        r.outside?.fight?.toFixed(2),
        r.outside && Number(r.outside.joined),
        change?.added.toFixed(2),
        change?.before.toFixed(2),
        change?.after.toFixed(2),
        threshold.toFixed(2),
        change && Number(change.crossed),
      ] : []),
    ].join(",");
  });
  downloadCSV("poi-runs-" + rows[0].seed, [title + (mission ? extra : ""), ...data]);
}
function downloadCSV(name: string, lines: string[]) {
  const link = document.createElement("a");
  link.download = name + ".csv";
  link.href = URL.createObjectURL(new Blob(["\ufeff" + lines.join("\r\n")], { type: "text/csv;charset=utf-8" }));
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 3000);
}
