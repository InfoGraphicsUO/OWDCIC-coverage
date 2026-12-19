import { openModal } from './modal.js';
import { viewshedDiagram } from './viewshed-diagram.js';
import { partnersNetwork } from './partners-network.js';
import { DATA_URLS } from './config.js';

// the map's name leads the summary in bold
const SUMMARY_NAME = 'The Fire Camera Coverage Map';
const SUMMARY = ' is an interactive GIS tool that combines the viewsheds of wildfire detection cameras across Oregon and Washington into one visual layer. Instead of using separate portals for each camera network, this map brings together networks from state agencies, utilities, and the Oregon Hazards Lab.';

const PURPOSE = 'As wildfire seasons get longer and more severe in the Pacific Northwest, quickly detecting new fires is essential to prevent small fires from becoming major disasters. In the past, agencies, utilities, and others set up wildfire detection cameras on their own, creating a fragmented view of regional coverage. The Oregon Wildfire Detection Camera Interoperability Committee (OWDCIC) was created to close this gap and shift efforts to a unified regional strategy. The main goal? Ensure every camera, current or new, strengthens wildfire monitoring, detection, and response.';

// each point is [lead-in, text], shown as a bold lead-in followed by its sentence
const MAP_USES = Object.freeze([
  ['Eliminating blind spots', 'By layering camera viewsheds over different terrains, planners can spot high-risk areas, wildland-urban edges, and remote spaces without camera coverage.'],
  ['Preventing siting and permitting conflicts', 'Agencies can use the map early in planning to coordinate tower locations, shared communications hubs, and permits based on land ownership boundaries, avoiding competition for the same site or overlapping funding.'],
  ['Improving incident response', 'During active fires, dispatchers and incident commanders can use the map to speed up verification and right-size resources across agencies.'],
  ['Aligning resources', 'Data from the combined coverage layer gives local governments, utilities, and state agencies solid evidence to combine funding for areas that need more coverage.'],
]);

const MAP_USES_CLOSING = 'This project shows that different technologies and agencies can work together as one early-warning system, guiding multi-state wildfire cooperation across the West.';

// dated milestones shown down the left edge of the timeline section
const TIMELINE = Object.freeze([
  Object.freeze({
    date: '2022',
    text: 'In February 2022, Oregon launched the first Interoperability Committee. The Oregon Governor\'s Office, the Bureau of Land Management (BLM), and the U.S. Forest Service (USFS) asked agencies to join forces and form the Oregon Wildfire Detection Camera Interoperability Committee (OWDCIC). This was the first group like this in the country. OWDCIC brought together fire agencies, emergency managers, and electric utilities to coordinate detection efforts statewide.',
  }),
  Object.freeze({
    date: '2024',
    text: 'In 2024, the program expanded into Washington. Following Oregon\'s example, the USFS led the creation of a similar group in Washington to help coordinate camera networks in the region and share technical solutions between the two states.',
  }),
   Object.freeze({
    date: '2026',
    text: 'The collaborative mapping effort expanded with the development and launch of an interactive web map in Dec 2026. The map brings together wildfire detection camera data across Oregon and Washington, models visibility using GIS viewsheds, and provides detailed coverage reports for a variety of geographic areas.',
  }),
]);

// follows gium's order: authors, year, title, link, last updated
const CITATION = 'University of Oregon InfoGraphics Lab and Oregon Hazards Lab. 2026. <i>Fire Camera Coverage Map: Oregon and Washington</i>. https://FireCamCoverage.uoregon.edu  Last updated: ';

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

const MISSION = 'As the nation\'s first group of its kind, OWDCIC brings together fire agencies, emergency managers, and utility partners to build a strong, interoperable detection network. Its work is guided by a clear set of priorities and outcomes:';

