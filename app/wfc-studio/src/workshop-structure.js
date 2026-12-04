import { buildFrame, frameFromOutcome, transient } from './frame-physics.js';
import { RANK_DEFAULTS } from './gravity-ranking.js';

function displacement(nodes, positions) {
  return Math.max(...positions.map((point, i) => Math.hypot(...point.map((v, d) => v - nodes[i][d]))));
}

export function staticWorkshopResponse(snapshot) {
  const frame = buildFrame(frameFromOutcome(snapshot), RANK_DEFAULTS);
  const loads = [frame.gravity, ...[0, 2].map(axis => {
    const push = frame.lateralForce(RANK_DEFAULTS.push, axis);
    return Float64Array.from(frame.gravity, (value, index) => value + push[index]);
  })];
  const positions = loads.map(force => {
    const result = frame.solve(force);
    if (!result.converged) throw Error('The fixed-base beam solve did not converge.');
    return frame.positions(result.u);
  });
  const peaks = positions.map(points => displacement(frame.nodes, points));
  const height = Math.max(...frame.nodes.map(point => point[1]));
  if (!Number.isFinite(height) || !height || Math.max(...peaks) > height * .05) {
    throw Error('Movement falls outside the beam preview’s small-deformation range.');
  }
  return { frame, positions, peaks, height };
}

export function workshopMotion(snapshot) {
  const { frame, positions, peaks, height } = staticWorkshopResponse(snapshot);
  const axis = peaks[1] >= peaks[2] ? 0 : 2;
  const gravityAndPush = positions[axis === 0 ? 1 : 2];
  const peak = Math.max(...peaks);
  const common = { nodes: frame.nodes, members: frame.members, memberValencies: frame.memberValencies, axis };
  if (frame.mass.length > 1800) return { ...common, mode: 'static', positions: gravityAndPush, gravity: positions[0], peak };
  try {
    const simulation = transient(frame, { damping: RANK_DEFAULTS.damping });
    const push = frame.lateralForce(RANK_DEFAULTS.push, axis);
    const samples = [frame.nodes];
    let motionPeak = 0;
    for (let step = 0; step < 180; step++) {
      const force = step >= 60 && step < 75
        ? Float64Array.from(frame.gravity, (v, i) => v + push[i])
        : frame.gravity;
      const moved = frame.positions(simulation.step(force));
      motionPeak = Math.max(motionPeak, displacement(frame.nodes, moved));
      if (motionPeak > height * .05) throw Error('Transient outside the beam preview range.');
      if ((step + 1) % 3 === 0) samples.push(moved);
    }
    return { ...common, mode: 'dynamic', samples, peak: motionPeak };
  } catch {
    return { ...common, mode: 'static', positions: gravityAndPush, gravity: positions[0], peak };
  }
}
