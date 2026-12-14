// fills the About partners tab with the same drifting cameras as the banner (drawn by
// js/camera-network.js), fading out underneath every line of text and the lab logo so
// the text sits over clear background. it follows the banner's animate setting
import { onSettingChange } from './settings.js';
import { camera, drawCameras, loadRings, newSeed, seededRandom } from './camera-network.js';

// spacing between cameras, and how far each one wanders from its home spot
const SPACING = 64;
const DRIFT = 3;
// how far past each line of text the rings take to fade out, and the clear gap kept
// right around it before the fade starts
const FADE = 32;
const PAD = 4;
// when still, keep redrawing this long after the tab opens so the clearing follows
// the text as it slides in
const SETTLE_MS = 1100;

const SEED = newSeed();
const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
let animate = false;
onSettingChange('animateBanner', (value) => { animate = value; });

// a canvas that fills whichever panel it is placed in, behind that panel's content
export function partnersNetwork() {
  const canvas = document.createElement('canvas');
  canvas.className = 'about-modal__network';
  canvas.setAttribute('aria-hidden', 'true');
  const ctx = canvas.getContext('2d');

  let rings = null;
  let nodes = [];
  let width = 0;
  let height = 0;
  let dpr = 1;
  let frame = 0;
  let settleUntil = 0;
  const still = () => !animate || reduceMotion.matches;

  function build() {
    const rand = seededRandom(SEED);
    const columns = Math.max(1, Math.round(width / SPACING));
    const rows = Math.max(1, Math.round(height / SPACING));
    const cellW = width / columns;
    const cellH = height / rows;

    nodes = [];
    for (let row = 0; row < rows; row++) {
      for (let col = 0; col < columns; col++) {
        // most cells get a camera and a few get two, so the rings overlap unevenly
        // like real coverage
        const count = rand() < 0.25 ? 0 : rand() < 0.3 ? 2 : 1;
        for (let n = 0; n < count; n++) {
          const homeX = (col + 0.1 + rand() * 0.8) * cellW;
          const homeY = (row + 0.1 + rand() * 0.8) * cellH;
          nodes.push(camera(rand, homeX, homeY, 15, 12));
        }
      }
    }
    // draw the smallest first so larger cameras land on top
    nodes.sort((a, b) => a.r - b.r);
  }

  // every line of text and every image in the panel, in canvas coordinates
  function textRects() {
    const panel = canvas.parentElement;
    const origin = canvas.getBoundingClientRect();
    const rects = [];
    const walker = document.createTreeWalker(panel, NodeFilter.SHOW_TEXT, {
      acceptNode: (node) => (node.textContent.trim() ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT),
    });
    const range = document.createRange();
    while (walker.nextNode()) {
      range.selectNodeContents(walker.currentNode);
      rects.push(...range.getClientRects());
    }
    for (const image of panel.querySelectorAll('img')) rects.push(image.getBoundingClientRect());
    return rects.map((rect) => ({
      x: rect.left - origin.left - PAD,
      y: rect.top - origin.top - PAD,
      w: rect.width + PAD * 2,
      h: rect.height + PAD * 2,
    }));
  }

  // erase the rings under the text. each rect is drawn far off to the side so only its
  // blurred shadow lands in place; the rect is grown by most of the fade first so the
  // shadow is fully opaque over the text itself and feathers out smoothly past it
  function clearUnderText() {
    const offset = 10000;
    const grow = FADE * 0.75;
    ctx.save();
    ctx.globalCompositeOperation = 'destination-out';
    ctx.fillStyle = '#000';
    ctx.shadowColor = '#000';
    // shadow sizes are in canvas pixels, not the scaled drawing units
    ctx.shadowBlur = FADE * dpr;
    ctx.shadowOffsetX = offset * dpr;
    for (const { x, y, w, h } of textRects()) {
      ctx.fillRect(x - grow - offset, y - grow, w + grow * 2, h + grow * 2);
    }
    ctx.restore();
  }

  function draw(time) {
    ctx.clearRect(0, 0, width, height);
    if (!rings || !width || !height) return;
    drawCameras(ctx, nodes, rings, { t: time, still: still(), drift: DRIFT });
    clearUnderText();
  }

  function loop(time) {
    draw(time);
    if (!canvas.isConnected || !width) return;
    if (still() && time > settleUntil) return;
    frame = requestAnimationFrame(loop);
  }

  function start() {
    cancelAnimationFrame(frame);
    settleUntil = performance.now() + SETTLE_MS;
    frame = requestAnimationFrame(loop);
  }

  // sized to the panel each time it opens (a hidden panel measures 0) or resizes
  function resize() {
    const panel = canvas.parentElement;
    if (!panel) return;
    const nextWidth = panel.clientWidth;
    const nextHeight = panel.scrollHeight;
    const opened = !width && nextWidth;
    width = nextWidth;
    height = nextHeight;
    if (!width || !height) {
      cancelAnimationFrame(frame);
      return;
    }

    dpr = window.devicePixelRatio || 1;
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    build();
    if (opened) start();
    else draw(performance.now());
  }

  loadRings().then((image) => {
    rings = image;
    if (width) start();
  });

  // the panel is only known once the canvas is placed, so observe it on the next frame
  requestAnimationFrame(() => {
    if (canvas.parentElement) new ResizeObserver(resize).observe(canvas.parentElement);
  });

  return canvas;
}
