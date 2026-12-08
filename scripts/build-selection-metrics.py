#!/usr/bin/env python3
"""precompute OR/WA land coverage and exclusive land designation shares

run with the QGIS bundled Python/GDAL runtime; source downloads are cached in
outputs/source-cache so repeat builds use the same Census hydro snapshot

a division's land mix is measured on its covered land only (the part inside at
least one camera viewshed), and a camera's on its own viewshed

results are cached there too, so a run after adding or changing a few viewsheds
only recomputes the divisions those viewsheds touch and the cameras with new
geometries; a change to the land, water or ownership inputs rebuilds everything,
and --full ignores the cache
"""
from __future__ import annotations

import argparse
import hashlib
import json
import math
from pathlib import Path
from urllib.parse import urlencode
from urllib.request import urlopen

from osgeo import ogr
from pyproj import Transformer
from shapely import (STRtree, area, box, disjoint_subset_union_all, from_wkb,
                     intersection, is_empty, make_valid, union_all)
from shapely.errors import GEOSException
from shapely.geometry import shape, mapping
from shapely.ops import transform
from shapely.validation import explain_validity

from camera_providers import PROVIDERS, output_dir

ROOT = Path(__file__).resolve().parents[1]
DIVISIONS = ROOT / 'data/source/divisions'
# every official provider's web viewsheds; area coverage counts all of them together
VIEWSHEDS = tuple(output_dir(provider) / 'mapbox/camera_viewsheds_web_epsg5070.gpkg' for provider in PROVIDERS)
# report and CSV split coverage by provider, keyed by the web package's output folder
PROVIDER_FOLDER_PREFIX = 'gdal_viewsheds_'
# published manifests name every viewshed the map shows; metrics must cover the same set
MANIFESTS = ROOT / 'data/live'
MASK = ROOT / 'data/source/pacific-northwest-land-mask.geojson'
HYDRO_CACHE = ROOT / 'outputs/source-cache/census-areal-hydro-2025.geojsonl'
PADUS_FEE_CACHE = ROOT / 'outputs/source-cache/padus-4.1-or-wa-fee-5070.geojsonl'
CAMERA_OUT = ROOT / 'data/live/camera-coverage.json'
CACHE = ROOT / 'outputs/source-cache/selection-metrics-cache.json'
# bump when a change to the math makes cached results stale
# 2: division land mixes measure covered land instead of the whole division
CACHE_VERSION = 2
HYDRO_URL = 'https://tigerweb.geo.census.gov/arcgis/rest/services/TIGERweb/Hydro/MapServer/1'
ENVELOPE = '-124.8,41.8,-116.3,49.1'
TYPES = ('state', 'county', 'house', 'us-house', 'senate', 'utility',
         'national-forest', 'national-park', 'federal-land', 'tribal-land',
         'odf-protection-district', 'rfpa', 'wa-dnr-region',
         'wildland-fire-unit')
EXPECTED_COUNTS = {
    'state': 2, 'county': 75, 'house': 109, 'us-house': 16, 'senate': 79,
    'utility': 5, 'national-forest': 26, 'national-park': 14,
    'federal-land': 8, 'tribal-land': 66, 'odf-protection-district': 13,
    'rfpa': 29, 'wa-dnr-region': 7, 'wildland-fire-unit': 9,
}
# names shown in the viewshed runner while each metric builds
LABELS = {
    'state': 'states', 'county': 'counties', 'house': 'state house districts',
    'us-house': 'U.S. house districts', 'senate': 'state senate districts',
    'utility': 'utilities', 'national-forest': 'national forests',
    'national-park': 'national parks', 'federal-land': 'federal land',
    'tribal-land': 'tribal land', 'odf-protection-district': 'ODF protection districts',
    'rfpa': 'rangeland fire protection associations',
    'wa-dnr-region': 'WA DNR regions',
    'wildland-fire-unit': 'US Wildland Fire Service units',
}
CAMERA_LABEL = 'camera viewsheds'
PROGRESS_PREFIX = '@@METRICS@@'
TO_5070 = Transformer.from_crs(4326, 5070, always_xy=True).transform
UNAVAILABLE_COVERAGE = 'Coverage unavailable'
SIMPLIFY_TOLERANCE_M = 2.0
MAX_SIMPLIFY_AREA_CHANGE = 0.0005
# how far a division's covered geometry may differ from its covered area figure, which
# comes from inclusion-exclusion over provider overlaps instead of a union
MAX_COVERED_AREA_DIFF_M2 = 10_000
MAX_COVERED_AREA_DIFF = 0.001
PADUS_FEE_URL = ('https://services.arcgis.com/v01gqwM5QqNysAAi/arcgis/rest/services/'
                 'Fee_Managers_PADUS/FeatureServer/0')
