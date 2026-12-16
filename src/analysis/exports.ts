import { canvasToPng } from "../exportimage";
import { keys, layerName, renderMap, type ExportOpts, type Key } from "./export-map";
import { renderPdf, svgImage } from "./export-pdf";
import { report } from "./export-report";
import type { Tools } from "./types";
import "./exports.css";

function download(data: Blob, name: string) {
  const url = URL.createObjectURL(data);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 60000);
}

async function png(svg: string) {
  const image = await svgImage(svg);
  const scale = Math.min(2, 8000 / image.naturalHeight);
  const canvas = document.createElement("canvas");
  canvas.width = Math.ceil(image.naturalWidth * scale);
  canvas.height = Math.ceil(image.naturalHeight * scale);
  canvas.getContext("2d")!.drawImage(image, 0, 0, canvas.width, canvas.height);
  return canvasToPng(canvas);
}

const formats = {
  pdf: ["PDF 图册", "PDF report"],
  html: ["交互式 HTML", "Offline HTML"],
  png: ["高清 PNG", "PNG · HD"],
  svg: ["分层 SVG", "Layered SVG"],
  print: ["打印预览 · 矢量 PDF", "Print · vector PDF"],
};
type Format = keyof typeof formats;

export function exportTab(root: HTMLElement, tools: Tools): void {
  const { en, scene } = tools;
  const tr = (cn: string, eng: string) => (en ? eng : cn);
  const base: ExportOpts = { ...scene.data.show, grid: true, notes: true, reference: false };
  const area = document.createElement("div");
  area.className = "an-exports";
  area.innerHTML = `
    <h3 class="an-head">${tr("导出当前楼层", "Export current floor")}</h3>
    <p class="an-help">${tr("按当前站位与移动参数生成快照。勾选只影响导出，不改变编辑器。", "Capture current positions and movement settings. Layer choices here do not change the editor.")}</p>
    <div class="an-row">
    <button type="button" data-preset="view">${tr("跟随画布", "Match canvas")}</button>
    <button type="button" data-preset="all">${tr("全选", "Select all")}</button>
    <button type="button" data-preset="clear">${tr("清空", "Clear")}</button>
    </div>
    <div class="an-output-grid">${keys.map((k) => '<label class="an-check"><input type="checkbox" data-an-layer="' + k + '"><span>' + layerName(k, en) + "</span></label>").join("")}</div>
    <p class="an-help" data-output-summary></p>
    <h3 class="an-head">${tr("文件格式", "File format")}</h3>
    <div class="an-output-grid">${(Object.keys(formats) as Format[])
      .map(
        (k) =>
          '<button type="button" data-an-save="' +
          k +
          '" class="' +
          (k === "pdf" ? "an-primary" : "") +
          '">' +
          formats[k][Number(en)] +
          "</button>",
      )
      .join("")}</div>
    <p class="an-help">${tr("PDF 图册可直接下载。需要可选择的文字和矢量线条时，打开打印预览并另存为 PDF。", "Download a PDF directly. For selectable text and vector linework, use Print and choose Save as PDF.")}</p>
    <p class="an-help">${tr("HTML 可离线查看。缩放地图、切换图层或点击路线查看分段。PNG 和 SVG 只含平面图与图例。", "The offline HTML viewer supports zoom, layer switches and route details. PNG and SVG contain the map and legend.")}</p>
    <div class="an-output-status" role="status" aria-live="polite"></div>`;
  root.append(area);
  const layers = [...area.querySelectorAll<HTMLInputElement>("[data-an-layer]")];
  const buttons = [...area.querySelectorAll<HTMLButtonElement>("[data-an-save]")];
  const summary = area.querySelector<HTMLElement>("[data-output-summary]")!;
  const status = area.querySelector<HTMLElement>(".an-output-status")!;
  const setting = (k: Key) => layers.find((el) => el.dataset.anLayer === k)!;
  const choices = () => {
    const values = { ...base };
    for (const el of layers) values[el.dataset.anLayer as Key] = el.checked && !el.disabled;
    return values;
  };
  let busy = false;
  function sync() {
    setting("colorize").disabled = !setting("routes").checked;
    const opts = choices();
    const routes = opts.routes ? scene.data.routes.filter((r) => r.visible).length : 0;
    const count = Object.values(opts).filter(Boolean).length;
    summary.textContent =
      tr("仅导出勾选的图层及可见动线", "Only selected layers and visible routes") +
      "　·　" +
      routes +
      tr(" 条路线", " routes");
    for (const b of buttons) b.disabled = busy || !count;
  }
  function preset(type: string) {
    for (const box of layers) {
      const k = box.dataset.anLayer as Key;
      box.checked = type === "view" ? base[k] : type === "all";
    }
    sync();
  }
  for (const b of area.querySelectorAll<HTMLButtonElement>("[data-preset]"))
    b.onclick = () => preset(b.dataset.preset!);
  for (const box of layers) box.onchange = sync;
  preset("view");

  async function save(kind: Format) {
    if (busy) return;
    const opts = choices(),
      captured = { ...tools };
    const win = kind === "print" ? window.open("", "_blank") : null;
    if (kind === "print" && !win) {
      status.textContent = tr(
        "预览窗口被拦截，可直接下载 PDF 图册。",
        "The browser blocked the preview. Use PDF report instead.",
      );
      return;
    }
    if (win) win.opener = null;
    const name =
      (tools.title || "Layout").slice(0, 80).replace(/[\\/:*?"<>|]/g, "-") +
      "_F" +
      tools.level +
      "_" +
      tr("关卡分析", "analysis");
    try {
      busy = true;
      status.textContent = tr("正在绘制…", "Rendering…");
      sync();
      const ids = new Set<string>();
      if (opts.reference) for (const img of scene.images) ids.add(img.id);
      if (opts.items) for (const ic of scene.icons) if (ic.kind.startsWith("u:")) ids.add(ic.kind.slice(2));
      await Promise.all([...ids].map((id) => tools.images.ready(id)));
      const map = renderMap(captured, opts);
      if (!map || !map.layers.some((l) => l.key !== "grid")) {
        win?.close();
        status.textContent = tr("选中的图层没有可绘制的内容。", "The selected layers are empty.");
        return;
      }
      if (win) {
        win.document.open();
        win.document.write(report(captured, map, opts, true));
        win.document.close();
      } else {
        const blob =
          kind === "pdf"
            ? await renderPdf(captured, map, opts)
            : kind === "png"
              ? await png(map.plate())
              : kind === "svg"
                ? new Blob([map.plate()], { type: "image/svg+xml;charset=utf-8" })
                : new Blob([report(captured, map, opts, false)], { type: "text/html;charset=utf-8" });
        download(blob, name + "." + kind);
      }
      status.textContent = tr("已生成 ", "Generated ") + formats[kind][Number(en)];
    } catch (e) {
      win?.close();
      console.error(e);
      status.textContent = tr("导出失败。请减少图层或图像数量后重试。", "Export failed. Try fewer layers or images.");
    } finally {
      busy = false;
      sync();
    }
  }
  for (const b of buttons) b.onclick = () => void save(b.dataset.anSave as Format);
}
