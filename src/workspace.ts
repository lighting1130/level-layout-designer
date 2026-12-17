import "./workspace.css";
import { getLang } from "./i18n";
import { DEFAULT_EXPORT, floorBounds, type ExportFloor } from "./exportimage";
import { MAX_ZOOM, MIN_ZOOM, type Camera } from "./camera";
import type { Analysis, Pt } from "./analysis/types";
import { example } from "./analysis/sample";
import { CELL_SIZE, SUBDIVISION } from "./grid";
import { PROJECT_FORMAT, PROJECT_VERSION, type ProjectFile } from "./project";

const tr = (zh: string, en: string) => (getLang() === "en" ? en : zh);
const byId = (id: string) => document.getElementById(id)!;
const SEEN = "level-layout-designer.intro.v1";

/** The editable example goes through the same replace/backup flow as imported files. */
export function sampleProject(): ProjectFile {
  const s = example(getLang() === "en");
  return {
    format: PROJECT_FORMAT,
    version: PROJECT_VERSION,
    exportedAt: new Date().toISOString(),
    name: tr("示例 · 到达厅", "Sample · Arrivals"),
    currentFloor: 1,
    grid: { cellSize: CELL_SIZE, subdivision: SUBDIVISION },
    metersPerCell: CELL_SIZE * s.scale,
    view: { x: 0, y: 0, zoom: 1 },
    legend: s.legend,
    images: {},
    customIcons: [],
    iconLabels: {},
    floors: [
      {
        level: 1,
        cells: s.cells,
        vectors: s.vectors,
        icons: s.icons,
        images: [],
        notes: [],
        wallHeight: s.wallHeight,
        analysis: s.data,
      },
    ],
  };
}

// Keep the map clear of fixed controls. The compact panels collapse on mobile.
export function fitDrawing(cam: Camera, floor: ExportFloor, analysis?: Analysis) {
  const bounds = floorBounds(floor, { ...DEFAULT_EXPORT, refImages: true });
  let x0 = bounds?.x0 ?? Infinity,
    y0 = bounds?.y0 ?? Infinity;
  let x1 = bounds?.x1 ?? -Infinity,
    y1 = bounds?.y1 ?? -Infinity;
  const include = (p: Pt) => {
    x0 = Math.min(x0, p.x);
    y0 = Math.min(y0, p.y);
    x1 = Math.max(x1, p.x);
    y1 = Math.max(y1, p.y);
  };
  for (const route of analysis?.routes ?? []) route.points.forEach(include);
  for (const actor of analysis?.actors ?? []) include(actor);
  for (const region of analysis?.poi.regions ?? []) {
    include(region.a);
    include(region.b);
  }
  if (![x0, y0, x1, y1].every(Number.isFinite)) return false;
  const w = window.innerWidth,
    h = window.innerHeight;
  let left = 0,
    right = w,
    top = 0,
    bottom = h;
  for (const el of document.querySelectorAll<HTMLElement>(
    "#toolbar,#toolcol,#legend,#floors,#tool-options,.hud,#compact-panels",
  )) {
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height || getComputedStyle(el).visibility === "hidden") continue;
    if (el.id === "toolbar" || el.id === "compact-panels") top = Math.max(top, r.bottom);
    else if (el.classList.contains("hud")) bottom = Math.min(bottom, r.top);
    else if (el.id === "legend" && r.left >= w / 2) right = Math.min(right, r.left);
    else if (r.right < w * 0.48) left = Math.max(left, r.right);
  }
  if (right - left < w * 0.38) {
    left = 0;
    right = w;
  }
  if (bottom - top < h * 0.35) {
    top = 0;
    bottom = h;
  }
  const pad = Math.min(36, (right - left) * 0.08, (bottom - top) * 0.08);
  cam.zoom = Math.max(
    MIN_ZOOM,
    Math.min(
      MAX_ZOOM,
      4,
      (right - left - 2 * pad) / Math.max(x1 - x0, 1),
      (bottom - top - 2 * pad) / Math.max(y1 - y0, 1),
    ),
  );
  cam.centerOn((x0 + x1) / 2, (y0 + y1) / 2, (left + right) / 2, (top + bottom) / 2);
  return true;
}

function makeDialog(label: string) {
  const dialog = document.createElement("dialog");
  dialog.className = "ws-dialog";
  dialog.setAttribute("aria-label", label);
  dialog.addEventListener("close", () => dialog.remove(), { once: true });
  document.body.append(dialog);
  return dialog;
}

