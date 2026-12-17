import { openModal } from './modal.js';
import {
  CAMERA_PROVIDER_COLORS, CURRENT_FIRE_PERIMETER_STYLE, LAYER_IDS, LEGEND_LAYERS, PANO_DEFAULT_VIEWER, dimmedViewshedImage,
  greyedViewshedColor,
} from './config.js';
import { attachInfoTooltip, createInfoButton } from './info-tooltip.js';
import { shareUrl } from './anchor-links.js';
import { getSetting, onSettingChange } from './settings.js';
import { createDisclosure } from './disclosure.js';

// only the land status donut uses Plotly, so it loads the first time a donut shows
const PLOTLY_URL = 'https://cdn.plot.ly/plotly-2.35.2.min.js';
let plotlyLoad;

const LAND_MIX_TITLE = 'Viewshed land breakdown';
const LAND_MIX_INFO = 'Proportions of the land inside camera viewshed coverage. Tribal areas follow reservation and trust boundaries. Other named types use mapped ownership parcels. Unclassified includes unmapped private land. Entries <1% are not shown.';

// square-kilometer to square-mile conversion for displayed area values
const SQMI_PER_SQKM = 0.3861021585;

// the utility filter switches this layer on, so its panel keys the line color too
const TRANSMISSION_LINES_QUALIFIER = 'Transmission lines';

// names the light yellow fill a selection draws over the part of its area that is measured,
// for the types whose outline is the whole area (DIVISION_OUTLINE_URLS in js/config.js)
const MEASURED_AREA_QUALIFIERS = Object.freeze({
  'wildland-fire-unit': 'BLM, USFWS, and NPS federal land within the unit; coverage is measured on this land only',
});

// issue #227 mockups: names for the whole outlined area and the measured land inside it,
// one set for a single area and one for a combined option like "All USWFS units"
const WHOLE_AREA_WORDING = Object.freeze({
  'wildland-fire-unit': Object.freeze({
    single: Object.freeze({
      whole: 'Entire unit',
      wholeLand: 'land inside the unit boundary',
      wholeCameras: 'inside the unit boundary',
      measured: 'BLM, USFWS, and NPS land',
      measuredOf: "the unit's BLM, USFWS, and NPS land",
      measuredLand: 'BLM, USFWS, and NPS land in the unit',
      measuredCameras: 'on BLM, USFWS, or NPS land',
    }),
    combined: Object.freeze({
      whole: 'All units',
      wholeLand: 'land inside the unit boundaries',
      wholeCameras: 'inside the unit boundaries',
      measured: 'BLM, USFWS, and NPS land',
      measuredOf: "the units' BLM, USFWS, and NPS land",
      measuredLand: 'BLM, USFWS, and NPS land in the units',
      measuredCameras: 'on BLM, USFWS, or NPS land',
    }),
  }),
});

// the collapsible sections remember whether they were open across redraws and selections
const wholeAreaSectionsOpen = { whole: true, measured: true };

// names what the yellow selection outline traces for each filter group
const BOUNDARY_QUALIFIERS = Object.freeze({
  state: 'State boundary',
  county: 'County boundary',
  house: 'State House district boundary',
  'us-house': 'US House district boundary',
  senate: 'State Senate district boundary',
  utility: 'Approximate service area boundary',
  'national-forest': 'Administrative forest boundary; may include non-federal inholdings.',
  'national-park': 'Park boundary; may include land outside NPS ownership.',
  'federal-land': 'Federal land boundary',
  'tribal-land': 'Tribal land boundary',
  'odf-protection-district': 'ODF protection district boundary',
  rfpa: 'Rangeland fire protection association boundary',
  'wa-dnr-region': 'Washington DNR region boundary',
  'wildland-fire-unit': 'US Wildland Fire Service unit boundary',
});

const MAP_ATTRIBUTION = 'Map attribution: Mapbox | OpenStreetMap contributors';

// Mapbox satellite imagery carries its own provider credit
const SATELLITE_MAP_ATTRIBUTION = 'Map attribution: Mapbox | OpenStreetMap contributors | Maxar';

// only these polygon selections include mapped land shares
const POLYGON_DONUT_TYPES = new Set([
  'house', 'us-house', 'senate', 'utility', 'odf-protection-district', 'rfpa',
  'wa-dnr-region',
]);

// shared category colors keep chart slices and text swatches in sync
const LAND_MIX_COLORS = Object.freeze({
  'Tribal reservation/trust area': '#8154BD',
  'Tribal fee land': '#a881cf',
  'National Park Service land': '#9A8B70',
  'U.S. Forest Service land': '#3b7d4f',
  'Other federal land': '#f6d94a',
  'State land': '#348bb0',
  'Local government land': '#708ac6',
  'Nonprofit open space': '#d47f3e',
  'Mapped private open space': '#aa6a52',
  'Other/unclassified': '#727272',
});

// cycle these colors for source labels outside the named category palette
const LAND_MIX_FALLBACK_COLORS = ['#3b7d4f', '#f6d94a', '#3c6b03', '#8154BD', '#727272', '#008fb3'];

// filter groups whose "All" option offers the summary report and CSV, named for report wording
// add a group here to give its "All" option the same export choices
const SUMMARY_REPORT_GROUPS = Object.freeze({
  'odf-protection-district': { unit: 'district', units: 'districts' },
  rfpa: { unit: 'association', units: 'associations' },
  'wa-dnr-region': { unit: 'region', units: 'regions' },
  'national-forest': { unit: 'national forest', units: 'national forests' },
  'wildland-fire-unit': { unit: 'unit', units: 'units' },
});

// whether a filter group's "All" option offers the full summary report
export function offersSummaryReport(type) {
  return Object.hasOwn(SUMMARY_REPORT_GROUPS, type);
}

// providers split out in the report and CSV, keyed like each area's providerCoverage and colored like their map symbols
const COVERAGE_PROVIDERS = Object.freeze([
  Object.freeze({ key: 'alertwest', label: 'ALERTWest', color: CAMERA_PROVIDER_COLORS.alertWest }),
  Object.freeze({ key: 'pano', label: 'Pano AI', color: CAMERA_PROVIDER_COLORS.pano }),
  Object.freeze({ key: 'envirovision', label: 'EnviroVision', color: CAMERA_PROVIDER_COLORS.enviroVision }),
]);

const numberFormat = new Intl.NumberFormat('en-US', { maximumFractionDigits: 1 });

/**
 * connects selection updates to the results panel and its export downloads
 * accepts plain feature properties so callers need no data-source details
 * keeps chart and dialog state local to this panel instance
 */
export function initResultsPanel({
  getMapCanvas, getMap, getBasemap, getLegendItems, getSelectionLegendItems, getMemberFeatures,
  // lets the user set layers and frame the map before a map export; it gets renderOverlay to
  // preview the export's cards, and done resolves to { crop } in map canvas CSS pixels, or null
  configureMapExport = () => ({ close() {}, done: Promise.resolve({}) }),
  onClose = () => {},
} = {}) {
  const element = document.querySelector('#results-panel');
  const title = element.querySelector('[data-results-title]');
  const subtitle = element.querySelector('[data-results-subtitle]');
  const content = element.querySelector('[data-results-content]');
  const exportButton = element.querySelector('[data-results-export]');
  const shareButton = element.querySelector('[data-results-share]');

  // touch devices get the OS share sheet; everything else copies the link
  const useShareSheet = typeof navigator.share === 'function' && window.matchMedia('(pointer: coarse)').matches;
  const shareIcon = document.createElement('i');
  shareIcon.className = useShareSheet ? 'fa-solid fa-arrow-up-from-bracket' : 'fa-regular fa-copy';
  shareIcon.setAttribute('aria-hidden', 'true');
  const shareLabel = document.createElement('span');
  const shareText = useShareSheet ? 'Share' : 'Copy link';
  shareLabel.textContent = shareText;

  // the label itself confirms a copy, so screen readers need to hear it change
  shareLabel.setAttribute('aria-live', 'polite');
  let shareLabelTimer = null;
  shareButton.replaceChildren(shareIcon, shareLabel);
  const status = element.querySelector('[data-results-status]');
  const infoTooltip = attachInfoTooltip(content);
  let chart = null;
  let chartReady = Promise.resolve();

  // stale plot promises must not restore a chart after the selection changes
  let chartGeneration = 0;
  let current = null;
  let exportModal = null;

  function clear() {
    // discard the selected feature before async chart work or export can reuse it
    current = null;
    setPanelState({ open: false });

    // keep an empty panel out of both visual and accessibility navigation
    title.textContent = 'Select an area or camera';
    subtitle.textContent = '';
    replaceContent(emptyState());
    status.textContent = '';
  }

  // cameras lead the title with their operator's marker
  function setTitle(text, iconUrl = null) {
    if (!iconUrl) {
      title.textContent = text;
      return;
    }
    const icon = document.createElement('img');
    icon.className = 'results-panel__title-icon';
    icon.src = iconUrl;
    // the subtitle and content already name the operator
    icon.alt = '';
    title.replaceChildren(icon, text);
  }

  function showLoading(label = 'Loading coverage…', { iconUrl = null } = {}) {
    // a new request immediately invalidates the old selection and its export preview
    current = null;
    setPanelState({ open: true, loading: true });
    setTitle(label, iconUrl);
    subtitle.textContent = '';
    replaceContent(selfLine('Loading coverage statistics…', 'results-panel__loading'));
    status.textContent = '';
  }

  function showError(message) {
    // clear stale results but leave the failure exposed through the live status region
    current = null;
    setPanelState({ open: true });
    title.textContent = 'Coverage unavailable';
    subtitle.textContent = '';
    const text = message || 'Coverage statistics could not be loaded.';
    replaceContent(selfLine(text, 'results-panel__error'));
    status.textContent = text;
  }

  function showPolygon(type, feature, cameraCounts = null, whole = null) {
    // callers may pass GeoJSON or its properties object directly
    const properties = feature?.properties || feature || {};
    current = { kind: 'polygon', type, properties, cameraCounts, whole, geometry: feature?.geometry, bbox: feature?.bbox };
    presentResult(properties.name || properties.label || 'Selected area', renderPolygon(type, properties, cameraCounts, whole));
  }

  // counts can arrive after the panel opens, so only redraw if that area is still shown
  function updatePolygonCameraCounts(feature, cameraCounts) {
    if (current?.kind !== 'polygon' || current.properties !== (feature?.properties || feature)) return;
    showPolygon(current.type, feature, cameraCounts, current.whole);
  }

  // issue #227 mockups: the whole outlined area's coverage and cameras arrive after the panel opens
  function updatePolygonWholeArea(feature, whole) {
    if (current?.kind !== 'polygon' || current.properties !== (feature?.properties || feature)) return;
    showPolygon(current.type, feature, current.cameraCounts, whole);
  }

  // switching the mockup layout in the developer settings redraws the open area
  onSettingChange('resultsMockup', () => {
    if (current?.kind !== 'polygon') return;
    const { type, properties, cameraCounts, whole, geometry, bbox } = current;
    showPolygon(type, { properties, geometry, bbox }, cameraCounts, whole);
  });

  function showCamera(properties = {}, metrics = null, feature = null, { iconUrl = null } = {}) {
    // camera location comes from geometry while descriptive fields stay in properties
    current = { kind: 'camera', properties, metrics, geometry: feature?.geometry };

    // provider cameras without a locality show their operator instead
    const location = [properties.county, properties.state].filter(Boolean).join(', ') || properties.operator || '';
    presentResult(properties.name || 'Camera', renderCamera(properties, metrics), location, iconUrl);
  }

  function openExportModal() {
    if (!current) {
      // this guard also covers a keyboard activation during a pending selection change
      status.textContent = 'Select a result before exporting.';
      return;
    }

    const members = summaryReportMembers(current);

    // only an "All" option with its member areas loaded offers the report choices
    if (members.length) {
      openExportChooser(current, members);
      return Promise.resolve();
    }

    return openMapExport();
  }

  function openExportChooser(selection, members) {
    const group = SUMMARY_REPORT_GROUPS[selection.type];
    const exportTitle = title.textContent;
    exportButton.disabled = true;
    status.textContent = '';
    exportModal = createExportChooserModal({
      group,
      title: exportTitle,
      onReport: () => {
        closeExportModal();
        openSummaryReport(selection, members, exportTitle);
      },
      onCsv: () => {
        downloadBlob(
          new Blob([summaryCsv(selection, members)], { type: 'text/csv;charset=utf-8' }),
          `owdcic-${slugify(exportTitle)}-summary.csv`,
        );
      },
      onMap: () => {
        closeExportModal();
        openMapExport();
      },
      onClose: closeToExportButton,
    });
  }

  // the map step before either map export; resolves to its framing, or null when the user backs out
  async function frameMapExport(selection) {
    exportButton.disabled = true;
    status.textContent = '';
    const exportTitle = title.textContent;
    let assets = null;
    const framing = configureMapExport({
      selection,
      // the cards the export will draw, so the frame shows how they sit over the map
      renderOverlay: async ({ sourceWidth, sourceHeight }) => {
        await chartReady.catch(() => {});
        assets ??= loadOverlayAssets(chart);
        const { width, height } = exportCanvasSize(sourceWidth, sourceHeight);
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const layout = await drawExportOverlays(canvas.getContext('2d'), width, height, {
          assets: await assets,
          legendItems: await exportLegendItems(selection),
          basemap: typeof getBasemap === 'function' ? getBasemap() : null,
          title: exportTitle,
          current: selection,
        });
        return { image: canvas, ...layout };
      },
    });
    exportModal = framing;
    const result = await framing.done;
    if (exportModal === framing) exportModal = null;
    if (current !== selection) {
      result?.finish?.();
      return null;
    }
    if (!result) {
      closeToExportButton();
      return null;
    }
    return result;
  }

  // composes the map, legend, and results card that both the map export and the report open with
  async function composeSelectionMap(selection, exportTitle, mapCrop) {
    // wait for the current chart before asking Plotly for its image
    await chartReady.catch(() => {});
    if (current !== selection) return null;
    return composeExport({
      // resolve live map and legend state only when the user asks to export
      mapCanvas: await (typeof getMapCanvas === 'function' ? getMapCanvas() : getMapCanvas),
      basemap: typeof getBasemap === 'function' ? getBasemap() : null,
      mapCrop,
      legendItems: await exportLegendItems(selection),
      title: exportTitle,
      current: selection,
      chart,
    });
  }

  async function exportLegendItems(selection) {
    // selection symbols have no layer row, so the map reports them for this export
    const selectionRows = normalizeLegendRows(
      typeof getSelectionLegendItems === 'function' ? getSelectionLegendItems(selection) : [],
    );
    // the map dims the other viewsheds around a selected camera, so their rows dim too
    const basemap = typeof getBasemap === 'function' ? getBasemap() : null;
    const dimViewsheds = selectionRows.some(isSelectedViewshedRow);
    // the fire markers' row stands in for the layer, so perimeters only get a row when one is in view
    const firePerimeters = layerRendered(typeof getMap === 'function' ? getMap() : null, LAYER_IDS.perimetersFill);
    const layerRows = await resolveLegendRowsForExport(getLegendItems, basemap, { dimViewsheds, firePerimeters });
    const rows = placeSelectedViewshedRow(layerRows, selectionRows);
    return dimViewsheds ? rows.map(nameOtherViewshedRow) : rows;
  }

  async function downloadPdf(pages, filename, selection) {
    const modal = exportModal;
    const pdf = await createPdfFromImages(pages);
    if (!modal?.overlay.isConnected || current !== selection) return false;
    downloadBlob(pdf, filename);
    return true;
  }

  async function runExportTask(selection, { pendingText, errorText, errorLabel, run }) {
    if (current !== selection) return;

    // hold the panel busy until the preview is ready or export fails
    exportButton.disabled = true;
    element.setAttribute('aria-busy', 'true');
    status.textContent = pendingText;
    try {
      const modalOptions = await run();
      if (!modalOptions || current !== selection) return;
      status.textContent = '';
      exportModal = createExportModal({ ...modalOptions, onClose: closeToExportButton });
    } catch (error) {
      if (current !== selection) return;

      // keep the result available for a retry and expose failure in the panel status
      status.textContent = errorText;
      console.error(errorLabel, error);
      exportButton.disabled = false;
      element.removeAttribute('aria-busy');
    }
  }

  // the map keeps the framing step's look, like the grey-out, until the export has drawn it
  async function runFramedExport(selection, framing, task) {
    try {
      return await runExportTask(selection, task);
    } finally {
      framing.finish?.();
    }
  }

  async function openMapExport() {
    if (!current) return;
    const selection = current;
    const exportTitle = title.textContent;
    const framing = await frameMapExport(selection);
    if (!framing) return;
    const slug = slugify(exportTitle);
    const downloadName = `owdcic-${slug}.png`;
    const pdfDownloadName = `owdcic-${slug}.pdf`;
    return runFramedExport(selection, framing, {
      pendingText: 'Preparing preview…',
      errorText: 'Export preview failed. Try again after the map finishes loading.',
      errorLabel: 'OWDCIC export preview failed',
      async run() {
        const image = await composeSelectionMap(selection, exportTitle, framing.crop);
        if (!image) return null;
        return {
          previewSrcs: [image],
          downloadName,
          onDownload: () => {
            // use the rendered preview so download and preview always match
            triggerDownload(image, downloadName);
            if (exportModal?.status) exportModal.status.textContent = 'PNG downloaded.';
          },
          // convert the same preview image so PDF and PNG contain identical results
          onDownloadPdf: () => downloadPdf([image], pdfDownloadName, selection),
        };
      },
    });
  }

  async function openSummaryReport(selection, members, exportTitle) {
    const framing = await frameMapExport(selection);
    if (!framing) return;
    const pdfDownloadName = `owdcic-${slugify(exportTitle)}-summary-report.pdf`;
    return runFramedExport(selection, framing, {
      pendingText: 'Preparing report…',
      errorText: 'Summary report failed. Try again after the map finishes loading.',
      errorLabel: 'OWDCIC summary report failed',
      async run() {
        const mapImage = await composeSelectionMap(selection, exportTitle, framing.crop);
        if (!mapImage || current !== selection) return null;
        const pages = await composeSummaryPages({
          title: exportTitle,
          group: SUMMARY_REPORT_GROUPS[selection.type],
          total: selection.properties,
          members: members.map((feature) => feature.properties || {}),
          mapImage,
        });
        return {
          title: 'Summary report preview',
          previewSrcs: pages,
          downloadName: pdfDownloadName,
          onDownloadPdf: () => downloadPdf(pages, pdfDownloadName, selection),
        };
      },
    });
  }

  function closeToExportButton() {
    // return keyboard focus to the control that opened the dialog
    exportModal = null;
    exportButton.disabled = !current;
    element.removeAttribute('aria-busy');
    exportButton.focus();
  }

  function summaryReportMembers(selection) {
    const ids = selection?.properties?.memberDivisionIds;
    if (selection?.kind !== 'polygon' || !SUMMARY_REPORT_GROUPS[selection.type] || !Array.isArray(ids)) return [];
    return typeof getMemberFeatures === 'function' ? getMemberFeatures(selection.type, ids) : [];
  }

  async function shareLink() {
    if (!current) return;
    const selection = current;

    // the map keeps the URL query string on the current selection, so the address is the link
    // inside an embedding page the link points at that page instead
    const url = shareUrl();
    if (useShareSheet) {
      try {
        await navigator.share({ title: title.textContent, url });
        return;
      } catch (error) {
        // dismissing the share sheet is not a failure; anything else falls back to copying
        if (error?.name === 'AbortError') return;
      }
    }

    try {
      await navigator.clipboard.writeText(url);

      // confirm in place, then hand the button its label back
      shareLabel.textContent = 'Link copied!';
      window.clearTimeout(shareLabelTimer);
      shareLabelTimer = window.setTimeout(() => { shareLabel.textContent = shareText; }, 2500);
    } catch (error) {
      if (current === selection) status.textContent = 'Link could not be copied. Copy it from the address bar instead.';
    }
  }

  exportButton.addEventListener('click', openExportModal);
  shareButton.addEventListener('click', shareLink);

  // the caller owns clearing so the filter panel and map reset together
  element.querySelector('[data-results-close]').addEventListener('click', () => onClose());
  clear();
  return { showPolygon, updatePolygonCameraCounts, updatePolygonWholeArea, showCamera, showLoading, showError, clear };

  function setPanelState({ open = true, loading = false, actionsEnabled = false } = {}) {
    destroyChart();
    closeExportModal();
    element.hidden = !open;
    if (open) {
      element.removeAttribute('aria-hidden');
      element.classList.add('results-panel--has-result');
    } else {
      element.setAttribute('aria-hidden', 'true');
      element.classList.remove('results-panel--has-result');
    }
    if (loading) {
      element.classList.add('results-panel--loading');
      element.setAttribute('aria-busy', 'true');
    } else {
      element.classList.remove('results-panel--loading');
      element.removeAttribute('aria-busy');
    }
    exportButton.disabled = !actionsEnabled;
    shareButton.disabled = !actionsEnabled;
  }

  function replaceContent(node) {
    // a removed trigger fires no pointerout, so its tooltip would stay on screen
    if (infoTooltip.isFor(content)) infoTooltip.hide();
    content.replaceChildren(node);
  }

  function presentResult(heading, body, detail = '', iconUrl = null) {
    // each result owns at most one chart and one export dialog
    setPanelState({ open: true, actionsEnabled: true });
    setTitle(heading, iconUrl);
    subtitle.textContent = detail;
    replaceContent(body);
    const chartHost = content.querySelector('[data-results-chart]');

    // a Plotly promise may settle after a newer selection has replaced this host
    const generation = chartGeneration;
    chartReady = chartHost
      ? Promise.resolve(renderDonut(chartHost, current.kind === 'camera' ? current.metrics?.landMix : current.properties?.landMix))
          .then((node) => {
            if (generation === chartGeneration) chart = node;
          })
          .catch(() => {
            if (generation === chartGeneration) chart = chartHost;
          })
      : Promise.resolve();
    status.textContent = '';
  }

  function destroyChart() {
    // bump first so an already queued render callback cannot restore the old chart
    chartGeneration += 1;
    if (chart?._cleanupDonut) {
      chart._cleanupDonut();
      delete chart._cleanupDonut;
    }
    if (chart && typeof window.Plotly?.purge === 'function') {
      try { window.Plotly.purge(chart); } catch (_) { /* purge can fail during chart teardown */ }
    }

    chart = null;
    chartReady = Promise.resolve();
  }

  function closeExportModal() {
    if (!exportModal) return;
    exportModal.close();
    exportModal = null;
  }
}

