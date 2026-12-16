import type { Category, Scene } from "./types";
import { createActor, motion, sanitizeAnalysis } from "./model";
import { atlasFloor } from "./atlas-floor";

// T2 drawing. Coordinates in metres from the north-west corner, north up.
// The carousel's A/B task case is not one of the eight ordinary loot slots.
export function atlasExample(en: boolean): Scene {
  const data = sanitizeAnalysis();
  const name = (cn: string, english: string) => en ? english : cn;
  const point = (x: number, y: number) => ({ x: x * 32, y: y * 32 });
  data.profile.name = "T2";
  data.gait = "run";
  data.weight = 0;
  const route = (id: string, label: string, category: Category, coords: number[][]) => {
    data.routes.push({
      id, name: label, category, points: coords.map(([x,y]) => point(x,y)),
      dashed: false, arrows: true, visible: id === "south", color: id.startsWith("south") ? "#3ca2f5" : "#38c798",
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
  const guard = (id: string, x: number, y: number, facing: number, label: string) => ({
    ...createActor("enemy", point(x,y), data.profile, label), id, rot: facing - 90,
  });
  data.actors = [
    guard("g1",14,8.93,180,name("分拣区","Sorting")),
    guard("g2",20,24.25,240,name("接机座椅","Seating")),
    guard("g3",38,21.35,295,name("东门南侧","East door")),
  ];
  const slots = [[9.65,4.75],[14.3,3.95],[38.15,6.1],[1.5,22.4],[13.2,29.55],[26.3,25.2],[38.5,27.85],[34.15,15.15]];
  data.visit = {
    ...data.visit, selection: "quota", enemyCount: 1, lootCount: 4, seed: 55, route: "south", support: true,
    points: slots.map(([x,y],i) => ({ ...point(x,y), id: "m"+(i+1), kind: "loot", type: "random" })),
  };
  return {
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
    ],
  };
}
