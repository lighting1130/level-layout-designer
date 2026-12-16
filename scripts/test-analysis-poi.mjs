// Runs with the existing Vite/esbuild installation, no browser or extra dependencies.
import { build } from "esbuild";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";

const { outputFiles } = await build({
  absWorkingDir: fileURLToPath(new URL("../", import.meta.url)),
  stdin: {
    contents: [
      'export * from "./src/analysis/poi-math";',
      'export * from "./src/analysis/poi-data";',
      'export { poiClick } from "./src/analysis/poi";',
      'export { sanitizeAnalysis } from "./src/analysis/model";',
    ].join("\n"),
    resolveDir: fileURLToPath(new URL("../", import.meta.url)),
  },
  bundle: true,
  write: false,
  loader: { ".css": "empty" },
  platform: "node",
  format: "esm",
});
const mod = await import("data:text/javascript;base64," + Buffer.from(outputFiles[0].contents).toString("base64"));
const { areaStats, centre, clearance, closest, curve, doorChecks, pointAt, poiClick, sanitizeAnalysis, sanitizePoi } =
  mod;

const wall = (x) => ({
  kind: "line",
  width: 10,
  color: "#aabbcc",
  a: { x, y: 120 },
  b: { x, y: 280 },
  fill: false,
});
const data = sanitizeAnalysis({
  routes: [
    {
      id: "loop",
      name: "East",
      points: [
        { x: 100, y: 100 },
        { x: 300, y: 100 },
        { x: 300, y: 450 },
        { x: 590, y: 450 },
      ],
    },
  ],
});
const scene = {
  data,
  scale: 0.01,
  wallHeight: 3,
  cells: [],
  vectors: [wall(265), wall(335)],
  legend: [{ role: "wall", color: "#aabbcc", height: 0.4 }],
  icons: [
    { id: "Door:1", kind: "door", x: 300, y: 200, size: 24 },
    { id: "Key:2", kind: "key", x: 125, y: 90, size: 24 },
    { id: "Item", kind: "chest", x: 85, y: 135, size: 24 },
  ],
};
const events = [];
const tools = {
  scene,
  mode: "",
  selected: "loop",
  en: true,
  setMode: (mode) => {
    tools.mode = mode;
  },
  commit: (fn) => fn(data),
  message: (text) => events.push(text),
};
function click(x, y) {
  poiClick(tools, { x, y });
}

tools.mode = "poi:box";
click(50, 50);
click(150, 150);
tools.mode = "poi:box";
click(630, 490);
click(550, 410);
const [a, b] = data.poi.regions;
const route = data.routes[0];
assert.equal(closest(route, centre(a), a).along, 0);
assert.equal(closest(route, centre(b), b).along * scene.scale, 8.4);
assert.equal(closest(route, { x: 0, y: 0 }, { a: { x: 0, y: 0 }, b: { x: 80, y: 50 } }), undefined);
assert.deepEqual(pointAt(route, 0.5), { x: 300, y: 320 });
tools.mode = "poi:loot:rare";
click(85, 135);
assert.deepEqual(areaStats(data.poi, scene.icons, scene.scale, a), {
  area: 1,
  total: 2,
  density: 200,
  doors: 0,
  loot: { common: 1, rare: 1, epic: 0 },
});
assert.equal(areaStats(data.poi, scene.icons, scene.scale).doors, 1);

tools.mode = "poi:link";
click(125, 90);
click(300, 200);
tools.mode = "poi:link";
click(125, 90);
click(300, 200);
assert.deepEqual(data.poi.links, [{ from: "Key:2", to: "Door:1", label: "" }]);
assert.ok(events.includes("Already linked"));

tools.mode = "poi:width:n";
click(300, 200);
assert.equal(clearance(data.poi.sections[0], scene).width, 0.6); // 0.7 m center spacing less two 0.05 m half-strokes
assert.equal(clearance(doorChecks(scene, 100)[0], scene).width, 0.6);
assert.equal(mod.bottlenecks(scene, route, 10).sections.length, 1);
data.poi.diameter = 0.4;
assert.equal(mod.bottlenecks(scene, route, 10).sections.length, 0);
assert.equal(clearance({ at: { x: 300, y: 200 }, axis: { x: 0, y: 1 } }, scene), null);
assert.equal(clearance({ at: { x: 265, y: 200 }, axis: { x: 1, y: 0 } }, scene).width, 0);
const cellScene = {
  ...scene,
  vectors: [],
  scale: 1 / 32,
  cells: [-2, 1].map((i) => ({ k: 0, i, j: 0, color: "#aabbcc" })),
};
assert.equal(clearance({ at: { x: 0, y: 16 }, axis: { x: 1, y: 0 } }, cellScene).width, 2);

const spans = [
  { from: 0, to: 1, state: 0 },
  { from: 1, to: 2, state: 3 },
];
const score = curve({ length: 2, spans }, [{ at: 0.5, name: "Break", route: "loop", score: 0 }]);
assert.equal(Math.round(score[0].score), 10);
assert.equal(score.find((p) => p.at === 0.5).score, 0);
assert.equal(Math.round(score.at(-1).score), 95);

const saved = JSON.parse(JSON.stringify(data));
assert.deepEqual(sanitizeAnalysis(saved).poi, data.poi);
assert.equal(sanitizePoi({ regions: [{ id: "POI", a: {}, b: {} }], sections: [null] }).regions.length, 0);
assert.equal(sanitizePoi({ events: [{ route: "r", at: 3, score: 123 }] }).events[0].score, 100);
console.log("POI checks passed: regions, routes, loot, links, geometry, tension and round-trip.");
