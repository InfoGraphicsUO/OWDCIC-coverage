// wraps window.fetch before search-js loads to filter place suggestions to
// Oregon and Washington and resolve coordinate queries locally
import { REGION_DATA_BOUNDS } from './config.js';

export const COORD_ID_PREFIX = 'coord:';
export const SEARCH_COORD_STATUS_EVENT = 'searchcoordstatus';

const REGION_CODES = ['OR', 'WA'];
const REGION_NAMES = ['Oregon', 'Washington'];
const SUGGEST_PATH = '/search/searchbox/v1/suggest';
const RETRIEVE_PATH = '/search/searchbox/v1/retrieve/';

// reject anything outside digits, hemisphere letters, signs, separators, and angle marks
const ALLOWED_CHARS_RE = /^[0-9NSEWnsew.,°º'′’"″”+\-−\s]+$/;
const DECIMAL_RE = /^(\d+(?:\.\d+)?)\s*[°º]?$/;
const DMS_SYM_RE = /^(\d+)\s*[°º]\s*(\d+)\s*['′’]\s*(\d+(?:\.\d+)?)\s*(?:"|″|”|''|′′|’’)?$/;
const DM_SYM_RE = /^(\d+)\s*[°º]\s*(\d+(?:\.\d+)?)\s*['′’]?$/;
const DMS_SPACE_RE = /^(\d+)\s+(\d+)\s+(\d+(?:\.\d+)?)$/;
const DM_SPACE_RE = /^(\d+)\s+(\d+(?:\.\d+)?)$/;

function roundCoord(value) {
  const rounded = Math.round(value * 1e7) / 1e7;
  return rounded === 0 ? 0 : rounded;
}

function parseComponent(raw) {
  let text = raw.trim();
  if (!text) return null;

  let hemi = null;
  const leadHemi = text.match(/^([NSEW])\s*/i);
  const trailHemi = text.match(/\s*([NSEW])$/i);
  if (leadHemi && trailHemi) return null;

  if (leadHemi) {
    hemi = leadHemi[1].toUpperCase();
    text = text.slice(leadHemi[0].length);
  } else if (trailHemi) {
    hemi = trailHemi[1].toUpperCase();
    text = text.slice(0, -trailHemi[0].length);
  }

  // reject stray hemisphere letters in the middle of a component
  if (!text || /[NSEW]/i.test(text)) return null;

  let sign = null;
  if (text[0] === '+' || text[0] === '-') {
    sign = text[0];
    text = text.slice(1);
  }

  // combining an explicit sign with a hemisphere letter is ambiguous
  if (sign && hemi) return null;
  if (!text || /^[+\-\s]/.test(text)) return null;

  let match;
  let magnitude;

  if ((match = text.match(DECIMAL_RE))) {
    magnitude = Number(match[1]);
  } else if ((match = text.match(DMS_SYM_RE)) || (match = text.match(DMS_SPACE_RE))) {
    const deg = Number(match[1]);
    const min = Number(match[2]);
    const sec = Number(match[3]);
    if (min >= 60 || sec >= 60) return null;
    magnitude = deg + min / 60 + sec / 3600;
  } else if ((match = text.match(DM_SYM_RE)) || (match = text.match(DM_SPACE_RE))) {
    const deg = Number(match[1]);
    const min = Number(match[2]);
    if (min >= 60) return null;
    magnitude = deg + min / 60;
  } else {
    return null;
  }

  if (!Number.isFinite(magnitude)) return null;
  return { magnitude, sign, hemi };
}

function applyAxisSign(comp, isLng) {
  let value;
  if (comp.hemi) {
    value = (comp.hemi === 'S' || comp.hemi === 'W') ? -comp.magnitude : comp.magnitude;
  } else if (comp.sign === '-') {
    value = -comp.magnitude;
  } else if (comp.sign === '+') {
    value = comp.magnitude;
  } else {
    // unsigned longitude paired with a latitude defaults to west for this region
    value = isLng ? -comp.magnitude : comp.magnitude;
  }
  return roundCoord(value);
}

function resolvePair(a, b) {
  const isLatHemi = (h) => h === 'N' || h === 'S';
  const isLngHemi = (h) => h === 'E' || h === 'W';

  let latComp;
  let lngComp;

  if (a.hemi && b.hemi) {
    if (isLatHemi(a.hemi) && isLngHemi(b.hemi)) {
      latComp = a;
      lngComp = b;
    } else if (isLngHemi(a.hemi) && isLatHemi(b.hemi)) {
      lngComp = a;
      latComp = b;
    } else {
      return null;
    }
  } else if (a.hemi) {
    if (isLatHemi(a.hemi)) {
      latComp = a;
      lngComp = b;
    } else {
      lngComp = a;
      latComp = b;
    }
  } else if (b.hemi) {
    if (isLatHemi(b.hemi)) {
      latComp = b;
      lngComp = a;
    } else {
      lngComp = b;
      latComp = a;
    }
  } else {
    if (a.magnitude > 180 || b.magnitude > 180) return null;
    if (a.magnitude > 90 && b.magnitude > 90) return null;

    if (a.magnitude > 90) {
      lngComp = a;
      latComp = b;
    } else {
      latComp = a;
      lngComp = b;
    }
  }

  if (latComp.magnitude > 90 || lngComp.magnitude > 180) return null;

  return {
    lat: applyAxisSign(latComp, false),
    lng: applyAxisSign(lngComp, true),
  };
}

function splitByDegreeSymbols(text) {
  const degIndices = [];
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '°' || text[i] === 'º') degIndices.push(i);
  }
  if (degIndices.length !== 2) return null;

  // walk back from the second degree sign to the start of its degree value
  let split = degIndices[1];
  while (split > 0 && /\s/.test(text[split - 1])) split--;
  const numEnd = split;
  while (split > 0 && /[\d.]/.test(text[split - 1])) split--;
  if (split === numEnd) return null;
  if (split > 0 && (text[split - 1] === '+' || text[split - 1] === '-')) split--;
  if (split <= 0) return null;

  // require whitespace or an angle/hemisphere mark before the second component
  const before = text[split - 1];
  if (!/[\s°º'′’"″”NSEWnsew]/.test(before)) return null;

  return [text.slice(0, split), text.slice(split)];
}

function splitWithoutComma(text) {
  const hemiIndices = [];
  for (let i = 0; i < text.length; i++) {
    if (/[NSEW]/i.test(text[i])) hemiIndices.push(i);
  }
  if (hemiIndices.length > 2) return [];

  if (hemiIndices.length === 2) {
    const [first, second] = hemiIndices;
    if (first === 0 && second < text.length - 1) {
      return [[text.slice(0, second), text.slice(second)]];
    }
    if (second === text.length - 1 && first > 0) {
      return [[text.slice(0, first + 1), text.slice(first + 1)]];
    }
    if (!(first === 0 && second === text.length - 1)) return [];
  }

  if (hemiIndices.length === 1) {
    const idx = hemiIndices[0];
    if (idx > 0 && idx < text.length - 1) {
      // a letter glued to one side and spaced from the other belongs to the glued side
      const spaceBefore = /\s/.test(text[idx - 1]);
      const spaceAfter = /\s/.test(text[idx + 1]);
      const after = [text.slice(0, idx + 1), text.slice(idx + 1)];
      const before = [text.slice(0, idx), text.slice(idx)];
      if (!spaceBefore && spaceAfter) return [after];
      if (spaceBefore && !spaceAfter) return [before];
      return [after, before];
    }
  }

  // whitespace followed by an explicit sign starts the second component
  const signMatch = text.match(/\s+(?=[+-]\d)/);
  if (signMatch && signMatch.index > 0) {
    return [[text.slice(0, signMatch.index), text.slice(signMatch.index)]];
  }

  const byDeg = splitByDegreeSymbols(text);
  if (byDeg) return [byDeg];

  const tokens = text.split(/\s+/);
  if (tokens.length === 2) return [[tokens[0], tokens[1]]];
  if (tokens.length === 3) {
    if (/^[NSEW]$/i.test(tokens[0])) return [[`${tokens[0]} ${tokens[1]}`, tokens[2]]];
    if (/^[NSEW]$/i.test(tokens[2])) return [[tokens[0], `${tokens[1]} ${tokens[2]}`]];
  }
  if (tokens.length === 4 && /^[NSEW]$/i.test(tokens[0]) && /^[NSEW]$/i.test(tokens[3])) {
    return [[`${tokens[0]} ${tokens[1]}`, `${tokens[2]} ${tokens[3]}`]];
  }

  return [];
}

// parses decimal, DM, and DMS coordinates in either lat/lng or lng/lat order
export function parseCoordinate(input) {
  if (typeof input !== 'string') return null;
  const text = input.trim().replaceAll('−', '-');
  if (!text || !ALLOWED_CHARS_RE.test(text)) return null;

  let candidates;
  if (text.includes(',')) {
    const parts = text.split(',');
    if (parts.length !== 2) return null;
    candidates = [[parts[0], parts[1]]];
  } else {
    candidates = splitWithoutComma(text);
  }

  let resolved = null;
  for (const [rawA, rawB] of candidates) {
    const compA = parseComponent(rawA);
    const compB = parseComponent(rawB);
    if (!compA || !compB) continue;
    const coord = resolvePair(compA, compB);
    if (!coord) continue;
    // reject when a single middle hemisphere splits cleanly two different ways
    if (resolved && (resolved.lat !== coord.lat || resolved.lng !== coord.lng)) return null;
    resolved = coord;
  }

  return resolved;
}

export function isWithinCoverageBounds(coord, bounds = REGION_DATA_BOUNDS) {
  const [[west, south], [east, north]] = bounds;
  return coord.lng >= west && coord.lng <= east && coord.lat >= south && coord.lat <= north;
}

function formatCoordLabel({ lat, lng }) {
  return `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
}

function makeCoordId({ lat, lng }) {
  return `${COORD_ID_PREFIX}${lat},${lng}`;
}

function parseCoordId(id) {
  if (!id.startsWith(COORD_ID_PREFIX)) return null;
  const parts = id.slice(COORD_ID_PREFIX.length).split(',');
  if (parts.length !== 2) return null;
  const lat = Number(parts[0]);
  const lng = Number(parts[1]);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  if (Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
  return { lat, lng };
}

function makeCoordSuggestion(coord) {
  const name = formatCoordLabel(coord);
  return {
    name,
    mapbox_id: makeCoordId(coord),
    feature_type: 'coordinate',
    place_formatted: 'Coordinates',
    context: {},
    language: 'en',
    maki: 'marker',
    metadata: {},
  };
}

function makeCoordFeatureCollection(coord, mapboxId) {
  const name = formatCoordLabel(coord);
  return {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        geometry: {
          type: 'Point',
          coordinates: [coord.lng, coord.lat],
        },
        properties: {
          name,
          name_preferred: name,
          mapbox_id: mapboxId,
          feature_type: 'coordinate',
          full_address: name,
          place_formatted: 'Coordinates',
          context: {},
          coordinates: {
            latitude: coord.lat,
            longitude: coord.lng,
          },
          language: 'en',
          maki: 'marker',
          metadata: {},
        },
      },
    ],
    attribution: '',
  };
}

function jsonResponse(body) {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
}

function notifyCoordStatus(target, outside) {
  if (typeof target?.dispatchEvent === 'function' && typeof CustomEvent === 'function') {
    target.dispatchEvent(new CustomEvent(SEARCH_COORD_STATUS_EVENT, { detail: { outside } }));
  }
}

export function createSearchFetch(nativeFetch, { bounds = REGION_DATA_BOUNDS, eventTarget = null } = {}) {
  return async (input, init) => {
    const url = input?.url ?? String(input);

    const retrieveIdx = url.indexOf(RETRIEVE_PATH);
    if (retrieveIdx !== -1) {
      const after = url.slice(retrieveIdx + RETRIEVE_PATH.length);
      const rawId = after.split(/[?#]/, 1)[0];
      let mapboxId = '';
      try {
        mapboxId = decodeURIComponent(rawId);
      } catch {
        mapboxId = rawId;
      }
      const coord = parseCoordId(mapboxId);
      if (coord) {
        return jsonResponse(makeCoordFeatureCollection(coord, mapboxId));
      }
    }

    if (!url.includes(SUGGEST_PATH)) {
      return nativeFetch(input, init);
    }

    let query = '';
    try {
      query = new URL(url, 'https://api.mapbox.com').searchParams.get('q') ?? '';
    } catch {
      query = '';
    }

    const coord = parseCoordinate(query);
    if (coord) {
      if (!isWithinCoverageBounds(coord, bounds)) {
        notifyCoordStatus(eventTarget, true);
        return jsonResponse({ suggestions: [], attribution: '' });
      }
      notifyCoordStatus(eventTarget, false);
      return jsonResponse({
        suggestions: [makeCoordSuggestion(coord)],
        attribution: '',
      });
    }

    notifyCoordStatus(eventTarget, false);
    const response = await nativeFetch(input, init);
    const data = await response.clone().json();
    data.suggestions = data.suggestions?.filter((suggestion) => (
      REGION_CODES.includes(suggestion.context?.region?.region_code)
      || (suggestion.feature_type === 'region' && REGION_NAMES.includes(suggestion.name))
    ));

    return new Response(JSON.stringify(data), {
      status: response.status,
      statusText: response.statusText,
      headers: response.headers,
    });
  };
}

if (typeof window !== 'undefined' && typeof window.fetch === 'function') {
  const nativeFetch = window.fetch.bind(window);
  window.fetch = createSearchFetch(nativeFetch, { eventTarget: window });
}
