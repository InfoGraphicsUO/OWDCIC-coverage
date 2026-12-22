import { fetchArcGISGeoJSON } from './arcgis-requests.js';
import {
  BURN_PROBABILITY_MIN,
  CAMERA_API,
  CAMERA_PROVIDER_COLORS,
  CURRENT_FIRE_PERIMETER_STYLE,
  DATA_URLS,
  DIGITIZED_CAMERA_ICON_URLS,
  DIVISION_OUTLINE_URLS,
  FILTER_TYPE_INFO,
  WHOLE_AREA_METRICS_URLS,
  LAYER_IDS,
  LEGEND_LAYERS,
  MARKER_ICON_URLS,
  REGION_DATA_BOUNDS,
  dimmedViewshedImage,
  emptyFeatureCollection,
  greyedViewshedColor,
  filterOptionIsVisible,
  filterOptionRank,
  layerPresetForFilter,
  unmatchedFilterOptions,
  visibleFilterTypes,
  nestedFilterParent,
  visibleLegendItems,
} from './config.js';
import { VISIBLE_FILTERS, VISIBLE_LAYERS } from './visible-content.js';
import {
  anchorOptionSlugs,
  anchorOptionValue,
  anchorSlug,
  anchorType,
  formatAnchor,
  parseAnchor,
  announceAnchor,
} from './anchor-links.js';
import {
  addNumericProperty,
  attachViewshedIds,
  camerasToGeoJSON,
  countPointsInGeometry,
  featureBbox,
  filterGeoJSONByBounds,
  outsideApiSitesToCameras,
  providerSitesToCameras,
  windRingsInsideRight,
} from './geojson-transform.js';
import { initLegend } from './legend.js';
import { initFireHistoryTimeline } from './fire-history-timeline.js';
import { initFilterPanel } from './filter-panel.js';
import { initResultsPanel, loadPlotly, offersSummaryReport } from './results-panel.js';
import { openExportConfig } from './export-config.js';
import { hideMapLoading } from './loading.js';
import {
  moveMapHome,
  getBasemap,
  mapPanelPadding,
  mapReady,
  motionDuration,
  onBasemapChange,
  onMapHome,
  setBasemap,
} from './map.js';
import {
  registerMarkerIcon,
  registerMarkerIconSizes,
  sizedIconId,
  watchMarkerIconDensity,
} from './marker-icons.js';
import {
  addRegionFocusLayers,
  loadRegionFocusData,
} from './states-highlight.js';
import { addHoverLayer, pointerCanHover } from './hover-info.js';
import { showFeaturePopup } from './popups.js';
import { getSetting, onSettingChange, setSetting } from './settings.js';
import { initAbout } from './about.js';
import { initInfo } from './info.js';

const LABEL_COLLATOR = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

// stable ids let UI controls refer to layers without inspecting the style
const FIRE_ICON_ID = 'fire-marker';
const CAMERA_ICON_ID = 'camera-marker';
const PRIVATE_CAMERA_ICON_ID = 'private-camera-marker';
const PANO_CAMERA_ICON_ID = 'pano-camera-marker';
const ENVIROVISION_CAMERA_ICON_ID = 'envirovision-camera-marker';
const PRESCRIBED_ICON_ID = 'prescribed-marker';

const DIGITIZED_CAMERA_GROUP_LABEL = 'Digitized Camera Sources';
const DIGITIZED_CAMERA_UNLOCK_SEQUENCE = Object.freeze(['1', '2', '3', '4']); // key sequence reveals digitized camera layer
// all four keys must arrive within this many milliseconds
const DIGITIZED_CAMERA_UNLOCK_TIMEOUT_MS = 2_000;

const BOUNDARY_FILL_COLOR = '#929292';
// unselected outlines need a dark line on map basemaps and a light one over imagery
const BOUNDARY_SYMBOLOGY = Object.freeze({
  outdoors: Object.freeze({ lineColor: '#2b2b2b', lineOpacity: 0.55, fillOpacity: 0.05 }),
  simple: Object.freeze({ lineColor: '#2b2b2b', lineOpacity: 0.5, fillOpacity: 0.05 }),
  // the grey fill washes out imagery, but the fill layer still takes hover and clicks
  satellite: Object.freeze({ lineColor: '#f4f1ea', lineOpacity: 0.7, fillOpacity: 0.01 }),
});
// dark line under the yellow selection and hover outlines so they read on light ground
const SELECTION_CASING_COLOR = '#1a1a1a';
const SELECTION_CASING_OPACITY = 0.7;
// a wide, faint band just inside each outline shows which side of the line is in the area
const BOUNDARY_INNER_BAND_OPACITY = Object.freeze({ outdoors: 0.24, simple: 0.2, satellite: 0.3 });
// hover fill flashes up to the peak when the pointer enters an area, then fades to the rest
// level so a lingering pointer doesn't keep tinting the layers beneath
const HOVER_FILL_REST_OPACITY = 0.08;
const HOVER_FILL_PEAK_OPACITY = 0.3;
const HOVER_PULSE_RISE_MS = 220;
const HOVER_PULSE_FADE_MS = 1400;

// map pixels per web mercator meter at zoom 0; the map is 512 px wide there
const PIXELS_PER_MERCATOR_METER = 512 / (2 * Math.PI * 6378137);

// line width by zoom, plus the matching offset that puts the whole line inside the polygon
// rings are wound with the inside on the right, see windRingsInsideRight. a part narrower than
// the band gets a band only as wide as the biggest circle inside it (its bandRadius, in mercator
// meters), so the bands from opposite edges never overlap and spill past the outline
function innerBandPaint(widths) {
  const fitted = (scale) => byZoom(widths.map(([zoom, width]) => [zoom, ['*', scale, ['min', width,
    ['*', ['coalesce', ['get', 'bandRadius'], 1e9], PIXELS_PER_MERCATOR_METER * 2 ** zoom]]]]));
  return { 'line-width': fitted(1), 'line-offset': fitted(0.5) };
}

// a value eased linearly between [zoom, value] stops
function byZoom(stops) {
  return ['interpolate', ['linear'], ['zoom'], ...stops.flat()];
}

// base fill and outline draw whole areas; portions only appear in a selection outline
const WHOLE_AREA_FILTER = ['!', ['has', 'partOfDivisionId']];

const SELECTED_BOUNDARY_COLOR = '#f8e109';
// the unselected outline's export legend swatch: a thin grey border that pairs with the
// selection's thick yellow one and reads on the dark legend panel
const OTHER_BOUNDARY_SWATCH = '#b8b8b8';
// export legend names for the unselected outlines of each type
const OTHER_AREA_LABELS = Object.freeze({
  state: 'Other states',
  county: 'Other counties',
  house: 'Other state House districts',
  senate: 'Other state Senate districts',
  'us-house': 'Other US House districts',
  'tribal-land': 'Other tribal lands',
  utility: 'Other utility service areas',
  'odf-protection-district': 'Other ODF protection districts',
  rfpa: 'Other RFPAs',
  'wa-dnr-region': 'Other WA DNR regions',
  'national-forest': 'Other national forests',
  'national-park': 'Other national parks',
  'wildland-fire-unit': 'Other US Wildland Fire Service units',
});
// fills the measured part of a selection whose outline is the whole area
const SELECTED_MEASURED_FILL_OPACITY = 0.3;
// the same fill over white, for the export legend swatch
const SELECTED_MEASURED_FILL_SWATCH = 'rgba(248, 225, 9, 0.3)';
// export legend names for that measured part
const MEASURED_AREA_LABELS = Object.freeze({
  'wildland-fire-unit': 'BLM, USFWS, and NPS land',
});

const PANO_OPERATOR = 'Pano AI';
const ENVIROVISION_OPERATOR = 'EnviroVision';

// every provider shares this fill unless the viewer turns on per-provider colors
// satellite imagery needs a light viewshed fill for contrast
const VIEWSHED_FILL_COLOR = Object.freeze({
  outdoors: '#F28D05',
  satellite: '#F4F1EA',
});

// layer list rows in the shared color show a sample viewshed instead of a flat swatch
const VIEWSHED_LEGEND_IMAGES = Object.freeze({
  outdoors: 'img/orange_portland_tower_viewshed.png',
  satellite: 'img/grey_portland_tower_viewshed.png',
});

const SEPARATE_VIEWSHED_COLORS_SETTING = 'separateViewshedColors';
const VIEWSHED_FILL_OPACITY = 0.5;
// a selected camera keeps its viewshed color and the rest fade, so they still read as viewsheds
const VIEWSHED_DIMMED_OPACITY = 0.2;
// the selected viewshed draws over its own dimmed fill, so this brings it back to the normal opacity
const SELECTED_VIEWSHED_OPACITY = 1 - (1 - VIEWSHED_FILL_OPACITY) / (1 - VIEWSHED_DIMMED_OPACITY);
// Mapbox Standard draws place labels above its middle slot, so viewsheds tint under city names
// camera markers have no slot and stay above the labels
// background overlays join this slot too, see underLabelLayerIds
const VIEWSHED_SLOT = 'middle';

const LOOKOUT_COLOR = '#8154BD';
const NATIONAL_FOREST_COLOR = '#3b7d4f';
const DOI_LAND_COLOR = '#f6d94a';
const DOI_LANDS_URL = 'data/live/map-divisions/federal-land.geojson';
const DOI_LANDS_DIVISION_ID = 'federal-land:DOI';
// the land mix's "State land" blue, so the layer and the export's land chart agree
const STATE_LAND_COLOR = '#348bb0';
// the land mix's tribal purple, so the layer and the coverage report agree
const TRIBAL_LAND_COLOR = '#8154BD';
// the tribal land filter's file, so the layer and the coverage numbers share one shape
const TRIBAL_LANDS_URL = 'data/live/map-divisions/tribal-land.geojson';
const BURN_PROBABILITY_COLOR = '#d7191c';
const TRANSMISSION_LINE_COLOR = '#c2188f';

// the timeline's selected years stand out in a dark red, apart from the brighter red of active
// fires and the orange viewsheds; years outside the range fall back to a muted grey-brown
// css/fire-history-timeline.css colors the slider with the same two
const FIRE_HISTORY_COLOR = '#8f1d2c';
const FIRE_HISTORY_OUTSIDE_COLOR = '#7a6458';
const FIRE_HISTORY_FILL_OPACITY = 0.5;
const FIRE_HISTORY_OUTSIDE_FILL_OPACITY = 0.22;
const FIRE_HISTORY_OUTSIDE_IGNITION_OPACITY = 0.55;
// ignition circles grow with final fire size, in px by acres
const FIRE_HISTORY_IGNITION_RADIUS = [
  'interpolate', ['linear'], ['coalesce', ['get', 'acres'], 0],
  100, 2.5,
  1_000, 4,
  100_000, 8,
];
// matches no feature until the timeline has a year
const NO_FIRE_YEAR = ['==', ['get', 'year'], -1];

// relative line widths by the source's VOLT_CLASS; DC and NOT AVAILABLE borrow another class's width
const TRANSMISSION_LINE_WIDTHS = Object.freeze({
  'UNDER 100': 0.8,
  '100-161': 1.4,
  '220-287': 2.2,
  '345': 3.2,
  '500': 4.4,
  'DC': 2.2,
  'NOT AVAILABLE': 0.8,
});

// the 1000 kV DC line to Nevada is drawn wider than every voltage class
const TRANSMISSION_LINE_TOP_VOLTAGE = 1000;
const TRANSMISSION_LINE_TOP_WIDTH = 7;
const TRANSMISSION_LINE_WIDTH = [
  'case',
  ['>=', ['to-number', ['get', 'VOLTAGE'], 0], TRANSMISSION_LINE_TOP_VOLTAGE],
  TRANSMISSION_LINE_TOP_WIDTH,
  [
    'match',
    ['get', 'VOLT_CLASS'],
    ...Object.entries(TRANSMISSION_LINE_WIDTHS).flat(),
    TRANSMISSION_LINE_WIDTHS['UNDER 100'],
  ],
];

const DIGITIZED_CAMERA_COLORS = Object.freeze({
  enviroVision: '#6eaa00',
  alertWest: '#a80000',
  pano: '#004ca9',
  joint: '#f8e109',
});

const NO_VIEWSHED_SELECTED = '__none__';

// each official provider is its own camera layer, viewshed tileset, and pair of legend rows
// later providers only need another entry here plus their config ids
const CAMERA_PROVIDERS = Object.freeze([
  Object.freeze({
    name: 'ALERTWest',
    color: CAMERA_PROVIDER_COLORS.alertWest,
    cameraLabel: LEGEND_LAYERS.alertWestCameras,
    cameraLayerId: LAYER_IDS.cameras,
    iconId: CAMERA_ICON_ID,
    iconUrl: MARKER_ICON_URLS.camera,
    // sites kept out of the API for landowner privacy show a slashed camera
    privateIconId: PRIVATE_CAMERA_ICON_ID,
    privateIconUrl: MARKER_ICON_URLS.privateCamera,
    viewshedLabel: LEGEND_LAYERS.alertWestViewsheds,
    viewshedTileset: DATA_URLS.cameraViewsheds,
    viewshedSourceId: LAYER_IDS.viewshedsSource,
    viewshedFillLayerId: LAYER_IDS.viewshedsFill,
    viewshedHighlightLayerId: LAYER_IDS.viewshedsHighlightFill,
    // provider colors apply only with the per-provider viewshed setting
    viewshedFillColor: VIEWSHED_FILL_COLOR,
  }),
  Object.freeze({
    name: PANO_OPERATOR,
    color: CAMERA_PROVIDER_COLORS.pano,
    cameraLabel: LEGEND_LAYERS.panoCameras,
    cameraLayerId: LAYER_IDS.panoCameras,
    iconId: PANO_CAMERA_ICON_ID,
    iconUrl: MARKER_ICON_URLS.panoCamera,
    viewshedLabel: LEGEND_LAYERS.panoViewsheds,
    viewshedTileset: DATA_URLS.panoCameraViewsheds,
    viewshedSourceId: LAYER_IDS.panoViewshedsSource,
    viewshedFillLayerId: LAYER_IDS.panoViewshedsFill,
    viewshedHighlightLayerId: LAYER_IDS.panoViewshedsHighlightFill,
    viewshedFillColor: Object.freeze({
      outdoors: CAMERA_PROVIDER_COLORS.pano,
      satellite: '#bcc3ff',
    }),
    viewshedLegendImage: Object.freeze({
      outdoors: 'img/blue_portland_tower_viewshed.png',
      satellite: 'img/light_blue_portland_tower_viewshed.png',
    }),
    // markers on a shared ALERTWest site sit beside its marker instead of on top,
    // each provider on its own side
    sharedSiteIconOffset: Object.freeze([14, 0]),
  }),
  Object.freeze({
    name: ENVIROVISION_OPERATOR,
    color: CAMERA_PROVIDER_COLORS.enviroVision,
    cameraLabel: LEGEND_LAYERS.enviroVisionCameras,
    cameraLayerId: LAYER_IDS.enviroVisionCameras,
    iconId: ENVIROVISION_CAMERA_ICON_ID,
    iconUrl: MARKER_ICON_URLS.enviroVisionCamera,
    viewshedLabel: LEGEND_LAYERS.enviroVisionViewsheds,
    viewshedTileset: DATA_URLS.enviroVisionCameraViewsheds,
    viewshedSourceId: LAYER_IDS.enviroVisionViewshedsSource,
    viewshedFillLayerId: LAYER_IDS.enviroVisionViewshedsFill,
    viewshedHighlightLayerId: LAYER_IDS.enviroVisionViewshedsHighlightFill,
    viewshedFillColor: Object.freeze({
      outdoors: CAMERA_PROVIDER_COLORS.enviroVision,
      satellite: '#a6e3da',
    }),
    viewshedLegendImage: Object.freeze({
      outdoors: 'img/green_portland_tower_viewshed.png',
      satellite: 'img/light_green_portland_tower_viewshed.png',
    }),
    sharedSiteIconOffset: Object.freeze([-14, 0]),
  }),
]);

// providers whose cameras and viewshed ids come from a sites file in data/live/
const SITE_FILE_PROVIDERS = Object.freeze([
  Object.freeze({
    operator: PANO_OPERATOR,
    dataKey: 'panoSites',
    cameraLabel: LEGEND_LAYERS.panoCameras,
    cameraLayerId: LAYER_IDS.panoCameras,
    viewshedLabel: LEGEND_LAYERS.panoViewsheds,
    viewshedTileset: DATA_URLS.panoCameraViewsheds,
  }),
  Object.freeze({
    operator: ENVIROVISION_OPERATOR,
    dataKey: 'enviroVisionSites',
    cameraLabel: LEGEND_LAYERS.enviroVisionCameras,
    cameraLayerId: LAYER_IDS.enviroVisionCameras,
    viewshedLabel: LEGEND_LAYERS.enviroVisionViewsheds,
    viewshedTileset: DATA_URLS.enviroVisionCameraViewsheds,
  }),
]);

const CAMERA_LAYER_IDS = Object.freeze(
  CAMERA_PROVIDERS.map(({ cameraLayerId }) => cameraLayerId)
);

// each provider's glow layer and its image share one id
function cameraGlowLayerId({ cameraLayerId }) {
  return `${cameraLayerId}-glow`;
}

const CAMERA_GLOW_LAYER_IDS = Object.freeze(CAMERA_PROVIDERS.map(cameraGlowLayerId));

const NO_DIVISION_SELECTED = '__none__';

// the division copies the map swaps between as it zooms, coarsest first, each drawn below its
// zoom; tolerances are LOW_ZOOM_COPIES in scripts/data-builders/build-map-divisions.py
const DIVISION_LEVELS = Object.freeze([
  Object.freeze({ level: 'far', below: 6.5 }),
  Object.freeze({ level: 'mid', below: 8 }),
  Object.freeze({ level: 'detail', below: Infinity }),
]);
const COARSEST_DIVISION_LEVEL = DIVISION_LEVELS[0].level;

function divisionLevelAt(zoom) {
  return DIVISION_LEVELS.find(({ below }) => zoom < below).level;
}

// zoom levels each copy takes to fade in, and the one it replaces to fade out, past a switch
const DIVISION_FADE_ZOOMS = 0.4;
// a copy starts loading this far before its fade begins, so it is ready when it should show
const DIVISION_PRELOAD_ZOOMS = 0.5;

// the zoom range a copy is drawn over: from its predecessor's switch zoom to its own switch
// zoom plus the fade, so neighbouring copies overlap while one fades out and the other in
function divisionLevelRange(index) {
  return {
    from: index ? DIVISION_LEVELS[index - 1].below : -Infinity,
    to: DIVISION_LEVELS[index].below + DIVISION_FADE_ZOOMS,
  };
}

// an opacity at full strength across a copy's range, easing in and out at the ends
function levelOpacity(index, opacity) {
  const stops = [];
  if (index > 0) {
    const from = DIVISION_LEVELS[index - 1].below;
    stops.push([from, 0], [from + DIVISION_FADE_ZOOMS, opacity]);
  }
  if (index < DIVISION_LEVELS.length - 1) {
    const to = DIVISION_LEVELS[index].below;
    stops.push([to, opacity], [to + DIVISION_FADE_ZOOMS, 0]);
  }
  return byZoom(stops);
}

