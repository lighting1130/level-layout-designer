import { qualityOf } from "./poi-math";
import type { Actor, Pt, Scene } from "./types";
import type { EnemyKind, LootKind, Stage, VisitConfig, VisitPoint, VisitRoll, VisitRule } from "./visit-types";

const defaults: Record<Stage, VisitRule> = {
  early: { enemy: 38, elite: 5, loot: 60, rare: 8 },
  mid: { enemy: 62, elite: 18, loot: 72, rare: 20 },
  late: { enemy: 82, elite: 36, loot: 82, rare: 36 },
};
const enemies = {
  scavenger: {
    zh: "拾荒客",
    en: "Scavenger",
    color: "#e6a75a",
    range: 0.72,
    fov: 0.85,
    hearing: 0.65,
    speed: 1.6,
    wait: 2,
    turn: 0.8,
  },
  scout: {
    zh: "巡风哨",
    en: "Wind scout",
    color: "#55ced9",
    range: 1.18,
    fov: 0.9,
    hearing: 1.2,
    speed: 3.6,
    wait: 0.4,
    turn: 0.25,
  },
  guard: {
    zh: "驻点守卫",
    en: "Guard",
    color: "#ec7970",
    range: 1,
    fov: 1,
    hearing: 1,
    speed: 2.5,
    wait: 1,
    turn: 0.5,
  },
  elite: {
    zh: "金徽队长",
    en: "Goldcrest captain",
    color: "#ca92f7",
    range: 1.4,
    fov: 1.25,
    hearing: 1.35,
    speed: 3,
    wait: 0.6,
    turn: 0.3,
  },
};
const loot = {
  supplies: ["补给", "Supplies"],
  medical: ["医疗", "Medical"],
  parts: ["零件", "Parts"],
  valuable: ["贵重品", "Valuables"],
  key: ["钥匙", "Key"],
};
export const enemyName = (kind: EnemyKind, en: boolean) => (en ? enemies[kind].en : enemies[kind].zh);
export const enemyColor = (kind: EnemyKind) => enemies[kind].color;
export const lootName = (kind: LootKind, en: boolean) => loot[kind][+en];

const record = (v: unknown): Record<string, unknown> =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
const idOf = (v: unknown) =>
  typeof v === "string" &&
  /^[a-zA-Z0-9_.:-]{1,96}$/.test(v) &&
  !Object.prototype.hasOwnProperty.call(Object.prototype, v)
    ? v
    : "";
const num = (v: unknown, alt: number, min = 0, max = 100) =>
  typeof v === "number" && Number.isFinite(v) ? Math.max(min, Math.min(max, v)) : alt;
export const DEFAULT_CASE_LOAD = 10;
export const normalizeCaseLoad = (value: unknown) => num(value, DEFAULT_CASE_LOAD);
const coordinate = (v: unknown): v is number => typeof v === "number" && Math.abs(v) < 1e13;

export function normalizeVisit(v?: unknown): VisitConfig {
  const o = record(v),
    rules = record(o.rules),
    loads = record(o.loads);
  const rule = (stage: Stage): VisitRule => {
    const row = record(rules[stage]),
      d = defaults[stage];
    return {
      enemy: num(row.enemy, d.enemy),
      elite: num(row.elite, d.elite),
      loot: num(row.loot, d.loot),
      rare: num(row.rare, d.rare),
    };
  };
  const points: VisitPoint[] = [],
    seen = new Set<string>();
  for (const raw of Array.isArray(o.points) ? o.points : []) {
    const { id, kind, type, x, y } = record(raw);
    const key = idOf(id);
    if (!key || seen.has(key) || !coordinate(x) || !coordinate(y) || (kind !== "enemy" && kind !== "loot")) continue;
    seen.add(key);
    const allowed = kind === "enemy" ? enemies : loot;
    const t =
      typeof type === "string" && Object.prototype.hasOwnProperty.call(allowed, type)
        ? (type as VisitPoint["type"])
        : "random";
    points.push({ id: key, kind, type: t, x, y });
  }
  return {
    ...(o.atlasExit === "A" || o.atlasExit === "B" || o.atlasExit === "Q" ? { atlasExit: o.atlasExit } : {}),
    caseLoad: normalizeCaseLoad(o.caseLoad),
    seed: Math.round(num(o.seed, 42, 1, 2147483647)),
    stage: o.stage === "early" || o.stage === "late" ? o.stage : "mid",
    selection: o.selection === "quota" ? "quota" : "chance",
    enemyCount: Math.round(num(o.enemyCount, 1, 0, 500)),
    lootCount: Math.round(num(o.lootCount, 4, 0, 500)),
    route: idOf(o.route),
    area: idOf(o.area),
    existing: o.existing !== false,
    search: num(o.search, 1.5, 0, 60),
    radius: num(o.radius, 2, 0.1, 100),
    combat: o.combat !== false,
    pursuit: o.pursuit !== false,
    support: o.support === true,
    supportRadius: num(o.supportRadius, 22, 0, 100),
    supportDelay: num(o.supportDelay, 0.8, 0, 10),
    dynamicLoad: o.dynamicLoad !== false,
    chaseSeconds: num(o.chaseSeconds, 3, 0.1, 30),
    searchSeconds: num(o.searchSeconds, 6, 0, 30),
    searchRadius: num(o.searchRadius, 4, 0.5, 20),
    fightSeconds: num(o.fightSeconds, 1.6, 0.1, 30),
    loads: {
      supplies: num(loads.supplies, 8),
      medical: num(loads.medical, 6),
      parts: num(loads.parts, 12),
      valuable: num(loads.valuable, 10),
      key: num(loads.key, 1),
    },
    rules: { early: rule("early"), mid: rule("mid"), late: rule("late") },
    points,
  };
}

