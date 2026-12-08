const REGION_STATE_CODES = new Set(['OR', 'WA']);

// converts Oregon and Washington ALERTWest camera records into GeoJSON points
export function camerasToGeoJSON(cameras) {
  if (!Array.isArray(cameras)) {
    throw new TypeError('Camera API returned an unexpected payload');
  }

  const features = [];

  for (const camera of cameras) {
    // source nests location under site and may vary state-code casing
    if (!REGION_STATE_CODES.has(String(camera.site?.state || '').toUpperCase())) {
      continue;
    }

    const latitude = toFiniteNumber(camera.site?.latitude);
    const longitude = toFiniteNumber(camera.site?.longitude);

    if (latitude == null || longitude == null) {
      continue;
    }

    features.push({
      type: 'Feature',
      geometry: {
        type: 'Point',
        // GeoJSON uses longitude first unlike the named source fields
        coordinates: [longitude, latitude],
      },
      properties: {
        id: camera.site?.id ?? null,
        name: cameraName(camera),
        pan: camera.position?.pan ?? null,
        image: camera.image?.url ?? null,
        state: camera.site?.state ?? null,
        county: camera.site?.county ?? null,
      },
    });
  }

  return { type: 'FeatureCollection', features };
}

// source carries the plain site name ("Natapoc_Ridge"); name prefixes the camera brand ("Axis-NatapocRidge")
function cameraName(camera) {
  const source = stringValue(camera.source).replace(/_+/g, ' ').replace(/\s+/g, ' ').trim();
  return source || stringValue(camera.name).replace(/^axis[-_\s]*/i, '') || 'Camera';
}

// the ODF unit name people use, e.g. Central Oregon District; associations already end in FPA
function protectionDistrictName(value) {
  const name = stringValue(value);
  if (!name) return null;
  return /\bFPA$/.test(name) ? name : `${name} District`;
}

// converts a provider sites file into camera points already linked to their viewsheds
export function providerSitesToCameras(sites, operator) {
  const features = [];

  for (const feature of getFeatures(sites)) {
    const point = featurePoint(feature);
    if (!point) continue;

    const properties = feature.properties || {};
    // new sites may have heights before their modeled coverage is published
    const modeled = properties.viewshedStatus !== 'pending' && toFiniteNumber(properties.cameraHeightFt) != null;

    features.push({
      type: 'Feature',
      geometry: { type: 'Point', coordinates: point },
      properties: {
        name: properties.name || 'Camera',
        operator,
        // utility or agency that runs the camera on the provider's network
        owner: properties.owner ?? null,
        // that owner's public viewer, written into the site file from data/source/camera-providers.json
        viewerUrl: properties.viewerUrl ?? null,
        viewerName: properties.viewerName ?? null,
        county: properties.county ?? null,
        state: properties.state ?? null,
        // ODF cameras belong to the protection district and unit ODF assigns them,
        // which can differ from the district boundary the point falls in
        protectionDistrict: protectionDistrictName(properties.protectionDistrict),
        protectionUnit: stringValue(properties.protectionUnit) || null,
        // the site's own page on its owner's public viewer, when one is known
        feed: properties.feed ?? null,
        viewshed_id: (modeled && stringValue(properties.viewshedId)) || null,
        // placed on an ALERTWest site, so its marker would otherwise hide that camera
        sharesAlertWestSite: properties.locationSource === 'alertwest-site' || properties.sharesAlertWestSite === true,
      },
    });
  }

  return { type: 'FeatureCollection', features };
}

// live ALERTWest sites kept out of the API for landowner privacy, as camera points
// they carry no id or image, so no live feed or preview is ever linked
export function outsideApiSitesToCameras(sites) {
  const features = [];

  for (const feature of getFeatures(sites)) {
    const point = featurePoint(feature);
    if (!point || feature.properties?.outsideApi !== true) continue;

    features.push({
      type: 'Feature',
      geometry: { type: 'Point', coordinates: point },
      properties: {
        id: null,
        name: feature.properties.name || 'Camera',
        image: null,
        county: feature.properties.county ?? null,
        state: feature.properties.state ?? null,
        outsideApi: true,
      },
    });
  }

  return features;
}

// live cameras sit within this distance of the viewshed site they were modeled from
const VIEWSHED_MATCH_RADIUS_M = 250;

