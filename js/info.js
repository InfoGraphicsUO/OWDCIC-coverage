import { openModal } from './modal.js';
import { revealPanel } from './about.js';
import { LATEST_UPDATE } from './config.js';
import { anchorSlug, formatAnchor } from './anchor-links.js';

// the Info splash: a short welcome, the latest camera update, and "How do I ___?" tutorials
// it opens by itself on a first visit and again after each new LATEST_UPDATE, and the
// banner's Info button opens it any time

const TITLE = 'Welcome to Fire Camera Coverage';
const INTRO = 'This interactive map shows what wildfire detection cameras in Oregon and Washington can see, so partners can review combined coverage across camera networks, find gaps, and plan new sites without conflicts.';
const LEARN_MORE = 'Learn more about the project';

// the LATEST_UPDATE date the visitor last saw the splash for
const SEEN_KEY = 'owdcic-info-seen-update';

// copy marks a picture of a control as [[name]]; each name is drawn by CONTROLS below
// steps are list items, sections are [heading, paragraphs] pairs
const TUTORIALS = Object.freeze([
  Object.freeze({
    id: 'explore',
    label: 'use and explore the website',
    columns: [
      [
        ['Exploring data and locating specific areas', [
          'On the sidebar, there are three specific tabs. The [[coverage-report]] tab allows you to view specific areas, divisions, cameras, or government boundaries and find statistics about camera coverage within those areas. If you want to find a location not represented by a coverage report, simply click the [[search]] search button over the map to search and zoom to a specific location (or coordinates!).',
        ]],
        ['Exploring and modifying the appearance of the map', [
          'There are two other tabs on the sidebar. [[layers]] allows you to turn on or off different map features, and also functions as a legend to better understand what is represented on the map. There are many layers we have that are off by default, so we encourage you to explore this tab and experiment with map features. [[basemap]] allows you to modify the appearance of the underlying map. We have three available: our default [[basemap-default]] green basemap, a [[basemap-satellite]] satellite basemap, and a [[basemap-simple]] simple white basemap. The satellite basemap might be more helpful for locating real features like mountains and forests, and the simple basemap might be more helpful for making layers on the map pop and feel less cluttered. All of these map modifications can be edited when exporting a print report as well!',
        ]],
      ],
      [
        ['Learning who and what is behind the creation of this map', [
          'Either click the [[about]] button in the banner in the map view or click [[learn-more]] in this current view. The About page features information about the goals and mission of the project, who is behind the project, the underlying data powering this project, explanations of camera viewsheds, and more.',
        ]],
      ],
    ],
  }),
  Object.freeze({
    id: 'print-report',
    label: 'create a print report for a specific area',
    steps: [
      'On the sidebar in the [[coverage-report]] tab, click the type of area you\'d like to analyze, like [[row-federal-land]] and then [[row-national-forest]].',
      'Then, click the specific sub-area you\'d like to see, like [[row-deschutes]] (or choose an "All" option to see an overview of all sub-areas).',
      'Once you\'ve selected your area, choose [[export-as]] on the analysis panel on the right. For an "All" option, then pick [[map-report]].',
      '(Optional) Edit the map layers or view before accessing your print report. Then click [[export]].',
      'Export the report in the format of your choosing: [[download-png]] or [[download-pdf]].',
    ],
    desktopOnly: 'Print reports are made on a computer.',
    video: 'img/tutorials/print-report.mp4',
    caption: 'A video demonstration showing a print report for Deschutes National Forest',
  }),
  Object.freeze({
    id: 'summary-report',
    label: 'create a summary report for a group of areas',
    steps: [
      'On the sidebar in the [[coverage-report]] tab, click the type of area you\'d like to compare, like [[row-federal-land]] and then [[row-national-forest]].',
      'Choose an option marked with [[report-icon]], like [[row-all-forests]]. The panel on the right shows the combined coverage for the whole group.',
      'Choose [[export-as]] on the analysis panel on the right.',
      'Pick [[full-report]] for a report with an overview map, a table comparing every area, and coverage and land status for each area. [[summary-csv]] downloads the same numbers as a spreadsheet.',
      '(Optional) Edit the map layers or drag and zoom the overview map. Then click [[export]].',
      'Look through the report pages, then click [[download-pdf]].',
    ],
    desktopOnly: 'Summary reports are made on a computer.',
    video: 'img/tutorials/summary-report.mp4',
    caption: 'A video demonstration showing a summary report for All National Forests',
  }),
  Object.freeze({
    id: 'tilt',
    label: 'tilt the map for a 3D view',
    steps: [
      'Zoom in on an area with mountains or valleys, like Mount Hood, by scrolling over the map. The map draws the terrain in 3D, so tilting shows it best when you\'re zoomed in close.',
      'Hold the right mouse button (or hold Ctrl and the left mouse button) and drag up to tilt the map. Drag left or right to turn it. On a touchscreen, drag up or down with two fingers.',
      'Look around from different angles to see how ridges and valleys shape what each camera can see.',
      'The [[compass]] compass shows which way is north. Click it to turn north back to the top, or click [[home]] to go back to the default flat view of both states.',
    ],
    video: 'img/tutorials/tilt.mp4',
    caption: 'A video demonstration showing a tilted 3D view of Mount Hood',
  }),
]);

