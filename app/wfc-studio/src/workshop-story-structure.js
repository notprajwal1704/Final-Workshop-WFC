import * as THREE from 'three';
import { workshopValencyColour } from './workshop-tiles.js';

const lerp = (a, b, t) => a + (b - a) * t;
const clamp = value => Math.max(0, Math.min(1, value));

export function storyStructure(snapshot) {
  const view = new THREE.Group();
  const material = new THREE.LineBasicMaterial({ vertexColors: true });
  const referenceMaterial = new THREE.LineBasicMaterial({ color: '#b8bfcb', transparent: true, opacity: .28 });
  const reference = new THREE.LineSegments(new THREE.BufferGeometry(), referenceMaterial);
  const moved = new THREE.LineSegments(new THREE.BufferGeometry(), material);
  moved.frustumCulled = false;
  view.add(reference, moved);

  let result, error, attribute, colorAttribute;
  let visibleValency = -1;
  const faded = new THREE.Color('#44454c');
  const valencyColors = new Map([2, 3, 4].map(degree => [degree, new THREE.Color(workshopValencyColour(degree))]));
  const worker = new Worker(new URL('./workshop-story-structure-worker.js', import.meta.url), { type: 'module' });
  const ready = new Promise(resolve => {
    worker.onmessage = ({ data }) => {
      error = data.error;
      result = data.response || data.reference;
      if (result) {
        const positions = result.members.flatMap(ids => ids.flatMap(id => result.nodes[id]));
        reference.geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
        attribute = new THREE.Float32BufferAttribute(positions, 3).setUsage(THREE.DynamicDrawUsage);
        moved.geometry.setAttribute('position', attribute);
        colorAttribute = new THREE.BufferAttribute(new Float32Array(positions.length), 3);
        moved.geometry.setAttribute('color', colorAttribute);
      }
      worker.terminate();
      resolve();
    };
    worker.onerror = () => {
      error = 'The local beam analysis could not run.';
      worker.terminate();
      resolve();
    };
    worker.postMessage(snapshot);
  });

  function update(phase, highlightedValency) {
    if (!result) return error || 'Calculating the fixed-base beam response…';
    if (visibleValency !== highlightedValency) {
      visibleValency = highlightedValency;
      result.memberValencies.forEach((degree, index) => {
        const color = !highlightedValency || highlightedValency === degree ? valencyColors.get(degree) || faded : faded;
        colorAttribute.setXYZ(index * 2, color.r, color.g, color.b);
        colorAttribute.setXYZ(index * 2 + 1, color.r, color.g, color.b);
      });
      colorAttribute.needsUpdate = true;
    }
    if (error) return error;
    const t = clamp(phase);
    let a, b, mix;
    if (result.mode === 'dynamic') {
      const index = t * (result.samples.length - 1);
      a = result.samples[Math.floor(index)];
      b = result.samples[Math.ceil(index)];
      mix = index % 1;
    } else {
      const swing = .5 - .5 * Math.cos(t * 2 * Math.PI);
      a = t < .24 ? result.nodes : result.gravity;
      b = t < .24 ? result.gravity : result.positions;
      mix = t < .24 ? t / .24 : swing;
    }
    const display = Math.max(1, Math.min(24, snapshot.size * .68 / Math.max(result.peak, 1e-9)));
    let offset = 0;
    for (const member of result.members) {
      for (const id of member) for (let axis = 0; axis < 3; axis++) {
        const initial = result.nodes[id][axis];
        attribute.array[offset++] = initial + (lerp(a[id][axis], b[id][axis], mix) - initial) * display;
      }
    }
    attribute.needsUpdate = true;
    const direction = result.axis === 0 ? 'X' : 'Z';
    const mode = result.mode === 'dynamic' ? 'Transient push' : 'Static load ramp';
    return mode + ' · ' + direction + ' · Peak ' + (result.peak * 1000).toFixed(2) +
      ' mm · Display ×' + display.toFixed(display < 10 ? 1 : 0);
  }

  return { view, ready, update, dispose() {
    worker.terminate();
    for (const model of [reference, moved]) {
      model.geometry.dispose();
      model.material.dispose();
    }
  } };
}
