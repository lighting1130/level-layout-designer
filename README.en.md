# Level Layout Designer

[中文](README.md) · **English**　|　**[Open the editor](https://lighting1130.github.io/level-layout-designer/)** · [Offline editor](release/level-layout-designer.html)

Draw multi-level maps in your browser and compare travel times and sight lines from different entrances. Share a map with clickable routes, or import the same project into Unreal Engine to build a whitebox at the scale you drew.

[Try the sample](#try-the-arrivals-hall) · [Draw a map](#draw-a-map) · [Level analysis](#level-analysis) · [POI runs](#poi-runs) · [Save and export](#save-and-export) · [Shortcuts](#shortcuts) · [Unreal Engine](#import-into-unreal-engine) · [Development](#local-development)

## Try the arrivals hall

**Quick start** appears on the first visit to a blank canvas. Reopen it anytime from the drawing toolbar, or choose **••• → Quick start** on smaller screens. Press `Esc` or click × to return to the canvas.

Choose **Try the arrivals hall** or open **Analysis → Sample**. The sample runs separately. Choose **Exit sample** to return to your project.

1. Under **Routes**, select **South entry**. The top of the panel shows times for both loads and highlights the current one.
2. Select **East entry** and expand **Legs & timing** to see the distance between turns. Press **Play** or drag the timeline to a point where the route changes color.
3. Change **Load %** from 0 to 75. Watch the total time, footstep radius and purple sections change.

![South entry with normal and heavy travel times in the side panel](docs/images/route-en.png)

| Path to the same key | Distance | Running, normal load | Running, heavy load |
| --- | ---: | ---: | ---: |
| South entry | 20 m | 3.33 s | 5.56 s |
| East entry | 46 m | 7.67 s | 12.78 s |

The east route adds 26 m. The T2 profile uses 6 m/s and 3.6 m/s for the two loads. These estimates cover movement only. Allow extra time for doors, pickups and stops.

**Want to move a wall or doorway?** Go back to the drawing canvas and choose **? → Open editable sample**. To keep changes made during the demo, click **Save JSON** before exiting the sample. Choose **Open** on the drawing canvas and load `arrivals.json`.

## Draw a map

![The arrivals hall on the drawing canvas with the Analysis button, Levels panel and Color key](docs/images/overview-en.png)

1. **Set the scale.** Name your project at the top left. At the bottom right, set the length of one base cell in meters. The default is 1 m. Zooming in reveals smaller subdivisions without changing the scale.
2. **Draw the structure.** Pick a color in the **Color key**. Use **Brush** to fill cells or **Shape** to draw lines and rooms. Set the role of the wall color to **Wall**. For a low counter, use a second wall color with a height of 0.9 m.
3. **Place entrances and goals.** Press `I` to add a door, key, chest or enemy. Press `V` to select the door, then `R` to turn its arrow toward the room. Press `N` to add a note.
4. **Add levels.** Use **Levels** at the bottom left to add or switch floors. Set the elevation and default wall height for each one. Choose the floor to inspect and click **Analysis**.

Press `F` or click **Fit** to bring the current floor back into view. Press `0` to return to the origin. Refreshing the same tab restores your last position and zoom when session storage is available.

<details>
<summary>Where are the controls on smaller screens?</summary>

The top bar keeps Save JSON, Open and Analysis visible. Use **•••** for image exports, reference images, undo, redo, clear, Quick start, help and language. Tap **Floors**, **Colors** or **Options** to open a panel, then tap the canvas to close it. Use two fingers to pan and zoom.

![Phone layout and start panel](docs/images/compact-en.png)

</details>

<details>
<summary>Trace a reference image or align several screenshots</summary>

Click **Reference**, drop an image onto the canvas or paste with `Ctrl+V`. Use **Select** to move, resize or rotate it. Pink guides show alignment. Hold `Alt` to disable snapping temporarily. Lock the image to draw over it, then double-click it with **Select** to pick it again.

Select the image and click **Generate layout from this image…**. **Smart detect** identifies walls, floors, grass, water and lava. Use **Match colors** for a fixed palette or **Line art** for black-and-white scans. Adjust the cell size and noise filtering, check the preview and click **Generate**. Processing happens in the browser. You can undo the conversion in one step.

![Reference image detection settings](docs/images/smart-layout-en.png)
![Source image and converted map](docs/images/smart-layout-result.png)
![Pink guides for aligning images](docs/images/image-snap-en.png)

</details>

<details>
<summary>Edit shapes, selections, icons and notes</summary>

- Choose **Cells** for grid-based arcs and shapes, or **Smooth** for vector strokes. Hold `Shift` to draw a square or circle. For an arc, place both endpoints, then click to set the bend.
- Drag the edges or corners of a selection to resize it. Hold `Shift` on a corner to keep the aspect ratio. Pick a color to recolor the selection. Turn off **Scale icons with the selection** to preserve icon sizes.
- Use **Import icons** for PNG, SVG, JPG or WebP files. Select an icon to enter its size in meters. Names in the **Icon key** appear in image exports.
- Move a note and its pin separately. Double-click the text to edit it.

![Handles for resizing a selection and its icons](docs/images/selection-resize-en.png)

</details>

## Level analysis

### Measure a route

Arcs and arrows on the drawing canvas mark directions. To measure a path, choose **Routes → Draw route**. Click the start, turns and end. Press `Enter` or double-click to finish. Drag a vertex to move it or double-click a segment to insert a vertex.

Click a route name to inspect it. Its checkbox controls visibility. If the path is hidden, click **Show selected route** to bring it back. You can show or hide all routes of a type, including Main, Side, Search, Exit and Patrol. Expand **Compare routes** to see length, time and exposed distance.

For color-coded segments, turn on **Sense colors** and enable at least one enemy. Patrols retain their own line color.

| Gray | Blue | Purple | Orange |
| --- | --- | --- | --- |
| Neither | Seen only | Heard only | Seen and heard |

At 0% load with the default enemy, running the south route gives 9.21 m of sound-only exposure and 9.12 m of combined exposure. That makes 18.33 m within earshot. Overlapping coverage from multiple enemies counts once.

### Check the view from the east door

1. Choose **East view** at the top of the sample to switch the route, observer and enemy together. **South view** switches back.
2. Open **Senses** and select **East doorway** in the actor list. Its heading is 180°, FOV is 100° and range is 24 m. Change the sample distance and watch the blind spots change.
3. Select **Probe** and click a counter or corner to check distance, visibility and the first obstruction.

For a comparison with the same enemies, click **Both routes** and select each route by name. This keeps the current enemies active.

![East doorway with the player view, blind spots, enemy vision and hearing circles](docs/images/east-entry-en.png)

On your own map, use **Senses → Observe from a door…** to create a viewpoint. Headings increase clockwise from 0° pointing right.

Green shows the player's view, blue-gray marks occluded angles and red shows enemy vision. The solid purple circle represents walking and the dashed circle represents running. Hearing uses straight-line distance. The estimate excludes wall attenuation and AI alert or targeting behavior.

### POI runs

How long do you have before the first encounter? Can anyone see you while you search? Open **Sample → POI runs**, select **East view** and keep seed `55` and **Full route**. Switch stages to compare the first enemy you see.

| Stage | First sight | Enemy | Outcome | Peak tension |
| --- | ---: | --- | --- | ---: |
| Early | 5.00 s | Scavenger | Finished in 16.37 s | 86 |
| Mid | 1.40 s | Guard | Finished in 17.97 s | 89 |
| Late | 0.00 s | Goldcrest captain | Down at 4.05 s | 100 |

Check **Player view** and press **Play** to reveal enemies as they enter your line of sight. After the run, click **Peak** or drag across **Tension & relief** to review any moment. The chart estimates tension from the events in this run. Scores below 30 count as calm, and scores of 70 or higher count as tense.

**Try an interrupted search.** Choose **South view**, **Mid**, seed `55` and a starting load of 0%. The player starts searching for a soda at 0.73 s. Combat interrupts the search at 1.00 s. It resumes at 2.20 s and the soda goes into the pack at 3.43 s. Choose **New run** for a fresh roll or use the same seed and settings to replay it.

![Combat interrupts a search at the south entrance while the tension chart tracks the replay](docs/images/visits-en.png)

Toggle **Combat**, **Pursuit** and **Auto load** independently. In **Encounters**, choose **Try 70%**. Collecting the first supply brings the load to 78%, dropping run speed from 6 to 3.6 m/s. Turn off **Auto load** to compare travel time and later encounters.

**Watch the guard go around the counter.** Open **Analysis → POI runs → Chase demo** and press **Play**. The dashed orange line shows the guard’s planned path. The diamond marks the last known player position. At 6.28 s the guard reaches the far side of the counter and starts checking the purple circle.

- Choose **Double back** and the guard spots the player again at 9.85 s.
- Choose **East exit** and the guard gives up at 12.28 s. Both routes use the same guard and seed. Trying the demo leaves your project unchanged.

![A guard follows the orange path around a counter after losing sight of the player](docs/images/pursuit-en.png)

On your own map, open **Analysis → POI runs**. Use **Encounters** to adjust minimum pursuit time after losing contact, sweep radius and sweep duration.

1. Select a route. If you select a POI, the clock starts on first entry and stops on first exit.
2. Use **Edit spawns** to place enemies and loot. Choose a type or leave it random. Enabled map enemies and existing loot also participate by default.
3. Use **Stage rules** to tune spawn chances, captain share, rare loot and time spent searching. You choose the stage manually. The default odds are examples for playtesting.
4. Click **Compare stages** to run the same 20 seeds at each stage. Compare losses, fights per run, mean peak tension and time spent calm. Pick a row in the list and click **View run** to review its map and curve.

### Patrols, points of interest and layers

| Question | Where to look |
| --- | --- |
| How long is the player exposed while both sides move? | In **Senses**, assign a **Patrol path** to an active enemy and set speed, wait and turn time. In **Routes**, select a player path and click **Simulate full trip**. The simulation starts at 0 s. The comparison table uses the current frame. |
| What changes when enemies spawn elsewhere? | In **Senses**, give candidates the same group name, set the count and click **Reroll groups**. |
| How far apart are two POIs? | In **POI**, choose a route. Click **New area** and pick opposite corners. Add a second area to compare center-to-center distance with distance along the route. |
| Where are the rewards and triggers? | In **POI**, check loot quality and items per 100 m². Choose **Link two icons** and select the key or switch first, then the door or objective. |
| Does the character fit? | Under **POI → Clearance**, enter the character diameter and use **Scan path** or **Scan doors**. Clear the probes and rescan after moving walls or routes. |
| Where does the pace change? | Click the **Tension and rest** curve in **POI** to add an event. The initial estimate uses sight and sound coverage. Adjust the 0–100 score using playtest notes. |
| How do I inspect layers? | In **Layers**, buttons 01–04 progressively add structure, low cover, enemies, then loot and mechanisms. Individual checkboxes work independently. Deeper heat map colors indicate longer coverage. |
| How do I change the assumptions? | Edit speeds, load threshold, footstep distances and vision in **Profiles**. Name and save the profile. Choose **Update existing actors** to apply vision settings to actors already on the map. |

**Hiding enemies only hides their markers.** Clear **Active** in **Senses** to exclude an enemy from the calculations. The [analysis guide in Chinese](docs/analysis.md) explains sampling and the example settings.

## Save and export

The browser attempts to save locally. Press `Ctrl+S` to download a backup before switching devices or clearing browser data.

**Opening another project replaces all floors and clears undo history.** If you have work open, selecting or dropping a JSON file offers three choices. **Back up and open** downloads the current project first. **Open without backup** skips that step. **Cancel** keeps the current project open.

| What you need | Control | Output |
| --- | --- | --- |
| A project you can edit | **Save JSON** on the drawing canvas or in Analysis | All floors, legends, reference images, notes and per-floor analysis in one JSON file |
| Floor plans | **Export image** on the drawing canvas | Current floor PNG, ZIP of individual PNGs or a tall composite |
| Single run chart | POI runs → Tension & relief → ↓ SVG | Tension curve with pursuit, enemy sweeps, combat and looting intervals |
| 60 runs across three stages | POI runs → Compare stages → Save CSV | Per-run encounters, sweeps, reacquisitions, pickups, HP, load, peak tension, time spent calm and outcome |
| All curve samples | POI runs → Compare stages → Curves CSV | Stage, seed, elapsed time, tension and main influence for each sample |
| A report with route statistics | Analysis → Export → PDF report | Image-based PDF of the current floor |
| Selectable text and vector lines | Analysis → Export → Print · vector PDF | Choose Save as PDF in the print dialog |
| Clickable routes and layer switches | Analysis → Export → Offline HTML | A self-contained, read-only viewer |
| Artwork for a document | Analysis → Export → PNG · HD or Layered SVG | The current floor and its legend |

Analysis exports capture current positions and settings. Pause at the moment you want to show, check that the routes are visible and select the output layers. These selections leave the editor view unchanged.

<details>
<summary>View the export panel and sample map</summary>

![Layer and format selection for analysis exports](docs/images/analysis-export-en.png)
![A map exported from the drawing canvas](docs/images/export-en.png)

</details>

**To edit offline**, open the [single-file editor](release/level-layout-designer.html) on GitHub, click **Download raw file** and open the downloaded HTML in a browser. Send the [JSON project](docs/project-file-format.md) along with it if a teammate needs to edit the map. The **EN / 中文** button switches languages.

## Shortcuts

| Context | Controls |
| --- | --- |
| Drawing tools | `B` brush · `E` eraser · `V` select · `G` shape · `A` arc · `I` icon · `N` note · `H` pan |
| Drawing canvas | `?` help · Wheel to zoom · Space and drag to pan · `F` fit · `0` reset view · `PageUp` / `PageDown` switch floors |
| Drawing and selection | `1`–`9` pick color · `[` / `]` change stroke or icon size · `Ctrl+A` select current floor · `R` / `Shift+R` rotate · arrow keys nudge · `Delete` remove |
| Editing and files | `Ctrl+Z` undo · `Ctrl+Shift+Z` redo · `Ctrl+S` save JSON · On the drawing canvas, `Ctrl+O` imports and `Ctrl+Shift+S` exports images. |
| Analysis canvas | While drawing a route, right-click or press `Backspace` to remove the last point, `Enter` to finish and `Esc` to cancel. Space toggles playback when the canvas has focus. |

## Import into Unreal Engine

[Level Layout Importer](engine/unreal/LevelLayoutImporter/README.md) is a UE 5.8 editor plugin that converts multi-level JSON projects into whiteboxes at the same scale. The web editor handles route timing, perception overlays and tension estimates. Try the importer with [SampleProject.json](engine/unreal/LevelLayoutImporter/Resources/SampleProject.json).

1. **Prepare the project.** Set the role for each color in the **Color key**. In **Levels**, set the elevation and wall height. Defaults are 5 m between floors and 4 m walls. Place doors on walls and stair icons at the center of each flight. Press `R` to turn the selected icon. Choose **Save JSON** on the drawing canvas.
2. **Install the plugin.** Copy the entire `engine/unreal/LevelLayoutImporter` folder into your UE project's `Plugins/` directory. On Windows, build the plugin with the Visual Studio 2022 “Game development with C++” workload. Check **Edit → Plugins** to confirm it is enabled.
3. **Build the whitebox.** Open the target level, select **Tools → Level Layout → Import Level Layout...**, pick the JSON file, adjust the options and click **Import**. Reimporting the same project replaces its previous output. One `Ctrl+Z` undoes the import.

![A whitebox generated from the sample project in Unreal Engine](docs/images/ue-whitebox.jpg)

<details>
<summary>Import menu, object mapping, stairs and console commands</summary>

![Import Level Layout in the UE Tools menu](docs/images/ue-tools-menu.jpg)

| Map element | UE result |
| --- | --- |
| Walls and floors | Merged wall cells and slabs with the top face at the floor elevation |
| Water and hazards | Lowered slabs with PhysicsVolume or PainCausingVolume |
| Filled circles, triangles and polygons | Extruded static meshes |
| Doors and locked doors | Doorways measuring 2 × 3 m by default |
| Stairs up or down | Straight flight and stairwell in the upper floor. Allow 7.5 m of run for a 5 m rise. |
| Spawn and camera | PlayerStart and CameraActor |
| Other icons and notes | Labeled placeholders or custom Blueprints, plus flat text |

![Web project with engine settings](docs/images/web-sample-en.png)
![Stairs and upper-floor opening](docs/images/ue-stairs.jpg)

Adjust defaults under **Project Settings → Plugins → Level Layout Importer**. Walls and floors use Blockout Box when Blockout Tools is enabled and the engine Cube otherwise.

The Output Log's Cmd box also accepts these commands. Keep spaces out of paths. The second command removes the objects generated for the named project.

```text
LevelLayout.Import D:/Levels/Level1.json
LevelLayout.Remove Level1
```

The [Python prototype](engine/unreal/prototype) handles basic imports without doors or stairs. The [plugin guide](engine/unreal/LevelLayoutImporter/README.md) covers Blueprint integration and testing in Chinese.

</details>

## Local development

Use Node.js 18+ and npm. Install dependencies and start Vite in the repository root.

```bash
npm ci
npm run dev
```

Open the URL shown in the terminal. Before committing application changes, run the tests and build the offline editor.

```bash
npm test
npm run build:single
```

`npm run build:single` runs the type check and production build, then generates `release/level-layout-designer.html`. Commit the updated offline file alongside application changes. Pushing to `main` triggers GitHub Pages deployment.

The editor uses TypeScript and Canvas 2D. Start with [src/main.ts](src/main.ts) for drawing, [src/analysis](src/analysis) for simulations and reports, and the [project format guide](docs/project-file-format.md) for saved data.

## License

[MIT License](LICENSE)