// small pictures of the site's own controls, drawn with the same colors and icons;
// [class modifier, label text, Font Awesome icon or null, accessible name for icon-only ones]
const CONTROLS = Object.freeze({
  'coverage-report': ['rail', 'Coverage report', 'pulse'],
  layers: ['rail', 'Layers', 'fa-layer-group'],
  basemap: ['rail', 'Basemap', 'fa-map'],
  search: ['map', null, 'fa-magnifying-glass', 'Search'],
  home: ['map', null, 'fa-earth-americas', 'Reset map view'],
  compass: ['map', null, 'compass', 'Compass'],
  about: ['banner', 'About'],
  'learn-more': ['secondary', LEARN_MORE],
  'export-as': ['primary', 'Export as…'],
  export: ['primary', 'Export'],
  'download-png': ['primary', 'Download PNG'],
  'download-pdf': ['primary', 'Download PDF'],
  'row-federal-land': ['row row-step', 'Federal land'],
  'row-national-forest': ['row row-step', 'National Forest'],
  'row-deschutes': ['row', 'Deschutes National Forest'],
  'row-all-forests': ['row row-report', 'All National Forests', 'fa-file-pdf'],
  'report-icon': ['icon', null, 'fa-file-pdf', 'PDF report icon'],
  'full-report': ['option', 'Full summary report (PDF)', 'fa-file-pdf'],
  'summary-csv': ['option', 'Summary data (CSV)', 'fa-file-csv'],
  'map-report': ['option', 'Map report', 'fa-map'],
  'basemap-default': ['swatch', null, 'outdoors', 'Default basemap'],
  'basemap-satellite': ['swatch', null, 'satellite', 'Satellite basemap'],
  'basemap-simple': ['swatch', null, 'simple', 'Simple basemap'],
});

/**
 * wires the banner's Info button and opens the splash on a first visit or a new update
 * openCamera(name) selects that camera on the map, after the splash has closed
 * autoOpen is false when the page was opened from a shared link, so the link's view shows first
 */
export function initInfo({ openCamera, autoOpen = true }) {
  const button = document.getElementById('info-button');
  if (!button) return;

  const openInfo = () => {
    button.setAttribute('aria-expanded', 'true');
    markSeen();
    openInfoModal({
      openCamera,
      onClose: () => button.setAttribute('aria-expanded', 'false'),
    });
  };
  button.addEventListener('click', openInfo);

  if (autoOpen && !seenLatest()) openInfo();
}

// the visitor's storage, or the tab's when that's blocked (as in some embedded frames),
// so blocked storage shows the splash once per tab instead of on every load
function storage() {
  for (const name of ['localStorage', 'sessionStorage']) {
    try {
      const store = window[name];
      store.getItem(SEEN_KEY);
      return store;
    } catch {
      // blocked; try the next
    }
  }
  return null;
}

