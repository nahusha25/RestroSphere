# Copyright (c) 2026, Nahusha and contributors
# For license information, please see license.txt

"""Checks of takeaway, delivery, discounts, split payments, refunds, joined tables, day closing and roles."""

from unittest.mock import patch

import frappe
from frappe.tests import UnitTestCase

from restaurant_management.restaurant_management.services import pos_api, pos_features, store_utils
from restaurant_management.tests import test_service_flow as flow

BUTTER_CHICKEN = flow.BUTTER_CHICKEN
NAAN = "ITEM-005"


class PosCase(UnitTestCase):
	stock = flow.TestServiceFlow.stock
	saved_order = flow.TestServiceFlow.saved_order
	table = flow.TestServiceFlow.table
	order_butter_chicken = flow.TestServiceFlow.order_butter_chicken
	serve = flow.TestServiceFlow.serve

	def setUp(self):
		self.store = flow.make_store()

	def bill(self, order_id):
		return next(b for b in self.store.get_data()["bills"] if b["order_id"] == order_id)

	def takeaway(self, **kwargs):
		return self.store.create_order(None, "Ravi", [{"item_id": BUTTER_CHICKEN, "qty": 1}], service_type="Takeaway", **kwargs)

	def as_cashier(self):
		return patch.object(pos_features, "can_approve", return_value=False)


class TestOffPremise(PosCase):
	def test_takeaway_can_be_paid_before_it_is_cooked(self):
		order_id = self.takeaway()["order_id"]
		self.store.process_payment(order_id, "Cash")
		order = self.saved_order(order_id)
		self.assertEqual((order["status"], order["payment_status"], order["table_no"]), ("Confirmed", "Paid", "Takeaway 1"))
		self.assertIn(order_id, [t["parent_order_id"] for t in self.store.get_kds_data()["tickets"]])
		with self.assertRaises(frappe.ValidationError):
			self.store.update_kitchen_status(f"{order_id}-R1", "Cancelled")
		self.serve(order_id)
		self.assertEqual(self.saved_order(order_id)["status"], "Paid")

	def test_takeaway_uses_no_table_and_numbers_tokens(self):
		before = [t["status"] for t in self.store.get_data()["tables"]]
		self.takeaway()
		self.assertEqual(self.takeaway()["table_no"], "Takeaway 2")
		self.assertEqual([t["status"] for t in self.store.get_data()["tables"]], before)

	def test_delivery_needs_an_address_and_charges_for_it(self):
		items = [{"item_id": BUTTER_CHICKEN, "qty": 1}]
		with self.assertRaises(frappe.ValidationError):
			self.store.create_order(None, "Ravi", items, service_type="Delivery")
		order = self.store.create_order(
			None, "Ravi", items, service_type="Delivery", customer_mobile="9876543210",
			details={"address": "12 MG Road", "delivery_charge": 40},
		)
		self.assertEqual(order["total"], round((order["subtotal"] + 40) * 1.05, 2))
		with self.assertRaises(frappe.ValidationError):
			self.store.dispatch_delivery(order["order_id"], "Kiran")
		self.store.update_kitchen_status(f"{order['order_id']}-R1", "Preparing")
		self.store.update_kitchen_status(f"{order['order_id']}-R1", "Ready")
		self.assertEqual(self.store.dispatch_delivery(order["order_id"], "Kiran")["rider"], "Kiran")


