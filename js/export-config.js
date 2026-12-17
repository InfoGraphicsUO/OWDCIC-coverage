import { openModal } from './modal.js';
import { createDisclosure, idFromLabel } from './disclosure.js';

// the class on <body> that hides the map's own panels and controls while the export is framed
const FRAMING_CLASS = 'is-framing-export';
// the grey-out switch keeps its last setting for the next export
let greyOutside = true;
// CSS pixels kept between the framed selection and the frame's edges and cards
const FIT_GAP = 16;
// how far out the map may go while framing a selection too large for its usual limits
const FIT_MIN_ZOOM = 3;

/**
 * the "Edit map export" step before a map export
 *
 * the dialog leaves a window open onto the live map, so the user drags and zooms the real map
 * to frame the export, and its switches drive the Layers tab's own checkboxes
 * renderOverlay draws the export's cards for a map raster size, shown over the window as they'll sit;
 * it resolves { image, cards, margins } with the cards' boxes and margins as shares of the image
 * outsideMask, given for an area selection, greys the map outside it until finish is called
 * bounds, the selection's [[west, south], [east, north]], is framed once the cards first draw,
 * clear of them, up to maxZoom; the map's zoom and pan limits loosen if it needs more room
 * basemap gets and sets the map's basemap, for the picker under the layers
 * Export resolves done with the window's rectangle on the map canvas and a finish to call once
 * the export is drawn; Cancel, Escape and the close button put the layers and view back and
 * resolve null
 */
