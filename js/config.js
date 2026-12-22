// live AlertWest camera metadata and image URLs
export const CAMERA_API = 'https://api.cdn.prod.alertwest.com/api/firecams/v0/cameras';
// Pano AI sites carry their owner's public viewer; a digitized Pano AI camera has no owner and is a PGE camera
export const PANO_DEFAULT_VIEWER = Object.freeze({ url: 'https://portlandgeneral.wildfirewatch.com/', name: 'PGE Wildfire Watch' });

// pages that show the map in an iframe; inside one, share links point at that page instead of this site
// the page passes its query string down to the iframe, see docs/wordpress-embed.html
export const EMBED_PAGES = Object.freeze([
  'https://infographics.uoregon.edu/fire-camera-coverage-orwa/',
]);

// hosted tilesets and provider endpoints used by the map layers
export const DATA_URLS = Object.freeze({
  cameraViewsheds: 'mapbox://infographics.qn8uiv', // latest ALERTWest camera viewshed tileset https://console.mapbox.com/studio/tilesets/infographics.qn8uiv/
  cameraViewshedsSourceLayer: 'camera_viewsheds',
  cameraViewshedsCoverageSourceLayer: 'camera_viewshed_coverage',
  viewshedManifest: 'data/live/alertwest-viewshed-manifest.json',
  // the other providers' manifests, read for the about citation's last updated date
  panoViewshedManifest: 'data/live/pano-viewshed-manifest.json',
  enviroVisionViewshedManifest: 'data/live/envirovision-viewshed-manifest.json',
  // per-camera coverage and land status for the camera results
  cameraCoverage: 'data/live/camera-coverage.json',
  // latest Pano AI camera viewshed tileset https://console.mapbox.com/studio/tilesets/infographics.3eiwtk/
  // an empty value shows the legend row as unpublished instead of requesting tiles
  panoCameraViewsheds: 'mapbox://infographics.3eiwtk',
  // latest EnviroVision camera viewshed tileset https://console.mapbox.com/studio/tilesets/infographics.493ien/
  enviroVisionCameraViewsheds: 'mapbox://infographics.493ien',
  // every provider's coverage dissolved together, drawn when they share one fill color https://console.mapbox.com/studio/tilesets/infographics.4qzk4g/
  // built by scripts/build-combined-viewshed-coverage.py; empty falls back to stacked provider fills
  combinedCameraViewsheds: 'mapbox://infographics.4qzk4g',
  panoCameraSites: 'data/live/pano-sites.geojson',
  enviroVisionCameraSites: 'data/live/envirovision-sites.geojson',
  alertWestCameraSites: 'data/live/alertwest-sites.geojson',
  digitizedCameraSources: 'data/live/digitized-camera-sources.geojson',
  standingLookouts: 'data/live/standing-lookouts.geojson',
  transmissionLines: 'data/live/transmission-lines.geojson',
  // past wildfires of 100+ acres since 2016, built by scripts/data-builders/build-fire-history.py
  fireHistoryPerimeters: 'data/live/fire-history-perimeters.geojson',
  fireHistoryIgnitions: 'data/live/fire-history-ignitions.geojson',
  // names of every division option, so the filter search needs no geometry
  divisionOptions: 'data/live/map-divisions/options.json',
  // the region outline and the hatched states and Canada around it
  regionFocus: 'data/live/region-focus.geojson',
  nifcFires:
    'https://services3.arcgis.com/T4QMspbfLg3qTGWY/arcgis/rest/services/WFIGS_Incident_Locations_Current/FeatureServer/0',
  nifcPerimeters:
    'https://services3.arcgis.com/T4QMspbfLg3qTGWY/arcgis/rest/services/WFIGS_Interagency_Perimeters_Current/FeatureServer/0',
  prescribedFires:
    'https://services5.arcgis.com/VNhSlpl1umSknM3q/arcgis/rest/services/Watch_Duty_Prescribed_Fires/FeatureServer/0',
  nationalForests:
    'https://apps.fs.usda.gov/arcx/rest/services/EDW/EDW_BasicOwnership_02/MapServer/0',
  // PAD-US fee parcels; the state land layer keeps only state-owned parcels, matching the land mix's "State land"
  padusFee: 'https://services.arcgis.com/v01gqwM5QqNysAAi/arcgis/rest/services/Fee_Managers_PADUS/FeatureServer/0',
  // 2025 PNW QWRA burn probability, classes at or above BURN_PROBABILITY_MIN pre-colored, rest transparent
  // https://console.mapbox.com/studio/tilesets/infographics.rexr13/
  burnProbability: 'mapbox://infographics.rexr13',
});

