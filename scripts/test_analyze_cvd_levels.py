import unittest

from analyze_cvd_levels import flow, valid, summarize


class CvdTest(unittest.TestCase):
    def test_sentinel_excluded(self):
        self.assertFalse(valid({'o': 0, 'h': 1e100, 'l': 1e100, 'c': 1e100}))

    def test_reset_does_not_create_artificial_momentum(self):
        bars = [{'cvd': {'o': 100, 'h': 103, 'l': 100, 'c': 103}},
                {'cvd': {'o': 0, 'h': 2, 'l': 0, 'c': 2}}]
        self.assertEqual(flow(bars, 1, 2)['net'], 5)

    def test_missing_window_not_scored(self):
        self.assertIsNone(flow([{'cvd': None}], 0, 1))

    def test_empty_bucket_not_zero_percent(self):
        self.assertIsNone(summarize([])['up_rate'])


if __name__ == '__main__':
    unittest.main()
