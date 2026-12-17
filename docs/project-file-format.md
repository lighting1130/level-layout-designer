# 工程文件格式

点击工具栏的“导出”（或 `Ctrl+S`）会把当前关卡保存为一个 `.json` 工程文件；“导入”（`Ctrl+O`，或直接把文件拖进画布）可以重新打开它。

```json
{
  "format": "level-layout-designer",
  "version": 5,
  "name": "第一关 森林",
  "exportedAt": "2026-11-20T09:40:00.000Z",
  "grid": { "cellSize": 32, "subdivision": 10 },
  "view": { "x": 0, "y": 0, "zoom": 1 },
  "legend": [
    { "id": "wall", "name": "墙体", "color": "#8b93a3", "role": "wall" },
    { "id": "c1kq2x9ab", "name": "矮墙", "color": "#6b7383", "role": "wall", "height": 1.2 }
  ],
  "currentFloor": 1,
  "floors": [
    {
      "level": 1,
      "elevation": 0,
      "wallHeight": 4,
      "cells": [
        { "k": 0, "i": 3, "j": -2, "color": "#8b93a3" }
      ],
      "vectors": [
        {
          "kind": "arc", "a": { "x": 0, "y": 0 }, "b": { "x": 320, "y": 0 }, "bend": { "x": 160, "y": -96 },
          "constrain": false, "color": "#f2c14e", "width": 16, "fill": false
        }
      ],
      "notes": [
        { "x": 96, "y": -64, "text": "这里放 Boss，二阶段会开门" }
      ]
    },
    { "level": -1, "cells": [], "vectors": [], "notes": [] }
  ]
}
```

| 字段 | 含义 |
| --- | --- |
| `format` / `version` | 固定为 `level-layout-designer`，版本号用于以后升级格式 |
| `name` | 工程名称，也是导出的文件名 |
| `grid.cellSize` | 基础格子边长（世界单位） |
| `grid.subdivision` | 每一级细分的倍数（10 表示每格细分为 10×10） |
| `view` | 导出时屏幕中心的世界坐标和缩放，导入后恢复到这个视角 |
| `legend` | 右侧“颜色说明”面板的内容，按顺序 |
| `legend[].id` | 稳定的 id（版本 5），改名改色都不变 |
| `legend[].role` | 导入游戏引擎时这种颜色生成成什么（版本 5）：`wall` 墙、`floor` 地面、`water` 水域、`hazard` 伤害区、`marker` 标记（不生成几何）、`none` 忽略。旧文件没有时按名字猜（墙体 → wall，地面/草地 → floor，水域 → water，岩浆/伤害区 → hazard，其它 → marker） |
| `legend[].height` | 这种颜色的高度（米，版本 5，可选），只对 `wall` 有意义，比如矮墙；不写用楼层的 `wallHeight` |
| `images` | 参考图数据（版本 4 新增）：`{ id: "data:image/webp;base64,..." }` |
| `customIcons` | 用户导入的图标库：`[{ "id", "name" }]`，`id` 对应 `images` 里的图片 |
| `iconLabels` | 图标说明（可选）：`{ 图标 kind: "用户写的含义" }`，没写的用图标默认名字 |
| `currentFloor` | 导出时所在的楼层 |
| `metersPerCell` | 一个基础格子（`grid.cellSize`，缩放 100% 时的格子）代表的现实长度，单位米（可选，默认 1） |
| `floors` | 各楼层的内容（版本 3 新增），按楼层号从高到低 |
| `floors[].level` | 楼层号：1 = 第一层，2 = 第二层，-1 = 负一层……没有 0 |
| `floors[].elevation` | 这一层地面的标高（米，版本 5，可选）。不写时引擎按默认层高 5 m 推算：第 n 层 (n−1)×5，负 n 层 −n×5 |
| `floors[].wallHeight` | 这一层的墙高（米，版本 5，可选），不写默认 4 m |
| `floors[].cells` | 该层涂色的格子，后面的覆盖前面的 |
| `floors[].vectors` | 该层平滑模式画的弧线和图形，画在格子之上 |
| `floors[].images` | 该层的参考图（版本 4 新增，可选）：`{ "id", "x", "y", "w", "h", "opacity", "locked", "rot" }`，位置和大小是世界坐标（未旋转时的范围），`rot` 是绕图片中心顺时针旋转的角度（度，-180 到 180，0 时省略），图片数据在顶层 `images[id]` |
| `floors[].icons` | 该层的关卡图标（可选）：`{ "kind", "x", "y", "size" }`，`x`/`y` 是图标中心的世界坐标，`size` 是边长；`kind` 是内置图标名（如 `stairs-up`、`chest`、`trap`、`save`），或 `"u:<图片 id>"` 表示自定义图标；可选的 `rot`（版本 5）是朝向，顺时针角度 0–360，0 = 朝右（画布 +x，也就是 UE 的 +X），缺省为 0。框选后按 R 旋转时朝向跟着转 90° |
| `floors[].notes` | 该层的文字备注（可选）：`{ "x", "y", "text" }`，`x`/`y` 是备注钉子的世界坐标（单位同 `vectors`）；可选的 `ox`/`oy` 是便签左下角相对钉子的屏幕像素偏移，缺省为 `10`/`-10` |