// builds the export preview inside the shared modal shell
// reports pass several page images; leaving out onDownload hides the PNG button
function createExportModal({
  title = 'Export preview', previewSrcs, downloadName, onDownload, onDownloadPdf, onClose,
}) {
  const { overlay, dialog, closeButton, close } = openModal({
    id: 'results-export',
    title,
    closeLabel: `Close ${title.toLowerCase()}`,
    className: 'results-export-modal',
    onClose,
  });

  closeButton.dataset.exportClose = '';

  const previewWrap = document.createElement('div');
  previewWrap.className = 'results-export-modal__preview-wrap';
  previewSrcs.forEach((src, index) => {
    const preview = document.createElement('img');
    preview.className = 'results-export-modal__preview';
    preview.dataset.exportPreview = '';
    preview.src = src;
    preview.alt = previewSrcs.length > 1
      ? `Page ${index + 1} of ${previewSrcs.length} preview for ${downloadName}`
      : `PNG export preview for ${downloadName}`;
    previewWrap.append(preview);
  });

  const actions = document.createElement('div');
  actions.className = 'modal__footer';
  const downloadButton = onDownload ? createModalButton('Download PNG', 'exportDownload') : null;
  const pdfDownloadButton = createModalButton('Download PDF', 'exportPdfDownload');
  const status = createExportStatus();
  const buttons = document.createElement('div');
  buttons.className = 'modal__buttons';
  buttons.append(...[downloadButton, pdfDownloadButton].filter(Boolean));
  actions.append(buttons, status);

  dialog.append(previewWrap, actions);

  downloadButton?.addEventListener('click', () => {
    onDownload();
  });

  pdfDownloadButton.addEventListener('click', async () => {
    if (downloadButton) downloadButton.disabled = true;
    pdfDownloadButton.disabled = true;
    status.textContent = 'Preparing PDF…';
    try {
      const downloaded = await onDownloadPdf();
      if (overlay.isConnected) status.textContent = downloaded ? 'PDF downloaded.' : '';
    } catch (error) {
      if (overlay.isConnected) status.textContent = 'PDF export failed. Try again after the map finishes loading.';
      console.error('OWDCIC PDF export failed', error);
    } finally {
      if (overlay.isConnected) {
        if (downloadButton) downloadButton.disabled = false;
        pdfDownloadButton.disabled = false;
      }
    }
  });

  return { close, status, overlay };
}

// "All" options pick between the full report, its data, and the single map export
function createExportChooserModal({ group, title, onReport, onCsv, onMap, onClose }) {
  const { dialog, close } = openModal({
    id: 'results-export-chooser',
    title: 'Export as…',
    closeLabel: 'Close export options',
    className: 'results-export-chooser',
    onClose,
  });

  const body = document.createElement('div');
  body.className = 'modal__body results-export-chooser__options';
  const status = createExportStatus();

  const choices = [
    {
      key: 'report',
      icon: 'fa-file-pdf',
      label: 'Full summary report (PDF)',
      detail: `A full summary report including an overview map, a table comparing every ${group.unit}, and coverage and land status for each ${group.unit}, split by camera provider`,
      run: onReport,
    },
    {
      key: 'csv',
      icon: 'fa-file-csv',
      label: 'Summary data (CSV)',
      detail: `Coverage, coverage by camera provider, area, and viewshed land breakdown for every ${group.unit}`,
      run: () => {
        onCsv();
        status.textContent = 'CSV downloaded.';
      },
    },
    {
      key: 'map',
      icon: 'fa-map',
      label: 'Map report',
      detail: `The map, legend, and results for ${title} on one page, as PNG or PDF`,
      run: onMap,
    },
  ];
  for (const choice of choices) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'results-export-chooser__option';
    button.dataset.exportOption = choice.key;
    const icon = document.createElement('i');
    icon.className = `fa-solid ${choice.icon}`;
    icon.setAttribute('aria-hidden', 'true');
    const text = document.createElement('span');
    const label = document.createElement('strong');
    label.textContent = choice.label;
    const detail = document.createElement('span');
    detail.className = 'results-export-chooser__detail';
    detail.textContent = choice.detail;
    text.append(label, detail);
    button.append(icon, text);
    button.addEventListener('click', choice.run);
    body.append(button);
  }

  body.append(status);
  dialog.append(body);
  return { close, status };
}

function createModalButton(label, dataKey) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'modal__button';
  button.dataset[dataKey] = '';
  button.textContent = label;
  return button;
}

function createExportStatus() {
  const status = document.createElement('p');
  status.className = 'modal__status';
  status.dataset.exportStatus = '';
  status.setAttribute('role', 'status');
  status.setAttribute('aria-live', 'polite');
  return status;
}

function triggerDownload(href, filename) {
  const anchor = document.createElement('a');
  anchor.download = filename;
  anchor.href = href;
  anchor.click();
}

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  triggerDownload(url, filename);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function emptyState() {
  return selfLine('Choose a coverage area or camera to view coverage and land information.', 'results-panel__empty');
}

function selfLine(text, className = 'results-panel__line') {
  const p = document.createElement('p');
  p.className = className;
  p.textContent = text;
  return p;
}

function renderPolygon(type, properties, cameraCounts, whole = null) {
  const layout = getSetting('resultsMockup');
  if (WHOLE_AREA_WORDING[type] && (layout === 'grouped' || layout === 'combined')) {
    return renderWholeAndMeasured(type, properties, cameraCounts, whole, layout);
  }

  const wrapper = document.createElement('div');
  const name = properties.name || properties.label || 'selected area';
  wrapper.className = 'results-panel__body';

  const [leadLine, detailLine] = polygonSummaryLines(properties);
  wrapper.append(selfLine(leadLine, 'results-panel__lead'));
  if (detailLine) wrapper.append(selfLine(detailLine));
  const cameras = cameraCountBadges(cameraCounts);
  if (cameras) wrapper.append(cameras);

  // source-specific caveats keep approximate or administrative boundaries clear
  const qualifier = type === 'federal-land' && /Department of Defense|Other federal fee manager/.test(name)
    ? 'This source boundary may include planning areas without federal fee ownership.'
    : BOUNDARY_QUALIFIERS[type];
  if (qualifier) wrapper.append(selfLine(qualifier, 'results-panel__qualifier'));
  if (MEASURED_AREA_QUALIFIERS[type]) {
    wrapper.append(selfLine(
      MEASURED_AREA_QUALIFIERS[type],
      'results-panel__qualifier results-panel__qualifier--measured-area',
    ));
  }
  if (type === 'utility') {
    wrapper.append(selfLine(
      TRANSMISSION_LINES_QUALIFIER,
      'results-panel__qualifier results-panel__qualifier--transmission-lines',
    ));
  }

  if (polygonShowsDonut(type, properties)) {
    wrapper.append(landMixSection(properties.landMix, 'Viewshed land breakdown'));
  }

  return wrapper;
}

// issue #227 mockups: the whole outlined area beside the measured land inside it,
// as two collapsible sections (grouped) or as two rows in one summary (combined)
function renderWholeAndMeasured(type, properties, cameraCounts, whole, layout) {
  const words = WHOLE_AREA_WORDING[type][properties.memberDivisionIds ? 'combined' : 'single'];
  const name = properties.name || properties.label || 'selected area';
  const wholeProperties = whole?.properties || null;
  const wholeCameras = whole?.cameraCounts || null;
  const wrapper = document.createElement('div');
  wrapper.className = `results-panel__body results-panel__whole-area results-panel__whole-area--${layout}`;

  if (layout === 'grouped') {
    wrapper.append(
      areaSection('whole', words.whole, 'boundary', wholeProperties, [
        coverageLead(wholeProperties, `of ${name}`),
        areaLine(wholeProperties, words.wholeLand),
        cameraCountBadges(wholeCameras, words.wholeCameras),
      ]),
      areaSection('measured', words.measured, 'measured-area', properties, [
        coverageLead(properties, `of ${words.measuredOf}`),
        areaLine(properties, words.measuredLand),
        cameraCountBadges(cameraCounts, words.measuredCameras),
        offLandCamerasNote(cameraCounts, wholeCameras),
      ]),
    );
    return wrapper;
  }

  wrapper.append(selfLine('Covered by fire detection cameras', 'results-panel__lead'));
  const rows = document.createElement('div');
  rows.className = 'results-panel__area-rows';
  rows.append(
    ...areaRow(words.whole, 'boundary', wholeProperties, words.wholeLand),
    ...areaRow(words.measured, 'measured-area', properties, words.measuredLand),
  );
  wrapper.append(rows);

  const total = cameraTotal(wholeCameras);
  const measuredTotal = cameraTotal(cameraCounts);
  const where = total != null && measuredTotal != null
    ? `${words.wholeCameras}, ${measuredTotal === 0 ? 'none' : formatNumber(measuredTotal)} ${words.measuredCameras}`
    : words.wholeCameras;
  wrapper.append(...[cameraCountBadges(wholeCameras, where), offLandCamerasNote(cameraCounts, wholeCameras)].filter(Boolean));
  return wrapper;
}

// a collapsible section headed by its legend swatch, name, and coverage
function areaSection(key, label, swatch, properties, children) {
  const { element, items } = createDisclosure(label, {
    id: `results-area-${key}`,
    open: wholeAreaSectionsOpen[key],
    className: 'results-panel__area-section',
    onToggle: (open) => { wholeAreaSectionsOpen[key] = open; },
  });
  const toggle = element.querySelector('.disclosure__toggle');
  const name = document.createElement('span');
  name.className = 'results-panel__area-name';
  name.textContent = label;
  toggle.replaceChildren(areaSwatch(swatch), name, areaPercent(properties));
  items.append(...children.filter(Boolean));
  return element;
}

// one summary row: swatch, name, coverage, then the areas under the name
function areaRow(label, swatch, properties, land) {
  const name = document.createElement('span');
  name.className = 'results-panel__area-name';
  name.textContent = label;
  const detail = areaLine(properties, land, 'results-panel__area-detail')
    || selfLine('Loading…', 'results-panel__area-detail');
  return [areaSwatch(swatch), name, areaPercent(properties), detail];
}

// hollow square for the selection outline, light fill for the measured land, as in the map legend
function areaSwatch(kind) {
  const swatch = document.createElement('span');
  swatch.className = `results-panel__swatch results-panel__swatch--${kind}`;
  swatch.setAttribute('aria-hidden', 'true');
  return swatch;
}

function areaPercent(properties) {
  const coverage = properties ? coverageFor(properties) : null;
  const percent = document.createElement('span');
  percent.className = 'results-panel__area-percent';
  percent.textContent = coverage == null ? '–' : `${formatPercent(coverage)}%`;
  return percent;
}

function coverageLead(properties, of) {
  if (!properties) return selfLine('Loading coverage…', 'results-panel__loading');
  const coverage = coverageFor(properties);
  return selfLine(
    coverage == null ? 'Coverage unavailable' : `${formatPercent(coverage)}% ${of} is covered by fire detection cameras`,
    'results-panel__lead',
  );
}

// e.g. "1,096 mi² covered, out of 3,645 mi² of land inside the unit boundary"
function areaLine(properties, land, className = 'results-panel__line') {
  const total = finite(properties?.landAreaSqKm);
  const covered = finite(properties?.cameraViewshedAreaSqKm);
  if (!properties) return null;
  if (total == null) return selfLine('Area unavailable', className);
  return selfLine(covered == null
    ? `${formatNumber(total * SQMI_PER_SQKM)} mi² of ${land}`
    : `${formatNumber(covered * SQMI_PER_SQKM)} mi² covered, out of ${formatNumber(total * SQMI_PER_SQKM)} mi² of ${land}`,
  className);
}

