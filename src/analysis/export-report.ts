import { inks, type Tools } from "./types";
import { layerName, statuses, type MapSheet, type ExportOpts } from "./export-map";
import { areaStats, curve } from "./poi-math";
import { n, xml } from "./export-svg";

// The viewer must continue to work when opened from disk without the application bundle.
const viewer = String.raw`
const q=s=>document.querySelector(s), list=s=>[...document.querySelectorAll(s)];
const svg=q('#map svg'), width=svg.viewBox.baseVal.width, height=svg.viewBox.baseVal.height;
let scale=1, left=0, top=0, drag=null, selection=null;
function update(){
  left=Math.min(width-width/scale,Math.max(0,left));
  top=Math.min(height-height/scale,Math.max(0,top));
  svg.setAttribute('viewBox',[left,top,width/scale,height/scale].join(' '));
  q('#fit').textContent=Math.round(scale*100)+'%';
}
function point(e){return new DOMPoint(e.clientX,e.clientY).matrixTransform(svg.getScreenCTM().inverse())}
function zoom(step,p={x:left+width/(scale*2),y:top+height/(scale*2)}){
  const next=Math.min(32,Math.max(1,step*scale));
  left=p.x-(p.x-left)*scale/next; top=p.y-(p.y-top)*scale/next; scale=next; update()
}
q('#plus').onclick=()=>zoom(1.5);q('#minus').onclick=()=>zoom(1/1.5);
q('#fit').onclick=()=>zoom(0);q('#print').onclick=()=>window.print();
svg.addEventListener('wheel',e=>{e.preventDefault();zoom(e.deltaY<0?1.2:1/1.2,point(e))},{passive:false});
svg.addEventListener('pointerdown',e=>{
  if(e.button!==0||!e.isPrimary)return;
  drag={id:e.pointerId,x:e.clientX,y:e.clientY,p:point(e),route:e.target.closest('[data-route]')?.dataset.route};
  svg.setPointerCapture(e.pointerId);
});
svg.addEventListener('pointermove',e=>{
  if(!drag||drag.id!==e.pointerId)return;
  const p=point(e);left+=drag.p.x-p.x;top+=drag.p.y-p.y;update();
});
svg.addEventListener('pointercancel',()=>{drag=null});
svg.addEventListener('pointerup',e=>{
  if(!drag||drag.id!==e.pointerId)return;
  if(Math.hypot(e.clientX-drag.x,e.clientY-drag.y)<5 && drag.route!=null) choose(drag.route,true);
  drag=null;
});
function choose(i,showInPanel=false){
  selection=i===selection?null:i;
  list('[data-panel]').forEach(el=>{
    const hit=el.dataset.panel===selection;
    el.classList.toggle('active',hit); el.querySelector('button').setAttribute('aria-expanded',String(hit));
    if(hit&&showInPanel)el.scrollIntoView({block:'nearest',behavior:'smooth'});
  });
  list('[data-route]').forEach(el=>el.classList.toggle('muted',selection!==null&&el.dataset.route!==selection));
}
list('[data-panel] button').forEach(b=>b.onclick=()=>choose(b.parentElement.dataset.panel));
list('[data-toggle]').forEach(el=>el.onchange=()=>{
  const layer=document.getElementById('layer-'+el.dataset.toggle);
  layer.style.display=el.checked?'':'none';
});
document.addEventListener('keydown',e=>{if(e.key==='Escape')choose(null)});
let saved=null;
window.addEventListener('beforeprint',()=>{
  saved=svg.getAttribute('viewBox'); svg.setAttribute('viewBox',[0,0,width,height].join(' '));
});
window.addEventListener('afterprint',()=>{if(saved)svg.setAttribute('viewBox',saved)});
`;

