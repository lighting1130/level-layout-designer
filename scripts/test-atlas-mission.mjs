import assert from "node:assert/strict";
import { build } from "esbuild";
import { fileURLToPath } from "node:url";

const mod = await build({
  stdin: {
    resolveDir: fileURLToPath(new URL("../src/analysis/", import.meta.url)),
    contents: ["atlas", "atlas-response", "model", "visit-rules", "visit-sim", "visit-navigation", "visit-batch"]
      .map((name) => 'export * from "./' + name + '";')
      .join("\n"),
  },
  bundle: true,
  platform: "node",
  format: "esm",
  write: false,
});
const { atlasExample, atlasPoint, atlasResponse, motion, normalizeVisit, navigatorFor, rollVisit, simulateVisit, summarize } =
  await import("data:text/javascript;base64," + Buffer.from(mod.outputFiles[0].contents).toString("base64"));

const scene = atlasExample(false);
const original = JSON.stringify(scene);
const config = scene.data.visit;
const nav = navigatorFor(scene);
const routes = Object.fromEntries(scene.data.routes.map((r) => [r.id, r]));
const pt = (x, y) => ({ x: x * 32, y: y * 32 });
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-6, `${a} != ${b}`);
const empty = { enemies: [], items: [] };
const span = (hold) => hold.to - hold.from;
const holds = (run, kind) => run.journey.holds.filter((h) => h.kind === kind);
const events = (run, kind) => run.events.filter((e) => e.kind === kind);
function withMotion(weight, speed = scene.data.profile.run) {
  const data = { ...scene.data, weight, profile: { ...scene.data.profile, run: speed } };
  return { ...scene, data, ...motion(data) };
}
function play(atlasExit, map = scene, roll = empty, extra = {}) {
  const c = { ...config, route: "south", ...extra, atlasExit };
  return simulateVisit(map, routes[c.route], c, roll);
}
assert.deepEqual(atlasPoint, {
  Q: pt(8, 12), A: pt(8, 18), B: pt(32, 18), S: pt(8, 32), E: pt(40, 18), T: pt(44, 24),
});
assert.equal(scene.atlasTerminal, true);
assert.ok(["A", "B"].includes(config.atlasExit));
assert.equal(normalizeVisit({ atlasExit: "T" }).atlasExit, undefined);
for (const [caseLoad, expected] of [[undefined, 10], [NaN, 10], [0, 0], [5.5, 5.5], [-1, 0], [120, 100]])
  assert.equal(normalizeVisit({ caseLoad }).caseLoad, expected);
for (const exit of ["Q", "A", "B"]) assert.equal(normalizeVisit({ atlasExit: exit }).atlasExit, exit);
for (const run of [play("Q"), play(undefined), play("A", { ...scene, atlasTerminal: undefined })]) {
  assert.equal(run.journey, undefined);
  assert.equal(run.at(run.duration).weight, 0);
  near(run.endM, 20);
  near(run.duration, 20 / 6);
  assert.deepEqual(run.at(run.duration).player, atlasPoint.Q);
}

function checkArrival(run, actual, ingress = routes.south) {
  const j = run.journey;
  assert.equal(run.outcome, "complete");
  assert.equal(j.actual, actual);
  assert.deepEqual(j.ingress, ingress);
  assert.ok(j.desk < j.start && j.start < j.take && j.take < j.exit && j.exit < j.station);
  near(j.station, run.duration);
  const position = (time, p) => {
    const { player } = run.at(time);
    near(player.x, p.x);
    near(player.y, p.y);
  };
  position(j.desk, atlasPoint.Q);
  position(j.start, atlasPoint.Q);
  position(j.take, atlasPoint[actual]);
  position(j.exit, actual === "A" ? atlasPoint.S : atlasPoint.E);
  position(j.station, atlasPoint.T);
  const ingressM = run.at(j.desk).metres;
  near(run.at(j.exit).metres - ingressM, actual === "A" ? 20 : 46);
  near(run.endM - ingressM, actual === "A" ? 72 : 56);
  near(run.at(j.station).metres, run.endM);
  const points = run.route.points;
  assert.deepEqual(points[0], ingress.points[0]);
  assert.deepEqual(points.at(-1), atlasPoint.T);
  for (let i = 1; i < points.length; i++) assert.ok(nav.clear(points[i - 1], points[i]), "blocked leg " + i);
  near(span(holds(run, "desk").at(-1)), 2);
  near(span(holds(run, "case").at(-1)), 1);
  assert.equal(holds(run, "case").filter((h) => span(h) >= 1 - 1e-6).length, 1);
  near(holds(run, "wait").reduce((sum, h) => sum + span(h), 0), j.wait);
}

