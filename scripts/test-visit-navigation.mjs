import assert from "node:assert/strict";
import { build } from "esbuild";
import { fileURLToPath } from "node:url";

const result = await build({
  stdin: {
    contents: ["geometry", "visit-navigation", "sample"].map((name) => 'export * from "./' + name + '";').join("\n"),
    resolveDir: fileURLToPath(new URL("../src/analysis/", import.meta.url)),
  },
  platform: "node",
  bundle: true,
  write: false,
  format: "esm",
});
const { navigatorFor, floorCast, example } = await import(
  "data:text/javascript;base64," + Buffer.from(result.outputFiles[0].contents).toString("base64")
);
const p = (x, y) => ({ x, y });
const wall = (x, y, u, v, opts = {}) => ({
  kind: "rect",
  a: p(x, y),
  b: p(u, v),
  color: "#ffffff",
  fill: true,
  width: 0.002,
  ...opts,
});
const scene = (vectors, scale = 1) => ({
  cells: [],
  vectors,
  scale,
  wallHeight: 3,
  legend: [
    { role: "wall", color: "#ffffff", name: "Wall" },
    { role: "wall", color: "#00ff00", height: 0.4, name: "Cover" },
    { role: "floor", color: "#1f1f1f", name: "Floor" },
  ],
});
function detour(map, a, b) {
  const nav = navigatorFor(map);
  assert.equal(nav.clear(a, b), false);
  const path = nav.path(a, b);
  assert.ok(path?.length > 1, "Expected a detour");
  assert.deepEqual(path.at(-1), b);
  assert.deepEqual(path, nav.path(a, b));
  let from = a;
  for (const to of path) {
    const dx = to.x - from.x,
      dy = to.y - from.y,
      d = Math.hypot(dx, dy);
    assert.ok(d > 0);
    assert.ok(nav.clear(from, to));
    assert.ok(floorCast(map, from, p(dx / d, dy / d)) > d);
    from = to;
  }
  return path;
}

const open = scene([wall(0, -1, 2, 1, { color: "#1f1f1f" })]);
const empty = navigatorFor(open);
assert.deepEqual(empty.path(p(-1, 0), p(4, 0)), [p(4, 0)]);
assert.deepEqual(empty.path(p(-1, 0), p(-1, 0)), []);
assert.equal(navigatorFor({ ...open }), empty);
assert.notEqual(navigatorFor({ ...open, scale: 0.5 }), empty);
assert.notEqual(navigatorFor({ ...open, vectors: [wall(1, -1, 2, 1)] }), empty);

for (const scale of [1, 1 / 32, 2]) {
  const map = scene([wall(1 / scale, -3 / scale, 2 / scale, 3 / scale, { color: "#00ff00" })], scale);
  const route = detour(map, p(0, 0), p(3 / scale, 0));
  assert.ok(route.some((q) => Math.abs(q.y) * scale > 3));
  const nav = navigatorFor(map);
  assert.equal(nav.path(p(1.5 / scale, 0), p(0, 0)), undefined);
  assert.equal(nav.path(p(0, 0), p(1.5 / scale, 0)), undefined);
  route[0].x = 9999;
  assert.notEqual(nav.path(p(0, 0), p(3 / scale, 0))[0].x, 9999);
}

// Getting out of a U initially requires moving away from the destination.
const pocket = scene([wall(1, 0, 7, 0.4), wall(1, 0, 1.4, 6), wall(6.6, 0, 7, 6)]);
assert.ok(detour(pocket, p(4, 2), p(4, -2)).some((q) => q.y > 6));
const closed = scene([...pocket.vectors, wall(1, 5.6, 7, 6)]);
assert.equal(navigatorFor(closed).path(p(4, 2), p(4, -2)), undefined);
const frame = scene([wall(-2, -2, 2, 2, { fill: false, width: 0.2 })]);
assert.equal(navigatorFor(frame).path(p(0, 0), p(4, 0)), undefined);
detour(frame, p(-3, 0), p(3, 0));

// Two touching cells cannot be crossed diagonally through the common corner.
const tile = { k: 0, color: "#ffffff" };
const cells = {
  ...scene([], 1 / 32),
  cells: [
    { ...tile, i: 0, j: 1 },
    { ...tile, i: 1, j: 0 },
  ],
};
detour(cells, p(16, 16), p(48, 48));
detour(scene([wall(-1, -2, 1, 2, { kind: "line", width: 0.0001 })]), p(-3, 0), p(3, 0));
detour(scene([wall(-2, -1, 2, 1, { kind: "ellipse", width: 0.1 })]), p(-3, 0), p(3, 0));
detour(scene([wall(-2, 0, 2, 0, { kind: "arc", bend: p(0, 2), width: 0.4 })]), p(0, -2), p(0, 3));
const gates = scene([wall(-2, -3, 0, 3), wall(0.3, -3, 2, 3)]);
assert.equal(navigatorFor(gates).clear(p(0.15, -4), p(0.15, 4)), true);
const doors = scene([wall(0, -10, 0.1, 0), wall(0, 1, 0.1, 10), wall(3, -10, 3.1, -4), wall(3, -3, 3.1, 10)]);
const route = detour(doors, p(-2, -2), p(5, -1));
assert.ok(route.some((q) => q.y > 0) && route.some((q) => q.y < -3));
// Distant props must not hide the ends of a long dividing wall. Repeated
// path requests share the same local graph but get independent point lists.
const dense = scene([
  wall(-0.2, -400, 0.2, 400),
  ...Array.from({ length: 180 }, (_, i) => wall(15 + i, 1, 15.5 + i, 2)),
]);
detour(dense, p(-2, 0), p(2, 0));
detour(dense, p(-2, 0), p(2, 1));
const arrivals = example(false);
const metre = (x, y) => p(x / arrivals.scale, y / arrivals.scale);
detour(arrivals, metre(10, 15), metre(30, 15));
detour(arrivals, metre(2, 26), metre(8, 29));
console.log("Navigation checks passed for floors, cover, cells, sealed rooms, strokes, curves, doorways and detours.");
