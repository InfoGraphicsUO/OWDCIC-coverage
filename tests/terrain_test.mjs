// terrain relief follows zoom and tilt, and pans never change it (#354)
import { strict as assert } from 'node:assert';
import {
  FULL_RELIEF_PITCH,
  addTerrain,
  reliefAtZoom,
  steadyExaggeration,
  tiltShare,
} from '../js/terrain.js';

// the zoom curve matches the old expression's stops and clamps outside them
assert.equal(reliefAtZoom(3), 0.2);
assert.equal(reliefAtZoom(5), 0.2);
assert.equal(reliefAtZoom(12), 1.6);
assert.equal(reliefAtZoom(15), 1.6);
assert.ok(Math.abs(reliefAtZoom(6) - (0.2 + 1.4 * (0.5 / (1 - 0.5 ** 7)))) < 1e-9);

// tilt eases relief in from flat top-down to full at FULL_RELIEF_PITCH
assert.equal(tiltShare(0), 0);
assert.equal(tiltShare(FULL_RELIEF_PITCH / 2), 0.5);
assert.equal(tiltShare(FULL_RELIEF_PITCH), 1);
assert.equal(tiltShare(60), 1);
assert.equal(steadyExaggeration(12, 0), 0);
assert.equal(steadyExaggeration(12, 60), 1.6);

// a mock map that records setTerrain calls and fires events by name
function mockMap({ zoom, pitch }) {
  const handlers = {};
  const map = {
    zoom,
    pitch,
    terrain: [],
    addSource() {},
    getZoom: () => map.zoom,
    getPitch: () => map.pitch,
    setTerrain(options) { map.terrain.push(options.exaggeration); },
    on(type, fn) { (handlers[type] ||= []).push(fn); },
    fire(type) { (handlers[type] || []).forEach((fn) => fn()); },
  };
  return map;
}

// top-down the map starts flat
const map = mockMap({ zoom: 9, pitch: 0 });
addTerrain(map);
assert.deepEqual(map.terrain, [0]);

// pans fire move events only, so relief never changes mid-drag
map.fire('move');
map.fire('moveend');
assert.deepEqual(map.terrain, [0]);

// tilting brings relief in, as plain numbers
map.pitch = 60;
map.fire('pitch');
map.fire('pitchend');
assert.equal(map.terrain.at(-1), steadyExaggeration(9, 60));
assert.ok(map.terrain.every((value) => typeof value === 'number'));

// tiny gesture steps are skipped, then the exact value lands on zoomend
const before = map.terrain.length;
map.zoom = 9.001;
map.fire('zoom');
assert.equal(map.terrain.length, before);
map.fire('zoomend');
assert.equal(map.terrain.at(-1), steadyExaggeration(9.001, 60));

// back to top-down flattens it
map.pitch = 0;
map.fire('pitchend');
assert.equal(map.terrain.at(-1), 0);

console.log('terrain tests passed');
