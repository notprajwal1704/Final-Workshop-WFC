# WFC Form Finder

A browser-based tool for exploring and creating voxel centreline tiles.

Run `node serve.mjs` from this folder and open http://127.0.0.1:5173/. No installation or build step is required. The server also serves the WFC viewport from the sibling `WFC-Generation/app/wfc-studio` folder; port 8002 is no longer needed for this workflow.

- Generated tiles: browse 9,696 layouts across valencies 2, 3 and 4.
- Shortlisted tiles: inspect the 46 layouts with the best angular-spacing scores, alongside custom tiles you explicitly add.
- Create tile: draw between five allowed points on each of the six voxel faces and the voxel centre, then choose a valency and shortlist placement.
- Inspect layouts in 3D, orbit and zoom, or run the current output set with playback controls.
- Switch between light and dark modes.
- Export lines as DXF or CSV in millimetres. Download or import your custom tile library as JSON.

Custom tiles, drafts and theme preferences are saved locally in the browser. Download the custom library to keep a portable copy. Existing browser storage keys are retained for compatibility with earlier versions.

Angular spacing is a geometric selection criterion, not a structural force calculation.

Step 4 assembles the current shortlist with matching face endpoints. It includes tile usage counts, shared voxel sizing, and an optional height hierarchy (default bands: V4 base, V3 middle, V2 top). The bands split the grid layers into thirds and permit empty cells. These are geometric constraints, not load-capacity verification.

Generation display supports live collapse, animation speed, pause/resume, and voxel boundaries. The connection rules viewport shows a selected tile and a compatible neighbour with measured joint angles. The default joint range is 120–180 degrees on all six faces; void cells remain available without allowing unmatched interior endpoints.

WFC selects a subset of available tiles; no layout is mandatory. Rotation grouping is on by default and collapses equivalent centreline geometry under the 24 cube rotations (without mirroring). All originals remain in the library, and grouping can be switched off. Timed-out searches retry other seeds and may prefer empty cells, without relaxing endpoint, angle, hierarchy or support constraints. The solver report distinguishes search limits, incompatible rules and failed support checks.

Ground only can cap closed side/top endpoints (orange markers); the ground remains the open/support boundary. Caps do not count as load supports, and interior endpoints/angles remain strict. Choose 1–64 valid outcomes. The WFC batch accepts only solved, support-compliant outcomes and filters global rotations/reflections and, by default, highly symmetric patterns. Attempts are bounded and cancellable; impossible rules are explained instead of represented as valid outcomes.

Pyramid and Dome use the current voxel size and grid rather than replacing them. The configured example is 500 mm voxels in a 3 × 3 × 6 grid (1.5 × 1.5 × 3 m). Pyramid tapering supports odd small footprints such as 3 × 3. Shape boundaries can be capped, and preset results must occupy every active layer. The Assembly shape control is shared with the viewport preset buttons.

05 Final modules copies the selected solved WFC layout without regeneration. Direct Rhino .3dm mesh, OBJ, STL and embedded GLB/glTF models can replace each used tile type. Source origin and fixed voxel reference are preserved. Register model connector centres before applying; only matching local rotations are accepted. Lines can remain overlaid, unassigned types remain lines, and applied solids export as OBJ in metres. Save/load a Final modules JSON project to retain mesh assignments. Native SubD/Brep objects need a mesh representation. How it works is now tab 06. Boundary-only height hierarchy leaves interior cells free to use V2, V3 or V4 while all connection rules remain enforced.

Every tile must connect to the base is enabled by default: occupied bottom cells need a downward endpoint and all occupied cells must have a matched line path to ground. Connection rules and the available tile palette have independent visibility toggles. The tile palette starts visible; the rules viewport starts hidden.

Final modules supports immediate replacement in the original fixed voxel frame. The Generated outcomes sub-tab compares four forms at a time using the same uploaded tile assignments and each form’s original placements and rotations. Final project JSON retains the full batch and assignments. Advanced connector registration is optional when the model already follows the template.

