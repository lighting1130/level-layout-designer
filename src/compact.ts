/** Keep the original controls, including their shortcuts and change handlers. */
export function installCompactLayout() {
  const get = (id: string) => document.getElementById(id)!;
  const toolbar = get("toolbar");
  const compact = matchMedia("(max-width: 960px), (max-height: 740px)");
  const narrow = matchMedia("(max-width: 880px)");
  const options = [...document.querySelectorAll<HTMLElement>(".tool-options")];
  const rail = document.createElement("nav");
  rail.id = "compact-panels";
  toolbar.after(rail);

  function button(parent: HTMLElement, controls: string) {
    const b = document.createElement("button");
    b.type = "button";
    b.setAttribute("aria-controls", controls);
    b.setAttribute("aria-expanded", "false");
    parent.append(b);
    return b;
  }
  const more = button(toolbar, "btn-export-image btn-image btn-undo btn-redo btn-clear btn-start btn-help btn-lang");
  more.id = "toolbar-more";
  more.textContent = "•••";
  const tabs = {
    floors: button(rail, "floors"),
    legend: button(rail, "legend"),
    options: button(rail, options.map((o) => o.id).join(" ")),
  };
  function labels() {
    const en = document.documentElement.lang === "en";
    more.title = en ? "More actions" : "更多操作";
    more.setAttribute("aria-label", more.title);
    rail.setAttribute("aria-label", en ? "Panels" : "面板");
    tabs.floors.textContent = en ? "Floors" : "楼层";
    tabs.legend.textContent = en ? "Colors" : "颜色";
    tabs.options.textContent = en ? "Options" : "选项";
  }
  labels();
  get("btn-lang").addEventListener("click", labels);

  function menu(open: boolean) {
    toolbar.classList.toggle("show-more", open);
    more.setAttribute("aria-expanded", String(open));
  }
  type Panel = keyof typeof tabs;
  function show(panel?: Panel) {
    if (panel === "legend" && get("legend").classList.contains("collapsed")) get("legend-toggle").click();
    document.body.dataset.panel = panel ?? "";
    for (const [key, tab] of Object.entries(tabs)) tab.setAttribute("aria-expanded", String(key === panel));
  }
  for (const key of Object.keys(tabs) as Panel[]) {
    tabs[key].onclick = () => show(document.body.dataset.panel === key ? undefined : key);
  }
  more.onclick = () => {
    show();
    menu(!toolbar.classList.contains("show-more"));
  };
  toolbar.addEventListener("click", (e) => {
    const target = (e.target as HTMLElement).closest("button");
    if (target && target !== more) menu(false);
  });
  get("legend-toggle").addEventListener("click", () => {
    if (compact.matches && get("legend").classList.contains("collapsed")) show();
  });
  document.addEventListener("pointerdown", (e) => {
    if (!(e.target instanceof Element)) return;
    if (!toolbar.contains(e.target)) menu(false);
    if (compact.matches && e.target.matches("#canvas, .hud, .hud *, #toolbar, #toolbar *")) show();
  });
  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape" || get("analysis-editor")) return;
    if (toolbar.classList.contains("show-more")) {
      menu(false);
      more.focus();
    }
    if (compact.matches && document.body.dataset.panel) {
      const tab = tabs[document.body.dataset.panel as Panel];
      show();
      tab.focus();
    }
  });
  // Tool and selection panels change both through the keyboard and through the canvas.
  let last: HTMLElement | undefined;
  function sync(force = false) {
    const visible = options.find((o) => !o.hidden);
    tabs.options.disabled = !visible;
    if (compact.matches && (force || visible !== last)) {
      if (visible) show("options");
      else if (force || document.body.dataset.panel === "options") show();
    }
    last = visible;
  }
  const changes = new MutationObserver(() => sync());
  for (const o of options) changes.observe(o, { attributes: true, attributeFilter: ["hidden"] });
  get("toolcol").addEventListener("click", () => sync(true));
  compact.addEventListener("change", () => {
    show();
    sync(true);
  });
  narrow.addEventListener("change", () => menu(false));
  sync();
}
