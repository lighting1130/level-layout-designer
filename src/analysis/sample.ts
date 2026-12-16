import type { Analysis, Scene, Pt, Route } from "./types";
import { createActor, motion, sanitizeAnalysis } from "./model";
import type { VectorShape } from "../vectors";

export const sampleViews = {
  south: { guard: "guard", observer: "view" },
  east: { guard: "east-g", observer: "east-view" },
};
export type EntryView = keyof typeof sampleViews | "both";

// Swap only the bundled pair. Custom actors, edited coordinates, patrols and speeds survive.
export function setEntryView(data: Analysis, view: EntryView) {
  data.show.routes = true;
  for (const [id, { guard, observer }] of Object.entries(sampleViews)) {
    const route = data.routes.find((r) => r.id === id);
    if (route) route.visible = view === "both" || view === id;
    if (view !== "both") for (const a of data.actors) if (a.id === guard || a.id === observer) a.active = view === id;
  }
  if (view !== "both")
    Object.assign(data.show, { enemies: true, observer: true, vision: true, hearing: true, colorize: true });
}

// Small, disposable example. It is never written into the open map.
export function example(en: boolean): Scene {
  const data = sanitizeAnalysis(),
    z = (a: string, b: string) => (en ? b : a);
  const pt = (x: number, y: number): Pt => ({ x: x * 32, y: y * 32 });
  const vectors: VectorShape[] = [];
  const wall = "#71839a",
    low = "#407578",
    floor = "#2a3742";
  const block = (x: number, y: number, X: number, Y: number, color = wall) => {
    vectors.push({
      kind: "rect",
      a: pt(x, y),
      b: pt(X, Y),
      fill: true,
      bend: null,
      color,
      constrain: false,
      width: 0.001,
    });
  };
  block(0, 0, 40, 32, floor);
  for (const p of [
    [0, 0, 40, 0.4],
    [0, 0, 0.4, 32],
    [0, 31.6, 6, 32],
    [10, 31.6, 40, 32],
    [39.6, 0, 40, 16],
    [39.6, 20, 40, 32],
    [0, 7, 5, 7.4],
    [8, 7, 18, 7.4],
    [22, 7, 31, 7.4],
    [34, 7, 40, 7.4],
    [12, 0, 12.4, 7],
    [29, 0, 29.4, 7],
    [0, 21, 5.7, 21.4],
    [5.5, 21, 5.9, 23],
    [5.5, 27, 5.9, 32],
    [30.2, 24, 30.6, 32],
    [30.3, 24, 32, 24.4],
    [36, 24, 40, 24.4],
  ])
    block(p[0], p[1], p[2], p[3]);
  for (const x of [10.95, 16.55, 22.95, 28.9])
    for (const y of [24.15, 30.7]) block(x - 0.38, y - 0.38, x + 0.38, y + 0.38);
  block(35.52, 20.52, 36.48, 21.48);
  block(2, 11, 6.5, 13, low);
  block(12, 10, 28, 20, low);
  block(15, 15.4, 25, 16.5);
  for (const x of [13, 19, 25]) block(x, 26, x + 4, 27.6, low);
  const route = (id: string, name: string, points: Pt[], color: string, category: Route["category"]) =>
    data.routes.push({
      id,
      name,
      points,
      color,
      category,
      visible: category !== "patrol",
      dashed: category === "patrol",
      arrows: true,
    });
  route("south", z("南门进场", "South entry"), [pt(8, 32), pt(8, 12)], "#3ca2f5", "main");
  route(
    "east",
    z("东门进场", "East entry"),
    [pt(40, 18), pt(32, 18), pt(32, 22), pt(8, 22), pt(8, 12)],
    "#38c798",
    "side",
  );
  route(
    "loop",
    z("等候区巡逻", "Lobby patrol"),
    [pt(20, 24.25), pt(20, 22), pt(13, 22), pt(13, 24.25)],
    "#e29375",
    "patrol",
  );
  const g = {
    ...createActor("enemy", pt(20, 24.25), data.profile, z("等候区", "Lobby")),
    id: "guard",
    iconId: "guard",
    group: "A",
    rot: 150,
  };
  data.actors = [
    g,
    { ...g, id: "east-g", iconId: "east-g", ...pt(38, 21.35), name: z("东门", "East"), rot: 205, active: false },
    { ...createActor("observer", pt(8, 31.5), data.profile, z("南门", "South")), id: "view", rot: 270, range: 23 },
    {
      ...createActor("observer", pt(39.5, 18), data.profile, z("东门入口", "East doorway")),
      id: "east-view",
      rot: 180,
      range: 24,
      active: false,
    },
  ];
  data.groups.A = 1;
  const icons = [
    ...data.actors.slice(0, 2).map((a) => ({ kind: "enemy", x: a.x, y: a.y, size: 32, rot: a.rot, id: a.id })),
    { id: "S", kind: "door", ...pt(8, 32), rot: 270, size: 42 },
    { id: "E", kind: "locked", ...pt(40, 18), rot: 180, size: 42 },
    { id: "loot", kind: "chest", ...pt(32, 18), size: 44 },
    { id: "trigger", kind: "key", ...pt(8, 12), size: 42 },
  ];
  data.poi.regions.push(
    { id: "west", name: z("服务台", "Desk"), a: pt(0.5, 8), b: pt(10, 19) },
    { id: "pass", name: z("东侧", "East"), a: pt(31, 13), b: pt(40, 21) },
  );
  data.poi.loot.loot = "rare";
  data.poi.showAreas = false;
  // These candidates only participate in the visit simulator.
  data.visit.seed = 55;
  data.visit.points = [
    { id: "service", kind: "enemy", type: "random", ...pt(3, 23.25) },
    { id: "west-hall", kind: "enemy", type: "guard", ...pt(10.5, 16) },
    { id: "baggage", kind: "enemy", type: "random", ...pt(34, 27) },
    { id: "desk-guard", kind: "enemy", type: "random", ...pt(30, 11) },
    { id: "cart", kind: "loot", type: "supplies", ...pt(9.2, 26) },
    { id: "desk", kind: "loot", type: "random", ...pt(6.9, 16.5) },
    { id: "locker", kind: "loot", type: "medical", ...pt(31, 22.8) },
    { id: "lobby", kind: "loot", type: "random", ...pt(18, 21) },
  ];
  return {
    cells: [],
    vectors,
    icons,
    notes: [],
    images: [],
    wallHeight: 4,
    scale: 1 / 32,
    data,
    ...motion(data),
    legend: [
      { name: z("墙体", "Wall"), role: "wall", color: wall },
      { name: z("低柜", "Counter"), role: "wall", color: low, height: 0.9 },
      { name: z("地面", "Floor"), role: "floor", color: floor },
    ],
  };
}