// the copy of an area layer drawn from one level's sources, e.g. filter-utility-selected-mid
function levelLayerId(layerId, level) {
  return `${layerId}-${level}`;
}

// an area layer plus, for a type drawn by level, its copy at each level (those come first, as
// they sit just under it)
function drawnLayerIds(division, layerId) {
  if (!layerId) return [];
  return [...(division.levels ?? []).map(({ level }) => levelLayerId(layerId, level)), layerId];
}

// a type drawn by level gets a copy of the layer per level, each cross-fading with its
// neighbours, while the layer itself draws nothing and is kept for clicks, hover and the
// export legend's check. every copy has to fade, or the selection and hover lines would still
// snap from one copy's shape to the next
function addDivisionLayer(map, division, layer) {
  if (!division.levels) {
    map.addLayer(layer);
    return;
  }
  const opacity = `${layer.type}-opacity`;
  map.addLayer({ ...layer, paint: { ...layer.paint, [opacity]: 0 } });
  division.levels.forEach((copy, index) => map.addLayer({
    ...layer,
    id: levelLayerId(layer.id, copy.level),
    source: layer.source === division.bandSourceId ? copy.bandSourceId : copy.shapesSourceId,
    paint: { ...layer.paint, [opacity]: levelOpacity(index, layer.paint[opacity] ?? 1) },
  }, layer.id));
}

// paint an area layer and its level copies, keeping each copy's fade on its opacity
function setDivisionPaint(map, division, layerId, name, value) {
  if (!layerId || !map.getLayer(layerId)) return;
  const fades = division.levels && name === `${map.getLayer(layerId).type}-opacity`;
  map.setPaintProperty(layerId, name, fades ? 0 : value);
  division.levels?.forEach((copy, index) => map.setPaintProperty(
    levelLayerId(layerId, copy.level), name, fades ? levelOpacity(index, value) : value));
}

// only the groups listed in js/visible-content.js reach the filter menu and the map
const FILTER_TYPES = Object.freeze(visibleFilterTypes(VISIBLE_FILTERS));
if (FILTER_TYPES.some(({ value, options }) => value === 'camera' && options)) {
  console.warn('The Camera filter group cannot list single options; showing all');
}

// cameras use point selection; every other type builds polygon layers
const DIVISION_TYPES = Object.freeze(FILTER_TYPES
  .filter(({ value }) => value !== 'camera')
  .map(({ value, label, options }) => {
    const prefix = `filter-${value}`;
    const outlineUrl = DIVISION_OUTLINE_URLS[value];
    return Object.freeze({
      value,
      label,
      options,
      sourceId: `${prefix}-source`,
      labelSourceId: `${prefix}-label-source`,
      fillLayerId: `${prefix}-fill`,
      hoverLayerId: `${prefix}-hover`,
      layerId: `${prefix}-line`,
      labelLayerId: `${prefix}-labels`,
      selectedLayerId: `${prefix}-selected`,
      selectedCasingLayerId: `${prefix}-selected-casing`,
      hoverLineLayerId: `${prefix}-hover-line`,
      innerBandLayerId: `${prefix}-inner-band`,
      // one feature per polygon part, so each part's band fits that part
      bandSourceId: `${prefix}-band-source`,
      // the copy drawn at each level in DIVISION_LEVELS; the coarsest also feeds the list and selection
      levelUrls: Object.freeze(Object.fromEntries(DIVISION_LEVELS.map(({ level }) => [level,
        level === 'detail'
          ? `data/live/map-divisions/${value}.geojson`
          : `data/live/map-divisions/${level}/${value}.geojson`]))),
      // the sources each copy in DIVISION_LEVELS is drawn from, see addDivisionLayer; a type
      // with whole-area outlines draws those instead
      ...(!outlineUrl && {
        levels: Object.freeze(DIVISION_LEVELS.map(({ level }) => Object.freeze({
          level,
          shapesSourceId: `${prefix}-${level}-shapes-source`,
          bandSourceId: `${prefix}-${level}-band-source`,
        }))),
      }),
      // only types with whole-area outlines get these; see DIVISION_OUTLINE_URLS
      ...(outlineUrl && {
        outlineUrl,
        outlineSourceId: `${prefix}-outline-source`,
        selectedFillLayerId: `${prefix}-selected-fill`,
        wholeMetricsUrl: WHOLE_AREA_METRICS_URLS[value],
      }),
    });
  }));

// cache in-flight requests separately from parsed features used for selection
const divisionLoads = new Map();
// the finer copies, keyed by `${type}:${level}`, only fetched once a type is shown that far in
const divisionLevelLoads = new Map();
// which level each type's source holds, or is about to
const divisionDrawnLevels = new Map();
const divisionFeatures = new Map();
let divisionOptionsIndex;
// the type whose hover layers show only for a search result's preview, while the type itself is closed
let previewedDivision = null;
// counts division previews, so one that waited on its shapes can tell it was overtaken
let divisionPreviewRequest = 0;

let activeMap;
let activeFilterType = null;

// an area result is showing, as opposed to a polygon type with nothing picked
let polygonSelected = false;
let cameraFeatures = [];
let camerasLoaded = false;

// names the camera whose viewshed is selected, for the export legend
let selectedCameraName = '';
let selectedViewshedId = null;
// the basemap the viewshed colors were last drawn for, which getBasemap lags while a style loads
let viewshedBasemap = 'outdoors';
let resolveCameraFeatures;

// camera options wait for the provider data while division sources wait for map setup
const cameraFeaturesReady = new Promise((resolve) => {
  resolveCameraFeatures = resolve;
});

let resolveFilterSources;
const filterSourcesReady = new Promise((resolve) => {
  resolveFilterSources = resolve;
});

let cameraMetricsLoad;

// option slugs per filter type, filled as each type's options load
const anchorSlugsByType = new Map();
let anchorRequest = 0;

// incremented whenever another selection or clear action takes ownership of results
let cameraResultRequest = 0;
let digitizedCameraLoad;
// legend label -> load promise for layers fetched the first time their row is switched on
const deferredLayerLoads = new Map();

// legend rows a filter preset switched on, hidden again when that filter is left
// a row the user toggles themselves drops out and stays as they set it
const presetLayersOn = new Set();
let digitizedCameraLayersLoad;

const DIGITIZED_CAMERA_OPERATORS = Object.freeze([
  Object.freeze({
    operator: 'EnviroVision Solutions',
    label: 'EnviroVision Solutions',
    layerId: LAYER_IDS.digitizedEnviroVision,
    color: DIGITIZED_CAMERA_COLORS.enviroVision,
    operationalIconId: 'digitized-envirovision-operational',
    operationalIconUrl: DIGITIZED_CAMERA_ICON_URLS.enviroVisionOperational,
    plannedIconId: 'digitized-envirovision-planned',
    plannedIconUrl: DIGITIZED_CAMERA_ICON_URLS.enviroVisionPlanned,
  }),
  Object.freeze({
    operator: 'ALERTWest',
    label: 'ALERTWest',
    layerId: LAYER_IDS.digitizedAlertWest,
    color: DIGITIZED_CAMERA_COLORS.alertWest,
    operationalIconId: 'digitized-alertwest-operational',
    operationalIconUrl: DIGITIZED_CAMERA_ICON_URLS.alertWestOperational,
    plannedIconId: 'digitized-alertwest-planned',
    plannedIconUrl: DIGITIZED_CAMERA_ICON_URLS.alertWestPlanned,
  }),
  Object.freeze({
    operator: 'Pano AI',
    label: 'Pano AI',
    layerId: LAYER_IDS.digitizedPano,
    color: DIGITIZED_CAMERA_COLORS.pano,
    operationalIconId: 'digitized-pano-operational',
    operationalIconUrl: DIGITIZED_CAMERA_ICON_URLS.panoOperational,
    plannedIconId: 'digitized-pano-planned',
    plannedIconUrl: DIGITIZED_CAMERA_ICON_URLS.panoPlanned,
  }),
  Object.freeze({
    operator: 'Joint Site',
    label: 'Joint Sites',
    layerId: LAYER_IDS.digitizedJoint,
    color: DIGITIZED_CAMERA_COLORS.joint,
    operationalIconId: 'digitized-joint',
    operationalIconUrl: DIGITIZED_CAMERA_ICON_URLS.joint,
    plannedIconId: 'digitized-joint',
    plannedIconUrl: DIGITIZED_CAMERA_ICON_URLS.joint,
    markerShapes: ['square'],
  }),
]);

// operator metadata drives both symbol filters and grouped legend rows
const DIGITIZED_CAMERA_LAYER_IDS = Object.freeze(
  DIGITIZED_CAMERA_OPERATORS.map(({ layerId }) => layerId)
);

// legend symbols that the layer's popups repeat beside their titles
const LAYER_SYMBOLS = Object.freeze({
  lookouts: Object.freeze({ swatchColor: LOOKOUT_COLOR, swatchShape: 'circle' }),
  transmissionLines: Object.freeze({
    swatchColor: TRANSMISSION_LINE_COLOR,
    swatchClass: 'legend-swatch--line',
  }),
  fires: Object.freeze({ iconUrl: MARKER_ICON_URLS.fire }),
  prescribed: Object.freeze({ iconUrl: MARKER_ICON_URLS.prescribed }),
  fireHistoryPerimeters: Object.freeze({
    swatchColor: FIRE_HISTORY_COLOR,
    swatchOpacity: FIRE_HISTORY_FILL_OPACITY,
  }),
  fireHistoryIgnitions: Object.freeze({ swatchColor: FIRE_HISTORY_COLOR, swatchShape: 'circle' }),
});

// the years inside the timeline's range; each row's years outside it follow the row and the
// timeline's "Show fire history outside" checkbox, and split the row's swatch with their grey
const FIRE_HISTORY_PERIMETER_LAYER_IDS = Object.freeze([
  LAYER_IDS.fireHistoryPerimetersFill,
  LAYER_IDS.fireHistoryPerimetersLine,
]);
const FIRE_HISTORY_IGNITION_LAYER_IDS = Object.freeze([LAYER_IDS.fireHistoryIgnitions]);
const FIRE_HISTORY_ROWS = Object.freeze([
  Object.freeze({
    label: LEGEND_LAYERS.fireHistoryPerimeters,
    outsideLayerId: LAYER_IDS.fireHistoryPerimetersOutsideFill,
    outsideSwatch: Object.freeze({ color: FIRE_HISTORY_OUTSIDE_COLOR, opacity: FIRE_HISTORY_OUTSIDE_FILL_OPACITY }),
  }),
  Object.freeze({
    label: LEGEND_LAYERS.fireHistoryIgnitions,
    outsideLayerId: LAYER_IDS.fireHistoryIgnitionsOutside,
    outsideSwatch: Object.freeze({ color: FIRE_HISTORY_OUTSIDE_COLOR, opacity: FIRE_HISTORY_OUTSIDE_IGNITION_OPACITY }),
  }),
]);
const FIRE_HISTORY_CLICK_LAYER_IDS = Object.freeze([
  LAYER_IDS.fireHistoryIgnitions,
  LAYER_IDS.fireHistoryIgnitionsOutside,
  LAYER_IDS.fireHistoryPerimetersFill,
  LAYER_IDS.fireHistoryPerimetersOutsideFill,
]);

// features that take a click ahead of whatever lies under them
const MARKER_LAYER_IDS = Object.freeze([
  ...CAMERA_LAYER_IDS,
  ...DIGITIZED_CAMERA_LAYER_IDS,
  LAYER_IDS.fires,
  LAYER_IDS.perimetersFill,
  LAYER_IDS.prescribed,
  LAYER_IDS.lookouts,
  ...FIRE_HISTORY_CLICK_LAYER_IDS,
]);
const INTERACTIVE_LAYER_IDS = Object.freeze([...MARKER_LAYER_IDS, LAYER_IDS.transmissionLinesHit]);

// marker sizes use CSS pixels
const CAMERA_MARKER_SIZE = 20;
const PRESCRIBED_MARKER_SIZE = 18;
const MARKER_FOG_PITCH = 65;
const MARKER_DRAW_DISTANCE = 1;

// each [minimum zoom, size] pair selects a prerendered official camera marker
// steps sit on whole zooms because Mapbox lays out symbols at tile zoom
const CAMERA_MARKER_SIZES = [
  [0, 12],
  [6, 15],
  [7, 17],
  [8, CAMERA_MARKER_SIZE],
];

// a hovered camera row glows its marker; the glow is this wide around a full-size marker
const CAMERA_GLOW_SIZE = 64;

// the glow's scale for a marker of this size; it shrinks faster than the marker, so zoomed
// out, where markers crowd together, a smaller share of the halo spills onto its neighbours
function cameraGlowScale(size) {
  return (size / CAMERA_MARKER_SIZE) ** 1.5;
}
const CAMERA_GLOW_FADE_MS = 600;
const NO_CAMERA_GLOW = '__none__';

// each [minimum acres, size] pair selects a prerendered fire marker
const FIRE_MARKER_SIZES = [
  [0, 14],
  [1, 16],
  [10, 18],
  [100, 20],
  [1_000, 24],
  [10_000, 28],
];

// render control shells before Mapbox and providers finish loading
initAbout();
// a shared link opens its own view first, so the splash stays closed then
initInfo({
  openCamera: (name) => openAnchor({ type: 'camera', option: anchorSlug(name) }),
  autoOpen: !parseAnchor(window.location.search),
});

// rows left out of js/visible-content.js are kept aside so their layers stay off
const legendRows = visibleLegendItems(legendItems(), VISIBLE_LAYERS);
const REMOVED_LAYER_LABELS = new Set(legendRows.removed.map(({ label }) => label));
const legendControl = initLegend(legendRows.visible);

// a preset row found unchecked was switched off by the user, so it is theirs now
legendControl.onChange(() => {
  for (const label of presetLayersOn) {
    if (!legendControl.isChecked(label)) presetLayersOn.delete(label);
  }
});

const resultsControl = initResultsPanel({
  getMap: () => activeMap,
  getBasemap,
  getMapCanvas: () => activeMap?.getCanvas(),
  // set layers and frame the map before it's exported
  configureMapExport: ({ selection, ...options }) => {
    // the framed map is what the export captures, so private sites lose their slash until it's drawn
    const map = activeMap;
    showPrivateCameraMarkers(map, false);
    const framing = openExportConfig({
      map,
      outsideMask: outsideMaskControl(map, selection),
      ...exportFraming(map, selection),
      basemap: { get: getBasemap, set: setBasemap },
      ...options,
    });
    const restore = () => showPrivateCameraMarkers(map, true);
    return {
      ...framing,
      done: framing.done.then((result) => {
        if (!result) {
          restore();
          return result;
        }
        return {
          ...result,
          finish: () => {
            result.finish?.();
            restore();
          },
        };
      }),
    };
  },
  getLegendItems: () => [...document.querySelectorAll('#legend .legend-row')]
    .filter((row) => row.querySelector('input[type="checkbox"]')?.checked)
    .filter((row) => !row.hidden && !row.closest('.legend-group[hidden]'))
    .map((row) => row.dataset.legendLabel ?? row.querySelector('.legend-label')?.textContent?.trim())
    .filter(Boolean),
  getSelectionLegendItems: selectionLegendItems,
  // the summary report lists each area inside a combined option, e.g. every ODF district
  getMemberFeatures: (type, ids) => ids
    .map((id) => divisionFeatures.get(type)?.get(id))
    .filter(Boolean),
  // clears the picked option but keeps the filter panel on its current type,
  // and hands keyboard focus back to that list since the close button is gone
  onClose: async () => {
    await filterControl.clearSelection();
    filterControl.focus();
  },
});

// one request per fire history file, shared by its selected and outside year rows
const fireHistoryFiles = new Map();

// the year range slider rides over the map and only shows while a fire history row is on
const fireHistoryTimeline = initFireHistoryTimeline(document.querySelector('.map-panels'), {
  onRangeChange(range) {
    labelFireHistoryRows(range);
    if (activeMap) applyFireHistoryRange(activeMap, range);
  },
  onShowOutsideChange() {
    syncFireHistoryTimeline();
    const range = fireHistoryTimeline.range();
    if (range) labelFireHistoryRows(range);
  },
});

const filterControl = initFilterPanel({
  types: FILTER_TYPES.map(({ value, label, plural, group }) => ({
    value, label, plural, group, parent: nestedFilterParent(value, FILTER_TYPES), info: FILTER_TYPE_INFO[value],
  })),
  loadOptions: loadFilterOptions,
  searchOptions: searchFilterOptions,
  onTypeSelected: typeSelected,
  onSelection: optionSelected,
  onClear: clearFilter,
  // Reset map also puts the map back where it started
  onResetMap: () => {
    if (activeMap) moveMapHome(activeMap);
  },
  onOptionHover: optionHovered,
});

// wait for the base style before registering application layers
mapReady
  .then(waitForMapLoad)
  .then(loadMapLayers)
  .catch((error) => console.error('Failed to initialize map:', error))
  .finally(hideMapLoading);

// cached styles are ready now; otherwise wait for the first load event
function waitForMapLoad(map) {
  // an already-loaded style can proceed without waiting for another event
  if (map.loaded()) return markLoad('style loaded', map);

  return new Promise((resolve) => {
    map.once('load', () => resolve(markLoad('style loaded', map)));
  });
}

// timings show in the devtools performance panel, or list them with
// performance.getEntriesByType('mark').filter(({ name }) => name.startsWith('owdcic:'))
// startTime is milliseconds since the page started loading
function markLoad(name, value) {
  performance.mark(`owdcic: ${name}`);
  return value;
}