// QWRA classes below this break (pale yellow to orange) stay hidden
export const BURN_PROBABILITY_MIN = 0.002154;

// official camera providers share these colors across markers, legend rows, and viewsheds
// the marker SVGs in img/ hardcode the same values, so update both together
export const CAMERA_PROVIDER_COLORS = Object.freeze({
  alertWest: '#f2b705',
  pano: '#4152d9',
  enviroVision: '#0d8f7f',
});

// current NIFC fire perimeters on the map and in the export legend
export const CURRENT_FIRE_PERIMETER_STYLE = Object.freeze({
  fillColor: '#d64545',
  fillOpacity: 0.28,
  lineColor: '#b42318',
});

// marker artwork rasterized by js/marker-icons.js and shown in the legend
export const MARKER_ICON_URLS = Object.freeze({
  camera: 'img/camera-marker.svg',
  privateCamera: 'img/private-camera-marker.svg',
  panoCamera: 'img/pano-camera-marker.svg',
  enviroVisionCamera: 'img/envirovision-camera-marker.svg',
  fire: 'img/fire-marker.svg',
  prescribed: 'img/prescribed-marker.svg',
});

export const DIGITIZED_CAMERA_ICON_URLS = Object.freeze({
  enviroVisionOperational: 'img/envirovision-operational.svg',
  enviroVisionPlanned: 'img/envirovision-planned.svg',
  alertWestOperational: 'img/alertwest-operational.svg',
  alertWestPlanned: 'img/alertwest-planned.svg',
  panoOperational: 'img/pano-operational.svg',
  panoPlanned: 'img/pano-planned.svg',
  joint: 'img/joint.svg',
});

export const LAYER_IDS = Object.freeze({
  regionFocusSource: 'region-focus',
  outsideRegionClip: 'outside-region-clip',
  outsideRegionFill: 'outside-region-fill',
  regionOutline: 'region-outline',
  nationalForestsSource: 'national-forests-source',
  nationalForestsFill: 'national-forests-fill',
  nationalForestsLine: 'national-forests-line',
  doiLandsSource: 'doi-lands-source',
  doiLandsFill: 'doi-lands-fill',
  stateLandsSource: 'state-lands-source',
  stateLandsFill: 'state-lands-fill',
  stateLandsLine: 'state-lands-line',
  tribalLandsSource: 'tribal-lands-source',
  tribalLandsFill: 'tribal-lands-fill',
  tribalLandsLine: 'tribal-lands-line',
  burnProbabilitySource: 'burn-probability-source',
  burnProbability: 'burn-probability',
  transmissionLinesSource: 'transmission-lines-source',
  transmissionLines: 'transmission-lines',
  transmissionLinesHit: 'transmission-lines-hit',
  cameras: 'alertwest-cameras',
  panoCameras: 'pano-cameras',
  enviroVisionCameras: 'envirovision-cameras',
  digitizedCamerasSource: 'digitized-camera-sources',
  digitizedEnviroVision: 'digitized-cameras-envirovision',
  digitizedAlertWest: 'digitized-cameras-alertwest',
  digitizedPano: 'digitized-cameras-pano',
  digitizedJoint: 'digitized-cameras-joint',
  viewshedsSource: 'camera-viewsheds',
  viewshedsFill: 'camera-viewsheds-fill',
  viewshedsHighlightFill: 'camera-viewsheds-highlight-fill',
  panoViewshedsSource: 'pano-camera-viewsheds',
  panoViewshedsFill: 'pano-camera-viewsheds-fill',
  panoViewshedsHighlightFill: 'pano-camera-viewsheds-highlight-fill',
  enviroVisionViewshedsSource: 'envirovision-camera-viewsheds',
  enviroVisionViewshedsFill: 'envirovision-camera-viewsheds-fill',
  enviroVisionViewshedsHighlightFill: 'envirovision-camera-viewsheds-highlight-fill',
  combinedViewshedsSource: 'combined-camera-viewsheds',
  combinedViewshedsFill: 'combined-camera-viewsheds-fill',
  fires: 'nifc-fires',
  perimetersSource: 'nifc-perimeters',
  perimetersFill: 'nifc-perimeters-fill',
  perimetersLine: 'nifc-perimeters-line',
  fireHistoryPerimetersSource: 'fire-history-perimeters',
  fireHistoryPerimetersOutsideFill: 'fire-history-perimeters-outside-fill',
  fireHistoryPerimetersFill: 'fire-history-perimeters-fill',
  fireHistoryPerimetersLine: 'fire-history-perimeters-line',
  fireHistoryIgnitionsSource: 'fire-history-ignitions',
  fireHistoryIgnitionsOutside: 'fire-history-ignitions-outside',
  fireHistoryIgnitions: 'fire-history-ignitions',
  prescribedSource: 'watchduty-prescribed',
  prescribed: 'watchduty-prescribed',
  lookouts: 'standing-lookouts',
});