class TestMoney(PosCase):
	def test_discount_reaches_the_bill_and_gst(self):
		order_id = self.order_butter_chicken()
		subtotal = self.saved_order(order_id)["subtotal"]
		self.store.apply_discount(order_id, "percent", 10, "Regular guest")
		self.serve(order_id)
		bill = self.store.generate_bill(order_id)
		self.assertEqual(bill["total"], round(subtotal * 0.9 * 1.05, 2))
		self.store.add_items_to_order(order_id, items=[{"item_id": BUTTER_CHICKEN, "qty": 1}])
		self.assertEqual(self.bill(order_id)["total"], round(subtotal * 2 * 0.9 * 1.05, 2))
		self.assertEqual(self.table()["order_amount"], self.bill(order_id)["formatted_total"])
		self.store.apply_discount(order_id, value=0)
		self.assertEqual(self.bill(order_id)["discount_amount"], 0)

	def test_big_discounts_and_refunds_need_a_manager(self):
		order_id = self.order_butter_chicken()
		with self.as_cashier():
			self.store.apply_discount(order_id, "percent", 10, "Birthday")
			with self.assertRaises(frappe.ValidationError):
				self.store.apply_discount(order_id, "percent", 50, "Friend")
			self.store.set_manager_pin("4826")
			self.addCleanup(frappe.cache.delete_value, f"restaurant_wrong_pins:{frappe.session.user}")
			with self.assertRaises(frappe.ValidationError):
				self.store.apply_discount(order_id, "percent", 50, "Friend", pin="1111")
			self.store.apply_discount(order_id, "percent", 50, "Complaint", pin="4826")
			with self.assertRaises(frappe.ValidationError):
				self.store.apply_discount(order_id, "amount", 200, "Same thing in rupees")
		self.assertNotIn("4826", str(self.store.get_data()["manager_pin"]))

	def test_split_payment_must_match_the_bill_exactly(self):
		order_id = self.order_butter_chicken()
		self.serve(order_id)
		total = self.store.generate_bill(order_id)["total"]
		cash = {"method": "Cash", "amount": 100}
		with self.assertRaises(frappe.ValidationError):
			self.store.process_payment(order_id, payments=[cash, {"method": "UPI", "amount": 50, "reference": "A1"}])
		with self.assertRaises(frappe.ValidationError):
			self.store.process_payment(order_id, payments=[cash, {"method": "UPI", "amount": total - 100}])
		self.store.process_payment(order_id, payments=[cash, {"method": "UPI", "amount": total - 100, "reference": "A1"}])
		self.assertEqual(self.bill(order_id)["payment_method"], "Cash + UPI")
		methods = {m["method"]: m["amount"] for m in self.store.get_reports_analytics("today")["sales"]["payment_methods"]}
		self.assertEqual((methods["Cash"], methods["UPI"], methods["Card"]), (100, round(total - 100, 2), 0))

	def test_refund_lowers_revenue_and_cannot_exceed_the_bill(self):
		order_id = self.order_butter_chicken()
		self.serve(order_id)
		total = self.store.process_payment(order_id, "Cash")["bill"]["total"]
		before = self.store.get_dashboard_data()["kpis"]["today_revenue"]
		with self.assertRaises(frappe.ValidationError):
			self.store.refund_bill(order_id, total + 1, "Too much")
		self.store.refund_bill(order_id, 100, "Cold food")
		self.assertEqual(self.store.get_dashboard_data()["kpis"]["today_revenue"], round(before - 100, 2))
		with self.assertRaises(frappe.ValidationError):
			self.store.refund_bill(order_id, total - 50, "Again")

	def test_upi_code_carries_the_amount(self):
		order_id = self.order_butter_chicken()
		self.assertFalse(self.store.get_upi_qr(order_id)["configured"])
		with self.assertRaises(frappe.ValidationError):
			self.store.save_pos_settings({"upi_id": "not a upi id"})
		self.store.save_pos_settings({"upi_id": "restro@okbank"})
		code = self.store.get_upi_qr(order_id)
		self.assertIn(f"am={self.saved_order(order_id)['total']:.2f}", code["link"])
		self.assertIn("pa=restro@okbank", code["link"])
		self.assertIn("Scan to pay", self.store.get_bill_receipt_data(order_id)["receipt_html"])

	def test_day_closing_compares_the_drawer(self):
		order_id = self.order_butter_chicken()
		self.serve(order_id)
		self.store.process_payment(order_id, "Cash")
		self.store.refund_bill(order_id, 50, "Spilled drink")
		expected = 1000 + self.store.get_day_summary()["cash_movement"]
		self.assertEqual(expected, round(1000 + self.bill(order_id)["total"] - 50, 2))
		with self.assertRaises(frappe.ValidationError):
			self.store.close_day(1000, expected - 20)
		closing = self.store.close_day(1000, expected - 20, 500, "Short by a coin roll")
		self.assertEqual(closing["difference"], -20)
		self.assertEqual(self.store.get_day_summary()["suggested_opening"], 500)


class TestPortions(PosCase):
	def setUp(self):
		super().setUp()
		self.store.save_menu_item(
			BUTTER_CHICKEN, "Butter Chicken", "Main Course – Non-Veg", 380,
			portions=[{"name": "Full", "price": 380}, {"name": "Half", "price": 220, "stock_factor": 0.5}],
			addons=[{"name": "Extra butter", "price": 30}],
		)

	def order(self, **options):
		return self.store.create_order("T-01", "Asha", [{"item_id": BUTTER_CHICKEN, "qty": 2, **options}])

	def test_portion_and_addon_set_price_and_stock(self):
		before = self.stock()["kitchen_stock"]
		order = self.order(portion="Half", addons=["Extra butter"], price=1)
		self.assertEqual((order["items"][0]["amount"], order["items"][0]["name"]), (500, "Butter Chicken (Half) + Extra butter"))
		self.store.update_kitchen_status(f"{order['order_id']}-R1", "Preparing")
		self.assertAlmostEqual(before - self.stock()["kitchen_stock"], 0.3, places=2)
		dishes = [d["name"] for d in self.store.get_dashboard_data()["popular_dishes"]]
		self.assertIn("Butter Chicken", dishes)

	def test_unknown_options_are_refused(self):
		for options in ({"portion": "Giant"}, {"addons": ["Gold leaf"]}):
			with self.assertRaises(frappe.ValidationError):
				self.order(**options)
		self.assertEqual(self.order()["items"][0]["price"], 380)