// Only the stretch from Q to T is timed here. The carousel clock starts
// after the full two-second activation. B appears twelve seconds later.
for (const [choice, weight, seconds] of [["A", 0, 15], ["B", 0, 18], ["A", 75, 23], ["B", 75, 20]]) {
  const map = withMotion(weight);
  const run = play(choice, map);
  checkArrival(run, choice);
  const j = run.journey;
  assert.equal(j.choice, choice);
  assert.equal(j.miss, undefined);
  assert.equal(j.resets, 0);
  near(j.desk, 20 / map.speed);
  near(j.start - j.desk, 2);
  near(j.take - j.start, choice === "A" ? 6 / map.speed + 1 : 13);
  near(j.wait, choice === "A" ? 0 : 12 - 38 / map.speed);
  near(j.station - j.desk, seconds);
  assert.deepEqual(events(run, "pickup"), []);
  assert.equal(j.weightBefore, weight);
  assert.equal(j.weightAfter, weight + 10);
  assert.equal(run.at(j.station).weight, weight + 10);
}

// Giving the case zero weight for the control keeps the exact approach clock.
// A carries it for 66 m, B for just 18 m. Crossing 75% affects those legs
// and the noise radius immediately at the end of the successful hold.
for (const choice of ["A", "B"]) {
  const carry = choice === "A" ? 66 : 18;
  for (const [before, settings, after] of [
    [65, {}, 75], [70, { caseLoad: undefined }, 80], [74, { caseLoad: 0.5 }, 74.5],
    [70, { dynamicLoad: false }, 70], [75, {}, 85],
  ]) {
    const map = withMotion(before);
    const base = play(choice, map, empty, { caseLoad: 0 });
    const run = play(choice, map, empty, settings);
    const j = run.journey;
    const heavy = after >= map.data.profile.threshold;
    const speed = heavy ? 3.6 : 6;
    near(j.take, base.journey.take);
    near(j.station - j.take, carry / speed);
    near(run.duration - base.duration, carry * (1 / speed - 1 / map.speed));
    near(j.weightBefore, before);
    near(j.weightAfter, after);
    near(run.at(j.take - 1e-6).weight, before);
    near(run.at(j.take - 1e-6).speed, map.speed);
    near(run.at(j.take - 1e-6).radius, map.radius);
    near(run.at(j.take).weight, after);
    near(run.at(j.take).speed, speed);
    near(run.at(j.take).radius, heavy ? 24 : 16);
    near(run.at(j.station).weight, after);
    assert.equal(events(run, "pickup").length, 0);
    if (before < 75 && heavy) near(j.station - j.desk, choice === "A" ? 4 + 66 / 3.6 : 20);
  }
}

// In this linked run the outside patrol interrupts A with 0.05 s left.
// Only the successful hold at B makes the player heavy.
const crossing = withMotion(70);
const west = { ...config, route: "south", seed: 58, support: true };
const rerouted = play("A", crossing, rollVisit(crossing, west, false), west);
checkArrival(rerouted, "B");
near(rerouted.at(rerouted.journey.miss).weight, 70);
near(rerouted.journey.take, 21.3);
near(rerouted.at(rerouted.journey.take).weight, 80);
near(rerouted.duration, 26.3);

// Exactly four seconds still fits. Arriving a fraction later means the
// player must continue east. No case is taken at A on a diversion.
const exact = play("A", withMotion(0, 2));
checkArrival(exact, "A");
near(exact.journey.take - exact.journey.start, 4);
const slow = play("A", withMotion(0, 1.9));
checkArrival(slow, "B");
assert.equal(slow.journey.choice, "A");
assert.ok(slow.journey.miss >= slow.journey.start && slow.journey.miss < slow.journey.take);
near(slow.journey.wait, 0);
near(slow.journey.miss - slow.journey.start, 4);
assert.ok(span(holds(slow, "case")[0]) < 1);
const late = play("A", withMotion(0, 1));
checkArrival(late, "B");
assert.equal(holds(late, "case").length, 1);
near(late.at(late.journey.miss).metres, 24);

// Replaying an already extended route replaces its suffix. A normal item
// only visible on the way out must not trigger another search past Q.
const afterDesk = { ...pt(32, 21), id: "outbound", kind: "parts", rare: false, name: "Parts" };
const replay = simulateVisit(scene, exact.route, { ...config, route: "south", atlasExit: "B" }, {
  enemies: [], items: [afterDesk],
});
checkArrival(replay, "B");
near(replay.duration, 20 / 6 + 18);
assert.deepEqual(events(replay, "pickup"), []);

// A change of extraction route leaves the draw and the entire approach
// unchanged. Two pickups take the player over the threshold before Q.
const loaded = withMotion(65);
const c = { ...config, seed: 33, stage: "mid", route: "south-search", support: true };
const roll = rollVisit(loaded, c, false);
const snapshot = JSON.stringify(roll);
const entrance = play("Q", loaded, roll, c);
assert.deepEqual(events(entrance, "pickup").map((e) => e.id), ["m5", "m4"]);
assert.deepEqual(events(entrance, "defeat").map((e) => e.id), ["g2", "o1"]);
for (const choice of ["A", "B"]) {
  assert.deepEqual(rollVisit(loaded, { ...c, atlasExit: choice }, false), roll);
  const run = play(choice, loaded, roll, c);
  checkArrival(run, choice, routes[c.route]);
  near(run.journey.desk, entrance.duration);
  assert.deepEqual(run.roll, roll);
  assert.deepEqual(run.events, entrance.events);
  near(run.duration - entrance.duration, choice === "A" ? 23 : 20);
  for (const time of [run.journey.desk, run.journey.take, run.journey.exit, run.duration]) {
    const frame = run.at(time);
    near(frame.hp, 55.2);
    near(frame.weight, time < run.journey.take ? 79 : 89);
    near(frame.speed, 3.6);
    assert.equal(frame.actors.length, 0);
  }
  const summary = summarize(run, c.stage, c.seed, loaded.data.profile.threshold);
  assert.deepEqual([summary.items, summary.fights, summary.supportFights, summary.load], [2, 2, 1, 89]);
}
assert.equal(JSON.stringify(roll), snapshot);

