import assert from "node:assert/strict";
import { build } from "esbuild";
import { fileURLToPath } from "node:url";

const mod = await build({
  entryPoints: [fileURLToPath(new URL("../src/analysis/visit-curve.ts", import.meta.url))],
  bundle: true,
  platform: "node",
  format: "esm",
  write: false,
});
const { visitCurve, curveReasons } = await import(
  "data:text/javascript;base64," + Buffer.from(mod.outputFiles[0].contents).toString("base64")
);

const span = (from, to) => [{ from, to }];
function curve({
  duration = 10,
  weight = 0,
  hp = 100,
  events = [],
  journey,
  tracks = {},
  outcome = "complete",
  threshold = 75,
} = {}) {
  let reads = 0;
  const result = visitCurve(
    {
      duration,
      events,
      journey,
      tracks: { spot: [], seen: [], heard: [], loot: [], fight: [], chase: [], sweep: [], ...tracks },
      outcome,
      at(time) {
        assert.equal(time, 0);
        reads++;
        return { weight, hp };
      },
    },
    threshold,
  );
  assert.equal(reads, 1);
  assert.equal(result.points[0].time, 0);
  assert.equal(result.points.at(-1).time, duration);
  assert.ok(
    result.points.every((p, i) => p.score >= 0 && p.score <= 100 && (!i || p.time > result.points[i - 1].time)),
  );
  assert.ok(result.average >= 0 && result.average <= result.peak + 1e-9);
  assert.ok(result.calmSeconds >= 0 && result.calmSeconds <= duration + 1e-9);
  return result;
}

const quiet = curve();
assert.equal(quiet.peakTime, 0);
assert.equal(quiet.calmSeconds, 10);
assert.ok(quiet.peak < 30);
const startingFight = curve({ tracks: { fight: span(0, 2) } });
assert.ok(startingFight.peak > 70);
assert.equal(startingFight.peakTime, 0);
assert.ok(startingFight.calmSeconds > 4 && startingFight.calmSeconds < 8);
assert.ok(curve({ tracks: { chase: span(0, 2) } }).peak < startingFight.peak);

const encounter = {
  tracks: { heard: span(1, 4), seen: span(1.33, 4), chase: span(1.33, 3), fight: span(3, 4) },
  events: [
    { time: 3, kind: "fight", hp: 100 },
    { time: 4, kind: "defeat", hp: 50 },
  ],
};
const during = curve(encounter);
const at = (c, t) => c.points.find((p) => Math.abs(p.time - t) < 1e-9);
assert.deepEqual(during, curve(encounter));
assert.equal(at(during, 1).score, quiet.peak);
assert.equal(at(during, 1.33).reason, "chase");
assert.ok(at(during, 3).score > 50 && at(during, 3).score < at(during, 4).score);
assert.equal(during.peakTime, 4);
assert.ok(at(during, 4.5).score > at(during, 6).score);
assert.ok(at(during, 10).score < 30);
assert.ok(at(during, 10).score > quiet.peak);

