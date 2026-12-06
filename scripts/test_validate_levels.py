import unittest

from validate_levels import cluster, flips, score, touches


def bar(i, close, low=None, high=None):
    return {'t': i, 'date': str(i), 'o': close, 'c': close,
            'l': close if low is None else low,
            'h': close if high is None else high}


class LevelsTest(unittest.TestCase):
    def test_cluster_does_not_chain_indefinitely(self):
        groups = cluster([{'price': p, 'i': i} for i, p in enumerate([100, 102, 104, 106])])
        self.assertEqual(len(groups), 2)
        for group in groups:
            self.assertLessEqual(group[-1]['price']/group[0]['price']-1, .03)

    def test_touch_requires_departure(self):
        bars = [bar(i, 100, 99, 101) for i in range(30)]
        self.assertEqual(touches(bars, 100), [])

    def test_wick_touch_from_above(self):
        bars = [bar(0, 106), bar(1, 104, 100, 106)]
        events = touches(bars, 100)
        self.assertEqual(events, [{'i': 1, 'role': 'support'}])

    def test_touch_features_do_not_use_future(self):
        bars = [bar(0, 106), bar(1, 100)]
        future = bars + [bar(i, 90) for i in range(2, 10)]
        self.assertEqual(touches(bars, 100), touches(future, 100))

    def test_flip_requires_cross_retest_and_hold(self):
        closes = [94, 99.5, 96]+[95]*10+[103]*3+[100.5]+[104]*30
        bars = [bar(i, c, 99.5 if i == 16 else c) for i, c in enumerate(closes)]
        events = flips(bars, 100)
        self.assertEqual(len(events), 1)
        self.assertEqual(events[0]['new_role'], 'support')
        self.assertEqual(events[0]['previous_role'], 'resistance')

    def test_crossing_without_prior_role_not_a_flip(self):
        closes = [95]*8+[103]*3+[100.5]+[104]*30
        bars = [bar(i, c, 99.5 if i == 11 else c) for i, c in enumerate(closes)]
        self.assertEqual(flips(bars, 100), [])

    def test_role_flip_increases_score_with_cap(self):
        base = score(['pivot', 'range'], 9, 6, [])
        boosted = score(['pivot', 'range'], 9, 6, [{}])
        self.assertEqual(boosted['total']-base['total'], 2)
        self.assertEqual(score(['pivot'], 3, 3, [{}]*10)['role_flip_bonus'], 6)

    def test_failed_retest_not_a_flip(self):
        closes = [95]*8+[103]*3+[100.5]+[95]*30
        bars = [bar(i, c, 99.5 if i == 11 else c) for i, c in enumerate(closes)]
        self.assertEqual(flips(bars, 100), [])


if __name__ == '__main__':
    unittest.main()