export function openExportConfig({
  map,
  renderOverlay,
  outsideMask = null,
  bounds = null,
  maxZoom = 11,
  basemap = null,
  legend = document.getElementById('legend'),
  basemapPicker = document.getElementById('basemap-picker'),
}) {
  const canvas = map.getCanvas();
  const savedView = {
    center: map.getCenter(),
    zoom: map.getZoom(),
    bearing: map.getBearing(),
    pitch: map.getPitch(),
    padding: map.getPadding(),
  };
  const toggles = legendToggles(legend);
  const savedLayers = new Map(toggles.filter(({ children }) => !children).map(({ input }) => [input, input.checked]));
  // display switches on a row, like the viewsheds' Color-code
  const savedOptions = new Map([...legend.querySelectorAll('.legend-switch')].map((button) => [button, isOn(button)]));
  const savedBasemap = basemap?.get();
  const savedLimits = { minZoom: map.getMinZoom(), maxBounds: map.getMaxBounds() };
  // the selection is framed when the first cards are drawn, unless the user has moved the map by then
  let framePending = Boolean(bounds);
  let userFramed = false;
  const stopFraming = (event) => {
    if (event?.originalEvent) userFramed = true;
  };
  map.on('movestart', stopFraming);

  let result = null;
  let resolveDone;
  const done = new Promise((resolve) => { resolveDone = resolve; });

  const { overlay, backdrop, dialog, close } = openModal({
    id: 'export-config',
    title: 'Edit map export',
    closeLabel: 'Cancel map export',
    className: 'export-config',
    onClose() {
      document.body.classList.remove(FRAMING_CLASS);
      window.removeEventListener('click', blockMapClicks, true);
      window.removeEventListener('resize', cutWindow);
      resizeObserver.disconnect();
      stopSync();
      map.off('moveend', drawCards);
      map.off('movestart', stopFraming);
      if (!result) restore();
      resolveDone(result);
    },
  });

  // the export's legend and results cards, over the window but outside the clipped dialog
  const cards = document.createElement('div');
  cards.className = 'export-config__cards';
  cards.setAttribute('aria-hidden', 'true');
  overlay.append(cards);
  let cardsRequest = 0;

  const body = document.createElement('div');
  body.className = 'export-config__body';

  const features = document.createElement('section');
  features.className = 'export-config__features';
  features.setAttribute('aria-labelledby', 'export-config-features');
  const featuresHeading = document.createElement('h3');
  featuresHeading.id = 'export-config-features';
  featuresHeading.textContent = 'Map features';
  const { list, stopSync } = buildToggleList(legend, toggles, () => drawCards());
  const basemapRow = basemap && createBasemapRow(basemapPicker, basemap.get(), changeBasemap);
  if (basemapRow) list.append(basemapRow);
  features.append(featuresHeading, list);

  const extent = document.createElement('section');
  extent.className = 'export-config__extent';
  extent.setAttribute('aria-labelledby', 'export-config-extent');
  const extentHeader = document.createElement('div');
  extentHeader.className = 'export-config__extent-header';
  const extentHeading = document.createElement('h3');
  extentHeading.id = 'export-config-extent';
  extentHeading.textContent = 'Map report preview';
  extentHeader.append(extentHeading, createZoomButtons());
  const frame = document.createElement('div');
  frame.className = 'export-config__frame';
  frame.dataset.exportFrame = '';
  const note = document.createElement('p');
  note.className = 'export-config__note';
  note.textContent = 'Drag and zoom the map to frame your export. The way the map looks here will be reflected in your export.';
  extent.append(extentHeader, note, frame);
  if (outsideMask) extent.append(createGreyOutRow());

  body.append(features, extent);

  const footer = document.createElement('div');
  footer.className = 'modal__footer';
  const buttons = document.createElement('div');
  buttons.className = 'modal__buttons export-config__buttons';
  const cancelButton = document.createElement('button');
  cancelButton.type = 'button';
  cancelButton.className = 'modal__button modal__button--secondary';
  cancelButton.textContent = 'Cancel';
  const exportButton = document.createElement('button');
  exportButton.type = 'button';
  exportButton.className = 'modal__button';
  exportButton.dataset.exportConfigConfirm = '';
  exportButton.textContent = 'Export';
  buttons.append(cancelButton, exportButton);
  footer.append(buttons);
  dialog.append(body, footer);

  cancelButton.addEventListener('click', close);
  exportButton.addEventListener('click', () => {
    result = {
      crop: frameCrop(),
      finish: () => {
        outsideMask?.hide();
        restoreLimits();
      },
    };
    close();
  });

  document.body.classList.add(FRAMING_CLASS);

  // the middle of the map beside the panels moves to the middle of the frame, so the frame
  // opens on what the user was looking at
  const viewCenter = map.project(map.getCenter());
  const frameBox = frame.getBoundingClientRect();
  const canvasBox = canvas.getBoundingClientRect();
  map.panBy([
    viewCenter.x - (frameBox.left - canvasBox.left + frameBox.width / 2),
    viewCenter.y - (frameBox.top - canvasBox.top + frameBox.height / 2),
  ], { duration: 0 });

  // a click through the window would pick a new area and close this step under the user
  window.addEventListener('click', blockMapClicks, true);

  // the window follows the frame as the dialog slides in and when the page resizes
  const resizeObserver = new ResizeObserver(cutWindow);
  resizeObserver.observe(frame);
  window.addEventListener('resize', cutWindow);
  dialog.addEventListener('animationend', cutWindow);
  cutWindow();

  // the legend can gain a row as the view changes, like current fire perimeters coming into view
  map.on('moveend', drawCards);

  if (outsideMask && greyOutside) setGreyOutside(true);

  // the map's own zoom buttons are hidden while framing, so these sit above the frame instead
  function createZoomButtons() {
    const group = document.createElement('div');
    group.className = 'export-config__zoom';
    for (const [text, label, zoom] of [['+', 'Zoom in', () => map.zoomIn()], ['\u2212', 'Zoom out', () => map.zoomOut()]]) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'export-config__zoom-button';
      button.textContent = text;
      button.setAttribute('aria-label', label);
      button.title = label;
      button.addEventListener('click', () => {
        userFramed = true;
        zoom();
      });
      group.append(button);
    }
    return group;
  }

  // a switch under the frame, in the same style as the layer switches
  function createGreyOutRow() {
    const row = document.createElement('div');
    row.className = 'export-config__row export-config__grey-out';
    const labelled = document.createElement('label');
    labelled.className = 'export-config__toggle';
    const toggle = document.createElement('input');
    toggle.type = 'checkbox';
    toggle.className = 'export-config__switch';
    toggle.checked = greyOutside;
    toggle.addEventListener('change', () => {
      greyOutside = toggle.checked;
      setGreyOutside(toggle.checked);
    });
    const label = document.createElement('span');
    label.className = 'export-config__label';
    label.textContent = 'Grey out the map outside the selected area';
    labelled.append(toggle, label);
    row.append(labelled);
    return row;
  }

  // the legend's swatches follow the basemap, so the cards redraw once the new one has drawn
  async function changeBasemap(value) {
    try {
      await basemap.set(value);
    } catch (error) {
      console.error('OWDCIC export basemap change failed', error);
    }
    map.once('idle', drawCards);
  }

  async function setGreyOutside(on) {
    try {
      if (on) await outsideMask.show();
      else outsideMask.hide();
    } catch (error) {
      console.error('OWDCIC export grey-out failed', error);
    }
    // the legend gains or loses its grey row
    drawCards();
  }

  function blockMapClicks(event) {
    if (canvas.parentElement?.contains(event.target)) event.stopPropagation();
  }

  // the backdrop and dialog are clipped around the frame, so the map shows and takes input through it
  function cutWindow() {
    const box = frame.getBoundingClientRect();
    backdrop.style.clipPath = clipAround(box, overlay.getBoundingClientRect());
    dialog.style.clipPath = clipAround(box, dialog.getBoundingClientRect());
    Object.assign(cards.style, {
      left: `${box.left}px`,
      top: `${box.top}px`,
      width: `${box.width}px`,
      height: `${box.height}px`,
    });
    drawCards();
  }

  // redraws the cards at the export's own pixel size, then shrinks them to the window, so they
  // take the same share of the map as in the export; later calls replace earlier ones
  function drawCards() {
    if (typeof renderOverlay !== 'function') return;
    const request = ++cardsRequest;
    requestAnimationFrame(async () => {
      if (request !== cardsRequest || !overlay.isConnected) return;
      const box = frame.getBoundingClientRect();
      const scale = canvas.width / (canvas.clientWidth || canvas.width);
      try {
        const drawn = await renderOverlay({
          sourceWidth: Math.round(box.width * scale),
          sourceHeight: Math.round(box.height * scale),
        });
        if (request !== cardsRequest || !drawn?.image) return;
        cards.replaceChildren(drawn.image);
        if (framePending && !userFramed) {
          framePending = false;
          frameSelection(drawn);
        }
      } catch (error) {
        console.error('OWDCIC export card preview failed', error);
      }
    });
  }

  // fits the selection in the frame, inside the export's margins and clear of its cards and title;
  // each can be cleared by keeping the selection above or below it or beside it, so every mix is
  // tried and the closest view wins
  async function frameSelection({ cards: cardBoxes = [], margins = {} }) {
    // the frame is measured once the dialog has finished sliding in
    await Promise.all(dialog.getAnimations().map((animation) => animation.finished.catch(() => {})));
    if (!overlay.isConnected || userFramed || map.isMoving()) return;
    const box = frame.getBoundingClientRect();
    const canvasBox = canvas.getBoundingClientRect();
    const edges = {
      top: box.top - canvasBox.top,
      right: canvasBox.right - box.right,
      bottom: canvasBox.bottom - box.bottom,
      left: box.left - canvasBox.left,
    };
    const base = {
      top: edges.top + (margins.top ?? 0) * box.height + FIT_GAP,
      right: edges.right + (margins.right ?? 0) * box.width + FIT_GAP,
      bottom: edges.bottom + (margins.bottom ?? 0) * box.height + FIT_GAP,
      left: edges.left + (margins.left ?? 0) * box.width + FIT_GAP,
    };

    // the usual limits would stop a large selection short of fitting
    map.setMaxBounds(null);
    map.setMinZoom(FIT_MIN_ZOOM);
    let best = null;
    for (let mask = 0; mask < 2 ** cardBoxes.length; mask += 1) {
      const padding = { ...base };
      cardBoxes.forEach((card, index) => {
        if (mask & (1 << index)) {
          // a card in the bottom half is cleared from above, one in the top half (the title) from below
          if (card.top + card.bottom > 1) {
            padding.bottom = Math.max(padding.bottom, edges.bottom + (1 - card.top) * box.height + FIT_GAP);
          } else {
            padding.top = Math.max(padding.top, edges.top + card.bottom * box.height + FIT_GAP);
          }
        } else if (card.left + card.right < 1) {
          padding.left = Math.max(padding.left, edges.left + card.right * box.width + FIT_GAP);
        } else {
          padding.right = Math.max(padding.right, edges.right + (1 - card.left) * box.width + FIT_GAP);
        }
      });
      // a mix that leaves no room for the selection can't frame it
      if (padding.left + padding.right >= canvasBox.width - FIT_GAP) continue;
      if (padding.top + padding.bottom >= canvasBox.height - FIT_GAP) continue;
      const camera = map.cameraForBounds(bounds, { padding, maxZoom });
      if (camera && (!best || camera.zoom > best.zoom)) best = { ...camera, padding };
    }
    if (!best) {
      restoreLimits();
      return;
    }

    // the limits stay loosened only as far as this view needs
    if (best.zoom >= savedLimits.minZoom) restoreLimits();
    else map.setMinZoom(Math.max(FIT_MIN_ZOOM, Math.floor(best.zoom)));
    // the camera's center is for its own padding, which the map keeps until its next padded move
    map.jumpTo(best);
  }

  function restoreLimits() {
    map.setMinZoom(savedLimits.minZoom);
    map.setMaxBounds(savedLimits.maxBounds);
  }

  // the frame on the map canvas, in the canvas's CSS pixels
  function frameCrop() {
    const box = frame.getBoundingClientRect();
    const canvasBox = canvas.getBoundingClientRect();
    return {
      x: box.left - canvasBox.left,
      y: box.top - canvasBox.top,
      width: box.width,
      height: box.height,
    };
  }

  function restore() {
    for (const [input, checked] of savedLayers) {
      if (input.checked !== checked) setLegendCheckbox(input, checked);
    }
    for (const [button, on] of savedOptions) {
      if (isOn(button) !== on) button.click();
    }
    outsideMask?.hide();
    restoreLimits();
    if (basemap && basemap.get() !== savedBasemap) {
      basemap.set(savedBasemap).catch((error) => console.error('OWDCIC basemap restore failed', error));
    }
    map.jumpTo(savedView);
  }

  return { close, done };
}

