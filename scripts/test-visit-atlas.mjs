import assert from "node:assert/strict";
import { build } from "esbuild";
import { fileURLToPath } from "node:url";

const mod = await build({
  stdin: {
    resolveDir: fileURLToPath(new URL("../src/analysis/", import.meta.url)),
    contents: ["atlas", "model", "visit-rules", "visit-sim", "visit-navigation", "visit-batch", "../vectors"]
      .map((name) => 'export * from "./' + name + '";')
      .join("\n"),
  },
  bundle: true,
  platform: "node",
  format: "esm",
  write: false,
});
const { atlasExample, sanitizeAnalysis, sanitizeVectors, rollVisit, visitCandidates, navigatorFor, simulateVisit, summarize } =
  await import("data:text/javascript;base64," + Buffer.from(mod.outputFiles[0].contents).toString("base64"));

const scene = atlasExample(false);
const original = JSON.stringify(scene);
const config = scene.data.visit;
const pt = (x, y) => ({ x: x * 32, y: y * 32 });
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-6, `${a} != ${b}`);
const routes = Object.fromEntries(scene.data.routes.map((r) => [r.id, r]));
assert.equal(scene.scale, 1 / 32);
assert.deepEqual(sanitizeVectors(scene.vectors), scene.vectors);
assert.deepEqual(sanitizeAnalysis(scene.data).visit, config);
assert.deepEqual([config.selection, config.enemyCount, config.lootCount], ["quota", 1, 4]);
assert.deepEqual(
  scene.data.actors.map(({ id, x, y, rot }) => [id, x / 32, y / 32, rot + 90]),
  [["g1", 14, 8.93, 180], ["g2", 20, 24.25, 240], ["g3", 38, 21.35, 295]],
);
const slots = [
  [9.65, 4.75], [14.3, 3.95], [38.15, 6.1], [1.5, 22.4],
  [13.2, 29.55], [26.3, 25.2], [38.5, 27.85], [34.15, 15.15],
];
assert.deepEqual(
  config.points.map(({ id, kind, x, y }) => [id, kind, x, y]),
  slots.map(([x, y], i) => ["m" + (i + 1), "loot", x * 32, y * 32]),
);

// All eleven candidates are reachable from Q. The A/B task case is not a
// ninth ordinary loot point. Keep the carousel's rounded corners passable.
const nav = navigatorFor(scene);
const desk = pt(8, 12);
const candidates = visitCandidates(scene, config);
assert.equal(candidates.length, 11);
for (const candidate of candidates) {
  assert.ok(nav.clear(candidate, candidate), candidate.id);
  const path = nav.path(desk, candidate);
  assert.ok(path?.length, candidate.id);
  let previous = desk;
  for (const waypoint of path) {
    assert.ok(nav.clear(previous, waypoint), candidate.id);
    previous = waypoint;
  }
  assert.deepEqual([previous.x, previous.y], [candidate.x, candidate.y]);
}
for (const point of [pt(10.1, 10.4), pt(29.9, 19.9)]) assert.ok(nav.clear(point, point));
assert.ok(!nav.clear(pt(8, 14), pt(32, 14)));
assert.ok(!nav.clear(pt(8, 16), pt(32, 16)));
assert.ok(!nav.clear(pt(8, 24.15), pt(12, 24.15)));

const roll = (extra) => rollVisit(scene, { ...config, ...extra }, false);
const all = roll({ enemyCount: 0, lootCount: 8 });
assert.equal(all.enemies.length, 0);
assert.equal(all.items.length, 8);
const pickups = (run) => run.events.filter((e) => e.kind === "pickup").map((e) => e.id);
// The original coordinates of these two pickups are on shelves. They must
// remain interactable from the adjacent aisle, without walking into the shelf.
for (const [id, x, y] of [["m2", 14.3, 5.1], ["m3", 38.15, 7.1]]) {
  const route = { points: [pt(x, y), pt(x + 0.3, y)] };
  assert.ok(nav.clear(...route.points));
  assert.deepEqual(pickups(simulateVisit(scene, route, config, all)), [id]);
}
for (const [id, metres, expected] of [
  ["south", 20, []],
  ["east", 46, []],
  ["south-search", 45.8, ["m5", "m4"]],
  ["east-search", 72.9, ["m8", "m7", "m6"]],
]) {
  const route = routes[id];
  assert.deepEqual(route.points[0], id.startsWith("south") ? pt(8, 32) : pt(40, 18));
  assert.deepEqual(route.points.at(-1), desk);
  for (let i = 1; i < route.points.length; i++) assert.ok(nav.clear(route.points[i - 1], route.points[i]), id);
  const run = simulateVisit(scene, route, config, all);
  near(run.endM, metres);
  assert.deepEqual(pickups(run), expected);
  near(run.duration, metres / scene.speed + expected.length * config.search);
}