const PRIORITIES = Object.freeze([
  ['Unify statewide coverage', 'Maintain a combined GIS detection map layer that gives all response partners a single, accurate picture of camera visibility and blind spots.'],
  ['Break down agency silos', 'Foster direct communication and collaboration across local, state, federal, and tribal jurisdictions. This helps connect structural fire, wildland fire, emergency management, and electric utilities.'],
  ['Achieve true system interoperability', 'Set shared standards for camera hardware and data products so feeds, alerts, and mapping tools work smoothly across platforms.'],
  ['Eliminate conflicts', 'Coordinate camera placement early to avoid duplicate coverage, resolve permitting issues, and maximize infrastructure investments.'],
  ['Measure performance', 'Support annual efficacy reports to track detection speed, operational value, and network reliability.'],
  ['Align resources', 'Pool and coordinate resources and policy strategies to sustainably expand detection infrastructure across the Pacific Northwest.'],
]);

// draft copy for the data process tab until Leland's final text is ready
const DATA_PROCESS = Object.freeze([
  Object.freeze({
    title: 'What is a viewshed?',
    text: 'A viewshed is the estimated area of ground that can be seen from a camera. The colored areas on the map show each camera\'s estimated viewshed.',
  }),
  Object.freeze({
    title: 'Why they matter',
    text: 'Viewsheds show where camera coverage is estimated to overlap and where gaps may exist. This helps identify where new cameras could improve coverage.',
  }),
  Object.freeze({
    title: 'How they are made',
    text: 'Each camera provider shares the location and mounting height of their cameras. We place each camera on a digital elevation map and calculate what ground is visible from that height in every direction, up to 12 miles away. We exclude ground hidden behind hills or ridges to determine each camera\'s viewshed.',
  }),
]);

const DATA_PROCESS_CAVEAT = 'These viewsheds are a conservative estimate based on the data provided by camera providers. They only account for bare terrain, not trees, buildings, smoke, or weather, so what a camera can actually see may differ.';

// data sources tab, laid out like the Data Sources tabs in GIUM and Western Migrations:
// headed groups of citations, "Publisher (Year). Title. Note. Available at: links."
// each citation is [text, ...links] with links as [label, url]; SOURCES.md has the
// full record, including files kept outside the repo
const SERVICE = 'ArcGIS service';