// the Layers tab's rows in order, each with its checkbox, and group rows with their children
function legendToggles(legend) {
  const toggles = [];
  for (const row of legend.querySelectorAll('.legend-row')) {
    const input = row.querySelector(':scope > input[type="checkbox"]');
    if (input) toggles.push({ row, input });
  }
  for (const toggle of toggles) {
    const groupElement = toggle.row.closest('.legend-group');
    if (toggle.row.classList.contains('legend-group__parent') && groupElement) {
      toggle.children = toggles.filter(({ row }) => row !== toggle.row && groupElement.contains(row));
    }
  }
  return toggles;
}

// mirrors the Layers tab: its sections, then a switch for each layer and group
function buildToggleList(legend, toggles, onSync) {
  const list = document.createElement('div');
  list.className = 'export-config__list';
  const switches = [];
  const sync = () => {
    // a group with only some layers on sits halfway, as its switch does in Layers on a phone
    let changed = false;
    for (const { input, toggle, refresh } of switches) {
      if (toggle.checked !== input.checked || toggle.indeterminate !== input.indeterminate) changed = true;
      toggle.checked = input.checked;
      toggle.indeterminate = input.indeterminate;
      if (refresh()) changed = true;
    }
    // writing only on a change keeps other scripts watching the page, like the icon kit, quiet
    if (changed) onSync();
  };

  const byRow = new Map(toggles.map((toggle) => [toggle.row, toggle]));
  const appendRows = (container, source) => {
    for (const row of source.querySelectorAll('.legend-row')) {
      const entry = byRow.get(row);
      if (!entry) continue;
      // a layer switched here changes what the export's legend lists
      const item = createToggleRow(entry, () => {
        sync();
        onSync();
      });
      switches.push({ input: entry.input, ...item });
      container.append(item.row);
    }
  };

  for (const child of legend.children) {
    if (!child.classList.contains('legend-section')) {
      appendRows(list, child);
      continue;
    }
    const name = child.querySelector('.disclosure__toggle')?.textContent ?? '';
    const sectionToggles = toggles.filter(({ row }) => child.contains(row));
    const section = createDisclosure(name, {
      id: `export-config-section-${idFromLabel(name)}`,
      className: 'export-config__section',
      // sections with a layer on start open, like they do in Layers
      open: sectionToggles.some(({ input }) => input.checked || input.indeterminate),
    });
    appendRows(section.items, child);
    list.append(section.element);
  }

  sync();

  // Layers relabels and recolors rows after the fact, like fire history naming its years once
  // its data loads or Color-code recoloring the viewsheds, so the list copies each change
  let pending = false;
  const observer = new MutationObserver(() => {
    if (pending) return;
    pending = true;
    requestAnimationFrame(() => {
      pending = false;
      sync();
    });
  });
  observer.observe(legend, {
    subtree: true,
    childList: true,
    characterData: true,
    attributeFilter: ['style', 'class', 'src', 'aria-checked', 'data-export-label'],
  });
  return { list, stopSync: () => observer.disconnect() };
}

