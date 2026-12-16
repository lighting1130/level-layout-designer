import { normalizeVisit } from "./visit-rules";
import { sanitizePoi } from "./poi-data";
import type { Actor, Analysis, Category, Layers, Profile, Pt, Route, Scene } from "./types";
import type { MapIcon } from "../icons";

export const uid = () =>
  globalThis.crypto?.randomUUID?.() ?? Date.now().toString(36) + Math.random().toString(36).slice(2);
export const categories: Category[] = ["main", "side", "search", "exit", "patrol"];
export const colors = ["#5ca7fa", "#e5ac48", "#c783ee", "#40d5a9", "#fc7c75"];
export const defaultProfile: Profile = {
  name: "T2",
  walk: 3,
  run: 6,
  heavyWalk: 2,
  heavyRun: 3.6,
  walkSound: 8,
  runSound: 16,
  noiseFactor: 1.5,
  threshold: 75,
  eye: 1.6,
  enemyRange: 15,
  enemyFov: 100,
  playerRange: 37,
  playerFov: 100,
};
export const defaultLayers: Layers = {
  structure: true,
  cover: true,
  enemies: true,
  items: true,
  routes: true,
  observer: true,
  vision: true,
  hearing: true,
  heat: false,
  colorize: true,
  poi: true,
};
const idOk = (v: unknown): v is string =>
  typeof v === "string" &&
  /^[a-zA-Z0-9_.:-]{1,96}$/.test(v) &&
  !Object.prototype.hasOwnProperty.call(Object.prototype, v);
const id = (v: unknown) => (idOk(v) ? v : "");
const validPoint = (p: any) =>
  p && Number.isFinite(p.x) && Number.isFinite(p.y) && Math.max(Math.abs(p.x), Math.abs(p.y)) < 1e13;
const point = (p: Pt) => ({ x: p.x, y: p.y });
const str = (v: unknown, alt = "") => (typeof v === "string" && v.trim() ? v.trim().slice(0, 64) : alt);
const list = (v: unknown): any[] => (Array.isArray(v) ? v.filter((x) => x && typeof x === "object") : []);
const num = (v: unknown, alt: number, min = 0, max = 1e5) =>
  typeof v === "number" && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : alt;
