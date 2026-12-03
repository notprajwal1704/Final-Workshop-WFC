import { frameFromOutcome, buildFrame, transient } from './frame-physics.js';

const DEFAULTS = {
  E: 69e9,
  density: 2700,
  radius: 0.02,
  poisson: 0.33,
  support: 'fixed',
  damping: 0.04,
  push: 10,
};

function maxDisplacement(nodes, positions) {
  let max = 0;
  for (let i = 0; i < nodes.length; i++) {
    const dx = positions[i][0] - nodes[i][0];
    const dy = positions[i][1] - nodes[i][1];
    const dz = positions[i][2] - nodes[i][2];
    const d = Math.hypot(dx, dy, dz);
    if (d > max) max = d;
  }
  return max;
}

function analyzeSeed(snapshot, rawParams) {
  const params = { ...DEFAULTS, ...rawParams };
  const geom = frameFromOutcome(snapshot);
  const frame = buildFrame(geom, params);
  const height = Math.max(...frame.nodes.map(p => p[1]));
  if (!(height > 0)) throw Error('No standing structure height.');

  const baseInfo = {
    nodes: frame.nodes,
    members: frame.members,
    mass: frame.totalMass,
    height,
    nodeCount: frame.nodes.length,
    memberCount: frame.members.length,
    supports: frame.supports,
    parameters: params,
  };

  if (frame.mass.length > 1800) {
    return {
      ...baseInfo,
      valid: false,
      reason: 'Exceeds 1,800 free DOFs dynamic limit (use a smaller grid).',
    };
  }

  const gravity = frame.solve(frame.gravity);
  if (!gravity.converged) {
    return {
      ...baseInfo,
      valid: false,
      reason: 'Gravity solve did not converge (unsupported mechanism).',
    };
  }

  const gravityPositions = frame.positions(gravity.u);
  const gravityDeflection = maxDisplacement(frame.nodes, gravityPositions);

  let worst = gravityDeflection;
  let wobblePositions = gravityPositions;
  const staticCombined = [0, 0];
  const peaks = [0, 0];
  let limitReason = null;

  for (let a = 0; a < 2; a++) {
    const axis = a === 0 ? 0 : 2;
    const push = frame.lateralForce(params.push, axis);
    const combined = Float64Array.from(frame.gravity, (v, i) => v + push[i]);
    const response = frame.solve(combined);
    if (!response.converged) {
      limitReason = 'Lateral-load solve failed.';
      break;
    }
    const combPos = frame.positions(response.u);
    const combDisp = maxDisplacement(frame.nodes, combPos);
    staticCombined[a] = combDisp;
    if (combDisp > worst) {
      worst = combDisp;
      wobblePositions = combPos;
    }

    const motion = transient(frame, { damping: params.damping });
    let peak = 0;
    for (let step = 0; step < 180; step++) {
      const force = Float64Array.from(frame.gravity, (v, i) => v + (step >= 60 && step < 75 ? push[i] : 0));
      const u = motion.step(force);
      const pos = frame.positions(u);
      const disp = maxDisplacement(frame.nodes, pos);
      if (disp > peak) peak = disp;
      if (disp > worst) {
        worst = disp;
        wobblePositions = pos;
      }
      if (disp > 0.05 * height) {
        limitReason = 'Movement exceeded 5% of height (outside linear range).';
        break;
      }
    }
    peaks[a] = peak;
    if (limitReason) break;
  }

  const score = worst / height;
  if (!limitReason && score > 0.05) {
    limitReason = 'Static displacement exceeded 5% of height.';
  }

  return {
    ...baseInfo,
    valid: !limitReason,
    reason: limitReason || '',
    gravityDeflection,
    staticX: staticCombined[0],
    staticZ: staticCombined[1],
    peakX: peaks[0],
    peakZ: peaks[1],
    peakWobble: Math.max(peaks[0], peaks[1]),
    worst,
    score,
    gravityPositions,
    wobblePositions,
  };
}

self.onmessage = ({ data }) => {
  if (data.type !== 'analyze') return;
  try {
    const result = analyzeSeed(data.snapshot, data.parameters);
    self.postMessage({ type: 'result', id: data.id, result });
  } catch (error) {
    self.postMessage({
      type: 'result',
      id: data.id,
      result: { valid: false, reason: error.message || 'Analysis failed', parameters: data.parameters },
    });
  }
};