Selecting an Assembly shape starts generation immediately, matching the Pyramid Tower and Dome viewport buttons.

Branching tower keeps the full box envelope, at least min(3, X×Z) occupied cells in every layer, and (for height >= 3 layers) an upper-half V3/V4 junction below the top. It preserves endpoint, angle, hierarchy and grounding rules. Enable compatible junction tiles in that region.

Branching tower additionally validates the actual matched-join graph above the base third: at least two degree-three junctions, two lateral joins, and a loop containing a vertical edge. Separate stems and exterior caps cannot satisfy this check. Other shape presets retain their existing topology rules.

With base connectivity enabled, at least one continuous same-column path must cross layers 1→2→3 (or all layers for a shorter grid). It starts with a ground endpoint and uses matched vertical face endpoints and the configured joint angles. Sideways detours cannot satisfy this foundation-column rule.

Edit lines beside a WFC palette tile opens a copy in tab 03. Move line endpoints supports dragging onto marked points, click-to-place for a selected line endpoint, explicit snap-point selection and Undo move. Coordinates use the current voxel size. Save & add to shortlist makes the edit available to WFC; regenerate to apply it. Originals are retained.

Pending WFC tile/rule changes retain the previous assembly and outcomes with a clear Generate-to-apply status. Returning from the tile editor starts generation when the catalogue/config changed. Opening WFC exits endpoint move mode.

Avoid mirrored / repetitive branch patterns also varies search weights to discourage matching parallel stems and two-layer repetition. Accepted outcomes reject four-cell ABAB vertical-path stacks above the base third, comparing vertical connection geometry even when side branches or valency differ. This retains strict joins, foundation continuity and any requested branching topology. Boundary-only hierarchy gives interiors additional orientation and valency freedom.

07 Gravity & wobble analyses the selected WFC centreline network as a linear 3D Euler–Bernoulli frame: six degrees of freedom per welded node, circular solid sections, axial/bending/torsional stiffness, lumped mass and nodal self-weight. Static solves use scaled Cholesky for dynamic-size models; Newmark average acceleration (beta=1/4, gamma=1/2, dt=1/60 s) with Rayleigh damping drives playback. A 0.25 s height-weighted lateral pulse tests movement. Material, radius, fixed/pinned restrained supports and display amplification are adjustable. Actual millimetre displacements are reported. Large motion above 5% height stops playback. This model excludes imported mesh properties, buckling, yielding, ground contact and unanchored toppling; it does not establish structural safety. Dynamic previews are limited to 1,800 free DOFs. Analytic cantilever/self-weight, transient settling, a pinned mechanism and generated assemblies are regression-tested in exports/verify-frame-physics.mjs and exports/verify-gravity-transient.mjs.


Link stems in middle and upper layers uses the existing diagonal tiles only. It selects Branching tower and base-only valency hierarchy: the lower third follows the base valency; higher cells may use V2/V3/V4. Accepted outcomes must have actual matched lateral edges in both the middle and upper thirds, in addition to existing upper junction, reconnecting-loop and foundation requirements. T/cross helper tiles remain removed.

Seed & saved setups: Use selected seed & lock fixes the generation starting seed; selecting an outcome no longer changes the locked seed. Repeat generation still depends on an identical tile pool/rules and bounded search timing. Named setups are stored in IndexedDB per browser. Save in browser or Download setup preserves settings, allowed/excluded tile geometries, all solved outcome placements and selected outcome index. Load/import restores exact placements without generating. Typed arrays are converted to arrays in portable JSON and validated on restore. Final module mesh assignments remain in the separate Final modules project.

The tile inspector has a V4 tetrahedron toggle. It connects the actual four distinct centre-branch endpoints with six purple edges and translucent triangular faces, labels vertices, and reports all six measured junction angles against the ideal 109.47 degrees. Non-V4 previews show a selection hint; coplanar custom designs are explicitly identified as degenerate rather than called a 3D tetrahedron.

