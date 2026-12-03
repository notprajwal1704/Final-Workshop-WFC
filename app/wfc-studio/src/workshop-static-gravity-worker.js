import { buildFrame, frameFromOutcome } from './frame-physics.js';

self.onmessage = ({data}) => {
  try {
    const frame = buildFrame(frameFromOutcome(data.snapshot), data.parameters);
    const result = frame.solve(frame.gravity);
    if (!result.converged) throw Error('The self-weight solve did not converge.');
    const gravityPositions = frame.positions(result.u);
    let gravityDeflection = 0;
    for (const [i, point] of gravityPositions.entries()) {
      gravityDeflection = Math.max(gravityDeflection, Math.hypot(...point.map((value, axis) => value - frame.nodes[i][axis])));
    }
    if (gravityDeflection > data.snapshot.ny * data.snapshot.size * .05) {
      throw Error('Deflection exceeds the small-deformation range of this beam model.');
    }
    self.postMessage({ type:'ready', nodes:frame.nodes, members:frame.members, gravityPositions, gravityDeflection });
  } catch (error) {
    self.postMessage({ type:'error', message:error.message });
  }
};
