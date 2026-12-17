import "./atlas-sweep.css";
import {
  defaultSweep,
  sweepGuardNumber,
  sweepSeeds,
  sweepRun,
  type SweepOptions,
  type SweepResult,
} from "./atlas-sweep";
import { sweepCSV } from "./atlas-sweep-csv";
import { drawSweepMap } from "./atlas-sweep-map";
import { chartAt, curveReasons } from "./visit-curve";

type Translate = (zh: string, en: string) => string;
const seconds = (t: number) => Number(t.toFixed(7)).toFixed(2) + " s";

function layout(tr: Translate) {
  const group = (name: string, label: string, choices: string[][]) =>
    `<div class="sw-group" role="group" aria-label="${label}"><span>${label}</span>${choices
      .map(([key, value]) => `<button data-option="${name}" value="${key}">${value}</button>`)
      .join("")}</div>`;
  const legend = [
    ["#00786e", "●", tr("玩家", "Player")],
    ["#be412b", "▲", tr("楼内巡查", "Hall")],
    ["#ad2867", "▲", tr("楼外巡查", "Outside")],
    ["#627976", "◌", tr("未刷新", "Empty")],
    ["#a96900", "●", tr("待拾取", "Loot")],
    ["#148079", "✓", tr("已拾取", "Taken")],
  ];
  return `<div class="sw-shell">
    <header class="sw-header">
      <h2 id="sw-title"><span>T2</span> ${tr("航站楼 · 全楼搜索回放", "Terminal · Full sweep replay")}</h2>
      <span>${tr("中期　·　物资 8 选 4　·　黄箱 4.5 kg", "Mid stage　·　4 of 8 loot slots　·　4.5 kg case")}</span>
      <small role="status"></small>
      <button id="sw-export">${tr("导出 720 局 CSV ↓", "Export 720 runs · CSV ↓")}</button>
      <button id="sw-close" aria-label="${tr("关闭回放", "Close replay")}" title="Esc">×</button>
    </header>
    <section class="sw-options">
      ${group("door", tr("入口", "Entry"), [
        ["south", tr("南门", "South")],
        ["east", tr("东门", "East")],
      ])}
      ${group("weight", tr("进场负重", "Load"), [
        ["0", tr("空包", "Empty")],
        ["70", "70%"],
        ["80", "80%"],
      ])}
      ${group("plan", tr("取箱计划", "Take case"), [
        ["A", tr("A 西取南撤", "A · Exit south")],
        ["B", tr("B 东取东撤", "B · Exit east")],
      ])}
      ${group("outside", tr("楼外巡查", "Outside"), [
        ["on", tr("联动", "Linked")],
        ["off", tr("独立", "Independent")],
        ["one", tr("无", "None")],
      ])}
      <div class="sw-group">
        <label for="sw-seed">${tr("种子", "Seed")}</label>
        <select id="sw-seed">${sweepSeeds.map((seed) => `<option>${seed}</option>`).join("")}</select>
        <button id="sw-next">${tr("换一局", "New run")}</button>
      </div>
    </section>
    <div class="sw-main">
      <section class="sw-map">
        <div class="sw-strip"><strong id="sw-route"></strong><small>${tr("每格 2 m　↑ 北", "2 m grid　↑ N")}</small><b id="sw-length"></b></div>
        <div class="sw-plane"><canvas role="img" aria-label="${tr("航站楼全搜路线，虚线为未走路段，实线为已走路段", "T2 map. Dashed path ahead, solid path travelled.")}"></canvas></div>
        <div class="sw-key"><span class="sw-dashes">${tr("实线已走 · 虚线待走", "Solid past · Dashed ahead")}</span>${legend.map(([color, mark, text]) => `<span><b style="color:${color}">${mark}</b> ${text}</span>`).join("")}</div>
      </section>
      <aside class="sw-side">
        <div class="sw-live">
          <div class="sw-strip"><strong>${tr("实时状态", "Live status")}</strong><b id="sw-action"></b></div>
          <div class="sw-stats">
            <div>${tr("负重", "Load")}<b id="sw-load"></b></div><div>${tr("剩余生命", "HP")}<b id="sw-hp"></b></div>
            <div>${tr("物资", "Items")}<b id="sw-loot"></b></div><div>${tr("交战", "Fights")}<b id="sw-fights"></b></div>
          </div>
        </div>
        <div class="sw-strip"><strong>${tr("本局事件", "Run events")}</strong><small>${tr("点击跳转　·　75% 起超重", "Click to seek　·　Heavy at 75%")}</small></div>
        <div id="sw-events"></div>
        <div id="sw-stops"></div>
      </aside>
    </div>
    <footer class="sw-foot">
      <div class="sw-controls">
        <button id="sw-play" autofocus></button>
        <button id="sw-reset">${tr("重置", "Reset")}</button>
        <time id="sw-clock"></time>
        <input id="sw-seek" type="range" step="any" min="0" aria-label="${tr("回放时间", "Replay time")}">
        <select id="sw-rate" aria-label="${tr("播放速度", "Playback speed")}">
          ${[0.5, 1, 2, 4].map((rate) => `<option value="${rate}" ${rate === 2 ? "selected" : ""}>${rate}×</option>`).join("")}
        </select>
      </div>
      <div class="sw-curve">
        <div class="sw-level">${tr("紧张度 · 估算", "Tension · Estimate")}<b id="sw-score"></b><small id="sw-reason"></small></div>
        <div class="sw-plot"><div id="sw-graph" title="${tr("拖动曲线回看，低于 30 放松，70 起紧张", "Drag to seek. Calm below 30, tense at 70 or more.")}"></div><div id="sw-ticks"></div></div>
      </div>
    </footer>
  </div>`;
}

