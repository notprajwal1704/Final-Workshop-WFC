/**
 * wfc-cells-app.js
 * Master Application Coordinator for WFC Cellular Morphogenesis Lab
 * Manages Voronoi, Triangular, and Cubic Lattice Growth, UI, Simulation, and Exports
 */

import {
    generateVoronoiLattice,
    generateTriangularLattice,
    generateCubicLattice,
    DEFAULT_CELLULAR_MODULES,
    MODULE_COMPATIBILITY,
    CellularWFCSolver
} from './wfc-cellular-engine.js';
import { WFCCellularViewer } from './wfc-cells-view.js';

// DOM Helper
const $ = id => document.getElementById(id);
const all = sel => [...document.querySelectorAll(sel)];

export class WFCCellularApp {
    constructor() {
        // App State
        this.latticeType = 'voronoi'; // 'voronoi' | 'triangular' | 'cube'
        this.voronoiSubtype = 'organic'; // 'organic' | 'kelvin' | 'columnar'
        this.triangularSubtype = 'prism'; // 'prism' | 'octet'
        this.seed = 42;
        this.playing = false;
        this.playTimer = null;
        this.simSpeed = 12; // steps per second
        this.growthMode = 'frontier'; // 'frontier' | 'entropy'
        this.pickingOrigin = false;

        // Custom module weights
        this.modules = JSON.parse(JSON.stringify(DEFAULT_CELLULAR_MODULES));
        this.compatibility = JSON.parse(JSON.stringify(MODULE_COMPATIBILITY));

        // Lattice & Solver instances
        this.lattice = null;
        this.solver = null;
        this.selectedCellId = null;

        // Init 3D Viewport
        const viewportContainer = $('viewport-canvas-container');
        this.viewer = new WFCCellularViewer(viewportContainer, {
            onCellClick: (cellId) => this.handleCellClick(cellId),
            onCellHover: (cellId) => this.handleCellHover(cellId)
        });

        // Initialize UI & Event Listeners
        this.initUI();

        // Load Default Preset: Organic Voronoi Cellular Foam
        this.loadLattice('voronoi');
    }

