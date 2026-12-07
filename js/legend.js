import { createDisclosure, idFromLabel } from './disclosure.js';
import { attachInfoTooltip } from './info-tooltip.js';

/**
 * renders controls immediately, then connects them after Mapbox layers exist
 * one item may control several Mapbox layer IDs
 * grouped items keep one parent checkbox synchronized with their child layers
 * hidden top-level items stay bound for later reveal but do not occupy the legend DOM
 */
export function initLegend(items) {
  const legend = document.getElementById('legend');
  if (!legend) {
    throw new Error('Legend container #legend is missing');
  }

  // rebuild the visible list before providers and map layers finish loading
  legend.replaceChildren();

  // keep a flat label lookup for row updates and a separate ordered list for DOM placement
  const bindings = [];
  const topLevelBindings = [];

  // one delegated tooltip controller handles buttons added with each row
  const infoTooltip = attachInfoTooltip(legend);
  let activeMap;

  // map code that derives layers from several rows listens for any toggle
  const changeListeners = new Set();
  const notifyChange = () => {
    for (const listener of changeListeners) listener();
  };

  const title = document.createElement('h2');
  title.className = 'legend-title';
  title.textContent = 'Map layers';
  legend.append(title);

  const groupBindings = [];
  const sections = [];
  let sectionName;
  let section = null;
  let container = legend;
  for (const item of items) {
    // each new section opens a collapsible block; rows without one go straight in the legend
    if (item.section !== sectionName) {
      sectionName = item.section;
      section = sectionName ? createLegendSection(legend, sectionName) : null;
      if (section) sections.push(section);
      container = section?.items ?? legend;
    }

    if (Array.isArray(item.children) && item.children.length > 0) {
      // groups contribute their parent and each child to the same update lookup
      const group = createLegendGroup(item, () => activeMap, notifyChange);
      for (const binding of [group.parent, ...group.children]) binding.section = section;
      bindings.push(group.parent, ...group.children);
      groupBindings.push(group);
      group.element.hidden = item.hidden === true;
      topLevelBindings.push({ item, element: group.element, container });

      // omitted rows can be inserted later at their original position
      if (!group.element.hidden) container.append(group.element);
      continue;
    }

    const binding = createLegendRow(item, () => activeMap, undefined, notifyChange);
    binding.section = section;
    bindings.push(binding);
    binding.row.hidden = item.hidden === true;
    topLevelBindings.push({ item, element: binding.row, container });

    // keep initially hidden controls out of layout and accessibility navigation
    if (!binding.row.hidden) container.append(binding.row);
  }

  const findBinding = (label) =>
    bindings.find(({ item }) => item.label === label);

  const sectionHasLayerOn = (section) =>
    bindings.some((binding) => binding.section === section && binding.checkbox.checked);

  // a section starts open when a layer in it starts on, so the list order doesn't matter
  for (const section of sections) section.setOpen(sectionHasLayerOn(section));

  return {
    connect(map) {
      activeMap = map;

      // checkboxes may have changed before the map was ready, so apply their current state now
      for (const { checkbox, item } of bindings) {
        setLayersVisible(map, item.layerIds, checkbox.checked);
      }

      for (const group of groupBindings) group.syncParent();
      notifyChange();
    },

    // listener runs after every checkbox or programmatic visibility change
    onChange(listener) {
      changeListeners.add(listener);
      return () => changeListeners.delete(listener);
    },

    isChecked(label) {
      return findBinding(label)?.checkbox.checked === true;
    },

    // programmatic toggle shares the checkbox handler so UI and map stay in sync
    // returns false when no row has this label
    setVisible(label, visible) {
      const binding = findBinding(label);
      if (!binding) return false;
      binding.setChecked(visible);

      // a layer switched on by code, like a filter preset, shows its section open in Layers
      // switching it off closes the section again once nothing in it is on
      const { section } = binding;
      if (visible) section?.openFromCode();
      else if (section && !sectionHasLayerOn(section)) section.closeFromCode();
      return true;
    },

    setHidden(label, hidden) {
      const binding = topLevelBindings.find(({ item }) => item.label === label);
      if (!binding) return;
      binding.element.hidden = hidden;
      if (hidden) {
        // a detached row cannot keep a tooltip visible at its old screen position
        if (infoTooltip.isFor(binding.element)) infoTooltip.hide();

        // remove from layout and accessibility navigation until explicitly revealed
        binding.element.remove();
        return;
      }

      const { container } = binding;
      if (binding.element.parentElement === container) return;

      // reinsert before the next visible sibling to preserve the configured layer order
      const next = topLevelBindings
        .slice(topLevelBindings.indexOf(binding) + 1)
        .find(({ element }) => element.parentElement === container)?.element;
      container.insertBefore(binding.element, next ?? null);
    },

    // changes the text a row shows; the row keeps answering to its original label
    setDisplayLabel(label, text) {
      const labelSpan = findBinding(label)?.labelSpan;
      if (labelSpan) labelSpan.textContent = text;
    },

    // shares the row's swatch with a second color, split diagonally; null goes back to one color
    setSwatchSplit(label, split) {
      const swatch = findBinding(label)?.swatch;
      if (!swatch) return;
      swatch.classList.toggle('legend-swatch--split', Boolean(split));
      swatch.style.setProperty('--legend-swatch-split-color', split?.color ?? '');
      swatch.style.setProperty('--legend-swatch-split-opacity', split ? `${(split.opacity ?? 1) * 100}%` : '');
    },

    // the PNG export reads this in place of the visible label, for state the label can't show
    setExportLabel(label, text) {
      const row = findBinding(label)?.row;
      if (row) row.dataset.exportLabel = text;
    },

    updateInfo(label, text) {
      // only rows with provider notes get a tooltip trigger
      const infoButton = findBinding(label)?.infoButton;
      if (!infoButton) return;

      // keep the accessible name and hover text sourced from the same provider message
      infoButton.dataset.tooltip = text;
      infoButton.setAttribute('aria-label', text);
      infoTooltip.refresh(infoButton);
    },

    updateSwatchColor(label, color, { image = null } = {}) {
      // viewshed colors change with the selected basemap
      const swatch = findBinding(label)?.swatch;
      if (!swatch) return;

      // CSS variables let one swatch style follow runtime basemap changes
      swatch.style.setProperty('--legend-swatch-color', color);
      setSwatchImage(swatch, image);
    },

    setLoading(label, loading) {
      // keep slow provider loads visible in the layer list
      const visual = findBinding(label)?.visual;
      if (!visual) return;

      visual.classList.toggle('legend-visual--loading', loading);
      if (loading) {
        // announce the provider state through the visual beside its layer label
        visual.setAttribute('role', 'status');
        visual.setAttribute('aria-label', `Loading ${label}`);
      } else if (!visual.classList.contains('legend-visual--error')) {
        // keep error semantics if a retry clears only the loading state
        visual.removeAttribute('role');
        visual.removeAttribute('aria-label');
      }
    },

    setError(label, message) {
      // keep provider failures visible without interrupting map use
      const visual = findBinding(label)?.visual;
      if (!visual) return;

      visual.classList.remove('legend-visual--loading');
      visual.classList.add('legend-visual--error');

      // the visual is keyboard reachable because its tooltip contains the failure detail
      visual.dataset.tooltip = message;
      visual.setAttribute('aria-label', message);
      visual.removeAttribute('role');
      visual.tabIndex = 0;
    },

    clearError(label) {
      // a later successful load should replace an earlier transient failure
      const visual = findBinding(label)?.visual;
      if (!visual?.classList.contains('legend-visual--error')) return;

      visual.classList.remove('legend-visual--error');
      visual.removeAttribute('data-tooltip');
      visual.removeAttribute('aria-label');
      visual.removeAttribute('role');
      visual.removeAttribute('tabindex');
    },
  };
}

