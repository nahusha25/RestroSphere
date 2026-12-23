# Copyright (c) 2026, Nahusha and contributors
# For license information, please see license.txt

"""End-to-end checks of the order, kitchen, stock and billing engine."""

import copy
import os
import tempfile
from unittest.mock import patch

import frappe
from frappe.tests import UnitTestCase

from restaurant_management.restaurant_management.services import restaurant_store, service_replay
from restaurant_management.restaurant_management.services.restaurant_store import DEFAULT_DATA, RestaurantStore
from restaurant_management.restaurant_management.services.store_utils import check_visit_code, staff_only

BUTTER_CHICKEN = "ITEM-001"  # approved recipe: 0.3 kg of chicken per portion


def make_store():
	"""A store that, like the real JSON file, only remembers what was explicitly saved."""

	class FakeDiskStore(RestaurantStore):
		uses_file_lock = False
		disk = copy.deepcopy(DEFAULT_DATA)

		@classmethod
		def get_data(cls):
			return copy.deepcopy(cls.disk)

		@classmethod
		def save_data(cls, data):
			cls.sync_merged_tables(data)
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

	def test_room_orders_stay_with_their_own_guest(self):
		asha = {"name": "RES-1", "guest_name": "Asha"}
		ravi = {"name": "RES-2", "guest_name": "Ravi"}
		order = {"table_no": "Room 101", "reservation": "RES-1", "customer": "Asha"}
		self.assertTrue(restaurant_store.is_room_order_of(order, asha, "Room 101"))
		self.assertFalse(restaurant_store.is_room_order_of(order, ravi, "Room 101"))
		older = {"table_no": "Room 101", "customer": "Asha"}
		self.assertTrue(restaurant_store.is_room_order_of(older, asha, "Room 101"))
		self.assertFalse(restaurant_store.is_room_order_of(older, ravi, "Room 101"))

	def test_prep_time_is_measured(self):
		orders = [{"batches": [{"preparing_at": "2026-12-01 19:00:00", "ready_at": "2026-12-01 19:12:00"}]}]
		self.assertEqual(self.store.get_average_prep_time(orders), "12 min")
		self.assertEqual(self.store.get_average_prep_time([]), "")

	def test_saving_notes_keeps_the_order_and_passcode(self):
		order_id = self.order_butter_chicken()
		before = self.table()
		self.store.update_table_status("T-01", "Occupied", customer="Asha", notes="Birthday")
		after = self.table()
		self.assertEqual((after["order_id"], after["visit_code"]), (order_id, before["visit_code"]))
		self.assertEqual(after["notes"], "Birthday")

	def test_occupied_or_unpaid_tables_are_protected(self):
		self.order_butter_chicken()
		with self.assertRaises(frappe.ValidationError):
			self.store.seat_walk_in("T-01", "Ravi", guests=2)
		with self.assertRaises(frappe.ValidationError):
			self.store.release_table("T-01")
		self.assertEqual(self.table()["customer"], "Asha")

	def test_transfer_moves_the_whole_visit(self):
		order_id = self.order_butter_chicken()
		before = self.table()
		self.store.transfer_table("T-01", "T-02")
		after = self.table("T-02")
		self.assertEqual((after["visit_code"], after["visit_id"]), (before["visit_code"], before["visit_id"]))
		self.assertEqual(self.saved_order(order_id)["table_no"], "T-02")
		self.assertFalse(self.table()["visit_code"] or self.table()["order_id"])
		self.assertEqual(self.table()["status"], "Available")

	def test_paying_an_old_bill_leaves_new_guests_seated(self):
		order_id = self.order_butter_chicken()
		self.serve(order_id)
		self.store.generate_bill(order_id)
		data = self.store.get_data()
		next(t for t in data["tables"] if t["table_no"] == "T-01")["order_id"] = "ORD-2026-9999"
		self.store.save_data(data)
		self.store.process_payment(order_id, "Cash")
		self.assertEqual(self.table()["status"], "Occupied")

	def test_order_and_bill_totals_agree_to_the_paisa(self):
		data = self.store.get_data()
		data["menu_items"][0]["price"] = 99.5
		item_id = data["menu_items"][0]["item_id"]
		self.store.save_data(data)
		self.store.seat_walk_in("T-01", "Asha", guests=2)
		order = self.store.create_order("T-01", "Asha", [{"item_id": item_id, "qty": 1}])
		self.serve(order["order_id"])
		bill = self.store.generate_bill(order["order_id"])
		self.assertEqual((order["total"], bill["total"]), (104.48, 104.48))

	def test_cancelled_round_leaves_guests_able_to_order_again(self):
		order_id = self.order_butter_chicken()
		self.store.update_kitchen_status(f"{order_id}-R1", "Cancelled")
		self.assertEqual(self.table()["status"], "Occupied")
		self.assertNotEqual(self.store.create_order("T-01", "Asha", [{"item_id": BUTTER_CHICKEN, "qty": 1}])["order_id"], order_id)

	def test_kitchen_tickets_only_move_forward(self):
		order_id = self.order_butter_chicken()
		self.serve(order_id)
		for status in ("Preparing", "Cancelled", "Nonsense"):
			with self.subTest(status=status), self.assertRaises(frappe.ValidationError):
				self.store.update_kitchen_status(f"{order_id}-R1", status)
		with self.assertRaises(frappe.ValidationError):
			self.store.update_order_status(order_id, "Paid")

	def test_an_extra_round_must_be_served_before_payment(self):
		order_id = self.order_butter_chicken()
		self.serve(order_id)
		self.store.generate_bill(order_id)
		self.store.add_items_to_order(order_id=order_id, items=[{"item_id": BUTTER_CHICKEN, "qty": 1}])
		with self.assertRaises(frappe.ValidationError):
			self.store.process_payment(order_id, "Cash")
		self.serve(order_id, 2)
		self.assertEqual(self.store.process_payment(order_id, "Cash")["bill"]["total"], 798)

	def test_only_todays_money_counts_as_today(self):
		order_id = self.order_butter_chicken()
		self.serve(order_id)
		self.store.process_payment(order_id, "Cash")
		data = self.store.get_data()
		yesterday = str(frappe.utils.add_days(frappe.utils.nowdate(), -1))
		data["bills"][0]["bill_date"] = yesterday
		data["orders"][0]["created_at"] = f"{yesterday} 20:00:00"
		self.store.save_data(data)
		dashboard = self.store.get_dashboard_data()
		self.assertEqual((dashboard["kpis"]["today_revenue"], dashboard["kpis"]["today_orders"]), (0, 0))
		self.assertEqual(dashboard["sales_analytics"]["datasets"][0]["values"][-2:], [399, 0])

	def test_same_name_is_not_the_same_customer(self):
		self.store.seat_walk_in("T-01", "Asha", customer_mobile="9876543210", guests=2)
		self.store.seat_walk_in("T-02", "Asha", guests=2)
		self.assertTrue(self.table()["customer_id"])
		self.assertFalse(self.table("T-02")["customer_id"])

	def test_stock_count_sets_the_exact_total(self):
		self.store.perform_stock_adjustment("Chicken", 2)
		chicken = self.stock()
		self.assertEqual((chicken["quantity"], chicken["kitchen_stock"], chicken["warehouse_stock"]), (2, 2, 0))
		with self.assertRaises(frappe.ValidationError):
			self.store.perform_stock_in("Chicken", "nan")

	def test_markup_in_guest_text_is_removed(self):
		self.store.seat_walk_in("T-01", "<img src=x onerror=alert(1)>Asha", guests=2)
		self.assertNotIn("<", self.table()["customer"])