格子坐标：层级 `k` 的格子边长为 `cellSize × subdivision^k`（`k = 0` 是基础格子，`k = -1` 是 1/10 格，`k = 1` 是 10×10 格），`(i, j)` 是它在该层级中的列号和行号，左上角世界坐标为 `(i × 边长, j × 边长)`。换算成基础格子坐标：`x = i × 10^k`，`y = j × 10^k`。

平滑图形：`kind` 为 `arc`、`line`、`rect`、`ellipse`、`triangle`、`diamond`、`hexagon`、`polygon` 之一（`polygon` 另有 `sides` 字段，表示 3–64 的边数）；`a`、`b` 是世界坐标下的起点和终点（图形为外接框的两个对角），`bend` 是弧线经过的控制点（弧线为过 `a`、`bend`、`b` 三点的圆弧），`constrain` 表示按住 Shift 画的正图形，`width` 是世界坐标下的线宽（基础格子边长为 32），`fill` 表示是否填充内部。
版本 1、2 的工程文件把 `cells` / `vectors` 放在顶层、没有楼层，导入时会当作“第一层”。

弧线（`kind: "arc"`）和直线（`kind: "line"`）的平滑图形可以有可选字段 `arrow`：`"end"`、`"start"` 或 `"both"`，表示在终点、起点或两端画箭头。

框选旋转过的三角形、菱形、六边形、多边形和矩形可以有可选字段 `rot`（1–3）：图形顺时针转了几个 90°。此时 `a`、`b` 是旋转后的外接框，图形先在“转回去”的外接框里生成，再绕中心旋转。

版本 3 的文件没有参考图，可以直接导入。

版本 5 新增的字段（`legend[].id/role/height`、`floors[].elevation/wallHeight`、`floors[].icons[].rot`）为可选字段。关卡分析会读取墙体类型、高度和图标朝向。版本 4 及更早的文件照常导入。UE 导入插件见 `engine/unreal/`。

### 关卡分析

版本 5 允许在每个楼层中保存两个可选字段。

- `floors[].icons[].id` 是图标的稳定标识，供敌人、物资和机关连线引用。
- `floors[].analysis` 保存动线、观察点、敌人及其巡逻和刷新组、POI、图层开关、移动参数和预设。坐标使用与平滑图形相同的世界坐标。距离在显示时按工程比例换算成米。数据定义见 [types.ts](../src/analysis/types.ts)，导入时的默认值见 [model.ts](../src/analysis/model.ts)。

缺少分析数据时可以直接打开旧工程。UE 插件仍按原有字段生成白盒。旧版网页重新保存工程时可能丢失上述可选字段，编辑分析数据时请使用新版。

#### 进场模拟

每层的 `floors[].analysis.visit` 保存模拟设置。旧工程缺少此字段时，默认使用中期、按概率抽取，关闭敌人联动。

