// coordinate parsing, bounds checking, and local suggest/retrieve interception
import { strict as assert } from 'node:assert';
import {
  COORD_ID_PREFIX,
  SEARCH_COORD_STATUS_EVENT,
  createSearchFetch,
  isWithinCoverageBounds,
  parseCoordinate,
} from '../js/search-fetch-overrides.js';

const PORTLAND = { lat: 45.52, lng: -122.68 };

// decimal pairs in lat/lng and lng/lat order
for (const input of [
  '45.52, -122.68',
  '45.52 -122.68',
  '45.52,-122.68',
  '  45.52 ,  -122.68  ',
  '45.52, −122.68',
  '-122.68, 45.52',
  '-122.68 45.52',
]) {
  assert.deepEqual(parseCoordinate(input), PORTLAND, `decimal failed: ${input}`);
}

// unsigned longitude paired with a latitude defaults to west
for (const input of [
  '45.52, 122.68',
  '45.52 122.68',
  '122.68, 45.52',
  '122.68 45.52',
  '45.52°N 122.68',
]) {
  assert.deepEqual(parseCoordinate(input), PORTLAND, `unsigned west failed: ${input}`);
}

// explicit east or plus sign stays positive
assert.deepEqual(parseCoordinate('45.52°N 122.68°E'), { lat: 45.52, lng: 122.68 });
assert.deepEqual(parseCoordinate('45.52, +122.68'), { lat: 45.52, lng: 122.68 });

// hemisphere letters and degree signs in either order
for (const input of [
  '45.52°N 122.68°W',
  '45.52° N, 122.68° W',
  'N45.52 W122.68',
  'N 45.52 W 122.68',
  'n45.52 w122.68',
  '122.68°W 45.52°N',
  'W122.68 N45.52',
  '122.68°W 45.52',
]) {
  assert.deepEqual(parseCoordinate(input), PORTLAND, `hemisphere failed: ${input}`);
}

// DMS and DM with ASCII quotes, unicode primes, and spaces
for (const input of [
  `45°31'12"N 122°40'48"W`,
  `45° 31' 12" N, 122° 40' 48" W`,
  `45°31′12″N 122°40′48″W`,
  `45°31'12''N 122°40'48''W`,
  `122°40'48"W 45°31'12"N`,
  `45 31 12 N 122 40 48 W`,
  `N 45 31 12 W 122 40 48`,
  `45 31 12, -122 40 48`,
  `45°31.2'N 122°40.8'W`,
  `45°31.2′N 122°40.8′W`,
  `45 31.2 N 122 40.8 W`,
  `45°31'12" 122°40'48"`,
  `45° 31.2' 122° 40.8'`,
  `-122°40'48" 45°31'12"`,
]) {
  assert.deepEqual(parseCoordinate(input), PORTLAND, `DMS/DM failed: ${input}`);
}

// valid coordinates outside Oregon and Washington still parse so the notice can fire
assert.deepEqual(parseCoordinate('37.77, -122.42'), { lat: 37.77, lng: -122.42 });
assert.deepEqual(parseCoordinate('40.71, -74.01'), { lat: 40.71, lng: -74.01 });
assert.deepEqual(parseCoordinate('45.52°S 122.68°W'), { lat: -45.52, lng: -122.68 });
assert.deepEqual(parseCoordinate('0, 0'), { lat: 0, lng: 0 });

// a hemisphere letter glued to one number belongs to it, even when both fit as latitudes
assert.deepEqual(parseCoordinate('40.71N 74.01'), { lat: 40.71, lng: -74.01 });
assert.deepEqual(parseCoordinate('40.71°N 74.01°'), { lat: 40.71, lng: -74.01 });
assert.deepEqual(parseCoordinate('40.71 W74.01'), { lat: 40.71, lng: -74.01 });

