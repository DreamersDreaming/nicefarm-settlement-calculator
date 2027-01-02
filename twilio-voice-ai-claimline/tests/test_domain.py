import unittest

from claimline import domain


class DomainMathTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.ds = domain.load_dataset()
        cls.desk = cls.ds["desk"]
        cls.orders = {o["order_id"]: o for o in cls.ds["orders"]}

    def slots(self, **kw):
        base = {"claimType": None, "shortKg": None, "damagedBoxes": None, "damagedKg": None,
                "observedGrade": None, "affectedKg": None}
        base.update(kw)
        return base

    def test_helpers(self):
        self.assertEqual(domain.format_won(3532800), "3,532,800")
        self.assertEqual(domain.format_won(0), "0")
        self.assertEqual(domain.fmt_num(6.0), "6")
        self.assertEqual(domain.fmt_num(2.5), "2.5")
        self.assertEqual(domain.fmt_num(domain.round2(8 / 300 * 100)), "2.67")
        self.assertEqual(domain.format_date("2027-01-06"), "January 6, 2027")
        self.assertEqual(domain.half_up(2.5), 3)

    def test_order_settlement_math(self):
        expected = {
            "NF-1042": (3840000, 307200, 3532800),
            "NF-1045": (360000, 28800, 331200),
            "NF-1049": (1050000, 84000, 966000),
            "NF-1051": (1200000, 96000, 1104000),
            "NF-1053": (900000, 72000, 828000),
            "NF-1039": (3100000, 248000, 2852000),
        }
        for oid, (gross, fee, payout) in expected.items():
            o = self.orders[oid]
            unit = o["grade_prices_krw_per_kg"][o["grade"]]
            g = domain.half_up(o["delivered_kg"] * unit)
            f = domain.half_up(g * o["fee_rate"])
            self.assertEqual((g, f, g - f), (gross, fee, payout), oid)

    def test_short_weight_auto_approve(self):
        calc = domain.compute_claim(self.orders["NF-1042"], self.slots(claimType="short_weight", shortKg=6), self.desk)
        self.assertEqual(calc["policy"], "auto_approve")
        self.assertEqual(calc["adjustment_krw"], 96000)
        self.assertEqual(calc["revised_payout_krw"], 3436800)
        self.assertEqual(calc["percent"], 2.5)
        self.assertEqual(calc["tolerance_percent"], 1.5)
        self.assertEqual(calc["tolerance_kg"], 3.6)

    def test_short_weight_within_tolerance(self):
        calc = domain.compute_claim(self.orders["NF-1042"], self.slots(claimType="short_weight", shortKg=3), self.desk)
        self.assertEqual(calc["policy"], "within_tolerance")
        self.assertEqual(calc["adjustment_krw"], 0)
        self.assertEqual(calc["percent"], 1.25)

    def test_short_weight_senior_review_and_boundary(self):
        calc = domain.compute_claim(self.orders["NF-1042"], self.slots(claimType="short_weight", shortKg=12), self.desk)
        self.assertEqual(calc["policy"], "senior_review")
        self.assertEqual(calc["adjustment_krw"], 192000)
        self.assertEqual(calc["revised_payout_krw"], 3340800)
        # exactly at the limit is still auto-approved
        calc = domain.compute_claim(self.orders["NF-1042"], self.slots(claimType="short_weight", shortKg=9.375), self.desk)
        self.assertEqual(calc["adjustment_krw"], 150000)
        self.assertEqual(calc["policy"], "auto_approve")

    def test_short_weight_out_of_range(self):
        calc = domain.compute_claim(self.orders["NF-1042"], self.slots(claimType="short_weight", shortKg=300), self.desk)
        self.assertEqual(calc["policy"], "out_of_range")
        self.assertIsNone(calc["adjustment_krw"])

    def test_grade_mismatch_full_and_partial(self):
        full = domain.compute_claim(self.orders["NF-1045"], self.slots(claimType="grade_mismatch", observedGrade="A"), self.desk)
        self.assertEqual(full["adjustment_krw"], 72000)
        self.assertEqual(full["revised_payout_krw"], 259200)
        self.assertEqual(full["price_diff_krw"], 600)
        self.assertTrue(full["full_order"])
        part = domain.compute_claim(self.orders["NF-1045"], self.slots(claimType="grade_mismatch", observedGrade="A", affectedKg=40), self.desk)
        self.assertEqual(part["adjustment_krw"], 24000)
        self.assertEqual(part["revised_payout_krw"], 307200)
        self.assertFalse(part["full_order"])

    def test_grade_mismatch_senior_review(self):
        calc = domain.compute_claim(self.orders["NF-1049"], self.slots(claimType="grade_mismatch", observedGrade="B"), self.desk)
        self.assertEqual(calc["adjustment_krw"], 210000)
        self.assertEqual(calc["policy"], "senior_review")

    def test_grade_no_discrepancy(self):
        calc = domain.compute_claim(self.orders["NF-1049"], self.slots(claimType="grade_mismatch", observedGrade="Special"), self.desk)
        self.assertEqual(calc["policy"], "no_discrepancy")
        self.assertEqual(calc["adjustment_krw"], 0)

    def test_damaged_boxes_and_kg(self):
        boxes = domain.compute_claim(self.orders["NF-1049"], self.slots(claimType="damaged", damagedBoxes=3), self.desk)
        self.assertEqual(boxes["damaged_kg"], 30)
        self.assertEqual(boxes["adjustment_krw"], 105000)
        self.assertEqual(boxes["revised_payout_krw"], 861000)
        self.assertEqual(boxes["policy"], "auto_approve")
        kg = domain.compute_claim(self.orders["NF-1049"], self.slots(claimType="damaged", damagedKg=12), self.desk)
        self.assertEqual(kg["adjustment_krw"], 42000)
        big = domain.compute_claim(self.orders["NF-1049"], self.slots(claimType="damaged", damagedBoxes=5), self.desk)
        self.assertEqual(big["adjustment_krw"], 175000)
        self.assertEqual(big["policy"], "senior_review")

    def test_damaged_out_of_range(self):
        calc = domain.compute_claim(self.orders["NF-1049"], self.slots(claimType="damaged", damagedBoxes=40), self.desk)
        self.assertEqual(calc["policy"], "out_of_range")

    def test_unknown_claim_type_raises(self):
        with self.assertRaises(ValueError):
            domain.compute_claim(self.orders["NF-1042"], self.slots(claimType="bogus"), self.desk)


if __name__ == "__main__":
    unittest.main()
