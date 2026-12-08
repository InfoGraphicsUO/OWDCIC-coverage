"""validates the shipped map selection products as a set"""
import json
import math
from pathlib import Path
import sys
import unittest
from unittest import mock

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'scripts' / 'data-builders'))

import division_common  # noqa: E402
KINDS = ('state', 'county', 'house', 'us-house', 'senate', 'utility',
         'national-forest', 'national-park', 'federal-land', 'tribal-land',
         'odf-protection-district', 'rfpa', 'wa-dnr-region',
         'wildland-fire-unit')


EXPECTED_COUNTS = {
    'state': 2, 'county': 75, 'house': 109, 'us-house': 16, 'senate': 79,
    'utility': 5, 'national-forest': 26, 'national-park': 14,
    'federal-land': 8, 'tribal-land': 66, 'odf-protection-district': 13,
    'rfpa': 29, 'wa-dnr-region': 7, 'wildland-fire-unit': 9,
}

try:
    from shapely.geometry import shape
except ImportError:
    shape = None


class SelectionDataTests(unittest.TestCase):
    def test_all_categories_have_named_valid_complete_features(self):
        for kind in KINDS:
            with self.subTest(kind=kind):
                data = json.loads((ROOT / f'data/source/divisions/{kind}.geojson').read_text())
                self.assertTrue(data['features'])
                self.assertEqual(len(data['features']), EXPECTED_COUNTS[kind])
                meta = data['metadata']
                self.assertEqual(meta['schemaVersion'], 1)
                self.assertTrue(meta['source'])
                self.assertTrue(meta['sourceSha256'])
                self.assertTrue(meta.get('vintage'))
                self.assertEqual(meta['metricsStatus'], 'complete')
                self.assertEqual(
                    meta['landFootprint'],
                    'regional coastal mask minus Census areal hydrography',
                )
                self.assertEqual(meta['hydroVintage'], '2025-01-01')
                self.assertEqual(meta['areaCrs'], 'EPSG:5070')
                self.assertEqual(meta['landMixDenominator'],
                                 'covered land inside at least one camera viewshed')
                hashes = meta['inputSha256']
                self.assertTrue(hashes['coastalMaskSha256'])
                self.assertTrue(hashes['hydroSha256'])
                self.assertTrue(hashes['viewshedsSha256'])
                self.assertTrue(hashes['padusFeeSha256'])
                self.assertIn('mapped fee parcels', meta['designationNote'])
                ids = set()

                for feature in data['features']:
                    props = feature['properties']
                    self.assertEqual(feature['id'], props['divisionId'])
                    self.assertTrue(feature['id'].startswith(kind + ':'))
                    self.assertNotIn(feature['id'], ids)
                    ids.add(feature['id'])
                    self.assertTrue(props['name'])
                    self.assertIn(feature['geometry']['type'], ('Polygon', 'MultiPolygon'))
                    west, south, east, north = feature['bbox']
                    self.assertLess(west, east)
                    self.assertLess(south, north)
                    area = props['landAreaSqKm']
                    covered = props['cameraViewshedAreaSqKm']
                    percent = props['cameraViewshedCoveragePct']
                    self.assertTrue(all(math.isfinite(v) for v in (area, covered, percent)))
                    self.assertGreater(area, 0)
                    self.assertGreaterEqual(covered, 0)
                    self.assertLessEqual(covered, area + 0.001)
                    self.assertGreaterEqual(percent, 0)
                    self.assertLessEqual(percent, 100)
                    # land shares measure the covered land, so they add up to it
                    shares = props['landMix']
                    if covered == 0:
                        self.assertEqual(shares, [])
                        continue
                    self.assertEqual(shares[-1]['label'], 'Other/unclassified')
                    self.assertAlmostEqual(sum(row['percentage'] for row in shares), 100, places=1)
                    self.assertLessEqual(abs(sum(row['areaSqKm'] for row in shares) - covered),
                                         max(0.01, covered * 0.001))

    def test_expected_oregon_washington_options(self):
        state = json.loads((ROOT / 'data/source/divisions/state.geojson').read_text())
        self.assertEqual({f['properties']['name'] for f in state['features']},
                         {'Oregon', 'Washington'})
        categories = set(state['metadata']['designationPriority'])
        self.assertTrue({'State land', 'Local government land',
                         'Nonprofit open space', 'Mapped private open space',
                         'National Park Service land', 'U.S. Forest Service land'
                         } <= categories)
        self.assertNotIn('National Forest', categories)
        self.assertNotIn('National Park', categories)
        utility = json.loads((ROOT / 'data/source/divisions/utility.geojson').read_text())
        names = {f['properties']['name'] for f in utility['features']}
        self.assertTrue(any('Portland General Electric' in name for name in names))
        self.assertTrue(any('Pacific Power' in name for name in names))
        self.assertTrue(any('Puget Sound Energy' in name for name in names))
        self.assertTrue(any('Avista' in name for name in names))

        for feature in utility['features']:
            self.assertIn('Approximate', feature['properties']['boundaryQualifier'])

        meta = utility['metadata']
        self.assertIn('BPA', meta['coverageNote'])
        self.assertNotIn('exact', meta['coverageNote'].lower())
        self.assertEqual(meta['clippedTo'], 'data/source/or-wa-boundary.geojson')

    def assert_combined_disjoint_members(self, kind: str, combined_name: str):
        data = json.loads((ROOT / f'data/source/divisions/{kind}.geojson').read_text())
        combined = [f for f in data['features'] if 'memberDivisionIds' in f['properties']]
        self.assertEqual([f['properties']['name'] for f in combined], [combined_name])
        members = [f for f in data['features'] if f not in combined]
        self.assertEqual(combined[0]['properties']['memberDivisionIds'], [f['id'] for f in members])

        # members do not overlap, so the union measures the same land as their sum
        for key in ('landAreaSqKm', 'cameraViewshedAreaSqKm'):
            self.assertAlmostEqual(combined[0]['properties'][key],
                                   sum(f['properties'][key] for f in members), delta=0.1)
        return members

    def test_all_odf_districts_combines_every_district(self):
        self.assert_combined_disjoint_members('odf-protection-district', 'All ODF districts')

    def test_all_rfpas_combines_every_association(self):
        members = self.assert_combined_disjoint_members('rfpa', 'All RFPAs')
        self.assertEqual(len({f['properties']['name'] for f in members}), len(members))

    def test_all_wa_dnr_regions_combines_every_region(self):
        self.assert_combined_disjoint_members('wa-dnr-region', 'All WA DNR regions')

    def test_all_national_forests_combines_every_forest(self):
        data = json.loads((ROOT / 'data/source/divisions/national-forest.geojson').read_text())
        combined = [f for f in data['features'] if 'memberDivisionIds' in f['properties']]
        self.assertEqual([f['properties']['name'] for f in combined],
                         ['All National Forests', 'Oregon National Forests', 'Washington National Forests'])
        members = [f for f in data['features']
                   if f not in combined and 'partOfDivisionId' not in f['properties']]
        self.assertEqual(sorted(combined[0]['properties']['memberDivisionIds']),
                         sorted(f['id'] for f in members))

        # forest boundaries barely overlap, so the union is close to their sum
        for key in ('landAreaSqKm', 'cameraViewshedAreaSqKm'):
            total = sum(f['properties'][key] for f in members)
            self.assertLessEqual(combined[0]['properties'][key], total)
            self.assertGreater(combined[0]['properties'][key], total * 0.99)

    def test_state_national_forests_split_forests_at_the_state_line(self):
        data = json.loads((ROOT / 'data/source/divisions/national-forest.geojson').read_text())
        features = {f['id']: f['properties'] for f in data['features']}
        everything, oregon, washington = (features[f'national-forest:{key}'] for key in ('all', 'or', 'wa'))
        portions = [p for p in features.values() if 'partOfDivisionId' in p]

        # only forests that cross the line are split, and each split forest has one portion per state
        self.assertEqual(sorted(p['name'] for p in portions), [
            'Columbia River Gorge National Scenic Area (Oregon portion)',
            'Columbia River Gorge National Scenic Area (Washington portion)',
            'Umatilla National Forest (Oregon portion)',
            'Umatilla National Forest (Washington portion)',
        ])
        split = {p['partOfDivisionId'] for p in portions}
        for state in (oregon, washington):
            members = [features[i] for i in state['memberDivisionIds']]
            self.assertFalse(split & set(state['memberDivisionIds']), 'a split forest joins a state as its portion')
            self.assertTrue(all(m.get('partOfDivisionId') is None or m['state'] == state['state'] for m in members))

        # no forest land counts toward both states, so the states add up to all forests
        for key in ('landAreaSqKm', 'cameraViewshedAreaSqKm'):
            self.assertAlmostEqual(oregon[key] + washington[key], everything[key], delta=everything[key] * 0.005)

    def test_national_forest_is_clipped_to_the_project_boundary(self):
        data = json.loads((ROOT / 'data/source/divisions/national-forest.geojson').read_text())
        names = {feature['properties']['name'] for feature in data['features']}
        self.assertIn('Malheur National Forest', names)
        self.assertIn('Gifford Pinchot National Forest', names)
        # units with next to nothing inside OR/WA are dropped, not kept as slivers
        outside = {row['name'] for row in data['metadata']['excludedOutsideBoundaryFeatures']}

        for name in ('Nez Perce-Clearwater National Forest', 'Humboldt-Toiyabe National Forest',
                     'Payette National Forest', 'Six Rivers National Forest', 'Modoc National Forest'):
            self.assertIn(name, outside)
            self.assertNotIn(name, names)

        # what is kept lies inside the project boundary
        west, south, east, north = -124.85, 41.99, -116.46, 49.01

        for feature in data['features']:
            minx, miny, maxx, maxy = feature['bbox']
            self.assertGreaterEqual(minx, west)
            self.assertGreaterEqual(miny, south)
            self.assertLessEqual(maxx, east)
            self.assertLessEqual(maxy, north)

    def test_tribal_land_keeps_hoh_reservation(self):
        data = json.loads((ROOT / 'data/source/divisions/tribal-land.geojson').read_text())
        names = {feature['properties']['name'] for feature in data['features']}
        self.assertIn('Hoh Indian Reservation', names)

    def test_cameras_are_not_reported_as_zero_when_viewshed_is_missing(self):
        data = json.loads((ROOT / 'data/live/camera-coverage.json').read_text())
        # every published viewshed has coverage, so a publish without a metrics rebuild fails here
        published = {
            entry['viewshed_id']
            for path in (ROOT / 'data/live').glob('*-viewshed-manifest.json')
            for entry in json.loads(path.read_text())['viewsheds']
            if entry['status'] == 'complete'
        }
        self.assertEqual(set(data['viewsheds']), published)
        self.assertEqual(data['metadata']['areaCrs'], 'EPSG:5070')
        self.assertEqual(data['metadata']['denominator'], 'individual viewshed land footprint')
        unavailable = [key for key, result in data['viewsheds'].items() if not result['coverageAvailable']]
        self.assertEqual(unavailable, [])

        for result in data['viewsheds'].values():
            if result['coverageAvailable']:
                self.assertGreaterEqual(result['landAreaSqKm'], 0)
                self.assertNotEqual(result.get('coverageMessage'), 'Coverage unavailable')
                self.assertAlmostEqual(sum(x['percentage'] for x in result['landMix']), 100, places=1)
            else:
                self.assertIsNone(result['landAreaSqKm'])
                self.assertEqual(result['landMix'], [])
                self.assertEqual(result['coverageMessage'], 'Coverage unavailable')
                self.assertNotEqual(result.get('cameraViewshedCoveragePct'), 0)

    @unittest.skipIf(shape is None, 'QGIS Shapely runtime not available')
    def test_written_polygons_are_valid(self):
        for kind in KINDS:
            with self.subTest(kind=kind):
                data = json.loads((ROOT / f'data/source/divisions/{kind}.geojson').read_text())
                for feature in data['features']:
                    geometry = shape(feature['geometry'])
                    self.assertIn(geometry.geom_type, ('Polygon', 'MultiPolygon'))
                    self.assertTrue(geometry.is_valid, feature['id'])
                    self.assertFalse(geometry.is_empty)
                    self.assertGreater(geometry.area, 0)

    def test_map_copies_match_the_full_divisions(self):
        # scripts/data-builders/build-map-divisions.py must rerun after any division or metrics build
        options = json.loads((ROOT / 'data/live/map-divisions/options.json').read_text())
        for kind in KINDS:
            with self.subTest(kind=kind):
                full = json.loads((ROOT / f'data/source/divisions/{kind}.geojson').read_text())['features']
                copy = json.loads((ROOT / f'data/live/map-divisions/{kind}.geojson').read_text())['features']
                self.assertEqual([(f['id'], f['properties']) for f in copy],
                                 [(f['id'], f['properties']) for f in full])
                self.assertEqual([entry['divisionId'] for entry in options[kind]],
                                 [f['properties']['divisionId'] for f in full])