function seenLatest() {
  try {
    return storage()?.getItem(SEEN_KEY) === LATEST_UPDATE.date;
  } catch {
    return false;
  }
}

function markSeen() {
  try {
    storage()?.setItem(SEEN_KEY, LATEST_UPDATE.date);
  } catch {
    // nothing to remember it in
  }
}

function openInfoModal({ openCamera, onClose }) {
  const { overlay, dialog, close } = openModal({
    id: 'info',
    title: TITLE,
    closeLabel: 'Close info',
    className: 'about-modal',
    onClose,
  });
  overlay.classList.add('info-modal');
  dialog.classList.add('info-modal__dialog');

  // clicking Learn more swaps this dialog for About
  const showAbout = () => {
    close();
    document.getElementById('about-button')?.click();
  };

  const body = element('div', 'modal__body about-modal__body');
  const panel = element('div', 'about-modal__panel is-active info-modal__panel');

  const intro = element('div', 'info-modal__intro');
  const learnMore = element('button', 'modal__button modal__button--secondary info-modal__learn-more', LEARN_MORE);
  learnMore.type = 'button';
  learnMore.addEventListener('click', showAbout);
  intro.append(element('p', 'about-modal__lead info-modal__lead', INTRO), learnMore);

  const tutorialHost = element('div', 'info-modal__tutorial');
  const { heading, select } = tutorialPicker();
  const views = TUTORIALS.map((tutorial) => tutorialView(tutorial, showAbout));
  tutorialHost.append(...views.map(({ node }) => node));

  panel.append(intro, latestUpdate(openCamera, close), heading, tutorialHost);
  body.append(panel);
  dialog.append(body);

  function show(id, animate) {
    for (const view of views) {
      const active = view.id === id;
      view.node.hidden = !active;
      if (view.video) {
        if (active) playVideo(view.video);
        else view.video.pause();
      }
    }
    if (animate && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      revealPanel(views.find((view) => view.id === id).node);
    }
  }

  select.addEventListener('change', () => {
    fitSelect(select);
    show(select.value, true);
  });
  show(select.value, false);
  // fonts may still be loading on a first visit, so fit again once they're in
  requestAnimationFrame(() => fitSelect(select));
  document.fonts?.ready.then(() => fitSelect(select));
  if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches) revealPanel(panel);
}

// "Latest update" callout; each {camera} is a link that closes the splash and opens the camera
function latestUpdate(openCamera, close) {
  const node = element('blockquote', 'about-modal__goal info-modal__update');
  const heading = element('h3', 'info-modal__update-heading', 'Latest update');
  const date = new Date(`${LATEST_UPDATE.date}T12:00:00`);
  if (!Number.isNaN(date.getTime())) {
    const time = element('time', 'info-modal__update-date',
      date.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' }));
    time.dateTime = LATEST_UPDATE.date;
    heading.append(' ', time);
  }

  const text = element('p');
  LATEST_UPDATE.text.split(/\{([^}]+)\}/).forEach((part, index) => {
    if (!part) return;
    if (index % 2 === 0) {
      text.append(part);
      return;
    }
    const link = element('a', 'info-modal__camera-link', part);
    link.href = formatAnchor('camera', anchorSlug(part)) || '?';
    link.addEventListener('click', (event) => {
      // plain clicks stay on the page; modified clicks open the link in a new tab
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
      event.preventDefault();
      close();
      openCamera(part);
    });
    text.append(link);
  });

  node.append(heading, text);
  return node;
}

// "How do I [tutorial] ?" with the tutorial picked from a dropdown inside the heading
function tutorialPicker() {
  const heading = element('h3', 'about-modal__heading info-modal__question');
  const label = element('label', 'info-modal__question-label', 'How do I');
  label.htmlFor = 'info-tutorial';
  const field = element('span', 'info-modal__select-wrap');
  const select = element('select', 'info-modal__select');
  select.id = 'info-tutorial';
  for (const { id, label: text } of TUTORIALS) {
    const option = element('option', '', text);
    option.value = id;
    select.append(option);
  }
  field.append(select);
  heading.append(label, ' ', field, element('span', 'info-modal__question-mark', '?'));
  return { heading, select };
}

