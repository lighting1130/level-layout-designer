// Verify that a second enemy gets only an old location, never the player feed.
import assert from "node:assert/strict";
import { build } from "esbuild";
import { fileURLToPath } from "node:url";

const bundle = await build({
  stdin: {
    contents: ["model", "visit-rules", "visit-sim", "sample", "visit-navigation"]
      .map((name) => 'export * from "./' + name + '";')
      .join("\n"),
    resolveDir: fileURLToPath(new URL("../src/analysis/", import.meta.url)),
  },
  platform: "node",
  bundle: true,
  write: false,
  format: "esm",
});
const { createActor, defaultProfile, normalizeVisit, simulateVisit, navigatorFor, example, rollVisit, setEntryView } =
  await import("data:text/javascript;base64," + Buffer.from(bundle.outputFiles[0].contents).toString("base64"));

const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-6, a + " ≠ " + b);
const p = (x, y = 0) => ({ x, y });
const map = {
  scale: 1,
  speed: 1,
  radius: 2,
  data: { profile: defaultProfile, weight: 0, gait: "run", routes: [], actors: [], poi: { regions: [] } },
  wallHeight: 3,
  cells: [],
  vectors: [],
  legend: [{ role: "wall", name: "Wall", color: "#ffffff" }],
};
const route = { id: "main", points: [p(0), p(24)] };
const north = { ...route, points: [p(0), p(0, -24)] };
function guard(id, x, range = 0, opts = {}) {
  return {
    kind: "guard",
    actor: { ...createActor("enemy", p(x), defaultProfile, id), id, fov: 360, hearing: 0, rot: 180, range, speed: 2, ...opts },
  };
}
const play = (enemies, changes = {}, scene = map, path = route) =>
  simulateVisit(scene, path, normalizeVisit({ support: true, ...changes }), { enemies, items: [] });
const event = (run, kind, id = "helper") => run.events.find((e) => e.kind === kind && e.id === id);
const caller = guard("caller", 1, 5);
const helper = guard("helper", 8);
const both = [caller, helper];

// Older projects continue with independent enemies. No combat or pursuit,
// no live caller, no actual listener or no active helper all preclude a call.
assert.equal(normalizeVisit({}).support, false);
for (const run of [
  play(both, { support: false }),
  play(both, { support: undefined }),
  play(both, { pursuit: false }),
  play(both, { combat: false }),
  play([helper]),
  play([caller]),
  play([caller, guard("helper", 8, 0, { active: false })]),
  play(both, { supportRadius: 6.99 }),
]) {
  assert(!run.events.some((e) => e.kind === "alert" || e.kind === "support"));
  assert.deepEqual(run.tracks.support, []);
  assert.deepEqual(run.at(0).supporting, []);
}

// The radius is measured from the sender, in metres. The caller can already
// be gone when the listener departs. The delay need not land on a tick.
const options = { supportDelay: 2.315, supportRadius: 7, searchSeconds: 1.9 };
const run = play(both, options);
const alternate = play(both, options, map, north);
const alert = event(run, "alert");
const response = event(run, "support");
const sweep = event(run, "sweep");
const escape = event(run, "escape");
assert.equal(alert.time, 0);
near(response.time, options.supportDelay);
assert(event(run, "defeat", "caller").time < response.time);
for (const e of [alert, response]) {
  assert.equal(e.sourceId, "caller");
  assert.deepEqual(e.origin, p(1));
  assert.deepEqual(e.point, p(0));
  assert.deepEqual(e.target, p(8));
}
assert(run.at(response.time).player.x > 0);
assert.deepEqual(run.at(response.time - 1e-6).supporting, []);
assert.deepEqual(run.at(response.time).supporting, ["helper"]);
assert.deepEqual(run.at(sweep.time).sweeping, ["helper"]);
assert.deepEqual(run.at(escape.time).supporting, []);
assert.deepEqual(run.tracks.support, [{ from: response.time, to: escape.time }]);
near(sweep.time, response.time + 8 / 2.8);
near(escape.time, sweep.time + options.searchSeconds);
for (const k of ["heard", "seen", "chase", "fight", "lost", "reacquire"]) assert(!event(run, k));
for (let t = response.time; t < escape.time; t += 0.077) {
  const f = run.at(t);
  assert.deepEqual(f.chasing, []);
  assert.deepEqual(f.supporting, ["helper"]);
  assert.equal(f.navigation[0].supportFrom, "caller");
  assert.equal(f.navigation[0].lost, false);
  assert.deepEqual(f.navigation[0].last, p(0));
  assert.deepEqual(f.actors[0], alternate.at(t).actors[0]);
}
assert.deepEqual(play(both, options).events, run.events);
const scaled = play([guard("caller", 2, 5), guard("helper", 16)], options, { ...map, scale: 0.5 });
near(event(scaled, "sweep").time, sweep.time);
const noSweep = play(both, { ...options, searchSeconds: 0 });
assert(!event(noSweep, "sweep"));
near(event(noSweep, "escape").time, sweep.time);

