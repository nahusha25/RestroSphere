# Copyright (c) 2026, Nahusha and contributors
# For license information, please see license.txt

"""End-to-end checks of the order, kitchen, stock and billing engine."""

import copy
from unittest.mock import patch

import frappe
from frappe.tests import UnitTestCase

from restaurant_management.restaurant_management.services import service_replay
from restaurant_management.restaurant_management.services.restaurant_store import DEFAULT_DATA, RestaurantStore

BUTTER_CHICKEN = "ITEM-001"  # approved recipe: 0.3 kg of chicken per portion


def make_store():
	"""A store that, like the real JSON file, only remembers what was explicitly saved."""

	class FakeDiskStore(RestaurantStore):
		disk = copy.deepcopy(DEFAULT_DATA)

		@classmethod
		def get_data(cls):
			return copy.deepcopy(cls.disk)

		@classmethod
		def save_data(cls, data):
			cls.disk = copy.deepcopy(data)

	for item in FakeDiskStore.disk["menu_items"]:
		item["recipe_details"] = copy.deepcopy(RestaurantStore.DEFAULT_DISH_RECIPES[item["item_id"]])
	for item in FakeDiskStore.disk["inventory"]:
		item["kitchen_stock"] = 5.0
		item["quantity"] = item["warehouse_stock"] + 5.0
	return FakeDiskStore


class TestServiceFlow(UnitTestCase):
	def setUp(self):
		self.store = make_store()

	def stock(self, name="Chicken"):
		return next(i for i in self.store.get_data()["inventory"] if i["name"] == name)

	def saved_order(self, order_id):
		return next(o for o in self.store.get_data()["orders"] if o["order_id"] == order_id)

	def table(self, table_no="T-01"):
		return next(t for t in self.store.get_data()["tables"] if t["table_no"] == table_no)

	def order_butter_chicken(self):
		self.store.seat_walk_in("T-01", "Asha", guests=2)
		return self.store.create_order("T-01", "Asha", [{"item_id": BUTTER_CHICKEN, "qty": 1}])["order_id"]

	def serve(self, order_id, round_no=1):
		for status in ("Preparing", "Ready", "Served"):
			self.store.update_kitchen_status(f"{order_id}-R{round_no}", status)

	def test_payment_is_saved_and_frees_the_table(self):
		order_id = self.order_butter_chicken()
		self.serve(order_id)
		bill = self.store.generate_bill(order_id)
		self.store.process_payment(order_id, "UPI", "TXN-1")

		saved_bill = next(b for b in self.store.get_data()["bills"] if b["bill_no"] == bill["bill_no"])
		self.assertEqual(saved_bill["payment_status"], "Paid")
		self.assertEqual(self.saved_order(order_id)["status"], "Paid")
		self.assertEqual(self.table()["status"], "Available")
		self.assertEqual(self.store.get_dashboard_data()["kpis"]["today_revenue"], 399.0)  # 380 + 5% GST
		with self.assertRaises(frappe.ValidationError):
			self.store.process_payment(order_id, "Cash")

	def test_paying_without_a_bill_creates_a_paid_bill(self):
		order_id = self.order_butter_chicken()
		self.serve(order_id)
		self.store.process_payment(order_id, "Cash")
		kpis = self.store.get_dashboard_data()["kpis"]
		self.assertEqual((kpis["paid_bills"], kpis["pending_payments"], kpis["today_revenue"]), (1, 0, 399.0))

	def test_cancelling_from_the_order_screen_is_saved(self):
		order_id = self.order_butter_chicken()
		self.store.update_order_status(order_id, "Cancelled", "Guest left")
		self.assertEqual(self.saved_order(order_id)["status"], "Cancelled")
		self.assertEqual(self.table()["status"], "Available")

	def test_each_round_uses_stock_once(self):
		order_id = self.order_butter_chicken()
		self.store.update_kitchen_status(f"{order_id}-R1", "Preparing")
		self.assertEqual(self.stock()["kitchen_stock"], 4.7)

		self.store.add_items_to_order(order_id=order_id, items=[{"item_id": BUTTER_CHICKEN, "qty": 1}])
		self.assertEqual(self.stock()["kitchen_stock"], 4.7)
		self.store.update_kitchen_status(f"{order_id}-R2", "Preparing")
		self.store.update_kitchen_status(f"{order_id}-R2", "Ready")
		self.assertEqual(self.stock()["kitchen_stock"], 4.4)

	def test_cancelling_one_round_restores_only_that_round(self):
		order_id = self.order_butter_chicken()
		self.store.update_kitchen_status(f"{order_id}-R1", "Preparing")
		self.store.add_items_to_order(order_id=order_id, items=[{"item_id": BUTTER_CHICKEN, "qty": 2}])
		self.store.update_kitchen_status(f"{order_id}-R2", "Preparing")
		self.assertEqual(self.stock()["kitchen_stock"], 4.1)
		self.store.update_kitchen_status(f"{order_id}-R2", "Cancelled")
		self.assertEqual(self.stock()["kitchen_stock"], 4.7)

	def test_wastage_and_received_goods_keep_the_balance(self):
		self.store.record_wastage("Chicken", 6)
		chicken = self.stock()
		self.assertEqual((chicken["kitchen_stock"], chicken["warehouse_stock"]), (0.0, 24.0))
		self.assertEqual(chicken["quantity"], 24.0)

		self.store.create_purchase_order("SUP-001", [{"item_name": "Paneer", "qty": 4}], auto_receive=True)
		paneer = self.stock("Paneer")
		self.assertEqual(paneer["warehouse_stock"], 19.0)
		self.assertEqual(paneer["quantity"], 24.0)

	def test_table_lookup_works_without_the_hotel_app(self):
		with patch.object(frappe, "get_installed_apps", return_value=["frappe", "restaurant_management"]):
			self.assertIsNone(self.store.get_active_room_reservation("T-03", token="1234"))

	def test_prep_time_is_measured(self):
		orders = [{"batches": [{"preparing_at": "2026-12-01 19:00:00", "ready_at": "2026-12-01 19:12:00"}]}]
		self.assertEqual(self.store.get_average_prep_time(orders), "12 min")
		self.assertEqual(self.store.get_average_prep_time([]), "")


