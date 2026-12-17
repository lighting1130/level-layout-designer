import assert from "node:assert/strict";
import { build } from "esbuild";
import { fileURLToPath } from "node:url";

const mod = await build({
  stdin: {
    resolveDir: fileURLToPath(new URL("../src/analysis/", import.meta.url)),
    contents: ["visit-sweep", "visit-navigation", "visit-rules", "sample"]
      .map((name) => 'export * from "./' + name + '";')
      .join("\n"),
  },
  bundle: true,
  platform: "node",
  format: "esm",
  write: false,
});
const { buildSweepRoute, example, navigatorFor, visitCandidates } = await import(
  "data:text/javascript;base64," + Buffer.from(mod.outputFiles[0].contents).toString("base64")
);

const p = (x, y) => ({ x, y });
const loot = (id, x, y) => ({ id, x, y, kind: "loot", type: "random" });
const wall = (x, y, u, v) => ({
  kind: "rect",
  a: p(x, y),
  b: p(u, v),
  color: "#ffffff",
  fill: true,
  width: 0.002,
});
const scene = {
  cells: [],
  vectors: [wall(1, -4, 2, 4)],
  scale: 1,
  wallHeight: 3,
  legend: [{ role: "wall", color: "#ffffff", name: "Wall" }],
  data: { poi: { regions: [{ id: "west", name: "West", a: p(-2, 6), b: p(0, 0) }] }, routes: [] },
};
const source = { id: "source", points: [p(0, 0), p(7, 0)] };
const c = {
  area: "",
  existing: false,
  points: [loot("near", 3, 0), loot("far", 0, 5), { ...loot("skip", -4, 0), kind: "enemy" }],
};
const safe = (map, route, original) => {
  const nav = navigatorFor(map);
  assert.equal(route.category, "search");
  assert.deepEqual(route.points[0], original.points[0]);
  assert.deepEqual(route.points.at(-1), original.points.at(-1));
  route.points.slice(1).forEach((to, i) => assert.ok(nav.clear(route.points[i], to)));
};
const { route } = await buildSweepRoute(scene, c, source, true);
safe(scene, route, source);
// The nearer item by direct distance needs a longer detour behind the wall.
assert.deepEqual(route.points[1], p(0, 5));
assert.deepEqual(route.points.at(-2), p(3, 0));
assert.deepEqual(source.points, [p(0, 0), p(7, 0)]);
const west = await buildSweepRoute(scene, { ...c, area: "west" }, source, true);
safe(scene, west.route, source);
assert.ok(!west.route.points.some(({ x, y }) => x === 3 && y === 0));
assert.match(west.route.name, /West/);
const again = await buildSweepRoute({ ...scene, data: { ...scene.data, routes: [route] } }, c, source, true);
assert.notEqual(again.route.id, route.id);
assert.equal(again.route.name, route.name + " 2");

// A filled object, a sealed room, or an inaccessible exit must not create partial routes.
const sealed = { ...scene, vectors: [...scene.vectors, wall(4, -4, 5, 4), wall(1, -4, 5, -3), wall(1, 3, 5, 4)] };
for (const [map, points, path] of [
  [scene, [], source],
  [scene, [loot("blocked", 1.4, 0)], source],
  [sealed, c.points, source],
  [sealed, [loot("reachable", 0, 1)], { points: [p(0, 0), p(3, 0)] }],
  [sealed, c.points, { points: [p(1.5, 0), p(5, 0)] }],
  [scene, [loot("start", 0, 0)], { points: [p(0, 0), p(0, 0)] }],
]) {
  const result = await buildSweepRoute(map, { ...c, points }, path, false);
  assert.ok(result.error && !result.route);
}
const many = Array.from({ length: 101 }, (_, i) => loot("l" + i, -i, 0));
const large = await buildSweepRoute(scene, { ...c, points: many }, source, true);
safe(scene, large.route, source);
assert.ok(large.route.points.length > 101);
const demo = example(false);
const original = JSON.stringify(demo);
const config = demo.data.visit;
const origin = demo.data.routes[0];
const full = await buildSweepRoute(demo, config, origin, false);
safe(demo, full.route, origin);
for (const candidate of visitCandidates(demo, config).filter((v) => v.kind === "loot")) {
  assert.ok(full.route.points.some(({ x, y }) => x === candidate.x && y === candidate.y));
}
const other = await buildSweepRoute(demo, { ...config, seed: 987, stage: "late", lootCount: 0 }, origin, true);
assert.deepEqual(other.route.points, full.route.points);
assert.equal(JSON.stringify(demo), original);
console.log("Custom POI sweep planning passed");
