// overlay scrollbars in the accent color that look the same in every browser.
// the native bar is hidden and a thin thumb is drawn over the scroller's edge: it shows
// while scrolling, fades out after a moment, and widens when hovered or dragged
const SCROLLERS = [
  // the sidebar hugs the left edge of the page, so its bars go on the left
  { selector: '.control-menu, .filter-panel__list', side: 'left' },
  {
    selector: '.results-panel__content, .modal__body, .about-modal__panel, .results-export-modal__preview-wrap',
    side: 'right',
  },
];

const HIDE_DELAY = 1000;
const MIN_THUMB = 28;
const INSET = 3;

const instances = new Map();

function sideFor(element) {
  return SCROLLERS.find(({ selector }) => element.matches(selector))?.side;
}

function attach(scroller, side) {
  if (instances.has(scroller)) return;

  const track = document.createElement('div');
  track.className = `scrollbar scrollbar--${side}`;
  track.setAttribute('aria-hidden', 'true');
  track.hidden = true;
  const thumb = document.createElement('div');
  thumb.className = 'scrollbar__thumb';
  track.append(thumb);
  scroller.classList.add('has-scrollbar');

  let hideTimer = 0;
  let scrollable = false;
  let thumbHeight = 0;
  let drag = null;

  const travel = () => scroller.clientHeight - INSET * 2 - thumbHeight;
  const maxScroll = () => scroller.scrollHeight - scroller.clientHeight;

  function placeThumb() {
    if (!scrollable) return;
    const range = maxScroll();
    const offset = range > 0 ? (scroller.scrollTop / range) * travel() : 0;
    thumb.style.transform = `translateY(${Math.round(offset)}px)`;
  }

  // the track sits next to the scroller in the same containing block, so line it up by
  // nudging it the gap between the two boxes (safe under the sidebar's slide transforms)
  function measure() {
    if (!track.isConnected && scroller.isConnected) scroller.after(track);
    const overflowY = getComputedStyle(scroller).overflowY;
    scrollable = /auto|scroll/.test(overflowY)
      && scroller.getClientRects().length > 0
      && maxScroll() > 1;
    track.hidden = !scrollable;
    if (!scrollable) return;

    track.style.height = `${scroller.clientHeight}px`;
    const box = scroller.getBoundingClientRect();
    const own = track.getBoundingClientRect();
    const top = parseFloat(track.style.top) || 0;
    const left = parseFloat(track.style.left) || 0;
    const targetLeft = side === 'left' ? box.left + scroller.clientLeft : box.right - own.width;
    track.style.top = `${top + box.top + scroller.clientTop - own.top}px`;
    track.style.left = `${left + targetLeft - own.left}px`;

    const usable = scroller.clientHeight - INSET * 2;
    thumbHeight = Math.max(MIN_THUMB, (scroller.clientHeight / scroller.scrollHeight) * usable);
    thumb.style.height = `${thumbHeight}px`;
    placeThumb();
  }

  function show() {
    if (!scrollable) return;
    track.classList.add('is-visible');
    clearTimeout(hideTimer);
    hideTimer = setTimeout(() => {
      if (!drag && !track.matches(':hover')) track.classList.remove('is-visible');
    }, HIDE_DELAY);
  }

  scroller.addEventListener('scroll', () => { placeThumb(); show(); }, { passive: true });
  // a quick flash on hover tells mouse users the list scrolls, as macOS does
  scroller.addEventListener('pointerenter', (event) => {
    if (event.pointerType === 'mouse') { measure(); show(); }
  });
  track.addEventListener('pointerleave', show);

  thumb.addEventListener('pointerdown', (event) => {
    event.preventDefault();
    event.stopPropagation();
    thumb.setPointerCapture(event.pointerId);
    drag = { y: event.clientY, scrollTop: scroller.scrollTop };
    track.classList.add('is-dragging', 'is-visible');
  });
  thumb.addEventListener('pointermove', (event) => {
    if (!drag) return;
    const per = travel() > 0 ? maxScroll() / travel() : 0;
    scroller.scrollTop = drag.scrollTop + (event.clientY - drag.y) * per;
  });
  const endDrag = () => {
    drag = null;
    track.classList.remove('is-dragging');
    show();
  };
  thumb.addEventListener('pointerup', endDrag);
  thumb.addEventListener('pointercancel', endDrag);

  // clicking the track jumps the thumb's middle to that spot
  track.addEventListener('pointerdown', (event) => {
    if (event.target !== track) return;
    event.preventDefault();
    const y = event.clientY - track.getBoundingClientRect().top - INSET - thumbHeight / 2;
    const ratio = travel() > 0 ? Math.min(1, Math.max(0, y / travel())) : 0;
    scroller.scrollTo({ top: ratio * maxScroll(), behavior: 'smooth' });
  });

  // re-measure when the scroller, its content or the things around it change size
  const resizes = new ResizeObserver(measure);
  const observeChildren = () => {
    resizes.disconnect();
    resizes.observe(scroller);
    if (scroller.parentElement) resizes.observe(scroller.parentElement);
    for (const child of scroller.children) resizes.observe(child);
  };
  const mutations = new MutationObserver(() => { observeChildren(); measure(); });
  mutations.observe(scroller, { childList: true, attributes: true, attributeFilter: ['hidden', 'class'] });
  observeChildren();

  scroller.after(track);
  instances.set(scroller, {
    measure,
    destroy() {
      clearTimeout(hideTimer);
      resizes.disconnect();
      mutations.disconnect();
      track.remove();
    },
  });
  measure();
}

function scan(root) {
  if (!(root instanceof Element)) return;
  for (const { selector, side } of SCROLLERS) {
    if (root.matches(selector)) attach(root, side);
    for (const element of root.querySelectorAll(selector)) attach(element, sideFor(element));
  }
}

function prune() {
  for (const [scroller, instance] of instances) {
    if (!scroller.isConnected) {
      instance.destroy();
      instances.delete(scroller);
    }
  }
}

let pending = [];
let queued = false;

function flush() {
  queued = false;
  const roots = pending;
  pending = [];
  prune();
  for (const root of roots) if (root.isConnected) scan(root);
}

export function initScrollbars() {
  scan(document.body);
  new MutationObserver((records) => {
    for (const record of records) {
      for (const node of record.addedNodes) if (node instanceof Element) pending.push(node);
    }
    if (!queued) {
      queued = true;
      queueMicrotask(flush);
    }
  }).observe(document.body, { childList: true, subtree: true });

  window.addEventListener('resize', () => {
    for (const instance of instances.values()) instance.measure();
  });
}

initScrollbars();
