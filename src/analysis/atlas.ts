import type { Category, Scene } from "./types";
import { createActor, motion, sanitizeAnalysis } from "./model";
import { atlasFloor } from "./atlas-floor";

const point = (x: number, y: number) => ({ x: x * 32, y: y * 32 });
export const atlasPoint = {
  Q: point(8, 12), A: point(8, 18), B: point(32, 18),
  S: point(8, 32), E: point(40, 18), T: point(44, 24),
};

// T2 drawing. Coordinates in metres from the north-west corner, north up.
// The carousel's A/B task case is not one of the eight ordinary loot slots.
export function atlasExample(en: boolean): Scene {
  const data = sanitizeAnalysis();
  const name = (cn: string, english: string) => en ? english : cn;
  data.profile.name = "T2";
  data.gait = "run";
  data.weight = 0;
  const route = (id: string, label: string, category: Category, coords: number[][]) => {
    data.routes.push({
      id, name: label, category, points: coords.map(([x,y]) => point(x,y)),
      dashed: false, arrows: true, visible: id === "south-search", color: id.startsWith("south") ? "#3ca2f5" : "#38c798",
    });
  };
  route("south",name("南门直达","South direct"),"main",[[8,32],[8,12]]);
  route("east",name("东门直达","East direct"),"side",[[40,18],[32,18],[32,22],[8,22],[8,12]]);
  route("south-search",name("南门 · 座椅与休息室","South · seats & lounge"),"search",[
    [8,32],[8,29.55],[13.2,29.55],[8,29.55],[8,25],[2.3,25],[2.3,23],[2.3,25],[8,25],[8,12],
  ]);
  route("east-search",name("东门 · 手推车区","East · cart bay"),"search",[
    [40,18],[34.15,18],[34.15,16.4],[34.15,18],[34.15,27.8],[38.5,27.8],[34.15,27.8],
    [34.15,23],[26.3,23],[26.3,24.7],[26.3,23],[8,23],[8,12],
  ]);
  // Visit all eight candidate positions before operating Q, without knowing
  // which four spawned. Approach the north shelves from the aisle at y=8.2.
  const seatsAndLounge = [[8,29.55],[13.2,29.55],[8,29.55],[8,25],[2.3,25],[2.3,23],[2.3,25],[8,25]];
  const middle = [[8,22.7],[26.3,22.7],[26.3,24.7],[26.3,22.7],[34.15,22.7]];
  const cartBay = [[34.15,27.8],[38.5,27.8],[34.15,27.8]];
  const baggage = [[32.5,7.15],[38.15,7.15],[32.5,7.15]];
  const sorting = [[19.7,8.2],[19.7,5.1],[14.3,5.1],[19.7,5.1],[19.7,8.2]];
  const cafe = [[6.5,8.2],[6.5,6.7],[8.7,5.1],[6.5,6.7],[6.5,8.2]];
  route("south-full",name("南门 · 全楼搜索","South · full sweep"),"search",[
    [8,32],...seatsAndLounge,...middle,...cartBay,[34.15,16.4],[32.5,9.3],...baggage,
    [32.5,8.2],...sorting,...cafe,[8,9.2],[8,12],
  ]);
  route("east-full",name("东门 · 全楼搜索","East · full sweep"),"search",[
    [40,18],[31.6,18],[31.6,10],[32.5,8.9],...baggage,[32.5,9.3],[34.15,16.4],
    ...cartBay,...middle.slice().reverse(),...seatsAndLounge,[8,9.2],...cafe,...sorting,[8,8.2],[8,12],
  ]);
  const guard = (id: string, x: number, y: number, facing: number, label: string) => ({
    ...createActor("enemy", point(x,y), data.profile, label), id, group: "hall", rot: facing - 90,
  });
  // Each group has its own cap and a separate seed ranking. Reducing the
  // budget for an indoor-only comparison never replaces the hall patrol.
  data.groups = { hall: 1, outside: 1 };
  const outdoor = (id: string, x: number, y: number, facing: number, label: string) => ({
    ...guard(id, x, y, facing, label), group: "outside", hearing: 0.25,
  });
  data.actors = [
    guard("g1",14,8.93,180,name("分拣区","Sorting")),
    guard("g2",20,24.25,240,name("接机座椅","Seating")),
    guard("g3",38,21.35,295,name("东门南侧","East door")),
    outdoor("o1",14,36,90,name("南侧步道","South walk")),
    outdoor("o2",44,24,180,name("接驳站","Shuttle stop")),
    outdoor("o3",31,36,90,name("南侧远端","Far south walk")),
  ];
  const slots = [[9.65,4.75],[14.3,3.95],[38.15,6.1],[1.5,22.4],[13.2,29.55],[26.3,25.2],[38.5,27.85],[34.15,15.15]];
  data.visit = {
    ...data.visit, atlasExit: "A", selection: "quota", enemyCount: 2, lootCount: 4, seed: 58, route: "south-search", support: true,
    points: slots.map(([x,y],i) => ({ ...point(x,y), id: "m"+(i+1), kind: "loot", type: "random" })),
  };
  return {
    atlasTerminal: true,
    visitGroupOrder: ["hall", "outside"],
    data, vectors: atlasFloor(), cells: [], notes: [], images: [],
    icons: [
      { id: "S",kind:"door",...point(8,32),rot:270,size:42 },
      { id: "E",kind:"door",...point(40,18),rot:180,size:42 },
    ],
    scale: 1/32, wallHeight: 4, ...motion(data),
    legend: [
      {name: name("墙体","Wall"), role:"wall",color:"#71839a"},
      {name: name("低柜","Counter"), role:"wall",color:"#407578",height:0.9},
      {name: name("地面","Floor"), role:"floor",color:"#2a3742"},
      {name: name("花池","Planter"), role:"wall",color:"#517857",height:0.9},
      {name: name("接驳车","Shuttle"), role:"wall",color:"#dfab49",height:3},
      {name: name("接驳步道","Walkway"), role:"floor",color:"#414f55"},
    ],
  };
}