function createToggleRow({ row: source, input, children }, onChange) {
  const row = document.createElement('div');
  row.className = 'export-config__row';
  // the label holds the switch, symbol and name; a display option sits beside it, outside the name
  const labelled = document.createElement('label');
  labelled.className = 'export-config__toggle';
  if (source.classList.contains('legend-group__child')) row.classList.add('export-config__row--child');

  const toggle = document.createElement('input');
  toggle.type = 'checkbox';
  toggle.className = 'export-config__switch';
  toggle.addEventListener('change', () => {
    setLegendCheckbox(input, toggle.checked);
    onChange();
  });
  labelled.append(toggle);

  // group rows show no symbol in Layers either; their layers each have one
  const visual = source.querySelector(':scope > .legend-visual');
  const sourceLabel = source.querySelector('.legend-label');
  let symbol = null;
  let symbolSource = '';
  const label = document.createElement('span');
  label.className = 'export-config__label';
  // copies the row's current name and symbol; true when either changed
  const refresh = () => {
    let changed = false;
    const text = sourceLabel?.textContent.trim() ?? '';
    if (label.textContent !== text) {
      label.textContent = text;
      changed = true;
    }
    if (!visual || children || visual.outerHTML === symbolSource) return changed;
    symbolSource = visual.outerHTML;
    const next = copySymbol(visual);
    if (symbol) symbol.replaceWith(next);
    else label.before(next);
    symbol = next;
    return true;
  };
  labelled.append(label);
  refresh();
  row.append(labelled);

  // a display option on the Layers row, like Color-code, gets the same switch here
  const option = source.querySelector(':scope > .legend-switch');
  if (option) row.append(createOptionSwitch(option));
  return { row, toggle, refresh };
}

