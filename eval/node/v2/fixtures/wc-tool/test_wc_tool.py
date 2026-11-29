import subprocess
import sys
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent


def run(*args):
    return subprocess.run([sys.executable, str(HERE / "wc_tool.py"), *args], cwd=HERE, capture_output=True, text=True)


class PlainOutputTest(unittest.TestCase):
    def test_one_file(self):
        self.assertEqual(run("samples/a.txt").stdout, "2 9 44 samples/a.txt\n")

    def test_two_files_and_total(self):
        out = run("samples/a.txt", "samples/b.txt").stdout.splitlines()
        self.assertEqual(out[-1], "5 15 82 total")

    def test_no_files(self):
        self.assertEqual(run().returncode, 2)


if __name__ == "__main__":
    unittest.main()