// register empty layers while providers run, then hydrate each source as ready
async function loadMapLayers(map) {
  activeMap = map;
  const canvas = map.getCanvas();
  // keyboard users need a focusable canvas for map shortcuts
  if (canvas && canvas.tabIndex < 0) canvas.tabIndex = 0;
  // start requests before source and marker setup finishes
  const data = loadLayerData();

  // install empty sources and interaction layers before provider requests settle
  addRegionFocusLayers(map);
  addContextLayers(map);
  addBoundaryLayers(map);
  // filter options can load only after their map sources exist
  resolveFilterSources();
  // a link that names a filter opens it as soon as its options can load
  applyAnchor();

  bindApplicationSourceErrors(map);
  addViewshedLayers(map);
  addFireHistoryLayers(map);
  addPerimeterLayers(map);
  addLookoutLayer(map);

  await Promise.all([
    addFireLayer(map),
    addCameraLayers(map),
  ]);

  // symbol ordering depends on marker images and layers already being installed
  // prescribed burns draw above the other markers
  await addPrescribedLayer(map);

  orderDivisionLayers(map);

  // rebuild marker images when display density changes
  watchMarkerIconDensity(map);

  // Mapbox visibility can now follow the startup legend
  legendControl.connect(map);

  // removed layers have no checkbox to follow, so switch them off here
  for (const { layerIds } of legendRows.removed) {
    for (const layerId of layerIds) setLayerVisible(map, layerId, false);
  }

  bindDigitizedCameraUnlock(map);
  // a filter preset may have switched a row on before the map connected
  legendControl.onChange(() => loadDeferredLayers(map));
  loadDeferredLayers(map);
  legendControl.onChange(syncFireHistoryTimeline);
  syncFireHistoryTimeline();

  // slow providers hydrate in the background after the map becomes usable
  hideMapLoading();
  markLoad('map usable');
  // fetch camera metrics now so the first camera pick is not waiting on them
  loadCameraMetrics();

  await Promise.all([
    data.regionFocus.then((regionFocus) => {
      setSourceData(map, LAYER_IDS.regionFocusSource, regionFocus);
      markLoad('region outline loaded');
    }),
    // the camera filter lists every provider, so it waits for all of them
    Promise.all([
      hydrateLegendLayer(
        LEGEND_LAYERS.alertWestCameras,
        Promise.all([data.cameras, data.viewshedManifest, data.alertWestSites]),
        ([cameras, viewshedManifest, sites]) => {
          // sites kept out of the API still get a marker, drawn from the sites file
          const allCameras = { features: [...cameras.features, ...outsideApiSitesToCameras(sites)] };
          // selection ids must be attached before features reach either UI
          const features = withCameraOptionIds(attachViewshedIds(allCameras, viewshedManifest, sites).features);
          setSourceData(map, LAYER_IDS.cameras, { type: 'FeatureCollection', features });
          return features;
        }
      ),
      ...SITE_FILE_PROVIDERS.map(({ operator, dataKey, cameraLabel, cameraLayerId }) =>
        hydrateLegendLayer(cameraLabel, data[dataKey], (sites) => {
          // provider sites already carry their viewshed ids
          const features = withCameraOptionIds(providerSitesToCameras(sites, operator).features);
          setSourceData(map, cameraLayerId, { type: 'FeatureCollection', features });
          return features;
        })
      ),
    ]).then((providerFeatures) => {
      // a failed provider contributes no cameras rather than blocking the filter
      cameraFeatures = providerFeatures.flatMap((features) => features ?? []);
      camerasLoaded = true;
      resolveCameraFeatures(cameraFeatures);
    }),
    hydrateLegendLayer(
      LEGEND_LAYERS.alertWestViewsheds,
      data.viewshedManifest,
      (viewshedManifest) => {
        // describe the manifest count and provider radius cap beside its legend row
        const count = viewshedEntries(viewshedManifest).filter(({ status }) => status === 'complete').length;
        legendControl.updateInfo(LEGEND_LAYERS.alertWestViewsheds, viewshedCountInfo(count, 'ALERTWest'));
      }
    ),
    ...SITE_FILE_PROVIDERS.map(({ operator, dataKey, viewshedLabel, viewshedTileset }) =>
      hydrateLegendLayer(viewshedLabel, data[dataKey], (sites) => {
        // an unpublished tileset keeps the error its legend row already shows
        if (!viewshedTileset) return;
        // pending sites may have heights but do not have published coverage yet
        const modeled = providerSitesToCameras(sites, operator).features
          .filter((feature) => feature.properties.viewshed_id);
        legendControl.updateInfo(viewshedLabel, viewshedCountInfo(modeled.length, operator));
      })
    ),
    hydrateLegendLayer(
      LEGEND_LAYERS.fires,
      Promise.all([data.fires, data.perimeters]),
      ([fires, perimeters]) => {
        // marker sizing reads acreage from this local field
        setSourceData(
          map,
          LAYER_IDS.fires,
          addNumericProperty(fires, 'acres', ['IncidentSize'])
        );
        setSourceData(map, LAYER_IDS.perimetersSource, perimeters);
      }
    ),
    hydrateLegendLayer(
      LEGEND_LAYERS.prescribed,
      data.prescribed,
      (prescribed) => {
        setSourceData(map, LAYER_IDS.prescribedSource, prescribed);
      }
    ),
    hydrateLegendLayer(LEGEND_LAYERS.lookouts, data.lookouts, (lookouts) => {
      setSourceData(map, LAYER_IDS.lookouts, lookouts);
    }),
  ]);
  markLoad('startup data loaded');
  preloadAfterStartup(map);
}

// fetch what the first chart and the forest layer need once startup is done,
// so neither holds up the first map but neither makes a later click wait
function preloadAfterStartup(map) {
  const whenIdle = window.requestIdleCallback ?? ((callback) => window.setTimeout(callback, 1_000));
  whenIdle(() => {
    loadPlotly();
    loadDeferredLayers(map, { preload: true });
  });
}

async function hydrateLegendLayer(label, dataPromise, applyData) {
  try {
    // keep data failures visible to the caller while always ending the spinner
    return applyData(await dataPromise);
  } finally {
    legendControl.setLoading(label, false);
    markLoad(`${label} loaded`);
  }
}