FEE_LABELS = {
    'TRIB': 'Tribal fee land',
    'STAT': 'State land',
    'LOC': 'Local government land',
    'DIST': 'Local government land',
    'NGO': 'Nonprofit open space',
    'PVT': 'Mapped private open space',
}


def federal_label(code):
    return ('National Park Service land' if code == 'NPS'
            else 'U.S. Forest Service land' if code == 'USFS'
            else 'Other federal land')


def padus_fee_label(properties):
    owner_type = properties['Own_Type']
    if owner_type == 'FED':
        return federal_label(properties.get('Own_Name'))
    return FEE_LABELS.get(owner_type)


def digest(path: Path) -> str:
    h = hashlib.sha256()
    with path.open('rb') as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b''):
            h.update(chunk)
    return h.hexdigest()


class CategoryIndex:
    """spatial index for exact, selection-local category intersections"""

    def __init__(self, geometries):
        self.geometries = []
        for geometry in geometries:
            if geometry is None or geometry.is_empty:
                continue

            simplified = geometry.simplify(SIMPLIFY_TOLERANCE_M,
                                           preserve_topology=True)
            geom_area = geometry.area
            change = abs(simplified.area - geom_area) / geom_area if geom_area else 1.0
            self.geometries.append(
                simplified if simplified.is_valid and change <= MAX_SIMPLIFY_AREA_CHANGE
                else geometry)
        self.tree = STRtree(self.geometries) if self.geometries else None

    def intersection(self, selection):
        if self.tree is None or selection.is_empty:
            return None

        indexes = self.tree.query(selection, predicate='intersects')
        if not len(indexes):
            return None

        candidates = [self.geometries[int(i)] for i in indexes]
        pieces = intersection(selection, candidates)
        pieces = pieces[(~is_empty(pieces)) & (area(pieces) > 0)]

        return disjoint_subset_union_all(pieces) if len(pieces) else None


def project(geometry):
    result = transform(TO_5070, polygonal(shape(geometry)))
    return result if result.is_valid else polygonal(make_valid(result))


def polygonal(geometry):
    if geometry.is_valid and geometry.geom_type in ('Polygon', 'MultiPolygon'):
        return geometry

    repaired = make_valid(geometry) if not geometry.is_valid else geometry
    if repaired.geom_type in ('Polygon', 'MultiPolygon'):
        return repaired

    parts = [part for part in getattr(repaired, 'geoms', ())
             if part.geom_type in ('Polygon', 'MultiPolygon')]

    if not parts:
        raise ValueError('geometry has no polygonal component')

    return union_all(parts)


def repair_feature_geometry(feature):
    source = shape(feature['geometry'])
    identifier = feature.get('id')

    if source.is_empty or source.area <= 0:
        raise ValueError(f'{identifier} geometry has no area')

    candidate = source if source.is_valid else polygonal(source)
    if candidate.is_empty or candidate.area <= 0:
        raise ValueError(f'{identifier} geometry has no area')

    encoded = mapping(candidate)
    roundtrip = shape(encoded)

    if not roundtrip.is_valid:
        candidate = polygonal(roundtrip)
        encoded = mapping(candidate)
        roundtrip = shape(encoded)

    if (roundtrip.geom_type not in ('Polygon', 'MultiPolygon')
            or not roundtrip.is_valid or roundtrip.is_empty or roundtrip.area <= 0):
        raise ValueError(
            f'{identifier} remains invalid after repair: {explain_validity(roundtrip)}')

    if encoded != feature['geometry']:
        feature['geometry'] = encoded
        feature['bbox'] = list(candidate.bounds)


def fetch_hydro(path: Path) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    pending = path.with_suffix('.partial')
    offset = 0

    with pending.open('w') as output:
        while True:
            params = dict(where='1=1', geometry=ENVELOPE,
                          geometryType='esriGeometryEnvelope', inSR='4326',
                          spatialRel='esriSpatialRelIntersects', outFields='OBJECTID',
                          orderByFields='OBJECTID',
                          returnGeometry='true', outSR='5070', geometryPrecision='0',
                          resultOffset=offset, resultRecordCount=1000, f='geojson')
            url = HYDRO_URL + '/query?' + urlencode(params)

            with urlopen(url, timeout=180) as response:
                data = json.load(response)

            if 'error' in data:
                raise RuntimeError(f'Census hydro query failed: {data["error"]}')

            features = data.get('features', [])
            if not features:
                break

            for feature in features:
                output.write(json.dumps(feature['geometry'], separators=(',', ':')) + '\n')

            offset += len(features)
            print(f'water polygons: {offset}', flush=True)

            if len(features) < 1000:
                break

    pending.replace(path)


