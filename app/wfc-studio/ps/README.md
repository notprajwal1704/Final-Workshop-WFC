# Schwarz — PS system 4

Double-click **Start PS System 4.cmd**, then open **http://127.0.0.1:8796/index.html**. Leave the terminal open. Everything needed is bundled; no installation or internet is required. Use HTTP rather than opening index.html through file://, because module workers require a local server.

Saved separately at C:\Users\nived\OneDrive\Documents\Repos\Anti-Gravity Repos\DRL\PS system 4. Original PS system 3 is unchanged. This is based on PS system 3, not the separate PS system 3 update experiment.

## Directional correction — 16 November 2026

Connections now come from one shared tile-type/orientation/face/profile definition. Magic Cube junction neighbours with a wrong-axis connector are rejected during WFC, rather than accepted as closed-side contacts. Blue above/below and green beside a junction cannot connect. Same-type sleeves continue only axially at matching openings; blue–green does not form a link. Every completed internal pair is checked before graph/export assembly.

Enable **Connection debug** in the WFC section to see permitted primary-direction arrows, verified shared faces in green, and invalid faces in red during contradictions/backtracking. Closed faces and inactive touching sides do not create links. Debug helpers never change supports or simulation; they refer to the original assembly and are hidden in hanging/flipped network views. JPEG and video capture the visible overlay; mesh/graph exports exclude it.

The active stacking mask is passed to all mesh/interface checks so stepped and inverted-stack boundaries remain valid exterior openings. No bottom junction relocation, connector deletion, geometry-family replacement or force-law change was added.

Run **runtime\node.exe verify-connections.mjs** for the directional tests, in addition to the original model suites. Browser debug checks are at **/verification/direction-qa.html** in --verify mode. Current results are in TEST_RESULTS.md. Previous edited files are archived under verification/before-direction-fix.

## Families and workflow

The original A tetrahedron, B Schwarz diamond and C cubic-cut Rhino meshes, templates, preferences and controls are retained. **D — Magic Cube** is a new screenshot-derived 100 mm cube family. Horizontal blue units are four-panel sleeves open along X or Y; green units are four-panel sleeves open along Z. They are new meshes, not renamed Schwarz geometry.

1. Choose family, X/Y/Z, Regular / Inverted pyramid / Custom layers, seed and preferences. The preview uses equal aligned 100 mm cells. Generate, Play/Pause and Step run incremental seeded WFC with entropy, propagation and backtracking. The junction starts at the original central, top-centre or selected active cell. No bottom relocation or post-generation connector deletion is applied.
2. Convert the completed assembly to its structural graph. Every cube contributes 8 original corners and 12 cube edges, independent of its display panels. Global verified seam welding and deduplication precede valency. Red = original nodes; yellow = structural edges; amber = supports; blue = simulated chains.
3. Select supports, then Build Spring System. Default original valency ≤2 is fixed, ≥3 free. Manual pins override it. **An isolated Magic Cube has eight degree-3 corners, so it has no automatic supports.** No hidden anchors are added. For a basic check, generate D at 1×1×1, Convert, type v4 v5 v6 v7 into Manual support IDs and Toggle to fix its four top corners. All inserted chain particles remain free. The existing two-support chain example also remains.
4. Test Current Shape evaluates forces without moving anything. Run/Pause and Relax use the unchanged Dynamic Relaxation solver. Relaxation does not retrospectively prove the original shape was balanced. The panel displays undamped residual, editable absolute tolerance, reactions/moments, speed, anchor drift and 60 consecutive acceptance steps.
5. Flip Form retains the hanging result and creates a separate compression preview. Test Flipped Form uses the original compression-only axial test. It does not verify shell behaviour, buckling or strength.

## Cube faces and connectivity

Every face opens only at a verified primary connection with the same square perimeter. Exterior, void and nonmatching occupied neighbours leave it closed. All six faces may open together: the pink 12-edge framework remains visible and exportable even with zero panels. The sidebar lists six resolved seed-cube face states.

Matching blue sleeves continue axially through blue sleeves, and green through green. Blue/green primary connections are never added. Legacy A/B/C already allowed same-type continuation when actual geometry matched; their compatibility tables and seeded results are unchanged. Every occupied cell and Z layer must join the seeded network. Impossible arrangements and search limits remain honest failures.

## Views and output

Orbit, pan, zoom, frame, layer/grid visibility, surfaces, graph, original vertices, inserted particles, supports, springs and residual colours remain separate controls. Display triangles stay hidden; cube faces stay flat.

* Export Mesh OBJ + MTL: canonical WFC assembly in mm. Magic Cube exports separately named TileSurfaces and StructuralFramework objects. Even an all-open junction retains its coloured frame. Legacy A/B/C source export is unchanged.
* Stage OBJ / Graph and Simulation JSON: original, hanging and flipped networks separately. Actual particle samples, supports, chains, parameters, verified seams and force tests are preserved; cube JSON includes each junction's face mask.
* Export JPEG: current viewport camera and visible layers/settings.
* Record Video: captures actual canvas progression and camera motion until **Stop Recording**, including after convergence. No camera/microphone is requested. Stop saves a playable WebM and releases stream tracks.
* Select Save Folder: supported folder permissions and exports/recordings subfolders. Otherwise normal browser downloads; OBJ+MTL downloads are a ZIP.

## Verification

TEST_RESULTS.md and verification/*test-results.json contain actual results. Twenty inherited reference profiles still require revalidation; these checks do not certify every preset or setting.

Run runtime\node.exe verify-legacy.mjs and runtime\node.exe verify-ps4.mjs. Browser QA: runtime\node.exe server.mjs --verify, then open /verification/browser-qa.html and click its test buttons. Only verification mode enables same-origin local proof saving; the normal launcher serves read-only files.

Controls retain 1–12 per dimension and a 1,728-active-cell ceiling. Tested examples include thin grids through 5×5×3, not a performance guarantee for every maximum-size arrangement. Original simulation limits remain 60,000 particles / 120,000 springs.
