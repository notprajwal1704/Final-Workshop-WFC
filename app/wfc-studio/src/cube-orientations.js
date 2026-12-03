// Socket order is +X, -X, +Y, -Y, +Z, -Z in the Y-up solver.
const quarterTurn = Math.SQRT1_2;
const steps = [
  { faces: [4, 5, 2, 3, 1, 0], quaternion: [0, quarterTurn, 0, quarterTurn] },
  { faces: [0, 1, 5, 4, 2, 3], quaternion: [quarterTurn, 0, 0, quarterTurn] }
];

function rotate(orientation, step) {
  const [x, y, z, w] = orientation.quaternion;
  const [a, b, c, d] = step.quaternion;
  return {
    faces: step.faces.map(face => orientation.faces[face]),
    quaternion: [
      d*x + a*w + b*z - c*y,
      d*y - a*z + b*w + c*x,
      d*z + a*y - b*x + c*w,
      d*w - a*x - b*y - c*z
    ]
  };
}

function cubeOrientations() {
  const orientations = [{ faces: [0, 1, 2, 3, 4, 5], quaternion: [0, 0, 0, 1] }];
  // Keep the original four yaw IDs for existing pins and saved projects.
  for (let index = 0; index < 3; index++) orientations.push(rotate(orientations[index], steps[0]));
  const seen = new Set(orientations.map(orientation => orientation.faces.join(',')));
  for (const orientation of orientations) {
    for (const step of steps) {
      const candidate = rotate(orientation, step);
      const key = candidate.faces.join(',');
      if (seen.has(key)) continue;
      seen.add(key);
      orientations.push(candidate);
    }
  }
  return orientations;
}

export const CUBE_ORIENTATIONS = cubeOrientations();
