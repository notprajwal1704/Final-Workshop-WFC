import { workshopMotion } from './workshop-structure.js';
import { frameFromOutcome } from './frame-physics.js';

self.onmessage = ({ data }) => {
  try {
    self.postMessage({ response: workshopMotion(data) });
  } catch (error) {
    self.postMessage({ error: error.message, reference: frameFromOutcome(data) });
  }
};
