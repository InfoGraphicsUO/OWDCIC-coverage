// the timeline opens on the latest year and this many before it, e.g. 2016–2026
const DEFAULT_YEARS_BACK = 10;

/**
 * two-handle year range over the map for the Fire history layer
 * it stays hidden until a fire history row is switched on and its data gives it a year range
 * onRangeChange receives { start, end } whenever either handle moves
 * onShowOutsideChange receives the checkbox state when the person flips it
 */
export function initFireHistoryTimeline(container, { onRangeChange, onShowOutsideChange }) {
  const element = document.createElement('section');
  element.className = 'fire-timeline';
  element.setAttribute('aria-label', 'Fire history timeline');
  // the bar stays in the page so it can slide in and out; inert keeps it out of reach while closed
  element.inert = true;

  const yearLabel = document.createElement('output');
  yearLabel.className = 'fire-timeline__year';
  // each year keeps its own fixed slot either side of the dash, so nothing in the label moves
  const yearSlot = (name) => {
    const slot = document.createElement('span');
    slot.className = `fire-timeline__year-slot fire-timeline__year-slot--${name}`;
    const text = document.createElement('span');
    slot.append(text);
    return { slot, text };
  };
  const startYear = yearSlot('start');
  const endYear = yearSlot('end');
  const dash = document.createElement('span');
  dash.textContent = '–';
  yearLabel.append(startYear.slot, dash, endYear.slot);

  const createHandle = (name) => {
    const input = document.createElement('input');
    input.type = 'range';
    input.className = `fire-timeline__slider fire-timeline__slider--${name}`;
    input.step = '1';
    input.setAttribute('aria-label', name === 'start' ? 'First fire year' : 'Last fire year');
    return input;
  };
  const startSlider = createHandle('start');
  const endSlider = createHandle('end');

  // the colored bar sits under both handles: the selected years between them, the rest outside
  const rail = document.createElement('div');
  rail.className = 'fire-timeline__rail';
  rail.setAttribute('aria-hidden', 'true');

  const ticks = document.createElement('div');
  ticks.className = 'fire-timeline__ticks';
  ticks.setAttribute('aria-hidden', 'true');

  const sliders = document.createElement('div');
  sliders.className = 'fire-timeline__sliders';
  sliders.append(rail, startSlider, endSlider);

  const track = document.createElement('div');
  track.className = 'fire-timeline__track';
  track.append(sliders, ticks);

  const outsideToggle = document.createElement('input');
  outsideToggle.type = 'checkbox';
  outsideToggle.id = 'fire-timeline-outside';
  const outsideLabel = document.createElement('label');
  outsideLabel.className = 'fire-timeline__outside';
  outsideLabel.htmlFor = outsideToggle.id;
  outsideLabel.append(outsideToggle, 'Show years outside of currently selected range in grey color');

  element.append(yearLabel, track, outsideLabel);
  container.append(element);

  let firstYear = null;
  let lastYear = null;
  let wanted = false;
  // until a handle is moved, the range follows the latest years as data arrives
  let moved = false;

  const start = () => Number(startSlider.value);
  const end = () => Number(endSlider.value);
  const fraction = (year) => (lastYear === firstYear ? 1 : (year - firstYear) / (lastYear - firstYear));

  function render() {
    // a single year still shows as a range, e.g. 2026–2026, so the label keeps its layout
    startYear.text.textContent = String(start());
    endYear.text.textContent = String(end());
    element.style.setProperty('--range-start', fraction(start()));
    element.style.setProperty('--range-end', fraction(end()));
    // both handles can meet on one year; the one that can still move away from the other sits on top
    startSlider.classList.toggle('is-front', start() === lastYear);
  }

  function renderTicks() {
    ticks.replaceChildren();
    for (let tickYear = firstYear; tickYear <= lastYear; tickYear += 1) {
      const tick = document.createElement('span');
      // the two-digit year keeps every tick readable in a narrow bar
      tick.textContent = `'${String(tickYear).slice(-2)}`;
      tick.style.setProperty('--tick', fraction(tickYear));
      ticks.append(tick);
    }
  }

  function syncOpen() {
    const open = wanted && firstYear !== null;
    element.classList.toggle('is-open', open);
    element.inert = !open;
  }

  const notify = () => onRangeChange({ start: start(), end: end() });

  // a handle can't pass the other one
  startSlider.addEventListener('input', () => {
    moved = true;
    if (start() > end()) startSlider.value = String(end());
    render();
    notify();
  });
  endSlider.addEventListener('input', () => {
    moved = true;
    if (end() < start()) endSlider.value = String(start());
    render();
    notify();
  });

  outsideToggle.addEventListener('change', () => {
    element.classList.toggle('shows-outside', outsideToggle.checked);
    onShowOutsideChange(outsideToggle.checked);
  });

  return {
    // each data file widens the range to cover its own years
    includeYears(years) {
      const known = years.filter(Number.isFinite);
      if (!known.length) return;
      firstYear = Math.min(firstYear ?? Infinity, ...known);
      lastYear = Math.max(lastYear ?? -Infinity, ...known);
      for (const slider of [startSlider, endSlider]) {
        slider.min = String(firstYear);
        slider.max = String(lastYear);
      }
      if (moved) {
        // set the end first so a widened range never puts start past it
        endSlider.value = String(Math.min(Math.max(end(), firstYear), lastYear));
        startSlider.value = String(Math.min(Math.max(start(), firstYear), end()));
      } else {
        endSlider.value = String(lastYear);
        startSlider.value = String(Math.max(firstYear, lastYear - DEFAULT_YEARS_BACK));
      }
      renderTicks();
      syncOpen();
      render();
      notify();
    },

    setVisible(visible) {
      wanted = visible;
      syncOpen();
    },

    showsOutside() {
      return outsideToggle.checked;
    },

    range() {
      return firstYear === null ? null : { start: start(), end: end() };
    },

    years() {
      return firstYear === null ? null : { first: firstYear, last: lastYear };
    },
  };
}
