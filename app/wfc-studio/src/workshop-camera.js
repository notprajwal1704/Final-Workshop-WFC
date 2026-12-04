import * as THREE from 'three';

// Same across tower, horizontal, storyboard and recording views.
export const WORKSHOP_VIEW_DIRECTION = Object.freeze(new THREE.Vector3(1, .54, 1.28).normalize());
export const WORKSHOP_YAW = THREE.MathUtils.radToDeg(Math.atan2(WORKSHOP_VIEW_DIRECTION.x, WORKSHOP_VIEW_DIRECTION.z));
export const WORKSHOP_ELEVATION = THREE.MathUtils.radToDeg(Math.asin(WORKSHOP_VIEW_DIRECTION.y));

export function workshopFrameHeight(size, aspect, direction = WORKSHOP_VIEW_DIRECTION, margin = 1.12) {
  const right = new THREE.Vector3().crossVectors(new THREE.Vector3(0, 1, 0), direction).normalize();
  const up = new THREE.Vector3().crossVectors(direction, right);
  const span = axis => Math.abs(axis.x) * size.x + Math.abs(axis.y) * size.y + Math.abs(axis.z) * size.z;
  return Math.max(span(right) / Math.max(aspect, .05), span(up), .01) * margin;
}

export function setWorkshopOrthoFrame(camera, size, aspect, direction, margin) {
  const half = workshopFrameHeight(size, aspect, direction, margin) / 2;
  camera.left = -half * aspect;
  camera.right = half * aspect;
  camera.bottom = -half;
  camera.top = half;
  camera.updateProjectionMatrix();
  return half;
}