function addContextLayers(map) {
  const beforeId = LAYER_IDS.outsideRegionFill;

  // overlays start hidden so the legend controls the first visible map
  map.addSource(LAYER_IDS.burnProbabilitySource, {
    type: 'raster',
    url: DATA_URLS.burnProbability,
    tileSize: 512,
  });
  map.addLayer({
    id: LAYER_IDS.burnProbability,
    type: 'raster',
    source: LAYER_IDS.burnProbabilitySource,
    layout: { visibility: 'none' },
    paint: burnProbabilityPaint(),
  }, beforeId);

  // the same BLM, USFWS, and NPS land the DOI coverage numbers are measured on
  addGeoJSONSource(map, LAYER_IDS.doiLandsSource);
  map.addLayer({
    id: LAYER_IDS.doiLandsFill,
    type: 'fill',
    source: LAYER_IDS.doiLandsSource,
    layout: { visibility: 'none' },
    paint: {
      'fill-color': DOI_LAND_COLOR,
      'fill-opacity': 0.68,
    },
  }, beforeId);

  addLandLayers(map, LAYER_IDS.nationalForestsSource, LAYER_IDS.nationalForestsFill,
    LAYER_IDS.nationalForestsLine, NATIONAL_FOREST_COLOR, beforeId);
  addLandLayers(map, LAYER_IDS.stateLandsSource, LAYER_IDS.stateLandsFill,
    LAYER_IDS.stateLandsLine, STATE_LAND_COLOR, beforeId);
  addLandLayers(map, LAYER_IDS.tribalLandsSource, LAYER_IDS.tribalLandsFill,
    LAYER_IDS.tribalLandsLine, TRIBAL_LAND_COLOR, beforeId);

  addGeoJSONSource(map, LAYER_IDS.transmissionLinesSource);
  map.addLayer({
    id: LAYER_IDS.transmissionLines,
    type: 'line',
    source: LAYER_IDS.transmissionLinesSource,
    layout: { visibility: 'none', 'line-cap': 'round', 'line-join': 'round' },
    paint: {
      'line-color': TRANSMISSION_LINE_COLOR,
      // px per unit of class width, by zoom level
      'line-width': byZoom([[5, 0.4], [9, 0.7], [13, 1.2]]
        .map(([zoom, scale]) => [zoom, ['*', scale, TRANSMISSION_LINE_WIDTH]])),
    },
  }, beforeId);

  // the drawn lines are too thin to click, so an unseen wider copy takes the pointer
  map.addLayer({
    id: LAYER_IDS.transmissionLinesHit,
    type: 'line',
    source: LAYER_IDS.transmissionLinesSource,
    layout: { visibility: 'none', 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-width': 10, 'line-opacity': 0 },
  }, beforeId);

  bindLayerInteractions(map, LAYER_IDS.transmissionLinesHit, {
    ...featureInfo('transmissionLine', LAYER_SYMBOLS.transmissionLines),
    click: (clickedMap, event) => {
      // markers above the line keep priority for taps
      if (hasInteractiveFeatureAtPoint(clickedMap, event.point, MARKER_LAYER_IDS)) return;
      showFeaturePopup(clickedMap, event, 'transmissionLine', LAYER_SYMBOLS.transmissionLines);
    },
  });
}

// a hidden land ownership layer: a light fill and a solid outline in one color
function addLandLayers(map, sourceId, fillLayerId, lineLayerId, color, beforeId) {
  addGeoJSONSource(map, sourceId);
  map.addLayer({
    id: fillLayerId,
    type: 'fill',
    source: sourceId,
    layout: { visibility: 'none' },
    paint: {
      'fill-color': color,
      'fill-opacity': 0.28,
    },
  }, beforeId);
  map.addLayer({
    id: lineLayerId,
    type: 'line',
    source: sourceId,
    layout: { visibility: 'none' },
    paint: {
      'line-color': color,
      'line-width': 1.25,
    },
  }, beforeId);
}

// layers that are off at startup and slow or heavy to fetch wait until their row is switched on
// preload also fetches the ones worth having before they are asked for
function loadDeferredLayers(map, { preload = false } = {}) {
  // the lines are a couple of megabytes
  loadLayerWhenChecked(map, LEGEND_LAYERS.transmissionLines, LAYER_IDS.transmissionLinesSource, {}, () =>
    fetchJson(DATA_URLS.transmissionLines, 'Transmission lines')
  );
  // each file widens the timeline to the years it covers
  for (const [label, sourceId, url] of [
    [LEGEND_LAYERS.fireHistoryPerimeters, LAYER_IDS.fireHistoryPerimetersSource, DATA_URLS.fireHistoryPerimeters],
    [LEGEND_LAYERS.fireHistoryIgnitions, LAYER_IDS.fireHistoryIgnitionsSource, DATA_URLS.fireHistoryIgnitions],
  ]) {
    if (layerIsRemoved(label)) continue;
    loadLayerWhenChecked(map, label, sourceId, {}, () => loadFireHistoryFile(url, label));
  }
  // the Forest Service query is the slowest request the map makes
  loadLayerWhenChecked(map, LEGEND_LAYERS.nationalForests, LAYER_IDS.nationalForestsSource, { preload }, () =>
    fetchArcGISGeoJSON(DATA_URLS.nationalForests, {
      where: "ownerclassification='USDA FOREST SERVICE'",
      outFields: 'ownerclassification,forestname',
      orderByFields: 'objectid',
      geometry: REGION_DATA_BOUNDS.flat().join(','),
      geometryType: 'esriGeometryEnvelope',
      // bounds are longitude and latitude, so tell ArcGIS their input CRS
      inSR: '4326',
      spatialRel: 'esriSpatialRelIntersects',
      geometryPrecision: '4',
      maxAllowableOffset: '0.005',
    })
  );
  // every Oregon and Washington state parcel fits in one page of about a megabyte
  loadLayerWhenChecked(map, LEGEND_LAYERS.stateLands, LAYER_IDS.stateLandsSource, {}, () =>
    fetchArcGISGeoJSON(DATA_URLS.padusFee, {
      where: "Own_Type='STAT' AND State_Nm IN ('OR','WA')",
      outFields: 'Own_Name,Unit_Nm',
      geometryPrecision: '4',
      maxAllowableOffset: '0.005',
    })
  );
  // the federal land filter's file holds the DOI feature, so the layer and the coverage numbers share one shape
  loadLayerWhenChecked(map, LEGEND_LAYERS.doiLands, LAYER_IDS.doiLandsSource, {}, loadDoiLands);
  loadLayerWhenChecked(map, LEGEND_LAYERS.tribalLands, LAYER_IDS.tribalLandsSource, {}, () =>
    fetchJson(TRIBAL_LANDS_URL, LEGEND_LAYERS.tribalLands)
  );
}

async function loadDoiLands() {
  const data = await fetchJson(DOI_LANDS_URL, LEGEND_LAYERS.doiLands);
  const feature = data?.features?.find(({ id, properties }) =>
    (properties?.divisionId ?? id) === DOI_LANDS_DIVISION_ID);
  if (!feature) throw new Error(`${DOI_LANDS_DIVISION_ID} is missing from ${DOI_LANDS_URL}`);
  return {
    type: 'FeatureCollection',
    features: [{ type: 'Feature', properties: {}, geometry: feature.geometry }],
  };
}

function loadLayerWhenChecked(map, label, sourceId, { preload = false }, loader) {
  if (deferredLayerLoads.has(label) || !(preload || legendControl.isChecked(label))) return;

  legendControl.setLoading(label, true);
  deferredLayerLoads.set(label, hydrateLegendLayer(
    label,
    safelyLoadLegend(label.toLowerCase(), label, loader),
    (data) => setSourceData(map, sourceId, data)
  ));
}

// the tileset carries the QWRA class colors, so the layer only sets opacity
function burnProbabilityPaint() {
  return {
    'raster-opacity': 0.72,
    'raster-resampling': 'nearest',
  };
}

function addBoundaryLayers(map) {
  // swap the interactive copy as the zoom crosses each DIVISION_LEVELS step, and fill the
  // drawn copies that are about to show
  map.on('zoom', () => {
    for (const division of DIVISION_TYPES) {
      if (!divisionIsShown(map, division)) continue;
      drawDivisionLevel(map, division);
      drawLevelCopies(map, division);
    }
  });

  for (const division of DIVISION_TYPES) {
    // label points stay separate so text placement does not depend on polygon shape
    addGeoJSONSource(map, division.sourceId);
    addGeoJSONSource(map, division.labelSourceId);
    // whole areas draw the base fill, outlines, and selection border, and take the clicks,
    // while hover and the selection fill stay on the measured part
    const outlineSource = division.outlineSourceId ?? division.sourceId;
    if (division.outlineSourceId) addGeoJSONSource(map, division.outlineSourceId);
    addGeoJSONSource(map, division.bandSourceId);
    division.levels?.forEach((copy) => {
      addGeoJSONSource(map, copy.shapesSourceId);
      addGeoJSONSource(map, copy.bandSourceId);
    });

    addDivisionLayer(map, division, {
      id: division.fillLayerId,
      type: 'fill',
      source: outlineSource,
      filter: WHOLE_AREA_FILTER,
      layout: { visibility: 'none' },
      paint: {
        'fill-color': BOUNDARY_FILL_COLOR,
        'fill-opacity': BOUNDARY_SYMBOLOGY.outdoors.fillOpacity,
      },
    });

    // hover is a separate translucent layer so the base fill stays neutral
    addDivisionLayer(map, division, {
      id: division.hoverLayerId,
      type: 'fill',
      source: division.sourceId,
      filter: divisionFilterExpression(NO_DIVISION_SELECTED),
      layout: { visibility: 'none' },
      paint: {
        'fill-color': SELECTED_BOUNDARY_COLOR,
        // the hover outline does most of the work, so the tint stays light over viewsheds
        'fill-opacity': HOVER_FILL_REST_OPACITY,
        // the pulse sets opacity every frame, so skip the default paint transition
        'fill-opacity-transition': { duration: 0, delay: 0 },
      },
    });

    // the hover outline marks the area without tinting the layers beneath it
    addDivisionLayer(map, division, {
      id: division.hoverLineLayerId,
      type: 'line',
      source: outlineSource,
      filter: divisionFilterExpression(NO_DIVISION_SELECTED),
      layout: { visibility: 'none' },
      paint: {
        'line-color': SELECTED_BOUNDARY_COLOR,
        'line-opacity': 0.95,
        'line-width': byZoom([[5, 1.3], [9, 1.9], [13, 2.6]]),
        'line-emissive-strength': 1,
      },
    });

    // outlines use zoom-based widths to stay visible at both regional and local scales
    addDivisionLayer(map, division, {
      id: division.layerId,
      type: 'line',
      source: outlineSource,
      filter: WHOLE_AREA_FILTER,
      layout: { visibility: 'none' },
      paint: {
        'line-color': BOUNDARY_SYMBOLOGY.outdoors.lineColor,
        'line-opacity': BOUNDARY_SYMBOLOGY.outdoors.lineOpacity,
        'line-width': byZoom([[5, 0.8], [9, 1.35], [13, 2]]),
        'line-emissive-strength': 0.65,
      },
    });

    addDivisionLayer(map, division, {
      id: division.innerBandLayerId,
      type: 'line',
      source: division.bandSourceId,
      layout: { visibility: 'none', 'line-join': 'round' },
      paint: {
        'line-color': BOUNDARY_SYMBOLOGY.outdoors.lineColor,
        'line-opacity': BOUNDARY_INNER_BAND_OPACITY.outdoors,
        ...innerBandPaint([[5, 4], [9, 7], [13, 10]]),
      },
    });

    // labels consume the precomputed point source registered when options load
    map.addLayer({
      id: division.labelLayerId,
      type: 'symbol',
      source: division.labelSourceId,
      layout: {
        visibility: 'none',
        'text-field': ['coalesce', ['get', 'shortName'], ['get', 'name']],
        'text-size': byZoom([[5, 10], [8, 11.5], [12, 13]]),
        'text-max-width': 9,
        'text-padding': 5,
        'text-variable-anchor': ['center', 'top', 'bottom'],
        'text-radial-offset': 0.35,
      },
      paint: {
        'text-color': '#334553',
        'text-halo-color': 'rgba(255, 255, 255, 0.94)',
        'text-halo-width': 1.5,
        'text-halo-blur': 0.25,
      },
    });

    if (division.selectedFillLayerId) {
      map.addLayer({
        id: division.selectedFillLayerId,
        type: 'fill',
        source: division.sourceId,
        filter: divisionFilterExpression(NO_DIVISION_SELECTED),
        layout: { visibility: 'none' },
        paint: {
          'fill-color': SELECTED_BOUNDARY_COLOR,
          'fill-opacity': SELECTED_MEASURED_FILL_OPACITY,
        },
      });
    }

    // the casing sits under the selected outline to separate it from light ground
    addDivisionLayer(map, division, {
      id: division.selectedCasingLayerId,
      type: 'line',
      source: outlineSource,
      filter: divisionFilterExpression(NO_DIVISION_SELECTED),
      layout: { visibility: 'none', 'line-join': 'round' },
      paint: {
        'line-color': SELECTION_CASING_COLOR,
        'line-opacity': SELECTION_CASING_OPACITY,
        'line-width': byZoom([[5, 3.8], [9, 5.0], [13, 6.3]]),
      },
    });

    // selected outline uses its own filter so hover can remain transient
    addDivisionLayer(map, division, {
      id: division.selectedLayerId,
      type: 'line',
      source: outlineSource,
      filter: divisionFilterExpression(NO_DIVISION_SELECTED),
      layout: { visibility: 'none' },
      paint: {
        'line-color': SELECTED_BOUNDARY_COLOR,
        'line-opacity': 1,
        'line-width': byZoom([[5, 1.8], [9, 2.6], [13, 3.5]]),
        'line-emissive-strength': 1,
      },
    });

    bindDivisionInteractions(map, division);
  }

  onBasemapChange((basemap) => applyBoundarySymbology(map, basemap));
}

function applyBoundarySymbology(map, basemap) {
  const { lineColor, lineOpacity, fillOpacity } = basemapColor(BOUNDARY_SYMBOLOGY, basemap);
  const bandOpacity = basemapColor(BOUNDARY_INNER_BAND_OPACITY, basemap);
  for (const division of DIVISION_TYPES) {
    const paint = (layerId, name, value) => setDivisionPaint(map, division, layerId, name, value);
    paint(division.layerId, 'line-color', lineColor);
    paint(division.layerId, 'line-opacity', lineOpacity);
    paint(division.fillLayerId, 'fill-opacity', fillOpacity);
    paint(division.innerBandLayerId, 'line-color', lineColor);
    paint(division.innerBandLayerId, 'line-opacity', bandOpacity);
  }
}

async function loadFilterOptions(typeValue) {
  await filterSourcesReady;
  if (typeValue === 'camera') {
    // camera choices depend on the provider hydration, not just map setup
    const features = await cameraFeaturesReady;
    const providerNames = CAMERA_PROVIDERS.map(({ name }) => name);
    // numeric collation keeps labels like Camera 2 ahead of Camera 10
    const cameraOptions = features.map((feature) => ({
      value: cameraOptionId(feature),
      label: feature.properties?.name || 'Camera',
      group: cameraOperator(feature.properties),
    })).sort((a, b) =>
      // the panel lists groups in the order they first appear, so keep providers together
      providerNames.indexOf(a.group) - providerNames.indexOf(b.group) ||
      LABEL_COLLATOR.compare(a.label, b.label));
    // camera names are already short and are kept whole
    anchorSlugsByType.set(typeValue, anchorOptionSlugs(cameraOptions, { shorten: false }));
    return cameraOptions;
  }

  const options = await loadDivisionOptions(activeMap, typeValue);
  anchorSlugsByType.set(typeValue, anchorOptionSlugs(options));
  return options;
}

// open the filter named by the URL query string; unknown names leave the page as it is
async function applyAnchor() {
  // a refresh starts over from the default view; settings are kept separately
  if (isPageReload()) {
    setAnchor('');
    return;
  }
  // a page without a link leaves alone any open the Info splash started while loading
  const anchor = parseAnchor(window.location.search);
  if (!anchor) return;
  await openAnchor(anchor, ++anchorRequest);
}

// opens the view an anchor names, as { type, option } slugs; the Info splash's camera
// links come through here too. request is the anchorRequest that owns this open
async function openAnchor(anchor, request = ++anchorRequest) {
  if (!anchor) return;

  const type = anchorType(FILTER_TYPES, anchor.type);
  if (!type) return;
  if (!anchor.option) {
    await filterControl.selectType(type.value);
    return;
  }

  try {
    await loadFilterOptions(type.value);
  } catch (error) {
    console.error('Unable to open anchor link:', error);
    return;
  }

  // a newer link or selection owns the page if these options loaded late
  if (request !== anchorRequest) return;
  const id = anchorOptionValue(anchorSlugsByType.get(type.value), anchor.option);

  // an option that no longer exists still lands on its filter type, but a link that Back,
  // Reset map or another pick overtook (null) stays dropped
  if (id == null || (await filterControl.select(type.value, id)) === false) {
    await filterControl.selectType(type.value);
  }
}

// record the current filter in the URL query string without adding a history entry
async function writeAnchor(type, id) {
  const request = ++anchorRequest;
  // filter types left out of js/visible-content.js have no link
  const typeSlug = anchorSlug(FILTER_TYPES.find(({ value }) => value === type)?.label);
  let optionSlug = null;

  if (typeSlug && id != null) {
    // a map click can pick an option before its filter list has ever loaded
    if (!anchorSlugsByType.has(type)) await loadFilterOptions(type).catch(() => {});
    if (request !== anchorRequest) return;
    optionSlug = anchorSlugsByType.get(type)?.get(`${id}`) ?? null;
  }

  // a pick with no link of its own must not leave another selection's link behind
  const linkable = id == null || optionSlug || activeFilterType === type;
  if (linkable) setAnchor(typeSlug, optionSlug);
  else setAnchor('');
}

// true when the viewer refreshed the page rather than opening a link
function isPageReload() {
  const [navigation] = performance.getEntriesByType?.('navigation') ?? [];
  return navigation?.type === 'reload';
}

function setAnchor(typeSlug, optionSlug) {
  const { pathname, search, hash } = window.location;
  // other query parameters stay as they are
  const next = formatAnchor(typeSlug, optionSlug, search);
  if (search === next) return;
  window.history.replaceState(null, '', `${pathname}${next}${hash}`);
  announceAnchor(formatAnchor(typeSlug, optionSlug));
}

async function loadDivisionOptions(map, typeValue) {
  const division = divisionType(typeValue);
  if (!division) throw new Error(`Unknown division type: ${typeValue}`);

  const [data, outlines] = await Promise.all([
    loadDivisionData(division),
    division.outlineUrl ? loadDivisionOutlines(division) : null,
  ]);
  if (outlines) {
    setSourceData(map, division.outlineSourceId, outlines);
    setSourceData(map, division.bandSourceId, bandParts(outlines.features));
  }

  // the coarsest copy draws first, then a finer one replaces it if the map is zoomed in
  if (!divisionDrawnLevels.has(division.value)) {
    drawDivisionShapes(map, division, data);
    divisionDrawnLevels.set(division.value, COARSEST_DIVISION_LEVEL);
  }
  drawDivisionLevel(map, division);
  drawLevelCopies(map, division);
  const labelled = data.features
    .filter((feature) => !isCombinedDivision(feature) && !isDivisionPortion(feature));

  // precomputed label points keep text placement independent of polygon geometry
  setSourceData(map, division.labelSourceId, {
    type: 'FeatureCollection',
    features: labelled.flatMap((feature) => {
      const coordinates = feature.properties?.labelPoint;
      // malformed or missing label points should not block the polygon options
      if (!Array.isArray(coordinates) || coordinates.length !== 2 ||
          !coordinates.every(Number.isFinite)) return [];
      return [{
        type: 'Feature',
        geometry: { type: 'Point', coordinates },
        properties: {
          name: feature.properties.name,
          shortName: feature.properties.shortName,
        },
      }];
    }),
  });

  return divisionOptions(division, data.features);
}

function drawDivisionShapes(map, division, data) {
  // a combined option has no shape of its own on the map, so clicks and labels land on its members;
  // portions stay in the source only so a state option can outline its own side of the line
  const drawn = data.features.filter((feature) => !isCombinedDivision(feature));
  setSourceData(map, division.sourceId, { ...data, features: drawn });
}

// which drawn copies each type's sources hold, keyed by `${type}:${level}`
const divisionLevelCopies = new Set();

// fill the drawn copies whose zoom range is at or near the current zoom; each copy's data
// never changes, so it is set once and the layers' opacity does the rest
function drawLevelCopies(map, division) {
  if (!division.levels || !divisionDrawnLevels.has(division.value)) return;
  const zoom = map.getZoom();
  division.levels.forEach((copy, index) => {
    const key = `${division.value}:${copy.level}`;
    const { from, to } = divisionLevelRange(index);
    if (divisionLevelCopies.has(key) || zoom < from - DIVISION_PRELOAD_ZOOMS || zoom >= to) return;
    divisionLevelCopies.add(key);
    loadDivisionLevel(division, copy.level)
      .then((data) => {
        const drawn = data.features.filter((feature) => !isCombinedDivision(feature));
        setSourceData(map, copy.shapesSourceId, { ...data, features: drawn });
        setSourceData(map, copy.bandSourceId, bandParts(drawn));
      })
      // a later zoom retries
      .catch(() => divisionLevelCopies.delete(key));
  });
}

// whole areas split into one polygon per part, each carrying its bandRadius from the build
function bandParts(features) {
  return {
    type: 'FeatureCollection',
    features: features
      .filter((feature) => !isCombinedDivision(feature) && !isDivisionPortion(feature))
      .flatMap((feature) => {
        const { geometry, properties } = feature;
        const parts = geometry?.type === 'MultiPolygon' ? geometry.coordinates
          : geometry?.type === 'Polygon' ? [geometry.coordinates] : [];
        return parts.map((coordinates, index) => {
          const radius = properties?.bandRadii?.[index];
          return {
            type: 'Feature',
            geometry: { type: 'Polygon', coordinates },
            properties: { divisionId: properties?.divisionId, ...(Number.isFinite(radius) && { bandRadius: radius }) },
          };
        });
      }),
  };
}

function divisionIsShown(map, division) {
  return divisionLayerIds(division).some((layerId) =>
    map.getLayer(layerId) && map.getLayoutProperty(layerId, 'visibility') !== 'none');
}

// put the copy that fits the current zoom in a type's source, once its coarsest copy has loaded
async function drawDivisionLevel(map, division) {
  const drawn = divisionDrawnLevels.get(division.value);
  if (!drawn) return;
  const level = divisionLevelAt(map.getZoom());
  if (drawn === level) return;
  divisionDrawnLevels.set(division.value, level);

  let data;
  try {
    data = await loadDivisionLevel(division, level);
  } catch {
    // the previous copy stays drawn and a later zoom retries
    if (divisionDrawnLevels.get(division.value) === level) divisionDrawnLevels.set(division.value, drawn);
    return;
  }
  // the zoom may have crossed again while the copy downloaded
  if (divisionDrawnLevels.get(division.value) === level) drawDivisionShapes(map, division, data);
}

// names-only options for the panel search, so typing never downloads geometry
async function searchFilterOptions(typeValue) {
  if (typeValue === 'camera') return loadFilterOptions(typeValue);
  const division = divisionType(typeValue);
  if (!division) throw new Error(`Unknown division type: ${typeValue}`);

  divisionOptionsIndex ??= fetchJson(DATA_URLS.divisionOptions, 'Division options')
    .catch((error) => {
      // let a later search retry after network or parse failure
      divisionOptionsIndex = null;
      throw error;
    });
  const properties = (await divisionOptionsIndex)[typeValue] ?? [];
  return divisionOptions(division, properties
    .filter((entry) => filterOptionIsVisible(division, entry))
    .map((entry) => ({ properties: entry })));
}

// the menu entries for a division type, from full features or the names-only index
function divisionOptions(division, features) {
  const typeValue = division.value;
  return features.filter((feature) => !isDivisionPortion(feature)).map((feature) => ({
    value: feature.properties.divisionId,
    label: feature.properties.label,
    state: feature.properties.state,
    combined: isCombinedDivision(feature),
    // the sidebar marks "All" options that open the full summary report
    report: isCombinedDivision(feature) && offersSummaryReport(typeValue),
    rank: filterOptionRank(division, feature.properties),
    // the combined option stays first, then listed options keep their order from
    // js/visible-content.js, and ties fall back to the label
  })).sort((a, b) => b.combined - a.combined || a.rank - b.rank
    || LABEL_COLLATOR.compare(a.label, b.label));
}

// an option that stands for several others, e.g. All ODF districts; it lists them in memberDivisionIds
function isCombinedDivision(feature) {
  return Array.isArray(feature?.properties?.memberDivisionIds);
}

// the part of an area inside one state, e.g. Umatilla's Oregon portion in Oregon National Forests
function isDivisionPortion(feature) {
  return Boolean(feature?.properties?.partOfDivisionId);
}

function cameraOptionId(feature) {
  const properties = feature.properties || {};
  // some camera feeds lack ids, so use name and coordinates as a fallback
  return String(properties.id ?? properties.viewshed_id ??
    `${properties.name}|${feature.geometry?.coordinates?.join(',')}`);
}

// a layer filter can only match a stored property, so each camera keeps its list id
function withCameraOptionIds(features) {
  return features.map((feature) => ({
    ...feature,
    properties: { ...feature.properties, optionId: cameraOptionId(feature) },
  }));
}

function cameraFeatureById(cameraId) {
  // normalize ids because menu values and provider properties may differ in type
  return cameraFeatures.find((item) => cameraOptionId(item) === String(cameraId));
}

function polygonFilterIsActive() {
  return polygonSelected && Boolean(activeFilterType && activeFilterType !== 'camera');
}

// show or hide one legend layer by label through the checkbox path
// returns false for unknown labels; safe before the map connects
function setLayerVisibility(label, visible) {
  // presets may name a layer that js/visible-content.js currently leaves out
  if (layerIsRemoved(label)) return false;
  const found = legendControl.setVisible(label, visible);
  if (!found) console.warn(`Unknown legend layer: ${label}`);
  return found;
}

function layerIsRemoved(label) {
  return legendRows.removed.some((item) =>
    item.label === label || item.children?.some((child) => child.label === label));
}

// apply the configured basemap and layer toggles for a filter type
// types without a preset leave the current view untouched
function applyLayerPresetForFilter(filterType) {
  const preset = layerPresetForFilter(filterType);
  if (!preset) return;

  // off runs first so a label listed in both ends up visible
  for (const label of preset.layersOff ?? []) setLayerVisibility(label, false);
  for (const label of preset.layersOn ?? []) {
    // a row that was already on is the user's choice and stays on later
    const wasOff = !legendControl.isChecked(label);
    if (setLayerVisibility(label, true) && wasOff) presetLayersOn.add(label);
  }

  if (preset.basemap) {
    setBasemap(preset.basemap).catch((error) => {
      console.error('Failed to apply preset basemap:', error);
    });
  }
}

// switch off the rows the last preset turned on, once its filter type is left
function hidePresetLayers() {
  const labels = [...presetLayersOn];
  presetLayersOn.clear();
  for (const label of labels) setLayerVisibility(label, false);
}

// list category change resets map selection and stale camera requests
function typeSelected(type) {
  // invalidate pending camera metrics and queued zooms before the old result panel is cleared
  cameraResultRequest += 1;
  cancelMapFraming();
  polygonSelected = false;

  // dropping the picked option reselects the same type, which keeps its layers as they are,
  // including any the user switched off since
  const changed = (type || null) !== activeFilterType;
  if (changed) hidePresetLayers();
  activeFilterType = type || null;
  if (type && changed) applyLayerPresetForFilter(type);

  // null is the brief gap while options load, so the link waits for the real type
  if (type) writeAnchor(type);

  if (activeMap) {
    clearDivisionFilter(activeMap);
    if (type && type !== 'camera') showDivisionType(activeMap, type);
    selectCameraViewshed(activeMap, null);
  }

  resultsControl.clear();
}

// list picks and map polygon clicks use the same selection path
function optionSelected(type, id) {
  if (!activeMap || !id) return;
  activeFilterType = type;
  if (type === 'camera') {
    const feature = cameraFeatureById(id);
    if (!feature) {
      console.warn(`Camera ${id} is not available`);
      return;
    }
    showCameraResult(activeMap, feature);
    return;
  }

  // area results replace any camera request still waiting on coverage metrics
  // a new area selection drops any camera viewshed highlight
  cameraResultRequest += 1;
  polygonSelected = true;
  selectCameraViewshed(activeMap, null);
  selectDivision(activeMap, type, id);
  writeAnchor(type, id);
}

async function polygonClicked(type, id) {
  if (!type || !id) return;
  // use the filter panel path when its options are ready so both controls stay in sync
  const synced = await filterControl.select(type, id);
  // map selection still works before its option list finishes loading,
  // but not once Back or Reset map has taken over (null)
  if (synced === false) optionSelected(type, id);
}

// browser click events already turned into a camera pick, so overlapping provider layers act once
const handledCameraClicks = new WeakSet();

async function cameraClicked(cameraId, mapFeature) {
  if (!activeMap || cameraId == null || cameraId === '') return;

  // prefer the canonical loaded feature but accept the rendered feature during startup
  const feature = cameraFeatureById(cameraId) || mapFeature;
  if (!feature) return;

  selectCameraViewshed(activeMap, feature.properties?.viewshed_id, feature.properties?.name);

  // keep polygon details in the result panel while highlighting the camera
  if (polygonFilterIsActive()) return;

  // with no area picked, a camera click opens the camera reports with that camera picked,
  // so the menu, map, results and link always agree
  const synced = await filterControl.select('camera', cameraOptionId(feature));
  // camera options that can't load still show the result, but a click that Back or
  // Reset map overtook (null) is dropped
  if (synced === false) showCameraResult(activeMap, feature);
}

function clearFilter() {
  // prevent a late metrics response or queued zoom from overtaking the cleared state
  cameraResultRequest += 1;
  cancelMapFraming();
  polygonSelected = false;
  activeFilterType = null;
  hidePresetLayers();

  if (activeMap) {
    clearDivisionFilter(activeMap);
    selectCameraViewshed(activeMap, null);
  }

  resultsControl.clear();
  writeAnchor(null);
}

async function showCameraResult(map, feature) {
  // each selection owns a token; only its latest response may update the panel
  const request = ++cameraResultRequest;
  const framing = framingRequest;
  const properties = feature.properties || {};
  selectCameraViewshed(map, properties.viewshed_id, properties.name);
  const iconUrl = cameraMarkerUrl(properties);
  resultsControl.showLoading(properties.name || 'Camera', { iconUrl });
  writeAnchor('camera', cameraOptionId(feature));

  const metricsById = await loadCameraMetrics();
  // a newer pick owns the panel if this request finished late
  if (request !== cameraResultRequest) return;

  const viewshedId = properties.viewshed_id;
  const metrics = viewshedId
    // accept both the wrapped and legacy id-keyed data shapes
    ? metricsById.viewsheds?.[viewshedId] ?? metricsById[viewshedId] ?? null
    : null;
  resultsControl.showCamera(properties, metrics, feature, { iconUrl });
  collapseControlsOnNarrowScreen();
  if (framing === framingRequest) fitMapToCamera(map, feature);
}

// the marker the camera is drawn with, so the panel title shows its operator
function cameraMarkerUrl(properties) {
  const operator = cameraOperator(properties);
  return providerMarkerUrl(CAMERA_PROVIDERS.find(({ name }) => name === operator) || CAMERA_PROVIDERS[0], properties);
}

// live ALERTWest features carry no operator, so they fall back to the first provider
function cameraOperator(properties) {
  return properties?.operator || CAMERA_PROVIDERS[0].name;
}

// sites kept out of the API draw with the provider's private marker
function providerMarkerUrl({ iconUrl, privateIconUrl }, properties) {
  return privateIconUrl && properties?.outsideApi ? privateIconUrl : iconUrl;
}

// share one metrics request across camera picks
function loadCameraMetrics() {
  cameraMetricsLoad ??= fetchJson(DATA_URLS.cameraCoverage, 'Camera coverage')
    .catch((error) => {
      cameraMetricsLoad = null;
      console.error('Failed to load camera coverage:', error);
      return {};
    });
  return cameraMetricsLoad;
}

// types whose options open other types, e.g. Federal land > National Forest; their areas
// overlap and each one only leads to another list, so the map draws none until a pick
const LIST_ONLY_TYPES = new Set(FILTER_TYPES
  .map(({ value }) => nestedFilterParent(value, FILTER_TYPES)?.type)
  .filter(Boolean));

function showDivisionType(map, typeValue) {
  const selected = divisionType(typeValue);
  // a list-only type keeps just its selection layers, so nothing is hovered or clicked
  const shown = selected && LIST_ONLY_TYPES.has(selected.value)
    ? new Set(divisionSelectionLayerIds(selected))
    : null;

  // every type's layers are set below, so a search result's preview no longer owns any
  previewedDivision = null;
  // clear hidden categories too so switching back cannot reveal stale highlights
  for (const division of DIVISION_TYPES) {
    for (const layerId of divisionLayerIds(division)) {
      setLayerVisible(map, layerId, division === selected && (!shown || shown.has(layerId)));
    }
    setDivisionLayerFilter(map, division, NO_DIVISION_SELECTED);
    setDivisionHoverFilter(map, division, NO_DIVISION_SELECTED);
  }
  // a type loaded at another zoom catches up when it is shown again
  if (selected) {
    drawDivisionLevel(map, selected);
    drawLevelCopies(map, selected);
  }
}

// a finer copy, only fetched once a type is shown zoomed in; selection keeps the coarsest features
function loadDivisionLevel(division, level) {
  if (level === COARSEST_DIVISION_LEVEL) return loadDivisionData(division);
  const key = `${division.value}:${level}`;
  if (!divisionLevelLoads.has(key)) {
    divisionLevelLoads.set(key, fetchJson(division.levelUrls[level], `${division.label} ${level} data`)
      .then((data) => {
        if (data?.type !== 'FeatureCollection' || !Array.isArray(data.features)) {
          throw new Error(`${division.label} ${level} data is not a FeatureCollection`);
        }
        const visible = data.features.filter((feature) =>
          filterOptionIsVisible(division, feature.properties));
        windRingsInsideRight(visible);
        return { ...data, features: visible };
      })
      .catch((error) => {
        divisionLevelLoads.delete(key);
        console.error(`Failed to load ${division.label} ${level} data:`, error);
        throw error;
      }));
  }
  return divisionLevelLoads.get(key);
}

function loadDivisionData(division) {
  if (!divisionLoads.has(division.value)) {
    // share one request per category across menu and map interactions
    const load = fetchJson(division.levelUrls[COARSEST_DIVISION_LEVEL], `${division.label} data`)
      .then((data) => {
        if (data?.type !== 'FeatureCollection' || !Array.isArray(data.features)) {
          throw new Error(`${division.label} data is not a FeatureCollection`);
        }

        const unmatched = unmatchedFilterOptions(division, data.features);
        if (unmatched.length) {
          console.warn(`VISIBLE_FILTERS lists unknown ${division.label} options:`, unmatched);
        }

        // options left out of js/visible-content.js are dropped before the menu, map, and selection see them
        const visible = data.features.filter((feature) =>
          filterOptionIsVisible(division, feature.properties));
        // the inner bands offset to the right of each ring
        windRingsInsideRight(visible);

        // retain source features for result details and later bounds fitting
        const features = new Map(
          visible.map((feature) => [feature.properties?.divisionId, feature])
        );
        divisionFeatures.set(division.value, features);
        markLoad(`${division.label} areas loaded`);
        return { ...data, features: visible };
      })
      .catch((error) => {
        // let a later selection retry after network or parse failure
        divisionLoads.delete(division.value);
        console.error(`Failed to load ${division.label} divisions:`, error);
        throw error;
      });

    divisionLoads.set(division.value, load);
  }

  return divisionLoads.get(division.value);
}

// whole-area outlines for a type whose shapes are only the measured part; null when they fail,
// which leaves the list and the measured fill working without the outline and map clicks
const divisionOutlineLoads = new Map();

function loadDivisionOutlines(division) {
  if (!divisionOutlineLoads.has(division.value)) {
    divisionOutlineLoads.set(division.value, fetchJson(division.outlineUrl, `${division.label} outlines`)
      .then((data) => {
        windRingsInsideRight(data?.features ?? []);
        return data;
      })
      .catch((error) => {
        divisionOutlineLoads.delete(division.value);
        console.error(`Failed to load ${division.label} outlines:`, error);
        return null;
      }));
  }
  return divisionOutlineLoads.get(division.value);
}

function selectDivision(map, typeValue, divisionId) {
  const division = divisionType(typeValue);
  if (!division) return;

  const feature = divisionFeatures.get(typeValue)?.get(divisionId);
  // a combined option highlights every member together
  setDivisionLayerFilter(
    map,
    division,
    (isCombinedDivision(feature) ? feature.properties.memberDivisionIds : divisionId)
      || NO_DIVISION_SELECTED
  );

  if (!divisionId) {
    resultsControl.clear();
    return;
  }

  if (!feature) {
    console.warn(`Division ${divisionId} is not available`);
    resultsControl.clear();
    return;
  }

  resultsControl.showPolygon(typeValue, feature, polygonCameraCounts(feature));
  // an early selection fills in its camera counts once every provider has loaded
  if (!camerasLoaded) {
    cameraFeaturesReady.then(() => resultsControl.updatePolygonCameraCounts(feature, polygonCameraCounts(feature)));
  }
  // the whole outlined area's coverage and cameras, beside the measured land's
  if (division.wholeMetricsUrl) {
    Promise.all([loadDivisionOutlines(division), loadWholeAreaMetrics(division), cameraFeaturesReady])
      .then(([outlines, metrics]) => resultsControl.updatePolygonWholeArea(feature, wholeArea(feature, outlines, metrics)))
      .catch((error) => console.error(`Failed to load whole ${division.label} metrics:`, error));
  }
  collapseControlsOnNarrowScreen();
  fitMapToBounds(map, featureBounds(feature));
}

// camera markers inside the area per provider, or null until the providers load
function polygonCameraCounts(feature) {
  if (!camerasLoaded) return null;
  return countCamerasIn(feature.geometry);
}

function countCamerasIn(geometry) {
  return countPointsInGeometry(
    { features: cameraFeatures },
    geometry,
    (camera) => cameraOperator(camera.properties),
  );
}

const wholeAreaMetricsLoads = new Map();

function loadWholeAreaMetrics(division) {
  if (!wholeAreaMetricsLoads.has(division.value)) {
    wholeAreaMetricsLoads.set(division.value, fetchJson(division.wholeMetricsUrl, `whole ${division.label} metrics`)
      .catch((error) => {
        wholeAreaMetricsLoads.delete(division.value);
        throw error;
      }));
  }
  return wholeAreaMetricsLoads.get(division.value);
}

// the whole area's coverage, plus the cameras inside its outline; a combined option takes
// every member's outline, so a camera on a shared edge still counts once
function wholeArea(feature, outlines, metrics) {
  const { divisionId, memberDivisionIds } = feature.properties;
  const ids = new Set(isCombinedDivision(feature) ? memberDivisionIds : [divisionId]);
  const coordinates = (outlines?.features || [])
    .filter((outline) => ids.has(outline.properties?.divisionId))
    .flatMap(({ geometry }) => (geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates));
  return {
    properties: metrics?.units?.[divisionId] || null,
    cameraCounts: coordinates.length ? countCamerasIn({ type: 'MultiPolygon', coordinates }) : null,
  };
}

function clearDivisionFilter(map) {
  // hide every category and clear both hover and selected expressions
  showDivisionType(map, null);
  map.getCanvas().style.cursor = '';
}

function collapseControlsOnNarrowScreen() {
  // collapsing frees map width after the result panel opens on phones
  if (!window.matchMedia('(max-width: 900px)').matches) return;
  document.getElementById('control-sidebar')?._controlShellApi?.collapse();
}

function divisionType(value) {
  return DIVISION_TYPES.find((division) => division.value === value);
}

function setLayerVisible(map, layerId, visible) {
  // optional layers may not exist yet during startup
  if (map.getLayer(layerId)) {
    map.setLayoutProperty(layerId, 'visibility', visible ? 'visible' : 'none');
  }
}

function setDivisionLayerFilter(map, division, divisionId) {
  for (const layerId of [division.selectedLayerId, division.selectedCasingLayerId,
    division.selectedFillLayerId].flatMap((id) => drawnLayerIds(division, id))) {
    if (map.getLayer(layerId)) {
      map.setFilter(layerId, divisionFilterExpression(divisionId));
    }
  }
}

function setDivisionHoverFilter(map, division, divisionId) {
  for (const layerId of [division.hoverLayerId, division.hoverLineLayerId]
    .flatMap((id) => drawnLayerIds(division, id))) {
    if (map.getLayer(layerId)) map.setFilter(layerId, divisionFilterExpression(divisionId));
  }
}

function divisionFilterExpression(divisionId) {
  // hover fill and selected outline share the same stable property
  if (Array.isArray(divisionId)) return ['in', ['get', 'divisionId'], ['literal', divisionId]];
  return ['==', ['get', 'divisionId'], divisionId];
}

function divisionSelectionLayerIds(division) {
  return [
    division.selectedFillLayerId,
    division.selectedCasingLayerId,
    division.selectedLayerId,
  ].flatMap((layerId) => drawnLayerIds(division, layerId));
}

function divisionLayerIds(division) {
  // visibility is shared by the fill, hover, outline, label, and selection layers
  return [
    division.fillLayerId,
    division.hoverLayerId,
    division.hoverLineLayerId,
    division.layerId,
    division.innerBandLayerId,
    division.labelLayerId,
    division.selectedCasingLayerId,
    division.selectedLayerId,
    division.selectedFillLayerId,
  // the measured fill only exists on some types
  ].flatMap((layerId) => drawnLayerIds(division, layerId));
}

// flash the hover fill, then ease it back to the resting tint
function pulseHoverFill(map, division, pulse) {
  cancelAnimationFrame(pulse.frame);
  const setOpacity = (opacity) => {
    pulse.opacity = opacity;
    setDivisionPaint(map, division, division.hoverLayerId, 'fill-opacity', opacity);
  };
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    setOpacity(HOVER_FILL_REST_OPACITY);
    return;
  }

  // a pulse that starts mid-flash carries on from the current opacity instead of dipping
  const from = pulse.opacity;
  const start = performance.now();
  const step = (now) => {
    const elapsed = now - start;
    let opacity;
    if (elapsed < HOVER_PULSE_RISE_MS) {
      opacity = from + (HOVER_FILL_PEAK_OPACITY - from) * (elapsed / HOVER_PULSE_RISE_MS);
    } else {
      // ease out so most of the fade happens right after the flash
      const t = Math.min((elapsed - HOVER_PULSE_RISE_MS) / HOVER_PULSE_FADE_MS, 1);
      const eased = 1 - (1 - t) ** 3;
      opacity = HOVER_FILL_PEAK_OPACITY
        + (HOVER_FILL_REST_OPACITY - HOVER_FILL_PEAK_OPACITY) * eased;
      if (t >= 1) {
        setOpacity(HOVER_FILL_REST_OPACITY);
        return;
      }
    }
    setOpacity(opacity);
    pulse.frame = requestAnimationFrame(step);
  };
  pulse.frame = requestAnimationFrame(step);
}