| 字段 | 取值 |
| --- | --- |
| `seed` | 1–2147483647 的整数。相同工程和设置可用同一种子复现抽取结果 |
| `stage` | `early`、`mid`、`late`，分别为前、中、后期 |
| `route` / `area` | 玩家动线 ID 和 POI 区域 ID。空字符串表示未指定动线或按全程计时。导入时清除无效引用，巡逻线不能用作玩家动线 |
| `existing` | 默认 `true`，纳入地图中启用的敌人和标为物资的图标 |
| `selection` | `chance` 按当前阶段的概率抽取（默认），`quota` 按指定数量抽取 |
| `enemyCount` / `lootCount` | 定数量模式下每局要抽取的敌人数和物资数。分别默认为 1、4，范围均为 0–500，四舍五入取整，三阶段共用 |
| `radius` / `search` | 搜索半径 0.1–100 米，默认 2 米。每件搜索耗时 0–60 秒，默认 1.5 秒 |
| `combat` / `pursuit` / `dynamicLoad` | 分别控制交战、追击和拾取后动态负重。三个布尔值独立保存，缺省均为 `true` |
| `support` | 是否开启敌人联动，默认 `false`。只有 `combat` 和 `pursuit` 同时为 `true` 时才会触发求援 |
| `supportRadius` | 求援者到同伴的直线距离上限，默认 22 米，范围 0–100 米 |
| `supportDelay` | 从收到求援到开始支援的延迟，默认 0.8 秒，范围 0–10 秒 |
| `fightSeconds` / `chaseSeconds` | 基础交战时长默认 1.6 秒，丢失目标后的最短追击时长默认 3 秒。两项均为 0.1–30 秒 |
| `searchRadius` | 以最后感知位置或求援时玩家所在位置为圆心的敌人搜寻半径，默认 4 米，范围 0.5–20 米 |
| `searchSeconds` | 每次敌人搜寻的时长，默认 6 秒，范围 0–30 秒。设为 0 时，丢失目标后追满 `chaseSeconds` 就放弃，援军到达求援地点后也不再搜寻 |
| `loads` | 每件物资增加的负重，单位为百分点，各项范围 0–100。默认值为补给 `supplies` 8、医疗 `medical` 6、零件 `parts` 12、贵重品 `valuable` 10、钥匙 `key` 1 |
| `rules` | 按 `early`、`mid`、`late` 分别保存 `enemy`、`elite`、`loot`、`rare`。依次为敌人出现率、随机敌人中队长占比、物资出现率、稀有率，均为 0–100 的百分数 |
| `points` | 额外布置的候选点数组，默认空。每项含稳定的 `id`、世界坐标 `x` 和 `y`、类别 `kind` 与类型 `type` |

`kind` 为 `enemy` 时，`type` 可选 `scavenger`、`scout`、`guard`、`elite`。为 `loot` 时可选 `supplies`、`medical`、`parts`、`valuable`、`key`。两类都可填 `random`。导入时跳过 ID 重复、坐标无效或类别未知的点，未知类型按 `random` 处理。

两种抽取方式都遵守原有敌人刷新组上限。`chance` 下钥匙必出。`quota` 下对敌人与物资分别按种子排序、不放回抽取，钥匙占用物资名额，候选不足时取可用数量。`quota` 忽略 `rules` 中的 `enemy` 与 `loot` 出现率，随机类型和稀有率仍使用该阶段的 `elite` 与 `rare`。

航站楼图册示例使用 `selection: "quota"` 和 `lootCount: 4`。楼内 `hall`、楼外 `outside` 各有三名候选角色，组上限均为 1。示例在运行时通过 `visitGroupOrder` 优先抽取楼内组，`enemyCount: 1` 只抽楼内，`enemyCount: 2` 再从楼外独立抽一名。切换联动只改变 `support`，不重抽候选。八处普通物资来自 `points`，不含任务黄箱。示例的组顺序、门槛判定和回放轨迹不写入工程文件，普通工程继续使用原有抽取顺序。

图册额外使用可选字段 `atlasExit`。`Q` 表示只计入场，`A` 和 `B` 表示西侧和东侧取箱方案。仅内置 T2 图册中通往 Q 的完整动线会接上任务段。生成的撤离路径与黄箱进度只存在于本次回放，不会改写原动线。普通工程或缺少此字段时，仍在原动线终点结束。

图册的 `analysis.visit.caseLoad` 为黄箱占容量的百分比，范围 0–100，缺省值 10。开启 `dynamicLoad` 后仅在成功取箱时生效一次。设为 0 仍保留普通物资的增重。图册按 45 kg 容量显示等效重量，模拟统一用百分比。

起始负重沿用同层的 `analysis.weight`，高负重阈值沿用 `analysis.profile.threshold`。每次拾取完成后才累加负重，最高 500%。本局结束时的负重不会覆盖起始值。旧工程缺少新增设置时会补上默认值。若需对照原有的动线与搜索计时，可同时关闭交战、追击和动态负重。

每局的物资、敌人、时间线和紧张与放松曲线按设置重算。回放进度、局内生命值、求援记录、支援路线和批量统计不写入工程。单局曲线可保存为 SVG，批量汇总和曲线采样点可分别导出 CSV。默认概率和统计口径见[进场模拟说明](analysis.md#进场模拟poi-runs)，字段定义见 [visit-types.ts](../src/analysis/visit-types.ts)。
