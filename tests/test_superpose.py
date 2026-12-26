import unittest
from fastapi import HTTPException
from pydantic import ValidationError
from main import SurfaceFit, superpose


class TestSuperpose(unittest.TestCase):
    def test_display_copy(self):
        points = [(0, 0, 0), (1, 0, 0), (0, 2, 0)]
        def record(x):
            return f"ATOM      1  CA  ALA X   1    {x:8.3f}{0:8.3f}{0:8.3f}"
        request = SurfaceFit(pairs=[(p, (p[0]+5, p[1], p[2])) for p in points],
                             display_chains=([record(1)], [record(6)]))
        lines = [s for s in superpose(request)["pdb"].splitlines() if s.startswith("ATOM")]
        self.assertEqual([s[21] for s in lines], ["A", "B"])
        self.assertAlmostEqual(float(lines[1][30:38]), 1)
        request.display_chains[0][0] += "\nEND"
        with self.assertRaises(HTTPException):
            superpose(request)

    def test_rotation_translation(self):
        points = [(0, 0, 0), (1, 0, 0), (0, 2, 0), (0, 0, 3)]
        result = superpose(SurfaceFit(pairs=[(p, (4 - p[1], 5 + p[0], 2 + p[2])) for p in points]))
        self.assertLess(result["rmsd"], 1e-10)
        self.assertLess(max(result["distances"]), 1e-10)
        for original, fitted in zip(points, result["aligned"], strict=True):
            for a, b in zip(original, fitted, strict=True):
                self.assertAlmostEqual(a, b)

    def test_invalid_inputs(self):
        with self.assertRaises(ValidationError):
            SurfaceFit(pairs=[])
        with self.assertRaises(HTTPException):
            superpose(SurfaceFit(pairs=[((i, 0, 0), (i, 1, 0)) for i in range(3)]))
