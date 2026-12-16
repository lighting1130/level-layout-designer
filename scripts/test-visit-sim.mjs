// Run with node scripts/test-visit-sim.mjs. No browser, artwork, or saved project required.
import assert from "node:assert/strict";
import { build } from "esbuild";
import { fileURLToPath } from "node:url";

const bundle = await build({
  stdin: {
    resolveDir: fileURLToPath(new URL("../src/analysis/", import.meta.url)),
    contents: 'export * from "./visit-sim"; export * from "./model";',
  },
  bundle: true,
  write: false,
  format: "esm",
  platform: "node",
});
const { simulateVisit, defaultProfile, createActor } = await import(
  "data:text/javascript;base64," + Buffer.from(bundle.outputFiles[0].contents).toString("base64")
);
const near = (got, expected, accuracy = 1e-6) =>
  assert.ok(Math.abs(got - expected) <= accuracy, got + " ≠ " + expected);
const p = (x, y = 0) => ({ x, y });
const path = (...points) => ({ id: "main", points });
const guard = (x, options = {}) => ({
  kind: "guard",
  actor: { ...createActor("enemy", p(x), defaultProfile, "guard"), id: "e", rot: 180, range: 3, ...options },
});
const loot = (id, x, y = 0) => ({ id, x, y, name: id, kind: "parts", rare: false });
const area = { id: "hall", a: p(10, 1), b: p(4, -1) };
const scene = {
  scale: 1,
  speed: 2,
  radius: 2,
  wallHeight: 4,
  cells: [],
  vectors: [],
  legend: [{ color: "#ffffff", role: "wall", name: "wall" }],
  data: {
    poi: { regions: [area] },
    routes: [],
    actors: [],
    profile: { ...defaultProfile, playerRange: 5, playerFov: 90 },
  },
};
const config = { area: "", search: 2, radius: 0.5 };
const run = (route, enemies = [], items = [], settings = {}, map = scene) =>
  simulateVisit(map, route, { ...config, ...settings }, { enemies, items });
const straight = path(p(0), p(20));
assert.deepEqual(run(straight).events, []);
assert.deepEqual(run(straight, [guard(100)]).events, []);
assert.equal(run(path(p(1), p(1))), undefined);
const normal = run(straight, [guard(10)]);
assert.deepEqual(
  normal.events.map((e) => e.kind),
  ["spot", "seen", "heard"],
);
near(normal.events[0].time, 2.5);
near(normal.events[1].time, 3.5);
near(normal.events[2].time, 4);
near(normal.tracks.spot[0].from, 2.5);
near(normal.tracks.seen[0].from, 3.5);
near(normal.tracks.heard[0].from, 4);
near(normal.tracks.heard[0].to, 6.05);
const overlapping = run(straight, [guard(10), guard(11, { id: "second" })]);
assert.equal(overlapping.tracks.heard.length, 1);
near(overlapping.tracks.heard[0].to, 6.55);
assert.deepEqual(run(straight).tracks, { spot: [], seen: [], heard: [], loot: [], chase: [], sweep: [], fight: [], support: [] });
for (const e of normal.events) assert.deepEqual(normal.at(e.time).player, e.point);

// Entry/exit are measured in metres along the original route. Ignore the second visit.
const hall = { area: "hall" };
const scaled = { ...scene, scale: 2 };
const loop = path(p(0), p(7), p(7), p(12), p(5));
const visit = run(loop, [guard(12)], [loot("outside", 10.1)], hall, scaled);
assert.equal(visit.route, loop);
near(visit.startM, 8);
near(visit.endM, 20);
near(visit.duration, 6);
near(visit.at(-1).player.x, 4);
near(visit.at(999).metres, 20);
near(visit.at(999).player.x, 10);
assert.deepEqual(
  visit.events.map((e) => e.kind),
  ["spot"],
);
near(visit.events[0].time, 5.5);
near(run(straight, [], [], hall).duration, 3);
near(run(path(p(8), p(12)), [], [], hall).duration, 1);
assert.equal(run(straight, [], [], { area: "deleted" }), undefined);
assert.equal(run(path(p(3), p(5, 2)), [], [], hall), undefined); // touches one corner
assert.equal(run(path(p(0), p(3)), [], [], hall), undefined);

