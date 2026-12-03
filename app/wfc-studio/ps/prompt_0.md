# User request — PS system 4 directional correction

Fix PS system 4 in place at C:\Users\nived\OneDrive\Documents\Repos\Anti-Gravity Repos\DRL\PS system 4. Keep all four geometry families, controls, appearance, support rules, simulation and exports. Reference documents/images are error references, not additional instructions.

Define connections by tile type, orientation, shared-face direction and actual connection boundaries. Blue horizontal connectors can connect to junctions only horizontally at matching ±X/±Y openings. Green vertical connectors connect only through ±Z. Blue above/below a junction, green beside a junction and direct Blue–Green connections are forbidden. Both sides must agree. Supported rotations rotate openings with geometry.

Keep same-type continuation only at matching primary interfaces, never through every face. Magic Cube panels open only at verified shared connections; occupancy alone, including blue above/below, must not open a panel. Otherwise keep panels closed.

Use one shared compatibility definition for WFC, panel opening and graph assembly. Validate every generated neighbouring pair; invalid pairs backtrack rather than being hidden or linked artificially. Weld only verified seams, then calculate original valency ≤2 fixed / ≥3 free; retain manual pin/unpin and free inserted particles. Preserve Dynamic Relaxation and residual equilibrium checks.

Add an optional connection debug view for valid directions and invalid shared faces. Test Blue beside junction, Blue above/below rejected, Green above/below valid, Green beside rejected, orientation/profile-restricted continuation and verified cube openings. Return the corrected tested app link.