class DivisionCommonTests(unittest.TestCase):
    def test_slug_and_geojson_params_preserve_expected_format(self):
        self.assertEqual(division_common.slug('Central Oregon / East'), 'central-oregon-east')
        self.assertEqual(division_common.slug('  NW-Unit_01  '), 'nw-unit-01')
        params = division_common.geojson_params('OBJECTID,NAME', 'NAME', where="GACode = 'NW'")
        self.assertEqual(list(params.keys()), [
            'where', 'outFields', 'orderByFields', 'returnGeometry', 'outSR', 'geometryPrecision', 'f',
        ])
        self.assertEqual(params['where'], "GACode = 'NW'")
        self.assertEqual(params['f'], 'geojson')

    def test_polygon_coords_and_point_in_ring(self):
        ring = [[0.0, 0.0], [10.0, 0.0], [10.0, 10.0], [0.0, 10.0], [0.0, 0.0]]
        self.assertEqual(division_common.polygon_coords({'type': 'Polygon', 'coordinates': [ring]}), [[ring]])
        self.assertEqual(division_common.polygon_coords({'type': 'MultiPolygon', 'coordinates': [[ring]]}), [[ring]])
        self.assertTrue(division_common.point_in_ring((5.0, 5.0), ring))
        self.assertFalse(division_common.point_in_ring((15.0, 5.0), ring))

    def test_arcgis_post_query_retries_transient_errors(self):
        class FakeResponse:
            def __init__(self, payload):
                self._payload = payload

            def __enter__(self):
                return self

            def __exit__(self, *exc):
                return False

            def read(self):
                return json.dumps(self._payload).encode()

        calls = []

        def fake_urlopen(request, timeout=0):
            calls.append((request.full_url, request.data, timeout))
            if len(calls) == 1:
                raise OSError('temporary drop')
            return FakeResponse({'features': [{'id': 1}]})

        with mock.patch.object(division_common, 'urlopen', side_effect=fake_urlopen), \
                mock.patch.object(division_common.time, 'sleep') as sleep:
            result = division_common.arcgis_post_query('https://example.test/query', {'where': '1=1'})

        self.assertEqual(result, {'features': [{'id': 1}]})
        self.assertEqual(len(calls), 2)
        sleep.assert_called_once_with(1)

    @unittest.skipIf(shape is None, 'QGIS Shapely runtime not available')
    def test_division_and_combined_feature_preserve_property_order(self):
        from shapely.geometry import box

        first = division_common.division_feature('test-type', 'test-type:a', 'A', 'src-a', box(0, 0, 1, 1), state='OR')
        second = division_common.division_feature('test-type', 'test-type:b', 'B', 'src-b', box(1, 0, 2, 1), state='OR')
        combined = division_common.combined_feature('test-type', 'All test', [first, second], state='OR')
        self.assertEqual(list(combined['properties'].keys()), [
            'divisionId', 'divisionType', 'name', 'label', 'labelPoint', 'state', 'sourceFeatureId',
            'landAreaSqKm', 'cameraViewshedAreaSqKm', 'cameraViewshedCoveragePct', 'landMix', 'providerCoverage',
            'memberDivisionIds',
        ])
        self.assertEqual(combined['properties']['memberDivisionIds'], ['test-type:a', 'test-type:b'])

        # wildland-fire-unit places state after pending_metrics via extra
        unit = division_common.division_feature('wildland-fire-unit', 'wildland-fire-unit:u', 'U', 'gid', box(0, 0, 1, 1), extra={'state': 'WA'})
        self.assertEqual(list(unit['properties'].keys())[-1], 'state')


if __name__ == '__main__':
    unittest.main()
