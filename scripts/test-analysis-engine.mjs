// Run with node scripts/test-analysis-engine.mjs after npm ci. No browser or assets.
import assert from "node:assert/strict";
import { build } from "esbuild";
import { fileURLToPath } from "node:url";

const bundle = await build({
  stdin: {
    resolveDir: fileURLToPath(new URL("../src/analysis/", import.meta.url)),
    contents: 'export * from "./engine"; export * from "./geometry"; export * from "./model";',
  },
  bundle: true,
  write: false,
  format: "esm",
  platform: "node",
});
const api = await import(
  "data:text/javascript;base64," + Buffer.from(bundle.outputFiles[0].contents).toString("base64")
);
const {
  createActor,
  defaultProfile,
  defaultLayers,
  analyze,
  atDistance,
  probe,
  sense,
  sightAngles,
  heatAt,
  floorCast,
} = api;
const near = (got, expected, accuracy = 1e-6) =>
  assert.ok(Math.abs(got - expected) <= accuracy, got + " ≠ " + expected);
const p = (x, y) => ({ x, y });
const actor = (x, y, rot, id = "g") => ({ ...createActor("enemy", p(x, y), defaultProfile, id), id, rot });
const route = (id, coords) => ({
  id,
  points: coords.map(([x, y]) => p(x, y)),
  visible: true,
  name: id,
  arrows: true,
  dashed: false,
  color: "#4258fc",
  category: "main",
});
const wall = (x0, y0, x1, y1, options = {}) => ({
  kind: "rect",
  a: p(x0, y0),
  b: p(x1, y1),
  width: 1e-6,
  fill: true,
  constrain: false,
  color: "#ffaacc",
  ...options,
});
const scene = (actors, routes, vectors = [], options = {}) => ({
  scale: 1,
  cells: [],
  vectors,
  legend: [
    { role: "wall", name: "Wall", color: "#ffaacc" },
    { role: "wall", name: "Low cover", height: 0.8, color: "#aa0000" },
  ],
  wallHeight: 4,
  radius: 16,
  speed: 6,
  data: { actors, routes, heatSeconds: 20, profile: defaultProfile, show: defaultLayers },
  ...options,
});

// Reduced T2 example. Only the three columns affecting these two paths are needed.
const walls = [wall(10.57, 30.32, 11.33, 31.08), wall(16.17, 23.77, 16.93, 24.53), wall(35.52, 20.52, 36.48, 21.48)];
const south = route("s", [
  [8, 32],
  [8, 12],
]);
const east = route("e", [
  [40, 18],
  [32, 18],
  [32, 22],
  [8, 22],
  [8, 12],
]);
for (const [a, path, length, both, heard] of [
  [actor(20, 24.25, 150), south, 20, 9.12124, 18.33301],
  [actor(38, 21.35, 205), east, 46, 6.9129, 21.98679],
]) {
  const map = scene([a], [path], walls);
  const f = analyze(map, 0),
    res = f.results[0];
  near(res.length, length);
  near(res.totals[1], 0);
  near(res.totals[3], both, 1e-4);
  near(res.totals[2] + res.totals[3], heard, 1e-4);
  near(
    res.totals.reduce((sum, x) => sum + x, 0),
    length,
  );
  assert.deepEqual(
    res.spans.map((s) => s.state),
    [2, 3, 2, 3, 2, 0],
  );
  for (let d = 0.017; d < length; d += 0.071) {
    const pt = atDistance(path, d, map.scale);
    assert.equal(sense(map, f, pt), res.spans.find((s) => s.to > d).state);
  }
}

