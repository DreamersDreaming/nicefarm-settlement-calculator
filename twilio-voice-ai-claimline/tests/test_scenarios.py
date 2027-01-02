import shutil
import subprocess
import sys
import unittest
from pathlib import Path

from tests.scenario_utils import ROOT, check_scenario, load_dataset, load_fixtures, run_scenario


class GoldenScenarioTest(unittest.TestCase):
    """Every scenario in fixtures/scenarios.json must pass on the Python engine."""

    def test_all_scenarios(self):
        dataset = load_dataset()
        fixtures = load_fixtures()
        failures = []
        for sc in fixtures["scenarios"]:
            res = run_scenario(dataset, sc)
            errs = check_scenario(sc, res)
            if errs:
                failures.append((sc["id"], errs))
        self.assertEqual(failures, [], failures)
        self.assertGreaterEqual(len(fixtures["scenarios"]), 17)

    def test_python_js_parity(self):
        bun = shutil.which("bun") or "/workspace/tools/bun/bun-linux-x64/bun"
        if not Path(bun).exists():
            self.skipTest("bun not available")
        r = subprocess.run([sys.executable, str(ROOT / "tools" / "parity_check.py")], capture_output=True, text=True, cwd=str(ROOT))
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        self.assertIn("PARITY OK", r.stdout)


if __name__ == "__main__":
    unittest.main()