    initUI() {
        // Lattice Typology Buttons
        all('[data-lattice]').forEach(btn => {
            btn.addEventListener('click', () => {
                all('[data-lattice]').forEach(b => b.classList.remove('active'));
                btn.classList.add('active');
                this.loadLattice(btn.dataset.lattice);
            });
        });

        // Voronoi Subtype selector
        $('sel-voronoi-type')?.addEventListener('change', (e) => {
            this.voronoiSubtype = e.target.value;
            this.rebuildLattice();
        });

        // Triangular Subtype selector
        $('sel-tri-type')?.addEventListener('change', (e) => {
            this.triangularSubtype = e.target.value;
            this.rebuildLattice();
        });

        // Parameters change
        ['inp-voronoi-count', 'inp-voronoi-relax', 'inp-tri-rows', 'inp-tri-cols', 'inp-tri-layers', 'inp-cube-nx', 'inp-cube-ny', 'inp-cube-nz'].forEach(id => {
            $(id)?.addEventListener('input', () => this.rebuildLattice());
        });

        // Exploded View Slider
        $('slider-exploded')?.addEventListener('input', (e) => {
            const val = parseFloat(e.target.value);
            $('val-exploded').textContent = `${Math.round(val * 100)}%`;
            this.viewer.applyExplodedView(val);
        });

        // Simulation Controls
        $('btn-play')?.addEventListener('click', () => this.togglePlay());
        $('btn-step')?.addEventListener('click', () => this.step());
        $('btn-reset')?.addEventListener('click', () => this.resetSimulation());
        $('btn-solve-all')?.addEventListener('click', () => this.solveAll());
        $('btn-new-seed')?.addEventListener('click', () => this.randomizeSeed());

        // Speed Slider
        $('slider-speed')?.addEventListener('input', (e) => {
            this.simSpeed = parseInt(e.target.value, 10);
            $('val-speed').textContent = `${this.simSpeed} steps/s`;
            if (this.playing) {
                this.stopPlay();
                this.startPlay();
            }
        });

        // Growth Mode Radio / Buttons
        $('sel-growth-mode')?.addEventListener('change', (e) => {
            this.growthMode = e.target.value;
            if (this.solver) {
                this.solver.growthMode = this.growthMode;
            }
        });

        // Pick Seed Origin Button
        $('btn-pick-seed')?.addEventListener('click', () => {
            this.pickingOrigin = !this.pickingOrigin;
            $('btn-pick-seed').classList.toggle('active', this.pickingOrigin);
            $('btn-pick-seed').textContent = this.pickingOrigin ? '🎯 Click a Cell in 3D...' : '🎯 Pick Growth Seed in 3D';
        });

        // Viewport Display Toggles
        $('toggle-wireframe')?.addEventListener('change', (e) => {
            this.viewer.showWireframes = e.target.checked;
            this.viewer.cellMeshes.forEach(b => b.wireMesh.visible = e.target.checked);
        });
        $('toggle-outer-shells')?.addEventListener('change', (e) => {
            this.viewer.showOuterShells = e.target.checked;
            this.viewer.updateStates();
        });
        $('toggle-internals')?.addEventListener('change', (e) => {
            this.viewer.showInternals = e.target.checked;
            this.viewer.cellMeshes.forEach(b => b.internalContainer.visible = e.target.checked);
        });
        $('toggle-sockets')?.addEventListener('change', (e) => {
            this.viewer.showSockets = e.target.checked;
            this.viewer.portsGroup.visible = e.target.checked;
        });
        $('toggle-dark-mode')?.addEventListener('change', (e) => {
            this.viewer.setTheme(e.target.checked);
        });

        // Camera Views
        all('[data-view]').forEach(btn => {
            btn.addEventListener('click', () => {
                all('[data-view]').forEach(b => b.classList.remove('active'));
                btn.classList.add('active');
                this.viewer.setView(btn.dataset.view);
            });
        });
        $('btn-fit-view')?.addEventListener('click', () => this.viewer.fitView());

        // Quick Presets
        all('[data-preset]').forEach(btn => {
            btn.addEventListener('click', () => {
                this.applyPreset(btn.dataset.preset);
            });
        });

        // Cell Inspector Actions
        $('btn-inspect-seed')?.addEventListener('click', () => {
            if (this.selectedCellId !== null && this.solver) {
                this.solver.setGrowthOrigin(this.selectedCellId);
                this.viewer.updateStates();
                this.updateMetrics();
                this.updateInspector(this.selectedCellId);
            }
        });

        $('sel-pin-module')?.addEventListener('change', (e) => {
            const modId = e.target.value;
            if (this.selectedCellId !== null && modId && this.solver) {
                this.solver.collapseCell(this.selectedCellId, modId);
                this.viewer.updateStates();
                this.updateMetrics();
                this.updateInspector(this.selectedCellId);
            }
        });

        // Module Weight Sliders
        this.modules.forEach(m => {
            const slider = $(`slider-weight-${m.id}`);
            if (slider) {
                slider.addEventListener('input', (e) => {
                    m.weight = parseFloat(e.target.value);
                    $(`val-weight-${m.id}`).textContent = m.weight.toFixed(1);
                });
            }
        });

        // Export Actions
        $('btn-export-obj')?.addEventListener('click', () => this.exportOBJ());
        $('btn-export-json')?.addEventListener('click', () => this.exportJSON());
    }

    loadLattice(type) {
        this.latticeType = type;

        // Show/hide relevant parameter panels
        $('panel-voronoi-params').hidden = (type !== 'voronoi');
        $('panel-tri-params').hidden = (type !== 'triangular');
        $('panel-cube-params').hidden = (type !== 'cube');

        this.rebuildLattice();
    }

    rebuildLattice() {
        this.stopPlay();

        if (this.latticeType === 'voronoi') {
            const cellCount = parseInt($('inp-voronoi-count')?.value || '32', 10);
            const relaxSteps = parseInt($('inp-voronoi-relax')?.value || '3', 10);
            this.lattice = generateVoronoiLattice({
                cellCount,
                distribution: this.voronoiSubtype,
                relaxationSteps: relaxSteps,
                seed: this.seed
            });
        } else if (this.latticeType === 'triangular') {
            const rows = parseInt($('inp-tri-rows')?.value || '4', 10);
            const cols = parseInt($('inp-tri-cols')?.value || '5', 10);
            const layers = parseInt($('inp-tri-layers')?.value || '3', 10);
            this.lattice = generateTriangularLattice({
                rows,
                cols,
                layers,
                latticeSubtype: this.triangularSubtype
            });
        } else {
            const nx = parseInt($('inp-cube-nx')?.value || '4', 10);
            const ny = parseInt($('inp-cube-ny')?.value || '3', 10);
            const nz = parseInt($('inp-cube-nz')?.value || '4', 10);
            this.lattice = generateCubicLattice({ nx, ny, nz });
        }

        // Initialize Generalized Graph WFC Solver
        this.solver = new CellularWFCSolver({
            lattice: this.lattice,
            modules: this.modules,
            compatibility: this.compatibility,
            seed: this.seed,
            growthMode: this.growthMode
        });

        // Automatically seed center or lowest cell
        const originId = this.findBestOriginSeed();
        this.solver.setGrowthOrigin(originId, 'mod_hub');

        // Update 3D Viewer
        this.viewer.setLattice(this.lattice, this.solver);
        this.viewer.fitView();

        // Update UI info
        this.updateMetrics();
        this.updateInspector(originId);
    }

