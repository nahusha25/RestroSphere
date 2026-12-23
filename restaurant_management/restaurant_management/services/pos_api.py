# Copyright (c) 2026, Nahusha and contributors
# For license information, please see license.txt

"""Endpoints for the point of sale. Each one names the staff who may use it."""

import json
from urllib.parse import urlencode

import frappe
from frappe import _

from restaurant_management.restaurant_management.services.restaurant_store import RestaurantStore, api_submit_reception_room_order
from restaurant_management.restaurant_management.services.store_utils import can_approve, staff_only


@frappe.whitelist()
@staff_only(areas=("orders", "floor", "billing"))
def get_pos_data():
	data = RestaurantStore.get_order_management_data()
	return {k: data[k] for k in ("orders", "all_tables", "menu_items", "menu_categories", "customers")} | {
		"settings": RestaurantStore.get_pos_settings(), "stays": RestaurantStore.get_in_house_stays(),
	}


@frappe.whitelist()
@staff_only(areas=("orders", "floor", "billing"))
def create_off_premise_order(service_type, items, customer="", customer_mobile="", notes="", details=None):
	return RestaurantStore.create_order(
		table_no=None,
		service_type=service_type,
		items=json.loads(items) if isinstance(items, str) else items,
		customer=customer,
		customer_mobile=customer_mobile,
		notes=notes,
		details=json.loads(details) if isinstance(details, str) else details,
	)


@frappe.whitelist()
@staff_only(areas=("orders", "floor", "billing"))
def get_rooms_data():
	return RestaurantStore.get_rooms_data()


@frappe.whitelist()
@staff_only(areas=("orders", "floor", "billing"))
def get_failed_room_charges():
	return RestaurantStore.get_failed_room_charges()


@frappe.whitelist()
@staff_only(areas=("orders", "floor"))
def create_room_order(reservation, items, notes=""):
	stay = RestaurantStore.get_stay(reservation)
	done = api_submit_reception_room_order(stay["room_number"], items, notes, property=stay["property"], reservation=reservation)
	data = RestaurantStore.get_data()
	order = next(o for o in data["orders"] if o["order_id"] == done["order_id"])
	return {"order": order, "round": max([b.get("round", 1) for b in order.get("batches", [])] or [1])}


@frappe.whitelist()
@staff_only(areas=("orders", "floor"))
def get_room_qr(reservation, for_stay=0):
	"""A card that stays in the room (guests type their code), or one that opens this guest's menu directly."""
	stay = RestaurantStore.get_stay(reservation)
	link = f"{RestaurantStore.get_customer_base_url()}/order?" + urlencode({"room": stay["room_number"], "property": stay["property"]})
	if frappe.utils.cint(for_stay):
		token = frappe.db.get_value("Reservation", reservation, "precheckin_token")
		if not token:
			frappe.throw(_("This stay has no guest code. Print the room card instead."))
		link += "&" + urlencode({"token": token})
	return {**stay, "link": link, "svg": RestaurantStore.qr_svg(link)}


@frappe.whitelist()
@staff_only(areas=("billing",))
def charge_bill_to_room(order_id, reservation):
	return RestaurantStore.charge_bill_to_room(order_id, reservation)


@frappe.whitelist()
@staff_only(areas=("orders", "billing"))
def retry_room_charge(order_id):
	order = next((o for o in RestaurantStore.get_data()["orders"] if o["order_id"] == order_id), None)
	if not order:
		frappe.throw(_("Order {0} not found").format(order_id))
	return RestaurantStore.post_room_service_order_to_folio(order)


@frappe.whitelist()
@staff_only(areas=("orders", "billing"))
def dispatch_delivery(order_id, rider=""):
	return RestaurantStore.dispatch_delivery(order_id, rider)


@frappe.whitelist()
@staff_only(areas=("billing",))
def apply_discount(order_id, discount_type="percent", value=0, reason="", pin=""):
	return RestaurantStore.apply_discount(order_id, discount_type, value, reason, pin)


@frappe.whitelist()
@staff_only(areas=("billing",))
def settle_bill(order_id, payments):
	return RestaurantStore.process_payment(order_id, payments=payments)


@frappe.whitelist()
@staff_only(areas=("billing",))
def get_upi_qr(bill_no, amount=None):
	return RestaurantStore.get_upi_qr(bill_no, amount)


@frappe.whitelist()
@staff_only(areas=("billing",))
def refund_bill(bill_no, amount, reason="", method="Cash", pin=""):
	return RestaurantStore.refund_bill(bill_no, amount, reason, method, pin)


@frappe.whitelist()
@staff_only(areas=("floor",))
def merge_tables(main_table, other_table):
	return RestaurantStore.merge_tables(main_table, other_table)


@frappe.whitelist()
@staff_only(areas=("floor",))
def separate_table(table_no):
	return RestaurantStore.separate_table(table_no)


@frappe.whitelist()
@staff_only(areas=("orders", "floor", "kitchen", "billing"))
def get_kitchen_ticket(order_id, round_no=None):
	return RestaurantStore.get_kitchen_ticket(order_id, round_no)


@frappe.whitelist()
@staff_only(areas=("billing",))
def get_day_summary():
	return RestaurantStore.get_day_summary()


@frappe.whitelist()
@staff_only(areas=("billing",))
def close_day(opening_cash=0, counted_cash=0, left_in_drawer=0, note=""):
	return RestaurantStore.close_day(opening_cash, counted_cash, left_in_drawer, note)


@frappe.whitelist()
@staff_only
def get_settings():
	return RestaurantStore.get_pos_settings()


def _managers_only():
	if not can_approve():
		frappe.throw(_("Only the owner or a manager can change settings."), frappe.PermissionError)


@frappe.whitelist()
@staff_only
def save_settings(values):
	_managers_only()
	return RestaurantStore.save_pos_settings(values)


@frappe.whitelist()
@staff_only
def set_manager_pin(pin):
	_managers_only()
	RestaurantStore.set_manager_pin(pin)


@frappe.whitelist()
@staff_only(areas=("floor", "orders", "kitchen"))
def mark_served(batch_id):
	"""Lets the waiter who carries the food out close the ticket from the floor."""
	data = RestaurantStore.get_data()
	batch = next((b for o in data["orders"] for b in o.get("batches", []) if b.get("batch_id") == batch_id), None)
	if not batch or batch.get("status") != "Ready":
		frappe.throw(_("This food is not ready to serve yet."))
	return RestaurantStore.update_kitchen_status(batch_id, "Served")