def load_hydro(path: Path):
    if not path.exists():
        fetch_hydro(path)

    water = []

    with path.open() as source:
        for line in source:
            if not line.strip():
                continue

            geometry = shape(json.loads(line))
            if geometry.is_empty or geometry.area <= 0:
                continue

            repaired = geometry if geometry.is_valid else make_valid(geometry)
            water.append(polygonal(repaired))

    if not water:
        raise ValueError(f'hydro cache is empty or has no polygonal area: {path}')

    print(f'unioning {len(water)} water polygons', flush=True)

    return union_all(water)


def published_viewshed_ids(directory: Path):
    ids = set()
    for path in sorted(directory.glob('*-viewshed-manifest.json')):
        for entry in json.loads(path.read_text())['viewsheds']:
            if entry.get('web_geojson'):
                ids.add(entry['viewshed_id'])
    return ids


def check_published_viewsheds(individual, published):
    """guards against a missing provider or a manifest that was never published"""
    missing = sorted(published - set(individual))
    unpublished = sorted(set(individual) - published)
    if missing or unpublished:
        raise RuntimeError(
            'viewsheds do not match the published manifests'
            + (f'; missing from --viewsheds: {missing}' if missing else '')
            + (f'; not in a data/live/ manifest: {unpublished}' if unpublished else ''))


def load_all_viewsheds(paths):
    """each provider's dissolved coverage, one id -> viewshed lookup, and the
    provider of each viewshed"""
    coverages = {}
    individual = {}
    owners = {}

    for path in paths:
        coverage, provider_viewsheds = load_viewsheds(path)
        duplicates = individual.keys() & provider_viewsheds.keys()

        if duplicates:
            raise ValueError(f'viewshed IDs repeat across providers: {sorted(duplicates)}')

        coverages[provider_key(path)] = coverage
        individual.update(provider_viewsheds)
        owners.update(dict.fromkeys(provider_viewsheds, provider_key(path)))

    return coverages, individual, owners


def provider_key(path: Path):
    """outputs/gdal_viewsheds_pano/mapbox/x.gpkg -> pano"""
    return path.parent.parent.name.removeprefix(PROVIDER_FOLDER_PREFIX)


def clip(selection, geometry):
    overlap = selection.intersection(geometry)
    return overlap if overlap.is_valid else make_valid(overlap)


def overlap_areas(clipped):
    """the area of the union of clipped and of the part of each only it covers

    Uses inclusion-exclusion over the intersections of every group of providers:
    the union is the sum of each group's overlap, added for odd-sized groups and
    subtracted for even-sized ones, and a provider's exclusive part is the same
    sum over the groups that include it. On a whole state this is about 4x faster
    than unioning and differencing the clipped coverage, since intersections only
    build the shared parts.
    """
    covered = 0.0
    exclusive = dict.fromkeys(clipped, 0.0)
    # where coverages only touch the selection or each other, intersections also hold
    # lines and points, which add no area and which GEOS can't intersect further
    shapes = {provider: polygonal(own) for provider, own in clipped.items()
              if not own.is_empty and own.area > 0}
    providers = list(shapes)
    # (providers in the group, index of its last provider, their shared coverage)
    groups = [((provider,), i, shapes[provider]) for i, provider in enumerate(providers)]

    while groups:
        larger = []

        for members, last, shared in groups:
            sign = 1 if len(members) % 2 else -1
            covered += sign * shared.area
            for provider in members:
                exclusive[provider] += sign * shared.area

            for i in range(last + 1, len(providers)):
                overlap = clip(shared, shapes[providers[i]])
                if not overlap.is_empty and overlap.area > 0:
                    larger.append(((*members, providers[i]), i, polygonal(overlap)))

        groups = larger

    # floating-point cancellation can leave a tiny negative instead of zero
    return max(covered, 0.0), {provider: max(value, 0.0) for provider, value in exclusive.items()}


