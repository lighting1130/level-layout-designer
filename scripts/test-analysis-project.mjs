import assert from "node:assert/strict";
import { build } from "esbuild";
import { fileURLToPath } from "node:url";
const mod = await build({
  stdin: {
    resolveDir: fileURLToPath(new URL("../src/", import.meta.url)),
    contents: ["project", "analysis/model", "analysis/sample", "analysis/engine"]
      .map((name) => 'export * from "./' + name + '";')
      .join("\n"),
  },
  bundle: true,
  platform: "node",
  format: "esm",
  write: false,
});
const api = await import("data:text/javascript;base64," + Buffer.from(mod.outputFiles[0].contents).toString("base64"));
const {
  PROJECT_VERSION,
  PROJECT_FORMAT,
  parseProject,
  example,
  sanitizeAnalysis,
  bindIcons,
  motion,
  analyze,
  sampleSpawns,
  baseLayers,
} = api;
const parse = (x) => parseProject(JSON.stringify({ version: PROJECT_VERSION, format: PROJECT_FORMAT, ...x }));
assert.equal(PROJECT_VERSION, 5);
assert.equal(parse({ version: 1, cells: [{ i: 2, j: 1, k: 0, color: "#badbee" }] }).floors[0].cells.length, 1);
assert.equal(parse({ version: 4 }).floors[0].analysis, undefined);
const s = example(false);
const map = { ...s, analysis: s.data, level: 1 };
const project = parse({ floors: [map, { level: 2, icons: [], vectors: [], cells: [] }] });
const roundTrip = parse(project);
const floor = roundTrip.floors.find((f) => f.level === 1);
assert.deepEqual(floor.analysis, s.data);
assert.deepEqual(floor.icons, s.icons);
assert.equal(roundTrip.floors[0].analysis, undefined);
const basis = analyze(s, 0).results[0];
const near = (a, b) => assert.ok(Math.abs(a - b) < 0.005, a + " should approximate " + b);
near(basis.length, 20);
near(basis.totals[3], 9.12);
near(basis.totals[2] + basis.totals[3], 18.33);
const alternate = example(true);
sampleSpawns(alternate.data, () => 0.99);
assert.equal(alternate.data.actors.filter((a) => a.kind === "enemy" && a.active).length, 1);
const east = analyze(alternate, 0).results[1];
near(east.length, 46);
near(east.totals[3], 6.91);
near(east.totals[2] + east.totals[3], 21.99);
const preview = example(true);
const { routes, actors } = preview.data;
const visible = () => routes.filter((r) => r.visible).map((r) => r.id);
const active = () => actors.filter((a) => a.active).map((a) => a.id);
assert.deepEqual(visible(), ["south", "east"]);
api.setEntryView(preview.data, "east");
assert.deepEqual(active(), ["east-g", "east-view"]);
assert.deepEqual(visible(), ["east"]);
const eye = actors.find((a) => a.id === "east-view");
assert.deepEqual([eye.x / 32, eye.y / 32, eye.rot, eye.fov, eye.range], [39.5, 18, 180, 100, 24]);
assert.deepEqual(analyze(preview, 0).results[1], east);
routes[1].name = "My east route";
eye.range = 19;
api.setEntryView(preview.data, "both");
assert.deepEqual(visible(), ["south", "east"]);
assert.deepEqual(active(), ["east-g", "east-view"]);
api.setEntryView(preview.data, "south");
assert.deepEqual(visible(), ["south"]);
assert.deepEqual(active(), ["guard", "view"]);
assert.equal(eye.range, 19);
assert.equal(routes[1].name, "My east route");
for (const [gait, weight, speed, radius] of [
  ["walk", 74, 3, 8],
  ["walk", 75, 2, 12],
  ["run", 74, 6, 16],
  ["run", 100, 3.6, 24],
]) {
  assert.deepEqual(motion({ ...s.data, gait, weight }), { speed, radius });
}
const moving = example(true);
moving.data.actors[0].patrol = "loop";
const trip = api.traversal(moving, moving.data.routes[0]);
assert.ok(trip.samples > 1);
near(
  trip.result.totals.reduce((s, v) => s + v, 0),
  20,
);
assert.deepEqual(api.traversal(s, s.data.routes[0]).result, basis);
const moved = bindIcons(
  s.data,
  floor.icons.map((ic) => ({ ...ic, x: ic.x + 3, rot: 63 })),
  false,
);
assert.equal(moved.actors[0].x, s.data.actors[0].x + 3);
assert.equal(moved.actors[0].rot, 63);
assert.equal(bindIcons(moved, [], false).actors.length, 2);
assert.equal(baseLayers(s).icons.length, 4);
const hide = {
  ...s,
  data: { ...s.data, show: { ...s.data.show, cover: false, enemies: false, vision: false, hearing: false } },
};
assert.ok(baseLayers(hide).vectors.length < s.vectors.length);
assert.deepEqual(analyze(hide, 0).results[0], basis);
const bad = sanitizeAnalysis({
  groups: JSON.parse('{"__proto__":3}'),
  routes: [
    {
      points: [
        { x: 1, y: 2 },
        { x: 1, y: 2 },
      ],
    },
  ],
  actors: [{ x: NaN, y: 0 }],
  profile: { run: -5, enemyFov: 900 },
});
assert.equal(bad.actors.length, 0);
assert.equal(bad.routes.length, 0);
assert.ok(bad.profile.run > 0);
assert.equal(bad.profile.enemyFov, 360);
console.log("Project round trip, examples, icon binding, load, layers and spawning passed.");