// coverage counts every camera that can see the land, which the camera count alone doesn't say
function offLandCamerasNote(cameraCounts, wholeCameras) {
  const measured = cameraTotal(cameraCounts);
  const total = cameraTotal(wholeCameras);
  if (measured == null || total == null || measured >= total) return null;
  return selfLine(
    'Coverage includes views from cameras that sit outside this land, so it can be covered without a camera on it.',
    'results-panel__note',
  );
}

function cameraTotal(cameraCounts) {
  return cameraCounts ? cameraCounts.reduce((sum, [, count]) => sum + count, 0) : null;
}

function renderCamera(properties, metrics) {
  const wrapper = document.createElement('div');
  wrapper.className = 'results-panel__body results-panel__camera';

  // each owner's public viewer only carries that owner's own Pano AI cameras
  const pano = properties.operator === 'Pano AI' || properties.provider === 'pano';
  const viewer = !pano ? null
    : properties.viewerUrl ? { url: properties.viewerUrl, name: properties.viewerName }
      : PANO_DEFAULT_VIEWER;
  const imageUrl = safeHttpsUrl(properties.image);
  const preview = document.createElement('div');
  preview.className = 'results-panel__camera-preview';
  preview.setAttribute('role', 'group');
  preview.setAttribute('aria-label', 'Camera preview');
  const unavailable = document.createElement('span');
  unavailable.className = 'results-panel__camera-placeholder';
  // EnviroVision ForestWatch imagery goes to fire agencies and responders, with no public viewer
  const isEnviroVision = properties.provider === 'envirovision' || /^EnviroVision/.test(properties.operator || '');
  unavailable.textContent = pano
    ? `Camera view available on ${viewer.name}, provided by Pano AI`
    : isEnviroVision ? 'No public camera preview is available. EnviroVision ForestWatch imagery is limited to approved agencies.'
      // ALERTWest keeps these sites out of its API for landowner privacy
      : properties.outsideApi ? 'No public camera preview is available in respect of the landowner\'s privacy.'
        : 'Camera preview unavailable';
  if (imageUrl) {
    // remove failed remote thumbnails instead of showing a broken image
    const image = document.createElement('img');
    image.className = 'results-panel__camera-image';
    image.src = imageUrl;
    image.alt = `${properties.name || 'Camera'} preview`;
    image.loading = 'lazy';
    image.decoding = 'async';
    image.addEventListener('error', () => {
      image.remove();
      preview.prepend(unavailable);
    }, { once: true });
    preview.append(image);
  } else {
    preview.append(unavailable);
  }

  const pan = formatPan(properties.pan);
  const overlay = document.createElement('div');
  overlay.className = 'results-panel__camera-overlay';
  const fallbackFeed = pano ? viewer.url : properties.id == null ? '' : `https://alertwest.live/cam-console/${encodeURIComponent(String(properties.id))}`;
  const feed = safeCameraFeedUrl(properties.feed || properties.url || properties.link || fallbackFeed, viewer);

  // a Pano camera without its own page still opens the viewer's front page
  const feedLabel = pano && feed === viewer.url ? `Open ${viewer.name}` : 'Open live camera feed';
  if (feed) {
    // links open separately and cannot reach the parent window through window.opener
    const a = document.createElement('a');
    a.className = 'results-panel__feed';
    a.href = feed;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    a.setAttribute('aria-label', `${feedLabel} in a new tab`);
    a.innerHTML = `<span>${feedLabel}</span><i class="fa-solid fa-up-right-from-square" aria-hidden="true"></i>`;
    overlay.append(a);
  }

  if (pan) {
    const panLabel = document.createElement('span');
    panLabel.className = 'results-panel__camera-pan';
    panLabel.textContent = `Pan ${pan}`;
    overlay.append(panLabel);
  }

  if (overlay.children.length) preview.append(overlay);
  wrapper.append(preview);
  if (!cameraCoverageAvailable(metrics)) {
    wrapper.append(selfLine(cameraUnavailableMessage(properties, metrics), 'results-panel__lead'));
    appendProtectionDistrict(wrapper, properties);
    return wrapper;
  }

  const area = finite(metrics.landAreaSqKm);
  if (area != null) {
    wrapper.append(selfLine(`${formatSqMiles(area)} mi² camera viewshed`, 'results-panel__lead'));
  }
  appendProtectionDistrict(wrapper, properties);

  if (Array.isArray(metrics.landMix) && metrics.landMix.length > 0) {
    wrapper.append(landMixSection(metrics.landMix, 'Camera viewshed land breakdown'));
  }

  return wrapper;
}

// the ODF protection district and unit an EnviroVision camera belongs to
function appendProtectionDistrict(wrapper, { protectionDistrict, protectionUnit }) {
  if (!protectionDistrict && !protectionUnit) return;
  const details = document.createElement('div');
  details.className = 'results-panel__camera-district';
  if (protectionDistrict) details.append(selfLine(`Protection district: ${protectionDistrict}`));
  if (protectionUnit) details.append(selfLine(`Protection unit: ${protectionUnit}`));
  wrapper.append(details);
}

function landMixSection(landMix, chartLabel) {
  const section = document.createElement('section');
  section.className = 'results-panel__land-mix';
  section.setAttribute('aria-label', chartLabel);
  const heading = document.createElement('div');
  heading.className = 'results-panel__land-mix-heading';
  const title = document.createElement('h3');
  title.className = 'results-panel__land-mix-title';
  title.textContent = LAND_MIX_TITLE;
  const infoButton = createInfoButton(LAND_MIX_INFO, 'results-panel__land-info');
  heading.append(title, infoButton);
  const chart = document.createElement('div');
  chart.className = 'results-panel__chart';
  chart.dataset.resultsChart = '';
  chart.setAttribute('role', 'img');
  chart.setAttribute('aria-label', chartLabel);

  // stat rows remain the readable source of truth if chart rendering is unavailable;
  // once the chart draws, its slice labels show the same shares and these rows stay for screen readers
  const stats = document.createElement('div');
  stats.className = 'results-panel__land-stats';
  stats.dataset.resultsLandStats = '';
  appendLandStats(stats, landMix);
  section.append(heading, chart, stats);
  return section;
}

function appendLandStats(container, landMix) {
  // filter invalid and sub-1% shares before assigning colors by visible row order
  usableLandMix(landMix).forEach((item, index) => {
    const label = landMixLabel(item);
    const p = document.createElement('p');
    p.className = 'results-panel__land-stat';
    const swatch = document.createElement('span');
    swatch.className = 'results-panel__land-swatch';
    swatch.style.backgroundColor = landMixColor(label, index);
    swatch.setAttribute('aria-hidden', 'true');
    const text = document.createElement('span');
    text.textContent = `${formatPercent(item.percentage)}% ${label}`;
    p.append(swatch, text);
    container.append(p);
  });
}

function landMixLabel(item) {
  return item.label || item.type || 'Other/unclassified';
}

function landMixColor(label, index = 0) {
  return LAND_MIX_COLORS[label] || LAND_MIX_FALLBACK_COLORS[index % LAND_MIX_FALLBACK_COLORS.length];
}

// resolves once window.Plotly exists, or when the script fails so the text fallback shows
export function loadPlotly() {
  plotlyLoad ??= new Promise((resolve) => {
    const script = document.createElement('script');
    script.src = PLOTLY_URL;
    script.onload = resolve;
    script.onerror = () => {
      // a later result can try again
      plotlyLoad = null;
      resolve();
    };
    document.head.append(script);
  });
  return plotlyLoad;
}

// target ring size matches the panel's original unlabelled donut; labels sit around it in an SVG overlay
const DONUT_MAX_DIAMETER = 166;
const DONUT_MIN_DIAMETER = 112;
const DONUT_MIN_SIDE_WIDTH = 82;
const DONUT_LABEL_FONT_SIZE = 11;
const DONUT_LABEL_LINE_HEIGHT = 13.5;
const DONUT_LABEL_GAP = 6;
const DONUT_EDGE_PAD = 4;
const DONUT_RING_CLEARANCE = 10;
const DONUT_STUB_LENGTH = 8;
const DONUT_TEXT_GAP = 4;
const DONUT_TOP_PAD = 6;
const DONUT_BOTTOM_PAD = 6;
const SVG_NS = 'http://www.w3.org/2000/svg';

let donutMeasureContext = null;

function measureDonutText(text, bold = false) {
  if (!donutMeasureContext && typeof document?.createElement === 'function') {
    try {
      donutMeasureContext = document.createElement('canvas').getContext('2d');
    } catch (_) {
      donutMeasureContext = null;
    }
  }
  if (donutMeasureContext?.measureText) {
    donutMeasureContext.font = `${bold ? '600 ' : ''}${DONUT_LABEL_FONT_SIZE}px "Clarity City", sans-serif`;
    return donutMeasureContext.measureText(text).width;
  }
  return String(text).length * (bold ? 6.4 : 6.0);
}

// splits at spaces, and after "/" only when a compound word like "Other/unclassified" exceeds maxWidth
function wrapDonutLabel(label, pctText, maxWidth) {
  const tokens = [];
  for (const word of `${label}`.split(/\s+/).filter(Boolean)) {
    if (word.includes('/') && measureDonutText(word) > maxWidth) {
      const parts = word.split('/');
      parts.forEach((part, index) => {
        if (!part && index === parts.length - 1) return;
        tokens.push(index < parts.length - 1 ? `${part}/` : part);
      });
    } else {
      tokens.push(word);
    }
  }

  const lines = [];
  for (const token of tokens) {
    const last = lines.length - 1;
    if (last >= 0 && measureDonutText(`${lines[last]} ${token}`) <= maxWidth) {
      lines[last] += ` ${token}`;
    } else {
      lines.push(token);
    }
  }

  if (!lines.length) return [{ text: '', pct: pctText }];
  const lastIndex = lines.length - 1;
  const lastWidth = measureDonutText(`${lines[lastIndex]} `) + measureDonutText(pctText, true);
  if (lastWidth <= maxWidth) {
    return lines.map((text, index) => ({ text, pct: index === lastIndex ? pctText : null }));
  }
  return [...lines.map((text) => ({ text, pct: null })), { text: '', pct: pctText }];
}

function circleHalfWidthAtSpan(yTop, yBottom, cy, radius) {
  const dy = yTop <= cy && cy <= yBottom
    ? 0
    : Math.min(Math.abs(yTop - cy), Math.abs(yBottom - cy));
  return dy >= radius ? 0 : Math.sqrt(radius * radius - dy * dy);
}

function computeDonutLayout(rows, width) {
  const safeWidth = Math.max(220, Math.round(width || 338));
  const diameter = Math.round(Math.min(
    DONUT_MAX_DIAMETER,
    Math.max(DONUT_MIN_DIAMETER, safeWidth - DONUT_MIN_SIDE_WIDTH * 2),
  ));
  const radius = diameter / 2;
  const cx = safeWidth / 2;
  const total = rows.reduce((sum, row) => sum + row.percentage, 0) || 1;

  let cumulative = 0;
  const items = rows.map((row) => {
    const startFrac = cumulative / total;
    cumulative += row.percentage;
    const midFrac = (startFrac + cumulative / total) / 2;
    const theta = midFrac * Math.PI * 2;
    const ux = Math.sin(theta);
    const uy = -Math.cos(theta);
    return {
      label: landMixLabel(row),
      pctText: `${formatPercent(row.percentage)}%`,
      theta,
      ux,
      uy,
      side: rows.length === 1 ? 'center' : (ux >= 0 ? 'right' : 'left'),
      rimX: cx + radius * ux,
      rimY: radius * uy,
      stubX: cx + (radius + DONUT_STUB_LENGTH) * ux,
      stubY: (radius + DONUT_STUB_LENGTH) * uy,
      y: (radius + DONUT_STUB_LENGTH) * uy,
      textX: cx,
      availW: safeWidth - DONUT_EDGE_PAD * 2,
      lines: [],
      h: DONUT_LABEL_LINE_HEIGHT,
    };
  });

  if (items.length === 1) {
    const item = items[0];
    item.lines = wrapDonutLabel(item.label, item.pctText, safeWidth - DONUT_EDGE_PAD * 2);
    item.h = item.lines.length * DONUT_LABEL_LINE_HEIGHT;
    item.textX = cx;
    item.y = radius + 16 + item.h / 2;
    item.points = [[cx, radius], [cx, radius + 11]];
  } else {
    // left runs top-to-bottom as theta decreases from 2*pi to pi; right as theta increases from 0 to pi
    const left = items.filter((item) => item.side === 'left').sort((a, b) => b.theta - a.theta);
    const right = items.filter((item) => item.side === 'right').sort((a, b) => a.theta - b.theta);

    const placeHorizontally = (item) => {
      const ringHalf = circleHalfWidthAtSpan(item.y - item.h / 2, item.y + item.h / 2, 0, radius + DONUT_RING_CLEARANCE);
      if (item.side === 'left') {
        const textRight = Math.max(
          DONUT_EDGE_PAD + 64,
          Math.min(cx - ringHalf, item.stubX - DONUT_TEXT_GAP - 2, cx - 6),
        );
        item.textX = textRight;
        item.availW = textRight - DONUT_EDGE_PAD;
      } else {
        const textLeft = Math.min(
          safeWidth - DONUT_EDGE_PAD - 64,
          Math.max(cx + ringHalf, item.stubX + DONUT_TEXT_GAP + 2, cx + 6),
        );
        item.textX = textLeft;
        item.availW = (safeWidth - DONUT_EDGE_PAD) - textLeft;
      }
    };

    const spreadSide = (sideItems) => {
      sideItems.forEach((item) => { item.y = item.stubY; });
      // push upper-half labels upward away from the equator and lower-half labels downward
      const upper = sideItems.filter((item) => item.uy <= 0).reverse();
      const lower = sideItems.filter((item) => item.uy > 0);
      for (let i = 1; i < upper.length; i += 1) {
        const maxCenterY = upper[i - 1].y - upper[i - 1].h / 2 - DONUT_LABEL_GAP - upper[i].h / 2;
        if (upper[i].y > maxCenterY) upper[i].y = maxCenterY;
      }
      for (let i = 1; i < lower.length; i += 1) {
        const minCenterY = lower[i - 1].y + lower[i - 1].h / 2 + DONUT_LABEL_GAP + lower[i].h / 2;
        if (lower[i].y < minCenterY) lower[i].y = minCenterY;
      }
      if (upper.length && lower.length) {
        const overlap = (upper[0].y + upper[0].h / 2 + DONUT_LABEL_GAP) - (lower[0].y - lower[0].h / 2);
        if (overlap > 0) {
          const shiftUp = overlap / 2;
          const shiftDown = overlap - shiftUp;
          upper.forEach((item) => { item.y -= shiftUp; });
          lower.forEach((item) => { item.y += shiftDown; });
        }
      }
    };

    // relax width -> line count -> vertical spread; moving away from the equator only widens available room
    for (let pass = 0; pass < 3; pass += 1) {
      items.forEach((item) => {
        placeHorizontally(item);
        item.lines = wrapDonutLabel(item.label, item.pctText, item.availW);
        item.h = item.lines.length * DONUT_LABEL_LINE_HEIGHT;
      });
      spreadSide(left);
      spreadSide(right);
    }

    items.forEach((item) => {
      placeHorizontally(item);
      const lineY = item.y;
      const ringAtLine = circleHalfWidthAtSpan(lineY, lineY, 0, radius + 4);
      const isLeft = item.side === 'left';
      const endX = isLeft ? item.textX + DONUT_TEXT_GAP : item.textX - DONUT_TEXT_GAP;
      const kneeX = isLeft
        ? Math.min(item.stubX, cx - ringAtLine)
        : Math.max(item.stubX, cx + ringAtLine);
      const needsRadialStub = (item.uy < 0 && lineY < item.stubY - 2)
        || (item.uy > 0 && lineY > item.stubY + 2);
      const hasHorizontal = isLeft ? kneeX > endX + 1 : kneeX < endX - 1;
      if (!hasHorizontal) {
        item.points = [[item.rimX, item.rimY], [endX, lineY]];
      } else if (needsRadialStub) {
        item.points = [[item.rimX, item.rimY], [item.stubX, item.stubY], [kneeX, lineY], [endX, lineY]];
      } else {
        item.points = [[item.rimX, item.rimY], [kneeX, lineY], [endX, lineY]];
      }
    });
  }

  const minY = Math.min(-radius, ...items.map((item) => item.y - item.h / 2));
  const maxY = Math.max(radius, ...items.map((item) => item.y + item.h / 2));
  const rawCy = DONUT_TOP_PAD - minY;
  const height = Math.ceil(maxY - minY + DONUT_TOP_PAD + DONUT_BOTTOM_PAD);

  // align SVG coordinates to Plotly's exact integer margin box so leaders meet the ring pixel-for-pixel
  const leftMargin = Math.round(cx - radius);
  const rightMargin = safeWidth - leftMargin - diameter;
  const topMargin = Math.round(rawCy - radius);
  const bottomMargin = height - topMargin - diameter;
  const shiftX = (leftMargin + radius) - cx;
  const shiftY = topMargin + radius;

  items.forEach((item) => {
    item.textX += shiftX;
    item.y += shiftY;
    item.points = item.points.map(([px, py]) => [px + shiftX, py + shiftY]);
  });

  return {
    width: safeWidth,
    height,
    margin: { t: topMargin, r: rightMargin, b: bottomMargin, l: leftMargin },
    items,
  };
}

