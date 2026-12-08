#!/usr/bin/env python3
"""caches Oregon and Washington PAD-US 4.1 fee parcels in EPSG:5070"""
from __future__ import annotations

import argparse
import json
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parent / 'data-builders'))
from division_common import ROOT, arcgis_post_query  # noqa: E402

URL = ('https://services.arcgis.com/v01gqwM5QqNysAAi/arcgis/rest/services/'
       'Fee_Managers_PADUS/FeatureServer/0/query')
WHERE = "State_Nm IN ('OR','WA') AND FeatClass='Fee'"
FIELDS = 'OBJECTID,State_Nm,Own_Type,Own_Name,Mang_Type,Mang_Name,Unit_Nm'
OUTPUT = ROOT / 'outputs/source-cache/padus-4.1-or-wa-fee-5070.geojsonl'


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--output', type=Path, default=OUTPUT)
    args = parser.parse_args()
    args.output.parent.mkdir(parents=True, exist_ok=True)
    ids = arcgis_post_query(URL, {'where': WHERE, 'returnIdsOnly': 'true', 'f': 'json'})['objectIds']

    if not ids:
        raise RuntimeError('PAD-US returned no Oregon/Washington fee parcels')

    ids = sorted(ids)
    # written to a partial file first so a failed run never leaves a truncated cache
    pending = args.output.with_suffix('.partial')
    seen = set()

    with pending.open('w') as stream:
        # fetching by object id in batches of 100 keeps each response small
        for start in range(0, len(ids), 100):
            batch = ids[start:start + 100]
            data = arcgis_post_query(URL, {'objectIds': ','.join(map(str, batch)),
                                           'outFields': FIELDS, 'returnGeometry': 'true',
                                           # 5070 is the equal-area CRS the metrics use; precision 1 is whole meters
                                           'outSR': '5070', 'geometryPrecision': '1'})

            if data.get('crs', {}).get('properties', {}).get('name') != 'EPSG:5070':
                raise RuntimeError('PAD-US returned an unexpected CRS')

            for feature in data['features']:
                identifier = feature['properties']['OBJECTID']
                if identifier in seen:
                    raise RuntimeError(f'duplicate PAD-US OBJECTID {identifier}')
                seen.add(identifier)
                stream.write(json.dumps(feature, separators=(',', ':')) + '\n')

            if len(seen) % 1000 == 0 or start + 100 >= len(ids):
                print(f'cached {len(seen)} / {len(ids)} fee parcels', flush=True)

    if seen != set(ids):
        raise RuntimeError(f'PAD-US download is incomplete: {len(seen)} / {len(ids)}')

    pending.replace(args.output)
    print(args.output, flush=True)


if __name__ == '__main__':
    main()
