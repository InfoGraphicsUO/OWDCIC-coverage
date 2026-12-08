"""checks how the providers' public camera lists are matched to the mapped sites"""
from pathlib import Path
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts'))

import camera_inventory as inventory  # noqa: E402


def site(name, lon, lat, owner='Washington DNR', **props):
    return {'type': 'Feature', 'geometry': {'type': 'Point', 'coordinates': [lon, lat]},
            'properties': {'name': name, 'owner': owner, **props}}


def station(name, lon, lat, owner='Washington DNR', state='WA'):
    return {'id': name.lower(), 'name': name, 'longitude': lon, 'latitude': lat, 'owner': owner,
            'place': {'state': state}, 'link': f'https://example.test/station/{name.lower()}'}


class PanoStationTests(unittest.TestCase):
    def test_a_station_at_the_site_matches_even_with_another_name(self):
        matches = inventory.match_pano_stations([site('Nielton Hill', -123.8, 47.4)],
                                                [station('Neilton Hill', -123.8, 47.4)])
        self.assertEqual(matches['Nielton Hill']['name'], 'Neilton Hill')

    def test_a_station_kilometers_away_does_not_match(self):
        self.assertEqual(inventory.match_pano_stations([site('Maple', -122.0, 48.9)],
                                                       [station('Rebar', -122.5, 48.6)]), {})

    def test_another_owners_station_does_not_match(self):
        sites = [site('Mount Olive', -120.0, 48.0)]
        stations = [station('Mount Olive', -120.0, 48.0, owner='Avista Utilities')]
        self.assertEqual(inventory.match_pano_stations(sites, stations), {})

    def test_unmapped_stations_skip_other_states(self):
        stations = [station('Segelsen Ridge', -121.9, 48.3), station('Slater Butte', -123.4, 41.9, state='CA')]
        self.assertEqual([s['name'] for s in inventory.unmapped_pano_stations([], stations)], ['Segelsen Ridge'])


class AlertwestSiteTests(unittest.TestCase):
    def api_site(self, lon, lat, *names):
        return {'id': '1', 'point': (lon, lat), 'county': 'Baker', 'state': 'OR', 'names': set(names)}

    def test_a_shared_name_word_matches_a_few_km_away(self):
        api = self.api_site(-117.03, 44.88, 'Halfway_1', 'Halfway_2')
        self.assertTrue(inventory.same_alertwest_site(api, site('Halfway', -117.09, 44.86)))

    def test_a_different_name_a_few_km_away_does_not_match(self):
        api = self.api_site(-117.03, 44.88, 'Pine_Creek_1')
        self.assertFalse(inventory.same_alertwest_site(api, site('Halfway', -117.09, 44.86)))


if __name__ == '__main__':
    unittest.main()