const style = `
*{box-sizing:border-box}
body{margin:0;background:#111720;color:#e8f1f9;font:14px/1.5 "Segoe UI","Microsoft YaHei",system-ui,sans-serif;font-variant-numeric:tabular-nums}
header,.toolbar,.chips,button,.metrics,.top{display:flex;align-items:center;gap:10px}
header,.top{justify-content:space-between}
header{padding:16px 24px;border-bottom:1px solid #35414e;background:#1a222b}
h1,h2,h3,p{margin:0;overflow-wrap:anywhere}
h1{font-size:22px;font-weight:650}h2{font-size:16px;margin:0 0 12px}
h3{font-size:14px;margin:14px 0 5px}
small,p{color:#aec1d0;font-size:13px}
button{border:1px solid #425264;border-radius:6px;background:#25323e;cursor:pointer;color:inherit;justify-content:center;min-width:36px;min-height:34px;padding:6px 10px;font:inherit}
button:hover{background:#354556}button:focus-visible{outline:2px solid #9dc6ff}
.toolbar{gap:6px}#print{color:#122b2d;background:#a4e7d0;border:none;font-weight:650;margin-left:6px}
main{display:grid;grid-template-columns:minmax(0,1fr) 370px;max-width:2400px;margin:auto}
article,aside{padding:20px;min-width:0}
article{position:sticky;align-self:start;top:0}
aside{border-left:1px solid #34404d;min-height:85vh}
#map{background:#1e2127;border:1px solid #45515e;overflow:hidden;border-radius:8px}
#map>svg{display:block;width:100%;height:calc(100vh - 260px);min-height:340px;touch-action:none;user-select:none;cursor:grab}
#map [data-layer]:not([data-layer=routes]){pointer-events:none}
#map [data-route]{cursor:pointer}#map .muted{opacity:.22}
#map [data-route]:hover{opacity:1}
.chips{display:flex;flex-wrap:wrap;gap:6px 18px;font-size:13px;margin:13px 0}
.chips span{display:flex;align-items:center;gap:6px;overflow-wrap:anywhere}
i{display:inline-block;flex:none;width:18px;height:9px;border-radius:2px;vertical-align:middle}
.toggles{display:grid;grid-template-columns:1fr 1fr;margin:0 0 20px;gap:7px 10px}
label{display:flex;align-items:center;gap:6px;cursor:pointer}input{accent-color:#83dace;width:16px;height:16px;margin:0}
section{padding:14px 0;border-top:1px solid #35414e}
section:first-child{border-top:0;padding-top:0}
.route{border:1px solid #40505f;border-radius:8px;margin:8px 0 10px;overflow:hidden}
.route button{width:100%;justify-content:flex-start;border:0;border-radius:0;text-align:left;gap:9px}
.route button strong{flex:1;overflow-wrap:anywhere}.route button:after{content:'+'}.route.active button:after{content:'−'}
.route.active{border-color:#83dace}
.info{display:none;padding:14px 12px}.active .info{display:block}
.metrics{justify-content:space-between;margin-bottom:10px}
.metrics b{display:block;font-size:19px}
table{width:100%;border-collapse:collapse;font-size:13px;margin:8px 0 14px}th,td{text-align:right;padding:5px 0 5px 4px;overflow-wrap:anywhere}
th:first-child,td:first-child{text-align:left;padding-left:0}th{font-weight:600}
tr{border-bottom:1px solid #3c4752;break-inside:avoid}
td i{margin-right:6px;width:10px;height:10px}
.track{height:12px;display:flex;overflow:hidden;border-radius:2px}.track i{height:100%;border-radius:0}
.spark{display:block;width:100%;height:62px}
.details{display:flex;gap:8px;flex-wrap:wrap}
@media(max-width:960px){
  main{display:block}header{flex-wrap:wrap;padding:14px 16px}article{position:static}article,aside{padding:14px}
  #map>svg{height:52vh;min-height:220px}aside{border:0}.toggles{grid-template-columns:repeat(auto-fit,minmax(136px,1fr))}
}
@page{size:A4 landscape;margin:11mm}
@media print{
  *{print-color-adjust:exact;-webkit-print-color-adjust:exact}
  body{font-size:10pt;background:white;color:#173038}header{background:white;border:0;border-bottom:.5mm solid #174653;padding:0 0 3mm}
  h1{font-size:17pt}h2{font-size:13pt}h3{font-size:11pt}p,small{color:#455e68;font-size:9pt}
  main{display:block}article{position:static;padding:4mm 0 0}
  #map{border:0;border-radius:0}#map>svg{height:133mm;min-height:0;width:100%}
  #map .muted{opacity:1}.toolbar,.toggles,.no-print,.route button:after{display:none}
  .chips{font-size:9pt;margin:3mm 0;gap:2mm 4mm}
  aside{border:0;padding:0;min-height:0;break-before:page}
  aside:empty{display:none}
  section{border-color:#9eb2b6}
  .route{border:none;border-radius:0;margin:2mm 0 6mm;overflow:visible}
  .route button{border-bottom:1px solid #749192;font-size:13pt;background:white;padding:0;color:#173038;break-after:avoid}
  .info,.active .info{display:grid;grid-template-columns:48% 1fr;gap:9mm;padding:3mm 0}
  .route.short{break-inside:avoid}.route.long .info{display:block}
  .route h3{margin:2mm 0 1mm}
  .metrics{justify-content:flex-start;gap:20mm}
  .metrics b{font-size:12pt}tr{border-color:#b4c6c8}
  .spark{height:20mm}table{font-size:10pt}td,th{padding:3px}
  .summary{break-inside:avoid}.summary h3,h2,h3{break-after:avoid}.track{height:3mm}
}
`;