const DATA_SOURCE_GROUPS = Object.freeze([
  Object.freeze({
    title: 'Camera Data',
    citations: [
      ['ALERTWest (2026). Camera locations, mounting heights, and live camera images. Camera list and images updated live.',
        ['alertwest.live', 'https://alertwest.live/']],
      ['Pano AI (2026). Camera locations and mounting heights provided by Portland General Electric, Pacific Power, the Washington Department of Natural Resources, Puget Sound Energy, and Avista Utilities. Live images through each owner\'s Wildfire Watch viewer.',
        ['PGE', 'https://portlandgeneral.wildfirewatch.com/'],
        ['Pacific Power', 'https://pacificpower.wildfirewatch.com/'],
        ['WA DNR', 'https://wadnr.wildfirewatch.com/'],
        ['Puget Sound Energy', 'https://pse.wildfirewatch.com/'],
        ['Avista', 'https://avista.wildfirewatch.com/']],
      ['Oregon Department of Forestry (2026). EnviroVision detection camera locations and mounting heights.'],
      ['National Historic Lookout Register and Forest Fire Lookout Association. Standing fire lookouts of Oregon and Washington.',
        ['firelookout.org', 'https://firelookout.org/lookouts/us/or/']],
    ],
  }),
  Object.freeze({
    title: 'Fire Data',
    citations: [
      ['National Interagency Fire Center. Wildland Fire Interagency Geospatial Services (WFIGS) Current Incident Locations and Current Interagency Perimeters. Updated live.',
        ['Incident locations', 'https://services3.arcgis.com/T4QMspbfLg3qTGWY/arcgis/rest/services/WFIGS_Incident_Locations_Current/FeatureServer/0'],
        ['Perimeters', 'https://services3.arcgis.com/T4QMspbfLg3qTGWY/arcgis/rest/services/WFIGS_Interagency_Perimeters_Current/FeatureServer/0']],
      ['National Interagency Fire Center. Interagency Fire Perimeter History (through 2019), and WFIGS Interagency Perimeters and Incident Locations (2020 on). Wildfires of 100 acres or more since 2016.',
        ['Perimeter history', 'https://services3.arcgis.com/T4QMspbfLg3qTGWY/arcgis/rest/services/InterAgencyFirePerimeterHistory_All_Years_View/FeatureServer/0'],
        ['WFIGS perimeters', 'https://services3.arcgis.com/T4QMspbfLg3qTGWY/arcgis/rest/services/WFIGS_Interagency_Perimeters/FeatureServer/0'],
        ['WFIGS incident locations', 'https://services3.arcgis.com/T4QMspbfLg3qTGWY/arcgis/rest/services/WFIGS_Incident_Locations/FeatureServer/0']],
      ['Watch Duty. Prescribed Fires. Updated live.',
        [SERVICE, 'https://services5.arcgis.com/VNhSlpl1umSknM3q/arcgis/rest/services/Watch_Duty_Prescribed_Fires/FeatureServer/0']],
      ['Pacific Northwest Quantitative Wildfire Risk Assessment 2025 (NWCC). Annual burn probability.',
        [SERVICE, 'https://imagery.geoplatform.gov/iipp/rest/services/Fire_Aviation/USFS_NWCC_PNW_30m_2025_BurnProbability/ImageServer']],
    ],
  }),
  Object.freeze({
    title: 'Land Ownership Data',
    citations: [
      ['U.S. Geological Survey. Protected Areas Database of the United States (PAD-US), fee managers and federal fee managers.',
        ['Fee managers', 'https://services.arcgis.com/v01gqwM5QqNysAAi/arcgis/rest/services/Fee_Managers_PADUS/FeatureServer/0'],
        ['Federal fee managers', 'https://services.arcgis.com/v01gqwM5QqNysAAi/arcgis/rest/services/Federal_Fee_Managers_Authoritative_PADUS/FeatureServer/0']],
      ['USDA Forest Service. Forest System Boundaries and Basic Ownership.',
        ['Forest boundaries', 'https://apps.fs.usda.gov/arcx/rest/services/EDW/EDW_ForestSystemBoundaries_01/MapServer/0'],
        ['Ownership', 'https://apps.fs.usda.gov/arcx/rest/services/EDW/EDW_BasicOwnership_02/MapServer/0']],
      ['National Park Service. Regional and Park Boundaries.',
        [SERVICE, 'https://services.arcgis.com/xOi1kZaI0eWDREZv/ArcGIS/rest/services/NPS_Regional_and_Park_Boundary/FeatureServer/1']],
      ['U.S. Census Bureau. TIGERweb American Indian reservations and off-reservation trust lands.',
        ['Reservations', 'https://tigerweb.geo.census.gov/arcgis/rest/services/TIGERweb/AIANNHA/MapServer/2'],
        ['Trust lands', 'https://tigerweb.geo.census.gov/arcgis/rest/services/TIGERweb/AIANNHA/MapServer/3']],
    ],
  }),
  Object.freeze({
    title: 'Boundary and Infrastructure Data',
    citations: [
      ['U.S. Census Bureau. TIGERweb state, county, state legislative, and congressional district boundaries.',
        ['States and counties', 'https://tigerweb.geo.census.gov/arcgis/rest/services/TIGERweb/State_County/MapServer'],
        ['Legislative districts', 'https://tigerweb.geo.census.gov/arcgis/rest/services/TIGERweb/Legislative/MapServer']],
      ['Bonneville Power Administration (2025). Investor-owned utility service area boundaries. Boundaries are approximate and accuracy varies by utility.',
        ['data-bpagis.hub.arcgis.com', 'https://data-bpagis.hub.arcgis.com/datasets/91859004b3a145489e5f73ae21ff60cf']],
      ['U.S. Electric Power Transmission Lines (2024).',
        [SERVICE, 'https://services2.arcgis.com/FiaPA4ga0iQKduv3/arcgis/rest/services/US_Electric_Power_Transmission_Lines/FeatureServer/0']],
      ['Oregon Department of Forestry. Protection district boundaries.',
        [SERVICE, 'https://services.arcgis.com/uUvqNMGPm7axC2dD/arcgis/rest/services/District_Boundaries/FeatureServer/1']],
      ['Oregon Department of Forestry (2023). Oregon Rangeland Protection Associations. Published through Oregon Explorer.',
        ['arcgis.com', 'https://www.arcgis.com/home/item.html?id=291ab6964ed8413caeb6c9af89e1fdf6']],
      ['Washington Department of Natural Resources. Administrative regions.',
        [SERVICE, 'https://gis.dnr.wa.gov/site3/rest/services/Public_Boundaries/WADNR_PUBLIC_Cadastre_OpenData/MapServer/3']],
      ['National Interagency Fire Center (2026). US Wildland Fire Service Boundaries, current as of September 2026.',
        ['nifc.maps.arcgis.com', 'https://nifc.maps.arcgis.com/home/item.html?id=bf689fb0155c45fab386970d779c18cd']],
    ],
  }),
  Object.freeze({
    title: 'Basemap Data',
    citations: [
      ['U.S. Geological Survey. 3D Elevation Program 1/3 arc-second digital elevation models, used to model camera viewsheds.',
        ['usgs.gov', 'https://www.usgs.gov/3d-elevation-program']],
      ['U.S. Census Bureau. TIGERweb areal hydrography, and Esri. World Countries (Generalized). Used to leave water out of coverage.',
        ['Hydrography', 'https://tigerweb.geo.census.gov/arcgis/rest/services/TIGERweb/Hydro/MapServer/1'],
        ['World Countries', 'https://services.arcgis.com/P3ePLMYs2RVChkJx/ArcGIS/rest/services/World_Countries_(Generalized)/FeatureServer/0']],
      ['Mapbox. Outdoors, Simple, and Satellite basemaps, terrain, and place search.',
        ['mapbox.com', 'https://www.mapbox.com/about/maps/']],
      ['OpenStreetMap contributors. OpenStreetMap Foundation. Available as open data under the Open Data Commons Open Database License (ODbL).',
        ['openstreetmap.org', 'https://www.openstreetmap.org/copyright']],
    ],
  }),
]);