// each type's hover flash, shared by the map and its option list so they never both run
const divisionHoverPulses = new Map();

// glow one area, or several for a combined option, or clear the glow with null
function hoverDivision(map, division, divisionIds) {
  if (!divisionHoverPulses.has(division.value)) {
    divisionHoverPulses.set(division.value, { key: null, frame: 0, opacity: HOVER_FILL_REST_OPACITY });
  }
  const pulse = divisionHoverPulses.get(division.value);

  if (!divisionIds) {
    cancelAnimationFrame(pulse.frame);
    pulse.key = null;
    pulse.opacity = HOVER_FILL_REST_OPACITY;
    setDivisionHoverFilter(map, division, NO_DIVISION_SELECTED);
    return;
  }

  setDivisionHoverFilter(map, division, divisionIds);
  // mousemove fires constantly, so only pulse when the glow reaches a new area
  const key = [].concat(divisionIds).join('|');
  if (key !== pulse.key) {
    pulse.key = key;
    pulseHoverFill(map, division, pulse);
  }
}

// option list types whose rows preview their area on the map
const LIST_HOVER_TYPES = new Set(['odf-protection-district', 'utility', 'rfpa', 'national-forest',
  'wildland-fire-unit', 'wa-dnr-region', 'house', 'senate', 'us-house',
  'tribal-land', 'state', 'county']);

// a hovered or focused option row glows its area the way hovering it on the map does
function optionHovered(type, id, { chosen = false } = {}) {
  if (!activeMap) return;
  if (type === 'camera') {
    cameraRowHovered(activeMap, id, chosen);
    return;
  }
  if (!LIST_HOVER_TYPES.has(type)) return;
  const division = divisionType(type);
  if (division) previewDivision(activeMap, division, id);
}

async function previewDivision(map, division, id) {
  const request = ++divisionPreviewRequest;
  if (id == null) {
    hoverDivision(map, division, null);
    endDivisionPreview(map);
    return;
  }

  // a search result can name a type that was never opened, so its shapes load the way opening it would
  if (!divisionDrawnLevels.has(division.value)) {
    try {
      await loadFilterOptions(division.value);
    } catch {
      return;
    }
    if (request !== divisionPreviewRequest) return;
  }
  const feature = divisionFeatures.get(division.value)?.get(id);
  if (!feature) return;

  // a closed type shows just its hover fill and outline, at the detail that fits the zoom
  if (previewedDivision !== division && !divisionIsShown(map, division)) {
    endDivisionPreview(map);
    previewedDivision = division;
    setDivisionHoverLayersVisible(map, division, true);
    drawDivisionLevel(map, division);
    drawLevelCopies(map, division);
  }
  // a combined option glows every member, as selecting it does
  hoverDivision(map, division,
    isCombinedDivision(feature) ? feature.properties.memberDivisionIds : id);
}

// hides the closed type's hover layers again, leaving the map as it was before the preview
function endDivisionPreview(map) {
  if (!previewedDivision) return;
  setDivisionHoverLayersVisible(map, previewedDivision, false);
  previewedDivision = null;
}

function setDivisionHoverLayersVisible(map, division, visible) {
  for (const layerId of [division.hoverLayerId, division.hoverLineLayerId]
    .flatMap((id) => drawnLayerIds(division, id))) {
    setLayerVisible(map, layerId, visible);
  }
}

// one camera glows at a time; chosenId is the picked camera, which stays unlit while its
// rebuilt row is still under the pointer
const cameraGlow = { layerId: null, cameraId: null, chosenId: null, fadeTimer: 0 };

function cameraGlowFilter(cameraId) {
  return nearMarkerFilter(['==', ['get', 'optionId'], cameraId]);
}

// a hovered camera row glows its marker, leaving the row clears it, and picking it fades it
function cameraRowHovered(map, cameraId, chosen) {
  if (cameraId == null) {
    if (chosen) fadeCameraGlow(map);
    // a fade already running is left to finish
    else if (!cameraGlow.fadeTimer) clearCameraGlow(map);
    return;
  }
  if (cameraId === cameraGlow.chosenId) return;

  cameraGlow.chosenId = null;
  clearCameraGlow(map);
  const feature = cameraFeatureById(cameraId);
  const provider = feature && CAMERA_PROVIDERS.find(({ name }) => name === cameraOperator(feature.properties));
  // no glow without the marker it sits behind, e.g. when the provider is turned off
  if (!provider || map.getLayoutProperty(provider.cameraLayerId, 'visibility') === 'none') return;

  const layerId = cameraGlowLayerId(provider);
  if (!map.getLayer(layerId)) return;
  Object.assign(cameraGlow, { layerId, cameraId });
  map.setFilter(layerId, cameraGlowFilter(cameraId));
}

// Mapbox eases the opacity down over the layer's transition, then the glow is cleared
function fadeCameraGlow(map) {
  if (!cameraGlow.layerId) return;
  cameraGlow.chosenId = cameraGlow.cameraId;
  map.setPaintProperty(cameraGlow.layerId, 'icon-opacity', 0);
  cameraGlow.fadeTimer = setTimeout(() => clearCameraGlow(map), CAMERA_GLOW_FADE_MS);
}

function clearCameraGlow(map) {
  clearTimeout(cameraGlow.fadeTimer);
  const { layerId } = cameraGlow;
  if (layerId && map.getLayer(layerId)) {
    map.setFilter(layerId, cameraGlowFilter(NO_CAMERA_GLOW));
    // back to full strength for the next hover while nothing is drawn
    map.setPaintProperty(layerId, 'icon-opacity', 1);
  }
  Object.assign(cameraGlow, { layerId: null, cameraId: null, fadeTimer: 0 });
}

// a soft dot in the provider's color that fades out toward its edge
function registerCameraGlow(map, id, color) {
  if (map.hasImage(id)) return;
  const pixelRatio = 2;
  const size = CAMERA_GLOW_SIZE * pixelRatio;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const context = canvas.getContext('2d');
  const center = size / 2;
  const gradient = context.createRadialGradient(center, center, 0, center, center, center);
  // full color out past the marker's corners so it reads as the marker's own color, then
  // a soft fade; provider colors are #rrggbb, so a two-digit suffix sets the alpha
  gradient.addColorStop(0, color);
  gradient.addColorStop(0.45, color);
  gradient.addColorStop(0.7, `${color}80`);
  gradient.addColorStop(1, `${color}00`);
  context.fillStyle = gradient;
  context.fillRect(0, 0, size, size);
  map.addImage(id, context.getImageData(0, 0, size, size), { pixelRatio });
}

function bindDivisionInteractions(map, division) {
  map.on('mousemove', division.fillLayerId, (event) => {
    const divisionId = event.features?.[0]?.properties?.divisionId;
    // empty space inside a polygon can still return no feature during transitions
    if (!divisionId) return;

    map.getCanvas().style.cursor = 'pointer';
    hoverDivision(map, division, divisionId);
  });

  map.on('mouseleave', division.fillLayerId, () => {
    map.getCanvas().style.cursor = '';
    hoverDivision(map, division, null);
  });

  map.on('click', division.fillLayerId, (event) => {
    // markers above the polygon keep priority for clicks
    if (hasInteractiveFeatureAtPoint(map, event.point)) return;

    const divisionId = event.features?.[0]?.properties?.divisionId;
    if (divisionId) polygonClicked(division.value, divisionId);
  });
}

function hasInteractiveFeatureAtPoint(map, point, candidateLayerIds = INTERACTIVE_LAYER_IDS) {
  // only query layers already installed during asynchronous setup
  const layerIds = candidateLayerIds.filter((layerId) => map.getLayer(layerId));

  return (
    layerIds.length > 0 &&
    map.queryRenderedFeatures(point, { layers: layerIds }).length > 0
  );
}

function orderDivisionLayers(map) {
  const firstPointLayer = [
    LAYER_IDS.lookouts,
    LAYER_IDS.fires,
    ...DIGITIZED_CAMERA_LAYER_IDS,
    // boundaries stay under the camera glows as well as the cameras
    ...CAMERA_GLOW_LAYER_IDS,
    ...CAMERA_LAYER_IDS,
    LAYER_IDS.prescribed,
  ].find((layerId) => map.getLayer(layerId));

  // boundaries and selections draw over the data layers but stay under point markers;
  // without terrain Mapbox keeps strict layer order, so an outline at the very top would
  // cover cameras on the simple basemap. later entries draw above earlier ones
  for (const division of DIVISION_TYPES) {
    for (const layerId of [
      division.hoverLayerId,
      division.selectedFillLayerId,
      division.innerBandLayerId,
      division.layerId,
      division.labelLayerId,
      division.hoverLineLayerId,
      division.selectedCasingLayerId,
      division.selectedLayerId,
    ].flatMap((id) => drawnLayerIds(division, id))) {
      // with no point layers yet, the list order still stacks them at the top
      if (map.getLayer(layerId)) map.moveLayer(layerId, firstPointLayer);
    }
  }
}

function fitMapToCamera(map, feature) {
  // GeoJSON points store longitude before latitude
  const coordinates = feature?.geometry?.coordinates;
  if (!Array.isArray(coordinates) || coordinates.length < 2) return;
  // reject malformed values before they reach Mapbox camera methods
  if (![coordinates[0], coordinates[1]].every(Number.isFinite)) return;

  afterPanelLayout(() => {
    map.easeTo({
      center: coordinates,
      // zoom in enough to inspect the marker without zooming out from a closer view
      zoom: Math.max(map.getZoom(), 8),
      duration: motionDuration(650),
      padding: mapPanelPadding(map),
    });
  });
}