// a dropdown of the Basemap tab's choices, under the layers
function createBasemapRow(picker, current, onChange) {
  const choices = [...(picker?.querySelectorAll('input[name="basemap"]') ?? [])];
  if (!choices.length) return null;
  const row = document.createElement('div');
  row.className = 'export-config__row export-config__basemap';
  const label = document.createElement('label');
  label.className = 'export-config__label';
  label.htmlFor = 'export-config-basemap';
  label.textContent = 'Basemap';
  const select = document.createElement('select');
  select.id = 'export-config-basemap';
  select.className = 'export-config__select';
  for (const input of choices) {
    const option = document.createElement('option');
    option.value = input.value;
    option.textContent = input.closest('label')?.querySelector('.basemap-picker__label')?.textContent.trim() || input.value;
    option.disabled = input.disabled;
    select.append(option);
  }
  select.value = current;
  select.addEventListener('change', () => onChange(select.value));
  row.append(label, select);
  return row;
}

// a copy of a Layers row's display switch that presses the original, so its setting and map follow
function createOptionSwitch(original) {
  const button = original.cloneNode(true);
  button.addEventListener('click', () => {
    original.click();
    button.setAttribute('aria-checked', original.getAttribute('aria-checked'));
  });
  return button;
}

// a Layers symbol for the list, without the status semantics it carries in Layers
function copySymbol(visual) {
  const symbol = visual.cloneNode(true);
  symbol.removeAttribute('tabindex');
  symbol.removeAttribute('role');
  symbol.setAttribute('aria-hidden', 'true');
  return symbol;
}

function isOn(button) {
  return button.getAttribute('aria-checked') === 'true';
}

// sets a Layers checkbox through its own change handler, so groups, filters and the map follow
function setLegendCheckbox(input, checked) {
  input.checked = checked;
  input.indeterminate = false;
  input.dispatchEvent(new Event('change'));
}

// a clip path covering the element with a hole where the frame sits, in the element's coordinates
function clipAround(box, element) {
  const left = box.left - element.left;
  const top = box.top - element.top;
  const right = left + box.width;
  const bottom = top + box.height;
  // the outer ring reaches past the element so its shadow isn't clipped away
  const pad = 64;
  return `polygon(evenodd, -${pad}px -${pad}px, calc(100% + ${pad}px) -${pad}px, calc(100% + ${pad}px) calc(100% + ${pad}px), -${pad}px calc(100% + ${pad}px), -${pad}px -${pad}px, `
    + `${left}px ${top}px, ${right}px ${top}px, ${right}px ${bottom}px, ${left}px ${bottom}px, ${left}px ${top}px)`;
}