class TestJoinedTables(PosCase):
	def test_joining_two_parties_makes_one_bill(self):
		first = self.order_butter_chicken()
		self.store.seat_walk_in("T-02", "Meera", guests=3)
		second = self.store.create_order("T-02", "Meera", [{"item_id": NAAN, "qty": 4}])
		total = self.saved_order(first)["subtotal"] + second["subtotal"]
		self.store.update_kitchen_status(f"{second['order_id']}-R1", "Preparing")
		self.store.merge_tables("T-01", "T-02")

		order = self.saved_order(first)
		self.assertEqual((order["subtotal"], len(order["batches"]), order["status"]), (total, 2, "Preparing"))
		self.assertEqual(self.saved_order(second["order_id"])["status"], "Cancelled")
		self.assertEqual((self.table("T-02")["order_id"], self.table()["guests"]), (first, 5))
		self.assertEqual(self.table("T-02")["visit_code"], self.table()["visit_code"])
		with self.assertRaises(frappe.ValidationError):
			self.store.transfer_table("T-01", "T-04")

		self.serve(first)
		for status in ("Ready", "Served"):
			self.store.update_kitchen_status(f"{first}-R2", status)
		self.store.process_payment(first, "Cash")
		self.assertEqual((self.table()["status"], self.table("T-02")["status"]), ("Available", "Available"))

	def test_an_empty_table_can_join_and_separate(self):
		self.store.seat_walk_in("T-01", "Asha", guests=2)
		self.store.merge_tables("T-01", "T-02")
		order = self.store.create_order("T-02", "Asha", [{"item_id": BUTTER_CHICKEN, "qty": 1}])
		self.assertEqual((order["table_no"], self.table("T-02")["order_id"]), ("T-01", order["order_id"]))
		self.store.release_table("T-02")
		self.assertEqual((self.table("T-02")["status"], self.table()["status"]), ("Available", "Occupied"))


class TestKitchenTicket(PosCase):
	def test_second_print_is_marked(self):
		order_id = self.order_butter_chicken()
		self.assertFalse(self.store.get_kitchen_ticket(order_id)[0]["reprint"])
		self.assertTrue(self.store.get_kitchen_ticket(f"{order_id}-R1")[0]["reprint"])


class TestRoles(UnitTestCase):
	def acting_as(self, *roles):
		return (
			patch.object(frappe, "get_roles", return_value=list(roles)),
			patch.object(frappe, "get_cached_value", return_value="System User"),
			patch.dict(frappe.session, user="someone@example.com"),
		)

	def allowed(self, endpoint, *roles):
		with self.acting_as(*roles)[0], self.acting_as(*roles)[1], self.acting_as(*roles)[2]:
			areas = store_utils.staff_areas()
			return bool(store_utils._areas_for(endpoint) is None or store_utils._areas_for(endpoint) & areas)

	def test_the_app_icon_opens_a_screen_the_person_may_use(self):
		from restaurant_management.www.restaurant_management import home_for

		self.assertEqual(home_for({"dashboard", "floor"}), "/desk/restaurant-dashboard")
		self.assertEqual(home_for({"kitchen"}), "/desk/restaurant-kitchen-display")
		self.assertEqual(home_for(set()), "/customer-booking")

	def test_each_role_reaches_only_its_own_screens(self):
		from restaurant_management.restaurant_management.page.restaurant_billing_payments import restaurant_billing_payments as billing
		from restaurant_management.restaurant_management.page.restaurant_reports import restaurant_reports as reports
		from restaurant_management.restaurant_management.services import restaurant_store as store

		self.assertTrue(self.allowed(billing.process_bill_payment, "Restaurant Cashier"))
		for role in ("Restaurant Waiter", "Restaurant Kitchen"):
			self.assertFalse(self.allowed(billing.process_bill_payment, role))
			self.assertFalse(self.allowed(store.api_process_payment, role))
		self.assertFalse(self.allowed(reports.get_reports_data, "Restaurant Cashier"))
		self.assertTrue(self.allowed(reports.get_reports_data, "Restaurant Owner"))
		self.assertTrue(self.allowed(store.api_update_kitchen_status, "Restaurant Kitchen"))

	def test_the_server_refuses_and_only_managers_change_settings(self):
		a, b, c = self.acting_as("Restaurant Waiter")
		with a, b, c:
			with self.assertRaises(frappe.PermissionError):
				pos_api.settle_bill("ORD-1", "[]")
			with self.assertRaises(frappe.PermissionError):
				pos_api.set_manager_pin("1234")
