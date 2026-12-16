import { build } from "esbuild";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
const result = await build({
  stdin: {
    resolveDir: fileURLToPath(new URL("../src/analysis/", import.meta.url)),
    contents: ["sample", "visit-sim", "visit-rules", "model", "visit-batch", "visit-navigation", "geometry"]
      .map((n) => 'export * from "./' + n + '";')
      .join("\n"),
  },
  bundle: true,
  write: false,
  platform: "node",
  format: "esm",
});
const { pursuitExample, simulateVisit, rollVisit, createActor, summarize, navigatorFor, distance } = await import(
  "data:text/javascript;base64," + Buffer.from(result.outputFiles[0].contents).toString("base64")
);

const demo = pursuitExample(false);
const config = demo.data.visit;
const [returning, leaving] = demo.data.routes;
const event = (run, kind) => run.events.find((e) => e.kind === kind);
const test = (route, changes = {}) => {
  const c = { ...config, ...changes };
  return simulateVisit(demo, route, c, rollVisit(demo, c, false));
};
const original = JSON.stringify(demo);
const back = test(returning),
  away = test(leaving);
assert.equal(JSON.stringify(demo), original);
assert.deepEqual(test(returning).events, back.events);
assert.deepEqual(
  back.events.filter((e) => e.id === "hall").map((e) => e.kind),
  ["heard", "chase", "lost", "sweep", "spot", "reacquire", "seen", "fight", "defeat"],
);
const { time: lost } = event(back, "lost"),
  { time: sweep } = event(back, "sweep"),
  { time: reacquired } = event(back, "reacquire");
assert(sweep > lost + config.chaseSeconds);
assert(reacquired > sweep && reacquired < sweep + config.searchSeconds);
assert.equal(event(back, "escape"), undefined);
assert.equal(event(away, "reacquire"), undefined);
assert.equal(event(away, "fight"), undefined);
assert.deepEqual(back.tracks.sweep, [{ from: sweep, to: reacquired }]);
assert.equal(event(away, "escape").time, sweep + config.searchSeconds);
assert.deepEqual(away.at(sweep).sweeping, ["hall"]);
assert.deepEqual(back.at(reacquired).chasing, ["hall"]);
assert.deepEqual(away.at(Infinity).navigation, []);
const summary = summarize(back, config.stage, config.seed, demo.data.profile.threshold);
assert.equal(summary.sweeps, 1);
assert.equal(summary.sweepSeconds, reacquired - sweep);
const anchor = back.at(lost).navigation[0].last;
const nav = navigatorFor(demo);
assert(!nav.clear(back.at(0).actors[0], back.at(0).player));
assert(back.at(0).navigation[0].path.length > 1);
assert(distance(back.at(sweep).actors[0], anchor) < 1e-6);

// The routes diverge after contact is lost. Enemy motion must remain
// identical until one player is perceived again, even through a route turn.
let diverged = false,
  lookedAround = false;
for (let t = lost; t < reacquired; t += 0.031) {
  const f = back.at(t),
    g = away.at(t);
  if (distance(f.player, g.player) > 1) diverged = true;
  assert(distance(f.actors[0], g.actors[0]) < 1e-6);
  assert.deepEqual(f.navigation[0].last, anchor);
  assert(f.navigation[0].lost);
  if (t >= sweep) {
    const gap = distance(f.actors[0], anchor) * demo.scale;
    assert(gap <= config.searchRadius + 1e-6);
    if (gap > 1.5) lookedAround = true;
  }
}
assert(diverged && lookedAround);
assert(!back.at(reacquired).navigation[0].lost);
assert.deepEqual(back.at(reacquired).navigation[0].last, back.at(reacquired).player);

// Check actual sub-frame positions as well as each planned segment.
// A chase must not interpolate diagonally through a solid corner.
for (const run of [back, away]) {
  for (let t = 0; t < run.duration; t += 0.017) {
    const f = run.at(t),
      actor = f.actors[0];
    if (!actor) continue;
    assert(nav.clear(actor, actor));
    const future = run.at(t + 0.001).actors[0];
    if (future) assert(distance(actor, future) * demo.scale <= actor.speed * 1.4 * 0.001 + 1e-6);
    let pos = actor;
    for (const pt of f.navigation[0]?.path ?? []) {
      assert(nav.clear(pos, pt));
      pos = pt;
    }
  }
}
const disabled = test(leaving, { pursuit: false });
assert(!disabled.events.some((e) => ["chase", "lost", "sweep", "escape"].includes(e.kind)));
const noSearch = test(leaving, { searchSeconds: 0 });
assert(!event(noSearch, "sweep"));
assert.equal(event(noSearch, "escape").time, event(noSearch, "lost").time + config.chaseSeconds);
const small = test(leaving, { searchSeconds: 2, searchRadius: 1 });
assert(Math.abs(event(small, "escape").time - event(small, "sweep").time - 2) < 1e-6);
for (let t = event(small, "sweep").time; t < event(small, "escape").time; t += 0.025)
  assert(distance(small.at(t).actors[0], anchor) * demo.scale <= 1.0001);

// Even when the player is visible above a low counter at close range,
// the enemy must flank the obstruction before contact.
const p = (x, y) => ({ x, y });
const obstacle = { kind: "rect", a: p(-0.4, -2), b: p(0.4, 2), color: "#ffffff", width: 0.01, fill: true };
const corridor = {
  ...demo,
  scale: 1,
  speed: 1,
  radius: 4,
  cells: [],
  vectors: [obstacle],
  legend: [{ name: "Low", role: "wall", height: 0.5, color: obstacle.color }],
};
const guard = { ...createActor("enemy", p(-1, 0), demo.data.profile, "test"), id: "fixed", fov: 360, rot: 0, speed: 2 };
const roll = {
  enemies: [{ actor: guard, kind: "guard" }],
  items: [{ id: "a", ...p(1, 0), kind: "key", rare: false, name: "A" }],
};
const loop = simulateVisit(corridor, { points: [p(1, 0), p(4, 0)] }, { ...config, search: 6 }, roll);
assert.equal(event(loop, "seen").time, 0);
assert.equal(event(loop, "chase").time, 0);
assert(event(loop, "fight").time > 0);
assert(navigatorFor(corridor).clear(event(loop, "fight").target, event(loop, "fight").point));
assert(loop.at(0).navigation[0].path.length > 1);
console.log("Enemy pursuit, obstacle detours, memory, area search, reacquisition and timeout passed.");