// a select is as wide as its longest option, so it's sized to the picked one to read
// as part of the sentence
let measureContext = null;
function fitSelect(select) {
  const style = getComputedStyle(select);
  measureContext ??= document.createElement('canvas').getContext('2d');
  measureContext.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
  const text = select.options[select.selectedIndex]?.textContent ?? '';
  const padding = parseFloat(style.paddingLeft) + parseFloat(style.paddingRight);
  select.style.width = `${Math.ceil(measureContext.measureText(text).width + padding + 2)}px`;
}

function tutorialView(tutorial, showAbout) {
  const node = element('div', `info-modal__view info-modal__view--${tutorial.id}`);
  node.dataset.tutorial = tutorial.id;

  if (tutorial.columns) {
    node.classList.add('info-modal__columns');
    for (const column of tutorial.columns) {
      const col = element('div', 'info-modal__column');
      for (const [title, paragraphs] of column) {
        const section = element('section', 'about-modal__section info-modal__section');
        section.append(element('h4', 'info-modal__subheading', title),
          ...paragraphs.map((text) => withControls(element('p'), text, showAbout)));
        col.append(section);
      }
      node.append(col);
    }
    return { id: tutorial.id, node, video: null };
  }

  node.classList.add('info-modal__steps-layout');
  const steps = element('ol', 'info-modal__steps');
  // phones hide Export as…, so the report tutorials point to a computer there
  if (tutorial.desktopOnly) {
    node.prepend(element('p', 'info-modal__desktop-note', tutorial.desktopOnly));
  }
  for (const text of tutorial.steps) steps.append(withControls(element('li'), text, showAbout));

  const figure = element('figure', 'info-modal__demo');
  const video = document.createElement('video');
  video.className = 'info-modal__video';
  video.src = tutorial.video;
  video.poster = tutorial.video.replace(/\.mp4$/, '.jpg');
  video.muted = true;
  video.loop = true;
  video.playsInline = true;
  video.controls = true;
  video.preload = 'none';
  video.setAttribute('aria-label', tutorial.caption);
  figure.append(video, element('figcaption', '', tutorial.caption));

  node.append(steps, figure);
  return { id: tutorial.id, node, video };
}

// starts the picked tutorial's video unless the visitor prefers less motion
function playVideo(video) {
  if (video.preload === 'none') video.preload = 'auto';
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  video.play().catch(() => {
    // autoplay refused: the controls are there to start it
  });
}

// fills node with text, turning each [[name]] into a picture of that control
function withControls(node, text, showAbout) {
  text.split(/\[\[([a-z-]+)\]\]/).forEach((part, index) => {
    if (index % 2 === 0) {
      if (part) node.append(part);
      return;
    }
    node.append(control(part, showAbout));
  });
  return node;
}

function control(name, showAbout) {
  const spec = CONTROLS[name];
  if (!spec) return document.createTextNode(name);
  const [kind, label, icon, accessibleName] = spec;
  const node = element('span', kind.split(' ').map((k) => `info-ui--${k}`).concat('info-ui').join(' '));

  if (kind === 'swatch') {
    node.classList.add(`basemap-picker__preview--${icon}`);
  } else if (icon === 'pulse') {
    node.append(element('span', 'info-ui__pulse'));
  } else if (icon === 'compass') {
    node.append(element('span', 'info-ui__compass'));
  } else if (icon) {
    const glyph = element('i', `fa-solid ${icon}`);
    glyph.setAttribute('aria-hidden', 'true');
    node.append(glyph);
  }
  if (label) node.append(element('span', 'info-ui__label', label));

  if (accessibleName) {
    node.setAttribute('role', 'img');
    node.setAttribute('aria-label', accessibleName);
  }

  // the Learn more picture is the one that also works, since it's in this view
  if (name === 'learn-more') {
    const button = element('button', node.className);
    button.type = 'button';
    button.append(...node.childNodes);
    button.addEventListener('click', showAbout);
    return button;
  }
  return node;
}

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}