function fitMapToBounds(map, bounds, { maxZoom = 10, duration = 800 } = {}) {
  if (!bounds) return;

  afterPanelLayout(() => {
    map.fitBounds(bounds, {
      duration: motionDuration(duration),
      maxZoom,
      padding: mapPanelPadding(map),
    });
  });
}

// incremented whenever a selection clears or the map moves home, dropping stale queued zooms
let framingRequest = 0;

function cancelMapFraming() {
  framingRequest += 1;
}

onMapHome(cancelMapFraming);

function afterPanelLayout(callback) {
  // two frames cover the panel update and its resulting responsive layout pass
  const request = ++framingRequest;
  requestAnimationFrame(() => {
    if (request !== framingRequest) return;
    requestAnimationFrame(() => {
      if (request !== framingRequest) return;
      callback();
    });
  });
}

// what the export opens framed on: an area's bounds, or a camera close enough to see it
function exportFraming(map, selection) {
  if (selection?.kind === 'camera') {
    const coordinates = selection.geometry?.coordinates;
    if (!Array.isArray(coordinates) || !coordinates.slice(0, 2).every(Number.isFinite)) return {};
    return { bounds: [coordinates, coordinates], maxZoom: Math.max(map.getZoom(), 8) };
  }
  const bounds = featureBounds({ geometry: selection?.geometry, bbox: selection?.bbox });
  return bounds ? { bounds } : {};
}

function featureBounds(feature) {
  const bbox = featureBbox(feature);
  return bbox && [[bbox[0], bbox[1]], [bbox[2], bbox[3]]];
}

const VIEWSHED_TILE_RETRY_LIMIT = 1;

function bindApplicationSourceErrors(map) {
  let viewshedRetries = 0;
  let retrying = false;
  const viewshedLabels = new Map(
    CAMERA_PROVIDERS.map(({ viewshedSourceId, viewshedLabel }) => [viewshedSourceId, viewshedLabel])
  );

  // vector tile failures arrive as map errors rather than fetch rejections
  map.on('error', (event) => {
    const sourceId = event.sourceId;
    const label = viewshedLabels.get(sourceId);

    // vector tiles fail asynchronously, so there is no fetch promise to catch
    if (label) {
      const tileId = event.tile?.tileID?.canonical;
      console.warn(
        `${label} tile failed:`,
        tileId ? `${tileId.z}/${tileId.x}/${tileId.y}` : 'source metadata',
        event.error?.message
      );

      // mapbox keeps tiles in a CacheStorage bucket that survives hard reloads,
      // and Firefox can hand back a truncated copy of large tiles from it, so
      // flush that cache before refetching instead of rereading the bad copy
      if (viewshedRetries < VIEWSHED_TILE_RETRY_LIMIT && !retrying) {
        viewshedRetries += 1;
        retrying = true;
        mapboxgl.clearStorage(() => {
          retrying = false;
          // the flush emptied every source's cache, so refetch them all
          for (const viewshedSourceId of viewshedLabels.keys()) {
            map.getSource(viewshedSourceId)?.reload?.();
          }
        });
        return;
      }

      legendControl.setError(label, 'Camera viewshed tiles did not load');
    }
  });

  // tiles that load after an earlier failure should clear the error icon
  map.on('sourcedata', (event) => {
    const label = viewshedLabels.get(event.sourceId);
    if (!label) return;
    // errored tiles also count as settled, so require a tile that actually loaded
    if (event.dataType !== 'source' || event.tile?.state !== 'loaded') return;
    legendControl.clearError(label);
  });
}

// group provider requests so every layer can hydrate from its own result
function loadLayerData() {
  // launch the requests now before returning the bundle to map setup
  return {
    cameras: safelyLoadLegend(
      'ALERTWest cameras',
      LEGEND_LAYERS.alertWestCameras,
      loadAlertWestCameras
    ),

    panoSites: safelyLoadLegend('Pano AI cameras', LEGEND_LAYERS.panoCameras, () =>
      fetchJson(DATA_URLS.panoCameraSites, 'Pano AI camera sites')
    ),

    enviroVisionSites: safelyLoadLegend('EnviroVision cameras', LEGEND_LAYERS.enviroVisionCameras, () =>
      fetchJson(DATA_URLS.enviroVisionCameraSites, 'EnviroVision camera sites')
    ),

    alertWestSites: safelyLoadLegend('ALERTWest site locations', LEGEND_LAYERS.alertWestCameras, () =>
      fetchJson(DATA_URLS.alertWestCameraSites, 'ALERTWest site locations')
    ),

    fires: safelyLoadLegend('NIFC fires', LEGEND_LAYERS.fires, () =>
      // limit the service response to the two states covered by the map
      fetchArcGISGeoJSON(DATA_URLS.nifcFires, {
        where: "POOState IN ('US-OR','US-WA')",
        outFields: [
          'IncidentName',
          'IncidentSize',
          'PercentContained',
          'POOCounty',
          'POOState',
          'IncidentTypeCategory',
        ].join(','),
      })
    ),

    regionFocus: safelyLoad(
      'Oregon and Washington boundary',
      loadRegionFocusData
    ),

    perimeters: safelyLoadLegend('NIFC perimeters', LEGEND_LAYERS.fires, () =>
      fetchArcGISGeoJSON(
        DATA_URLS.nifcPerimeters,
        {
          where: "attr_POOState IN ('US-OR','US-WA')",
          outFields: [
            'poly_IncidentName',
            'attr_IncidentName',
            'poly_GISAcres',
            'attr_PercentContained',
            'attr_POOCounty',
            'attr_POOState',
            'attr_IncidentTypeCategory',
          ].join(','),
          // precision and offset use geographic-coordinate degrees for these results
          // simplify on the service so large perimeters stay compact in transit
          geometryPrecision: '3',
          maxAllowableOffset: '0.01',
        }
      )
    ),

    prescribed: safelyLoadLegend(
      'Watch Duty prescribed fires',
      LEGEND_LAYERS.prescribed,
      async () => {
        // envelope query reduces transfer; local bounds check trims edge spillover
        const geojson = await fetchArcGISGeoJSON(DATA_URLS.prescribedFires, {
          outFields: 'name,prescribed_date_start,watchduty_url,acreage',
          // filter at the service to avoid downloading records outside the region
          geometry: REGION_DATA_BOUNDS.flat().join(','),
          geometryType: 'esriGeometryEnvelope',
          spatialRel: 'esriSpatialRelIntersects',
        });

        // apply the same inclusive bounds to returned features
        return filterGeoJSONByBounds(geojson, REGION_DATA_BOUNDS);
      }
    ),

    viewshedManifest: safelyLoadLegend(
      'viewshed manifest',
      LEGEND_LAYERS.alertWestViewsheds,
      () => fetchJson(DATA_URLS.viewshedManifest, 'Viewshed manifest'),
      { viewsheds: [] }
    ),

    lookouts: safelyLoadLegend('standing lookouts', LEGEND_LAYERS.lookouts, () =>
      fetchJson(DATA_URLS.standingLookouts, 'Standing lookouts')
    ),
  };
}

// keep digitized camera locations out of the normal UI and startup requests
function bindDigitizedCameraUnlock(map) {
  let sequenceIndex = 0;
  let sequenceStartedAt = 0;

  const resetSequence = () => {
    sequenceIndex = 0;
    sequenceStartedAt = 0;
  };

  const handleKeyDown = (event) => {
    // do not steal keystrokes from typing, IME composition, or key repeat
    if (
      event.repeat ||
      event.isComposing ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      event.shiftKey ||
      isEditableKeyboardTarget(event.target)
    ) {
      resetSequence();
      return;
    }

    const now = performance.now();
    // the timeout is measured from the first key in the sequence
    if (
      sequenceStartedAt &&
      now - sequenceStartedAt > DIGITIZED_CAMERA_UNLOCK_TIMEOUT_MS
    ) {
      resetSequence();
    }

    const expectedKey = DIGITIZED_CAMERA_UNLOCK_SEQUENCE[sequenceIndex];
    if (event.key !== expectedKey) {
      // a mismatched key can immediately start a fresh sequence
      if (event.key === DIGITIZED_CAMERA_UNLOCK_SEQUENCE[0]) {
        sequenceIndex = 1;
        sequenceStartedAt = now;
      } else {
        resetSequence();
      }
      return;
    }

    if (sequenceIndex === 0) sequenceStartedAt = now;
    sequenceIndex += 1;
    if (sequenceIndex !== DIGITIZED_CAMERA_UNLOCK_SEQUENCE.length) return;

    // unlock once per page load so later key presses cannot repeat the request
    document.removeEventListener('keydown', handleKeyDown);
    unlockDigitizedCameraSources(map);
  };

  document.addEventListener('keydown', handleKeyDown);
}

async function unlockDigitizedCameraSources(map) {
  try {
    // install icons and hidden layers before exposing their legend controls
    await ensureDigitizedCameraLayers(map);
    // reconnect so new hidden layers follow the provider checkboxes
    legendControl.connect(map);
    legendControl.setHidden(DIGITIZED_CAMERA_GROUP_LABEL, false);
    await loadDigitizedCameraSources(map);
  } catch (error) {
    console.error('Unable to unlock digitized camera sources:', error);
  }
}

function isEditableKeyboardTarget(target) {
  if (!(target instanceof Element)) return false;
  // contenteditable=false descendants remain eligible for the shortcut
  return Boolean(
    target.closest(
      'input, select, textarea, [contenteditable]:not([contenteditable="false"])'
    )
  );
}

// share the load promise so repeated unlocks do not refetch the data
function loadDigitizedCameraSources(map) {
  digitizedCameraLoad ??= hydrateLegendLayer(
    DIGITIZED_CAMERA_GROUP_LABEL,
    safelyLoadLegend(
      'digitized camera sources',
      DIGITIZED_CAMERA_GROUP_LABEL,
      () =>
        fetchJson(
          DATA_URLS.digitizedCameraSources,
          'Digitized camera sources'
        )
    ),
    (digitizedCameras) => {
      setSourceData(
        map,
        LAYER_IDS.digitizedCamerasSource,
        digitizedCameras
      );
    }
  );

  return digitizedCameraLoad;
}

function ensureDigitizedCameraLayers(map) {
  digitizedCameraLayersLoad ??= addDigitizedCameraLayers(map);
  return digitizedCameraLayersLoad;
}

function safelyLoadLegend(label, legendLabel, loader, fallback) {
  // a removed layer resolves empty without requesting its data
  // camera loaders pass child row labels, so they always run for the filters and results
  if (REMOVED_LAYER_LABELS.has(legendLabel)) {
    return Promise.resolve(fallback ?? emptyFeatureCollection());
  }

  return safelyLoad(label, loader, fallback, (error) => {
    legendControl.setError(
      legendLabel,
      `${label} did not load: ${shortErrorMessage(error)}`
    );
  });
}

// one provider failure becomes an empty layer without blocking the others
async function safelyLoad(
  label,
  loader,
  fallback = emptyFeatureCollection(),
  onError
) {
  try {
    return await loader();
  } catch (error) {
    // return usable empty data so one provider cannot block unrelated layers
    console.error(`Failed to load ${label}:`, error);
    onError?.(error);
    return fallback;
  }
}

function shortErrorMessage(error) {
  const message = error instanceof Error ? error.message : String(error);
  return message.replace(/\s+/g, ' ').slice(0, 120);
}

async function fetchJson(url, label) {
  const response = await fetch(url);
  // include a useful response code while keeping parse errors intact
  if (!response.ok) throw new Error(`${label} HTTP ${response.status}`);
  return response.json();
}

// adapt ALERTWest records to the GeoJSON contract used by map sources
async function loadAlertWestCameras() {
  return camerasToGeoJSON(await fetchJson(CAMERA_API, 'Camera API'));
}

// picks a per-size value for the camera marker size at the current zoom
// private sites draw slashed unless showPrivate is off, as in exports, where they draw like any other camera
function cameraIconImage({ iconId, privateIconId }, showPrivate = true) {
  return cameraZoomStep((size) =>
    privateIconId && showPrivate
      ? ['case', ['==', ['get', 'outsideApi'], true], sizedIconId(privateIconId, size), sizedIconId(iconId, size)]
      : sizedIconId(iconId, size)
  );
}

// the slash means no public feed, which a static export has no use for
function showPrivateCameraMarkers(map, shown) {
  for (const provider of CAMERA_PROVIDERS) {
    if (provider.privateIconId && map?.getLayer(provider.cameraLayerId)) {
      map.setLayoutProperty(provider.cameraLayerId, 'icon-image', cameraIconImage(provider, shown));
    }
  }
}

function cameraZoomStep(valueForSize) {
  return sizeStep(['zoom'], CAMERA_MARKER_SIZES, valueForSize);
}

// a step expression over [minimum input, size] pairs, mapping each size to a value
function sizeStep(input, sizes, valueForSize) {
  const [[, smallestSize], ...largerSizes] = sizes;

  return [
    'step',
    input,
    valueForSize(smallestSize),
    ...largerSizes.flatMap(([minimum, size]) => [minimum, valueForSize(size)]),
  ];
}

async function addCameraLayers(map) {
  const sizes = CAMERA_MARKER_SIZES.map(([, size]) => size);
  // register images before adding symbol layers that reference them
  await Promise.all(
    CAMERA_PROVIDERS.flatMap(({ iconId, iconUrl, privateIconId, privateIconUrl }) => [
      registerMarkerIconSizes(map, { id: iconId, url: iconUrl, sizes }),
      privateIconId && registerMarkerIconSizes(map, { id: privateIconId, url: privateIconUrl, sizes }),
    ])
  );

  const glowFadeMs = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : CAMERA_GLOW_FADE_MS;

  for (const provider of CAMERA_PROVIDERS) {
    const { cameraLayerId, color, sharedSiteIconOffset = [0, 0] } = provider;
    addGeoJSONSource(map, cameraLayerId);
    map.addLayer({
      id: cameraLayerId,
      type: 'symbol',
      source: cameraLayerId,
      filter: nearMarkerFilter(),
      layout: {
        // zoomed out, cameras shrink so dense areas stay readable
        ...markerLayout(cameraIconImage(provider)),
        // shared-site offsets are set for the full-size marker, so they shrink with it
        'icon-offset': cameraZoomStep((size) => [
          'case',
          ['==', ['get', 'sharesAlertWestSite'], true],
          ['literal', sharedSiteIconOffset.map((offset) => Math.round((offset * size) / CAMERA_MARKER_SIZE))],
          ['literal', [0, 0]],
        ]),
      },
    });

    // a hovered camera row glows its marker; every glow sits under the first provider's
    // cameras, so no glow covers another provider's camera on a shared site
    const glowId = cameraGlowLayerId(provider);
    registerCameraGlow(map, glowId, color);
    map.addLayer({
      id: glowId,
      type: 'symbol',
      source: cameraLayerId,
      filter: cameraGlowFilter(NO_CAMERA_GLOW),
      layout: {
        ...markerLayout(glowId),
        // one image scales with the marker, and icon-size scales the offset with it, so the
        // offset is divided back out to land on the marker's own shrunken offset
        'icon-size': cameraZoomStep(cameraGlowScale),
        'icon-offset': cameraZoomStep((size) => [
          'case',
          ['==', ['get', 'sharesAlertWestSite'], true],
          ['literal', sharedSiteIconOffset.map((offset) =>
            Math.round((offset * size) / CAMERA_MARKER_SIZE) / cameraGlowScale(size))],
          ['literal', [0, 0]],
        ]),
      },
      paint: { 'icon-opacity-transition': { duration: glowFadeMs, delay: 0 } },
    }, CAMERA_LAYER_IDS[0]);

    // hovering names the camera; clicks and taps open details and select its viewshed
    bindLayerInteractions(map, cameraLayerId, {
      hover: {
        kind: 'camera',
        // same marker the camera is drawn with
        symbol: (feature) => ({ iconUrl: providerMarkerUrl(provider, feature.properties) }),
      },
      click: (clickedMap, event) => {
        // markers from different providers can overlap, and each provider's layer gets the same
        // click, so only the first handler acts, on the marker drawn on top
        if (event.originalEvent) {
          if (handledCameraClicks.has(event.originalEvent)) return;
          handledCameraClicks.add(event.originalEvent);
        }
        const layers = CAMERA_LAYER_IDS.filter((id) => clickedMap.getLayer(id));
        const feature = clickedMap.queryRenderedFeatures(event.point, { layers })[0] ?? event.features?.[0];
        if (feature) cameraClicked(cameraOptionId(feature), feature);
      },
      clickWithMouse: true,
    });
  }
}

async function addDigitizedCameraLayers(map) {
  const icons = new Map();
  // deduplicate shared joint-site artwork before parallel icon registration
  for (const operator of DIGITIZED_CAMERA_OPERATORS) {
    icons.set(operator.operationalIconId, operator.operationalIconUrl);
    icons.set(operator.plannedIconId, operator.plannedIconUrl);
  }

  await Promise.all(
    [...icons].map(([id, url]) =>
      registerMarkerIcon(map, {
        id,
        url,
        size: 18,
      })
    )
  );

  // all provider sublayers share one GeoJSON source and split by operator
  addGeoJSONSource(map, LAYER_IDS.digitizedCamerasSource);

  for (const operator of DIGITIZED_CAMERA_OPERATORS) {
    map.addLayer({
      id: operator.layerId,
      type: 'symbol',
      source: LAYER_IDS.digitizedCamerasSource,
      filter: nearMarkerFilter(['==', ['get', 'operator'], operator.operator]),
      layout: {
        ...markerLayout([
          'match',
          ['get', 'status'],
          // only the exact planned status uses the planned marker
          'Planned',
          operator.plannedIconId,
          operator.operationalIconId,
        ]),
        visibility: 'none',
      },
    });

    // same marker the site is drawn with
    const symbol = (feature) => ({
      iconUrl: feature?.properties?.status === 'Planned'
        ? operator.plannedIconUrl
        : operator.operationalIconUrl,
    });
    bindLayerInteractions(map, operator.layerId, {
      hover: { kind: 'digitizedCamera', symbol },
      click: (clickedMap, event) =>
        showFeaturePopup(clickedMap, event, 'digitizedCamera', symbol(event.features?.[0])),
    });
  }
}