// links live camera points to viewshed ids from manifest
// join order: explicit ALERTWest site id, then nearest viewshed site within
// VIEWSHED_MATCH_RADIUS_M, then normalized name or alias
export function attachViewshedIds(cameras, manifest, siteLocations) {
  const cameraFeatures = getFeatures(cameras);
  const idLookup = new Map();
  const nameLookup = new Map();
  const sites = [];
  const correctedLocations = new Map();

  for (const site of getFeatures(siteLocations)) {
    // only explicit camera ids establish a correction; nearby towers can differ
    if (!featurePoint(site)) continue;
    for (const id of arrayValues(site.properties?.alertwestSiteIds)) {
      correctedLocations.set(String(id), site);
    }
  }

  for (const entry of getManifestEntries(manifest)) {
    const viewshedId = stringValue(entry.viewshed_id);
    if (!viewshedId) continue;

    for (const cameraId of arrayValues(entry.alertwest_site_ids)) {
      idLookup.set(String(cameraId), viewshedId);
    }

    for (const name of [entry.site_name, ...arrayValues(entry.aliases)]) {
      const normalized = normalizeSiteName(name);
      if (normalized) nameLookup.set(normalized, viewshedId);
    }

    const longitude = toFiniteNumber(entry.longitude);
    const latitude = toFiniteNumber(entry.latitude);
    if (longitude != null && latitude != null) {
      sites.push({ viewshedId, longitude, latitude });
    }
  }

  return {
    type: 'FeatureCollection',
    features: cameraFeatures.map((original) => {
      const correction = correctedLocations.get(String(original.properties?.id));
      const feature = correction ? { ...original, geometry: correction.geometry } : original;
      const properties = feature.properties || {};
      const cameraId = stringValue(properties.id);
      const cameraName = normalizeSiteName(properties.name);
      const viewshedId = correction?.properties?.viewshedStatus === 'pending' ? null :
        (cameraId && idLookup.get(cameraId)) ||
        nearestViewshedId(featurePoint(feature), sites) ||
        (cameraName && nameLookup.get(cameraName)) ||
        null;

      return {
        ...feature,
        properties: { ...properties, viewshed_id: viewshedId },
      };
    }),
  };
}

// nearest viewshed site inside the match radius, or null
function nearestViewshedId(point, sites) {
  if (!point) return null;
  const [longitude, latitude] = point.map(toFiniteNumber);
  if (longitude == null || latitude == null) return null;

  let best = null;
  let bestDistance = VIEWSHED_MATCH_RADIUS_M;
  for (const site of sites) {
    const distance = approxDistanceMeters(longitude, latitude, site.longitude, site.latitude);
    if (distance <= bestDistance) {
      best = site.viewshedId;
      bestDistance = distance;
    }
  }

  return best;
}

// equirectangular approximation is accurate to well under a meter at this scale
function approxDistanceMeters(lon1, lat1, lon2, lat2) {
  const metersPerDegree = 111320;
  const dx = (lon1 - lon2) * metersPerDegree * Math.cos(((lat1 + lat2) / 2) * Math.PI / 180);
  const dy = (lat1 - lat2) * metersPerDegree;
  return Math.hypot(dx, dy);
}

function getManifestEntries(manifest) {
  return Array.isArray(manifest?.viewsheds) ? manifest.viewsheds : [];
}

function arrayValues(value) {
  if (Array.isArray(value)) return value;
  if (value == null || value === '') return [];

  // ArcGIS may serialize a list field as JSON or delimited text
  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value);
      if (Array.isArray(parsed)) return parsed;
    } catch {
      return value.split(/[;,|]/).map((item) => item.trim()).filter(Boolean);
    }
  }

  return [value];
}

function normalizeSiteName(value) {
  return stringValue(value)
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/^axis/, '')
    .replace(/[^a-z0-9]+/g, '');
}

function stringValue(value) {
  if (value == null) return '';
  return String(value).trim();
}

/**
 * keeps finite point features inside an inclusive bounds box
 *
 * expects [[west, south], [east, north]] in longitude and latitude degrees
 * uses the first coordinate for MultiPoint features
 */
export function filterGeoJSONByBounds(geojson, bounds) {
  const [[west, south], [east, north]] = bounds;

  const features = getFeatures(geojson).filter((feature) => {
    const point = featurePoint(feature);
    if (!point) {
      return false;
    }

    // provider coordinates may be numeric strings
    const [longitude, latitude] = point.map(toFiniteNumber);

    return (
      longitude != null &&
      latitude != null &&
      longitude >= west &&
      longitude <= east &&
      latitude >= south &&
      latitude <= north
    );
  });

  return { type: 'FeatureCollection', features };
}