// invalid, ambiguous, and plain place-name queries are rejected
for (const input of [
  '',
  '   ',
  null,
  'Portland',
  'Bend, OR',
  'West Salem',
  '97401',
  '45.52',
  'US 101',
  '45-122',
  '91, -122.68',
  '90.1, -122.68',
  '45.52, -181',
  '95, 100',
  `45°60'00"N 122°40'48"W`,
  `45°31'60"N 122°40'48"W`,
  `90°01'00"N 122°00'00"W`,
  `45°00'00"N 180°00'01"W`,
  `45.5°31'12"N 122°40'48"W`,
  '45.52°N 46.00°S',
  '122.68°W 120.00°E',
  '-45.52°N 122.68°W',
  '45, 50, 60',
  '45 31 12',
  '45 31 12 40',
  '45 N 46',
]) {
  assert.equal(parseCoordinate(input), null, `expected null for: ${input}`);
}

// bounds check follows REGION_DATA_BOUNDS
assert.equal(isWithinCoverageBounds(PORTLAND), true);
assert.equal(isWithinCoverageBounds({ lat: 47.6062, lng: -122.3321 }), true);
assert.equal(isWithinCoverageBounds({ lat: 37.7749, lng: -122.4194 }), false);
assert.equal(isWithinCoverageBounds({ lat: 43.615, lng: -116.2023 }), false);
assert.equal(isWithinCoverageBounds({ lat: 49.2827, lng: -123.1207 }), false);

// fetch wrapper intercepts coordinate suggest/retrieve locally and filters normal suggestions
const events = [];
const eventTarget = new EventTarget();
eventTarget.addEventListener(SEARCH_COORD_STATUS_EVENT, (event) => events.push(event.detail.outside));

let nativeCalls = 0;
const fakeNativeFetch = async () => {
  nativeCalls++;
  return new Response(JSON.stringify({
    suggestions: [
      { name: 'Portland', feature_type: 'place', context: { region: { region_code: 'OR' } } },
      { name: 'Boise', feature_type: 'place', context: { region: { region_code: 'ID' } } },
      { name: 'Oregon', feature_type: 'region', context: {} },
    ],
  }), { status: 200, headers: { 'Content-Type': 'application/json' } });
};

const wrappedFetch = createSearchFetch(fakeNativeFetch, { eventTarget });

// in-bounds coordinate suggest responds locally with one synthetic suggestion
const inBoundsRes = await wrappedFetch('https://api.mapbox.com/search/searchbox/v1/suggest?q=45.52%2C%20-122.68');
const inBoundsData = await inBoundsRes.json();
assert.equal(nativeCalls, 0);
assert.equal(inBoundsData.suggestions.length, 1);
assert.equal(inBoundsData.suggestions[0].name, '45.52000, -122.68000');
assert.equal(inBoundsData.suggestions[0].mapbox_id, `${COORD_ID_PREFIX}45.52,-122.68`);
assert.equal(events.at(-1), false);

// local retrieve handles URL-encoded fake id without hitting the network
const encodedId = encodeURIComponent(inBoundsData.suggestions[0].mapbox_id);
const retrieveRes = await wrappedFetch(`https://api.mapbox.com/search/searchbox/v1/retrieve/${encodedId}?session_token=abc`);
const retrieveData = await retrieveRes.json();
assert.equal(nativeCalls, 0);
assert.equal(retrieveData.type, 'FeatureCollection');
assert.equal(retrieveData.features.length, 1);
assert.deepEqual(retrieveData.features[0].geometry, { type: 'Point', coordinates: [-122.68, 45.52] });
assert.equal(retrieveData.features[0].properties.bbox, undefined);
assert.equal(retrieveData.features[0].properties.mapbox_id, `${COORD_ID_PREFIX}45.52,-122.68`);

// out-of-bounds coordinate suppresses suggestions and signals the notice
const outBoundsRes = await wrappedFetch('https://api.mapbox.com/search/searchbox/v1/suggest?q=37.77%2C%20-122.42');
const outBoundsData = await outBoundsRes.json();
assert.equal(nativeCalls, 0);
assert.deepEqual(outBoundsData.suggestions, []);
assert.equal(events.at(-1), true);

// plain place search still calls native fetch, keeps OR/WA filtering, and clears notice
const placeRes = await wrappedFetch('https://api.mapbox.com/search/searchbox/v1/suggest?q=Portland');
const placeData = await placeRes.json();
assert.equal(nativeCalls, 1);
assert.deepEqual(placeData.suggestions.map((s) => s.name), ['Portland', 'Oregon']);
assert.equal(events.at(-1), false);

console.log('search fetch overrides tests passed');