    findBestOriginSeed() {
        if (!this.lattice || !this.lattice.cells.length) return 0;
        // Pick cell with lowest Y, closest to center
        let bestId = 0;
        let minY = Infinity;
        let minR = Infinity;

        this.lattice.cells.forEach(c => {
            const [x, y, z] = c.centroid;
            const r = Math.hypot(x, z);
            if (y < minY - 0.2) {
                minY = y;
                minR = r;
                bestId = c.id;
            } else if (Math.abs(y - minY) <= 0.2 && r < minR) {
                minR = r;
                bestId = c.id;
            }
        });
        return bestId;
    }

    step() {
        if (!this.solver) return;
        const progressed = this.solver.step();
        this.viewer.updateStates();
        this.updateMetrics();
        if (this.selectedCellId !== null) {
            this.updateInspector(this.selectedCellId);
        }
        if (!progressed && this.playing) {
            this.stopPlay();
        }
    }

    togglePlay() {
        if (this.playing) {
            this.stopPlay();
        } else {
            this.startPlay();
        }
    }

    startPlay() {
        if (this.solver?.status === 'solved') {
            this.resetSimulation();
        }
        this.playing = true;
        $('btn-play').textContent = '⏸ Pause';
        $('btn-play').classList.add('playing');

        const interval = Math.max(16, Math.floor(1000 / this.simSpeed));
        this.playTimer = setInterval(() => {
            if (this.solver?.status === 'solved') {
                this.stopPlay();
            } else {
                this.step();
            }
        }, interval);
    }

    stopPlay() {
        this.playing = false;
        clearInterval(this.playTimer);
        this.playTimer = null;
        $('btn-play').textContent = '▶ Play';
        $('btn-play').classList.remove('playing');
    }

    resetSimulation() {
        this.stopPlay();
        this.solver.initStates();
        const originId = this.findBestOriginSeed();
        this.solver.setGrowthOrigin(originId, 'mod_hub');
        this.viewer.updateStates();
        this.updateMetrics();
        this.updateInspector(originId);
    }

    solveAll() {
        this.stopPlay();
        this.solver.solveAll();
        this.viewer.updateStates();
        this.updateMetrics();
        if (this.selectedCellId !== null) {
            this.updateInspector(this.selectedCellId);
        }
    }

    randomizeSeed() {
        this.seed = Math.floor(Math.random() * 100000);
        $('inp-seed').value = this.seed;
        this.rebuildLattice();
    }

    applyPreset(presetKey) {
        if (presetKey === 'voronoi_organic') {
            this.latticeType = 'voronoi';
            this.voronoiSubtype = 'organic';
            $('inp-voronoi-count').value = '38';
            $('inp-voronoi-relax').value = '4';
            $('sel-voronoi-type').value = 'organic';
        } else if (presetKey === 'voronoi_kelvin') {
            this.latticeType = 'voronoi';
            this.voronoiSubtype = 'kelvin';
            $('inp-voronoi-count').value = '32';
            $('sel-voronoi-type').value = 'kelvin';
        } else if (presetKey === 'tri_prisms') {
            this.latticeType = 'triangular';
            this.triangularSubtype = 'prism';
            $('inp-tri-rows').value = '4';
            $('inp-tri-cols').value = '5';
            $('inp-tri-layers').value = '3';
            $('sel-tri-type').value = 'prism';
        } else if (presetKey === 'tri_octet') {
            this.latticeType = 'triangular';
            this.triangularSubtype = 'octet';
            $('inp-tri-rows').value = '3';
            $('inp-tri-cols').value = '4';
            $('inp-tri-layers').value = '3';
            $('sel-tri-type').value = 'octet';
        } else if (presetKey === 'cube_grid') {
            this.latticeType = 'cube';
            $('inp-cube-nx').value = '4';
            $('inp-cube-ny').value = '3';
            $('inp-cube-nz').value = '4';
        }

        all('[data-lattice]').forEach(b => {
            b.classList.toggle('active', b.dataset.lattice === this.latticeType);
        });

        this.loadLattice(this.latticeType);
    }

    handleCellClick(cellId) {
        if (cellId === null) return;
        this.selectedCellId = cellId;

        if (this.pickingOrigin) {
            this.pickingOrigin = false;
            $('btn-pick-seed').classList.remove('active');
            $('btn-pick-seed').textContent = '🎯 Pick Growth Seed in 3D';
            this.solver.setGrowthOrigin(cellId, 'mod_hub');
            this.viewer.updateStates();
            this.updateMetrics();
        }

        this.updateInspector(cellId);
    }

