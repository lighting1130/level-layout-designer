import assert from "node:assert/strict";
import { build } from "esbuild";
import { fileURLToPath } from "node:url";

const mod = await build({
  stdin: {
    resolveDir: fileURLToPath(new URL("../src/analysis/", import.meta.url)),
    contents: ["atlas", "atlas-response", "model", "visit-rules", "visit-sim", "visit-navigation", "visit-batch", "../vectors"]
      .map((name) => 'export * from "./' + name + '";')
      .join("\n"),
  },
  bundle: true,
  platform: "node",
  format: "esm",
  write: false,
});
const {
  atlasExample, atlasResponse, atlasReport, sanitizeAnalysis, sanitizeVectors,
  rollVisit, visitCandidates, navigatorFor, simulateVisit, summarize,
} = await import("data:text/javascript;base64," + Buffer.from(mod.outputFiles[0].contents).toString("base64"));

const scene = atlasExample(false);
const original = JSON.stringify(scene);
// Keep the entrance-only fixtures pinned to the desk at Q, even when
// the example opens on a full extraction route to the shuttle stop.
const config = { ...scene.data.visit, atlasExit: "Q" };
const pt = (x, y) => ({ x: x * 32, y: y * 32 });
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-6, `${a} != ${b}`);
const routes = Object.fromEntries(scene.data.routes.map((r) => [r.id, r]));
assert.equal(scene.scale, 1 / 32);
assert.deepEqual(sanitizeVectors(scene.vectors), scene.vectors);
assert.deepEqual(sanitizeAnalysis(scene.data).visit, scene.data.visit);
assert.deepEqual([config.selection, config.enemyCount, config.lootCount], ["quota", 2, 4]);
assert.deepEqual(scene.data.groups, { hall: 1, outside: 1 });
const indoor = ["g1", "g2", "g3"];
const outdoor = ["o1", "o2", "o3"];
assert.deepEqual(
  scene.data.actors.filter((a) => indoor.includes(a.id)).map(({ id, x, y, rot }) => [id, x / 32, y / 32, rot + 90]),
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

// All fourteen candidates are reachable from Q. The A/B task case is not a
// ninth ordinary loot point. Keep the carousel's rounded corners passable.
const nav = navigatorFor(scene);
const desk = pt(8, 12);
const candidates = visitCandidates(scene, config);
assert.equal(candidates.length, 14);
assert.equal(new Set(candidates.map((p) => p.id)).size, 14);
assert.deepEqual(
  candidates.filter((p) => outdoor.includes(p.id)).map(({ id, kind, x, y }) => [id, kind, x / 32, y / 32]),
  [["o1", "enemy", 14, 36], ["o2", "enemy", 44, 24], ["o3", "enemy", 31, 36]],
);
assert.deepEqual(candidates.filter((p) => p.kind === "enemy").map((p) => p.id), [...indoor, ...outdoor]);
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

// The floor has two independent pools. The indoor guard must survive a
// quota change, including the case where a caller sets an excessive quota.
const en = atlasExample(true);
const guards = (out) => out.enemies.map((e) => e.actor.id);
const loot = (out) => out.items.map(({ id, kind, rare }) => [id, kind, rare]);
const pairs = new Set();
const ordinaryScene = { ...scene, visitGroupOrder: undefined };
const ordinaryPicks = new Set();
for (let seed = 1; seed <= 96; seed++) {
  const one = roll({ seed, enemyCount: 1 });
  const two = roll({ seed, enemyCount: 2 });
  const excess = roll({ seed, enemyCount: 500 });
  const translated = rollVisit(en, { ...config, seed, enemyCount: 2 }, true);
  assert.equal(one.enemies.length, 1);
  assert.ok(indoor.includes(guards(one)[0]));
  assert.deepEqual(guards(two).filter((id) => indoor.includes(id)), guards(one));
  assert.equal(guards(two).filter((id) => outdoor.includes(id)).length, 1);
  assert.deepEqual(excess, two);
  assert.ok(two.enemies.every((e) => e.kind === "guard"));
  assert.equal(new Set(one.items.map((item) => item.id)).size, 4);
  assert.deepEqual(two.items, one.items);
  assert.deepEqual(guards(translated), guards(two));
  assert.deepEqual(loot(translated), loot(two));
  assert.deepEqual(roll({ seed, enemyCount: 2, route: "east", support: !config.support }), two);
  pairs.add(guards(two).sort().join(","));
  // An ordinary map using the same group names can draw either group first.
  const ordinary = rollVisit(ordinaryScene, { ...config, seed, enemyCount: 1 }, false);
  ordinaryPicks.add(ordinary.enemies[0].actor.group);
}
assert.deepEqual(pairs, new Set(indoor.flatMap((g) => outdoor.map((o) => g + "," + o))));
assert.deepEqual(ordinaryPicks, new Set(["hall", "outside"]));

// Use fixed comparison fixtures independent of the UI's opening seed and route.
function replay(seed, route, enemyCount = 2, support = true, hearing) {
  const c = { ...config, seed, stage: "mid", route, enemyCount, support };
  const out = roll(c);
  if (hearing !== undefined) out.enemies.find((e) => e.actor.group === "outside").actor.hearing = hearing;
  const run = simulateVisit(scene, routes[route], c, out);
  const summary = summarize(run, c.stage, c.seed, scene.data.profile.threshold);
  return { out, run, summary, response: atlasResponse(run) };
}

// Check the recorded path, including each turn around the outside planters.
// Entry is the time of crossing the threshold, not a chase or fight event.
function checkEntry({ run, response }, door) {
  const { id, entry } = response;
  assert.equal(entry?.door, door);
  const trace = run.actorTrace(id);
  assert.ok(trace.length > 1);
  assert.equal(trace[0].time, 0);
  const start = candidates.find((p) => p.id === id);
  assert.deepEqual(trace[0], { x: start.x, y: start.y, time: 0 });
  for (let i = 1; i < trace.length; i++) {
    const from = trace[i - 1], to = trace[i];
    assert.ok(from.time < to.time);
    assert.ok(nav.clear(from, to), id + " crosses a wall at " + to.time);
  }
  const actor = run.at(entry.time).actors.find((a) => a.id === id);
  if (door === "S") {
    near(actor.y / 32, 32);
    assert.ok(actor.x / 32 > 6 && actor.x / 32 < 10);
  } else {
    near(actor.x / 32, 40);
    assert.ok(actor.y / 32 > 16 && actor.y / 32 < 20);
  }
}

for (const [seed, route, responder, door, items, load] of [
  [33, "south-search", "o1", "S", ["m5", "m4"], 14],
  [15, "east-search", "o2", "E", ["m8", "m6"], 16],
]) {
  const lone = replay(seed, route, 1);
  const off = replay(seed, route, 2, false);
  const linked = replay(seed, route);
  assert.deepEqual(guards(lone.out), ["g2"]);
  assert.deepEqual(guards(linked.out), ["g2", responder]);
  assert.deepEqual(off.out, linked.out);
  assert.equal(lone.response, undefined);
  assert.equal(atlasReport(lone.run, false), "");
  assert.deepEqual(lone.run.actorTrace(responder), []);
  assert.equal(off.response.entry, undefined);
  assert.equal(off.response.contact, undefined);
  assert.match(atlasReport(off.run, true), /No alert/);
  for (const { run, summary } of [lone, off, linked]) {
    assert.deepEqual(pickups(run), items);
    assert.equal(summary.load, load);
  }
  assert.equal(lone.summary.fights, 1);
  assert.equal(off.summary.fights, 1);
  assert.equal(off.summary.supports, 0);
  const { run, response, summary } = linked;
  checkEntry(linked, door);
  assert.equal(response.id, responder);
  assert.equal(response.joined, true);
  assert.equal(response.alert, run.events.find((e) => e.kind === "fight" && e.id === "g2").time);
  near(response.sent - response.alert, config.supportDelay);
  assert.ok(response.sent < response.entry.time && response.entry.time < response.fight);
  assert.ok(response.sent < response.contact && response.contact <= response.fight);
  assert.equal(response.fight, run.events.find((e) => e.kind === "fight" && e.sourceId === "g2").time);
  assert.deepEqual([summary.alerts, summary.supports, summary.supportFights, summary.fights], [1, 1, 1, 2]);
  assert.ok(summary.hp < off.summary.hp);
  assert.ok(summary.curve.calmSeconds < off.summary.curve.calmSeconds);
  assert.match(atlasReport(run, false), door === "S" ? /接报.*出发.*进南门.*支援参战/ : /接报.*出发.*进东门.*支援参战/);
  assert.match(atlasReport(run, true), door === "S" ? /Alert.*Sent.*South entry.*Joined/ : /Alert.*Sent.*East entry.*Joined/);
  if (door === "E") assert.equal(run.at(response.fight).searchId, "m6");
}

// An independent detection can also lead to a fight. Change only the outside
// guard's hearing for this control and keep support enabled.
const own = replay(33, "south-search", 2, true, 1);
checkEntry(own, "S");
assert.equal(own.response.contact, 0);
assert.equal(own.response.alert, undefined);
assert.equal(own.response.sent, undefined);
assert.equal(own.response.joined, false);
assert.ok(own.response.fight > own.response.entry.time);
assert.equal(own.summary.supportFights, 0);
assert.match(atlasReport(own.run, false), /自行发现.*进南门.*交战/);
assert.match(atlasReport(own.run, true), /Own contact.*South entry.*Fight/);

// An earlier finish can leave the responder inside without a fight or
// still outside the hall. Neither counts as joining combat.
const direct = replay(15, "east");
checkEntry(direct, "E");
assert.equal(direct.summary.supports, 1);
assert.equal(direct.summary.supportFights, 0);
assert.equal(direct.response.joined, false);
assert.equal(direct.response.fight, undefined);
assert.match(atlasReport(direct.run, false), /进东门.*未参战/);
const distant = replay(1, "east");
assert.equal(distant.response.id, "o3");
assert.equal(distant.summary.supports, 1);
assert.equal(distant.response.entry, undefined);
assert.equal(distant.response.joined, false);
assert.match(atlasReport(distant.run, true), /Sent.*Stayed outside/);
const pendingConfig = { ...config, stage: "mid", seed: 15, route: "east", support: true, supportDelay: 10 };
const pending = simulateVisit(scene, routes.east, pendingConfig, direct.out);
assert.equal(atlasResponse(pending).alert, direct.response.alert);
assert.equal(atlasResponse(pending).sent, undefined);
assert.match(atlasReport(pending, false), /接报.*尚未出发/);
assert.equal(JSON.stringify(scene), original);
console.log("Atlas indoor and outdoor quotas, pickups, door crossings, independent contact and support reports passed.");
