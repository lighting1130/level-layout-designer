// Exercise the single clock shared by pursuit, fights, pickups and movement.
import assert from "node:assert/strict";
import { build } from "esbuild";
import { fileURLToPath } from "node:url";

const result = await build({
  stdin: {
    contents: ["model", "visit-rules", "visit-sim", "sample"]
      .map((name) => 'export * from "./' + name + '";')
      .join("\n"),
    resolveDir: fileURLToPath(new URL("../src/analysis/", import.meta.url)),
  },
  platform: "node",
  bundle: true,
  write: false,
  format: "esm",
});
const { createActor, defaultProfile, motion, normalizeVisit, simulateVisit, example, rollVisit } = await import(
  "data:text/javascript;base64," + Buffer.from(result.outputFiles[0].contents).toString("base64")
);
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-6, a + " ≠ " + b);
const p = (x, y = 0) => ({ x, y });
const route = { id: "route", points: [p(0), p(12)] };
const item = { id: "parts", name: "Parts", kind: "parts", rare: false, ...p(0) };
const enemy = (id, x, opts = {}, kind = "guard") => ({
  kind,
  actor: { ...createActor("enemy", p(x), defaultProfile, id), id, rot: 180, speed: 2, ...opts },
});
const data = { profile: defaultProfile, weight: 70, gait: "run", routes: [], actors: [], poi: { regions: [] } };
const scene = {
  data,
  scale: 1,
  ...motion(data),
  wallHeight: 3,
  cells: [],
  vectors: [],
  legend: [{ role: "wall", name: "Wall", color: "#ffffff" }],
};
const play = (enemies, items = [], opts = {}, map = scene, r = route) =>
  simulateVisit(map, r, normalizeVisit({ radius: 0.1, search: 3, ...opts }), { enemies, items });
const when = (run, kind) => run.events.find((e) => e.kind === kind)?.time;

// A chase moves an enemy into range while the player is searching.
// The interruption delays pickup, load, subsequent movement and noise.
const guard = enemy("guard", 6);
const before = JSON.stringify([scene, guard, route, item]);
const interrupted = play([guard], [item]);
const fight = when(interrupted, "fight");
const defeat = when(interrupted, "defeat");
assert.equal(when(interrupted, "chase"), 0);
assert.equal(when(interrupted, "loot"), 0);
assert.ok(fight > 0 && fight < 1);
near(defeat - fight, 1.6);
near(interrupted.at(0.2).actors[0].x, 6 - 2 * 1.4 * 0.2);
assert.deepEqual(interrupted.at(0.2).chasing, ["guard"]);
const middle = interrupted.at(fight + 0.8);
near(middle.hp, 100 - 14 * 0.8);
near(middle.metres, 0);
assert.equal(middle.searching, false);
assert.equal(middle.searchId, item.id);
near(middle.searchProgress, fight / 3);
assert.deepEqual(middle.chasing, []);
assert.deepEqual(middle.fighting, ["guard"]);
assert.equal(interrupted.at(defeat).actors.length, 0);
assert.equal(interrupted.at(defeat).searching, true);
near(interrupted.at(defeat).searchProgress, fight / 3);
const pickup = interrupted.events.find((e) => e.kind === "pickup");
near(pickup.time, 4.6);
near(pickup.weight, 82);
near(pickup.delta, 12);
near(interrupted.at(pickup.time - 1e-6).weight, 70);
near(interrupted.at(pickup.time).speed, defaultProfile.heavyRun);
near(interrupted.at(pickup.time).radius, defaultProfile.runSound * defaultProfile.noiseFactor);
near(interrupted.at(pickup.time + 1).metres, defaultProfile.heavyRun);
near(interrupted.duration, 4.6 + 12 / defaultProfile.heavyRun);
near(interrupted.at(Infinity).hp, 77.6);
assert.equal(interrupted.outcome, "complete");
assert.equal(interrupted.tracks.loot.length, 2);
near(interrupted.tracks.loot[0].to, fight);
near(interrupted.tracks.loot[1].from, defeat);
assert.deepEqual(interrupted.tracks.chase, [{ from: 0, to: fight }]);
assert.deepEqual(interrupted.tracks.fight, [{ from: fight, to: defeat }]);
for (const e of interrupted.events) {
  const frame = interrupted.at(e.time);
  assert.deepEqual(frame.player, e.point);
  if (e.kind === "fight" || e.kind === "defeat") near(frame.hp, e.hp);
}
assert.equal(JSON.stringify([scene, guard, route, item]), before);
assert.deepEqual(play([guard], [item]).events, interrupted.events);