// O3 starts outside, crosses the east door during activation, then only
// encounters the player on B. The fight uses up part of the wait for B.
const east = { ...c, route: "east", seed: 1 };
const pair = rollVisit(scene, east, false);
for (const choice of ["A", "B"]) {
  const run = play(choice, scene, pair, east);
  checkArrival(run, choice, routes.east);
  const j = run.journey;
  const response = atlasResponse(run);
  assert.deepEqual(run.at(j.desk).supporting, ["o3"]);
  assert.equal(response.entry.door, "E");
  assert.ok(response.sent < j.desk && j.desk < response.entry.time && response.entry.time < j.start);
  assert.equal(response.joined, choice === "B");
  near(run.at(j.desk).hp, 77.6);
  near(run.at(j.station).hp, choice === "A" ? 77.6 : 55.2);
  if (choice === "B") {
    assert.ok(j.start < response.fight && response.fight < j.take);
    near(j.wait, 12 - 38 / 6 - config.fightSeconds);
    near(j.station - j.desk, 18);
  }
}

// A short patrol enters contact range partway through a chosen operation.
// The guard walks on the same absolute clock from the entrance onward.
function interrupt(choice, from, to, speed, fightSeconds = 1.6) {
  const patrol = { ...routes.south, id: "test-patrol", category: "patrol", points: [from, to] };
  assert.ok(nav.clear(from, to));
  const map = { ...scene, data: { ...scene.data, routes: [...scene.data.routes, patrol] } };
  const actor = { ...scene.data.actors[0], ...from, range: 1, hearing: 0, speed, patrol: patrol.id };
  const guards = { enemies: [{ kind: "guard", actor }], items: [] };
  return play(choice, map, guards, { pursuit: false, fightSeconds });
}
function checkReset(run, kind) {
  const fight = events(run, "fight")[0], defeat = events(run, "defeat")[0];
  assert.equal(run.journey.resets, 1);
  const [first, second] = holds(run, kind);
  assert.ok(span(first) > 0 && span(first) < span(second));
  near(first.to, fight.time);
  near(second.from, defeat.time);
}
const desk = interrupt("A", pt(8, 8), atlasPoint.Q, 0.75);
checkArrival(desk, "A");
checkReset(desk, "desk");
near(desk.journey.start - events(desk, "defeat")[0].time, 2);
const retry = interrupt("A", pt(4, 18), atlasPoint.A, 3 / 7, 0.5);
checkArrival(retry, "A");
checkReset(retry, "case");
const diverted = interrupt("A", pt(4, 18), atlasPoint.A, 3 / 7);
checkArrival(diverted, "B");
assert.equal(diverted.journey.resets, 1);
assert.ok(diverted.journey.miss < diverted.journey.take);
near(diverted.journey.miss - diverted.journey.start, 4);
assert.ok(holds(diverted, "case").some((h) => h.to <= diverted.journey.miss && span(h) < 1));
near(diverted.journey.take - diverted.journey.start, 13);

// The belt keeps moving while fighting at B. Time spent in combat cannot
// also count as idle waiting, and the case is never collected after death.
const waiting = interrupt("B", pt(32, 13), atlasPoint.B, 4 / 14);
checkArrival(waiting, "B");
assert.equal(waiting.journey.resets, 0);
near(waiting.journey.wait, 12 - 38 / 6 - 1.6);
near(waiting.journey.take - waiting.journey.start, 13);
const retryB = interrupt("B", pt(32, 13), atlasPoint.B, 4 / 17.8);
checkArrival(retryB, "B");
checkReset(retryB, "case");
for (const run of [retry, diverted, retryB]) {
  const { take } = run.journey;
  assert.equal(run.at(take - 1e-6).weight, 0);
  assert.equal(run.at(take).weight, 10);
  assert.equal(run.at(run.duration).weight, 10);
}
const down = interrupt("B", pt(32, 13), atlasPoint.B, 4 / 14, 10);
assert.equal(down.outcome, "down");
assert.equal(down.at(down.duration).hp, 0);
assert.ok(down.journey.start < down.duration);
assert.equal(down.at(down.duration).weight, 0);
for (const key of ["take", "weightBefore", "weightAfter", "exit", "station"]) assert.equal(down.journey[key], undefined);
assert.equal(JSON.stringify(scene), original);
console.log("T2 case windows, route timing, interruptions, combat and load continuity passed.");
