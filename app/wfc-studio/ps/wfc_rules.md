# PS system 4 — shared directional connection rules

The latest user request is authoritative. Colours, coordinate coincidence and occupied neighbours do not define a structural connection. connections.mjs is the single rule source used to build WFC compatibility/connection tables, resolve cube panels, validate completed pairs, weld structural seams, validate canonical export meshes and draw debug helpers.

* H (blue): canonical openings ±Y, or ±X after a Z quarter-turn. Never ±Z.
* V (green): primary openings ±Z; Z rotation keeps them vertical. Never a horizontal junction link.
* Junction–connector neighbours must supply opposite primary ports AND matching actual boundary profiles. Invalid directions are rejected in both orders during propagation, including optional Magic Cube faces. A cube does not accept a wrong-axis connector simply because that face could otherwise be closed.
* Matching H–H and V–V continue only through their opposite primary openings and matching source profiles. Blue–green never creates a primary connection. Closed inactive connector sides can be adjacent without a link; they do not become connected through touching corners, shared colour or boundary coincidence.
* Empty neighbours close optional cube faces. Exterior cube faces remain closed; valid connector runs may open at exterior boundaries. In stepped/custom/inverted stacks, inactive mask cells are exterior, not interior void endpoints.
* Completed WFC checks every internal neighbouring pair with the same face rule. Any failure enters contradiction/backtracking. No after-generation hiding, artificial edge or forced junction relocation is used.
* Every graph seam must be in the verified connection table. Coincident inactive sides are not welded. Global unique-edge valency is calculated after seam assembly; supports, manual overrides and free inserted particles are unchanged.

The optional Connection debug checkbox in WFC shows primary-direction arrows and green outlines at verified shared faces; invalid pairs show red face outlines/crosses and translucent red panels. Counts are displayed. Helpers refer to original tile coordinates, are hidden in relaxed/flipped network views, and are excluded from OBJ/graph export. They are visible in viewport JPEG and recording when enabled. The toggle does not change graph or simulation state.

## Retained aggregation implementation


The latest user request is authoritative. Apps and screenshots are source references, not extra instructions. This copies original PS system 3; no column-bottom restriction, forced bottom junction or post-generation removal from PS system 3 update is carried over.

A/B/C meshes, structural templates, profiles, compatibility and seeded WFC paths are retained. D Magic Cube uses 100 mm cubes and orthogonal four-panel sleeves. See magic-cube.mjs and tile-definitions.json for explicit definitions.

Keep Mulberry32 randomness, candidate bitsets, weighted Shannon entropy, six-neighbour arc propagation, decision frames/trail rollback and global seeded-network validation. Retain active masks, central/top/selected seed, regular/inverted/custom aligned layers, density/run/branch/symmetry preferences and strict mirror rules. As in PS system 3, junction neighbours require at least one connector between them.

Magic Cube has five states: junction, blue-Y, blue-X, green-Z, void. Its six potential junction ports are optional. Compatibility and actual connection are distinct relations. A connection requires an opposite primary port and matching four-edge square profile. Cube faces next to void, exterior, unresolved cells or inactive sleeve sides stay closed. Opening removes only a panel, never its perimeter or corners. Both placements resolve the same verified interface. Connectors still require continuation inside the active grid; only exterior sleeve ends can remain open.

Blue continues axially through matching blue, green through matching green. Differently oriented blue units cannot turn without a junction. Blue/green primary ports cannot connect; inactive sides may be adjacent without a connection. Legacy A/B/C continuation remains governed by their original profiles.

For the new optional-port catalogue only, state-space reachability propagates over (cell, candidate-state) pairs using actual connections. It prunes occupied states unable to reach the seed without inventing orientation changes. Entropy selection prefers the unresolved frontier of the fixed seed component; seeded weights favour joining candidates alongside the inherited composition preferences. Complete solutions must have one connected network and verified Z links. A/B/C retain their original code path and random sequence. No tiles are deleted, moved or hidden after collapse.

Rendering and OBJ resolve an independent 6-bit face mask per placed junction. Structural extraction always uses 8 cube corners / 12 edges. Weld four matching interface corners only at verified connections; never merge incidental closed-side coincidences. Deduplicate before global degree calculation; mesh triangulation never adds physical nodes.