// Raising the enemy quota keeps the original sentry and all four items.
// Language, route choice and support calls do not reshuffle either pool.
const en = atlasExample(true);
const guards = (out) => out.enemies.map((e) => e.actor.id);
const loot = (out) => out.items.map(({ id, kind, rare }) => [id, kind, rare]);
const pairs = new Set();
for (let seed = 55; seed <= 74; seed++) {
  const one = roll({ seed, enemyCount: 1 });
  const two = roll({ seed, enemyCount: 2 });
  const translated = rollVisit(en, { ...config, seed, enemyCount: 2 }, true);
  assert.equal(one.enemies.length, 1);
  assert.equal(new Set(guards(two)).size, 2);
  assert.ok(guards(two).includes(guards(one)[0]));
  assert.ok(two.enemies.every((e) => e.kind === "guard"));
  assert.equal(new Set(one.items.map((item) => item.id)).size, 4);
  assert.deepEqual(two.items, one.items);
  assert.deepEqual(guards(translated), guards(two));
  assert.deepEqual(loot(translated), loot(two));
  assert.deepEqual(roll({ seed, enemyCount: 2, route: "east", support: !config.support }), two);
  pairs.add(guards(two).sort().join(","));
}
assert.deepEqual(pairs, new Set(["g1,g2", "g1,g3", "g2,g3"]));

// Pin a comparison seed, not the UI's opening seed. At the lounge, bringing
// in the same second guard earlier interrupts the second search.
function replay(route, enemyCount, support) {
  const c = { ...config, seed: 55, stage: "mid", route, enemyCount, support };
  const out = roll(c);
  const run = simulateVisit(scene, routes[route], c, out);
  const summary = summarize(run, c.stage, c.seed, scene.data.profile.threshold);
  return { out, run, summary };
}
const lone = replay("south-search", 1, true);
const independent = replay("south-search", 2, false);
const linked = replay("south-search", 2, true);
assert.deepEqual(guards(lone.out), ["g2"]);
assert.deepEqual(guards(linked.out), ["g1", "g2"]);
assert.deepEqual(loot(linked.out), [
  ["m4", "supplies", false], ["m5", "valuable", true], ["m6", "supplies", false], ["m7", "medical", false],
]);
assert.deepEqual(independent.out, linked.out);
for (const { run, summary } of [lone, independent, linked]) {
  assert.deepEqual(pickups(run), ["m5", "m4"]);
  assert.equal(summary.load, 18);
}
assert.equal(lone.summary.fights, 1);
assert.equal(lone.summary.alerts, 0);
assert.equal(independent.summary.fights, 2);
assert.equal(independent.summary.supports, 0);
assert.equal(linked.summary.fights, 2);
assert.equal(linked.summary.supportFights, 1);
const join = linked.run.events.find((e) => e.kind === "fight" && e.sourceId === "g2");
assert.equal(join.id, "g1");
assert.equal(linked.run.at(join.time).searchId, "m4");
assert.ok(join.time < independent.run.events.find((e) => e.kind === "fight" && e.id === "g1").time);
assert.ok(linked.summary.curve.calmSeconds < independent.summary.curve.calmSeconds);
near(linked.summary.hp, independent.summary.hp);
// The same pair on the direct east route can respond without joining.
const direct = replay("east", 2, true);
assert.equal(direct.summary.supports, 1);
assert.equal(direct.summary.supportFights, 0);
assert.equal(JSON.stringify(scene), original);
console.log("Atlas candidate positions, route clearance, pickups, quotas and paired runs passed.");