    handleCellHover(cellId) {
        if (cellId !== null) {
            const cell = this.lattice.cells[cellId];
            const state = this.solver?.cellsState.get(cellId);
            const status = state?.collapsed ? state.chosenModule.replace('mod_', '').toUpperCase() : (state?.isFrontier ? 'FRONTIER' : 'SUPERPOSITION');
            $('lbl-hover-status').textContent = `Cell #${cellId} · ${cell.neighbors.length} Neighbors · ${status}`;
        } else {
            $('lbl-hover-status').textContent = 'Hover over a cell in 3D to inspect';
        }
    }

    updateInspector(cellId) {
        if (cellId === null || !this.lattice || !this.lattice.cells[cellId]) {
            $('inspector-card').hidden = true;
            return;
        }

        $('inspector-card').hidden = false;
        const cell = this.lattice.cells[cellId];
        const state = this.solver.cellsState.get(cellId);

        $('insp-cell-id').textContent = `#${cell.id}`;
        $('insp-centroid').textContent = `(${cell.centroid[0].toFixed(2)}, ${cell.centroid[1].toFixed(2)}, ${cell.centroid[2].toFixed(2)})`;
        $('insp-neighbors-count').textContent = `${cell.neighbors.length} cells (${cell.faces.length} faces)`;
        $('insp-volume').textContent = `${cell.volume ? cell.volume.toFixed(2) : '1.0'} m³`;

        if (state.collapsed) {
            const mod = this.modules.find(m => m.id === state.chosenModule);
            $('insp-module-name').textContent = mod ? mod.name : state.chosenModule;
            $('insp-module-badge').style.background = mod ? mod.color : '#e2e8f0';
            $('insp-module-badge').textContent = 'COLLAPSED';
            $('sel-pin-module').value = state.chosenModule;
        } else {
            $('insp-module-name').textContent = `Superposition (${state.domain.size} candidates)`;
            $('insp-module-badge').style.background = state.isFrontier ? '#38bdf8' : '#cbd5e1';
            $('insp-module-badge').textContent = state.isFrontier ? 'ACTIVE FRONTIER' : 'UNCOLLAPSED';
            $('sel-pin-module').value = '';
        }
    }

    updateMetrics() {
        if (!this.solver) return;
        const stats = this.solver.getStats();

        $('stat-total-cells').textContent = stats.total;
        $('stat-collapsed').textContent = `${stats.collapsed} / ${stats.total}`;
        $('stat-frontier').textContent = stats.frontierSize;
        $('stat-status').textContent = stats.status.toUpperCase();

        const pct = Math.round((stats.collapsed / Math.max(1, stats.total)) * 100);
        $('progress-bar-fill').style.width = `${pct}%`;
        $('progress-bar-label').textContent = `${pct}%`;

        $('stat-lattice-badge').textContent = this.latticeType.toUpperCase();
    }

    exportOBJ() {
        const objData = this.viewer.exportOBJ();
        const blob = new Blob([objData], { type: 'text/plain' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `wfc_cellular_${this.latticeType}_seed${this.seed}.obj`;
        a.click();
        URL.revokeObjectURL(url);
    }

    exportJSON() {
        const layout = {
            metadata: {
                appName: 'WFC Cellular Morphogenesis Lab',
                version: '2.0.0',
                latticeType: this.latticeType,
                subType: this.latticeType === 'voronoi' ? this.voronoiSubtype : this.triangularSubtype,
                seed: this.seed,
                totalCells: this.lattice.cells.length,
                timestamp: new Date().toISOString()
            },
            cells: this.lattice.cells.map(c => {
                const s = this.solver?.cellsState.get(c.id);
                return {
                    id: c.id,
                    centroid: c.centroid,
                    volume: c.volume,
                    neighbors: c.neighbors,
                    collapsed: s?.collapsed || false,
                    chosenModule: s?.chosenModule || null,
                    stepCollapsed: s?.stepCollapsed || -1,
                    faces: c.faces.map(f => ({
                        normal: f.normal,
                        center: f.center,
                        area: f.area,
                        neighbor: f.neighbor
                    }))
                };
            })
        };

        const jsonStr = JSON.stringify(layout, null, 2);
        const blob = new Blob([jsonStr], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `wfc_cellular_${this.latticeType}_layout.json`;
        a.click();
        URL.revokeObjectURL(url);
    }
}

// Auto-bootstrap when page loads
window.addEventListener('DOMContentLoaded', () => {
    window.cellularApp = new WFCCellularApp();
});