// a section heading that collapses its rows; collapsing hides the controls, not the map layers
function createLegendSection(legend, name) {
  // code only closes a section it opened itself, so one the user opened stays open
  let openedByCode = false;
  const section = createDisclosure(name, {
    id: `legend-section-${idFromLabel(name)}`,
    className: 'legend-section',
    onToggle: () => { openedByCode = false; },
  });
  legend.append(section.element);

  return {
    items: section.items,
    setOpen: section.setOpen,
    openFromCode() {
      if (!section.items.hidden) return;
      section.setOpen(true);
      openedByCode = true;
    },
    closeFromCode() {
      if (!openedByCode) return;
      section.setOpen(false);
      openedByCode = false;
    },
  };
}

function createLegendGroup(item, getMap, notifyChange) {
  // group rows keep provider toggles under one parent
  const element = document.createElement('section');
  element.className = 'legend-group';

  // children are assigned below before the parent callback can be triggered by the user
  let children = [];

  const parent = createLegendRow(item, getMap, (checked, map) => {
    // parent changes apply to every child layer as one operation
    for (const child of children) {
      child.checkbox.checked = checked;

      if (map) setLayersVisible(map, child.item.layerIds, checked);
    }

    syncParent();
  }, notifyChange);
  
  parent.row.classList.add('legend-group__parent');
  element.append(parent.row);

  if (Array.isArray(item.keyItems)) {
    // show the shape or color key once above the grouped provider rows
    const key = document.createElement('div');
    key.className = 'legend-group__key';

    for (const keyItem of item.keyItems) {
      const entry = document.createElement('span');
      entry.className = 'legend-group__key-item';

      const symbol = document.createElement('span');
      symbol.className =
        `legend-camera-symbol legend-camera-symbol--${keyItem.shape}`;
      // the text label carries the meaning; the shape is only a visual cue
      symbol.setAttribute('aria-hidden', 'true');

      const label = document.createElement('span');
      label.textContent = keyItem.label;
      entry.append(symbol, label);
      key.append(entry);
    }

    element.append(key);
  }

  const childContainer = document.createElement('div');
  childContainer.className = 'legend-group__children';
  children = item.children.map((childItem) => {
    const child = createLegendRow(childItem, getMap, (checked, map) => {
      // a child toggle changes only its own map layers, then recomputes the parent state
      if (map) setLayersVisible(map, childItem.layerIds, checked);
      syncParent();
    }, notifyChange);
    child.row.classList.add('legend-group__child');
    childContainer.append(child.row);
    return child;
  });

  element.append(childContainer);

  // expose every child toggle through the parent checkbox's controlled-elements list
  parent.checkbox.setAttribute(
    'aria-controls',
    children.map(({ checkbox }) => checkbox.id).join(' ')
  );

  function syncParent() {
    const checkedCount = children.filter(({ checkbox }) => checkbox.checked).length;

    // indeterminate communicates a partial child selection to both sighted and screen-reader users
    parent.checkbox.checked = checkedCount === children.length;
    parent.checkbox.indeterminate = checkedCount > 0 && checkedCount < children.length;
  }

  syncParent();
  return { element, parent, children, syncParent };
}

