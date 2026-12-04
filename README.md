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

Open **04 · WFC → Explore options** for solved full-box assemblies. The **V2 / V3 / V4 options** group adds six grounded 3 × 9 × 3 arrays at a 500 mm voxel size. Dimensions are width × height × depth. **Horizontal WFC** has grounded options for 9 × 3 × 3 and 18 × 3 × 3. **Lay this tower down** rotates the selected tower and its recorded sequence onto its side. **By valency** uses pastel cyan for V2, lavender for V3 and amber for V4. The WFC and storyboard defaults use the same axonometric camera and Orthogonal ×3 Fine preset: 50 mm hub half-width, 52 mm port half-width, two arm segments, and flush open ports. Seed Compare uses clay previews at a common 500 mm visual voxel scale while keeping the saved dimensions for analysis and model export. **Watch full sequence** opens tile construction, recorded collapse, the exploded kit, assembly, welded geometry, a structural response and comparable variants. Use its video buttons to download the whole sequence or the current chapter.

**Stiffest Seed 7 variant** compares changes to the junctions of saved Seed Compare rank #7. Each variant keeps the original cells, rotations, 500 mm voxel size and face ports. We compare peak movement under self-weight and a 10 N side load on each axis, including transient pushes. Tall structural previews can use a labelled static load ramp.

**Seed 7.1** adds one V3 brace in the front bay of Original Seed 7. Three free neighbouring ports turn toward the brace, and the existing placements and 500 mm voxel size are retained. The selection opens its own **Watch full sequence**, with the brace shown first in tile generation and fitted last in the placement replay. Rebuild the comparison with `node scripts/reinforce-seed-seven.mjs`.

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