/**
 * returns Point coordinates or the first coordinate from a MultiPoint
 */
// [west, south, east, north] from a feature's bbox, or from its coordinates when it has none
export function featureBbox(feature) {
  const bbox = feature?.bbox;
  if (Array.isArray(bbox) && bbox.length === 4 && bbox.every((value) => Number.isFinite(Number(value)))) {
    return bbox.map(Number);
  }

  const bounds = [Infinity, Infinity, -Infinity, -Infinity];
  const visit = (node) => {
    if (!Array.isArray(node) || node.length === 0) return;
    // a numeric first item marks a position; deeper arrays hold rings or polygons
    if (typeof node[0] === 'number') {
      const [lng, lat] = node;
      // invalid pairs should not poison the running extrema
      if (!Number.isFinite(lng) || !Number.isFinite(lat)) return;
      bounds[0] = Math.min(bounds[0], lng);
      bounds[1] = Math.min(bounds[1], lat);
      bounds[2] = Math.max(bounds[2], lng);
      bounds[3] = Math.max(bounds[3], lat);
      return;
    }

    node.forEach(visit);
  };

  visit(feature?.geometry?.coordinates);
  return bounds.every(Number.isFinite) ? bounds : null;
}

export function featurePoint(feature) {
  const geometry = feature?.geometry;

  if (geometry?.type === 'Point' && Array.isArray(geometry.coordinates)) {
    return geometry.coordinates;
  }

  if (geometry?.type === 'MultiPoint' && Array.isArray(geometry.coordinates?.[0])) {
    return geometry.coordinates[0];
  }

  return null;
}

/**
 * counts point features inside a Polygon or MultiPolygon, keyed by `keyOf(feature)`
 *
 * returns [key, count] pairs, largest count first
 */
export function countPointsInGeometry(geojson, geometry, keyOf) {
  const polygons = geometryPolygons(geometry);
  const counts = new Map();

  for (const feature of getFeatures(geojson)) {
    const point = featurePoint(feature);
    if (!point || !polygons.some((rings) => pointInPolygon(point, rings))) continue;
    const key = keyOf(feature);
    counts.set(key, (counts.get(key) || 0) + 1);
  }

  return [...counts].sort((a, b) => b[1] - a[1]);
}

// orders outer rings clockwise and holes counterclockwise, in place, so the inside of every
// ring is on its right; a positive Mapbox line-offset then always draws into the polygon
export function windRingsInsideRight(features) {
  for (const feature of features) {
    for (const rings of geometryPolygons(feature?.geometry)) {
      rings?.forEach((ring, index) => {
        // shoelace sign: positive is counterclockwise in longitude and latitude
        const counterclockwise = signedRingArea(ring) > 0;
        if (counterclockwise === (index === 0)) ring.reverse();
      });
    }
  }
  return features;
}

// each polygon's rings, from a Polygon or MultiPolygon; other geometries have none
function geometryPolygons(geometry) {
  if (geometry?.type === 'Polygon') return [geometry.coordinates];
  if (geometry?.type === 'MultiPolygon') return geometry.coordinates;
  return [];
}

function signedRingArea(ring) {
  let sum = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    sum += ring[j][0] * ring[i][1] - ring[i][0] * ring[j][1];
  }
  return sum / 2;
}

// even-odd ray casting, so holes in the outer ring are excluded
function pointInPolygon([x, y], rings) {
  let inside = false;
  for (const ring of rings) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, yi] = ring[i];
      const [xj, yj] = ring[j];
      if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
    }
  }
  return inside;
}

/**
 * copies features and normalizes provider-specific numeric fields
 *
 * `sourceNames` order sets priority and missing values become null
 */
export function addNumericProperty(geojson, targetName, sourceNames) {
  const features = getFeatures(geojson).map((feature) => {
    // first finite alias wins when providers expose overlapping field names
    const sourceValue = sourceNames
      .map((name) => toFiniteNumber(feature.properties?.[name]))
      .find((value) => value != null);

    return {
      ...feature,
      properties: {
        ...feature.properties,
        [targetName]: sourceValue ?? null,
      },
    };
  });

  return { type: 'FeatureCollection', features };
}

// treats missing or malformed feature arrays as empty provider data
function getFeatures(geojson) {
  return Array.isArray(geojson?.features) ? geojson.features : [];
}

// accepts numeric strings while rejecting empty and non-finite values
function toFiniteNumber(value) {
  if (value == null || value === '') {
    return null;
  }

  const numeric = Number(value);

  return Number.isFinite(numeric) ? numeric : null;
}