// every sample viewshed image has a faded copy beside it, for viewsheds dimmed around a selected camera
export function dimmedViewshedImage(src) {
  return src.replace(/\.png$/, '_dimmed.png');
}

// dimmed viewsheds also lose half their saturation, pulled toward their own grey so lightness holds
// the dimmed sample images were made the same way, with ffmpeg's hue=s=0.5
const DIMMED_VIEWSHED_SATURATION = 0.5;

export function greyedViewshedColor(hex) {
  // only plain #rrggbb colors are greyed; anything else passes through unchanged
  if (!/^#[0-9a-f]{6}$/i.test(hex ?? '')) return hex;
  const channels = hex.replace('#', '').match(/../g).map((pair) => parseInt(pair, 16));
  const [r, g, b] = channels;
  const grey = 0.299 * r + 0.587 * g + 0.114 * b;
  return `#${channels
    .map((value) => Math.round(grey + (value - grey) * DIMMED_VIEWSHED_SATURATION).toString(16).padStart(2, '0'))
    .join('')}`;
}

// legend row labels are the public ids for toggling layers from code
export const LEGEND_LAYERS = Object.freeze({
  cameras: 'Cameras',
  alertWestCameras: 'ALERTWest cameras',
  panoCameras: 'Pano AI cameras',
  enviroVisionCameras: 'EnviroVision cameras',
  viewsheds: 'Camera viewsheds',
  alertWestViewsheds: 'ALERTWest camera viewsheds',
  panoViewsheds: 'Pano AI camera viewsheds',
  enviroVisionViewsheds: 'EnviroVision camera viewsheds',
  lookouts: 'Standing lookouts',
  nationalForests: 'National forests',
  doiLands: 'DOI lands',
  stateLands: 'State lands',
  tribalLands: 'Tribal lands',
  burnProbability: 'Burn probability (QWRA)',
  transmissionLines: 'Transmission lines',
  fires: 'Current fires (NIFC)',
  fireHistory: 'Fire history',
  fireHistoryPerimeters: 'Fire perimeters',
  fireHistoryIgnitions: 'Fire ignitions',
  prescribed: 'Prescribed fires (Watch Duty)',
});

// every filter group the code can build, as [type id, label shown in the panel, plural for the search field]
// js/visible-content.js picks which of these the site shows and in what order
// camera is the only non-polygon type; the others load data/live/map-divisions/<type id>.geojson
export const FILTER_TYPES = Object.freeze([
  ['state', 'State', 'states'],
  ['county', 'County', 'counties'],
  ['house', 'State House', 'State House districts'],
  ['us-house', 'US House', 'US House districts'],
  ['senate', 'State Senate', 'State Senate districts'],
  ['utility', 'Utility provider', 'utility providers'],
  ['national-forest', 'National Forest', 'National Forests'],
  ['national-park', 'National Park', 'National Parks'],
  ['federal-land', 'Federal land', 'federal land managers'],
  ['tribal-land', 'Tribal land', 'tribal lands'],
  ['odf-protection-district', 'ODF protection district', 'ODF districts'],
  ['rfpa', 'RFPA', 'RFPAs'],
  ['wa-dnr-region', 'WA DNR region', 'WA DNR regions'],
  ['wildland-fire-unit', 'US Wildland Fire Service', 'USWFS units'],
  ['camera', 'Camera', 'cameras'],
]);

// filter type -> what its acronym stands for, shown behind an (i) next to the type in the coverage panel
// types without an entry show no (i)
export const FILTER_TYPE_INFO = Object.freeze({
  rfpa: 'Rangeland Fire Protection Associations (RFPAs): landowner-run groups that fight '
    + 'wildfire on private rangeland',
});

// filter type -> context to show when that type is picked
// basemap: 'outdoors' | 'satellite' | 'simple', omit to keep the current basemap
// layersOn / layersOff: LEGEND_LAYERS values; omit or leave empty to leave layers alone
// filter types without an entry keep the current layers and basemap
export const FILTER_LAYER_PRESETS = Object.freeze({
  utility: Object.freeze({ layersOn: Object.freeze([LEGEND_LAYERS.transmissionLines]) }),
  'national-forest': Object.freeze({ layersOn: Object.freeze([LEGEND_LAYERS.nationalForests]) }),
  // federal land itself leaves layers alone; each land layer comes on inside its own nested report
  'wildland-fire-unit': Object.freeze({ layersOn: Object.freeze([LEGEND_LAYERS.doiLands]) }),
  'tribal-land': Object.freeze({ layersOn: Object.freeze([LEGEND_LAYERS.tribalLands]) }),
});

// filter type -> whole-area outlines for a type whose shapes cover only part of each area
// the selection traces the whole area, and a light fill shows the part that is measured,
// e.g. a USWFS unit outlines the whole unit and fills the DOI land inside it
// each outline feature carries the divisionId of the area it belongs to
export const DIVISION_OUTLINE_URLS = Object.freeze({
  'wildland-fire-unit': 'data/live/wildland-fire-unit-outlines.geojson',
});

// coverage across each whole outlined area, keyed by divisionId under `units`,
// built by scripts/mockups/build-uswfs-whole-unit-metrics.py
export const WHOLE_AREA_METRICS_URLS = Object.freeze({
  'wildland-fire-unit': 'data/live/wildland-fire-unit-whole-metrics.json',
});

// filter type -> the option of another group that opens it, so it lists as a step inside that group
// e.g. Federal land > National Forest > [All National Forests, Mt. Hood National Forest, ...]
// and Federal land > US Wildland Fire Service > [All USWFS units, Blitzen River Unit, ...]
// it only nests when the other group is shown too; otherwise it stays a group of its own
const NESTED_FILTER_TYPES = Object.freeze({
  'national-forest': Object.freeze({ type: 'federal-land', option: 'federal-land:USFS' }),
  'wildland-fire-unit': Object.freeze({ type: 'federal-land', option: 'federal-land:DOI' }),
});

// returns where a visible filter type nests, or null when it lists on its own
export function nestedFilterParent(typeValue, visibleTypes, nested = NESTED_FILTER_TYPES) {
  const parent = Object.hasOwn(nested, typeValue) ? nested[typeValue] : null;
  return parent && visibleTypes.some(({ value }) => value === parent.type) ? parent : null;
}

// returns the preset for a filter type, or null when it has none
export function layerPresetForFilter(filterType, presets = FILTER_LAYER_PRESETS) {
  return Object.hasOwn(presets, filterType) ? presets[filterType] : null;
}

// names in the editable lists ignore case and stray spaces
function normalizeName(name) {
  return `${name}`.trim().toLowerCase();
}

// the names an option can be listed by: its panel label, its full name, or its divisionId
function optionNames(properties) {
  return [properties?.label, properties?.name, properties?.divisionId].filter((name) => name != null);
}

// a group is blank when it is set to 'none', left empty, or lists no options
function filterGroupIsBlank(options) {
  if (options == null) return true;
  if (Array.isArray(options)) return !options.some((option) => `${option ?? ''}`.trim());
  return typeof options === 'string' && ['', 'none'].includes(normalizeName(options));
}

// a value that is an object (not a list or text) is a named group holding more entries
function isFilterGroup(value) {
  return value != null && typeof value === 'object' && !Array.isArray(value);
}

// resolves the editable filter list against every type the code can build
// returns the listed types in list order as { value, label, plural, options, group }
// options is null when every option shows, otherwise a Set of normalized names
// group is the names of the groups the type sits inside, outermost first, [] at the top level
export function visibleFilterTypes(visibleFilters, types = FILTER_TYPES, warn = console.warn, group = []) {
  const visible = [];

  for (const [name, options] of Object.entries(visibleFilters)) {
    if (isFilterGroup(options)) {
      // a group with nothing visible inside adds nothing, so it never shows empty
      visible.push(...visibleFilterTypes(options, types, warn, [...group, name]));
      continue;
    }

    const type = types.find(([value, label]) =>
      normalizeName(label) === normalizeName(name) || value === name);
    if (!type) {
      warn(`Unknown filter group in VISIBLE_FILTERS: ${name}`);
      continue;
    }

    // 'none' or a blank value removes the whole group rather than leaving it empty
    if (filterGroupIsBlank(options)) continue;
    if (options !== 'all' && !Array.isArray(options)) {
      warn(`VISIBLE_FILTERS['${name}'] must be 'all', 'none', or a list of options; showing all`);
    }

    visible.push({
      value: type[0],
      label: type[1],
      plural: type[2] ?? type[1],
      options: Array.isArray(options) ? new Set(options.map(normalizeName)) : null,
      group,
    });
  }

  return visible;
}

// an option can be listed by its panel label, its full name, or its divisionId
export function filterOptionIsVisible(type, properties) {
  if (!type.options) return true;
  return optionNames(properties).some((name) => type.options.has(normalizeName(name)));
}

// position of an option in the editable list, so a listed group can keep its list order
// groups set to 'all' have no order of their own and return 0
export function filterOptionRank(type, properties) {
  if (!type.options) return 0;
  const listed = [...type.options];
  const ranks = optionNames(properties)
    .map((name) => listed.indexOf(normalizeName(name)))
    .filter((rank) => rank >= 0);
  return ranks.length ? Math.min(...ranks) : listed.length;
}

// listed option names that match no feature, so typos can be reported
export function unmatchedFilterOptions(type, features) {
  if (!type.options) return [];
  const known = new Set(features.flatMap(({ properties }) => optionNames(properties).map(normalizeName)));
  return [...type.options].filter((name) => !known.has(name));
}

// splits legend rows into the listed ones, in list order, and the ones left out
// each listed row carries the subheading it was listed under
// rows that start hidden are revealed by code rather than listed, so they always stay
export function visibleLegendItems(items, visibleLayers, warn = console.warn) {
  const listed = [];

  for (const [section, names] of Object.entries(visibleLayers)) {
    for (const name of names) {
      const item = items.find(({ label, hidden }) =>
        !hidden && normalizeName(label) === normalizeName(name));
      if (!item) {
        warn(`Unknown map layer in VISIBLE_LAYERS: ${name}`);
      } else if (!listed.includes(item)) {
        item.section = section;
        listed.push(item);
      }
    }
  }

  return {
    visible: [...listed, ...items.filter(({ hidden }) => hidden)],
    removed: items.filter((item) => !item.hidden && !listed.includes(item)),
  };
}

export const REGION_DATA_BOUNDS = Object.freeze([
  Object.freeze([-124.85, 41.99]),
  Object.freeze([-116.4, 49.01]),
]);

// returns new collection for empty map sources and provider fallbacks
export function emptyFeatureCollection() {
  return { type: 'FeatureCollection', features: [] };
}

// the newest camera data update, shown under "Latest update" in the Info splash
// date is the update's day; a new date opens the splash again for returning visitors
// a camera name in {braces} links to that camera: the splash closes and the map opens its report
// change this with each data update that adds cameras (see docs/data-maintenance.csv)
export const LATEST_UPDATE = Object.freeze({
  date: '2026-12-02',
  text: 'Two new cameras installed and added! View {Mount Olive} in Okanogan County, WA, and view {Deer Creek Flat} in Snohomish County, WA.',
});