export function askReplace(current: string, next: ProjectFile, save: () => Promise<boolean>): Promise<boolean> {
  const label = tr("打开另一个工程？", "Open another project?");
  const d = makeDialog(label);
  d.id = "replace-project";
  d.innerHTML = `<h2>${label}</h2>
    <p class="ws-destination"></p>
    <p>${tr(
      "打开后将替换所有楼层并清空撤销记录。建议先下载当前工程的 JSON 备份。",
      "Opening it replaces all floors and clears undo history. Download a JSON backup to keep your current map.",
    )}</p>
    <p class="ws-error" role="alert" hidden></p>
    <div class="ws-actions">
     <button type="button" data-choice="cancel" autofocus>${tr("取消", "Cancel")}</button>
     <button type="button" data-choice="open">${tr("直接打开", "Open without backup")}</button>
     <button type="button" data-choice="backup" class="ws-primary">${tr("备份并打开", "Back up and open")}</button>
    </div>`;
  const dest = next.name.trim() || tr("未命名关卡", "Untitled map");
  d.querySelector(".ws-destination")!.textContent =
    current + "  →  " + dest + " · " + next.floors.length + tr(" 层", next.floors.length === 1 ? " floor" : " floors");
  return new Promise((resolve) => {
    let busy = false;
    d.oncancel = (e) => {
      if (busy) e.preventDefault();
    };
    d.onclose = () => resolve(d.returnValue === "open");
    const buttons = d.querySelectorAll("button");
    for (const button of buttons)
      button.onclick = async () => {
        if (busy) return;
        if (button.dataset.choice !== "backup") {
          d.close(button.dataset.choice);
          return;
        }
        busy = true;
        buttons.forEach((b) => (b.disabled = true));
        try {
          if (await save()) {
            d.close("open");
            return;
          }
        } catch {
          /* allow retry */
        }
        busy = false;
        buttons.forEach((b) => (b.disabled = false));
        const msg = d.querySelector<HTMLElement>(".ws-error")!;
        msg.hidden = false;
        msg.textContent = tr("备份未完成，已保留当前工程。", "Backup incomplete. Your current project is still open.");
      };
    d.showModal();
  });
}

interface Actions {
  draw: () => void;
  open: () => void;
  reference: () => void;
  sample: () => void;
  trySample: () => void;
  sweep: () => void;
}

function startContent(help: boolean, automatic = false) {
  const label = tr("关闭", "Close");
  const groups = [
    [tr("绘图工具", "Draw"), tr("画笔、橡皮、框选、图形", "Brush, eraser, select, shape"), "B · E · V · G"],
    [tr("标记", "Annotate"), tr("图标、备注、弧线", "Icon, note, arc"), "I · N · A"],
    [
      tr("画布", "View"),
      tr("拖动平移 · 全图 · 复位", "Drag to pan · Fit · Reset"),
      tr("空格 · F · 0", "Space · F · 0"),
    ],
    [tr("编辑", "Edit"), tr("撤销 · 重做", "Undo · Redo"), "Ctrl+Z · Ctrl+Shift+Z"],
    [
      tr("工程", "File"),
      tr("保存 JSON · 打开 · 导出图片", "Save JSON · Open · Export image"),
      "Ctrl+S · Ctrl+O · Ctrl+Shift+S",
    ],
  ];
  return `<div class="ws-head">
    <svg viewBox="0 0 40 40" aria-hidden="true"><rect width="40" height="40" rx="10" fill="#153a3a"/>
      <path d="M8 28V11H21V26H31" stroke="#86e3ce" stroke-width="3" fill="none" stroke-linejoin="round"/>
      <circle cx="8" cy="28" r="3.5" fill="#fff"/><circle cx="31" cy="26" r="3.5" fill="#ffd488"/>
    </svg>
    <div><h2>${help ? tr("快速上手与快捷键", "Quick start and shortcuts") : tr("快速上手", "Quick start")}</h2>
    <p>${automatic ? tr("选一个起点，或直接在网格上绘制。", "Pick a starting point or draw directly on the grid.") : tr("继续绘制当前地图，或试用独立示例。", "Continue your map or try a separate sample.")}</p></div>
    <button class="ws-x" data-key="close" aria-label="${label}" title="${label}">×</button>
  </div>
  <button class="ws-map" data-key="trySample">
    <svg viewBox="0 0 126 76" aria-hidden="true">
     <path d="M4 4H122V29M122 43V72H35M22 72H4V4M4 20H39M49 20H82M93 20H122M41 4V20M85 4V20" fill="none" stroke="#78949d" stroke-width="3"/>
     <path d="M47 30H88V48H47zM46 56h15v5H46zM70 56h15v5H70z" fill="#37636b"/>
     <path d="M28 72V33" stroke="#89e6cd" stroke-width="3"/><path d="M121 36H100V52H28" stroke="#c29af6" stroke-width="2.5" fill="none" stroke-dasharray="4 2"/>
     <circle cx="28" cy="72" r="3" fill="#89e6cd"/><circle cx="120" cy="36" r="3" fill="#c29af6"/><circle cx="28" cy="33" r="4" fill="#ffcd78"/>
    </svg>
    <span><strong>${tr("试用航站楼示例", "Try the arrivals hall")}</strong>
    <small>${tr("比较南门和东门的路线、用时与视野。原工程保持不变。", "Compare routes, times and views from two doors. Your project stays open.")}</small></span>
    <span aria-hidden="true">→</span>
  </button>
  <button class="ws-sweep" data-key="sweep">
    <span>▶　${tr("T2 全楼搜索回放", "T2 full sweep replay")}</span>
    <small>${tr("双入口 · 720 局", "2 entrances · 720 runs")}</small>
  </button>
  <div class="ws-grid">
    <button data-key="draw" class="ws-primary">${tr("开始绘制", "Draw")}</button>
    <button data-key="open">${tr("打开工程", "Open JSON")}</button>
    <button data-key="reference">${tr("导入参考图", "Add image")}</button>
  </div>
  ${
    help
      ? `<div class="ws-keys">${groups.map(([group, tip, keys]) => `<div><strong>${group}</strong><span>${tip}</span><kbd>${keys}</kbd></div>`).join("")}</div>
    <p>${tr("在关卡分析中选择「动线 → 新建动线」，逐点单击，按 Enter 完成。右键退回一点。", "In Analysis, choose Routes → Draw route. Click points, right-click to go back and press Enter to finish.")}</p>
    <div class="ws-actions"><button data-key="sample">${tr("打开可编辑的航站楼工程", "Open editable sample")}</button>
    <a href="https://github.com/lighting1130/level-layout-designer/blob/main/README${getLang() === "en" ? ".en" : ""}.md" target="_blank" rel="noopener noreferrer">${tr("完整说明 ↗", "Full guide ↗")}</a></div>`
      : `<p class="ws-tip">${automatic ? tr("关闭后，可从工具栏再次打开「快速上手」。", "Reopen Quick start from the toolbar anytime.") : tr("按 Esc 或点击面板外侧返回画布", "Press Esc or click outside to return to the canvas")}</p>`
  }`;
}

