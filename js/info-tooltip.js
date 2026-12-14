// keep callers safe in partial DOMs such as static render tests
const noopTooltip = {
  hide() {},
  isFor() { return false; },
  refresh() {},
};

// one tooltip element and one active trigger are shared by every bound root
let tooltip = null;
let activeButton = null;
let activeText = null;
let activeSide = null;
let globalListenersAttached = false;
const boundRoots = new WeakSet();

// gap and viewport clearance are in CSS pixels because rects and fixed offsets use screen pixels
const gap = 8;
const margin = 8;
const maxWidth = 240;

// events bubble from the icon too, so resolve the owning trigger from any descendant
function buttonFrom(target) {
  return target instanceof Element ? target.closest('.info-button') : null;
}

function ensureTooltip() {
  if (tooltip || !document.body?.append) return tooltip;

  tooltip = document.createElement('div');
  tooltip.className = 'info-tooltip';
  tooltip.id = 'info-tooltip';
  tooltip.setAttribute('role', 'tooltip');
  tooltip.hidden = true;

  // fixed positioning lets the tooltip escape clipped and scrolling containers
  document.body.append(tooltip);
  return tooltip;
}

function hide() {
  // release the element reference so later resize events do no work
  activeButton = null;
  activeText = null;
  activeSide = null;
  if (tooltip) tooltip.hidden = true;
}

function refresh(button, text = null, preferredSide = null) {
  // detached anchors have no useful viewport position
  if (!tooltip || !button) return;
  const buttonRect = button.getBoundingClientRect();
  // an anchor hidden by css (e.g. the phone layout) has an empty rect, so drop its message
  if (!button.isConnected || (buttonRect.width === 0 && buttonRect.height === 0)) {
    if (button === activeButton) hide();
    return;
  }
  activeButton = button;
  activeText = text;
  activeSide = preferredSide;
  tooltip.textContent = text ?? button.dataset.tooltip ?? '';
  tooltip.hidden = false;

  let side = preferredSide;
  let availableWidth;
  if (side === 'bottom') {
    availableWidth = window.innerWidth - margin * 2;
  } else {
    // open toward the map when the trigger sits too close to the right viewport edge
    const spaceRight = window.innerWidth - buttonRect.right - gap - margin;
    const spaceLeft = buttonRect.left - gap - margin;
    side = spaceRight >= maxWidth || spaceRight >= spaceLeft ? 'right' : 'left';
    availableWidth = side === 'right' ? spaceRight : spaceLeft;
  }

  tooltip.dataset.side = side;
  // cap width before measuring so placement uses the final wrapped dimensions
  tooltip.style.maxWidth = `${Math.max(64, Math.min(maxWidth, availableWidth))}px`;

  const tooltipRect = tooltip.getBoundingClientRect();
  // place beside or below the anchor and keep every edge inside viewport margins
  let left;
  let top;
  if (side === 'bottom') {
    left = Math.max(
      margin,
      Math.min(
        buttonRect.left + (buttonRect.width - tooltipRect.width) / 2,
        window.innerWidth - tooltipRect.width - margin,
      ),
    );
    top = Math.max(
      margin,
      Math.min(
        buttonRect.bottom + gap,
        window.innerHeight - tooltipRect.height - margin,
      ),
    );
  } else {
    left = side === 'right'
      ? Math.min(buttonRect.right + gap, window.innerWidth - tooltipRect.width - margin)
      : Math.max(margin, buttonRect.left - gap - tooltipRect.width);
    top = Math.max(
      margin,
      Math.min(
        buttonRect.top + (buttonRect.height - tooltipRect.height) / 2,
        window.innerHeight - tooltipRect.height - margin,
      ),
    );
  }

  tooltip.style.left = `${left}px`;
  tooltip.style.top = `${top}px`;
}

function attachGlobalListeners() {
  if (globalListenersAttached) return;
  globalListenersAttached = true;

  // partial DOMs such as static render tests may lack global event targets
  window.addEventListener?.('resize', () => {
    // keep the fixed tooltip aligned if its trigger moves with the viewport
    if (activeButton) refresh(activeButton, activeText, activeSide);
  });
  document.addEventListener?.('keydown', (event) => {
    // escape dismisses without changing focus
    if (event.key === 'Escape' && activeButton) hide();
  });
  // follow anchors moved by css transitions, like the controls sliding with the sidebar
  document.addEventListener?.('transitionend', (event) => {
    if (activeButton && event.target instanceof Element && event.target.contains(activeButton)) {
      refresh(activeButton, activeText, activeSide);
    }
  }, true);
}

// delegated pointer and focus handlers cover current and future triggers
function bindRoot(root) {
  root.addEventListener('pointerover', (event) => {
    const button = buttonFrom(event.target);
    if (button) refresh(button);
  });

  root.addEventListener('pointerout', (event) => {
    const button = buttonFrom(event.target);
    // movement between the icon and button contents is still inside one trigger
    if (!button || button.contains(event.relatedTarget)) return;
    // retain the message while keyboard focus or the pointer still owns the trigger
    if (button === activeButton && !button.matches(':hover, :focus')) hide();
  });

  root.addEventListener('focusin', (event) => {
    const button = buttonFrom(event.target);
    if (button) refresh(button);
  });

  root.addEventListener('focusout', (event) => {
    const button = buttonFrom(event.target);
    if (!button || button.contains(event.relatedTarget)) return;
    // a pointer hover can outlive keyboard focus
    if (button === activeButton && !button.matches(':hover')) hide();
  });

  // scroll does not bubble, and the list holding the root may scroll rather than the root, so
  // follow any scroll in the capture phase while one of this root's tooltips is open
  document.addEventListener('scroll', () => {
    if (activeButton && root.contains(activeButton)) refresh(activeButton, activeText, activeSide);
  }, { capture: true, passive: true });
}

const api = {
  // info-button callers only clear their own hover messages, never an explicit notice
  hide() {
    if (activeText == null) hide();
  },
  isFor(element) {
    // containers hold child triggers, so hiding a container also clears a child tooltip
    return activeButton != null && element.contains(activeButton);
  },
  refresh(button) {
    // update an open message in place without reopening an unrelated tooltip
    if (button === activeButton) refresh(button);
  },
};

/** button that opens the shared tooltip on hover and focus */
export function createInfoButton(text, className = '') {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = className ? `info-button ${className}` : 'info-button';
  button.dataset.tooltip = text;
  button.setAttribute('aria-label', text);
  button.innerHTML = '<i class="fa-regular fa-circle-info" aria-hidden="true"></i>';
  return button;
}

/** delegated hover/focus tooltips for `.info-button` triggers inside `root` */
export function attachInfoTooltip(root) {
  if (!document.body?.append) return noopTooltip;
  ensureTooltip();
  attachGlobalListeners();

  if (root && !boundRoots.has(root)) {
    boundRoots.add(root);
    bindRoot(root);
  }
  return api;
}

/** open the shared tooltip anchored to `element` with explicit text */
export function showTooltipFor(element, text, side = 'bottom') {
  if (!document.body?.append || !element) return;
  ensureTooltip();
  attachGlobalListeners();
  refresh(element, text, side);
}

/** hide the shared tooltip, or only when it belongs to `element` */
export function hideTooltip(element = null) {
  if (element && (!activeButton || !element.contains(activeButton))) return;
  hide();
}