export function normalizeProfile(source: Partial<Profile> = {}): Profile {
  const p = { ...defaultProfile, name: str(source.name, defaultProfile.name) };
  for (const k of Object.keys(p) as (keyof Profile)[]) {
    if (k === "name") continue;
    const fov = k.endsWith("Fov");
    p[k] = num(
      source[k],
      p[k],
      fov ? 1 : k === "threshold" || k.endsWith("Sound") || k === "noiseFactor" ? 0 : 0.01,
      fov ? 360 : k === "threshold" ? 100 : 10000,
    );
  }
  return p;
}
export function createActor(kind: Actor["kind"], p: Pt, profile: Profile, name: string): Actor {
  const enemy = kind === "enemy";
  return {
    ...point(p),
    id: uid(),
    name,
    kind,
    rot: 0,
    fov: enemy ? profile.enemyFov : profile.playerFov,
    range: enemy ? profile.enemyRange : profile.playerRange,
    eye: profile.eye,
    hearing: 1,
    active: true,
    group: "",
    patrol: "",
    speed: 2.5,
    wait: 1,
    turn: 0.5,
  };
}
export function sanitizeAnalysis(value?: unknown): Analysis {
  const o: any = value && typeof value === "object" ? value : {};
  const profile = normalizeProfile(o.profile ?? {});
  const show = { ...defaultLayers };
  for (const k of Object.keys(show) as (keyof Layers)[]) if (typeof o.show?.[k] === "boolean") show[k] = o.show[k];
  const ids = new Set<string>();
  const unique = (s: unknown) => {
    const k = idOk(s) && !ids.has(s) ? s : uid();
    ids.add(k);
    return k;
  };
  const routes: Route[] = [];
  for (const r of list(o.routes)) {
    const points = list(r.points)
      .filter(validPoint)
      .map(point)
      .filter((p, i, arr) => !i || p.x !== arr[i - 1].x || p.y !== arr[i - 1].y);
    if (points.length < 2) continue;
    const category: Category = categories.includes(r.category) ? r.category : "main";
    const color =
      typeof r.color === "string" && /^#[\da-f]{6}$/i.test(r.color) ? r.color : colors[categories.indexOf(category)];
    routes.push({
      id: unique(r.id),
      name: str(r.name, "R" + (routes.length + 1)),
      points,
      category,
      color,
      visible: r.visible !== false,
      arrows: r.arrows !== false,
      dashed: !!r.dashed,
    });
  }
  const actors: Actor[] = list(o.actors)
    .filter(validPoint)
    .map((a, i) => {
      const base = createActor(a.kind === "observer" ? "observer" : "enemy", a, profile, str(a.name, "P" + (i + 1)));
      return {
        ...base,
        id: unique(a.id),
        ...(id(a.iconId) ? { iconId: id(a.iconId) } : {}),
        rot: num(a.rot, 0, -36000, 36000) % 360,
        range: num(a.range, base.range, 0.01, 10000),
        fov: num(a.fov, base.fov, 1, 360),
        eye: num(a.eye, base.eye, 0.01, 10000),
        hearing: num(a.hearing, 1, 0, 100),
        active: a.active !== false,
        group: str(a.group),
        patrol: routes.some((r) => r.id === a.patrol) ? a.patrol : "",
        speed: num(a.speed, 2.5, 0.01, 10000),
        wait: num(a.wait, 1, 0, 3600),
        turn: num(a.turn, 0.5, 0, 3600),
      };
    });
  const groups: Record<string, number> = Object.create(null);
  if (o.groups && typeof o.groups === "object")
    for (const [name, count] of Object.entries(o.groups)) {
      if (str(name)) groups[str(name)] = Math.round(num(count, 1, 0, 1e4));
    }
  const poi = sanitizePoi(o.poi);
  const visit = normalizeVisit(o.visit);
  if (!routes.some((r) => r.id === visit.route && r.category !== "patrol")) visit.route = "";
  if (!poi.regions.some((r) => r.id === visit.area)) visit.area = "";
  return {
    profile,
    routes,
    actors,
    groups,
    presets: list(o.presets).map(normalizeProfile),
    show,
    gait: o.gait === "walk" ? "walk" : "run",
    weight: num(o.weight, 0, 0, 500),
    heatSeconds: num(o.heatSeconds, 20, 1, 300),
    poi,
    visit,
  };
}
export function bindIcons(input: Analysis, icons: MapIcon[], en: boolean): Analysis {
  const byId = new Map(icons.map((ic) => [ic.id, ic]));
  const actors = input.actors
    .filter((a) => !a.iconId || byId.has(a.iconId))
    .map((a) => {
      const ic = a.iconId ? byId.get(a.iconId) : null;
      return ic ? { ...a, ...point(ic), rot: ic.rot ?? 0 } : a;
    });
  const linked = new Set(actors.map((a) => a.iconId));
  for (const ic of icons) {
    if (!ic.id || linked.has(ic.id) || !["enemy", "boss"].includes(ic.kind)) continue;
    const name = ic.kind === "boss" ? "Boss" : en ? "Enemy" : "敌人";
    actors.push({
      ...createActor("enemy", ic, input.profile, name + " " + (actors.length + 1)),
      iconId: ic.id,
      rot: ic.rot ?? 0,
    });
  }
  return { ...input, actors };
}
export function motion(data: Analysis) {
  const p = data.profile,
    heavy = data.weight >= p.threshold,
    run = data.gait === "run";
  const speed = heavy ? (run ? p.heavyRun : p.heavyWalk) : run ? p.run : p.walk;
  const radius = (run ? p.runSound : p.walkSound) * (heavy ? p.noiseFactor : 1);
  return { speed, radius };
}
export function baseLayers(scene: Scene) {
  const { show, profile, actors } = scene.data;
  const entries = new Map(scene.legend.map((x) => [x.color.toLowerCase(), x]));
  const linked = new Set(actors.map((a) => a.iconId).filter(Boolean));
  const geometry = ({ color }: { color: string }) => {
    const entry = entries.get(color.toLowerCase());
    if (entry?.role === "marker") {
      if (entry.id === "enemy") return show.enemies;
      if (entry.id === "item") return show.items;
    }
    return entry?.role === "wall" && (entry.height ?? scene.wallHeight) < profile.eye ? show.cover : show.structure;
  };
  return {
    cells: scene.cells.filter(geometry),
    vectors: scene.vectors.filter(geometry),
    icons: scene.icons.filter(
      (ic) => !(ic.id && linked.has(ic.id)) && (["enemy", "boss", "npc"].includes(ic.kind) ? show.enemies : show.items),
    ),
  };
}
export function sampleSpawns(data: Analysis, random = Math.random) {
  const grouped = new Map<string, Actor[]>();
  for (const a of data.actors) {
    if (a.kind !== "enemy" || !a.group) continue;
    const row = grouped.get(a.group) ?? [];
    row.push(a);
    grouped.set(a.group, row);
  }
  for (const [key, group] of grouped) {
    const n = Math.min(group.length, data.groups[key] ?? 1);
    for (let i = 0; i < group.length; i++) {
      const j = i + Math.floor(random() * (group.length - i));
      [group[i], group[j]] = [group[j], group[i]];
      group[i].active = i < n;
    }
  }
}