function addViewshedLayers(map) {
  // providers without a published tileset keep their legend row as an error
  const providers = CAMERA_PROVIDERS.filter(({ viewshedLabel, viewshedTileset }) => {
    if (!viewshedTileset) {
      legendControl.setError(viewshedLabel, 'Viewshed tileset has not been published yet');
    }
    return Boolean(viewshedTileset);
  });

  // one dissolved fill avoids stacked opacity where shared-color providers overlap
  if (DATA_URLS.combinedCameraViewsheds) {
    map.addSource(LAYER_IDS.combinedViewshedsSource, {
      type: 'vector',
      url: DATA_URLS.combinedCameraViewsheds,
      minzoom: 5,
      maxzoom: 12,
    });
    map.addLayer({
      id: LAYER_IDS.combinedViewshedsFill,
      type: 'fill',
      source: LAYER_IDS.combinedViewshedsSource,
      'source-layer': DATA_URLS.cameraViewshedsCoverageSourceLayer,
      slot: VIEWSHED_SLOT,
      // syncViewshedFills decides when this replaces the provider fills
      layout: { visibility: 'none' },
      paint: {
        'fill-color': VIEWSHED_FILL_COLOR.outdoors,
        'fill-opacity': VIEWSHED_FILL_OPACITY,
      },
    });
  }

  for (const provider of providers) {
    map.addSource(provider.viewshedSourceId, {
      type: 'vector',
      url: provider.viewshedTileset,
      minzoom: 5,
      maxzoom: 12,
    });

    // dissolved coverage avoids stacked opacity; individual features keep selection ids
    map.addLayer({
      id: provider.viewshedFillLayerId,
      type: 'fill',
      source: provider.viewshedSourceId,
      'source-layer': DATA_URLS.cameraViewshedsCoverageSourceLayer,
      slot: VIEWSHED_SLOT,
      paint: {
        // the basemap and settings hooks below set the real color
        'fill-color': VIEWSHED_FILL_COLOR.outdoors,
        'fill-opacity': VIEWSHED_FILL_OPACITY,
      },
    });
  }

  // the selected viewshed draws above every provider fill so the dimmed ones never cover it
  for (const provider of providers) {
    map.addLayer({
      id: provider.viewshedHighlightLayerId,
      type: 'fill',
      source: provider.viewshedSourceId,
      'source-layer': DATA_URLS.cameraViewshedsSourceLayer,
      slot: VIEWSHED_SLOT,
      filter: viewshedFilter(NO_VIEWSHED_SELECTED),
      paint: {
        // applyViewshedSymbology sets the provider's own color
        'fill-color': VIEWSHED_FILL_COLOR.outdoors,
        'fill-opacity': SELECTED_VIEWSHED_OPACITY,
      },
    });
  }

  // both hooks call back immediately, so the first pass may precede the other's value
  onBasemapChange((selected) => {
    viewshedBasemap = selected;
    applyViewshedSymbology(map, viewshedBasemap);
    setViewshedSlot(map, viewshedBasemap);
  });
  onSettingChange(SEPARATE_VIEWSHED_COLORS_SETTING, () => {
    applyViewshedSymbology(map, viewshedBasemap);
    syncViewshedFills(map);
  });
  legendControl.onChange(() => syncViewshedFills(map));
}

// shared-color providers draw through the combined fill so overlaps do not darken
// the legend still owns each provider's selected viewshed layer and its checkbox state
function syncViewshedFills(map) {
  const visibleProviders = CAMERA_PROVIDERS.filter(({ viewshedLabel, viewshedFillLayerId }) =>
    legendControl.isChecked(viewshedLabel) && map.getLayer(viewshedFillLayerId));
  const useCombined = Boolean(map.getLayer(LAYER_IDS.combinedViewshedsFill)) &&
    !getSetting(SEPARATE_VIEWSHED_COLORS_SETTING) &&
    visibleProviders.length > 1;

  setLayerVisible(map, LAYER_IDS.combinedViewshedsFill, useCombined);
  for (const provider of visibleProviders) {
    setLayerVisible(map, provider.viewshedFillLayerId, !useCombined);
  }
}

// a selected camera fades and greys every viewshed fill, and the layer list samples match
function applyViewshedSymbology(map, basemap) {
  const dimmed = Boolean(selectedViewshedId);
  const fillOpacity = dimmed ? VIEWSHED_DIMMED_OPACITY : VIEWSHED_FILL_OPACITY;
  const shared = viewshedSymbol(null, basemap);
  legendControl.updateSwatchColor(LEGEND_LAYERS.viewsheds, shared.swatchColor, {
    image: dimmed ? dimmedViewshedImage(shared.swatchImage) : shared.swatchImage,
  });
  if (map.getLayer(LAYER_IDS.combinedViewshedsFill)) {
    map.setPaintProperty(LAYER_IDS.combinedViewshedsFill, 'fill-color',
      dimmed ? greyedViewshedColor(shared.swatchColor) : shared.swatchColor);
    map.setPaintProperty(LAYER_IDS.combinedViewshedsFill, 'fill-opacity', fillOpacity);
  }

  for (const provider of CAMERA_PROVIDERS) {
    const { swatchColor, swatchImage } = viewshedSymbol(provider, basemap);
    if (map.getLayer(provider.viewshedFillLayerId)) {
      map.setPaintProperty(provider.viewshedFillLayerId, 'fill-color',
        dimmed ? greyedViewshedColor(swatchColor) : swatchColor);
      map.setPaintProperty(provider.viewshedFillLayerId, 'fill-opacity', fillOpacity);
    }
    if (map.getLayer(provider.viewshedHighlightLayerId)) {
      map.setPaintProperty(provider.viewshedHighlightLayerId, 'fill-color', swatchColor);
    }
    legendControl.updateSwatchColor(provider.viewshedLabel, swatchColor, {
      image: dimmed ? dimmedViewshedImage(swatchImage) : swatchImage,
    });
  }
}

// background overlays share the viewshed slot and were added first, so they stay under the viewsheds
// fire layers, boundary outlines, and the outside-region hatch keep no slot and stay above
function underLabelLayerIds() {
  return [
    LAYER_IDS.burnProbability,
    LAYER_IDS.doiLandsFill,
    LAYER_IDS.nationalForestsFill,
    LAYER_IDS.nationalForestsLine,
    LAYER_IDS.stateLandsFill,
    LAYER_IDS.stateLandsLine,
    LAYER_IDS.tribalLandsFill,
    LAYER_IDS.tribalLandsLine,
    LAYER_IDS.transmissionLines,
    LAYER_IDS.transmissionLinesHit,
    ...DIVISION_TYPES.map(({ fillLayerId }) => fillLayerId),
    LAYER_IDS.combinedViewshedsFill,
    ...CAMERA_PROVIDERS.flatMap(viewshedLayerIds),
  ];
}

// the satellite raster covers every slotted layer, so these leave the slot on satellite
// moving them together keeps the overlays under the viewsheds on every basemap
function setViewshedSlot(map, basemap) {
  const slot = basemap === 'satellite' ? undefined : VIEWSHED_SLOT;
  for (const layerId of underLabelLayerIds()) {
    if (map.getLayer(layerId)) map.setSlot(layerId, slot);
  }
}

// a provider, or null for the shared color, as the layer list and hover info draw it
function viewshedSymbol(provider, basemap) {
  const colors = provider ? viewshedColors(provider) : VIEWSHED_FILL_COLOR;
  return {
    swatchColor: basemapColor(colors, basemap),
    // providers in their own color show a sample viewshed in that color
    swatchImage: colors === VIEWSHED_FILL_COLOR
      ? basemapColor(VIEWSHED_LEGEND_IMAGES, basemap)
      : basemapColor(provider.viewshedLegendImage, basemap),
  };
}

function viewshedColors({ viewshedFillColor }) {
  return getSetting(SEPARATE_VIEWSHED_COLORS_SETTING) ? viewshedFillColor : VIEWSHED_FILL_COLOR;
}

function basemapColor(colors, basemap) {
  return colors[basemap] ?? colors.outdoors;
}

function selectCameraViewshed(map, viewshedId, cameraName = '') {
  selectedCameraName = viewshedId ? cameraName || 'Camera' : '';
  selectedViewshedId = viewshedId || null;

  // provider viewshed ids are unique, so each selected viewshed layer can share one filter
  // the sentinel produces an empty match while no camera is selected
  const filter = viewshedFilter(viewshedId || NO_VIEWSHED_SELECTED);
  for (const { viewshedHighlightLayerId } of CAMERA_PROVIDERS) {
    if (map.getLayer(viewshedHighlightLayerId)) {
      map.setFilter(viewshedHighlightLayerId, filter);
    }
  }
  applyViewshedSymbology(map, viewshedBasemap);
}

function viewshedFilter(viewshedId) {
  return ['==', ['get', 'viewshed_id'], viewshedId];
}

// export legend rows for selection symbols, which have no layer row of their own
function selectionLegendItems(selection) {
  const items = [];

  if (selection?.kind === 'polygon') {
    const name = selection.properties?.name || selection.properties?.label || 'Selected area';
    items.push({
      // utility outlines are approximate service areas, so the label says so
      label: selection.type === 'utility' ? `${name} approx. service boundary` : `${name} border`,
      visual: { type: 'swatch', style: 'border', color: SELECTED_BOUNDARY_COLOR },
    });
    // the measured part of an outlined area gets its own row, e.g. the DOI land in a USWFS unit
    if (divisionType(selection.type)?.selectedFillLayerId) {
      items.push({
        label: `${MEASURED_AREA_LABELS[selection.type] ?? 'Measured area'} in ${name}`,
        visual: { type: 'swatch', style: 'fill', color: SELECTED_MEASURED_FILL_SWATCH },
      });
    }
    // the thin outlines around it, when any are in view
    const otherLabel = OTHER_AREA_LABELS[selection.type];
    if (otherLabel && otherAreasRendered(activeMap, selection)) {
      items.push({
        label: otherLabel,
        visual: { type: 'swatch', style: 'border', color: OTHER_BOUNDARY_SWATCH, lineWidth: 1.5 },
      });
    }
    if (outsideMaskShown(activeMap)) {
      items.push({
        label: `Outside ${name}`,
        visual: { type: 'swatch', style: 'fill', color: OUTSIDE_MASK_SWATCH },
      });
    }
  }

  const selectedProvider = selectedCameraName && renderedSelectedViewshedProvider(activeMap);
  if (selectedProvider) {
    // the selected viewshed keeps its provider's sample, undimmed, like the map draws it
    const { swatchColor, swatchImage } = viewshedSymbol(selectedProvider, viewshedBasemap);
    items.push({
      label: `${selectedCameraName} viewshed`,
      visual: { type: 'icon', src: swatchImage, outline: swatchColor, size: 22 },
    });
  }

  return items;
}

// the export's grey-out: a grey sheet over everything but the selected area, with the selected
// border drawn again on top so it stays sharp
const OUTSIDE_MASK_IDS = Object.freeze({
  maskSource: 'export-outside-mask-source',
  borderSource: 'export-outside-border-source',
  fill: 'export-outside-mask',
  casing: 'export-outside-casing',
  line: 'export-outside-line',
});
const OUTSIDE_MASK_COLOR = '#7a7a7a';
const OUTSIDE_MASK_OPACITY = 0.6;
// the legend sits on a dark panel, so its swatch shows the grey as it looks over the basemap
const OUTSIDE_MASK_SWATCH = '#9a9a9a';
const WORLD_RING = Object.freeze([[-180, -85], [180, -85], [180, 85], [-180, 85], [-180, -85]]);
// with terrain on, markers and labels draw after every fill, so the grey can't cover them; the
// ones outside fade to this share of their opacity instead
const OUTSIDE_SYMBOL_OPACITY = 0.35;
const SYMBOL_OPACITY_PROPERTIES = Object.freeze({
  symbol: ['icon-opacity', 'text-opacity'],
  circle: ['circle-opacity', 'circle-stroke-opacity'],
});

// the grey-out being shown, refreshed when a basemap change brings in its own labels
let shownOutsideMask = null;
let outsideMaskFollowsBasemap = false;

// the grey-out switch for an area selection, or null when the selection has no area
function outsideMaskControl(map, selection) {
  const division = selection?.kind === 'polygon' && divisionType(selection.type);
  if (!map || !division) return null;
  if (!outsideMaskFollowsBasemap) {
    outsideMaskFollowsBasemap = true;
    onBasemapChange(() => shownOutsideMask?.refade());
  }
  let shown = false;
  let drawnLevel = null;
  let request = 0;
  let fadedArea = null;
  // each faded marker and label property's own value, put back on hide
  let fadedSymbols = [];

  const draw = async () => {
    const level = divisionLevelAt(map.getZoom());
    if (level === drawnLevel) return;
    const current = ++request;
    const { border, area } = await selectedAreaShapes(division, selection, level);
    if (!shown || current !== request) return;
    drawnLevel = level;
    drawOutsideMask(map, border, area);
    fadedArea = area;
    refade();
  };
  // a layer the new basemap replaced no longer holds the fade, so it keeps the value it came with
  const restoreSymbols = () => {
    for (const { layerId, property, value, fade } of fadedSymbols) {
      if (!map.getLayer(layerId)) continue;
      if (JSON.stringify(map.getPaintProperty(layerId, property)) !== JSON.stringify(fade)) continue;
      map.setPaintProperty(layerId, property, value);
    }
    fadedSymbols = [];
  };
  const refade = () => {
    if (!shown || !fadedArea) return;
    restoreSymbols();
    for (const id of [OUTSIDE_MASK_IDS.fill, OUTSIDE_MASK_IDS.casing, OUTSIDE_MASK_IDS.line]) {
      if (map.getLayer(id)) map.moveLayer(id);
    }
    fadedSymbols = fadeSymbolsOutside(map, fadedArea);
  };
  const redraw = () => { draw(); };

  const control = {
    refade,
    async show() {
      if (shown) return;
      shown = true;
      shownOutsideMask = control;
      drawnLevel = null;
      map.on('zoomend', redraw);
      await draw();
    },
    hide() {
      if (!shown) return;
      shown = false;
      if (shownOutsideMask === control) shownOutsideMask = null;
      request += 1;
      map.off('zoomend', redraw);
      restoreSymbols();
      for (const id of [OUTSIDE_MASK_IDS.fill, OUTSIDE_MASK_IDS.casing, OUTSIDE_MASK_IDS.line]) {
        setLayerVisible(map, id, false);
      }
    },
  };
  return control;
}

// the selected area's shapes at the level the map draws at this zoom: the border, like the
// selected outline, draws each area (an outlined type its whole-area outline), while the grey
// is cut around a combined option's own merged shape, as members that share an edge can't each
// be cut out of it cleanly
async function selectedAreaShapes(division, selection, level) {
  const { divisionId, memberDivisionIds } = selection.properties ?? {};
  const ids = new Set(memberDivisionIds ?? [divisionId]);
  const shapes = await loadDivisionLevel(division, level).catch(() => loadDivisionData(division));
  const outlines = division.outlineUrl ? await loadDivisionOutlines(division) : null;
  const border = ((outlines ?? shapes)?.features ?? [])
    .filter((feature) => !isCombinedDivision(feature) && ids.has(feature.properties?.divisionId));
  const merged = memberDivisionIds && !outlines && shapes?.features
    .find((feature) => feature.properties?.divisionId === divisionId);
  return { border, area: merged ? [merged] : border };
}

function drawOutsideMask(map, features, area) {
  const mask = { type: 'Feature', properties: {}, geometry: outsideGeometry(area) };
  const border = { type: 'FeatureCollection', features };
  for (const [id, data] of [[OUTSIDE_MASK_IDS.maskSource, mask], [OUTSIDE_MASK_IDS.borderSource, border]]) {
    if (map.getSource(id)) map.getSource(id).setData(data);
    else map.addSource(id, { type: 'geojson', data });
  }
  if (!map.getLayer(OUTSIDE_MASK_IDS.fill)) {
    map.addLayer({
      id: OUTSIDE_MASK_IDS.fill,
      type: 'fill',
      source: OUTSIDE_MASK_IDS.maskSource,
      paint: {
        'fill-color': OUTSIDE_MASK_COLOR,
        'fill-opacity': OUTSIDE_MASK_OPACITY,
        'fill-emissive-strength': 1,
      },
    });
    map.addLayer({
      id: OUTSIDE_MASK_IDS.casing,
      type: 'line',
      source: OUTSIDE_MASK_IDS.borderSource,
      layout: { 'line-join': 'round' },
      paint: {
        'line-color': SELECTION_CASING_COLOR,
        'line-opacity': SELECTION_CASING_OPACITY,
        'line-width': byZoom([[5, 3.8], [9, 5.0], [13, 6.3]]),
      },
    });
    map.addLayer({
      id: OUTSIDE_MASK_IDS.line,
      type: 'line',
      source: OUTSIDE_MASK_IDS.borderSource,
      paint: {
        'line-color': SELECTED_BOUNDARY_COLOR,
        'line-width': byZoom([[5, 1.8], [9, 2.6], [13, 3.5]]),
        'line-emissive-strength': 1,
      },
    });
  }
  // layers added since sit above, so the mask moves back to the top
  for (const id of [OUTSIDE_MASK_IDS.fill, OUTSIDE_MASK_IDS.casing, OUTSIDE_MASK_IDS.line]) {
    map.moveLayer(id);
    setLayerVisible(map, id, true);
  }
}

// fades each marker and label outside the areas, returning the values it replaced; a value that
// already changes with zoom can't take the fade, as zoom has to stay at its top
function fadeSymbolsOutside(map, features) {
  const area = { type: 'MultiPolygon', coordinates: areaPolygons(features) };
  const faded = [];
  for (const { id, type } of map.getStyle().layers) {
    for (const property of SYMBOL_OPACITY_PROPERTIES[type] ?? []) {
      const value = map.getPaintProperty(id, property);
      if (value !== undefined && typeof value !== 'number') continue;
      const opacity = value ?? 1;
      const fade = ['case', ['within', area], opacity, opacity * OUTSIDE_SYMBOL_OPACITY];
      map.setPaintProperty(id, property, fade);
      faded.push({ layerId: id, property, value, fade });
    }
  }
  return faded;
}

function areaPolygons(features) {
  return features.flatMap(({ geometry }) =>
    geometry?.type === 'MultiPolygon' ? geometry.coordinates
      : geometry?.type === 'Polygon' ? [geometry.coordinates] : []);
}

// the world with the selected areas cut out; a hole inside an area is outside it, so it is grey too
function outsideGeometry(features) {
  const polygons = areaPolygons(features);
  const worldWinding = Math.sign(ringArea(WORLD_RING));
  const wound = (ring, sign) => (Math.sign(ringArea(ring)) === sign ? ring : [...ring].reverse());
  return {
    type: 'MultiPolygon',
    coordinates: [
      [WORLD_RING, ...polygons.map(([outer]) => wound(outer, -worldWinding))],
      ...polygons.flatMap(([, ...holes]) => holes.map((hole) => [wound(hole, worldWinding)])),
    ],
  };
}

function ringArea(ring) {
  let area = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    area += (ring[j][0] - ring[i][0]) * (ring[j][1] + ring[i][1]);
  }
  return area / 2;
}

function outsideMaskShown(map) {
  return Boolean(map?.getLayer(OUTSIDE_MASK_IDS.fill))
    && map.getLayoutProperty(OUTSIDE_MASK_IDS.fill, 'visibility') !== 'none';
}

// true when the export view shows an unselected outline of the selection's type; a list-only type
// like Federal land draws none, and an "All" option highlights every member
function otherAreasRendered(map, selection) {
  const division = divisionType(selection.type);
  if (!map || !division?.layerId || !map.getLayer(division.layerId)) return false;
  if (map.getLayoutProperty(division.layerId, 'visibility') === 'none') return false;

  const { divisionId, memberDivisionIds, partOfDivisionId } = selection.properties ?? {};
  const selected = new Set([divisionId, partOfDivisionId, ...(memberDivisionIds ?? [])]);
  return map.queryRenderedFeatures({ layers: [division.layerId] })
    .some((feature) => !selected.has(feature.properties?.divisionId));
}