def selection_coverage(selection, coverages):
    """the selection's coverage by all providers together, plus each provider's own
    coverage and the part only it covers

    Each provider is clipped to the selection first, so the overlaps between
    providers only handle the coverage inside it. Providers can overlap, so their
    own coverage can add to more than the total; the exclusive parts plus the
    overlap add to exactly the total.
    """
    area = selection.area
    if not math.isfinite(area) or area <= 0:
        raise ValueError('selected land area must be positive and finite')

    clipped = {provider: clip(selection, coverage) for provider, coverage in coverages.items()}

    covered, exclusive_areas = overlap_areas(clipped)

    rows = []

    for provider, own in clipped.items():
        exclusive = exclusive_areas[provider]
        own_fields = coverage_fields(area, own.area)
        exclusive_fields = coverage_fields(area, exclusive)
        rows.append({'provider': provider,
                     'cameraViewshedAreaSqKm': own_fields['cameraViewshedAreaSqKm'],
                     'cameraViewshedCoveragePct': own_fields['cameraViewshedCoveragePct'],
                     'exclusiveAreaSqKm': exclusive_fields['cameraViewshedAreaSqKm'],
                     'exclusiveCoveragePct': exclusive_fields['cameraViewshedCoveragePct']})

    return coverage_fields(area, covered), rows


def geometry_hash(geometry):
    """a viewshed's identity in the cache; any change to its shape changes it"""
    return hashlib.sha256(geometry.wkb).hexdigest()


def feature_hash(feature):
    return hashlib.sha256(json.dumps(feature['geometry'], sort_keys=True,
                                     separators=(',', ':')).encode()).hexdigest()


def land_key(inputs):
    """everything a land mix or land area depends on besides the selection itself"""
    parts = [CACHE_VERSION, SIMPLIFY_TOLERANCE_M, MAX_SIMPLIFY_AREA_CHANGE,
             inputs['coastalMaskSha256'], inputs['hydroSha256'], inputs['padusFeeSha256'],
             *(digest(DIVISIONS / name) for name in
               ('state.geojson', 'tribal-land.geojson', 'federal-land.geojson'))]
    return hashlib.sha256(json.dumps(parts).encode()).hexdigest()


def load_cache(path: Path, key, full):
    """the previous run's results, or an empty cache when the land inputs changed"""
    empty = {'landKey': key, 'kinds': {}, 'cameras': {}}
    if full or not path.exists():
        return empty

    try:
        cache = json.loads(path.read_text())
    except json.JSONDecodeError:
        return empty

    return cache if cache.get('landKey') == key else empty


def save_cache(path: Path, cache):
    path.parent.mkdir(parents=True, exist_ok=True)
    pending = path.with_suffix('.partial')
    pending.write_text(json.dumps(cache, separators=(',', ':')))
    pending.replace(path)


def viewshed_state(individual, owners, coverages):
    """what a division's coverage was computed from, so the next run can tell what changed"""
    return {'viewsheds': {identifier: [owners[identifier], geometry_hash(geometry), list(geometry.bounds)]
                          for identifier, geometry in individual.items()},
            'coverage': {provider: geometry_hash(coverage) for provider, coverage in coverages.items()}}


def changed_area(previous, current, individual):
    """an index of the viewsheds that were added, removed, moved to another provider
    or reshaped since previous; None when every division has to be recomputed

    A removed or old shape is only known by its bounds, which is a safe overestimate.
    """
    if previous is None or previous['coverage'].keys() != current['coverage'].keys():
        return None

    shapes = []
    changed_providers = set()

    for identifier in previous['viewsheds'].keys() | current['viewsheds'].keys():
        old = previous['viewsheds'].get(identifier)
        new = current['viewsheds'].get(identifier)

        if old == new:
            continue

        if new:
            shapes.append(individual[identifier])
            changed_providers.add(new[0])
        if old:
            shapes.append(box(*old[2]))
            changed_providers.add(old[0])

    # a provider's dissolved coverage can only change through its own viewsheds
    for provider, coverage_hash in current['coverage'].items():
        if coverage_hash != previous['coverage'][provider] and provider not in changed_providers:
            return None

    return STRtree(shapes) if shapes else STRtree([])


def touches_change(changed, polygon):
    return len(changed.query(polygon, predicate='intersects')) > 0


