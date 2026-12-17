// shared drawing for the drifting camera backgrounds in the banner (js/banner-network.js)
// and the About partners tab (js/partners-network.js): cameras ringed by viewshed circles
// from img/viewshed-rings.svg. the rings are solid, so a larger camera covers the smaller
// ones beneath it

// the rings come from an SVG whose inner ring has radius 50 in a 200-wide viewBox,
// so the image is drawn at 4x a camera's radius
const RINGS_SVG = 'img/viewshed-rings.svg';
const RINGS_PER_RADIUS = 4;
// rasterized once at this size, then scaled down each frame
const RINGS_RASTER = 512;

let ringsPromise = null;

// rasterize the SVG once so each frame only scales a bitmap
export function loadRings() {
  ringsPromise ??= new Promise((resolve) => {
    const image = new Image();
    image.addEventListener('load', () => {
      const rings = document.createElement('canvas');
      rings.width = RINGS_RASTER;
      rings.height = RINGS_RASTER;
      rings.getContext('2d').drawImage(image, 0, 0, RINGS_RASTER, RINGS_RASTER);
      resolve(rings);
    });
    image.src = RINGS_SVG;
  });
  return ringsPromise;
}

// a new seed each page load gives a fresh layout, and reusing it keeps that layout on resize
export function newSeed() {
  return Math.floor(Math.random() * 4294967296);
}

export function seededRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

// a camera at a home spot with its own size, drift and pulse timing
export function camera(rand, homeX, homeY, minRadius, radiusRange) {
  return {
    homeX,
    homeY,
    r: minRadius + rand() * radiusRange,
    phase: rand() * Math.PI * 2,
    speed: 0.00025 + rand() * 0.00035,
    pulse: rand() * Math.PI * 2,
    x: 0,
    y: 0,
  };
}

// draws every camera at time t; pass still to freeze them where they sit at time 0.
// cameras should be sorted smallest first so larger ones land on top
export function drawCameras(ctx, nodes, rings, { t, still, drift }) {
  if (still) t = 0;
  for (const node of nodes) {
    node.x = node.homeX + Math.cos(t * node.speed + node.phase) * drift;
    node.y = node.homeY + Math.sin(t * node.speed * 1.3 + node.phase) * drift;
  }

  for (const node of nodes) {
    // the rings breathe very slightly, as if the viewshed is scanning
    const breathe = still ? 1 : 1 + 0.04 * Math.sin(t * 0.0008 + node.pulse);
    const size = node.r * RINGS_PER_RADIUS * breathe;
    ctx.drawImage(rings, node.x - size / 2, node.y - size / 2, size, size);

    // the camera dot brightens and dims slowly
    const glow = still ? 0.6 : 0.45 + 0.35 * Math.sin(t * 0.0012 + node.pulse);
    ctx.fillStyle = `rgba(255, 255, 255, ${glow})`;
    ctx.beginPath();
    ctx.arc(node.x, node.y, 1.6, 0, Math.PI * 2);
    ctx.fill();
  }
}