function logEntries(result: SweepResult, tr: Translate, door: string) {
  const { run } = result,
    j = run.journey!;
  const entries: { time: number; title: string; kind: string; weight?: number }[] = [];
  function add(time: number | undefined, title: string, kind = "task", weight?: number) {
    if (time !== undefined) entries.push({ time, title, kind, weight });
  }
  add(0, door + tr("进场", " entry"), "enter", run.at(0).weight);
  for (const e of run.events) {
    if (e.kind === "pickup") {
      const loot = run.roll.items.find((item) => item.id === e.id);
      if (loot) add(e.time, e.id.toUpperCase() + "  " + loot.name + (loot.rare ? " ★" : ""), "loot", e.weight);
    } else if (["fight", "alert", "support"].includes(e.kind)) {
      const guard =
        (e.id.startsWith("o") ? tr("楼外", "Outside ") : tr("楼内", "Hall ")) + "#" + sweepGuardNumber(e.id);
      if (e.kind === "fight") add(e.time, tr("交战 · ", "Fight · ") + guard, "fight");
      else
        add(
          e.time,
          guard + (e.kind === "alert" ? tr(" 收到求援", " alerted") : tr(" 出发支援", " responding")),
          "support",
        );
    }
  }
  add(j.desk, tr("到达服务台 Q", "Reached desk Q"));
  add(j.start, tr("启动行李转盘", "Carousel started"));
  add(j.miss, tr("错过 A，改去 B", "Missed A, diverted to B"));
  add(j.take, j.actual + tr(" 取箱 · 4.5 kg", " · Case taken · 4.5 kg"), "loot", j.weightAfter);
  add(j.exit, j.actual === "A" ? tr("南门出楼", "South exit") : tr("东门出楼", "East exit"));
  add(j.station, tr("抵达接驳站 T", "Reached shuttle T"));
  if (run.outcome === "down") add(run.duration, tr("倒地", "Down"), "fight");
  return entries.sort((a, b) => a.time - b.time);
}

