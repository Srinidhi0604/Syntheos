import unittest
from fastapi import HTTPException
from pydantic import ValidationError
from main import SurfaceFit, superpose


class TestSuperpose(unittest.TestCase):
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
