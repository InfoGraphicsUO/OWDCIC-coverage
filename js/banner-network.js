// fills the banner behind the title and the Info and About buttons with drifting cameras (drawn by
// js/camera-network.js), fading out around the text
import { onSettingChange } from './settings.js';
import { camera, drawCameras, loadRings, newSeed, seededRandom } from './camera-network.js';

(() => {
    const banner = document.querySelector(".site-banner");
    const title = banner?.querySelector(".site-banner__title");
    const buttons = [...(banner?.querySelectorAll(".site-banner__about") ?? [])];
    if (!banner || !title || !buttons.length) return;

    const canvas = document.createElement("canvas");
    canvas.className = "site-banner__network";
    canvas.setAttribute("aria-hidden", "true");
    banner.prepend(canvas);
    banner.classList.add("site-banner--network");

    const ctx = canvas.getContext("2d");
    const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
    // still unless the viewer turns on animation in settings, and always still with reduced motion
    let animate = false;
    const still = () => !animate || reduceMotion.matches;

    // spacing between cameras, and how far each one wanders from its home spot
    const SPACING = 52;
    const DRIFT = 3;
    // how far either side of the title and buttons the rings take to fade out
    const FADE = 56;

    let width = 0;
    let height = 0;
    let nodes = [];
    let clearRects = [];
    let rings = null;
    let frame = 0;

    const SEED = newSeed();

    function build() {
        const rand = seededRandom(SEED);
        const columns = Math.max(1, Math.floor(width / SPACING));
        const cellW = width / columns;

        nodes = [];
        for (let col = 0; col < columns; col++) {
            // one or two cameras per column, so the rings overlap unevenly like real coverage
            const count = rand() < 0.4 ? 2 : 1;
            for (let n = 0; n < count; n++) {
                const homeX = (col + 0.1 + rand() * 0.8) * cellW;
                const homeY = height * (0.15 + rand() * 0.7);
                nodes.push(camera(rand, homeX, homeY, 15, 12));
            }
        }
        // draw the smallest first so larger cameras land on top
        nodes.sort((a, b) => a.r - b.r);
    }

    function resize() {
        const bannerRect = banner.getBoundingClientRect();
        const titleRect = title.getBoundingClientRect();
        const left = titleRect.left - bannerRect.left;

        width = Math.max(0, bannerRect.width - left);
        height = bannerRect.height - 5;
        // the text the rings fade away from, in canvas coordinates
        clearRects = [titleRect, ...buttons.map((button) => button.getBoundingClientRect())].map((rect) => ({
            left: rect.left - bannerRect.left - left,
            right: rect.right - bannerRect.left - left,
            top: rect.top - bannerRect.top,
            bottom: rect.bottom - bannerRect.top,
        }));
        canvas.style.left = `${left}px`;
        canvas.style.width = `${width}px`;
        canvas.style.height = `${height}px`;

        const dpr = window.devicePixelRatio || 1;
        canvas.width = Math.round(width * dpr);
        canvas.height = Math.round(height * dpr);
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

        build();
        draw(performance.now());
    }

    // erase the rings over the title and About, easing them out over FADE pixels either side,
    // so rings can run right up to the text without ever sitting behind it
    function clearAroundText() {
        ctx.globalCompositeOperation = "destination-out";
        for (const rect of clearRects) {
            const from = rect.left - FADE;
            const span = rect.right - rect.left + FADE * 2;
            const edge = FADE / span;
            const gradient = ctx.createLinearGradient(from, 0, from + span, 0);
            gradient.addColorStop(0, "rgba(0, 0, 0, 0)");
            gradient.addColorStop(edge * 0.5, "rgba(0, 0, 0, 0.5)");
            gradient.addColorStop(edge, "#000");
            gradient.addColorStop(1 - edge, "#000");
            gradient.addColorStop(1 - edge * 0.5, "rgba(0, 0, 0, 0.5)");
            gradient.addColorStop(1, "rgba(0, 0, 0, 0)");
            ctx.fillStyle = gradient;
            ctx.fillRect(from, 0, span, height);
        }
        ctx.globalCompositeOperation = "source-over";
    }

    function draw(time) {
        ctx.clearRect(0, 0, width, height);
        if (!rings) return;
        drawCameras(ctx, nodes, rings, { t: time, still: still(), drift: DRIFT });
        clearAroundText();
    }

    function loop(time) {
        draw(time);
        frame = requestAnimationFrame(loop);
    }

    function start() {
        cancelAnimationFrame(frame);
        if (still()) draw(0);
        else frame = requestAnimationFrame(loop);
    }

    loadRings().then((image) => {
        rings = image;
        draw(performance.now());
    });

    new ResizeObserver(resize).observe(banner);
    // the title width changes once its web font loads
    document.fonts?.ready.then(resize);
    reduceMotion.addEventListener("change", start);
    resize();
    // calls back right away with the stored value, which starts the first draw
    onSettingChange("animateBanner", (value) => {
        animate = value;
        start();
    });
})();