// A search near the last contact point remains more tense than a quiet room.
const sweep = curve({
  tracks: {
    chase: [
      { from: 0, to: 1 },
      { from: 4, to: 5 },
    ],
    sweep: [
      { from: 1, to: 4 },
      { from: 5, to: 7 },
    ],
  },
  events: [
    { kind: "lost", time: 0.5 },
    { kind: "sweep", time: 1 },
    { kind: "reacquire", time: 4 },
    { kind: "sweep", time: 5 },
    { kind: "escape", time: 7 },
  ],
});
assert.equal(at(sweep, 1).reason, "sweep");
assert.equal(at(sweep, 4).reason, "chase");
assert.equal(at(sweep, 7).reason, "escape");
assert.ok(at(sweep, 3).score < at(sweep, 1).score && at(sweep, 3).score > 30);
assert.ok(at(sweep, 5).score > at(sweep, 4).score);
assert.ok(at(sweep, 10).score < 30);
assert.equal(curve({ tracks: { sweep: span(0, 10) } }).calmSeconds, 0);
assert.equal(at(curve({ tracks: { sweep: span(0, 8), fight: span(1, 5) } }), 2).reason, "fight");
// A call alone doesn't raise pressure. Responders add one shared band while
// travelling and checking the scene. Earlier samples stay unchanged.
assert.deepEqual(quiet, curve({ tracks: { support: [] } }));
assert.equal(curve({ events: [{ time: 0, kind: "alert" }] }).peak, quiet.peak);
const incoming = curve({
  tracks: { support: span(1, 5) },
  events: [
    { time: 0, kind: "alert" },
    { time: 1, kind: "support" },
    { time: 1, kind: "support" },
  ],
});
assert.equal(at(incoming, 1).score, quiet.peak);
assert.equal(at(incoming, 1).reason, "support");
assert.ok(at(incoming, 4).score > 49 && incoming.peak <= 50);
assert.ok(at(incoming, 10).score < 30);
const withBackup = (kind) => curve({ tracks: { support: span(0, 5), [kind]: span(0, 3) } });
assert.equal(at(withBackup("fight"), 0).score, 90);
assert.equal(at(withBackup("fight"), 0).reason, "fight");
assert.equal(at(withBackup("chase"), 0).score, 66);
assert.equal(at(withBackup("chase"), 0).reason, "chase");
assert.equal(at(withBackup("sweep"), 0).reason, "support");
assert.equal(at(withBackup("sweep"), 0).score, 50);
for (const en of [true, false]) {
  const labels = curveReasons(en);
  assert.equal(labels.support, en ? "Responding" : "支援中");
  assert.ok(labels.alert && labels.support);
  assert.notEqual(labels.support, labels.fight);
  assert.notEqual(labels.support, labels.alert);
  assert.notEqual(labels.sweep, labels.loot);
  assert.notEqual(labels.escape, labels.lost);
}

// Apply search pressure before the actual pickup. A threshold crossing affects
// only subsequent samples, even when the source events are the same otherwise.
const loot = (weight) =>
  curve({ weight: 64, tracks: { loot: span(1, 2) }, events: [{ time: 2, kind: "pickup", weight }] });
const light = loot(74),
  heavy = loot(75);
assert.ok(at(heavy, 2).score > at(heavy, 0).score);
assert.equal(at(light, 2).score, at(heavy, 2).score);
assert.ok(at(heavy, 8).score > at(light, 8).score);
assert.ok(curve({ weight: 75 }).peak > curve({ weight: 74 }).peak);
assert.ok(curve({ weight: 0, threshold: 0 }).peak > quiet.peak);
assert.ok(curve({ hp: 30 }).peak > quiet.peak);

// T2 can switch load bands between two regular curve samples.
const pack = curve({ weight: 65 });
const carrying = curve({ weight: 65, journey: { take: 2.37, weightBefore: 65, weightAfter: 75 } });
assert.deepEqual(at(carrying, 2.3), at(pack, 2.3));
assert.equal(at(carrying, 2.37).score, at(pack, 2.3).score);
assert.equal(at(carrying, 2.37).reason, "heavy");
assert.ok(at(carrying, 2.4).score > at(pack, 2.4).score);
assert.deepEqual(curve({ weight: 65, journey: { take: 2.37, weightBefore: 65, weightAfter: 65 } }), pack);

const down = curve({ duration: 3.14, outcome: "down", events: [{ kind: "down", hp: 0, time: 3.14 }] });
assert.equal(down.peak, 100);
assert.equal(down.peakTime, 3.14);
assert.equal(curve({ duration: 0, outcome: "down" }).average, 100);
assert.equal(curve({ duration: 0 }).calmSeconds, 0);
const long = curve({ duration: 1e6, tracks: { fight: span(1000.33, 1002.7) } });
assert.equal(long.peakTime, 1002.7);
assert.ok(long.points.length < 1550);
assert.ok(long.calmSeconds > 999990);
console.log("Visit tension scores, state transitions, load, recovery and replay timing passed.");
