import unittest
import numpy as np
from cinecluster import backends
from cinecluster.jobs import split_rows

B = backends.get_backend("procedural")
P = {"width": 200, "height": 120, "seed": 5}


class TestProcedural(unittest.TestCase):
    def test_shape_dtype(self):
        a = B.render(P)
        self.assertEqual(a.shape, (120, 200, 3))
        self.assertEqual(a.dtype, np.uint8)

    def test_deterministic(self):
        self.assertTrue(np.array_equal(B.render(P), B.render(P)))

    def test_seed_changes_output(self):
        self.assertFalse(np.array_equal(B.render(P), B.render({**P, "seed": 6})))

    def test_tiles_equal_full_render_bit_exact(self):
        full = B.render(P)
        for n in (1, 3, 7, 120):
            bands = [B.render({**P, "region": [a, b]}) for a, b in split_rows(120, n)]
            self.assertTrue(np.array_equal(np.vstack(bands), full), f"n={n}")

    def test_temporal_consistency_metric(self):
        """Adjacent frames must differ far less than distant frames."""
        f = lambda t: B.render({**P, "t": t}).astype(np.float64)
        adj = np.mean([np.abs(f(i / 23) - f((i + 1) / 23)).mean() for i in range(0, 23, 4)])
        far = np.abs(f(0.0) - f(1.0)).mean()
        self.assertLess(adj, far * 0.5)
        self.assertGreater(far, 0.5)   # animation really moves

    def test_palette_bounds_not_blank(self):
        a = B.render(P)
        self.assertGreater(a.std(), 5)
        self.assertLessEqual(int(a.max()), 255)

    def test_unknown_backend(self):
        with self.assertRaises(KeyError):
            backends.get_backend("nope")


class TestSplit(unittest.TestCase):
    def test_cover_exactly(self):
        for h, n in ((100, 7), (64, 64), (17, 3)):
            r = split_rows(h, n)
            self.assertEqual(r[0][0], 0)
            self.assertEqual(r[-1][1], h)
            self.assertTrue(all(r[i][1] == r[i + 1][0] for i in range(n - 1)))
            self.assertTrue(all(b > a for a, b in r))
