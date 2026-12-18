// terrain relief that grows with zoom and tilt but never changes during a pan (#354)
// mapbox re-evaluates a ['zoom'] exaggeration expression whenever the camera's height
// changes, and during drag-pan that happens on north/south drags, so the view visibly
// zoomed while dragging and snapped back on release. here the exaggeration is always a
// plain number, recomputed only on zoom and pitch events, which pans never fire.

const DEM_SOURCE = 'mapbox-dem';

// relief at each zoom, the same curve the old expression used
const RELIEF_BASE = 0.5;
const RELIEF_STOPS = [[5, 0.2], [12, 1.6]];

// pitch in degrees where relief reaches its full strength
export const FULL_RELIEF_PITCH = 35;

// gesture updates smaller than this are skipped; the exact value lands on zoomend/pitchend
const MIN_STEP = 0.01;

// exponential interpolation as mapbox does it, clamped at both ends
export function reliefAtZoom(zoom) {
  const [[z0, r0], [z1, r1]] = RELIEF_STOPS;
  if (zoom <= z0) return r0;
  if (zoom >= z1) return r1;
  const t = (RELIEF_BASE ** (zoom - z0) - 1) / (RELIEF_BASE ** (z1 - z0) - 1);
  return r0 + (r1 - r0) * t;
}

// 0 looking straight down, easing to 1 at FULL_RELIEF_PITCH
export function tiltShare(pitch) {
  const t = Math.min(Math.max(pitch / FULL_RELIEF_PITCH, 0), 1);
  return t * t * (3 - 2 * t);
}

export function steadyExaggeration(zoom, pitch) {
  return Math.round(reliefAtZoom(zoom) * tiltShare(pitch) * 1000) / 1000;
}

export function addTerrain(map) {
  map.addSource(DEM_SOURCE, {
    type: 'raster-dem',
    url: 'mapbox://mapbox.mapbox-terrain-dem-v1',
    tileSize: 512,
    maxzoom: 14,
  });

  let current = null;
  const apply = (exact) => {
    const next = steadyExaggeration(map.getZoom(), map.getPitch());
    if (next === current) return;
    if (!exact && current !== null && Math.abs(next - current) < MIN_STEP) return;
    current = next;
    map.setTerrain({ source: DEM_SOURCE, exaggeration: next });
  };

  apply(true);
  map.on('zoom', () => apply(false));
  map.on('pitch', () => apply(false));
  map.on('zoomend', () => apply(true));
  map.on('pitchend', () => apply(true));
}