def load_viewsheds(path: Path):
    dataset = ogr.Open(str(path))
    if dataset is None:
        raise FileNotFoundError(path)

    coverage_layer = dataset.GetLayerByName('camera_viewshed_coverage')
    if coverage_layer is None or coverage_layer.GetFeatureCount() != 1:
        raise ValueError('camera coverage layer must contain one dissolved feature')

    spatial_reference = coverage_layer.GetSpatialRef()
    if spatial_reference is None or spatial_reference.GetAuthorityCode(None) != '5070':
        raise ValueError('camera coverage layer must use EPSG:5070')

    coverage_feature = coverage_layer.GetNextFeature()
    if coverage_feature is None or coverage_feature.GetGeometryRef() is None:
        raise ValueError('camera coverage layer has no geometry')

    coverage = from_wkb(bytes(coverage_feature.GetGeometryRef().ExportToWkb()))
    individual = {}
    layer = dataset.GetLayerByName('camera_viewsheds')

    if layer is None:
        raise ValueError('camera viewshed layer is missing')

    for feature in layer:
        identifier = feature.GetField('viewshed_id')
        geometry_ref = feature.GetGeometryRef()
        if not identifier or geometry_ref is None or geometry_ref.IsEmpty():
            raise ValueError('camera viewshed has no ID or geometry')
        individual[identifier] = from_wkb(bytes(geometry_ref.ExportToWkb()))

    if len(individual) != layer.GetFeatureCount():
        raise ValueError('camera viewshed IDs must be unique')

    return coverage, individual


def load_category(path: Path, land):
    if not path.exists():
        return None

    features = json.loads(path.read_text())['features']
    geometries = [project(f['geometry']).intersection(land) for f in features]
    geometries = [g for g in geometries if not g.is_empty]

    return union_all(geometries) if geometries else None


def load_federal_categories(path: Path, land):
    features = json.loads(path.read_text())['features']
    grouped = {'National Park Service land': [],
               'U.S. Forest Service land': [], 'Other federal land': []}
    for feature in features:
        # matched by id because the display names are option labels
        manager = feature['properties']['divisionId'].split(':')[1]
        # the source service also includes DOD and some OTHF proclamation
        # boundaries; fee-only versions of other agencies come from PAD-US Fee
        # DOI repeats BLM, FWS and NPS, so it would double count here
        if manager in ('DOD', 'OTHF', 'DOI'):
            continue
        grouped[federal_label(manager)].append(project(feature['geometry']).intersection(land))
    return [(label, union_all(geometries)) for label, geometries in grouped.items()]


def load_padus_fee_categories(path: Path):
    if not path.exists():
        raise FileNotFoundError(f'{path}; run scripts/fetch-padus-fee.py first')

    labels = ('National Park Service land', 'U.S. Forest Service land',
              'Other federal land', *dict.fromkeys(FEE_LABELS.values()))
    grouped = {label: [] for label in labels}
    counts = {label: 0 for label in grouped}
    dropped = []

    with path.open() as stream:
        for line in stream:
            feature = json.loads(line)
            label = padus_fee_label(feature['properties'])

            if label is None:
                continue

            if feature['geometry'] is None:
                if feature['properties']['Own_Name'] != 'BLM':
                    raise ValueError(f"unexpected null PAD-US fee geometry: {feature['properties']['OBJECTID']}")
                dropped.append(feature['properties']['OBJECTID'])
                continue

            geometry = shape(feature['geometry'])
            if geometry.is_empty or geometry.area <= 0:
                dropped.append(feature['properties']['OBJECTID'])
                continue

            if not geometry.is_valid:
                try:
                    geometry = polygonal(make_valid(geometry))
                except (GEOSException, ValueError):
                    geometry = geometry.buffer(0)

            if geometry.is_empty or geometry.area <= 0:
                dropped.append(feature['properties']['OBJECTID'])
                continue

            grouped[label].append(geometry)
            counts[label] += 1

    print('PAD-US fee parcels by category:', counts, flush=True)

    if dropped:
        print('dropped zero-area PAD-US fee parcels:', dropped, flush=True)

    return [(label, CategoryIndex(geometries))
            for label, geometries in grouped.items() if geometries]


def area_sqkm(area_m2):
    value = round(area_m2 / 1e6, 3)
    if area_m2 > 0 and value == 0:
        return 0.001
    return value


def mix_for(geometry, total, designation):
    if total <= 0:
        return []

    rows = []
    claimed = []

    for label, category in designation:
        if category is None:
            continue

        raw_share = (category.intersection(geometry)
                 if isinstance(category, CategoryIndex)
                 else geometry.intersection(category))

        if raw_share is None or raw_share.is_empty:
            continue

        share = raw_share

        for earlier in claimed:
            if share.is_empty:
                break
            if share.intersects(earlier):
                share = share.difference(earlier)

        claimed.append(raw_share)

        if share.is_empty:
            continue

        area = max(0.0, share.area)
        if area:
            rows.append((label, area))

    # shares are clipped to the geometry, so more than its area means a category leaked out
    named = sum(area for _, area in rows)
    if named > total * (1 + 1e-6) + 1:
        raise ValueError(f'land shares total {named:.0f} m², more than the {total:.0f} m² measured')

    rows.append(('Other/unclassified', max(0.0, total - named)))
    # remainder comes from the rounded prior shares so printed figures total 100%
    result = [{'label': label, 'percentage': round(area / total * 100, 2),
               'areaSqKm': area_sqkm(area)} for label, area in rows[:-1]]
    result.append({'label': 'Other/unclassified',
                   'percentage': round(100 - sum(row['percentage'] for row in result), 2),
                   'areaSqKm': area_sqkm(rows[-1][1])})

    return result


