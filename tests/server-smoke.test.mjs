import assert from 'node:assert/strict';
import http from 'node:http';

// Use an available test port without interrupting an existing workbench.
const listen = http.Server.prototype.listen;
let server;
http.Server.prototype.listen = function (_port, host, callback) {
  server = this;
  return listen.call(this, 0, host, callback);
};
try {
  await import('../app/curve-studio/serve.mjs');
  if (!server.listening) await new Promise(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  for (const path of ['/', '/wfc-workspace.js', '/gravity-workspace.js', '/wfc-studio/index.html', '/wfc-studio/gravity.html', '/wfc-studio/final-modules.html', '/wfc-studio/src/solver-worker.js', '/wfc-studio/src/gravity-app.js', '/wfc-studio/vendor/three.module.js', '/wfc-studio/ps/vendor/rhino3dm.js', '/wfc-studio/ps/vendor/rhino3dm.wasm']) {
    const response = await fetch(base + path);
    assert.equal(response.status, 200, path);
    assert.ok((await response.arrayBuffer()).byteLength > 0, path);
  }
  const state = await fetch(base + '/api/workspace-config').then(response => response.json());
  assert.equal(state.revision, 0);
  assert.equal(state.settings, null);
  console.log('Standalone workbench, WFC, Gravity, module import libraries and clean local settings verified.');
} finally {
  http.Server.prototype.listen = listen;
  if (server) await new Promise(resolve => server.close(resolve));
}
