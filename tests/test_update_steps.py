"""checks the steps the GUI lists after a publishing run"""
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import time
import unittest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'scripts'))

import update_steps  # noqa: E402


class UpdateStepsTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name)
        self.started = time.time()

    def tileset(self, name, rebuilt):
        path = self.root / 'outputs' / name / 'mapbox' / f'{name}-z5.mbtiles'
        path.parent.mkdir(parents=True)
        path.write_bytes(b'')
        stamp = self.started + 5 if rebuilt else self.started - 3600
        os.utime(path, (stamp, stamp))

    def git(self, *arguments):
        subprocess.run(['git', *arguments], cwd=self.root, check=True, capture_output=True)

    def test_only_tilesets_rebuilt_by_the_run_are_listed(self):
        self.tileset('gdal_viewsheds_pano', rebuilt=True)
        self.tileset('gdal_viewsheds_alertwest', rebuilt=False)
        steps = update_steps.manual_steps(True, self.started, self.root)

        self.assertIn('gdal_viewsheds_pano-z5.mbtiles', steps[0])
        self.assertNotIn('alertwest', steps[0])

    def test_changed_data_files_are_counted(self):
        self.git('init', '-q')
        (self.root / 'data').mkdir()
        (self.root / 'data/sites.geojson').write_text('{}')
        (self.root / 'notes.txt').write_text('outside the data')
        steps = update_steps.manual_steps(False, self.started, self.root)

        self.assertEqual(steps, ['Review and commit the 1 changed data file, then open a pull request.'])

    def test_a_metrics_run_with_nothing_changed_needs_no_steps(self):
        self.git('init', '-q')
        self.assertEqual(update_steps.manual_steps(False, self.started, self.root), [])

    def test_without_git_the_commit_step_stays(self):
        steps = update_steps.manual_steps(False, self.started, self.root / 'missing')
        self.assertEqual(steps, ['Review and commit the changed data files.'])


if __name__ == '__main__':
    unittest.main()