def coverage_fields(area, covered):
    covered = min(area, max(0.0, covered))

    return {
        'landAreaSqKm': area_sqkm(area),
        'cameraViewshedAreaSqKm': area_sqkm(covered) if covered else 0.0,
        'cameraViewshedCoveragePct': round(covered / area * 100, 2),
    }


def covered_land(selected, coverage, covered):
    """the part of selected inside at least one viewshed, checked against the covered
    area selection_coverage reported so the land mix measures the same land"""
    if covered <= 0:
        return None

    geometry = polygonal(clip(selected, coverage))
    difference = abs(geometry.area - covered)
    if difference > max(MAX_COVERED_AREA_DIFF_M2, covered * MAX_COVERED_AREA_DIFF):
        raise ValueError(f'covered land is {geometry.area:.0f} m², '
                         f'but the coverage figure is {covered:.0f} m²')

    return geometry


def report(args, step, total, label, done, count):
    """tells the viewshed runner which metric is building and how far along it is"""
    if args.json_progress:
        print(PROGRESS_PREFIX + json.dumps({'step': step, 'total': total, 'label': label,
                                            'done': done, 'count': count}), flush=True)


def intersect_land(geometry, land, state_land):
    """clips a projected geometry to coastal land, falling back to state land minus hydro"""
    selected = geometry.intersection(land)
    selected_area = selected.area

    if not math.isfinite(selected_area) or selected_area <= 0:
        # generalized country coastlines can miss true OR/WA land by a few
        # hundred meters; keep those records against state land minus hydro
        selected = geometry.intersection(state_land)
        selected_area = selected.area

    return selected, selected_area


def write_compact_json(path: Path, payload) -> None:
    rendered = json.dumps(payload, ensure_ascii=False, allow_nan=False,
                          separators=(',', ':')) + '\n'
    path.write_text(rendered)


def load_land_and_designations(args):
    mask = json.loads(args.mask.read_text())['features'][0]['geometry']
    coastal_land = project(mask)
    state_features = json.loads((DIVISIONS / 'state.geojson').read_text())['features']
    orwa = union_all([project(feature['geometry']) for feature in state_features])
    water = load_hydro(args.hydro_cache)
    land = coastal_land.intersection(orwa).difference(water)
    state_land = orwa.difference(water)

    if land.is_empty or land.area <= 0:
        raise RuntimeError('regional land footprint is empty')

    print('land footprint km²:', round(land.area / 1e6), flush=True)
    print('loading tribal reservation and trust boundaries', flush=True)
    tribal_area = load_category(DIVISIONS / 'tribal-land.geojson', state_land)
    print('loading federal fee ownership', flush=True)
    federal = dict(load_federal_categories(DIVISIONS / 'federal-land.geojson', state_land))
    print('loading PAD-US fee ownership', flush=True)
    fee_by_label = dict(load_padus_fee_categories(args.padus_fee_cache))

    for label in ('National Park Service land', 'U.S. Forest Service land',
                  'Other federal land'):
        federal[label] = CategoryIndex(
            [federal[label], *fee_by_label[label].geometries])

    designation = [
        ('Tribal reservation/trust area', CategoryIndex([tribal_area])),
        ('Tribal fee land', fee_by_label['Tribal fee land']),
        *federal.items(),
        *((label, fee_by_label[label]) for label in (
            'State land', 'Local government land', 'Nonprofit open space',
            'Mapped private open space')),
    ]
    designation_sources = {
        'tribalArea': json.loads((DIVISIONS / 'tribal-land.geojson').read_text())['metadata']['source'],
        'federalFee': json.loads((DIVISIONS / 'federal-land.geojson').read_text())['metadata']['source'],
        'otherFee': PADUS_FEE_URL,
    }
    designation_note = ('Tribal reservation/trust area is a jurisdictional boundary. '
                        'All other named categories are mapped fee parcels; '
                        'Other/unclassified includes unmapped private land and source gaps.')
    return land, state_land, designation, designation_sources, designation_note