// an unchecked viewshed row or an off-screen camera leaves nothing to label
function renderedSelectedViewshedProvider(map) {
  return CAMERA_PROVIDERS.find(({ viewshedHighlightLayerId }) =>
    map?.getLayer(viewshedHighlightLayerId) &&
    map.queryRenderedFeatures({ layers: [viewshedHighlightLayerId] }).length > 0);
}

async function addFireLayer(map) {
  // register the image before adding a symbol layer that references it
  await registerMarkerIconSizes(map, {
    id: FIRE_ICON_ID,
    url: MARKER_ICON_URLS.fire,
    sizes: FIRE_MARKER_SIZES.map(([, size]) => size),
  });

  addGeoJSONSource(map, LAYER_IDS.fires);
  map.addLayer({
    id: LAYER_IDS.fires,
    type: 'symbol',
    source: LAYER_IDS.fires,
    filter: nearMarkerFilter(),
    layout: markerLayout(fireIconExpression()),
  });

  bindLayerInteractions(map, LAYER_IDS.fires, featureInfo('fire', LAYER_SYMBOLS.fires));
}

/**
 * pick a prerendered fire image by acreage
 * swapping images keeps each size pixel aligned
 */
function fireIconExpression() {
  return sizeStep(
    // missing or nonpositive acreage uses the smallest marker
    ['max', ['coalesce', ['to-number', ['get', 'acres']], 0], 0],
    FIRE_MARKER_SIZES,
    (size) => sizedIconId(FIRE_ICON_ID, size),
  );
}

function addPerimeterLayers(map) {
  addGeoJSONSource(map, LAYER_IDS.perimetersSource);

  // draw the fill first so the sharper outline stays on top
  map.addLayer({
    id: LAYER_IDS.perimetersFill,
    type: 'fill',
    source: LAYER_IDS.perimetersSource,
    paint: {
      'fill-color': CURRENT_FIRE_PERIMETER_STYLE.fillColor,
      'fill-opacity': CURRENT_FIRE_PERIMETER_STYLE.fillOpacity,
    },
  });

  map.addLayer({
    id: LAYER_IDS.perimetersLine,
    type: 'line',
    source: LAYER_IDS.perimetersSource,
    paint: {
      'line-color': CURRENT_FIRE_PERIMETER_STYLE.lineColor,
      'line-width': 2,
    },
  });

  bindLayerInteractions(map, LAYER_IDS.perimetersFill, featureInfo('fire', LAYER_SYMBOLS.fires));
}

// each fire history type draws the years outside the timeline's range under the years inside it
function addFireHistoryLayers(map) {
  const range = fireHistoryTimeline.range();
  const hidden = { visibility: 'none' };

  addGeoJSONSource(map, LAYER_IDS.fireHistoryPerimetersSource);
  map.addLayer({
    id: LAYER_IDS.fireHistoryPerimetersOutsideFill,
    type: 'fill',
    source: LAYER_IDS.fireHistoryPerimetersSource,
    layout: hidden,
    filter: NO_FIRE_YEAR,
    paint: {
      'fill-color': FIRE_HISTORY_OUTSIDE_COLOR,
      'fill-opacity': FIRE_HISTORY_OUTSIDE_FILL_OPACITY,
      'fill-outline-color': FIRE_HISTORY_OUTSIDE_COLOR,
    },
  });
  map.addLayer({
    id: LAYER_IDS.fireHistoryPerimetersFill,
    type: 'fill',
    source: LAYER_IDS.fireHistoryPerimetersSource,
    layout: hidden,
    filter: NO_FIRE_YEAR,
    paint: {
      'fill-color': FIRE_HISTORY_COLOR,
      'fill-opacity': FIRE_HISTORY_FILL_OPACITY,
    },
  });
  map.addLayer({
    id: LAYER_IDS.fireHistoryPerimetersLine,
    type: 'line',
    source: LAYER_IDS.fireHistoryPerimetersSource,
    layout: hidden,
    filter: NO_FIRE_YEAR,
    paint: {
      'line-color': FIRE_HISTORY_COLOR,
      'line-width': 1.25,
    },
  });

  addGeoJSONSource(map, LAYER_IDS.fireHistoryIgnitionsSource);
  map.addLayer({
    id: LAYER_IDS.fireHistoryIgnitionsOutside,
    type: 'circle',
    source: LAYER_IDS.fireHistoryIgnitionsSource,
    layout: hidden,
    filter: NO_FIRE_YEAR,
    paint: {
      'circle-color': FIRE_HISTORY_OUTSIDE_COLOR,
      'circle-opacity': FIRE_HISTORY_OUTSIDE_IGNITION_OPACITY,
      'circle-radius': FIRE_HISTORY_IGNITION_RADIUS,
    },
  });
  map.addLayer({
    id: LAYER_IDS.fireHistoryIgnitions,
    type: 'circle',
    source: LAYER_IDS.fireHistoryIgnitionsSource,
    layout: hidden,
    filter: NO_FIRE_YEAR,
    paint: {
      'circle-color': FIRE_HISTORY_COLOR,
      'circle-radius': FIRE_HISTORY_IGNITION_RADIUS,
      'circle-stroke-color': '#fff',
      'circle-stroke-width': 0.75,
    },
  });

  if (range) applyFireHistoryRange(map, range);

  const ignitionLayers = [LAYER_IDS.fireHistoryIgnitions, LAYER_IDS.fireHistoryIgnitionsOutside];
  for (const layerId of ignitionLayers) {
    bindLayerInteractions(map, layerId, featureInfo('fireHistory', LAYER_SYMBOLS.fireHistoryIgnitions));
  }
  for (const layerId of [LAYER_IDS.fireHistoryPerimetersFill, LAYER_IDS.fireHistoryPerimetersOutsideFill]) {
    bindLayerInteractions(map, layerId, {
      ...featureInfo('fireHistory', LAYER_SYMBOLS.fireHistoryPerimeters),
      click: (clickedMap, event) => {
        // an ignition point sitting on its own burn scar keeps the tap
        if (hasInteractiveFeatureAtPoint(clickedMap, event.point, ignitionLayers)) return;
        showFeaturePopup(clickedMap, event, 'fireHistory', LAYER_SYMBOLS.fireHistoryPerimeters);
      },
    });
  }
}

// shows the timeline's years in red, and every other year in the outside rows
function applyFireHistoryRange(map, { start, end }) {
  const year = ['get', 'year'];
  const insideFilter = ['all', ['>=', year, start], ['<=', year, end]];
  const outsideFilter = ['any', ['<', year, start], ['>', year, end]];
  for (const layerId of [...FIRE_HISTORY_PERIMETER_LAYER_IDS, ...FIRE_HISTORY_IGNITION_LAYER_IDS]) {
    map.setFilter(layerId, insideFilter);
  }
  for (const { outsideLayerId } of FIRE_HISTORY_ROWS) map.setFilter(outsideLayerId, outsideFilter);
}

// the timeline follows the fire history rows rather than having a switch of its own;
// each row's years outside the range show with it while the timeline's checkbox is on
function syncFireHistoryTimeline() {
  const showOutside = fireHistoryTimeline.showsOutside();
  fireHistoryTimeline.setVisible(FIRE_HISTORY_ROWS.some(({ label }) => legendControl.isChecked(label)));
  for (const { label, outsideLayerId, outsideSwatch } of FIRE_HISTORY_ROWS) {
    if (activeMap) setLayerVisible(activeMap, outsideLayerId, showOutside && legendControl.isChecked(label));
    legendControl.setSwatchSplit(label, showOutside ? outsideSwatch : null);
  }
}

// the rows name their years in Layers; an exported map has no slider,
// so its legend also names the grey years while they show
function labelFireHistoryRows({ start, end }) {
  const { first, last } = fireHistoryTimeline.years();
  const span = (from, to) => (from === to ? String(from) : `${from}–${to}`);
  const selectedYears = span(start, end);
  const outsideYears = [
    start > first ? span(first, start - 1) : null,
    end < last ? span(end + 1, last) : null,
  ].filter(Boolean).join(', ');

  const exportYears = fireHistoryTimeline.showsOutside() && outsideYears
    ? `${selectedYears}; grey: ${outsideYears}`
    : selectedYears;
  for (const { label } of FIRE_HISTORY_ROWS) {
    legendControl.setDisplayLabel(label, `${label} (${selectedYears})`);
    legendControl.setExportLabel(label, `${label} (${exportYears})`);
  }
}

function loadFireHistoryFile(url, label) {
  if (!fireHistoryFiles.has(url)) {
    const request = fetchJson(url, label).then((data) => {
      fireHistoryTimeline.includeYears(data.features.map(({ properties }) => properties?.year));
      return data;
    });
    // a failed request is dropped so the other row can try again
    request.catch(() => fireHistoryFiles.delete(url));
    fireHistoryFiles.set(url, request);
  }
  return fireHistoryFiles.get(url);
}

async function addPrescribedLayer(map) {
  // register the image before adding a symbol layer that references it
  await registerMarkerIcon(map, {
    id: PRESCRIBED_ICON_ID,
    url: MARKER_ICON_URLS.prescribed,
    size: PRESCRIBED_MARKER_SIZE,
  });

  addGeoJSONSource(map, LAYER_IDS.prescribedSource);
  map.addLayer({
    id: LAYER_IDS.prescribed,
    type: 'symbol',
    source: LAYER_IDS.prescribedSource,
    filter: nearMarkerFilter(),
    layout: markerLayout(PRESCRIBED_ICON_ID),
  });

  // the clicked box keeps its Watch Duty link reachable for mouse users too
  bindLayerInteractions(map, LAYER_IDS.prescribed, {
    ...featureInfo('prescribed', LAYER_SYMBOLS.prescribed),
    clickWithMouse: true,
  });
}

function addLookoutLayer(map) {
  addGeoJSONSource(map, LAYER_IDS.lookouts);
  map.addLayer({
    id: LAYER_IDS.lookouts,
    type: 'circle',
    source: LAYER_IDS.lookouts,
    paint: {
      'circle-radius': 5,
      'circle-color': LOOKOUT_COLOR,
      'circle-stroke-width': 1.25,
      'circle-stroke-color': '#fff',
    },
  });

  bindLayerInteractions(map, LAYER_IDS.lookouts, featureInfo('lookout', LAYER_SYMBOLS.lookouts));
}

// markers skip collision placement, so fog never culls them; steep views drop the ones out in the fog
// distance-from-center is in map heights, and gentler pitches keep every marker readable
function nearMarkerFilter(filter) {
  const near = ['any', ['<', ['pitch'], MARKER_FOG_PITCH], ['<', ['distance-from-center'], MARKER_DRAW_DISTANCE]];
  return filter ? ['all', filter, near] : near;
}

function markerLayout(iconImage) {
  return {
    'icon-image': iconImage,
    // atlas images already use physical pixels, so keep Mapbox at scale 1
    'icon-size': 1,
    'icon-allow-overlap': true,
    'icon-ignore-placement': true,
  };
}

// create sources before requests finish so layers can register right away
function addGeoJSONSource(map, sourceId, options = {}) {
  // empty collections let style layers exist before their provider completes
  map.addSource(sourceId, {
    type: 'geojson',
    data: emptyFeatureCollection(),
    ...options,
  });
}

// ignore late data when its source was removed during loading
function setSourceData(map, sourceId, data) {
  const source = map.getSource(sourceId);
  if (!source) {
    console.warn(`Map source ${sourceId} is no longer available`);
    return;
  }

  source.setData(data);
}

// same details on hover with a mouse and in a box when tapped
function featureInfo(kind, symbol) {
  return {
    hover: { kind, symbol },
    click: (map, event) => showFeaturePopup(map, event, kind, symbol),
  };
}

/**
 * share hover info, pointer affordance, and click dispatch across interactive layers
 * clicks only act for touch unless `clickWithMouse`, since a mouse already sees the info on hover
 */
function bindLayerInteractions(map, layerId, { hover, click, clickWithMouse = false }) {
  if (hover) addHoverLayer(map, layerId, hover);

  const clickActs = () => clickWithMouse || !pointerCanHover();

  map.on('mouseenter', layerId, () => {
    if (clickActs()) map.getCanvas().style.cursor = 'pointer';
  });

  map.on('mouseleave', layerId, () => {
    map.getCanvas().style.cursor = '';
  });

  map.on('click', layerId, (event) => {
    if (clickActs()) click(map, event);
  });
}

// map each legend row to the Mapbox layers controlled by its checkbox
function legendItems() {
  // keep loading and hidden defaults aligned with startup source visibility
  return [
    {
      label: LEGEND_LAYERS.cameras,
      groupColors: CAMERA_PROVIDERS.map(({ color }) => color),
      layerIds: CAMERA_LAYER_IDS,
      children: CAMERA_PROVIDERS.map(({ cameraLabel, cameraLayerId, iconUrl }) => ({
        label: cameraLabel,
        iconUrl,
        loading: true,
        layerIds: [cameraLayerId],
      })),
    },
    {
      label: DIGITIZED_CAMERA_GROUP_LABEL,
      hidden: true,
      groupColors: Object.values(DIGITIZED_CAMERA_COLORS),
      visible: false,
      loading: true,
      keyItems: [
        { shape: 'triangle', label: 'Operational' },
        { shape: 'circle', label: 'Planned' },
      ],
      layerIds: DIGITIZED_CAMERA_LAYER_IDS,
      children: DIGITIZED_CAMERA_OPERATORS.map((operator) => ({
        label: operator.label,
        markerColor: operator.color,
        markerShapes: operator.markerShapes,
        visible: false,
        layerIds: [operator.layerId],
      })),
    },
    {
      label: LEGEND_LAYERS.viewsheds,
      swatchColor: VIEWSHED_FILL_COLOR.outdoors,
      swatchBorder: false,
      // the group row shows only its checkbox and label; the export still reads this swatch
      swatchClass: 'legend-swatch--hidden',
      switch: {
        label: 'Color-code',
        description: 'Color viewsheds by camera provider',
        checked: Boolean(getSetting(SEPARATE_VIEWSHED_COLORS_SETTING)),
        onChange: (checked) => setSetting(SEPARATE_VIEWSHED_COLORS_SETTING, checked),
      },
      layerIds: CAMERA_PROVIDERS.flatMap(viewshedLayerIds),
      children: CAMERA_PROVIDERS.map((provider) => ({
        label: provider.viewshedLabel,
        // the group row already says "camera", and the full label wraps in the sidebar
        displayLabel: `${provider.name} viewsheds`,
        swatchColor: viewshedColors(provider).outdoors,
        swatchBorder: false,
        infoText: 'Loading camera viewshed count…',
        loading: true,
        layerIds: viewshedLayerIds(provider),
      })),
    },
    {
      label: LEGEND_LAYERS.lookouts,
      ...LAYER_SYMBOLS.lookouts,
      visible: false,
      loading: true,
      infoText: 'Fire lookout tower locations from Firelookout.org',
      layerIds: [LAYER_IDS.lookouts],
    },
    {
      label: LEGEND_LAYERS.nationalForests,
      swatchColor: NATIONAL_FOREST_COLOR,
      visible: false,
      infoText: 'Ownership parcels from the U.S. Forest Service',
      layerIds: [
        LAYER_IDS.nationalForestsFill,
        LAYER_IDS.nationalForestsLine,
      ],
    },
    {
      label: LEGEND_LAYERS.doiLands,
      swatchColor: DOI_LAND_COLOR,
      swatchBorder: false,
      visible: false,
      infoText: 'Bureau of Land Management, U.S. Fish and Wildlife Service, and National Park Service land from PAD-US federal fee ownership, the land DOI coverage is measured on',
      layerIds: [LAYER_IDS.doiLandsFill],
    },
    {
      label: LEGEND_LAYERS.stateLands,
      swatchColor: STATE_LAND_COLOR,
      visible: false,
      infoText: 'State-owned parcels in Oregon and Washington from PAD-US 4.1 fee ownership',
      layerIds: [
        LAYER_IDS.stateLandsFill,
        LAYER_IDS.stateLandsLine,
      ],
    },
    {
      label: LEGEND_LAYERS.tribalLands,
      swatchColor: TRIBAL_LAND_COLOR,
      visible: false,
      infoText: 'Reservation and off-reservation trust land boundaries from U.S. Census TIGERweb',
      layerIds: [
        LAYER_IDS.tribalLandsFill,
        LAYER_IDS.tribalLandsLine,
      ],
    },
    {
      label: LEGEND_LAYERS.burnProbability,
      swatchColor: BURN_PROBABILITY_COLOR,
      swatchBorder: false,
      swatchClass: 'legend-swatch--burn-probability',
      visible: false,
      infoText: `Annual burn probability from the 2025 Pacific Northwest QWRA. Values below ${BURN_PROBABILITY_MIN} are hidden.`,
      layerIds: [LAYER_IDS.burnProbability],
    },
    {
      label: LEGEND_LAYERS.transmissionLines,
      ...LAYER_SYMBOLS.transmissionLines,
      visible: false,
      infoText: 'Electric power transmission lines from a 2024 archive of the U.S. Electric Power Transmission Lines dataset. Thicker lines carry higher voltage. Hover over or tap a line for its owner, voltage, and substations.',
      layerIds: [LAYER_IDS.transmissionLines, LAYER_IDS.transmissionLinesHit],
    },
    {
      label: LEGEND_LAYERS.fires,
      ...LAYER_SYMBOLS.fires,
      visible: false,
      loading: true,
      layerIds: [
        LAYER_IDS.fires,
        LAYER_IDS.perimetersFill,
        LAYER_IDS.perimetersLine,
      ],
    },
    {
      label: LEGEND_LAYERS.fireHistory,
      swatchClass: 'legend-swatch--hidden',
      swatchColor: FIRE_HISTORY_COLOR,
      visible: false,
      infoText: `Wildfires of 100 acres or more in Oregon and Washington since 2016, from the NIFC Interagency Fire Perimeter History and WFIGS services. Turning on either layer displays an interactive timeline for filtering fires by year.`,
      layerIds: [...FIRE_HISTORY_PERIMETER_LAYER_IDS, ...FIRE_HISTORY_IGNITION_LAYER_IDS],
      children: [
        {
          label: LEGEND_LAYERS.fireHistoryPerimeters,
          ...LAYER_SYMBOLS.fireHistoryPerimeters,
          visible: false,
          layerIds: FIRE_HISTORY_PERIMETER_LAYER_IDS,
        },
        {
          label: LEGEND_LAYERS.fireHistoryIgnitions,
          ...LAYER_SYMBOLS.fireHistoryIgnitions,
          visible: false,
          layerIds: FIRE_HISTORY_IGNITION_LAYER_IDS,
        },
      ],
    },
    {
      label: LEGEND_LAYERS.prescribed,
      ...LAYER_SYMBOLS.prescribed,
      visible: false,
      loading: true,
      layerIds: [LAYER_IDS.prescribed],
    },
  ];
}

function viewshedLayerIds({ viewshedFillLayerId, viewshedHighlightLayerId }) {
  return [viewshedFillLayerId, viewshedHighlightLayerId];
}

function viewshedCountInfo(count, operator) {
  return `Includes ${count} camera viewsheds from ${operator}, capped at a 12mi maximum radius`;
}

function viewshedEntries(manifest) {
  // tolerate a missing or malformed manifest while the layer error is reported
  return Array.isArray(manifest?.viewsheds) ? manifest.viewsheds : [];
}