// Low cover is solid for passage probes but only blocks lower sightlines.
const eye = actor(0, 16, 0);
const cover = scene([eye], [], [], {
  cells: [
    { i: 2, j: 0, k: 0, color: "#aa0000" },
    { i: 3, j: 0, k: 0, color: "#aa0000" },
  ],
  scale: 1 / 32,
});
near(floorCast(cover, eye, p(1, 0)), 64);
assert.equal(probe(cover, eye, p(160, 16)).state, "visible");
const short = { ...eye, eye: 0.65 };
const blocked = probe(cover, short, p(160, 16));
assert.equal(blocked.state, "blocked");
assert.equal(blocked.blocker, "Low cover");
near(blocked.hit, 2);
near(blocked.distance, 5);
const bands = sightAngles(cover, short, 5);
assert.deepEqual(
  bands.map((r) => r.visible),
  [true, false, true],
);
near(bands[0].to, (-Math.atan(0.25) * 180) / Math.PI, 0.001);
assert.equal(probe(cover, eye, p(10, -100)).state, "outside");
assert.equal(probe(cover, eye, p(560, 16)).state, "far");
near(probe(cover, eye, p(0, 0)).angle, -90);
// Grid-snapped points looking away from a wall should not self-occlude.
const onEdge = scene([], [], [], { cells: [{ i: -1, j: 0, k: 0, color: "#ffaacc" }] });
assert.equal(probe(onEdge, eye, p(5, 16)).state, "visible");
assert.equal(probe(onEdge, { ...eye, rot: 180 }, p(-5, 16)).state, "blocked");

// A single tangent point can be heard but contributes no positive path length.
const tangent = scene(
  [actor(0, 0, 270)],
  [
    route("straight", [
      [-2, 5],
      [2, 5],
    ]),
    route("split", [
      [-2, 5],
      [0, 5],
      [2, 5],
    ]),
    route("through", [
      [-2, 4.999],
      [2, 4.999],
    ]),
  ],
  [],
  { radius: 5 },
);
const tangentFrame = analyze(tangent, 0);
assert.equal(sense(tangent, tangentFrame, p(0, 5)), 2);
for (const v of tangentFrame.results.slice(0, 2)) assert.deepEqual(v.spans, [{ from: 0, to: 4, state: 0 }]);
near(tangentFrame.results[2].totals[2], 2 * Math.sqrt(25 - 4.999 ** 2));

// One enemy sees, another hears. Their overlap contributes once to the union.
const walker = route("w", [
  [0, 0],
  [8, 0],
  [8, 4],
]);
const observer = { ...actor(2, 1, 0), kind: "observer" };
const map = scene([{ ...actor(0, 0, 0), hearing: 0 }, actor(8, 0, 0, "second"), observer], [walker], [], { radius: 2 });
const frame = analyze(map, 0);
assert.equal(sense(map, frame, p(7, 0)), 3);
assert.equal(sense(map, frame, p(5, 0)), 1);
near(heatAt(map, p(7, 0)).seconds, 20);
assert.equal(heatAt(map, p(7, 0)).peak, 2);
assert.deepEqual(atDistance(walker, 10, 1), p(8, 2));
assert.deepEqual(atDistance(walker, 5, 0.5), p(8, 2));
assert.equal(sense(map, frame, p(8, 4)), 1);

// A patrol walks, waits, turns, then retraces open paths. Visibility toggles
// hide the line without deleting it from the clock.
const patrol = { ...actor(0, 0, 180), patrol: "w", speed: 2, wait: 1, turn: 2 };
const motion = scene([patrol], [{ ...walker, visible: false }], [], { radius: 0.5 });
const snapshot = (t) => analyze(motion, t).actors[0];
near(snapshot(2).x, 4);
near(snapshot(4.5).x, 8);
near(snapshot(4.5).rot, 0);
near(snapshot(6).rot, 45);
near(snapshot(8).y, 2);
near(snapshot(16).y, 0);
near(snapshot(24).x, 0);
const exposure = heatAt(motion, p(7, 0));
assert.ok(exposure.seconds > 0 && exposure.seconds < 20 && exposure.peak === 1);

// Vector outlines should match editable geometry, including round caps and arcs.
const curved = scene([], [], [wall(0, 0, 10, 0, { kind: "arc", bend: p(5, 5), width: 1 })]);
near(floorCast(curved, p(5, 12), p(0, -1)), 6.5, 0.002);
const wallLine = scene([], [], [wall(4, 0, 4, 8, { kind: "line", width: 2 })]);
near(floorCast(wallLine, p(0, 4), p(1, 0)), 3);
near(floorCast(wallLine, p(4, 11), p(0, -1)), 2);
assert.equal(floorCast(wallLine, p(4, 4), p(1, 0)), 0);
console.log("Level analysis engine checks passed.");