// tools behind the viewsheds and coverage numbers, collapsed under "See all" as in GIUM
const ANALYSIS_REFERENCES = Object.freeze([
  ['GDAL/OGR contributors. GDAL/OGR Geospatial Data Abstraction software Library, viewshed tool. Open Source Geospatial Foundation.',
    ['gdal.org', 'https://gdal.org/en/stable/programs/gdal_viewshed.html']],
  ['QGIS Development Team. QGIS Geographic Information System. Open Source Geospatial Foundation.',
    ['qgis.org', 'https://qgis.org/']],
]);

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

// tab switch timing: each block slides in quickly, a beat after the one above it,
// while the height eases a little longer
const TAB_RESIZE_MS = 320;
const TAB_FADE_MS = 280;
const TAB_STAGGER_MS = 50;
const TAB_STAGGER_MAX = 10;
const TAB_EASING = 'cubic-bezier(0.22, 0.8, 0.3, 1)';

// each tab builds its own panel content the first time the modal opens
const ABOUT_TABS = Object.freeze([
  Object.freeze({
    id: 'overview',
    label: 'Overview',
    build: () => [
      lead(),
      section('Purpose', element('p', '', PURPOSE)),
      section('How this map helps', pointList(MAP_USES), element('p', '', MAP_USES_CLOSING)),
      section('Timeline', timeline()),
      section('Recommended citation', citation()),
    ],
  }),
  Object.freeze({
    id: 'mission',
    label: 'Mission',
    build: () => [
      element('p', '', MISSION),
      pointList(PRIORITIES, 'about-modal__points--styled'),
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
    id: 'data-sources',
    label: 'Data Sources',
    build: () => {
      const references = element('details', 'about-modal__references');
      references.append(element('summary', '', 'See all'), citationList(ANALYSIS_REFERENCES));
      return [
        ...DATA_SOURCE_GROUPS.map(({ title, citations }) => sourceGroup(title, citationList(citations))),
        sourceGroup('Analysis Resources and Additional References', references),
      ];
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
      return [partnersNetwork(), columns, labLogo()];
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

  // switching tabs eases the dialog's height from the old tab's to the new one's, and
  // every pick, the first one on open included, reveals the panel's blocks top to bottom
  let resize = null;

  function selectTab(index) {
    const animate = !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const switching = panels.some((panel) => panel.classList.contains('is-active'));
    // read mid-animation height before stopping it, so a quick second click carries on from there
    const from = dialog.getBoundingClientRect().height;
    resize?.cancel();

    tabs.forEach((tab, i) => {
      const selected = i === index;
      tab.classList.toggle('is-active', selected);
      tab.setAttribute('aria-selected', `${selected}`);
      tab.tabIndex = selected ? 0 : -1;
      panels[i].classList.toggle('is-active', selected);
      panels[i].scrollTop = 0;
    });
    body.scrollTop = 0;
    centerTab(tabs[index]);

    if (!animate) return;
    const to = dialog.getBoundingClientRect().height;
    if (switching && Math.abs(to - from) > 1) {
      resize = dialog.animate(
        [{ height: `${from}px` }, { height: `${to}px` }],
        { duration: TAB_RESIZE_MS, easing: TAB_EASING },
      );
    }
    revealPanel(panels[index]);
  }

  // on phones the tabs scroll sideways, so the picked one is brought fully into view
  function centerTab(tab) {
    if (tabList.scrollWidth <= tabList.clientWidth) return;
    const listBox = tabList.getBoundingClientRect();
    const tabBox = tab.getBoundingClientRect();
    const offset = tabBox.left - listBox.left - (listBox.width - tabBox.width) / 2;
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    tabList.scrollBy({ left: offset, behavior: reduceMotion ? 'auto' : 'smooth' });
  }

  // tabs share the header row, between the title and the close button
  tabList.append(...tabs);
  closeButton.before(tabList);
  body.append(...panels);
  dialog.append(body);
  selectTab(0);
}

function lead() {
  const node = element('p', 'about-modal__lead');
  node.append(element('strong', 'about-modal__name', SUMMARY_NAME), SUMMARY);
  return node;
}

// the panel's blocks fade in from a little to the right one after another, top to
// bottom. each heading, paragraph, list item, callout or figure is one block; blocks
// past the cap all start together so long tabs don't keep animating
const REVEAL_BLOCKS = 'h3, p, li, blockquote, figure, .about-modal__diagram, .about-modal__lab-logo, details';

export function revealPanel(panel) {
  const blocks = [...panel.querySelectorAll(REVEAL_BLOCKS)]
    .filter((block) => !block.parentElement.closest(REVEAL_BLOCKS))
    .map((block) => ({ block, box: block.getBoundingClientRect() }))
    .sort((a, b) => a.box.top - b.box.top || a.box.left - b.box.left);

  blocks.forEach(({ block }, i) => {
    block.animate(
      [{ opacity: 0, transform: 'translateX(12px)' }, { opacity: 1, transform: 'none' }],
      {
        duration: TAB_FADE_MS,
        delay: Math.min(i, TAB_STAGGER_MAX) * TAB_STAGGER_MS,
        easing: TAB_EASING,
        fill: 'backwards',
      },
    );
  });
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

// a list of points, each led by its title in bold. the styled variant sets the
// titles in the heading font, which sets them apart without a colon
function pointList(points, modifier) {
  const list = element('ul', modifier ? `about-modal__points ${modifier}` : 'about-modal__points');
  for (const [title, text] of points) {
    const item = element('li');
    item.append(element('strong', '', modifier ? title : `${title}:`), ` ${text}`);
    list.append(item);
  }
  return list;
}

// the date starts as the fallback and swaps to the newest manifest date once they load
function citation() {
  const date = element('span', '', CITATION_FALLBACK_DATE);
  const node = element('p', '');
  node.innerHTML = CITATION;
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

function sourceGroup(title, content) {
  const node = element('section', 'about-modal__source-group');
  node.append(element('h3', 'about-modal__source-heading', title), content);
  return node;
}

// each citation reads "text Available at: a, b, c." with a hanging indent
function citationList(citations) {
  const list = element('ul', 'about-modal__citations');
  for (const [text, ...links] of citations) {
    const item = element('li', 'about-modal__citation', text);
    if (links.length) {
      item.append(' Available at:\u00a0');
      links.forEach(([label, url], index) => {
        if (index) item.append(', ');
        const link = element('a', '', label);
        link.href = url;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        item.append(link);
      });
      item.append('.');
    }
    list.append(item);
  }
  return list;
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
