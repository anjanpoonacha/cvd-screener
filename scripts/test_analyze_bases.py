import unittest

from analyze_bases import box, contraction, validate


def bar(i, close):
    return {'o': close, 'h': close+1, 'l': close-1, 'c': close,
            'date': str(i), 't': i, 'cvd': None}


class BaseTest(unittest.TestCase):
    def test_box_has_repeated_boundaries(self):
        bars = [bar(i, 99 if i % 2 else 101) for i in range(30)]
        self.assertIsNotNone(box(bars, 29, 30))

    def test_wide_range_not_base(self):
        bars = [bar(i, 80 if i % 2 else 120) for i in range(30)]
        self.assertIsNone(box(bars, 29, 30))

    def test_second_method_requires_contraction(self):
        prices = [80 if i % 2 else 120 for i in range(30)] + [99 if i % 2 else 101 for i in range(30)]
        bars = [bar(i, c) for i, c in enumerate(prices)]
        self.assertIsNotNone(contraction(bars, 59, 30))
        self.assertIsNotNone(validate(bars, 59, [30]))

    def test_detection_unchanged_by_future(self):
        prices = [80 if i % 2 else 120 for i in range(30)] + [99 if i % 2 else 101 for i in range(30)]
        bars = [bar(i, c) for i, c in enumerate(prices)]
        self.assertEqual(validate(bars, 59, [30]), validate(bars+[bar(60, 200)], 59, [30]))


if __name__ == '__main__':
    unittest.main()
