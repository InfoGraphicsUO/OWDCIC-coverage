"""small geometry cases for the land coverage and designation contract"""
import importlib.util
import json
import tempfile
from pathlib import Path
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts'))

try:
    from shapely.geometry import box, mapping
    from shapely import union_all
except ImportError:
    box = union_all = None


@unittest.skipIf(box is None, 'QGIS Shapely runtime not available')
class SelectionMetricsTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        path = Path(__file__).resolve().parents[1] / 'scripts/build-selection-metrics.py'
        spec = importlib.util.spec_from_file_location('selection_metrics', path)
        cls.module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(cls.module)

    def test_zero_partial_full_and_overlapping_viewsheds(self):
        selected = box(0, 0, 1000, 1000)
        cases = [
            (box(2000, 2000, 3000, 3000), 0),
            (box(0, 0, 500, 1000), 50),
            (box(0, 0, 1000, 1000), 100),
            (union_all([box(0, 0, 750, 1000), box(250, 0, 1000, 1000)]), 100),
        ]
        for coverage, expected in cases:
            with self.subTest(expected=expected):
                got, _ = self.module.selection_coverage(selected, {'alertwest': coverage})
                self.assertEqual(got['cameraViewshedCoveragePct'], expected)
                self.assertAlmostEqual(got['cameraViewshedAreaSqKm'], expected / 100)

    def test_provider_coverage_keeps_overlapping_providers_separate(self):
        selected = box(0, 0, 1000, 1000)
        coverages = {'alertwest': box(0, 0, 600, 1000), 'pano': box(400, 0, 1000, 1000),
                     'envirovision': box(5000, 0, 6000, 1000)}
        total, got = self.module.selection_coverage(selected, coverages)
        self.assertEqual(total['cameraViewshedCoveragePct'], 100)
        self.assertEqual([row['provider'] for row in got], ['alertwest', 'pano', 'envirovision'])
        self.assertEqual([row['cameraViewshedCoveragePct'] for row in got], [60, 60, 0])

        # 40% each is seen by one provider alone; the 20% overlap belongs to neither
        self.assertEqual([row['exclusiveCoveragePct'] for row in got], [40, 40, 0])
        self.assertNotIn('landAreaSqKm', got[0])
        self.assertEqual(self.module.provider_key(
            Path('outputs/gdal_viewsheds_envirovision/mapbox/camera_viewsheds_web_epsg5070.gpkg')), 'envirovision')

    def test_overlap_areas_match_unions_when_all_providers_overlap(self):
        clipped = {'alertwest': box(0, 0, 600, 600), 'pano': box(300, 0, 900, 600),
                   'envirovision': box(200, 300, 700, 1000), 'empty': box(0, 0, 0, 0)}
        covered, exclusive = self.module.overlap_areas(clipped)
        self.assertAlmostEqual(covered, union_all(list(clipped.values())).area)
        for provider, own in clipped.items():
            others = union_all([geometry for key, geometry in clipped.items() if key != provider])
            self.assertAlmostEqual(exclusive[provider], own.difference(others).area)

    def test_only_divisions_near_changed_viewsheds_are_recomputed(self):
        m = self.module
        individual = {'a': box(0, 0, 10, 10), 'b': box(100, 0, 110, 10)}
        owners = {'a': 'pano', 'b': 'pano'}
        coverages = {'pano': union_all(list(individual.values()))}
        before = m.viewshed_state(individual, owners, coverages)
        self.assertEqual(len(m.changed_area(before, before, individual).geometries), 0)
        self.assertIsNone(m.changed_area(None, before, individual))

        # b is reshaped and c is added; a division far from both keeps its numbers
        individual = {'a': individual['a'], 'b': box(100, 0, 120, 10), 'c': box(300, 0, 310, 10)}
        owners['c'] = 'pano'
        coverages = {'pano': union_all(list(individual.values()))}
        changed = m.changed_area(before, m.viewshed_state(individual, owners, coverages), individual)
        self.assertFalse(m.touches_change(changed, box(0, 0, 10, 10)))
        self.assertTrue(m.touches_change(changed, box(115, 0, 118, 5)))
        self.assertTrue(m.touches_change(changed, box(305, 0, 306, 5)))

        # a removed viewshed is known by its old bounds
        after = m.viewshed_state({'a': individual['a']}, owners, {'pano': individual['a']})
        changed = m.changed_area(m.viewshed_state(individual, owners, coverages), after, {'a': individual['a']})
        self.assertTrue(m.touches_change(changed, box(305, 0, 306, 5)))

    def test_coverage_change_without_a_viewshed_change_recomputes_everything(self):
        m = self.module
        individual = {'a': box(0, 0, 10, 10)}
        before = m.viewshed_state(individual, {'a': 'pano'}, {'pano': box(0, 0, 10, 10)})
        after = m.viewshed_state(individual, {'a': 'pano'}, {'pano': box(0, 0, 9, 10)})
        self.assertIsNone(m.changed_area(before, after, individual))
        # a new provider changes every division's provider split
        added = m.viewshed_state(individual, {'a': 'pano'}, {'pano': box(0, 0, 10, 10), 'alertwest': box(0, 0, 1, 1)})
        self.assertIsNone(m.changed_area(before, added, individual))

    def test_cache_is_dropped_when_land_inputs_change_or_full_is_asked(self):
        m = self.module
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / 'cache.json'
            m.save_cache(path, {'landKey': 'old', 'kinds': {'county': {}}, 'cameras': {}})
            self.assertEqual(m.load_cache(path, 'old', False)['kinds'], {'county': {}})
            self.assertEqual(m.load_cache(path, 'new', False)['kinds'], {})
            self.assertEqual(m.load_cache(path, 'old', True)['kinds'], {})

    def test_designation_priority_and_remainder_sum_to_100(self):
        selected = box(0, 0, 1000, 1000)
        designations = [
            ('Tribal land', box(0, 0, 500, 1000)),
            ('National Forest', box(250, 0, 750, 1000)),
        ]
        result = self.module.mix_for(selected, selected.area, designations)
        shares = {row['label']: row['percentage'] for row in result}
        self.assertEqual(shares['Tribal land'], 50)
        self.assertEqual(shares['National Forest'], 25)
        self.assertEqual(shares['Other/unclassified'], 25)
        self.assertAlmostEqual(sum(shares.values()), 100)

    def test_land_mix_measures_only_covered_land(self):
        m = self.module
        selected = box(0, 0, 1000, 1000)
        coverage = box(0, 0, 500, 1000)
        designations = [('State land', box(0, 0, 250, 1000)),
                        ('Other federal land', box(500, 0, 1000, 1000))]
        fields, _ = m.selection_coverage(selected, {'alertwest': coverage})
        covered = m.covered_land(selected, coverage, fields['cameraViewshedAreaSqKm'] * 1e6)
        self.assertEqual(covered.area, 500_000)

        # land outside the viewsheds never enters the shares
        shares = {row['label']: row for row in m.mix_for(covered, covered.area, designations)}
        self.assertEqual(shares['State land']['percentage'], 50)
        self.assertNotIn('Other federal land', shares)
        self.assertAlmostEqual(sum(row['areaSqKm'] for row in shares.values()),
                               fields['cameraViewshedAreaSqKm'])

        self.assertIsNone(m.covered_land(selected, box(2000, 2000, 3000, 3000), 0))
        with self.assertRaises(ValueError):
            m.covered_land(selected, coverage, 900_000)
        with self.assertRaises(ValueError):
            m.mix_for(covered, covered.area / 4, designations)

    def test_positive_area_does_not_round_to_zero_sqkm(self):
        # 400 m² is 0.0004 km², which has to show as the smallest nonzero value
        self.assertEqual(self.module.area_sqkm(400), 0.001)
        self.assertEqual(self.module.area_sqkm(1_500_000), 1.5)
        self.assertEqual(self.module.area_sqkm(0), 0.0)

    def test_padus_fee_uses_owner_type_and_keeps_unmapped_land_unknown(self):
        features = [
            ('STAT', box(0, 0, 1000, 1000)),
            ('LOC', box(1000, 0, 2000, 1000)),
            ('DIST', box(2000, 0, 3000, 1000)),
            ('PVT', box(3000, 0, 4000, 1000)),
            ('FED', box(4000, 0, 5000, 1000)),
        ]

        with tempfile.NamedTemporaryFile(mode='w+', suffix='.geojsonl') as cache:
            for owner_type, geometry in features:
                cache.write(json.dumps({
                    'type': 'Feature',
                    'properties': {'Own_Type': owner_type},
                    'geometry': mapping(geometry),
                }) + '\n')
            cache.flush()
            categories = dict(self.module.load_padus_fee_categories(Path(cache.name)))

        selected = box(0, 0, 6000, 1000)
        self.assertEqual(categories['State land'].intersection(selected).area, 1_000_000)
        self.assertEqual(categories['Local government land'].intersection(selected).area, 2_000_000)
        self.assertEqual(categories['Mapped private open space'].intersection(selected).area, 1_000_000)
        self.assertEqual(categories['Other federal land'].intersection(selected).area, 1_000_000)
        mix = self.module.mix_for(
            box(0, 0, 6000, 1000), 6_000_000,
            list(categories.items()))
        self.assertEqual(mix[-1]['label'], 'Other/unclassified')
        self.assertAlmostEqual(mix[-1]['percentage'], 100 / 6, places=1)

    def test_federal_chart_excludes_proclamation_manager_groups(self):
        geometry = mapping(box(-124, 42, -123.9, 42.1))
        features = [
            {'properties': {'divisionId': f'federal-land:{code}'}, 'geometry': geometry}
            for code in ('NPS', 'USFS', 'BLM', 'DOD', 'OTHF', 'DOI')
        ]

        with tempfile.NamedTemporaryFile(mode='w+', suffix='.geojson') as source:
            source.write(json.dumps({'features': features}))
            source.flush()
            categories = dict(self.module.load_federal_categories(
                Path(source.name), box(-5_000_000, 0, 5_000_000, 5_000_000)))

        self.assertGreater(categories['National Park Service land'].area, 0)
        self.assertGreater(categories['U.S. Forest Service land'].area, 0)
        self.assertEqual(categories['Other federal land'].area,
                         categories['National Park Service land'].area)

    def test_viewsheds_must_match_published_manifests(self):
        with tempfile.TemporaryDirectory() as directory:
            for provider, entries in (
                ('alertwest', [{'viewshed_id': 'a', 'web_geojson': 'web/a.geojson'},
                               {'viewshed_id': 'no-height', 'web_geojson': None}]),
                ('pano', [{'viewshed_id': 'pano-b', 'web_geojson': 'web/pano-b.geojson'}]),
            ):
                (Path(directory) / f'{provider}-viewshed-manifest.json').write_text(
                    json.dumps({'viewsheds': entries}))
            published = self.module.published_viewshed_ids(Path(directory))

        self.assertEqual(published, {'a', 'pano-b'})
        self.module.check_published_viewsheds({'a': None, 'pano-b': None}, published)

        with self.assertRaisesRegex(RuntimeError, r"missing from --viewsheds: \['pano-b'\]"):
            self.module.check_published_viewsheds({'a': None}, published)

        with self.assertRaisesRegex(RuntimeError, r"not in a data/live/ manifest: \['new'\]"):
            self.module.check_published_viewsheds({'a': None, 'pano-b': None, 'new': None}, published)

    def test_hydro_cache_rejects_empty_input(self):
        with tempfile.NamedTemporaryFile(mode='w+', suffix='.geojsonl') as cache:
            cache.write('\n')
            cache.flush()
            with self.assertRaisesRegex(ValueError, 'hydro cache is empty'):
                self.module.load_hydro(__import__('pathlib').Path(cache.name))


if __name__ == '__main__':
    unittest.main()