const number = (x: number) => Number(x.toFixed(2));
export function report(tools: Tools, sheet: MapSheet, opts: ExportOpts, print: boolean) {
  const { en, scene, frame } = tools;
  const tr = (cn: string, eng: string) => (en ? eng : cn);
  const { profile, poi } = scene.data,
    states = statuses(en);
  const legend = sheet.legend
    .map(([color, label]) => '<span><i style="background:' + xml(color) + '"></i>' + xml(label) + "</span>")
    .join("");
  const layers = sheet.layers
    .map(
      (l) => '<label><input type="checkbox" data-toggle="' + l.key + '" checked>' + layerName(l.key, en) + "</label>",
    )
    .join("");
  const metres = (v: number) => number(v) + " m",
    secs = (v: number) => number(v) + " s";
  const routes = sheet.visible
    .map((r, i) => {
      const res = frame.results.find((x) => x.id === r.id);
      if (!res || res.length <= 0) return "";
      const { length, totals, spans } = res;
      const seen = totals[1] + totals[3],
        heard = totals[2] + totals[3];
      const events = opts.poi ? poi.events.filter((ev) => ev.route === r.id) : [];
      const line = curve(res, events)
        .map((e) => n(480 * e.at) + "," + n(76 - 0.72 * e.score))
        .join(" ");
      const metrics = [
        [tr("用时", "Duration"), secs(length / scene.speed)],
        [tr("可见", "Seen"), metres(seen)],
        [tr("可听", "Heard"), metres(heard)],
      ];
      const strip = spans
        .map(
          (s) => '<i style="background:' + inks[s.state] + ";width:" + n(((s.to - s.from) / length) * 100) + '%"></i>',
        )
        .join("");
      const rows = totals
        .map(
          (v, k) =>
            '<tr><td><i style="background:' +
            inks[k] +
            '"></i>' +
            states[k] +
            "</td><td>" +
            metres(v) +
            "</td><td>" +
            number((v * 100) / length) +
            "%</td><td>" +
            secs(v / scene.speed) +
            "</td></tr>",
        )
        .join("");
      return `<div class="route ${spans.length + events.length > 16 ? "long" : "short"}" data-panel="${i}">
      <button aria-expanded="false"><i style="background:${xml(r.color)}"></i><strong>${xml(r.name)}</strong> ${metres(length)}</button>
      <div class="info"><div class="summary">
      <div class="metrics">${metrics.map(([name, value]) => "<div><small>" + name + "</small><b>" + value + "</b></div>").join("")}</div>
      <div class="track">${strip}</div>
      <table><thead><tr><th>${tr("感知", "State")}</th><th>${tr("路程", "Length")}</th><th>%</th><th>${tr("时长", "Time")}</th></tr></thead><tbody>${rows}</tbody></table>
      <table><thead><tr><th>${tr("匀速移动", "Constant speed")}</th><th>${tr("普通", "Normal")}</th><th>${tr("负重", "Loaded")}</th></tr></thead>
      <tbody><tr><td>${tr("步行", "Walk")}</td><td>${secs(length / profile.walk)}</td><td>${secs(length / profile.heavyWalk)}</td></tr>
      <tr><td>${tr("奔跑", "Run")}</td><td>${secs(length / profile.run)}</td><td>${secs(length / profile.heavyRun)}</td></tr></tbody></table>
      <h3>${tr("紧张度估算", "Estimated tension")}</h3>
      <svg class="spark" viewBox="0 0 480 80" preserveAspectRatio="none">
      <path d="M0 4h480M0 40h480M0 76h480" stroke="#9ba7b5" opacity=".5"/>
      <polyline points="${line}" fill="none" stroke="#299b90" stroke-width="3" stroke-linejoin="round"/>
      ${events.map((e) => '<circle cx="' + n(e.at * 480) + '" cy="' + n(76 - e.score * 0.72) + '" r="4" fill="#ef7d31"/>').join("")}</svg>
      </div><div>
      ${events.map((e) => "<p>" + metres(e.at * length) + "　" + xml(e.name) + "　" + n(e.score) + "/100</p>").join("")}
      <h3>${tr("分段里程", "Route intervals")}</h3>
      <table><thead><tr><th>${tr("感知", "State")}</th><th>${tr("起点", "Start")}</th><th>${tr("终点", "End")}</th><th>${tr("时长", "Time")}</th></tr></thead>
      <tbody>${spans.map((s) => '<tr><td><i style="background:' + inks[s.state] + '"></i>' + states[s.state] + "</td><td>" + metres(s.from) + "</td><td>" + metres(s.to) + "</td><td>" + secs((s.to - s.from) / scene.speed) + "</td></tr>").join("")}</tbody></table>
      </div></div></div>`;
    })
    .join("");
  const areas =
    opts.poi && poi.showAreas
      ? poi.regions
          .map((r) => {
            const stats = areaStats(poi, scene.icons, scene.scale, r);
            return (
              "<tr><td>" +
              xml(r.name) +
              "</td><td>" +
              number(stats.area) +
              " m²</td><td>" +
              stats.doors +
              "</td><td>" +
              stats.total +
              "</td></tr>"
            );
          })
          .join("")
      : "";
  const areaTable = areas
    ? "<section><h2>" +
      tr("点位统计", "POI summary") +
      "</h2><table><thead><tr><th>POI</th><th>" +
      tr("面积", "Area") +
      "</th><th>" +
      tr("门", "Doors") +
      "</th><th>" +
      tr("物资", "Loot") +
      "</th></tr></thead><tbody>" +
      areas +
      "</tbody></table></section>"
    : "";
  const guide = tr(
    "按当前站位和匀速移动估算。重叠段计入可见与可听两项。",
    "Estimates use the captured positions and constant speed. Overlap counts towards both seen and heard distances.",
  );
  return `<!DOCTYPE html><html lang="${en ? "en" : "zh-CN"}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
  <title>${xml(sheet.label)}</title><style>${style}</style></head><body>
  <header><div><h1>${xml(sheet.label)}</h1><p>${xml(sheet.caption)}</p></div>
  <div class="toolbar"><button id="minus" aria-label="${tr("缩小", "Zoom out")}">−</button><button id="fit" title="${tr("适应画布", "Reset zoom")}">100%</button><button id="plus" aria-label="${tr("放大", "Zoom in")}">+</button><button id="print">${tr("打印 / PDF", "Print / PDF")}</button></div></header>
  <main><article>
  <div id="map">${sheet.mapSvg}</div><div class="chips">${legend}</div>
  <p>${guide}</p><p class="no-print">${tr("滚轮缩放，拖动平移。点动线查看分段，按 Esc 收起。", "Wheel to zoom, drag to pan. Select a route for details. Esc clears the selection.")}</p>
  </article><aside${!routes && !areas ? ' class="no-print"' : ""}>
  <section class="no-print"><h2>${tr("图层", "Layers")}</h2><div class="toggles">${layers}</div></section>
  ${routes ? "<section><h2>" + tr("动线对照", "Route comparison") + "</h2><p>" + xml(sheet.caption) + "</p>" + routes + "</section>" : ""}
  ${areaTable}</aside></main>
  <script>(()=>{${viewer}
  ${print ? 'window.addEventListener("load",()=>document.fonts.ready.then(()=>window.print()));' : ""}
  })();</script></body></html>`;
}