export function installStart(actions: Actions, empty: boolean) {
  let intro: HTMLElement | undefined;
  const hide = () => {
    if (!intro) return;
    intro.remove();
    intro = undefined;
    try {
      localStorage.setItem(SEEN, "1");
    } catch {
      /* private mode */
    }
  };
  function wire(box: HTMLElement, close: () => void) {
    box.onclick = (event) => {
      const key = (event.target as Element).closest<HTMLButtonElement>("button[data-key]")?.dataset.key;
      if (!key) return;
      close();
      if (key !== "close") actions[key as keyof Actions]();
    };
  }
  // Only the automatic first visit depends on SEEN. A manual visit is modal so
  // dismissing it with Esc or a click cannot also edit the drawing underneath.
  function showPanel(shortcuts: boolean) {
    if (document.querySelector("dialog[open]")) return;
    hide();
    const d = makeDialog(shortcuts ? tr("快速上手与快捷键", "Quick start and shortcuts") : tr("快速上手", "Quick start"));
    d.id = shortcuts ? "workspace-help" : "workspace-start";
    d.innerHTML = startContent(shortcuts);
    wire(d, () => d.close());
    d.addEventListener("click", (event) => {
      if (event.target !== d) return;
      const b = d.getBoundingClientRect();
      if (event.clientX < b.left || event.clientX > b.right || event.clientY < b.top || event.clientY > b.bottom) d.close();
    });
    d.showModal();
  }
  const help = () => showPanel(true);
  byId("btn-start").onclick = () => showPanel(false);
  byId("btn-help").onclick = help;
  let seen = false;
  try {
    seen = localStorage.getItem(SEEN) === "1";
  } catch {
    /* private mode */
  }
  if (empty && !seen) {
    intro = document.createElement("section");
    intro.id = "workspace-start";
    intro.className = "ws-dialog";
    intro.innerHTML = startContent(false, true);
    wire(intro, hide);
    document.body.append(intro);
    document.addEventListener(
      "pointerdown",
      (e) => {
        if (intro && !intro.contains(e.target as Node) && !(e.target as Element).closest("#btn-lang")) hide();
      },
      true,
    );
    byId("canvas").addEventListener("wheel", hide, { once: true });
    window.addEventListener(
      "keydown",
      (e) => {
        if (intro && !intro.contains(e.target as Node) && e.key !== "Tab" && e.key !== "Shift") hide();
      },
      true,
    );
  }
  return {
    hide,
    help,
    relabel: () => {
      if (intro) intro.innerHTML = startContent(false, true);
    },
  };
}
