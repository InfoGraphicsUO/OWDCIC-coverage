import { openModal } from './modal.js';
import { viewshedDiagram } from './viewshed-diagram.js';
import { DATA_URLS } from './config.js';

const SUMMARY = 'The Fire Camera Coverage Map shows where wildfire detection cameras in Oregon and Washington can see, so partners can review combined coverage across camera networks, find gaps, and plan new sites without conflicts.';

// dated milestones shown down the left edge of the history section
const TIMELINE = Object.freeze([
  Object.freeze({
    date: 'Feb 2022',
    text: 'In February 2022, the Oregon Governor\'s office, BLM, and USFS requested that a work group be formed to establish cooperation between agencies across the state in detection camera efforts. The Oregon Wildfire Detection Camera Interoperability Committee (OWDCIC) was established to bring together partners from agencies that work in structural and wildland fire, emergency management, and the electrical utility sector.',
  }),
  Object.freeze({
    date: '2024',
    text: 'In 2024, under leadership from the USFS the Washington camera interoperability group formed to pursue similar solutions as the Oregon counterpart.',
  }),
]);

// placeholder citation until Leland's final version is ready
// follows gium's order: authors, year, title, publisher, link, last updated
const CITATION = 'University of Oregon InfoGraphics Lab and Oregon Hazards Lab. 2026. Fire Camera Coverage Map: Oregon and Washington. Oregon Wildfire Detection Camera Interoperability Committee. https://infographics.uoregon.edu/fire-camera-coverage-orwa/ Last updated: ';

// last updated is the newest viewshed rebuild across the providers,
// this date only shows if none of the manifests load
const CITATION_FALLBACK_DATE = '9 November 2026';

const VIEWSHED_MANIFESTS = Object.freeze([
  DATA_URLS.viewshedManifest,
  DATA_URLS.panoViewshedManifest,
  DATA_URLS.enviroVisionViewshedManifest,
]);

// reads as "9 November 2026", in UTC so it doesn't land a day early here
const CITATION_DATE_FORMAT = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'long',
  year: 'numeric',
  timeZone: 'UTC',
});

const MISSION ='The OWDCIC\'s mission is to build relationships, increase interoperability and resilience, ensure cross governmental and cross jurisdictional communications and cooperation, and to identify and implement best practices to achieve interoperable fire tools that support response agencies at a statewide scale. The first group of its kind in the nation, the OWDCIC is now serving as a model for new regional and state interoperability workgroups in the Pacific Northwest. Committee work has resulted in opportunities and accomplishments such as development of a statewide combined detection map GIS layer, annual efficacy reporting and elimination of conflicts in siting and permitting between agencies.';

const GOAL = 'The OWDCIC\'s goal is to define and establish true interoperability between camera systems regarding technological products and data products – the work proposed here is targeted to advance this goal.';

const CLOSING = 'Through the work of the OWDCIC and a commitment to collaboration on technology, policy funding opportunities and strengthening relationships between the partners utilizing detection camera platforms in Oregon.';

// draft copy for the data process tab until Leland's final text is ready
const DATA_PROCESS = Object.freeze([
  Object.freeze({
    title: 'What is a viewshed?',
    text: 'A viewshed is the area of ground a camera can see from where it sits. Each shaded area on the map is the terrain we estimate is in a camera\'s line of sight, out to 12 miles.',
  }),
  Object.freeze({
    title: 'Why they matter',
    text: 'Viewsheds show which ground each camera has a direct view of, where several cameras see the same ground, and where no camera can see the ground at all. This helps spot gaps in coverage and plan where new cameras would add the most.',
  }),
  Object.freeze({
    title: 'How they are made',
    text: 'Each camera provider shares where their cameras are and how high they are mounted. We place each camera on a detailed elevation map of the ground and look out in every direction from that height. Any land hidden behind a hill or ridge is left out, and what remains is the camera\'s viewshed.',
  }),
]);

const DATA_PROCESS_CAVEAT = 'These viewsheds are a conservative estimate based on the data provided by camera providers. They only account for bare terrain, not trees, buildings, smoke, or weather, so what a camera can actually see may differ.';

// each organization is its full name, an optional acronym shown after it,
// and optionally its own groups (like UO's labs) listed under it
const ORGANIZATION_GROUPS = Object.freeze([
  Object.freeze({
    title: 'Founding members',
    names: [
      ['University of Oregon, Oregon Hazards Lab', 'UO/OHAZ'],
      ['Bureau of Land Management', 'BLM'],
      ['Oregon Department of Forestry', 'ODF'],
      ['USDA Forest Service', 'USFS'],
    ],
  }),
  Object.freeze({
    title: 'Data contributors, sponsors, and operators',
    names: [
      ['University of Oregon', 'UO', [
        ['Oregon Hazards Lab', 'OHAZ'],
        ['InfoGraphics Lab', 'IGL'],
      ]],
      ['Avista Energy'],
      ['Oregon Department of Forestry', 'ODF'],
      ['Pacific Power'],
      ['Portland General Electric', 'PGE'],
      ['Puget Sound Energy', 'PSE'],
    ],
  }),
]);

export function initAbout() {
  const button = document.getElementById('about-button');
  if (!button) return;

  button.addEventListener('click', () => {
    button.setAttribute('aria-expanded', 'true');
    openAboutModal(() => button.setAttribute('aria-expanded', 'false'));
  });
}