// Each slot and decision has its own draw. Reordering points, translating labels
// or changing stages never shifts the random stream for unrelated slots.
function draw(seed: number, key: string) {
  let h = seed ^ 0x811c9dc5;
  for (let i = 0; i < key.length; i++) h = Math.imul(h ^ key.charCodeAt(i), 0x01000193);
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

const items = {
  supplies: [
    ["燕麦饼干", "Oat biscuits"],
    ["苏打水", "Soda"],
    ["能量棒", "Energy bar"],
  ],
  medical: [
    ["绷带", "Bandage"],
    ["消毒棉", "Alcohol wipes"],
    ["冷敷贴", "Cold pack"],
  ],
  parts: [
    ["铜线圈", "Copper coil"],
    ["电池", "Battery"],
    ["小齿轮", "Gear"],
  ],
  valuable: [
    ["纪念金币", "Commemorative coin"],
    ["蓝宝石胸针", "Sapphire brooch"],
    ["机械怀表", "Pocket watch"],
  ],
  key: [["通行钥匙", "Access key"]],
};
const premiums = {
  supplies: [["野营口粮包", "Camping rations"]],
  medical: [["急救箱", "First aid kit"]],
  parts: [["精密芯片", "Precision chip"]],
  valuable: items.valuable,
  key: items.key,
};

function makeEnemy(scene: Scene, point: Pt, id: string, kind: EnemyKind, rot: number, en: boolean): Actor {
  const def = enemies[kind],
    p = scene.data.profile;
  const patrol = scene.data.routes.find(
    (r) =>
      r.category === "patrol" &&
      r.points.length > 1 &&
      Math.hypot(r.points[0].x - point.x, r.points[0].y - point.y) * scene.scale <= 0.5,
  );
  return {
    id,
    x: point.x,
    y: point.y,
    rot,
    kind: "enemy",
    name: enemyName(kind, en),
    fov: Math.min(360, p.enemyFov * def.fov),
    range: p.enemyRange * def.range,
    eye: p.eye,
    hearing: def.hearing,
    speed: def.speed,
    wait: def.wait,
    turn: def.turn,
    active: true,
    group: "",
    patrol: patrol?.id ?? "",
  };
}

interface Candidate extends VisitPoint {
  actor?: Actor;
  mapRare?: boolean;
}

export function visitCandidates(scene: Scene, config: VisitConfig): Candidate[] {
  if (!config.existing) return config.points;
  const slots: Candidate[] = [],
    ids = new Set<string>();
  const unique = (key: string) => {
    while (ids.has(key)) key = "visit:" + key;
    ids.add(key);
    return key;
  };
  const icons = new Map(scene.icons.map((ic) => [ic.id, ic]));
  for (const actor of scene.data.actors) {
    if (!actor.active || actor.kind !== "enemy") continue;
    if (actor.iconId && !icons.has(actor.iconId)) continue;
    const boss = actor.iconId && icons.get(actor.iconId)?.kind === "boss";
    const { id, x, y } = actor;
    slots.push({ id: unique(id), x, y, kind: "enemy", type: boss ? "elite" : "guard", actor });
  }
  for (const ic of scene.icons) {
    const quality = qualityOf(scene.data.poi, ic);
    if (quality === "none" || ic.kind === "enemy" || ic.kind === "boss") continue;
    const id = unique(ic.id || ic.kind + ":" + ic.x + ":" + ic.y);
    const type = ic.kind === "key" ? "key" : ic.kind === "heal" ? "medical" : "random";
    slots.push({ id, x: ic.x, y: ic.y, kind: "loot", type, mapRare: quality !== "common" });
  }
  for (const p of config.points) slots.push({ ...p, id: unique(p.id) });
  return slots;
}

function selectSlots(scene: Scene, config: VisitConfig) {
  const slots = visitCandidates(scene, config);
  const quota = config.selection === "quota";
  const { seed, stage, rules } = config;
  // In chance mode only existing actors compete for limited group slots.
  // In quota mode the two pools have independent budgets and ranks. Raising
  // a budget extends the same draw without reshuffling the first choices.
  const pool = quota
    ? slots
    : slots.filter((p) => p.actor && draw(seed, "spawn:actor:" + p.id) * 100 < rules[stage].enemy);
  // In a preset with ordered groups, a reduced enemy budget removes
  // optional groups first. Within each group use exactly the same seed rank.
  const order = quota && scene.visitGroupOrder;
  const priority = (p: Candidate) => {
    if (!order || p.kind !== "enemy") return 0;
    const i = order.indexOf(p.actor?.group ?? "");
    return i < 0 ? order.length : i;
  };
  const ranked = pool
    .map((p) => ({ p, priority: priority(p), rank: draw(seed, (quota ? "quota:" + p.kind + ":" : "rank:") + p.id) }))
    .sort((a, b) => {
      if (a.priority !== b.priority) return a.priority - b.priority;
      if (!quota || a.rank !== b.rank) return a.rank - b.rank;
      return a.p.id < b.p.id ? -1 : a.p.id > b.p.id ? 1 : 0;
    });
  const remaining = { enemy: config.enemyCount ?? 1, loot: config.lootCount ?? 4 };
  const counts = new Map<string, number>();
  const chosen = new Set<Candidate>();
  for (const { p } of ranked) {
    if (quota && remaining[p.kind] === 0) continue;
    const group = p.actor?.group;
    if (group) {
      const used = counts.get(group) ?? 0;
      if (used >= (scene.data.groups[group] ?? 1)) continue;
      counts.set(group, used + 1);
    }
    chosen.add(p);
    if (quota) remaining[p.kind]--;
  }
  // Keep the map's candidate order for numbered quota replays. Existing
  // chance projects retain their actor rank order and per-point rolls.
  return quota ? slots.filter((p) => chosen.has(p)) : [...chosen, ...slots.filter((p) => !p.actor)];
}

export function rollVisit(scene: Scene, config: VisitConfig, en: boolean): VisitRoll {
  const { seed, stage, rules } = config,
    rule = rules[stage];
  const roll: VisitRoll = { enemies: [], items: [] };
  const chance = (key: string, pct: number) => draw(seed, key) * 100 < pct;
  const quota = config.selection === "quota";
  for (const p of selectSlots(scene, config)) {
    if (p.actor) {
      roll.enemies.push({ actor: { ...p.actor }, kind: p.type as EnemyKind });
      continue;
    }
    const { id, x, y } = p;
    const key = (p.mapRare === undefined ? "point:" : "map:") + id;
    if (p.kind === "enemy") {
      if (!quota && !chance("spawn:" + key, rule.enemy)) continue;
      const pool = draw(seed, "class:" + key);
      const kind =
        p.type !== "random"
          ? (p.type as EnemyKind)
          : chance("elite:" + key, rule.elite)
            ? "elite"
            : pool < 0.4
              ? "scavenger"
              : pool < 0.7
                ? "scout"
                : "guard";
      const actor = makeEnemy(scene, p, id, kind, draw(seed, "angle:" + key) * 360, en);
      roll.enemies.push({ actor, kind });
    } else {
      if (!quota && p.type !== "key" && !chance("drop:" + key, rule.loot)) continue;
      const rare = p.mapRare ?? (p.type === "valuable" || (p.type !== "key" && chance("rare:" + key, rule.rare)));
      const ordinary: LootKind[] = ["supplies", "medical", "parts"];
      const kind =
        p.type !== "random"
          ? (p.type as LootKind)
          : rare
            ? "valuable"
            : ordinary[Math.floor(draw(seed, "pool:" + key) * 3)];
      const list = rare ? premiums[kind] : items[kind];
      const name = list[Math.floor(draw(seed, "item:" + key) * list.length)][+en];
      roll.items.push({ id, x, y, kind, rare, name });
    }
  }
  return roll;
}