// Independent fixture. Both player routes begin with the same contact across
// the central island. All movement and awareness use the regular simulation.
export function pursuitExample(en: boolean): Scene {
  const scene = example(en);
  const d = sanitizeAnalysis();
  const pt = (x: number, y: number) => ({ x: x * 32, y: y * 32 });
  const prefix = [pt(16, 22), pt(32, 22), pt(32, 9)];
  const east = [pt(38, 9), pt(38, 18)];
  const route = scene.data.routes[0];
  d.routes = [
    {
      ...route,
      id: "return",
      name: en ? "Double back" : "绕行后折返",
      points: [...prefix, ...east, pt(32, 18), pt(32, 22), pt(8, 22)],
    },
    {
      ...route,
      id: "leave",
      name: en ? "East exit" : "绕行后离开",
      category: "exit",
      color: "#38c798",
      points: [...prefix, pt(32, 3), pt(37, 3), pt(37, 6), pt(32, 6), pt(32, 9), ...east, pt(40, 18)],
    },
  ];
  d.profile.run = 5;
  d.profile.name = en ? "Pursuit demo" : "追击演示";
  d.actors = [
    { ...createActor("enemy", pt(16, 8.7), d.profile, en ? "Hall" : "大厅"), id: "hall", rot: 90, hearing: 0.86 },
  ];
  for (const rule of Object.values(d.visit.rules)) rule.enemy = 100;
  d.visit.points = [{ ...pt(37, 3), id: "desk-key", kind: "loot", type: "key" }];
  return {
    ...scene,
    icons: scene.icons.filter((i) => i.kind === "door" || i.kind === "locked"),
    data: d,
    ...motion(d),
  };
}