// Same-tick alerts are resolved after direct perception. The closest caller
// wins, with id breaking a tie. Zero delay cannot propagate via a listener.
const z = guard("z", 2, 5, { y: -1 });
const a = guard("a", 2, 5, { y: 1 });
const behind = guard("beyond", 14);
for (const list of [[z, a, caller, helper, behind], [helper, caller, a, z, behind]]) {
  const immediate = play(list, { supportDelay: 0, supportRadius: 7 }, map, north);
  const sent = immediate.events.filter((e) => ["alert", "support"].includes(e.kind));
  assert.deepEqual(sent.map((e) => [e.kind, e.time, e.sourceId, e.id]), [
    ["alert", 0, "a", "helper"],
    ["support", 0, "a", "helper"],
  ]);
  assert.deepEqual(immediate.at(0).supporting, ["helper"]);
}
const direct = play([guard("helper", 8, 9), caller], { supportDelay: 0 });
assert.equal(event(direct, "chase").time, 0);
assert(!event(direct, "alert"));
const cancelled = play([caller, guard("helper", 8, 7)], { supportDelay: 3 });
assert(event(cancelled, "alert"));
assert(!event(cancelled, "support"));
assert(event(cancelled, "chase").time < 3);
assert.equal(event(cancelled, "fight").sourceId, undefined);

// On personal contact a responding enemy may chase or fight. Only an actual
// response is credited. A later fight after giving up earns no such credit.
for (const range of [3, 6]) {
  const arrived = play([caller, guard("helper", 8, range)]);
  const contact = event(arrived, "seen");
  const fight = event(arrived, "fight");
  assert.equal(fight.sourceId, "caller");
  assert.equal(arrived.tracks.support[0].to, contact.time);
  assert(!event(arrived, "lost") && !event(arrived, "reacquire"));
  assert.deepEqual(arrived.at(contact.time).supporting, []);
  if (range === 6) {
    assert.deepEqual(arrived.at(contact.time).chasing, ["helper"]);
    assert.equal(arrived.at(contact.time).navigation[0].supportFrom, undefined);
  } else assert.equal(contact.time, fight.time);
  near(arrived.at(Infinity).hp, 100 - 2 * 1.6 * 14);
}
const unrelated = play(
  [caller, guard("helper", 8, 1)],
  { searchSeconds: 0 },
  map,
  { ...route, points: [p(0), p(0, 5), p(0)] },
);
assert(event(unrelated, "escape").time < event(unrelated, "fight").time);
assert.equal(event(unrelated, "fight").sourceId, undefined);

// A helper can come from outside the selected POI, around an obstacle.
// Neither motion nor interpolation can cross the wall. A sealed helper
// stays on its side rather than teleporting onto the reported position.
const wall = (a, b) => ({ kind: "rect", a, b, fill: true, width: 0.01, color: "#ffffff" });
const split = wall(p(2, -2), p(3, 2));
const room = {
  ...map,
  data: { ...map.data, poi: { regions: [{ id: "room", a: p(-1, -20), b: p(1, 1) }] } },
  vectors: [split],
};
const detour = play(both, { ...options, area: "room" }, room, north);
assert(detour.at(response.time).navigation[0].path.length > 1);
assert(event(detour, "sweep").time > sweep.time);
for (let t = response.time; t < event(detour, "sweep").time; t += 0.013) {
  const actor = detour.at(t).actors[0];
  assert(navigatorFor(room).clear(actor, actor));
}
const closed = {
  ...map,
  vectors: [split, wall(p(2, -2), p(10, -1)), wall(p(2, 1), p(10, 2)), wall(p(9, -2), p(10, 2))],
};
const blocked = play(both, { ...options, searchRadius: 1 }, closed, north);
assert(event(blocked, "escape"));
assert(!event(blocked, "sweep"));
assert(blocked.at(Infinity).actors[0].x > 3);

// Identical spawns with support toggled. Both real responses come from
// the rolled map, and a collapsed interval counts their overlap once.
const demo = example(false);
setEntryView(demo.data, "east");
const east = demo.data.routes.find((r) => r.id === "east");
const config = { ...demo.data.visit, seed: 59, route: "east", stage: "mid" };
const roll = rollVisit(demo, config, false);
const linked = { ...config, support: true };
assert.deepEqual(rollVisit(demo, linked, false), roll);
const replay = simulateVisit(demo, east, linked, roll);
const joins = replay.events.filter((e) => e.kind === "fight" && e.sourceId);
assert.equal(joins.length, 2);
assert(joins.every((e) => event(replay, "support", e.id)?.sourceId === e.sourceId));
assert(replay.tracks.support.every((s, i, all) => !i || all[i - 1].to < s.from));
console.log("Enemy support, response, priority, report memory, obstacle checks and timing passed.");