def update_camera_metrics(args, steps, individual, current_state, land, state_land,
                          designation, designation_sources, designation_note, inputs, cache):
    camera_data = json.loads(CAMERA_OUT.read_text()) if CAMERA_OUT.exists() else {'viewsheds': {}}
    viewsheds = camera_data.setdefault('viewsheds', {})
    camera_cache = {}

    for i, (identifier, geometry) in enumerate(individual.items()):
        report(args, steps, steps, CAMERA_LABEL, i + 1, len(individual))
        shape_hash = current_state['viewsheds'][identifier][1]
        land_fields = cache['cameras'].get(shape_hash)

        if land_fields is None:
            selection, selected_area = intersect_land(geometry, land, state_land)
            land_fields = {'landAreaSqKm': area_sqkm(selected_area) if selected_area > 0 else 0.0,
                           'landMix': mix_for(selection, selected_area, designation) if selected_area > 0 else []}

        camera_cache[shape_hash] = land_fields
        result = viewsheds.setdefault(identifier, {})
        result.update({**land_fields, 'coverageAvailable': True, 'status': 'complete'})
        result.pop('coverageMessage', None)

    unavailable = []

    for identifier, result in viewsheds.items():
        if identifier in individual:
            continue

        result['coverageAvailable'] = False
        result['landAreaSqKm'] = None
        result['landMix'] = []
        result['coverageMessage'] = UNAVAILABLE_COVERAGE
        result.setdefault('status', 'unavailable')
        unavailable.append(identifier)

    camera_meta = {
        'schemaVersion': 1, 'areaCrs': 'EPSG:5070',
        'denominator': 'individual viewshed land footprint',
        'hydroVintage': '2025-01-01', 'inputSha256': inputs,
        'designationPriority': [label for label, _ in designation],
        'designationSources': designation_sources,
        'designationNote': designation_note,
        'designationGeometrySimplificationM': SIMPLIFY_TOLERANCE_M,
        'maxAcceptedSimplificationAreaChangePct': MAX_SIMPLIFY_AREA_CHANGE * 100,
        'coverageAvailableCount': len(individual),
        'unavailableViewsheds': sorted(unavailable),
    }
    camera_data['metadata'] = camera_meta
    pending = camera_data.get('coverageMetadata')

    if isinstance(pending, dict):
        pending.update(camera_meta)
        pending['status'] = 'complete'
        pending['note'] = (
            'Cameras without an individual viewshed stay Coverage unavailable; '
            'missing coverage is never stored as 0%.')

    write_compact_json(CAMERA_OUT, camera_data)
    cache['cameras'] = camera_cache
    save_cache(args.cache, cache)
    print('camera viewsheds:', len(individual), 'unavailable:', unavailable, flush=True)