function buildDonutLabelOverlay(layout) {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('class', 'results-panel__chart-labels');
  svg.setAttribute('viewBox', `0 0 ${layout.width} ${layout.height}`);
  svg.setAttribute('width', String(layout.width));
  svg.setAttribute('height', String(layout.height));
  svg.setAttribute('aria-hidden', 'true');

  for (const item of layout.items) {
    const polyline = document.createElementNS(SVG_NS, 'polyline');
    polyline.setAttribute('class', 'results-panel__chart-leader');
    polyline.setAttribute('points', item.points.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' '));
    svg.append(polyline);

    const text = document.createElementNS(SVG_NS, 'text');
    text.setAttribute('class', 'results-panel__chart-label');
    text.setAttribute('x', item.textX.toFixed(1));
    text.setAttribute('text-anchor', item.side === 'left' ? 'end' : item.side === 'right' ? 'start' : 'middle');

    // position first baseline so the full multi-line block centers vertically on item.y
    const firstBaseline = item.y - item.h / 2 + DONUT_LABEL_FONT_SIZE * 0.85;
    item.lines.forEach((line, index) => {
      const tspan = document.createElementNS(SVG_NS, 'tspan');
      tspan.setAttribute('x', item.textX.toFixed(1));
      tspan.setAttribute('y', (firstBaseline + index * DONUT_LABEL_LINE_HEIGHT).toFixed(1));
      if (line.text) tspan.append(line.pct ? `${line.text} ` : line.text);
      if (line.pct) {
        const pctSpan = document.createElementNS(SVG_NS, 'tspan');
        pctSpan.setAttribute('class', 'results-panel__chart-pct');
        pctSpan.textContent = line.pct;
        tspan.append(pctSpan);
      }
      text.append(tspan);
    });
    svg.append(text);
  }
  return svg;
}

async function renderDonut(host, landMix) {
  // the text breakdown survives both missing data and a missing Plotly bundle
  const rows = usableLandMix(landMix);
  if (!rows.length) {
    host.textContent = 'Viewshed land breakdown data unavailable.';
    return host;
  }

  await loadPlotly();
  if (typeof window.Plotly?.newPlot !== 'function') {
    host.textContent = 'Chart unavailable. Land shares are listed below.';
    return host;
  }

  // reduced motion keeps the chart static and non-interactive
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const trace = {
    type: 'pie',
    hole: 0.6,
    labels: rows.map(landMixLabel),
    values: rows.map((x) => x.percentage),
    textinfo: 'none',
    textposition: 'none',
    // the labels beside the ring already say what a hover would
    hoverinfo: 'skip',
    marker: { colors: rows.map((row, i) => landMixColor(landMixLabel(row), i)) },
    sort: false,
    direction: 'clockwise',
  };
  const plotConfig = {
    displayModeBar: false,
    responsive: false,
    staticPlot: reducedMotion,
  };

  let lastWidth = 0;
  let disposed = false;

  const draw = async (width, isUpdate = false) => {
    const layout = computeDonutLayout(rows, width);
    lastWidth = layout.width;
    const plotLayout = {
      width: layout.width,
      height: layout.height,
      margin: layout.margin,
      showlegend: false,
      paper_bgcolor: 'transparent',
      plot_bgcolor: 'transparent',
      font: { color: '#fff', family: '"Clarity City", sans-serif' },
    };
    if (isUpdate && typeof window.Plotly?.react === 'function') {
      await window.Plotly.react(host, [trace], plotLayout, plotConfig);
    } else {
      await window.Plotly.newPlot(host, [trace], plotLayout, plotConfig);
    }
    if (disposed || !host.isConnected) return;
    host.querySelector('.results-panel__chart-labels')?.remove();
    if (typeof document.createElementNS === 'function') {
      host.append(buildDonutLabelOverlay(layout));
    }
  };

  try {
    await draw(host.clientWidth);
  } catch (_) {
    host.textContent = 'Chart unavailable. Land shares are listed below.';
    return host;
  }

  let resizeObserver = null;
  if (typeof ResizeObserver === 'function') {
    resizeObserver = new ResizeObserver(() => {
      if (disposed || !host.isConnected) return;
      const nextWidth = Math.round(host.clientWidth);
      if (nextWidth > 0 && Math.abs(nextWidth - lastWidth) >= 2) {
        draw(nextWidth, true).catch(() => {});
      }
    });
    resizeObserver.observe(host);
  }

  // re-measure once web fonts finish loading so wrapped widths match the rendered font
  document.fonts?.ready?.then(() => {
    if (disposed || !host.isConnected) return;
    draw(host.clientWidth || lastWidth, true).catch(() => {});
  });

  host._cleanupDonut = () => {
    disposed = true;
    resizeObserver?.disconnect();
    resizeObserver = null;
    host.querySelector('.results-panel__chart-labels')?.remove();
  };

  return host;
}

// export overlay measurements are CSS pixels before canvas scaling
const EXPORT_MARGIN = 16;
// the results card is wider than the legend so its larger text keeps a readable line length
const EXPORT_STATS_WIDTH = 460;
const EXPORT_LEGEND_WIDTH = 320;

// legend and results cards draw at this share of their design size so more of the map shows
const EXPORT_CARD_SCALE = 0.7;
const EXPORT_FONT = '"Clarity City", "Segoe UI", sans-serif';
const EXPORT_HEADING_FONT = '"Roboto Condensed", "Clarity City", "Segoe UI", sans-serif';
const EXPORT_LEGEND_SWATCH_SIZE = 20;
const EXPORT_LEGEND_SWATCH_GAP = 10;
const EXPORT_LEGEND_TEXT_OFFSET = EXPORT_LEGEND_SWATCH_SIZE + EXPORT_LEGEND_SWATCH_GAP;

// selection rows carry place and camera names, which can outgrow one legend line
const EXPORT_LEGEND_LABEL_CHARS = 30;
const EXPORT_LEGEND_LINE_HEIGHT = 18;
const EXPORT_PANEL_FILL = 'rgba(47, 46, 46, 0.9)';
// the export's title follows the selection's name, as in "Mt. Hood National Forest Fire Camera Coverage"
const EXPORT_TITLE = 'Fire Camera Coverage';

// fallback visuals for integrations that provide labels without DOM swatches
const EXPORT_LEGEND_VISUALS = Object.freeze({
  'ALERTWest cameras': { type: 'icon', src: 'img/camera-marker.svg' },
  'Pano AI cameras': { type: 'icon', src: 'img/pano-camera-marker.svg' },
  'EnviroVision cameras': { type: 'icon', src: 'img/envirovision-camera-marker.svg' },
  'Camera viewsheds': { type: 'swatch', style: 'fill', color: '#F28D05' },
  'ALERTWest camera viewsheds': { type: 'swatch', style: 'fill', color: '#F28D05' },
  'Pano AI camera viewsheds': { type: 'swatch', style: 'fill', color: '#4152d9' },
  'EnviroVision camera viewsheds': { type: 'swatch', style: 'fill', color: '#0d8f7f' },
  'Standing lookouts': { type: 'swatch', style: 'circle', color: '#8154BD' },
  'National forests': { type: 'swatch', style: 'outline', color: '#3b7d4f' },
  'DOI lands': { type: 'swatch', style: 'fill', color: '#f6d94a' },
  'State lands': { type: 'swatch', style: 'outline', color: '#348bb0' },
  'Burn probability (QWRA)': { type: 'swatch', style: 'burn-probability' },
  'Transmission lines': { type: 'swatch', style: 'line', color: '#c2188f' },
  'Current fires (NIFC)': { type: 'icon', src: 'img/fire-marker.svg' },
  'Prescribed fires (Watch Duty)': { type: 'icon', src: 'img/prescribed-marker.svg' },
});

const EXPORT_FIRE_PERIMETER_ROW = Object.freeze({
  label: 'Current fire perimeters (NIFC)',
  visual: Object.freeze({
    type: 'swatch',
    style: 'outline',
    color: CURRENT_FIRE_PERIMETER_STYLE.lineColor,
    fillColor: CURRENT_FIRE_PERIMETER_STYLE.fillColor,
    fillOpacity: CURRENT_FIRE_PERIMETER_STYLE.fillOpacity,
  }),
});

// the export names viewsheds without repeating "camera" on every row
const EXPORT_SHARED_VIEWSHED_LABEL = 'Viewsheds';
const EXPORT_PROVIDER_VIEWSHED_LABELS = Object.freeze({
  [LEGEND_LAYERS.alertWestViewsheds]: 'ALERTWest viewsheds',
  [LEGEND_LAYERS.panoViewsheds]: 'Pano AI viewsheds',
  [LEGEND_LAYERS.enviroVisionViewsheds]: 'EnviroVision viewsheds',
});

// rows drawn in the shared viewshed color get a sample viewshed instead of a flat swatch
const EXPORT_SHARED_COLOR_VIEWSHED_LABELS = new Set([
  EXPORT_SHARED_VIEWSHED_LABEL,
  EXPORT_PROVIDER_VIEWSHED_LABELS[LEGEND_LAYERS.alertWestViewsheds],
]);
const EXPORT_VIEWSHED_ICONS = Object.freeze({
  outdoors: 'img/orange_portland_tower_viewshed.png',
  satellite: 'img/grey_portland_tower_viewshed.png',
});
// rows in a provider's own color get a sample viewshed in that color
const EXPORT_PROVIDER_VIEWSHED_ICONS = Object.freeze({
  [EXPORT_PROVIDER_VIEWSHED_LABELS[LEGEND_LAYERS.panoViewsheds]]: Object.freeze({
    outdoors: 'img/blue_portland_tower_viewshed.png',
    satellite: 'img/light_blue_portland_tower_viewshed.png',
  }),
  [EXPORT_PROVIDER_VIEWSHED_LABELS[LEGEND_LAYERS.enviroVisionViewsheds]]: Object.freeze({
    outdoors: 'img/green_portland_tower_viewshed.png',
    satellite: 'img/light_green_portland_tower_viewshed.png',
  }),
});
// rings match the shared viewshed fill on each basemap
const EXPORT_VIEWSHED_OUTLINES = Object.freeze({
  outdoors: '#F28D05',
  satellite: '#F4F1EA',
});
// rings around dimmed samples fade and grey as much as the dimmed viewshed fill does on the map
const EXPORT_DIMMED_VIEWSHED_ALPHA = 0.4;

// partner logos sit left to right in the bottom-right corner, under the results card
const EXPORT_LOGOS = Object.freeze([
  'img/logos/IGL_MIDDLE_BLACK_150.png',
  'img/logos/ohaz-full-color.png',
]);
const EXPORT_LOGO_HEIGHT = 26;
const EXPORT_LOGO_GAP = 10;
// logos center on the attribution text, whose middle sits about this far above its baseline
const EXPORT_LOGO_TEXT_OFFSET = 4;

// canvas text falls back silently if a web font has not finished loading, and the heading
// font only loads on its own once something on the page uses it
async function loadExportFonts() {
  await Promise.all([
    document.fonts?.load(`600 16px ${EXPORT_HEADING_FONT}`),
    document.fonts?.load(`400 16px ${EXPORT_HEADING_FONT}`),
    document.fonts?.load(`300 16px ${EXPORT_HEADING_FONT}`),
    document.fonts?.ready,
  ]);
}

async function composeExport({ mapCanvas, basemap, mapCrop, legendItems, title, current, chart }) {
  // fail early before creating a blank or misleading preview
  if (!mapCanvas || typeof mapCanvas.toDataURL !== 'function' || mapCanvas.width < 2 || mapCanvas.height < 2) {
    throw new Error('Map canvas unavailable');
  }

  const assets = await loadOverlayAssets(chart);
  const mapImage = await loadImage(mapCanvas.toDataURL('image/png'));

  const source = exportMapSource(mapImage, mapCanvas, mapCrop);
  const { width, height } = exportCanvasSize(source.width, source.height);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  ctx.drawImage(mapImage, source.x, source.y, source.width, source.height, 0, 0, width, height);
  await drawExportOverlays(ctx, width, height, { assets, legendItems, basemap, title, current });
  return canvas.toDataURL('image/png');
}

// the export's size for a map raster of this size: its aspect ratio, at a readable minimum width
function exportCanvasSize(sourceWidth, sourceHeight) {
  const width = Math.max(1000, sourceWidth || 1000);
  const height = Math.round((sourceHeight || 600) * width / (sourceWidth || width));
  return { width, height };
}

// fonts, logos, and the land chart raster that the cards drawn over the map need
async function loadOverlayAssets(chart) {
  await loadExportFonts();
  // a logo that fails to load is left out rather than failing the whole export
  const logos = (await Promise.all(EXPORT_LOGOS.map((src) => loadImage(src).catch(() => null)))).filter(Boolean);
  let chartImage = null;
  if (chart && typeof window.Plotly?.toImage === 'function') {
    try {
      // rasterize Plotly separately so the canvas export does not depend on SVG internals
      // the panel titles the chart in HTML, so the raster needs its own title
      // the export lists the shares beside the chart, so its slices go unlabelled
      const { width: _w, height: _h, ...exportLayout } = chart.layout || {};
      const figure = chart.data ? {
        data: chart.data.map((trace) => ({ ...trace, textposition: 'none' })),
        layout: {
          ...exportLayout,
          margin: { t: 36, r: 4, b: 4, l: 4 },
          title: {
            text: LAND_MIX_TITLE,
            x: 0.5,
            xanchor: 'center',
            font: { color: '#fff', family: '"Clarity City", sans-serif', size: 15 },
          },
        },
      } : chart;
      chartImage = await loadImage(await window.Plotly.toImage(figure, { format: 'png', width: 500, height: 300, scale: 2 }));
    } catch (_) { /* text rows still carry the land shares when rasterization fails */ }
  }
  return { logos, chartImage };
}

// the legend and results cards, attribution, and logos, drawn over a map of this pixel size
// the export draws them over the map; the framing step draws them alone over its window
// returns where the cards landed and the margins kept clear around the map, as shares of the
// export's width and height, so the map can be framed to keep the selection out from under them
async function drawExportOverlays(ctx, width, height, { assets, legendItems, basemap, title, current }) {
  const { logos, chartImage } = assets;

  // map canvas dimensions use device pixels while overlays use CSS pixels
  // 1200 CSS px is the overlay design width; larger map rasters scale the cards up
  const overlayScale = Math.max(1, width / 1200);
  const frameWidth = width / overlayScale;
  const frameHeight = height / overlayScale;

  // resolve legend visuals before layout so loaded icons and labels share one pass
  const legendRows = await preloadLegendVisuals((legendItems || []).filter((row) => row?.label));

  ctx.save();
  ctx.scale(overlayScale, overlayScale);

  // reserve chart space only when Plotly produced a raster image
  const statsContent = exportStatsContent(current);
  const statsLayout = layoutStatsPanel(ctx, {
    width: EXPORT_STATS_WIDTH,
    ...statsContent,
    chartHeight: chartImage ? 200 : 0,
  });

  const legendLayout = layoutLegendPanel({ width: EXPORT_LEGEND_WIDTH, rows: legendRows });
  // a long selection name wraps before it reaches the results card's column
  const titleLayout = layoutTitle(ctx, title, (frameWidth - EXPORT_STATS_WIDTH * EXPORT_CARD_SCALE) / EXPORT_CARD_SCALE - EXPORT_MARGIN * 3);
  // logos are centered on the attribution line, so they reach higher than its text
  const footerHeight = Math.max(18, EXPORT_LOGO_TEXT_OFFSET + EXPORT_LOGO_HEIGHT / 2);
  const stackGap = 12;

  // the cards draw in their own smaller frame; margins and attribution keep the full scale
  const cardFrameWidth = frameWidth / EXPORT_CARD_SCALE;
  const cardMargin = EXPORT_MARGIN / EXPORT_CARD_SCALE;
  const maxPanelBottom = (frameHeight - EXPORT_MARGIN - footerHeight - stackGap) / EXPORT_CARD_SCALE;

  // align both cards to the same bottom edge while keeping each above attribution and the logos
  const statsX = cardFrameWidth - cardMargin - EXPORT_STATS_WIDTH;
  const statsY = Math.max(cardMargin, maxPanelBottom - statsLayout.height);
  const legendX = cardMargin;
  // a tall legend stops below the title card in the top left
  const legendY = Math.max(cardMargin + titleLayout.height + stackGap, maxPanelBottom - legendLayout.height);

  ctx.save();
  ctx.scale(EXPORT_CARD_SCALE, EXPORT_CARD_SCALE);
  drawTitle(ctx, cardMargin, cardMargin, titleLayout);
  drawLegendOverlay(ctx, legendX, legendY, legendLayout);
  drawStatsOverlay(ctx, statsX, statsY, statsLayout, chartImage);
  ctx.restore();
  drawExportAttribution(ctx, frameWidth, frameHeight, basemap);
  drawExportLogos(ctx, frameWidth, frameHeight, logos);
  ctx.restore();

  const cardBox = (x, y, layout) => ({
    left: x * EXPORT_CARD_SCALE / frameWidth,
    top: y * EXPORT_CARD_SCALE / frameHeight,
    right: (x + layout.width) * EXPORT_CARD_SCALE / frameWidth,
    bottom: (y + layout.height) * EXPORT_CARD_SCALE / frameHeight,
  });
  return {
    cards: [
      // the title's box reaches its descenders, which hang below its last baseline
      cardBox(cardMargin, cardMargin, { ...titleLayout, height: titleLayout.height + titleLayout.fontSize * 0.25 }),
      cardBox(legendX, legendY, legendLayout),
      cardBox(statsX, statsY, statsLayout),
    ],
    margins: {
      top: EXPORT_MARGIN / frameHeight,
      right: EXPORT_MARGIN / frameWidth,
      bottom: (EXPORT_MARGIN + footerHeight) / frameHeight,
      left: EXPORT_MARGIN / frameWidth,
    },
  };
}