function createLegendRow(item, getMap, onToggle, notifyChange) {
  const row = document.createElement('div');
  row.className = 'legend-row';
  // readers like the export use the full label, which a shorter display label may not show
  row.setAttribute('data-legend-label', item.label);

  const checkbox = document.createElement('input');
  checkbox.type = 'checkbox';
  checkbox.id = `legend-${item.label.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;
  checkbox.checked = item.visible !== false;
  const applyToggle = () => {
    // map setup is deferred, so store checkbox state in the DOM until connect applies it
    const map = getMap();
    if (onToggle) {
      onToggle(checkbox.checked, map);
    } else if (map) {
      setLayersVisible(map, item.layerIds, checkbox.checked);
    }

    notifyChange?.();
  };

  checkbox.addEventListener('change', applyToggle);

  // programmatic toggles reuse the manual path because set checked fires no change event
  const setChecked = (checked) => {
    checkbox.checked = checked;

    // a programmatic set clears any partial-group state left on the box
    checkbox.indeterminate = false;
    applyToggle();
  };

  // camera markers take precedence over generic swatches, then fall back to a remote icon
  const swatch = item.swatchColor ? createLegendSwatch(item) : null;
  const icon =
    createCameraLegendIcon(item) ?? swatch ?? createLegendIcon(item.iconUrl);
  const visual = createLegendVisual(icon, item.loading === true, item.label);

  const label = document.createElement('span');
  label.textContent = item.displayLabel ?? item.label;

  const labelText = document.createElement('label');
  labelText.htmlFor = checkbox.id;
  labelText.className = 'legend-label';
  labelText.append(label);

  row.append(checkbox, visual);

  let infoButton;
  if (item.infoText !== undefined) {
    infoButton = document.createElement('button');
    infoButton.type = 'button';
    infoButton.className = 'info-button legend-info';

    // the button label supplies the provider note to assistive technology
    infoButton.innerHTML = '<i class="fa-regular fa-circle-info" aria-hidden="true"></i>';
    infoButton.dataset.tooltip = item.infoText;
    infoButton.setAttribute('aria-label', item.infoText);
    infoButton.addEventListener('click', (event) => event.stopPropagation());
  }

  row.append(labelText);
  if (item.switch) row.append(createLegendSwitch(item.switch));
  if (infoButton) row.append(infoButton);
  return { checkbox, infoButton, item, labelSpan: label, row, setChecked, swatch, visual };
}

// a display option for the row's layers, separate from its visibility checkbox
function createLegendSwitch({ label, description, checked, onChange }) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'legend-switch';
  button.setAttribute('role', 'switch');
  button.setAttribute('aria-checked', String(checked));
  button.title = description;

  const text = document.createElement('span');
  text.textContent = label;

  const track = document.createElement('span');
  track.className = 'legend-switch__track';
  track.setAttribute('aria-hidden', 'true');

  button.append(text, track);
  button.addEventListener('click', (event) => {
    // like the info button, keep the click to this control and off the row
    event.stopPropagation();
    const next = button.getAttribute('aria-checked') !== 'true';
    button.setAttribute('aria-checked', String(next));
    onChange(next);
  });

  return button;
}

function createCameraLegendIcon(item) {
  if (Array.isArray(item.groupColors)) {
    // grouped markers summarize more than one provider color in a single legend row
    const icon = document.createElement('span');
    icon.className = 'legend-camera-group-symbol';
    icon.setAttribute('aria-hidden', 'true');
    for (const color of item.groupColors) {
      const colorBlock = document.createElement('span');
      colorBlock.style.background = color;
      icon.append(colorBlock);
    }

    return icon;
  }

  if (!item.markerColor) return null;

  // one marker color can be paired with one or more shapes
  const icon = document.createElement('span');
  icon.className = 'legend-camera-symbols';
  icon.style.setProperty('--legend-marker-color', item.markerColor);
  icon.setAttribute('aria-hidden', 'true');

  for (const shape of item.markerShapes || ['triangle', 'circle']) {
    const symbol = document.createElement('span');
    symbol.className = `legend-camera-symbol legend-camera-symbol--${shape}`;
    icon.append(symbol);
  }

  return icon;
}

function createLegendVisual(icon, loading, label) {
  const visual = document.createElement('span');
  visual.className = 'legend-visual';

  const loader = document.createElement('span');
  loader.className = 'legend-loader';

  // decorative indicator; the visual wrapper carries the status text
  loader.setAttribute('aria-hidden', 'true');

  const error = document.createElement('span');
  error.className = 'legend-error';
  error.textContent = '!';

  // error text is repeated in the wrapper's accessible label
  error.setAttribute('aria-hidden', 'true');

  visual.append(icon, loader, error);
  if (loading) {
    visual.classList.add('legend-visual--loading');
    visual.setAttribute('role', 'status');
    visual.setAttribute('aria-label', `Loading ${label}`);
  }

  return visual;
}

// swatch or marker image for a layer, shared with the popups so both show the same symbol
export function createLegendSymbol(item) {
  return item.swatchColor ? createLegendSwatch(item) : createLegendIcon(item.iconUrl);
}

function createLegendIcon(iconUrl) {
  const icon = document.createElement('img');
  icon.className = 'legend-icon';
  icon.src = iconUrl;

  // checkbox and visible label already name the layer
  icon.alt = '';
  return icon;
}

function createLegendSwatch(item) {
  const swatch = document.createElement('span');
  const classes = ['legend-swatch'];

  // shape, border and extra classes let CSS distinguish fills from point marks
  if (item.swatchShape === 'circle') classes.push('legend-swatch--circle');
  if (item.swatchBorder === false) classes.push('legend-swatch--fill');
  if (item.swatchClass) classes.push(item.swatchClass);
  if (item.swatchOpacity !== undefined) {
    classes.push('legend-swatch--translucent');
    swatch.style.setProperty('--legend-swatch-opacity', `${item.swatchOpacity * 100}%`);
  }
  swatch.className = classes.join(' ');
  swatch.style.setProperty('--legend-swatch-color', item.swatchColor);
  setSwatchImage(swatch, item.swatchImage);
  swatch.setAttribute('aria-hidden', 'true');
  return swatch;
}

function setSwatchImage(swatch, image) {
  // an inline url resolves from the page, where a CSS variable would resolve from the stylesheet
  swatch.style.backgroundImage = image ? `url("${image}")` : '';
  swatch.classList.toggle('legend-swatch--image', Boolean(image));
}

function setLayersVisible(map, layerIds, visible) {
  // Mapbox visibility is expressed as a layout value, not a boolean
  const visibility = visible ? 'visible' : 'none';

  for (const layerId of layerIds) {
    // some configured layers are optional or not installed at this map state
    if (map.getLayer(layerId)) {
      map.setLayoutProperty(layerId, 'visibility', visibility);
    }
  }
}