class TestStoreFile(UnitTestCase):
	"""The real file-backed store, pointed at a temporary file."""

	def setUp(self):
		folder = tempfile.TemporaryDirectory()
		self.addCleanup(folder.cleanup)
		self.path = os.path.join(folder.name, "store.json")
		patcher = patch.object(RestaurantStore, "get_file_path", return_value=self.path)
		patcher.start()
		self.addCleanup(patcher.stop)

	def test_unreadable_file_is_never_overwritten(self):
		with open(self.path, "w") as f:
			f.write('{"orders": [')
		with patch.object(frappe, "log_error"), self.assertRaises(frappe.ValidationError):
			RestaurantStore.get_data()
		with open(self.path) as f:
			self.assertEqual(f.read(), '{"orders": [')

	def test_menu_edits_survive_a_reload(self):
		RestaurantStore.get_data()
		RestaurantStore.save_menu_item(
			item_id=BUTTER_CHICKEN, name="Murgh Makhani", category="Main Course – Non-Veg", price=385.5
		)
		item = next(i for i in RestaurantStore.get_data()["menu_items"] if i["item_id"] == BUTTER_CHICKEN)
		self.assertEqual((item["name"], item["price"]), ("Murgh Makhani", 385.5))

	def test_guessing_the_passcode_is_blocked(self):
		table = {"table_no": frappe.generate_hash(length=8), "visit_code": "5555"}
		for _i in range(20):  # an old phone repeating one stale code must not lock the table
			self.assertFalse(check_visit_code(table, "1111"))
		self.assertTrue(check_visit_code(table, "5555"))
		with self.assertRaises(frappe.TooManyRequestsError):
			for guess in range(2000, 2020):
				check_visit_code(table, guess)

	def test_website_login_is_not_staff(self):
		with patch.object(frappe, "get_cached_value", return_value="Website User"), self.set_user("Guest"):
			frappe.session.user = "customer@example.com"
			with self.assertRaises(frappe.PermissionError):
				staff_only(lambda: None)()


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