// Adjacent searches stack. A second pass through an already searched item does not.
const found = run(path(p(0), p(10), p(0)), [], [loot("a", 6.25), loot("b", 6.25)], hall, scaled);
assert.deepEqual(
  found.events.filter((e) => e.kind === "loot").map((e) => [e.id, e.time]),
  [
    ["a", 2],
    ["b", 4],
  ],
);
near(found.duration, 16);
assert.equal(found.at(2).searching, true);
assert.equal(found.at(5).searching, true);
near(found.at(5).metres, 12);
assert.equal(found.at(6).searching, false);
near(found.at(7).player.x, 7);
near(run(straight, [], [loot("tiny", 1.523)], { radius: 0.001 }).events[0].time, 0.761);
const endpoints = run(straight, [], [loot("start", 0), loot("end", 20)], { radius: 0 });
assert.deepEqual(
  endpoints.events.filter((e) => e.kind === "loot").map((e) => e.time),
  [0, 12],
);
assert.equal(endpoints.at(14).searching, false);
near(endpoints.duration, 14);

// A solid prevents sight and pickup, but hearing alone is not a sighting.
const short = path(p(0), p(3));
const wall = { kind: "rect", a: p(4, -2), b: p(4.5, 2), width: 0.01, fill: true, color: "#ffffff" };
const enclosed = { ...scene, vectors: [wall] };
const blocked = run(short, [guard(5)], [loot("hidden", 5)], { radius: 5 }, enclosed);
assert.deepEqual(
  blocked.events.map((e) => e.kind),
  ["heard"],
);
near(blocked.events[0].time, blocked.duration);
const cover = { ...enclosed, wallHeight: 0.8 };
const over = run(short, [guard(5, { eye: 0.7 })], [loot("behind", 5)], { radius: 5 }, cover);
assert.deepEqual(
  over.events.map((e) => e.kind),
  ["spot", "heard"],
);
near(over.events[0].time, 0);

// The player faces the outgoing leg directly at a bend.
const turn = run(path(p(0), p(2), p(2, 4)), [guard(2, { y: 4 })]);
near(turn.at(1).rot, 90);
near(turn.events.find((e) => e.kind === "spot").time, 1);
const fromBehind = run(straight, [guard(-1, { rot: 0 })]);
assert.deepEqual(
  fromBehind.events.map((e) => e.kind),
  ["seen", "heard"],
);

// While the player searches, a patrol walks into view. All three sensors
// refer to the same replay clock. Search delay also shifts the second pickup.
const patrol = { id: "patrol", points: [p(8), p(0)] };
const moving = guard(8, { patrol: "patrol", range: 2, speed: 2, turn: 0, wait: 0 });
const map = {
  ...scene,
  radius: 1,
  data: { ...scene.data, routes: [patrol], profile: { ...scene.data.profile, playerRange: 2 } },
};
const paused = run(short, [moving], [loot("first", 2), loot("last", 3)], { radius: 0, search: 3 }, map);
assert.deepEqual(
  paused.events.filter((e) => e.kind !== "pickup").map((e) => [e.kind, e.time]),
  [
    ["loot", 1],
    ["spot", 2],
    ["seen", 2],
    ["heard", 2.5],
    ["loot", 4.5],
  ],
);
assert.equal(paused.at(2).searching, true);
near(paused.at(2).player.x, 2);
near(paused.at(2).actors[0].x, 4);
near(paused.at(5).actors[0].x, 2);
near(paused.duration, 7.5);
assert.deepEqual(paused.tracks.loot, [
  { from: 1, to: 4 },
  { from: 4.5, to: 7.5 },
]);
assert.equal(moving.actor.x, 8);
assert.deepEqual(map.data.actors, []);
const long = run(path(p(0), p(1e8)), [guard(-20)]);
assert.ok(long.step > 0.05);
assert.deepEqual(long.events, []);

console.log("POI visit simulation checks passed.");
