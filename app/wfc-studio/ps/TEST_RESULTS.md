# PS system 4 — directional correction: actual test results

Completed 2026-11-16T19:17:55.807Z. All listed checks PASS.

## Directional contract

1746 ordered pair/direction cases across A/B/C/D verify reciprocal compatibility, primary ports, rotated axes and source profiles. All requested valid/rejected examples pass in both directions. Changed/offset connection profiles are rejected even on the same tile type and axis.

Forced wrong-axis assignments (blue above a junction; green beside one) contradict and backtrack to Unsatisfiable rather than being deleted or artificially connected. Cube panels stay closed for these invalid fixtures, and graph/mesh assembly rejects them. Two touching parallel blue sleeves on inactive sides remain separate: 16 canonical vertices, no seam, disconnected physical graph rejected.

20 actual connected WFC/graph examples pass across four families and thin, regular, rectangular and inverted masks. There are zero invalid internal faces, and graph seam counts equal verified face counts. Original central starting logic is preserved.

All 64 cube opening masks still retain exactly 8 original corners and 12 original cube edges. Legacy A/B/C catalogues (excluding the added connection-table metadata), compatibility matrices and 18 complete seeded WFC snapshot/validation regressions match original PS system 3. Source mesh refinement does not change structural topology.

## Preserved physics

Eight physics/view/stack/style modules match PS system 3 byte-for-byte; see source-audit.json. Only the existing active-cell mask argument was added at canonical-mesh call sites in output/controller code. Support classification, manual overrides, inserted-particle freedom, tension forces, damping, residual/motion/reaction/moment checks and flipping are unchanged.

| Actual run | DR cycles | Max undamped residual (N) | Result |
|---|---:|---:|---|
| A | 12137 | 9.844653e-4 | Equilibrium / compression PASS |
| B | 78299 | 1.003227e-4 | Equilibrium / compression PASS |
| C | 63459 | 2.125396e-4 | Equilibrium / compression PASS |
| chain | 1006 | 5.789237e-5 | Equilibrium / compression PASS |
| MagicCube | 32290 | 4.215391e-4 | Equilibrium / compression PASS |
| MagicMultilayer | 273546 | 2.330446e-5 | Equilibrium / compression PASS |
| PS4-chain | 1006 | 5.789237e-5 | Equilibrium / compression PASS |

Each successful run satisfies 60 consecutive acceptance steps. Cube tests use explicitly chosen manual top supports, not hidden automatic anchors. Original static tests fail without movement; separate relaxed tests pass. Compression testing retains the original compression-only mapped-prestrain law; it does not verify a shell, buckling or strength. Unsupported, iteration-limit and wrong-load failures remain honest.

## Browser verification

39 full workflow checks pass again: four families, actual worker WFC, valid Z seams, graph conversion, manual supports, Run/Pause/Step/Reset, free inserted particles, actual convergence, static tests, flipping, JSON and source/stage OBJ reimport, viewport JPEG, manual-stop recording and video playback/resource release.

12 directional/debug browser checks pass: real generated matching faces, correct cube panels, visible direction arrows and green face outlines, red highlighting of a deliberately invalid fixture, a decodable debug JPEG, graph seam counts, and no graph/support/simulation reset when toggling debug. The invalid fixture is explicitly labelled and is not an app-generated result.

Actual seeded blue–blue and green–green continuation and layer visibility/JPEG checks pass again in the browser. Results: verification/connection-test-results.json, browser-direction-results.json, ps4-test-results.json, legacy-test-results.json, browser-test-results.json and browser-continuation-results.json. Visual evidence includes direction-debug-viewport.jpg and invalid-face-debug.png.

PS system 3: 40 root files remain unchanged by recorded SHA-256. All 20 inherited reference presets still require revalidation; no new preset-wide or maximum-grid convergence guarantee is made.

Final installed-app smoke test: http://127.0.0.1:8796/index.html?v=directional-fix opened successfully. Magic Cube 3x3x3 seed 2 completed with 4 verified shared faces, 0 invalid faces and 0 unresolved cells. Final UI screenshot: verification/direction-fix-app.jpg.
