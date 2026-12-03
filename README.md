# Final Workshop WFC

A standalone app for generating and editing voxel line tiles, assembling them with WFC, replacing lines with modelled geometry, and comparing approximate gravity responses.

## Launch

### Windows (no installation required in portable ZIP)
1. Extract the ZIP folder.
2. Double-click `Launch_WFC.bat` (uses the bundled `runtime\node.exe` if present, or system Node.js 20+).
3. Your browser opens **http://127.0.0.1:5174/** automatically. Keep the launcher window open while using the app.

### macOS / Linux
Install Node.js 20 or later, then double-click `Launch_WFC_Mac.command` (macOS) or run:

```sh
cd wfc-form-finder
node app/curve-studio/serve.mjs --open
```

If port 5174 is already in use, stop the other local WFC server first.

## Bundled saved seeds & setups

Saved seeds (`app/curve-studio/saved-seeds.json`), saved WFC setups (`app/curve-studio/saved-setups.json`), and workspace settings (`app/curve-studio/.wfc-shared-config.json`) travel inside this folder and load automatically when opened on another device:

- Open **07 · Seed compare** or **08 · Render & video** to browse all preloaded saved seeds.
- Click **Open in WFC** on any saved seed card, solo inspector, or Render Studio toolbar to load that exact model into **04 · WFC**.
- Any new seeds you save or edit automatically sync back to `app/curve-studio/saved-seeds.json`.

## Workflow

1. **Generated tiles:** explore 9,696 layouts with valencies 2–4.
2. **Shortlisted tiles:** compare angular spacing and choose original, expanded or connectivity selections. Original tiles remain available.
3. **Create tile:** draw or move line endpoints and save custom tiles.
4. **WFC:** choose an optional tile pool, voxel size, grid, shape, connection angles, hierarchy and seed. Generate multiple distinct outcomes, inspect tile usage, or generate and rank their gravity responses in one click.
5. **Tile design:** open the selected WFC outcome, build its MultiPipe SubD or Simple Mesh modules, and generate again with the same WFC settings and solver as tab 04.
6. **Gravity & wobble:** test the centrelines with the original SubD shown faintly. Shortlist a seed for comparison directly from this tab.
7. **Seed compare:** compare shortlisted seeds and their modules.
8. **Render & video:** revisit and present saved outcomes.
9. **How it works:** inspect the construction, shortlisting and solver rules.

Use **Save WFC file** to export the exact setup and outcomes as JSON.

## WFC exploration

Open **04 · WFC → Explore options** to inspect three saved assemblies per style and scale group. Floral, Random, and More options all use only V3 and V4 tiles, with a majority of V4. Grid dimensions are shown as width × depth × height. Each voxel is 500 mm. Use **By layer** for a single colour per level or **By layer + tile variation** to distinguish modules while retaining the layer colour. All exploration options occupy their full voxel box. The Floral groups use V4 across the base and favour petal-shaped V3/V4 paths on selected layers. Voxel boxes stay visible during collapse playback. Collapse playback replays the recorded WFC steps for each option, including cell changes during backtracking. The same exploration outcomes appear in the Tile Design outcome picker, where they retain their exact solved placements. In Explore, Match Tile Design uses the same module geometry settings.

Regenerate the bundled exploration library with `node scripts/generate-workshop-exploration.mjs`.

## Structural model

Gravity uses an approximate linear 3D beam model with welded rigid joints and restrained feet. It includes self-weight, axial/bending/torsional response and damped motion. The ranking selects the lowest simulated movement among the candidates under the same parameters. It does not establish load capacity or freestanding safety and does not simulate the imported solid geometry, buckling, yielding, ground contact or unanchored toppling.

## Checks

```sh
node tests/frame-physics.test.mjs
```

The analytic regression checks beam deflection, self-weight shortening, transient settling and an unsupported mechanism.

## Source

`app/curve-studio` contains the unified workspace and local server. `app/wfc-studio` contains the assembly, final-module and gravity viewports, workers and bundled rendering dependencies. The app does not require the older Seamform or WFC-Generation repositories to run.

Bundled third-party dependencies retain their own licence notices.