class TestServiceReplay(UnitTestCase):
	def test_every_evening_reconciles(self):
		for scenario in service_replay.SCENARIOS:
			with self.subTest(scenario=scenario):
				simulator = service_replay.ServiceSimulator(scenario)
				result = simulator.run()
				events = result["events"]

				self.assertEqual([e["t"] for e in events], sorted(e["t"] for e in events))
				self.assertTrue(all(t["status"] == "Available" for t in simulator.data["tables"]))
				self.assertTrue(all(b["payment_status"] == "Paid" for b in simulator.data["bills"]))
				paid = round(sum(e["amt"] for e in events if e["k"] == "pay"), 2)
				self.assertEqual(paid, result["summary"]["revenue"])

				# Opening stock - cooked + delivered must equal closing stock for every ingredient
				for index, item in enumerate(result["stock"]):
					cooked = sum(q for e in events if e["k"] == "cook" for i, q in e["u"] if i == index)
					delivered = sum(e["q"] for e in events if e["k"] == "delivery" and e["i"] == index)
					self.assertAlmostEqual(item["open"] - cooked + delivered, item["close"], places=2, msg=item["name"])
					self.assertGreaterEqual(item["close"], 0)

	def test_same_scenario_gives_the_same_evening(self):
		first = service_replay.ServiceSimulator("tuesday").run()
		self.assertEqual(first, service_replay.ServiceSimulator("tuesday").run())

	def test_replay_never_touches_the_live_store(self):
		with (
			patch.object(RestaurantStore, "get_data", side_effect=AssertionError("live store read")),
			patch.object(RestaurantStore, "save_data", side_effect=AssertionError("live store written")),
		):
			service_replay.ServiceSimulator("tuesday").run()

	def test_live_floor_is_staff_only(self):
		with self.set_user("Guest"), self.assertRaises(frappe.PermissionError):
			service_replay.get_live_floor()