Expanded shortlist is now the default: original 46 top-scoring tied layouts plus 14 extra rotation-distinct representatives chosen by descending angular spacing score. Totals: 60 layouts (32 V2, 16 V3, 12 V4), grouped into 18 unique shapes (4 V2, 5 V3, 9 V4). Tab 02 offers Original/Expanded switching; WFC uses the same selection. New entries are labelled Additional shape. Exact saved WFC setups retain their shortlist mode; older saves load the original mode. Custom libraries and all 9,696 generated layouts remain intact.

WFC valencies defaults to V3 + V4 only. V2 remains in all tile-library views but is disabled in the WFC palette and omitted from eligible solver modules. The selector can re-enable all three valencies. Height-band V2 options are disabled in V3/V4 mode, and prior V2 bands become V3. Save files retain this pool setting; older exact setups restore their original all-valency pool. The tile inspector now provides Why this V4? with six actual angles, score, rank among generated V4 layouts and original-versus-expanded selection rationale.

Connection compatibility shortlist adds four V3 representatives (layouts 828, 838, 1061, 2566) from the generated library. Candidates must have all three ports locally match existing V4 variants under 120–180° joints and at least one vertical-through orientation. After rotation deduplication, ranking prioritizes distinct V4 partners, through orientations, compatible orientation pairs, then angular spacing. Selected designs have nine V4 partner shapes and eight vertical-through rotations each. Totals: 64 layouts / 22 shapes (4 V2, 9 V3, 9 V4); WFC V3/V4-only offers 18 shapes. Original46 and Expanded60 remain selectable. See exports/select-connectivity-shortlist.mjs and exports/verify-connectivity-shortlist.mjs for reproducible selection and full-assembly checks. Unused tiles are optional, not proven incompatible.

Connect across sides, front/back and every layer requires at least one actual matched X join when nx>1, one Z join when nz>1, and one Y join across every adjacent layer pair. Shared endpoints connect reciprocal faces; capped exterior ends never count. Tile rotations and link positions remain seed-controlled; no individual V3/V4 tile is forced to have six branches. The sidebar reports X/Y/Z joins and connected layer gaps for each completed outcome. New random seed & run explicitly chooses a new seed and locks it for repeat runs.

Generate + gravity rank performs WFC generation, then tests every completed outcome in a worker using the same tab-07 beam parameters. Ranking compares the largest nodal displacement / height across static self-weight, gravity-plus-X/Z push loads, and separate 3-second Newmark transients with 0.25-second pushes beginning at t=1 s. Candidates with nonconverged solves or movement above 5% height are not ranked. The least-displacement candidate is selected in the WFC viewport and opened in Gravity & wobble with automatic playback and the full ranking. It does not change the seed lock or equate stiffness with freestanding structural safety. Changes to WFC settings or beam parameters during comparison prevent stale selection.

V3/V4 + occasional V2 mode re-enables V2 with weight 0.2, enforces no V2 in the base third, and caps V2 at max(1, floor(20% of placed count)). With available V2 on grids of at least eight cells, accepted outcomes include at least one. Enabling the mode selects V4 base-only hierarchy, preserving upper freedom for junctions. Colour coding is consistent: V2 teal, V3 purple, V4 amber in WFC and Gravity. Gravity has movement, actual valency and height-band colour modes with legends. Movement uses true nodal displacement and a shared comparison range; it does not measure stress or safety. Candidate ranking cards highlight lowest movement in green and invalid analyses in red. Beam metadata retains per-member valency/layer without altering stiffness.

Seed finder searches current outcomes first, then named IndexedDB saves by outcome seed; saved matches restore their exact placements. If absent, it runs the entered seed with current rules and reports whether that exact seed produced an accepted outcome. Save WFC file in the header and Save file (.json) in the seed panel export portable setup JSON. Desktop workflow tabs shrink to available width instead of pushing Gravity offscreen. Gravity navigation resets page scroll and triggers a resize for the embedded view. Verified tab access at 1280×800 and 1920×1080, current/saved seed lookup, file download and restoration of the mixed-valency setup.