async function createPdfFromImages(pngDataUrls) {
  // each composed image becomes one landscape letter page, fit inside the page
  const pageWidth = REPORT_PAGE_WIDTH;
  const pageHeight = REPORT_PAGE_HEIGHT;
  const encoder = new TextEncoder();
  const encode = (text) => encoder.encode(text);
  const joinBytes = (parts) => {
    const length = parts.reduce((total, part) => total + part.length, 0);
    const result = new Uint8Array(length);
    let offset = 0;
    for (const part of parts) {
      result.set(part, offset);
      offset += part.length;
    }

    return result;
  };

  // objects 1 and 2 are the catalog and page tree; each page then adds a page, image, and content object
  const pageObjectIds = pngDataUrls.map((_, index) => 3 + index * 3);
  const objects = [
    encode('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n'),
    encode(`2 0 obj\n<< /Type /Pages /Kids [${pageObjectIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pageObjectIds.length} >>\nendobj\n`),
  ];
  for (const [index, pngDataUrl] of pngDataUrls.entries()) {
    const image = await loadImage(pngDataUrl);
    const canvas = document.createElement('canvas');
    canvas.width = image.naturalWidth || image.width;
    canvas.height = image.naturalHeight || image.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('PDF image canvas unavailable');
    ctx.drawImage(image, 0, 0);

    // JPEG is embedded directly in the PDF so no PDF library or extra request is needed
    const jpegData = canvas.toDataURL('image/jpeg', 0.98).split(',')[1];
    const jpegBinary = atob(jpegData);
    const jpegBytes = Uint8Array.from(jpegBinary, (character) => character.charCodeAt(0));
    const scale = Math.min(pageWidth / canvas.width, pageHeight / canvas.height);
    const imageWidth = canvas.width * scale;
    const imageHeight = canvas.height * scale;
    const imageX = (pageWidth - imageWidth) / 2;
    const imageY = (pageHeight - imageHeight) / 2;
    const imageCommand = `q\n${imageWidth.toFixed(3)} 0 0 ${imageHeight.toFixed(3)} ${imageX.toFixed(3)} ${imageY.toFixed(3)} cm\n/Im0 Do\nQ\n`;
    const pageId = pageObjectIds[index];
    objects.push(
      encode(`${pageId} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageWidth} ${pageHeight}] /Resources << /XObject << /Im0 ${pageId + 1} 0 R >> >> /Contents ${pageId + 2} 0 R >>\nendobj\n`),
      joinBytes([
        encode(`${pageId + 1} 0 obj\n<< /Type /XObject /Subtype /Image /Width ${canvas.width} /Height ${canvas.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpegBytes.length} >>\nstream\n`),
        jpegBytes,
        encode('\nendstream\nendobj\n'),
      ]),
      encode(`${pageId + 2} 0 obj\n<< /Length ${encode(imageCommand).length} >>\nstream\n${imageCommand}endstream\nendobj\n`),
    );
  }

  const header = encode('%PDF-1.4\n');
  const offsets = [0];
  let byteOffset = header.length;
  for (const object of objects) {
    offsets.push(byteOffset);
    byteOffset += object.length;
  }

  const xrefOffset = byteOffset;
  const xref = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.slice(1).map((offset) => `${String(offset).padStart(10, '0')} 00000 n `).join('\n')}\ntrailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`;
  return new Blob([header, ...objects, encode(xref)], { type: 'application/pdf' });
}

// summary report pages are landscape letter, laid out in PDF points and rasterized at REPORT_SCALE
const REPORT_PAGE_WIDTH = 792;
const REPORT_PAGE_HEIGHT = 612;
const REPORT_SCALE = 2.5;
const REPORT_MARGIN = 36;
const REPORT_TEXT = '#2f2e2e';
const REPORT_MUTED = '#686868';
const REPORT_RULE = '#d6d6d6';
const REPORT_STRIPE = '#f4f4f4';
const REPORT_ACCENT = '#f8e109';

// covered bars use the shared viewshed orange from the map
const REPORT_COVERAGE_COLOR = '#F28D05';
const REPORT_BAR_TRACK = '#e8e8e8';

// land seen by more than one provider, kept neutral so it reads apart from every provider color
const REPORT_OVERLAP_COLOR = '#6b6b6b';
const REPORT_OVERLAP_LABEL = 'More than one provider';
const REPORT_CARDS_PER_PAGE = 4;
const REPORT_SITE_URL = 'infographicsuo.github.io/OWDCIC-coverage';
const reportDateFormat = new Intl.DateTimeFormat('en-US', { dateStyle: 'long' });

// overview map, a comparison table in list order, the same table from most to least covered,
// then four area cards per page
async function composeSummaryPages({ title, group, total, members, mapImage }) {
  await loadExportFonts();
  const map = await loadImage(mapImage);
  const ranked = rankByCoverage(members);
  const cardPages = [];
  for (let index = 0; index < members.length; index += REPORT_CARDS_PER_PAGE) {
    cardPages.push(members.slice(index, index + REPORT_CARDS_PER_PAGE));
  }

  const bodies = [
    (ctx, top, bottom) => drawReportMap(ctx, map, top, bottom),
    (ctx, top, bottom) => drawReportTable(ctx, {
      heading: `Coverage by ${group.unit}`, group, total, members, top, bottom,
    }),
    (ctx, top, bottom) => drawReportTable(ctx, {
      heading: `${capitalize(group.units)} from most to least covered`, group, total, members: ranked, top, bottom,
    }),
    ...cardPages.map((cards) => (ctx, top, bottom) => drawReportCards(ctx, { cards, top, bottom })),
  ];
  const header = { title, date: reportDateFormat.format(new Date()), pageCount: bodies.length };
  return bodies.map((drawBody, index) => drawReportPage(header, index + 1, drawBody));
}

function drawReportPage({ title, date, pageCount }, pageNumber, drawBody) {
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(REPORT_PAGE_WIDTH * REPORT_SCALE);
  canvas.height = Math.round(REPORT_PAGE_HEIGHT * REPORT_SCALE);
  const ctx = canvas.getContext('2d');
  ctx.scale(REPORT_SCALE, REPORT_SCALE);
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, REPORT_PAGE_WIDTH, REPORT_PAGE_HEIGHT);
  const right = REPORT_PAGE_WIDTH - REPORT_MARGIN;

  ctx.fillStyle = REPORT_TEXT;
  ctx.font = `700 18px ${EXPORT_FONT}`;
  ctx.fillText(`${title}: camera coverage summary`, REPORT_MARGIN, REPORT_MARGIN + 14);
  ctx.fillStyle = REPORT_MUTED;
  ctx.font = `10px ${EXPORT_FONT}`;
  ctx.fillText('Fire Camera Coverage Map, Oregon & Washington', REPORT_MARGIN, REPORT_MARGIN + 31);
  ctx.textAlign = 'right';
  ctx.fillText(date, right, REPORT_MARGIN + 31);
  ctx.textAlign = 'left';
  ctx.fillStyle = REPORT_ACCENT;
  ctx.fillRect(REPORT_MARGIN, REPORT_MARGIN + 40, right - REPORT_MARGIN, 3);

  const footerY = REPORT_PAGE_HEIGHT - REPORT_MARGIN + 16;
  ctx.fillStyle = REPORT_MUTED;
  ctx.font = `8px ${EXPORT_FONT}`;
  ctx.fillText(`UO InfoGraphics Lab | OHAZ | ${REPORT_SITE_URL}`, REPORT_MARGIN, footerY);
  ctx.textAlign = 'right';
  ctx.fillText(`Page ${pageNumber} of ${pageCount}`, right, footerY);
  ctx.textAlign = 'left';

  drawBody(ctx, REPORT_MARGIN + 58, REPORT_PAGE_HEIGHT - REPORT_MARGIN - 4);
  return canvas.toDataURL('image/png');
}

function drawReportMap(ctx, image, top, bottom) {
  // the map export already carries its legend, results card, and attribution
  const boxWidth = REPORT_PAGE_WIDTH - REPORT_MARGIN * 2;
  const boxHeight = bottom - top;
  const scale = Math.min(boxWidth / image.width, boxHeight / image.height);
  const width = image.width * scale;
  const height = image.height * scale;
  const x = REPORT_MARGIN + (boxWidth - width) / 2;
  ctx.drawImage(image, x, top, width, height);
  ctx.strokeStyle = REPORT_RULE;
  ctx.lineWidth = 0.75;
  ctx.strokeRect(x, top, width, height);
}

function drawReportTable(ctx, { heading, group, total, members, top, bottom }) {
  const right = REPORT_PAGE_WIDTH - REPORT_MARGIN;
  const coverage = coverageFor(total);
  const covered = finite(total.cameraViewshedAreaSqKm);
  const area = finite(total.landAreaSqKm);
  ctx.fillStyle = REPORT_TEXT;
  ctx.font = `700 14px ${EXPORT_FONT}`;
  ctx.fillText(heading, REPORT_MARGIN, top + 4);
  ctx.font = `11px ${EXPORT_FONT}`;
  if (coverage != null && covered != null && area != null) {
    ctx.fillText(
      `${totalName(total, group)}: ${formatPercent(coverage)}% covered by fire detection cameras, ${formatSqMiles(covered)} mi² of ${formatSqMiles(area)} mi²`,
      REPORT_MARGIN, top + 22,
    );
  }

  // column positions in points; numbers are right aligned to their column edge
  const columns = {
    name: REPORT_MARGIN + 6,
    bar: 260,
    barWidth: 240,
    covered: 640,
    total: REPORT_PAGE_WIDTH - REPORT_MARGIN - 6,
  };

  // the provider key needs a line of its own above the column headings
  const split = [total, ...members].some(hasProviderCoverage);
  if (split) drawProviderKey(ctx, REPORT_MARGIN, top + 40);
  const headerY = top + (split ? 62 : 50);
  const rows = [...members, { ...total, name: totalName(total, group) }];
  const rowHeight = Math.min(28, (bottom - headerY - 8) / rows.length);

  ctx.fillStyle = REPORT_MUTED;
  ctx.font = `700 9px ${EXPORT_FONT}`;
  ctx.fillText(capitalize(group.unit), columns.name, headerY);
  ctx.fillText('Camera coverage', columns.bar, headerY);
  ctx.textAlign = 'right';
  ctx.fillText('Covered (mi²)', columns.covered, headerY);
  ctx.fillText('Total (mi²)', columns.total, headerY);
  ctx.textAlign = 'left';
  ctx.strokeStyle = REPORT_TEXT;
  ctx.lineWidth = 0.75;
  ctx.beginPath();
  ctx.moveTo(REPORT_MARGIN, headerY + 7);
  ctx.lineTo(right, headerY + 7);
  ctx.stroke();

  rows.forEach((row, index) => {
    const isTotal = index === rows.length - 1;
    const rowTop = headerY + 8 + index * rowHeight;
    const textY = rowTop + rowHeight / 2 + 3.5;
    if (isTotal) {
      ctx.strokeStyle = REPORT_TEXT;
      ctx.beginPath();
      ctx.moveTo(REPORT_MARGIN, rowTop);
      ctx.lineTo(right, rowTop);
      ctx.stroke();
    } else if (index % 2 === 1) {
      ctx.fillStyle = REPORT_STRIPE;
      ctx.fillRect(REPORT_MARGIN, rowTop, right - REPORT_MARGIN, rowHeight);
    }

    const rowCoverage = coverageFor(row);
    const rowCovered = finite(row.cameraViewshedAreaSqKm);
    const rowArea = finite(row.landAreaSqKm);
    const weight = isTotal ? '700 ' : '';
    ctx.fillStyle = REPORT_TEXT;
    ctx.font = `${weight}10px ${EXPORT_FONT}`;

    // a name too long for its column, like a forest's state portion, wraps onto a second line
    const nameLines = splitToWidth(ctx, row.name || row.label || '', columns.bar - columns.name - 8);
    if (nameLines.length > 1) {
      ctx.font = `${weight}${rowHeight < 24 ? 9 : 10}px ${EXPORT_FONT}`;
      nameLines.forEach((line, lineIndex) => ctx.fillText(line, columns.name, textY + (lineIndex - 0.5) * 11));
      ctx.font = `${weight}10px ${EXPORT_FONT}`;
    } else {
      ctx.fillText(nameLines[0], columns.name, textY);
    }
    drawCoverageBar(ctx, columns.bar, rowTop + rowHeight / 2 - 4, columns.barWidth, 8, rowCoverage, coverageSegments(row));
    ctx.fillStyle = REPORT_TEXT;
    ctx.fillText(rowCoverage == null ? 'n/a' : `${formatPercent(rowCoverage)}%`, columns.bar + columns.barWidth + 8, textY);
    ctx.textAlign = 'right';
    ctx.fillText(rowCovered == null ? '' : formatSqMiles(rowCovered), columns.covered, textY);
    ctx.fillText(rowArea == null ? '' : formatSqMiles(rowArea), columns.total, textY);
    ctx.textAlign = 'left';
  });
}

// the selected option names the total, e.g. Oregon National Forests rather than every forest
function totalName(total, group) {
  return total.name || total.label || `All ${group.units}`;
}

function drawReportCards(ctx, { cards, top, bottom }) {
  const gap = 16;

  // the notes under the cards explain the coverage and land status figures they show
  const split = cards.some(hasProviderCoverage);
  const notesHeight = split ? 44 : 28;
  const width = (REPORT_PAGE_WIDTH - REPORT_MARGIN * 2 - gap) / 2;
  const height = (bottom - top - gap - notesHeight) / 2;
  cards.forEach((properties, index) => {
    const x = REPORT_MARGIN + (index % 2) * (width + gap);
    const y = top + Math.floor(index / 2) * (height + gap);
    drawReportCard(ctx, x, y, width, height, properties);
  });

  ctx.fillStyle = REPORT_MUTED;
  ctx.font = `8px ${EXPORT_FONT}`;
  ctx.fillText(
    'Covered area is land inside at least one fire detection camera viewshed. Land status shares are of the covered area,',
    REPORT_MARGIN, bottom - 12,
  );

  ctx.fillText('from mapped ownership parcels; unclassified includes unmapped private land. Shares under 1% are not shown.', REPORT_MARGIN, bottom - 2);
  if (split) drawProviderKey(ctx, REPORT_MARGIN, bottom - 28);
}

function drawReportCard(ctx, x, y, width, height, properties) {
  const pad = 14;
  const coverage = coverageFor(properties);
  const covered = finite(properties.cameraViewshedAreaSqKm);
  const area = finite(properties.landAreaSqKm);
  ctx.strokeStyle = REPORT_RULE;
  ctx.lineWidth = 0.75;
  strokeRoundedRect(ctx, x, y, width, height, 6);

  ctx.fillStyle = REPORT_TEXT;
  const name = properties.name || properties.label || '';
  ctx.font = `700 ${fitFontSize(ctx, name, width - pad * 2, 13, 9, '700')}px ${EXPORT_FONT}`;
  ctx.fillText(name, x + pad, y + 24);
  ctx.font = `600 11px ${EXPORT_FONT}`;
  ctx.fillText(coverage == null ? 'Coverage unavailable' : `${formatPercent(coverage)}% covered by fire detection cameras`, x + pad, y + 44);
  drawCoverageBar(ctx, x + pad, y + 51, width - pad * 2, 8, coverage, coverageSegments(properties));
  if (covered != null && area != null) {
    ctx.fillStyle = REPORT_MUTED;
    ctx.font = `10px ${EXPORT_FONT}`;
    ctx.fillText(`${formatSqMiles(covered)} mi² covered of ${formatSqMiles(area)} mi² total`, x + pad, y + 76);
  }

  const landMix = usableLandMix(properties.landMix);
  if (!landMix.length) return;
  ctx.fillStyle = REPORT_TEXT;
  ctx.font = `700 10px ${EXPORT_FONT}`;
  ctx.fillText(LAND_MIX_TITLE, x + pad, y + 100);
  const radius = Math.min(52, (height - 116) / 2);
  drawLandMixDonut(ctx, x + pad + radius, y + 110 + radius, radius, landMix);
  const rowsX = x + pad + radius * 2 + 20;
  const rowStep = 14;
  const maxRows = Math.floor((height - 118) / rowStep);
  landMix.slice(0, maxRows).forEach((item, index) => {
    const label = landMixLabel(item);
    const rowY = y + 124 + index * rowStep;
    ctx.fillStyle = landMixColor(label, index);
    ctx.fillRect(rowsX, rowY - 8, 9, 9);
    ctx.fillStyle = REPORT_TEXT;
    ctx.font = `10px ${EXPORT_FONT}`;
    ctx.fillText(`${formatPercent(item.percentage)}% ${label}`, rowsX + 15, rowY);
  });
}

// the text as one line, or split at the last space that lets the first line fit
function splitToWidth(ctx, text, maxWidth) {
  if (ctx.measureText(text).width <= maxWidth) return [text];
  const words = text.split(' ');
  for (let count = words.length - 1; count > 0; count -= 1) {
    const first = words.slice(0, count).join(' ');
    if (ctx.measureText(first).width <= maxWidth) return [first, words.slice(count).join(' ')];
  }
  return [text];
}

// the text split into lines no wider than maxWidth in ctx's current font, breaking between words
function wrapToWidth(ctx, text, maxWidth) {
  const lines = [];
  for (const word of String(text).split(/\s+/).filter(Boolean)) {
    const line = lines.length ? `${lines[lines.length - 1]} ${word}` : word;
    if (lines.length && ctx.measureText(line).width <= maxWidth) lines[lines.length - 1] = line;
    else lines.push(word);
  }
  return lines;
}

// a results line's words, with its figures (areas like "1,122 mi²" and the camera total) bold
// a figure's own spaces don't break, so its number and unit stay on one line, and punctuation
// right after it stays attached, as in "18 cameras:"
const EXPORT_FIGURE_PATTERN = /(?:\d[\d,.]*\s*mi²|^\d[\d,]*\s+cameras?\b)[:;,.]?/g;

function figureWords(text) {
  const words = [];
  const pushWords = (part, bold) => {
    for (const word of part.split(/\s+/).filter(Boolean)) words.push({ text: word, bold });
  };
  let last = 0;
  for (const match of String(text).matchAll(EXPORT_FIGURE_PATTERN)) {
    pushWords(text.slice(last, match.index), false);
    words.push({ text: match[0].replace(/\s+/g, '\u00a0'), bold: true });
    last = match.index + match[0].length;
  }
  pushWords(text.slice(last), false);
  return words;
}

function wordFont(word, size) {
  return `${word.bold ? '600 ' : ''}${size}px ${EXPORT_FONT}`;
}

function wordsWidth(ctx, words, size) {
  ctx.font = `${size}px ${EXPORT_FONT}`;
  const space = ctx.measureText(' ').width;
  return words.reduce((width, word, index) => {
    ctx.font = wordFont(word, size);
    return width + (index ? space : 0) + ctx.measureText(word.text).width;
  }, 0);
}

// lines of words no wider than maxWidth, breaking between words
function wrapWordsToWidth(ctx, words, maxWidth, size) {
  const lines = [];
  for (const word of words) {
    const line = lines[lines.length - 1];
    if (line && wordsWidth(ctx, [...line, word], size) <= maxWidth) line.push(word);
    else lines.push([word]);
  }
  return lines;
}

// draws a line of words from x along the baseline at y, each in its own weight
function drawWords(ctx, words, x, y, size) {
  ctx.font = `${size}px ${EXPORT_FONT}`;
  const space = ctx.measureText(' ').width;
  let cursor = x;
  for (const word of words) {
    ctx.font = wordFont(word, size);
    ctx.fillText(word.text, cursor, y);
    cursor += ctx.measureText(word.text).width + space;
  }
  ctx.font = `${size}px ${EXPORT_FONT}`;
}

// the largest font size from size down to minSize that fits the text in maxWidth
function fitFontSize(ctx, text, maxWidth, size, minSize, weight = '', font = EXPORT_FONT) {
  let fitted = size;
  ctx.font = `${weight} ${fitted}px ${font}`;
  while (fitted > minSize && ctx.measureText(text).width > maxWidth) {
    fitted -= 0.5;
    ctx.font = `${weight} ${fitted}px ${font}`;
  }
  return fitted;
}

// one bar for total coverage; with a provider split it is cut into each provider's segment
function drawCoverageBar(ctx, x, y, width, height, coverage, segments = null) {
  ctx.fillStyle = REPORT_BAR_TRACK;
  ctx.fillRect(x, y, width, height);
  if (coverage == null) return;
  const parts = segments || [{ color: REPORT_COVERAGE_COLOR, value: coverage }];
  let start = 0;
  for (const { color, value } of parts) {
    // clamp so rounding in the source shares never runs past the track
    const end = Math.min(100, start + Math.max(0, value));
    ctx.fillStyle = color;
    ctx.fillRect(x + width * start / 100, y, width * (end - start) / 100, height);
    start = end;
  }
}

function drawProviderKey(ctx, x, y) {
  const items = [
    ...COVERAGE_PROVIDERS.map(({ label, color }) => ({ label: `${label} only`, color })),
    { label: REPORT_OVERLAP_LABEL, color: REPORT_OVERLAP_COLOR },
  ];
  ctx.font = `9px ${EXPORT_FONT}`;
  ctx.fillStyle = REPORT_MUTED;
  ctx.fillText('Coverage seen by:', x, y);
  let cursor = x + ctx.measureText('Coverage seen by:').width + 10;
  for (const { label, color } of items) {
    ctx.fillStyle = color;
    ctx.fillRect(cursor, y - 7, 8, 8);
    ctx.fillStyle = REPORT_TEXT;
    ctx.fillText(label, cursor + 12, y);
    cursor += 12 + ctx.measureText(label).width + 14;
  }
}

function drawLandMixDonut(ctx, cx, cy, radius, landMix) {
  // shares are normalized like the Plotly donut, which also drops entries under 1%
  const sum = landMix.reduce((total, item) => total + finite(item.percentage), 0);
  if (!(sum > 0)) return;
  let angle = -Math.PI / 2;
  landMix.forEach((item, index) => {
    const sweep = finite(item.percentage) / sum * Math.PI * 2;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.arc(cx, cy, radius, angle, angle + sweep);
    ctx.closePath();
    ctx.fillStyle = landMixColor(landMixLabel(item), index);
    ctx.fill();
    angle += sweep;
  });

  ctx.beginPath();
  ctx.arc(cx, cy, radius * 0.6, 0, Math.PI * 2);
  ctx.fillStyle = '#fff';
  ctx.fill();
}

// most covered first; areas without coverage keep their list order at the end
function rankByCoverage(members) {
  const covered = members.filter((properties) => coverageFor(properties) != null)
    .sort((a, b) => coverageFor(b) - coverageFor(a));
  return [...covered, ...members.filter((properties) => coverageFor(properties) == null)];
}

function hasProviderCoverage(properties) {
  return Array.isArray(properties?.providerCoverage) && properties.providerCoverage.length > 0;
}

// one provider's coverage of an area, or null when the area has no split for it
function providerCoverageFor(properties, key) {
  const item = hasProviderCoverage(properties)
    ? properties.providerCoverage.find((entry) => entry?.provider === key)
    : null;
  if (!item) return null;
  return {
    coverage: finite(item.cameraViewshedCoveragePct),
    covered: finite(item.cameraViewshedAreaSqKm),
    exclusive: finite(item.exclusiveCoveragePct),
    exclusiveCovered: finite(item.exclusiveAreaSqKm),
  };
}

// what is left of the total once each provider's own share is taken out is seen by more than one provider
function overlapCoverage(properties) {
  const coverage = coverageFor(properties);
  const covered = finite(properties.cameraViewshedAreaSqKm);
  const shares = COVERAGE_PROVIDERS.map(({ key }) => providerCoverageFor(properties, key));
  if (!hasProviderCoverage(properties) || shares.some((share) => share?.exclusive == null)) return null;
  const sum = (field) => shares.reduce((total, share) => total + (share[field] ?? 0), 0);
  return {
    coverage: coverage == null ? null : Math.max(0, coverage - sum('exclusive')),
    covered: covered == null ? null : Math.max(0, covered - sum('exclusiveCovered')),
  };
}

// bar segments in key order: each provider alone, then land several providers see
function coverageSegments(properties) {
  const overlap = overlapCoverage(properties);
  if (overlap?.coverage == null) return null;
  return [
    ...COVERAGE_PROVIDERS.map(({ key, color }) => ({ color, value: providerCoverageFor(properties, key).exclusive })),
    { color: REPORT_OVERLAP_COLOR, value: overlap.coverage },
  ];
}

// one row per member area and a final row for the combined option, with unrounded source values
function summaryCsv(selection, members) {
  const group = SUMMARY_REPORT_GROUPS[selection.type];
  const rows = [...members.map((feature) => feature.properties || {}), selection.properties];
  const present = new Set(rows.flatMap((row) => (Array.isArray(row.landMix) ? row.landMix : []).map((item) => item.label)));

  // named categories keep the panel's order, and any new source labels follow
  const labels = [
    ...Object.keys(LAND_MIX_COLORS).filter((label) => present.has(label)),
    ...[...present].filter((label) => label && !(label in LAND_MIX_COLORS)),
  ];
  const header = [
    capitalize(group.unit), 'Coverage (%)', 'Covered area (sq mi)', 'Total area (sq mi)',
    'Covered area (sq km)', 'Total area (sq km)',
    ...COVERAGE_PROVIDERS.flatMap(({ label }) => [
      `${label} coverage (%)`, `${label} covered area (sq mi)`, `${label} only (%)`, `${label} only (sq mi)`,
    ]),
    `${REPORT_OVERLAP_LABEL} (%)`, `${REPORT_OVERLAP_LABEL} (sq mi)`,
    // land shares measure the covered area, not the whole area
    ...labels.flatMap((label) => [`${label} (% of covered)`, `${label} covered (sq mi)`]),
  ];
  const lines = rows.map((row) => {
    const mix = new Map((Array.isArray(row.landMix) ? row.landMix : []).map((item) => [item.label, item]));
    const covered = finite(row.cameraViewshedAreaSqKm);
    const area = finite(row.landAreaSqKm);
    const overlap = overlapCoverage(row);
    return [
      row.name || row.label || '',
      csvNumber(coverageFor(row)),
      csvNumber(sqMiles(covered)),
      csvNumber(sqMiles(area)),
      csvNumber(covered),
      csvNumber(area),
      ...COVERAGE_PROVIDERS.flatMap(({ key }) => {
        // an area without a provider split stays blank rather than 0
        const split = providerCoverageFor(row, key);
        return [
          csvNumber(split?.coverage), csvNumber(sqMiles(split?.covered)),
          csvNumber(split?.exclusive), csvNumber(sqMiles(split?.exclusiveCovered)),
        ];
      }),
      csvNumber(overlap?.coverage), csvNumber(sqMiles(overlap?.covered)),
      ...labels.flatMap((label) => {
        const item = mix.get(label);
        const share = finite(item?.areaSqKm);

        // a category missing from an area's mix is none of its land, not unknown
        return [csvNumber(finite(item?.percentage) ?? 0), csvNumber(sqMiles(share) ?? 0)];
      }),
    ];
  });

  return [header, ...lines].map((line) => line.map(csvCell).join(',')).join('\r\n');
}

function sqMiles(sqKm) {
  return sqKm == null ? null : sqKm * SQMI_PER_SQKM;
}

function csvNumber(value) {
  return value == null ? '' : String(Math.round(value * 100) / 100);
}

function csvCell(value) {
  const text = String(value ?? '');
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function capitalize(value) {
  return value ? value[0].toUpperCase() + value.slice(1) : '';
}

// the part of the map raster the user framed, or all of it when the export was not framed
function exportMapSource(image, mapCanvas, crop) {
  const full = { x: 0, y: 0, width: image.width, height: image.height };
  if (!crop || !(crop.width > 0) || !(crop.height > 0)) return full;

  // the frame is measured in CSS pixels, the raster in device pixels
  const scaleX = image.width / (mapCanvas.clientWidth || image.width);
  const scaleY = image.height / (mapCanvas.clientHeight || image.height);
  const x = Math.max(0, Math.round(crop.x * scaleX));
  const y = Math.max(0, Math.round(crop.y * scaleY));
  const width = Math.min(image.width - x, Math.round(crop.width * scaleX));
  const height = Math.min(image.height - y, Math.round(crop.height * scaleY));
  return width > 1 && height > 1 ? { x, y, width, height } : full;
}

function layoutTitle(ctx, name, maxWidth) {
  const fontSize = 40;
  const lineHeight = Math.round(fontSize * 1.15);
  const text = [name?.trim(), EXPORT_TITLE].filter(Boolean).join(' ');
  ctx.save();
  ctx.font = `400 ${fontSize}px ${EXPORT_HEADING_FONT}`;
  const lines = [];
  for (const word of text.split(/\s+/)) {
    const line = lines.length ? `${lines[lines.length - 1]} ${word}` : word;
    if (lines.length && ctx.measureText(line).width <= maxWidth) lines[lines.length - 1] = line;
    else lines.push(word);
  }
  // capital height places the text so its top sits on the card margin
  const capHeight = ctx.measureText('H').actualBoundingBoxAscent || fontSize * 0.72;
  const width = Math.max(0, ...lines.map((line) => ctx.measureText(line).width));
  ctx.restore();
  return { height: capHeight + (lines.length - 1) * lineHeight, width, capHeight, fontSize, lineHeight, lines };
}

// the title sits straight on the map, with a dark halo so it reads over any basemap
function drawTitle(ctx, x, y, layout) {
  ctx.save();
  ctx.font = `400 ${layout.fontSize}px ${EXPORT_HEADING_FONT}`;
  ctx.lineJoin = 'round';
  ctx.lineWidth = 5;
  ctx.strokeStyle = 'rgba(0, 0, 0, 0.75)';
  ctx.shadowColor = 'rgba(0, 0, 0, 0.6)';
  ctx.shadowBlur = 8;
  ctx.fillStyle = '#fff';
  layout.lines.forEach((line, index) => {
    const baseline = y + layout.capHeight + index * layout.lineHeight;
    ctx.strokeText(line, x, baseline);
    ctx.fillText(line, x, baseline);
  });
  ctx.restore();
}

function layoutLegendPanel({ width, rows }) {
  const padX = 16;
  const padY = 14;
  const padBottom = 13;
  const rowHeight = 26;
  const labelLines = rows.map((row) => wrapExportLines([row.label], EXPORT_LEGEND_LABEL_CHARS));
  const extraLines = labelLines.reduce((total, lines) => total + lines.length - 1, 0);

  // leave room for the empty-legend fallback label
  const contentHeight = Math.max(rows.length, 1) * rowHeight + extraLines * EXPORT_LEGEND_LINE_HEIGHT;
  return {
    width,
    height: padY + contentHeight + padBottom,
    padX,
    padY,
    rowHeight,
    textOffset: EXPORT_LEGEND_TEXT_OFFSET,
    rows,
    labelLines,
  };
}

function exportStatsContent(current) {
  const lines = exportSummary(current);
  return {
    leadLine: lines[0] || '',
    bodyLines: lines.slice(1),
    landMixRows: exportLandMixRows(current),
  };
}

// the selection's name is in the map's title, so the card opens with its coverage line; its text
// runs larger than the legend's so the numbers read at a glance, wrapped on measured widths
function layoutStatsPanel(ctx, { width, leadLine: lead, bodyLines: body, landMixRows, chartHeight }) {
  const padX = 18;
  const padY = 18;
  const leadSize = 24;
  const bodySize = 21;
  const lineGap = 5;
  const swatchSize = 16;
  const textWidth = width - padX * 2;

  ctx.save();
  ctx.font = `600 ${leadSize}px ${EXPORT_FONT}`;
  const leadLines = lead ? wrapToWidth(ctx, lead, textWidth) : [];
  ctx.font = `${bodySize}px ${EXPORT_FONT}`;
  const bodyLines = body.flatMap((line) => wrapWordsToWidth(ctx, figureWords(line), textWidth, bodySize));
  // land labels sit beside their swatch, so they wrap in the narrower column
  const landLines = landMixRows.map((row) =>
    wrapToWidth(ctx, `${formatPercent(row.percentage)}% ${row.label}`, textWidth - swatchSize - 8));
  ctx.restore();

  // compute card height from the exact rows the draw pass will paint
  let contentHeight = padY + 4;
  contentHeight += leadLines.length * (leadSize + lineGap);
  if (leadLines.length) contentHeight += 2;
  contentHeight += bodyLines.length * (bodySize + lineGap);
  if (chartHeight) contentHeight += chartHeight + 12;
  if (landLines.length) {
    contentHeight += 12 + landLines.reduce((height, lines) =>
      height + lines.length * (bodySize + 6), 0);
  }

  contentHeight += padY;
  return {
    width,
    height: contentHeight,
    padX,
    padY,
    leadLines,
    bodyLines,
    swatchSize,
    lineGap,
    landMixRows,
    landLines,
    chartHeight,
    leadSize,
    bodySize,
  };
}

function drawLegendOverlay(ctx, x, y, layout) {
  drawFloatingPanel(ctx, x, y, layout.width, layout.height, {
    fill: EXPORT_PANEL_FILL,
    border: '#555',
    radius: 12,
    shadow: true,
  });

  // each row adds rowHeight first, so this places the first baseline near the top padding
  let textY = y + layout.padY - 8;
  ctx.font = `15px ${EXPORT_FONT}`;
  ctx.fillStyle = '#f0f0f0';
  if (!layout.rows.length) {
    ctx.fillStyle = '#c8c8c8';
    ctx.fillText('No visible layers', x + layout.padX, textY + layout.rowHeight);
    return;
  }

  // text is drawn from its baseline, so capital height locates the middle of a line
  const capHeight = ctx.measureText('H').actualBoundingBoxAscent || 11;

  // draw each visible layer with the same visual parsed from the map legend
  layout.rows.forEach((row, index) => {
    textY += layout.rowHeight;
    const swatchX = x + layout.padX;

    // the swatch centers on the whole label, including wrapped lines
    const lineCount = layout.labelLines[index].length;
    const labelMiddle = textY + (lineCount - 1) * EXPORT_LEGEND_LINE_HEIGHT / 2 - capHeight / 2;
    const swatchY = labelMiddle - EXPORT_LEGEND_SWATCH_SIZE / 2;
    drawLegendVisual(ctx, row.visual, swatchX, swatchY);
    ctx.fillStyle = '#f0f0f0';
    layout.labelLines[index].forEach((line, lineIndex) => {
      if (lineIndex) textY += EXPORT_LEGEND_LINE_HEIGHT;
      ctx.fillText(line, x + layout.padX + layout.textOffset, textY);
    });
  });
}

function drawLegendVisual(ctx, visual, x, y) {
  // visuals are normalized during DOM parsing or label fallback resolution
  if (!visual) return;
  switch (visual.type) {
    case 'swatch':
      drawExportLegendSwatch(ctx, visual, x, y);
      break;
    case 'icon':
      drawExportLegendIcon(ctx, visual, x, y);
      break;
    case 'markers':
      drawExportLegendMarkers(ctx, visual, x, y);
      break;
    case 'group':
      drawExportLegendGroup(ctx, visual, x, y);
      break;
    default:
      break;
  }
}

function drawExportLegendIcon(ctx, { image, size = EXPORT_LEGEND_SWATCH_SIZE, outline, outlineAlpha = 1 }, x, y) {
  if (!image) return;

  // larger icons grow evenly around the normal slot so centering holds
  const inset = (EXPORT_LEGEND_SWATCH_SIZE - size) / 2;

  // large raster icons such as the viewshed samples blur with the default low-quality scaling
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(image, x + inset, y + inset, size, size);
  if (!outline) return;

  // round outline follows the circular sample viewshed
  ctx.save();
  ctx.globalAlpha = outlineAlpha;
  ctx.strokeStyle = outline;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.arc(x + EXPORT_LEGEND_SWATCH_SIZE / 2, y + EXPORT_LEGEND_SWATCH_SIZE / 2, size / 2 - 0.5, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();
}

function drawExportLegendSwatch(ctx, { style, color, split, lineWidth = 3, fillColor, fillOpacity = 0.24 }, x, y) {
  const size = EXPORT_LEGEND_SWATCH_SIZE;
  if (split) {
    // the second color is the same symbol clipped to the lower-right half
    drawExportLegendSwatch(ctx, { style, color }, x, y);
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(x + size + 2, y - 2);
    ctx.lineTo(x + size + 2, y + size + 2);
    ctx.lineTo(x - 2, y + size + 2);
    ctx.closePath();
    ctx.clip();
    drawExportLegendSwatch(ctx, { style, color: split }, x, y);
    ctx.restore();
    return;
  }

  if (style === 'burn-probability') {
    // the map ramp runs from lower to higher burn probability
    const gradient = ctx.createLinearGradient(x, y, x + size, y);
    gradient.addColorStop(0, '#f2774f');
    gradient.addColorStop(1, '#b83745');
    ctx.fillStyle = gradient;
    ctx.fillRect(x, y, size, size);
    return;
  }

  if (style === 'circle') {
    // two strokes preserve the white edge and subtle dark halo used on the map
    const radius = 5.5;
    const centerX = x + size / 2;
    const centerY = y + size / 2;
    ctx.fillStyle = color || '#777';
    ctx.beginPath();
    ctx.arc(centerX, centerY, radius, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#fff';
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.strokeStyle = 'rgba(31, 41, 51, 0.28)';
    ctx.lineWidth = 1;
    ctx.stroke();
    return;
  }

  if (style === 'fill') {
    ctx.fillStyle = color || '#777';
    ctx.fillRect(x, y, size, size);
    return;
  }

  if (style === 'line') {
    // linear features read as a stroke across the middle of the swatch slot
    ctx.strokeStyle = color || '#777';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(x, y + size / 2);
    ctx.lineTo(x + size, y + size / 2);
    ctx.stroke();
    return;
  }

  if (style === 'border') {
    // an area is drawn as an outline with no fill: thick for the selection, thin for the others
    ctx.strokeStyle = color || '#777';
    ctx.lineWidth = lineWidth;
    ctx.strokeRect(x + lineWidth / 2, y + lineWidth / 2, size - lineWidth, size - lineWidth);
    return;
  }

  // an outline fills with its own color unless the layer fills with another
  ctx.fillStyle = colorToRgba(fillColor || color || '#777', fillOpacity);
  ctx.fillRect(x, y, size, size);
  ctx.strokeStyle = color || '#777';
  ctx.lineWidth = 2;
  ctx.strokeRect(x + 1, y + 1, size - 2, size - 2);
}

function drawExportLegendMarkers(ctx, { color, shapes }, x, y) {
  const markerColor = color || '#777';
  const drawShapes = Array.isArray(shapes) && shapes.length ? shapes : ['triangle', 'circle'];
  const slotWidth = EXPORT_LEGEND_SWATCH_SIZE / drawShapes.length;

  // split the swatch evenly so mixed camera symbols remain distinct
  drawShapes.forEach((shape, index) => {
    const slotX = x + index * slotWidth + (slotWidth - 7) / 2;
    const slotY = y + (EXPORT_LEGEND_SWATCH_SIZE - 7) / 2;
    if (shape === 'circle') {
      ctx.fillStyle = markerColor;
      ctx.beginPath();
      ctx.arc(slotX + 3.5, slotY + 3.5, 3.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = colorToRgba(markerColor, 0.45);
      ctx.lineWidth = 1;
      ctx.stroke();
      return;
    }

    ctx.fillStyle = markerColor;
    ctx.beginPath();
    ctx.moveTo(slotX + 3.5, slotY);
    ctx.lineTo(slotX + 7, slotY + 7);
    ctx.lineTo(slotX, slotY + 7);
    ctx.closePath();
    ctx.fill();
  });
}

function drawExportLegendGroup(ctx, { colors }, x, y) {
  // grouped cameras use up to four dots like the compact map symbol
  const palette = (colors || []).slice(0, 4);
  if (!palette.length) return;
  const cell = 6;
  const gap = 1;

  // use a two-column grid like the grouped marker displayed in the map legend
  palette.forEach((color, index) => {
    const col = index % 2;
    const row = Math.floor(index / 2);
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(
      x + col * (cell + gap) + cell / 2,
      y + row * (cell + gap) + cell / 2,
      cell / 2,
      0,
      Math.PI * 2,
    );

    ctx.fill();
  });
}

function drawStatsOverlay(ctx, x, y, layout, chartImage) {
  drawFloatingPanel(ctx, x, y, layout.width, layout.height, {
    fill: EXPORT_PANEL_FILL,
    border: '#444',
    radius: 12,
    shadow: true,
  });

  let textY = y + layout.padY + layout.leadSize;
  ctx.fillStyle = '#fff';
  ctx.font = `600 ${layout.leadSize}px ${EXPORT_FONT}`;
  layout.leadLines.forEach((line) => {
    ctx.fillText(line, x + layout.padX, textY);
    textY += layout.leadSize + layout.lineGap;
  });
  if (layout.leadLines.length) textY += 2;

  ctx.font = `${layout.bodySize}px ${EXPORT_FONT}`;
  ctx.fillStyle = '#e8e8e8';
  layout.bodyLines.forEach((line) => {
    drawWords(ctx, line, x + layout.padX, textY, layout.bodySize);
    textY += layout.bodySize + layout.lineGap;
  });

  if (layout.chartHeight && chartImage) {
    // chart sits between the coverage summary and mapped land rows
    textY += 8;
    const chartX = x + layout.padX;
    const chartW = layout.width - layout.padX * 2;
    ctx.drawImage(chartImage, chartX, textY, chartW, layout.chartHeight);
    textY += layout.chartHeight + 8;
  }

  if (layout.landLines.length) {
    // separate mapped ownership shares from the coverage summary above
    ctx.strokeStyle = '#444';
    ctx.beginPath();
    ctx.moveTo(x + layout.padX, textY);
    ctx.lineTo(x + layout.width - layout.padX, textY);
    ctx.stroke();
    textY += 14;
    layout.landMixRows.forEach((row, index) => {
      const swatchX = x + layout.padX;
      const swatchY = textY - layout.swatchSize + 1;
      ctx.fillStyle = landMixColor(row.label, index);
      ctx.fillRect(swatchX, swatchY, layout.swatchSize, layout.swatchSize);
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.25)';
      ctx.strokeRect(swatchX, swatchY, layout.swatchSize, layout.swatchSize);
      ctx.fillStyle = '#fff';
      ctx.font = `${layout.bodySize}px ${EXPORT_FONT}`;
      layout.landLines[index].forEach((line) => {
        ctx.fillText(line, swatchX + layout.swatchSize + 8, textY);
        textY += layout.bodySize + 6;
      });
    });
  }
}

function drawExportAttribution(ctx, width, height, basemap) {
  const attribution = basemap === 'satellite' ? SATELLITE_MAP_ATTRIBUTION : MAP_ATTRIBUTION;

  // dark stroke keeps the small attribution readable over light map tiles
  ctx.font = `11px ${EXPORT_FONT}`;
  ctx.fillStyle = 'rgba(255, 255, 255, 0.92)';
  ctx.strokeStyle = 'rgba(0, 0, 0, 0.55)';
  ctx.lineWidth = 3;
  ctx.lineJoin = 'round';
  ctx.strokeText(attribution, EXPORT_MARGIN, height - EXPORT_MARGIN);
  ctx.fillText(attribution, EXPORT_MARGIN, height - EXPORT_MARGIN);
}

// placed from the right edge inward, each at a shared height with its own aspect ratio
function drawExportLogos(ctx, width, height, logos) {
  const y = height - EXPORT_MARGIN - EXPORT_LOGO_TEXT_OFFSET - EXPORT_LOGO_HEIGHT / 2;
  let x = width - EXPORT_MARGIN;
  if (!logos.length) return;

  const groupWidth = logos.reduce((sum, logo) => sum + EXPORT_LOGO_HEIGHT * logo.width / logo.height, 0)
    + EXPORT_LOGO_GAP * (logos.length - 1);
  const pad = 16;

  ctx.save();
  // a faint white pad behind the logo group keeps dark marks legible over satellite imagery
  ctx.save();
  ctx.filter = 'blur(10px)';
  fillRoundedRect(ctx, x - groupWidth - pad, y - pad / 2, groupWidth + pad * 2, EXPORT_LOGO_HEIGHT + pad,
    (EXPORT_LOGO_HEIGHT + pad) / 2, 'rgba(255, 255, 255, 0.38)');
  ctx.restore();

  // large source files shrink with jagged edges at the default quality
  ctx.imageSmoothingQuality = 'high';
  // a light glow on each mark's edges separates it from busy terrain
  ctx.filter = 'drop-shadow(0px 0px 4px rgba(255, 255, 255, 0.45))';
  for (const logo of [...logos].reverse()) {
    const logoWidth = EXPORT_LOGO_HEIGHT * logo.width / logo.height;
    x -= logoWidth;
    ctx.drawImage(logo, x, y, logoWidth, EXPORT_LOGO_HEIGHT);
    x -= EXPORT_LOGO_GAP;
  }
  ctx.restore();
}

function drawFloatingPanel(ctx, x, y, width, height, { fill, border, radius, shadow }) {
  ctx.save();
  if (shadow) {
    ctx.shadowColor = 'rgba(0, 0, 0, 0.28)';
    ctx.shadowBlur = 10;
    ctx.shadowOffsetY = 2;
  }

  fillRoundedRect(ctx, x, y, width, height, radius, fill);
  ctx.restore();
  if (border) {
    ctx.strokeStyle = border;
    ctx.lineWidth = 1;
    strokeRoundedRect(ctx, x, y, width, height, radius);
  }
}

function fillRoundedRect(ctx, x, y, width, height, radius, fill) {
  ctx.beginPath();
  traceRoundedRect(ctx, x, y, width, height, radius);
  ctx.fillStyle = fill;
  ctx.fill();
}

function strokeRoundedRect(ctx, x, y, width, height, radius) {
  ctx.beginPath();
  traceRoundedRect(ctx, x, y, width, height, radius);
  ctx.stroke();
}

function traceRoundedRect(ctx, x, y, width, height, radius) {
  // clamp radius so small panels cannot cross their own corners
  const r = Math.min(radius, width / 2, height / 2);
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + width - r, y);
  ctx.quadraticCurveTo(x + width, y, x + width, y + r);
  ctx.lineTo(x + width, y + height - r);
  ctx.quadraticCurveTo(x + width, y + height, x + width - r, y + height);
  ctx.lineTo(x + r, y + height);
  ctx.quadraticCurveTo(x, y + height, x, y + height - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

function polygonSummaryLines(properties) {
  const coverage = coverageFor(properties);
  const covered = finite(properties?.cameraViewshedAreaSqKm);
  const total = finite(properties?.landAreaSqKm);
  const name = properties?.name || properties?.label || 'selected area';
  const lines = [
    coverage == null ? 'Coverage unavailable' : `${formatPercent(coverage)}% covered by fire detection cameras`,
  ];

  // area totals need valid source values; missing coverage must stay unavailable, not zero
  if (coverage != null && covered != null && total != null) {
    lines.push(
      `${formatSqMiles(covered)} mi² of ${name} is covered by fire detection cameras, out of total ${formatSqMiles(total)} mi²`,
    );
  } else if (total != null) {
    lines.push(`${formatSqMiles(total)} mi² total area`);
  }
  return lines;
}

function exportSummary({ kind, properties, metrics, cameraCounts }) {
  if (kind === 'camera') {
    // mirror the on-screen camera summary order and unavailable-state wording
    const lines = [];
    const location = [properties?.county, properties?.state].filter(Boolean).join(', ');
    if (location) lines.push(`Located in ${location}`);
    const pan = formatPan(properties?.pan);
    if (pan) lines.push(`Pan ${pan}`);
    if (!cameraCoverageAvailable(metrics)) {
      // keep the export state aligned with the interactive panel
      lines.push(cameraUnavailableMessage(properties, metrics));
      return lines;
    }

    const area = finite(metrics?.landAreaSqKm);
    if (area != null) lines.push(`${formatSqMiles(area)} mi² camera viewshed`);
    return lines;
  }

  // the export legend names the approximate utility boundary instead of a line here
  const lines = polygonSummaryLines(properties);
  const cameras = cameraCountLine(cameraCounts);
  if (cameras) lines.push(cameras);
  return lines;
}

function exportLandMixRows({ kind, type, properties, metrics }) {
  // exported land breakdowns follow the same selection rules as the donut
  if (kind === 'polygon' && !POLYGON_DONUT_TYPES.has(type)) return [];
  const mix = kind === 'camera' ? metrics?.landMix : properties?.landMix;
  if (kind === 'camera' && !cameraCoverageAvailable(metrics)) return [];
  return usableLandMix(mix)
    .map((item) => ({
      label: landMixLabel(item),
      percentage: item.percentage,
    }));
}

function polygonShowsDonut(type, properties) {
  // only supported polygon kinds with at least one share of 1% or more get chart space
  return POLYGON_DONUT_TYPES.has(type) && usableLandMix(properties.landMix).length > 0;
}

function usableLandMix(landMix) {
  // discard absent, nonnumeric, and sub-1% shares, then order largest first for charting and export
  return Array.isArray(landMix)
    ? landMix
      .filter((item) => finite(item?.percentage) != null && finite(item.percentage) >= 1)
      .sort((a, b) => finite(b.percentage) - finite(a.percentage))
    : [];
}

function cameraCountHeading(total) {
  return `${formatNumber(total)} ${total === 1 ? 'camera' : 'cameras'}`;
}

// e.g. "13 cameras: 11 EnviroVision, 2 ALERTWest", from [provider, count] pairs
function cameraCountLine(cameraCounts, where = '') {
  if (!cameraCounts) return '';
  const total = cameraCounts.reduce((sum, [, count]) => sum + count, 0);
  if (total === 0) return `No fire detection cameras ${where || 'in this area'}`;
  const providers = cameraCounts.map(([provider, count]) => `${formatNumber(count)} ${provider}`).join(', ');
  return `${cameraCountHeading(total)}: ${providers}`;
}

// the panel version of cameraCountLine, each provider tinted with its map marker color
function cameraCountBadges(cameraCounts, where = '') {
  if (!cameraCounts) return null;
  const total = cameraCounts.reduce((sum, [, count]) => sum + count, 0);
  if (total === 0) return selfLine(cameraCountLine(cameraCounts, where));

  const line = selfLine(`${cameraCountHeading(total)}${where ? ` ${where}` : ''}:`, 'results-panel__line results-panel__camera-counts');
  for (const [provider, count] of cameraCounts) {
    const badge = document.createElement('span');
    badge.className = 'results-panel__camera-count';
    badge.textContent = `${formatNumber(count)} ${provider}`;
    const color = COVERAGE_PROVIDERS.find(({ label }) => label === provider)?.color;
    if (color) badge.style.setProperty('--camera-count-color', color);
    line.append(badge);
  }
  return line;
}

// separates cameras that have no viewshed from viewsheds whose coverage failed
function cameraUnavailableMessage(properties, metrics) {
  if (!metrics && !properties?.viewshed_id) {
    return 'Coverage unavailable: no viewshed has been generated for this camera.';
  }

  if (metrics?.status === 'skipped_missing_height') {
    return 'Coverage unavailable: viewshed not generated because the camera height is missing.';
  }

  return 'Coverage unavailable: a viewshed exists but its land coverage could not be calculated.';
}

function cameraCoverageAvailable(metrics) {
  // metrics without an area are incomplete even when a response object exists
  return Boolean(metrics)
    && metrics.coverageAvailable !== false
    && finite(metrics.landAreaSqKm) != null;
}

function coverageFor(p) {
  if (!p) return null;
  if (finite(p.cameraViewshedCoveragePct) != null) return p.cameraViewshedCoveragePct;

  // derive coverage only when the source did not provide a percentage
  const covered = finite(p.cameraViewshedAreaSqKm);
  const total = finite(p.landAreaSqKm);
  return covered != null && total > 0 ? Math.min(100, covered / total * 100) : null;
}

function finite(value) {
  // reject booleans and empty strings before numeric coercion
  if (value == null || value === '' || typeof value === 'boolean') return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function formatNumber(value) {
  // number formatting is for already validated display values
  return numberFormat.format(Math.round(Number(value) || 0));
}

function formatSqMiles(sqKm) {
  return formatNumber(sqKm * SQMI_PER_SQKM);
}

function formatPercent(value) {
  // clamp displayed percentages so malformed source values cannot exceed 0–100%
  const number = Number(value);
  return numberFormat.format(Math.round(Math.max(0, Math.min(100, Number.isFinite(number) ? number : 0))));
}

function formatPan(value) {
  const number = finite(value);

  // camera pan values are degrees
  return number == null ? '' : `${numberFormat.format(number)}°`;
}

function slugify(value) {
  // keep generated filenames portable and bounded even for long selection labels
  return String(value || 'selection').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'selection';
}

function safeHttpsUrl(value) {
  // reject malformed and non-HTTPS thumbnail URLs
  try {
    const url = new URL(value);
    return url.protocol === 'https:' ? url.href : '';
  } catch (_) {
    return '';
  }
}

function safeCameraFeedUrl(value, viewer) {
  try {
    const url = new URL(value);
    const allowedHost = viewer
      ? url.hostname === new URL(viewer.url).hostname
      : url.hostname === 'alertwest.live' || url.hostname === 'alertwest.com' || url.hostname.endsWith('.alertwest.com');
    return url.protocol === 'https:' && allowedHost
      ? url.href
      : '';
  } catch (_) {
    return '';
  }
}

// true when the map draws at least one feature of the layer in the current view
function layerRendered(map, layerId) {
  if (!map?.getLayer?.(layerId)) return false;
  return map.queryRenderedFeatures({ layers: [layerId] }).length > 0;
}

async function resolveLegendRowsForExport(getLegendItems, basemap, { dimViewsheds = false, firePerimeters = false } = {}) {
  // current DOM state wins so hidden and unchecked layers stay out of the image
  const domRows = readLegendRowsFromDom();
  const rows = domRows.length
    ? domRows
    : normalizeLegendRows(typeof getLegendItems === 'function' ? getLegendItems() : []);
  const condensed = condenseCameraLegendRows(rows, {
    separateViewshedColors: Boolean(getSetting('separateViewshedColors')),
  });

  const viewshedIcon = EXPORT_VIEWSHED_ICONS[basemap] ?? EXPORT_VIEWSHED_ICONS.outdoors;
  const viewshedOutline = EXPORT_VIEWSHED_OUTLINES[basemap] ?? EXPORT_VIEWSHED_OUTLINES.outdoors;
  return condensed.flatMap((row) => {
    // the current fires row turns on the perimeters too, so they follow the fire markers
    if (row.label === LEGEND_LAYERS.fires && firePerimeters) return [row, EXPORT_FIRE_PERIMETER_ROW];
    if (EXPORT_SHARED_COLOR_VIEWSHED_LABELS.has(row.label)) {
      return { ...row, visual: viewshedIconVisual(viewshedIcon, viewshedOutline, dimViewsheds) };
    }
    // the ring keeps the provider fill the layer list shows for this basemap
    const providerIcons = EXPORT_PROVIDER_VIEWSHED_ICONS[row.label];
    const providerIcon = providerIcons && (providerIcons[basemap] ?? providerIcons.outdoors);
    return providerIcon
      ? { ...row, visual: viewshedIconVisual(providerIcon, row.visual?.color, dimViewsheds) }
      : row;
  });
}

function viewshedIconVisual(src, outline, dimmed) {
  return dimmed
    ? {
      type: 'icon',
      src: dimmedViewshedImage(src),
      outline: outline && greyedViewshedColor(outline),
      outlineAlpha: EXPORT_DIMMED_VIEWSHED_ALPHA,
      size: 22,
    }
    : { type: 'icon', src, outline, size: 22 };
}

// faded viewshed rows name everything but the selected camera, e.g. "Other viewsheds"
function nameOtherViewshedRow(row) {
  if (row.label === EXPORT_SHARED_VIEWSHED_LABEL) return { ...row, label: 'Other viewsheds' };
  if (Object.values(EXPORT_PROVIDER_VIEWSHED_LABELS).includes(row.label)) {
    return { ...row, label: `Other ${row.label}` };
  }
  return row;
}

function isSelectedViewshedRow({ label }) {
  return label.endsWith(' viewshed');
}

// a selected camera's viewshed sits under the viewshed rows; other selection rows follow the layers
function placeSelectedViewshedRow(layerRows, selectionRows) {
  const viewshedLabels = [EXPORT_SHARED_VIEWSHED_LABEL, ...Object.values(EXPORT_PROVIDER_VIEWSHED_LABELS)];
  const lastViewshedIndex = layerRows.findLastIndex(({ label }) => viewshedLabels.includes(label));
  const selectedViewsheds = selectionRows.filter(isSelectedViewshedRow);
  if (lastViewshedIndex < 0 || !selectedViewsheds.length) return [...layerRows, ...selectionRows];
  return [
    ...layerRows.slice(0, lastViewshedIndex + 1),
    ...selectedViewsheds,
    ...layerRows.slice(lastViewshedIndex + 1),
    ...selectionRows.filter((row) => !selectedViewsheds.includes(row)),
  ];
}

// the map legend nests provider rows under group checkboxes; the export lists each symbol once
export function condenseCameraLegendRows(rows, { separateViewshedColors = false } = {}) {
  const labels = new Set(rows.map(({ label }) => label));
  const hasProviderCameras = labels.has(LEGEND_LAYERS.alertWestCameras) ||
    labels.has(LEGEND_LAYERS.panoCameras) ||
    labels.has(LEGEND_LAYERS.enviroVisionCameras);
  const providerViewsheds = rows.filter(({ label }) => label in EXPORT_PROVIDER_VIEWSHED_LABELS);

  const condensed = [];
  let sharedViewshedsAdded = false;
  for (const row of rows) {
    // provider rows already carry the camera symbology
    if (row.label === LEGEND_LAYERS.cameras && hasProviderCameras) continue;
    // the fire history rows under it carry every fire symbol
    if (row.label === LEGEND_LAYERS.fireHistory) continue;

    const isViewshedGroup = row.label === LEGEND_LAYERS.viewsheds;
    const isProviderViewshed = row.label in EXPORT_PROVIDER_VIEWSHED_LABELS;
    if (!isViewshedGroup && !isProviderViewshed) {
      condensed.push(row);
      continue;
    }

    if (separateViewshedColors) {
      // each provider keeps its own color, so the group row adds nothing
      if (isProviderViewshed) {
        condensed.push({ ...row, label: EXPORT_PROVIDER_VIEWSHED_LABELS[row.label] });
      } else if (!providerViewsheds.length) {
        condensed.push({ ...row, label: EXPORT_SHARED_VIEWSHED_LABEL });
      }

      continue;
    }

    // matching colors need a single row, drawn with the swatch the map is using
    if (sharedViewshedsAdded) continue;
    sharedViewshedsAdded = true;
    condensed.push({
      label: EXPORT_SHARED_VIEWSHED_LABEL,
      visual: providerViewsheds[0]?.visual || row.visual,
    });
  }

  return condensed;
}

function readLegendRowsFromDom() {
  if (typeof document?.getElementById !== 'function') return [];
  const legend = document.getElementById('legend');
  if (!legend) return [];

  // include only rows users can see and have enabled
  return [...legend.querySelectorAll('.legend-row')]
    .filter((row) => row.querySelector('input[type="checkbox"]')?.checked)
    .filter((row) => !row.hidden && !row.closest('.legend-group[hidden]'))
    .map(parseLegendRowFromDom)
    .filter((row) => row?.label);
}

function parseLegendRowFromDom(row) {
  const label = row.dataset?.exportLabel
    || row.dataset?.legendLabel
    || row.querySelector('.legend-label')?.textContent?.trim();
  if (!label) return null;
  const visualRoot = row.querySelector('.legend-visual');
  const visual = (visualRoot && parseLegendVisualFromDom(visualRoot)) || exportLegendVisualForLabel(label);
  return { label, visual };
}

function parseLegendVisualFromDom(visualRoot) {
  // prefer actual legend classes and colors so the PNG follows current styling
  const swatch = visualRoot.querySelector('.legend-swatch');
  if (swatch) {
    const visual = parseLegendSwatchFromDom(swatch);
    // a split swatch draws its second color over the lower-right half
    if (swatch.classList.contains('legend-swatch--split')) {
      visual.split = readCssColor(swatch, '--legend-swatch-split-color');
    }
    return visual;
  }

  const icon = visualRoot.querySelector('.legend-icon');
  if (icon?.getAttribute('src')) {
    // load icon pixels later so a missing asset does not drop its label
    return { type: 'icon', src: icon.getAttribute('src') };
  }

  const markers = visualRoot.querySelector('.legend-camera-symbols');
  if (markers) {
    const color = readCssColor(markers, '--legend-marker-color');
    const shapes = [...markers.querySelectorAll('.legend-camera-symbol')].map((node) => (
      node.classList.contains('legend-camera-symbol--circle') ? 'circle' : 'triangle'
    ));
    return { type: 'markers', color, shapes: shapes.length ? shapes : ['triangle', 'circle'] };
  }

  const group = visualRoot.querySelector('.legend-camera-group-symbol');
  if (group) {
    const colors = [...group.children]
      .map((node) => node.style.background || readComputedBackground(node))
      .filter(Boolean);
    return { type: 'group', colors };
  }

  return null;
}

function parseLegendSwatchFromDom(swatch) {
  const color = readCssColor(swatch, '--legend-swatch-color');

  if (swatch.classList.contains('legend-swatch--burn-probability')) {
    return { type: 'swatch', style: 'burn-probability' };
  }

  if (swatch.classList.contains('legend-swatch--line')) {
    return { type: 'swatch', style: 'line', color };
  }

  if (swatch.classList.contains('legend-swatch--circle')) {
    return { type: 'swatch', style: 'circle', color };
  }

  if (swatch.classList.contains('legend-swatch--fill')) {
    return { type: 'swatch', style: 'fill', color };
  }

  return { type: 'swatch', style: 'outline', color };
}

function normalizeLegendRows(items) {
  // accept labels and small object shapes from map integrations
  return (items || []).map((item) => {
    if (typeof item === 'string' || typeof item === 'number') {
      const label = String(item).trim();
      return label ? { label, visual: exportLegendVisualForLabel(label) } : null;
    }

    if (item && typeof item === 'object') {
      const label = String(item.label || item.textContent || item.title || '').trim();
      if (!label) return null;
      return {
        label,
        visual: item.visual || exportLegendVisualForLabel(label),
      };
    }

    return null;
  }).filter(Boolean);
}

function exportLegendVisualForLabel(label) {
  // known labels provide a stable visual when the legend DOM is not available
  return EXPORT_LEGEND_VISUALS[label] ? { ...EXPORT_LEGEND_VISUALS[label] } : null;
}

async function preloadLegendVisuals(rows) {
  // canvas drawing needs icon images fully loaded before the export pass
  return Promise.all(rows.map(async (row) => {
    if (row.visual?.type !== 'icon' || !row.visual.src) return row;
    try {
      const image = await loadImage(resolveAssetUrl(row.visual.src));
      return { ...row, visual: { ...row.visual, image } };
    } catch (_) {
      // retain the text row when its icon asset cannot be loaded
      return row;
    }
  }));
}

function readCssColor(node, variableName) {
  // use inline values first, then the active stylesheet value
  const inline = node.style?.getPropertyValue(variableName)?.trim();
  if (inline) return inline;
  if (typeof getComputedStyle === 'function') {
    return getComputedStyle(node).getPropertyValue(variableName).trim();
  }

  return '';
}

function readComputedBackground(node) {
  if (typeof getComputedStyle !== 'function') return '';
  return getComputedStyle(node).backgroundColor;
}

function resolveAssetUrl(src) {
  try {
    return new URL(src, window.location.href).href;
  } catch (_) {
    return src;
  }
}

function colorToRgba(color, alpha) {
  // normalize RGB and short or long hex colors for translucent canvas fills
  const value = String(color || '').trim();
  if (!value) return `rgba(119, 119, 119, ${alpha})`;
  if (value.startsWith('rgb')) {
    const channels = value.match(/\d+/g);
    if (channels?.length >= 3) return `rgba(${channels[0]}, ${channels[1]}, ${channels[2]}, ${alpha})`;
  }

  const hex = value.replace('#', '');

  // expand shorthand hex and normalize malformed lengths before channel parsing
  const normalized = hex.length === 3
    ? hex.split('').map((char) => char + char).join('')
    : hex.padStart(6, '0').slice(0, 6);
  const red = Number.parseInt(normalized.slice(0, 2), 16);
  const green = Number.parseInt(normalized.slice(2, 4), 16);
  const blue = Number.parseInt(normalized.slice(4, 6), 16);
  if ([red, green, blue].some((channel) => Number.isNaN(channel))) {
    return `rgba(119, 119, 119, ${alpha})`;
  }

  return `rgba(${red}, ${green}, ${blue}, ${alpha})`;
}

function wrapExportLines(lines, maxChars) {
  // fit text to fixed-width canvas panels without measuring every glyph
  const wrapped = [];
  lines.forEach((line) => {
    const text = String(line);
    if (text.length <= maxChars) {
      wrapped.push(text);
      return;
    }

    const indent = text.match(/^\s*/)?.[0] || '';
    let remaining = text.trimStart();
    while (remaining.length) {
      if (remaining.length <= maxChars - indent.length) {
        wrapped.push(indent + remaining);
        break;
      }

      const slice = remaining.slice(0, maxChars - indent.length);
      const breakAt = slice.lastIndexOf(' ');

      // prefer a word boundary unless it would leave an awkward tiny first line
      const take = breakAt > 12 ? slice.slice(0, breakAt) : slice;
      wrapped.push(indent + take);
      remaining = remaining.slice(take.length).trimStart();
    }
  });

  return wrapped;
}

// resolves after image load or rejects on a browser load error
function loadImage(src) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = reject;
    image.src = src;
  });
}