def run(args):
    provider_coverages, individual, owners = load_all_viewsheds(args.viewsheds)
    print('loaded viewsheds:', len(individual), flush=True)
    # checked before anything is written, so a mismatch leaves the data untouched
    check_published_viewsheds(individual, published_viewshed_ids(MANIFESTS))
    land, state_land, designation, designation_sources, designation_note = load_land_and_designations(args)
    inputs = {'coastalMaskSha256': digest(args.mask),
              'hydroSha256': digest(args.hydro_cache),
              'viewshedsSha256': {
                  path.parent.parent.name: digest(path) for path in args.viewsheds
              },
              'padusFeeSha256': digest(args.padus_fee_cache)}
    cache = load_cache(args.cache, land_key(inputs), args.full)
    # every provider's viewsheds as one shape, built only once a division needs it
    all_coverage = None
    current_state = viewshed_state(individual, owners, provider_coverages)
    kinds = tuple(args.only) if args.only else TYPES
    divisions = []

    for kind in kinds:
        path = DIVISIONS / f'{kind}.geojson'
        if not path.exists():
            continue
        data = json.loads(path.read_text())
        if data['features']:
            divisions.append((kind, path, data))

    # every division type plus the per-camera metrics
    steps = len(divisions) + 1

    for step, (kind, path, data) in enumerate(divisions, start=1):
        retained = []
        skipped = []
        previous = cache['kinds'].get(kind)
        changed = changed_area(previous and previous['state'], current_state, individual)
        cached_features = previous['features'] if previous else {}
        kind_cache = {'state': current_state, 'features': {}}
        recomputed = 0

        for i, feature in enumerate(data['features']):
            report(args, step, steps, LABELS[kind], i + 1, len(data['features']))
            repair_feature_geometry(feature)
            polygon = project(feature['geometry'])
            shape_hash = feature_hash(feature)
            entry = cached_features.get(feature['id'])
            entry = entry if entry and entry['geometry'] == shape_hash else None

            # land overlap depends only on the land inputs, which the cache key covers
            if entry and 'skipped' in entry:
                skipped.append(entry['skipped'])
                kind_cache['features'][feature['id']] = entry
                continue

            # nothing that feeds this division's coverage changed since the cached run
            if entry and changed is not None and not touches_change(changed, polygon):
                feature['properties'].update(entry['metrics'])
                kind_cache['features'][feature['id']] = entry
                retained.append(feature)
                continue

            recomputed += 1
            selected, selected_area = intersect_land(polygon, land, state_land)

            if not math.isfinite(selected_area) or selected_area <= 0:
                if kind in ('national-forest', 'national-park', 'federal-land', 'tribal-land',
                            'wildland-fire-unit'):
                    record = {
                        'id': feature['id'],
                        'name': feature.get('properties', {}).get('name'),
                        'reason': 'no land overlap with OR/WA coastal mask minus Census hydrography',
                    }
                    skipped.append(record)
                    kind_cache['features'][feature['id']] = {'geometry': shape_hash, 'skipped': record}
                    continue
                raise ValueError(f'{kind}:{feature["id"]} has no land area')

            fields, providers = selection_coverage(selected, provider_coverages)
            if all_coverage is None:
                print('unioning camera coverage across providers', flush=True)
                all_coverage = polygonal(union_all(list(provider_coverages.values())))
            covered = covered_land(selected, all_coverage,
                                   fields['cameraViewshedAreaSqKm'] * 1e6)
            metrics = {**fields, 'providerCoverage': providers,
                       # shares of the covered land, so a division without coverage has none
                       'landMix': [] if covered is None else mix_for(covered, covered.area, designation)}
            feature['properties'].update(metrics)
            kind_cache['features'][feature['id']] = {'geometry': shape_hash, 'metrics': metrics}
            retained.append(feature)

            if i % 25 == 0:
                print(kind, i + 1, '/', len(data['features']), flush=True)

        if skipped:
            print(f'{kind} skipped empty-land features: {skipped}', flush=True)
            data.setdefault('metadata', {})['excludedEmptyLandFeatures'] = skipped
            # a combined option only lists the members that are still in the data
            dropped = {row['id'] for row in skipped}
            for feature in retained:
                members = feature['properties'].get('memberDivisionIds')
                if members is not None:
                    feature['properties']['memberDivisionIds'] = [
                        member for member in members if member not in dropped]

        expected = EXPECTED_COUNTS.get(kind)
        if expected is not None and len(retained) != expected:
            raise RuntimeError(
                f'{kind}: expected {expected} features, retained {len(retained)}'
                + (f', skipped {skipped}' if skipped else ''))

        data['features'] = retained
        data.setdefault('metadata', {}).update({
            'schemaVersion': 1, 'metricsStatus': 'complete',
            'landFootprint': 'regional coastal mask minus Census areal hydrography',
            'hydroVintage': '2025-01-01', 'areaCrs': 'EPSG:5070',
            'overlapHandling': 'dissolved camera viewshed coverage across all providers',
            'landMixDenominator': 'covered land inside at least one camera viewshed',
            'designationPriority': [label for label, _ in designation],
            'designationSources': designation_sources,
            'designationNote': designation_note,
            'designationGeometrySimplificationM': SIMPLIFY_TOLERANCE_M,
            'maxAcceptedSimplificationAreaChangePct': MAX_SIMPLIFY_AREA_CHANGE * 100,
            'inputSha256': inputs,
        })
        write_compact_json(path, data)
        # saved after each type, so an interrupted run keeps the types it finished
        cache['kinds'][kind] = kind_cache
        save_cache(args.cache, cache)
        print(kind, 'complete', len(retained), f'({recomputed} recomputed)', flush=True)

    update_camera_metrics(args, steps, individual, current_state, land, state_land,
                          designation, designation_sources, designation_note, inputs, cache)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--viewsheds', type=Path, nargs='+', default=list(VIEWSHEDS))
    parser.add_argument('--mask', type=Path, default=MASK)
    parser.add_argument('--hydro-cache', type=Path, default=HYDRO_CACHE)
    parser.add_argument('--padus-fee-cache', type=Path, default=PADUS_FEE_CACHE)
    parser.add_argument('--only', nargs='*', choices=TYPES,
                        help='limit division types; camera metrics still run')
    parser.add_argument('--cache', type=Path, default=CACHE)
    parser.add_argument('--full', action='store_true',
                        help='recompute everything instead of reusing cached results')
    parser.add_argument('--json-progress', action='store_true',
                        help='print machine-readable step progress for the viewshed runner')
    run(parser.parse_args())


if __name__ == '__main__':
    main()