// The three switches are independent. Without a chase a distant guard
// cannot interrupt this search. Without a fight a chase does not stop it.
const passive = play([guard], [item], { pursuit: false, combat: false, dynamicLoad: false });
near(passive.duration, 5);
assert.equal(passive.at(4).weight, 70);
assert.equal(when(passive, "chase"), undefined);
assert.equal(when(passive, "fight"), undefined);
near(when(play([guard], [item], { combat: false }), "pickup"), 3);
const still = play([guard], [item], { pursuit: false });
assert.equal(when(still, "chase"), undefined);
assert.ok(when(still, "fight") > 3);
near(still.duration, interrupted.duration);
near(play([guard], [item], { dynamicLoad: false }).duration, 6.6);

// Overlapping enemies apply simultaneous pressure. A loss ends the actual
// replay clock and cannot award unfinished loot, or spawn later events.
const elites = [enemy("a", 1, {}, "elite"), enemy("b", 2, {}, "elite")];
const lost = play(elites, [item]);
assert.equal(lost.outcome, "down");
near(lost.duration, 100 / (2 * 24));
near(lost.at(1).hp, 52);
assert.equal(lost.events.at(-1).kind, "down");
assert.equal(lost.events.at(-1).hp, 0);
assert.equal(when(lost, "pickup"), undefined);
assert.equal(when(lost, "defeat"), undefined);
near(lost.endM, 12);
near(lost.at(Infinity).metres, 0);
near(lost.at(Infinity).weight, 70);
near(lost.at(Infinity).hp, 0);
assert.deepEqual(lost.at(Infinity).fighting, []);
assert.deepEqual(lost.tracks.loot, []);
assert.deepEqual(lost.tracks.fight, [{ from: 0, to: lost.duration }]);
const staggered = play([enemy("a", 1, {}, "scavenger"), enemy("b", 1)]);
near(staggered.duration, 3.6);
near(staggered.at(Infinity).hp, 100 - 8 * 1.2 - 14 * 1.6);
near(staggered.at(1.4).hp, 100 - 8 * 1.2 - 14 * 1.4);
assert.deepEqual(
  staggered.at(1.4).actors.map((e) => e.id),
  ["b"],
);

// The noise threshold updates at pickup time even if no movement occurred.
const listener = enemy("listener", 18, { range: 0 });
const loud = play([listener], [item], { combat: false });
near(when(loud, "heard"), 3);
near(when(loud, "chase"), 3);
const light = play([listener], [item], { loads: { parts: 2 }, combat: false });
assert.ok(when(light, "heard") > 3);
near(light.at(Infinity).weight, 72);
const immediate = play([], [item], { search: 0 });
near(immediate.at(0).weight, 82);
near(immediate.duration, 12 / defaultProfile.heavyRun);

// Hearing can start a pursuit, but an enclosed room precludes both a
// crossing and an encounter. Sample between knots as well as on them.
const wall = { kind: "rect", a: p(2, -3), b: p(2.5, 3), fill: true, width: 0.01, color: "#ffffff" };
const blocked = play(
  [enemy("blocked", 4)],
  [],
  {},
  {
    ...scene,
    vectors: [
      wall,
      { ...wall, a: p(2, -3), b: p(6, -2.5) },
      { ...wall, a: p(2, 2.5), b: p(6, 3) },
      { ...wall, a: p(5.5, -3), b: p(6, 3) },
    ],
    speed: 1,
  },
  { points: [p(0), p(1.8)] },
);
assert.equal(when(blocked, "chase"), 0);
assert.equal(when(blocked, "fight"), undefined);
assert.equal(when(blocked, "seen"), undefined);
for (let t = 0; t <= blocked.duration; t += 0.013) assert.ok(blocked.at(t).actors[0].x > 2.5);
assert.ok(blocked.at(Infinity).actors[0].x < 3);

// Losing sight and hearing for the configured delay ends the pursuit.
// The agent does not teleport back to its patrol, or follow unseen turns.
const escaped = play(
  [enemy("slow", -1, { range: 0, speed: 1 })],
  [],
  { chaseSeconds: 0.5, searchSeconds: 0 },
  { ...scene, radius: 2 },
);
const escape = when(escaped, "escape");
assert.ok(escape > 0.5 && escape < 1);
assert.deepEqual(escaped.at(escape).chasing, []);
const last = escaped.at(escape).actors[0].x;
assert.ok(last > -1);
near(escaped.at(Infinity).actors[0].x, last);
near(escaped.tracks.chase[0].to, escape);

// Default demo contains a real interrupted search, with deterministic
// replay and a completed pickup after the encounter.
const demo = example(false);
const config = demo.data.visit;
const sample = simulateVisit(demo, demo.data.routes[0], config, rollVisit(demo, config, false));
assert.ok(when(sample, "chase") < when(sample, "fight"));
assert.ok(when(sample, "loot") < when(sample, "fight"));
assert.ok(when(sample, "pickup") > when(sample, "defeat"));
assert.equal(sample.outcome, "complete");
console.log("POI pursuit, interrupted searches, combat outcomes, load and playback passed.");