function plot(host: HTMLElement, result: SweepResult) {
  const { run, curve } = result,
    j = run.journey!;
  const x = (t: number) => (t / run.duration) * 1000;
  const line = curve.points.map((p) => x(p.time).toFixed(2) + "," + (100 - p.score).toFixed(2)).join(" ");
  host.innerHTML = `<svg viewBox="0 0 1000 100" preserveAspectRatio="none" aria-hidden="true">
    <defs><linearGradient id="sw-colors" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="0" y2="100">
      <stop stop-color="#ff8a77"/><stop offset=".3" stop-color="#ff8a77"/>
      <stop offset=".48" stop-color="#ffcc73"/><stop offset=".65" stop-color="#ffcc73"/>
      <stop offset=".73" stop-color="#6de5c0"/></linearGradient></defs>
    <rect width="1000" height="100" fill="url(#sw-colors)" opacity=".07"/>
    <path d="M0 30H1000M0 70H1000" stroke="#889ca9" stroke-dasharray="4 4" opacity=".6"/>
    <polygon points="0,100 ${line} 1000,100" fill="url(#sw-colors)" opacity=".14"/>
    <polyline points="${line}" fill="none" stroke="url(#sw-colors)" stroke-width="2" vector-effect="non-scaling-stroke"/>
    ${[j.desk, j.take].map((t) => (t == null ? "" : `<path d="M${x(t)} 0v100" stroke="#b8e0de" stroke-dasharray="3 3"/>`)).join("")}
  </svg><i></i>`;
  return host.querySelector("i")!;
}