// each tab builds its own panel content the first time the modal opens
const ABOUT_TABS = Object.freeze([
  Object.freeze({
    id: 'overview',
    label: 'Overview',
    build: () => [
      element('p', 'about-modal__lead', SUMMARY),
      section('How it started', timeline()),
      section('Recommended citation', citation()),
    ],
  }),
  Object.freeze({
    id: 'mission',
    label: 'Mission',
    build: () => [
      element('p', '', MISSION),
      callout(GOAL),
      element('p', 'about-modal__closing', CLOSING),
    ],
  }),
  Object.freeze({
    id: 'data-process',
    label: 'Data Process',
    // two columns: what and why on top, then how paired with the diagram
    build: () => {
      const grid = element('div', 'about-modal__data');
      grid.append(
        ...DATA_PROCESS.map(({ title, text }) => section(title, element('p', '', text))),
        viewshedDiagram(),
      );
      return [grid, callout(DATA_PROCESS_CAVEAT)];
    },
  }),
  Object.freeze({
    id: 'partners',
    label: 'Partners',
    build: () => {
      const columns = element('div', 'about-modal__partners');
      for (const group of ORGANIZATION_GROUPS) {
        columns.append(section(group.title, organizationList(group.names)));
      }
      return [columns, labLogo()];
    },
  }),
]);

function openAboutModal(onClose) {
  const { dialog, closeButton } = openModal({
    id: 'about',
    title: 'About',
    closeLabel: 'Close about',
    className: 'about-modal',
    onClose,
  });

  const tabList = element('div', 'about-modal__tabs');
  tabList.setAttribute('role', 'tablist');
  tabList.setAttribute('aria-label', 'About sections');

  const body = element('div', 'modal__body about-modal__body');
  const tabs = [];
  const panels = [];

  for (const { id, label, build } of ABOUT_TABS) {
    const tab = element('button', 'about-modal__tab', label);
    tab.type = 'button';
    tab.id = `about-tab-${id}`;
    tab.setAttribute('role', 'tab');
    tab.setAttribute('aria-controls', `about-panel-${id}`);
    tab.addEventListener('click', () => selectTab(tabs.indexOf(tab)));

    const panel = element('div', 'about-modal__panel');
    panel.id = `about-panel-${id}`;
    panel.setAttribute('role', 'tabpanel');
    panel.setAttribute('aria-labelledby', tab.id);
    panel.append(...build());

    tabs.push(tab);
    panels.push(panel);
  }

  // arrow keys move between tabs, matching the usual tablist pattern
  tabList.addEventListener('keydown', (event) => {
    const current = tabs.indexOf(document.activeElement);
    if (current < 0) return;

    let next = null;
    if (event.key === 'ArrowRight') next = (current + 1) % tabs.length;
    if (event.key === 'ArrowLeft') next = (current - 1 + tabs.length) % tabs.length;
    if (event.key === 'Home') next = 0;
    if (event.key === 'End') next = tabs.length - 1;
    if (next === null) return;

    event.preventDefault();
    selectTab(next);
    tabs[next].focus();
  });

  function selectTab(index) {
    tabs.forEach((tab, i) => {
      const selected = i === index;
      tab.classList.toggle('is-active', selected);
      tab.setAttribute('aria-selected', `${selected}`);
      tab.tabIndex = selected ? 0 : -1;
      panels[i].classList.toggle('is-active', selected);
    });
    body.scrollTop = 0;
  }

  // tabs share the header row, between the title and the close button
  tabList.append(...tabs);
  closeButton.before(tabList);
  body.append(...panels);
  dialog.append(body);
  selectTab(0);
}

function section(title, ...children) {
  const node = element('section', 'about-modal__section');
  node.append(element('h3', 'about-modal__heading', title), ...children);
  return node;
}

function timeline() {
  const list = element('ol', 'about-modal__timeline');
  for (const { date, text } of TIMELINE) {
    const item = element('li', 'about-modal__milestone');
    item.append(element('span', 'about-modal__date', date), element('p', '', text));
    list.append(item);
  }
  return list;
}

// the date starts as the fallback and swaps to the newest manifest date once they load
function citation() {
  const date = element('span', '', CITATION_FALLBACK_DATE);
  const node = element('p', '', CITATION);
  node.append(date, '.');

  latestViewshedDate().then((latest) => {
    if (latest) date.textContent = CITATION_DATE_FORMAT.format(latest);
  });
  return node;
}

// a manifest that fails to load is skipped so the others still count
async function latestViewshedDate() {
  const manifests = await Promise.all(VIEWSHED_MANIFESTS.map((url) =>
    fetch(url).then((response) => (response.ok ? response.json() : null)).catch(() => null),
  ));
  const times = manifests.map((manifest) => Date.parse(manifest?.generated_utc)).filter(Number.isFinite);
  return times.length ? new Date(Math.max(...times)) : null;
}

function callout(text) {
  const node = element('blockquote', 'about-modal__goal');
  node.append(element('p', '', text));
  return node;
}

// the full InfoGraphics Lab logo, faded into the bottom-left of the partners tab and linked to the lab's site
function labLogo() {
  const link = element('a', 'about-modal__lab-logo');
  link.href = 'https://infographics.uoregon.edu/';
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  link.append(Object.assign(document.createElement('img'), {
    src: 'img/logos/IGL_MIDDLE_WHITE_UO_1200.png',
    alt: 'UO InfoGraphics Lab',
  }));
  return link;
}

function organizationList(names) {
  const list = element('ul', 'about-modal__orgs');
  for (const [name, acronym, groups] of names) {
    const item = element('li', '', name);
    if (acronym) item.append(' ', element('span', 'about-modal__acronym', acronym));
    if (groups) item.append(organizationList(groups));
    list.append(item);
  }
  return list;
}

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}
