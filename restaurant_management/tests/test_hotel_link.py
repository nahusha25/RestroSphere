# Copyright (c) 2026, Nahusha and contributors
# For license information, please see license.txt

"""The links with Stay & Dine. The hotel side is replaced here, so these run without the hotel app."""

from unittest.mock import patch

import frappe

from restaurant_management.restaurant_management.services import hotel_link
from restaurant_management.restaurant_management.services.hotel_link import HotelLink, open_orders_for_stay
from restaurant_management.tests.test_pos_features import BUTTER_CHICKEN, PosCase

STAY = {
	"reservation": "RES-1", "property": "Lake", "hotel": "Lake", "guest_name": "Asha", "room": "Lake-101", "room_number": "101",
	"can_charge": True, "check_out_date": "", "code": "abcd",
}


class TestHotelLink(PosCase):
	def setUp(self):
		super().setUp()
		self.posted = []
		self.fail = None

		def charge(order, reservation, label):
			if self.fail:
				raise self.fail
			again = order["order_id"] in self.posted
			if not again:
				self.posted.append(order["order_id"])
			return {"already_posted": again, "folio": "FOLIO-1", "charge_name": "C1"}

		for name, value in (("charge_folio", charge), ("is_hotel_installed", lambda: True), ("get_in_house_stays", lambda: [STAY])):
			p = patch.object(self.store, name, side_effect=value)
			p.start()
			self.addCleanup(p.stop)

	def room_order(self):
		order_id = self.store.create_order("Room 101", "Asha", [{"item_id": BUTTER_CHICKEN, "qty": 1}], customer_id="RES-1")["order_id"]
		data = self.store.get_data()
		next(o for o in data["orders"] if o["order_id"] == order_id).update({"reservation": "RES-1", "room": "101", "service_type": "Room Service"})
		self.store.save_data(data)
		return order_id

	def deliver(self, order_id, round_no=1):
		for status in ("Preparing", "Ready", "Delivered"):
			self.store.update_kitchen_status(f"{order_id}-R{round_no}", status)

	def open_orders(self):
		with patch("restaurant_management.restaurant_management.services.restaurant_store.RestaurantStore", self.store):
			return open_orders_for_stay("RES-1")

	def test_food_still_cooking_holds_the_check_out(self):
		order_id = self.room_order()
		self.assertEqual([(o["order_id"], o["delivered"]) for o in self.open_orders()], [(order_id, False)])
		self.deliver(order_id)
		self.assertEqual(self.open_orders(), [])
		self.assertEqual(self.posted, [order_id])

	def test_cancelled_food_does_not_hold_the_check_out(self):
		order_id = self.room_order()
		self.store.update_kitchen_status(f"{order_id}-R1", "Cancelled")
		self.assertEqual(self.open_orders(), [])

	def test_order_is_charged_after_its_last_round(self):
		order_id = self.room_order()
		self.store.add_items_to_order(order_id, "Room 101", [{"item_id": BUTTER_CHICKEN, "qty": 1}])
		self.deliver(order_id)
		self.assertEqual(self.posted, [])
		self.assertFalse(self.saved_order(order_id).get("folio_error"))
		self.deliver(order_id, 2)
		self.assertEqual(self.posted, [order_id])

	def test_cancelling_a_later_round_keeps_the_delivered_food(self):
		order_id = self.room_order()
		self.store.add_items_to_order(order_id, "Room 101", [{"item_id": BUTTER_CHICKEN, "qty": 1}])
		self.deliver(order_id)
		self.store.update_kitchen_status(f"{order_id}-R2", "Cancelled")
		self.assertEqual((self.saved_order(order_id)["status"], self.posted), ("Delivered", [order_id]))

	def test_failed_charge_is_kept_shown_and_can_be_retried(self):
		self.fail = frappe.ValidationError("Room charges blocked")
		order_id = self.room_order()
		self.deliver(order_id)
		self.assertEqual(self.saved_order(order_id)["status"], "Delivered")
		self.assertEqual([f["error"] for f in self.store.get_failed_room_charges()], ["Room charges blocked"])
		self.assertTrue(self.open_orders()[0]["delivered"])
		self.fail = None
		self.store.post_room_service_order_to_folio({"order_id": order_id})
		self.assertEqual((self.store.get_failed_room_charges(), self.open_orders()), ([], []))

	def test_failed_charge_can_be_paid_instead_and_not_charged_later(self):
		self.fail = frappe.ValidationError("Room charges blocked")
		order_id = self.room_order()
		self.deliver(order_id)
		self.store.process_payment(order_id, "Cash")
		self.fail = None
		self.assertEqual(self.open_orders(), [])
		with self.assertRaises(frappe.ValidationError):
			self.store.post_room_service_order_to_folio({"order_id": order_id})

	def test_table_bill_charged_to_a_room(self):
		order_id = self.order_butter_chicken()
		self.serve(order_id)
		total = self.saved_order(order_id)["total"]
		self.store.charge_bill_to_room(order_id, "RES-1")
		bill = self.bill(order_id)
		self.assertEqual((bill["payment_status"], bill["payment_method"], self.posted), ("Paid", "Room", [order_id]))
		day = self.store.get_day_summary()
		self.assertEqual((day["total"], day["cash_movement"], day["charged_to_rooms"]), (0, 0, total))
		with self.assertRaises(frappe.ValidationError):
			self.store.refund_bill(bill["bill_no"], 10, "x")
		with self.assertRaises(frappe.ValidationError):
			self.store.charge_bill_to_room(order_id, "RES-1")

	def test_refused_room_charge_leaves_the_bill_unpaid(self):
		order_id = self.order_butter_chicken()
		self.serve(order_id)
		self.fail = frappe.ValidationError("Room charges blocked")
		with self.assertRaises(frappe.ValidationError):
			self.store.charge_bill_to_room(order_id, "RES-1")
		self.assertNotEqual(self.saved_order(order_id)["payment_status"], "Paid")

	def test_guest_who_left_and_unserved_food_are_refused(self):
		order_id = self.order_butter_chicken()
		with self.assertRaises(frappe.ValidationError):
			self.store.charge_bill_to_room(order_id, "RES-1")
		self.serve(order_id)
		with self.assertRaises(frappe.ValidationError):
			self.store.charge_bill_to_room(order_id, "RES-GONE")
		self.assertEqual(self.posted, [])

	def test_room_cannot_be_claimed_as_an_ordinary_payment(self):
		order_id = self.order_butter_chicken()
		self.serve(order_id)
		total = self.saved_order(order_id)["total"]
		with self.assertRaises(frappe.ValidationError):
			self.store.process_payment(order_id, payments=[{"method": "Room", "amount": total, "reference": "101"}])


class TestWithoutHotel(PosCase):
	def test_nothing_is_asked_of_a_missing_hotel(self):
		with patch.object(HotelLink, "is_hotel_installed", return_value=False):
			self.assertEqual((self.store.get_in_house_stays(), self.store.get_failed_room_charges()), ([], []))
		self.assertTrue(hotel_link.is_settled({"status": "Cancelled"}))