export function openSweepReplay(en: boolean) {
  if (document.getElementById("atlas-sweep")) return;
  const tr: Translate = (zh, english) => (en ? english : zh);
  const options: SweepOptions = { ...defaultSweep };
  const dialog = document.createElement("dialog");
  dialog.id = "atlas-sweep";
  dialog.lang = en ? "en" : "zh-CN";
  dialog.setAttribute("aria-labelledby", "sw-title");
  dialog.innerHTML = layout(tr);
  const get = <T extends HTMLElement = HTMLElement>(id: string) => dialog.querySelector<T>("#sw-" + id)!;
  const canvas = dialog.querySelector("canvas")!;
  const play = get("play"),
    seekBar = get<HTMLInputElement>("seek"),
    seed = get<HTMLSelectElement>("seed");
  const rate = get<HTMLSelectElement>("rate"),
    graph = get("graph"),
    feed = get("events"),
    stops = get("stops");
  const reasons = curveReasons(en);
  const buttons = dialog.querySelectorAll<HTMLButtonElement>("[data-option]");
  let result: SweepResult, cursor: HTMLElement;
  let entries: ReturnType<typeof logEntries>;
  let time = 0,
    last = 0,
    raf = 0,
    selected = -1;

  function update(value: number) {
    const { run, curve, scene } = result,
      j = run.journey!;
    time = Math.max(0, Math.min(run.duration, value));
    const frame = run.at(time);
    drawSweepMap(canvas, scene, run, time, en);
    const heavy = frame.weight >= scene.data.profile.threshold;
    const hold = j.holds.find((h) => h.from <= time && time < h.to);
    const atEnd = time >= run.duration;
    const action = atEnd
      ? run.outcome === "down"
        ? tr("倒地", "Down")
        : tr("已到站", "At shuttle")
      : frame.fighting.length
        ? tr("交战中", "Fighting")
        : frame.searching
          ? tr("搜物资 ", "Looting ") + (frame.searchId ?? "").toUpperCase()
          : hold
            ? {
                wait: tr("等待黄箱", "Waiting"),
                desk: tr("启动转盘", "Activating"),
                case: tr("取箱中", "Taking case"),
              }[hold.kind]
            : j.take !== undefined && time >= j.take
              ? tr("携箱撤离", "Extracting")
              : j.start !== undefined && time >= j.start
                ? tr("前往 ", "To ") + (j.miss !== undefined && time < j.miss ? "A" : j.actual)
                : tr("全楼搜索", "Sweeping");
    get("action").textContent =
      action +
      "　·　" +
      (heavy ? tr("超重", "Heavy") : tr("普通", "Normal")) +
      (atEnd || hold || frame.fighting.length || frame.searching ? "" : " " + frame.speed + " m/s");
    get("load").textContent = frame.weight + "%";
    get("load").classList.toggle("sw-heavy", heavy);
    get("hp").textContent = frame.hp.toFixed(1);
    get("loot").textContent =
      run.events.filter((e) => e.kind === "pickup" && e.time <= time).length + " / " + run.roll.items.length;
    get("fights").textContent = String(run.events.filter((e) => e.kind === "fight" && e.time <= time).length);
    let i = 0;
    while (i + 1 < entries.length && entries[i + 1].time <= time) i++;
    if (i !== selected) {
      feed.querySelectorAll("[aria-current]").forEach((el) => el.removeAttribute("aria-current"));
      const current = feed.children[i] as HTMLElement;
      for (let k = i; k >= 0 && entries[k].time === entries[i].time; k--)
        feed.children[k].setAttribute("aria-current", "true");
      feed.scrollTop = current.offsetTop - feed.clientHeight * 0.48 + current.offsetHeight / 2;
      selected = i;
    }
    seekBar.value = String(time);
    seekBar.setAttribute("aria-valuetext", seconds(time));
    get("clock").textContent = seconds(time).replace(" s", "") + " / " + seconds(run.duration);
    const { score, reason } = chartAt(curve.points, time);
    const band = score >= 70 ? tr("紧张", "Tense") : score >= 30 ? tr("警觉", "Alert") : tr("放松", "Calm");
    get("score").textContent = band + "  " + score.toFixed(1);
    get("score").style.color = score >= 70 ? "#ff8a77" : score >= 30 ? "#ffcc73" : "#6de5c0";
    get("reason").textContent = reasons[reason];
    cursor.style.left = (time / run.duration) * 100 + "%";
    cursor.style.setProperty("--dot", 100 - score + "%");
  }

  function pause() {
    cancelAnimationFrame(raf);
    raf = 0;
    play.textContent = tr("▶ 播放", "▶ Play");
  }
  function jump(t: number) {
    pause();
    update(t);
  }
  function tick(now: number) {
    update(time + (Math.max(0, now - last) * Number(rate.value)) / 1000);
    last = now;
    if (time >= result.run.duration) pause();
    else raf = requestAnimationFrame(tick);
  }
  function toggle() {
    if (raf) return pause();
    if (time >= result.run.duration) update(0);
    last = performance.now();
    play.textContent = tr("Ⅱ 暂停", "Ⅱ Pause");
    raf = requestAnimationFrame(tick);
  }
  function loadRun() {
    pause();
    result = sweepRun(options, en);
    const { run } = result,
      j = run.journey!;
    const door = options.door === "south" ? tr("南门", "South") : tr("东门", "East");
    const exit = j.actual === "A" ? tr("南门", "South") : tr("东门", "East");
    get("route").textContent =
      door +
      tr("全搜 → 服务台 Q → ", " sweep → Q → ") +
      (j.miss !== undefined ? "A → " : "") +
      j.actual +
      tr(" 取箱 → ", " case → ") +
      exit +
      tr("出楼 → 接驳站 T", " exit → T");
    get("length").textContent = (run.at(run.duration).metres - run.startM).toFixed(1) + " m";
    seed.value = String(options.seed);
    buttons.forEach((b) =>
      b.setAttribute("aria-pressed", String(b.value === String(options[b.dataset.option as keyof SweepOptions]))),
    );
    entries = logEntries(result, tr, door);
    selected = -1;
    feed.replaceChildren();
    for (const entry of entries) {
      const b = document.createElement("button");
      b.dataset.kind = entry.kind;
      b.innerHTML = `<time>${seconds(entry.time)}</time><span></span><small></small>`;
      b.children[1].textContent = entry.title;
      b.children[2].textContent = entry.weight === undefined ? "" : tr("负重 ", "Load ") + entry.weight + "%";
      b.onclick = () => jump(entry.time);
      feed.append(b);
    }
    stops.replaceChildren();
    for (const [key, label, t] of [
      ["desk", tr("服务台 Q", "Desk Q"), j.desk],
      ["take", tr("取箱 ", "Case ") + j.actual, j.take],
      ["station", tr("接驳站 T", "Shuttle T"), j.station],
    ] as const) {
      const b = document.createElement("button");
      b.dataset.stop = key;
      b.innerHTML = `${label} ↗<b>${t === undefined ? "—" : seconds(t)}</b>`;
      b.disabled = t === undefined;
      if (t !== undefined) b.onclick = () => jump(t);
      stops.append(b);
    }
    seekBar.max = String(run.duration);
    cursor = plot(graph, result);
    get("ticks").innerHTML = [0, 1, 2, 3, 4, 5]
      .map((i) => `<span>${i === 5 ? seconds(run.duration) : ((i * run.duration) / 5).toFixed(1) + " s"}</span>`)
      .join("");
    update(0);
  }
  buttons.forEach(
    (b) =>
      (b.onclick = () => {
        if (b.getAttribute("aria-pressed") === "true") return;
        const name = b.dataset.option!;
        Object.assign(options, { [name]: name === "weight" ? Number(b.value) : b.value });
        loadRun();
      }),
  );
  seed.onchange = () => {
    options.seed = Number(seed.value);
    loadRun();
  };
  get("next").onclick = () => {
    const others = sweepSeeds.filter((n) => n !== options.seed);
    options.seed = others[Math.floor(Math.random() * others.length)];
    loadRun();
  };
  play.onclick = toggle;
  get("reset").onclick = () => jump(0);
  seekBar.oninput = () => jump(seekBar.valueAsNumber);
  const scrub = (event: PointerEvent) => {
    const rect = graph.getBoundingClientRect();
    jump((result.run.duration * (event.clientX - rect.left)) / rect.width);
  };
  graph.onpointerdown = (e) => {
    if (!e.isPrimary || e.button !== 0) return;
    graph.setPointerCapture(e.pointerId);
    scrub(e);
  };
  graph.onpointermove = (e) => {
    if (graph.hasPointerCapture(e.pointerId)) scrub(e);
  };
  dialog.onkeydown = (e) => {
    e.stopPropagation();
    if (e.target instanceof HTMLSelectElement || e.target instanceof HTMLInputElement) return;
    if (e.code === "Space" && !(e.target instanceof HTMLButtonElement)) toggle();
    else if (e.key === "ArrowLeft" || e.key === "ArrowRight") jump(time + (e.key === "ArrowLeft" ? -1 : 1));
    else return;
    e.preventDefault();
  };

  let job: AbortController | undefined;
  const save = get("export"),
    label = save.textContent,
    status = dialog.querySelector<HTMLElement>('[role="status"]')!;
  save.onclick = async () => {
    if (job) return job.abort();
    const controller = new AbortController();
    job = controller;
    save.textContent = tr("取消导出", "Cancel export");
    status.textContent = "";
    try {
      const csv = await sweepCSV(en, controller.signal, (done, total) => {
        status.textContent = done + " / " + total;
      });
      if (controller.signal.aborted) return;
      const a = document.createElement("a");
      a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
      a.download = "T2-full-sweep-720-" + (en ? "en" : "zh") + ".csv";
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 3000);
      status.textContent = "";
    } catch (error) {
      status.textContent = controller.signal.aborted ? "" : tr("导出失败", "Export failed");
      if (!controller.signal.aborted) console.error(error);
    } finally {
      job = undefined;
      save.textContent = label;
    }
  };
  const resize = new ResizeObserver(() => drawSweepMap(canvas, result.scene, result.run, time, en));
  const onVisibility = () => {
    if (document.hidden) pause();
  };
  get("close").onclick = () => dialog.close();
  dialog.onclose = () => {
    pause();
    job?.abort();
    resize.disconnect();
    document.removeEventListener("visibilitychange", onVisibility);
    dialog.remove();
  };
  document.body.append(dialog);
  dialog.showModal();
  loadRun();
  resize.observe(canvas);
  document.addEventListener("visibilitychange", onVisibility);
}
