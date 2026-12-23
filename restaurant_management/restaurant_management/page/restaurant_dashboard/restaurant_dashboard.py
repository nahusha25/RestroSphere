# Copyright (c) 2026, Nahusha and contributors
# For license information, please see license.txt

import frappe
from restaurant_management.restaurant_management.services.restaurant_store import RestaurantStore
from restaurant_management.restaurant_management.services.store_utils import staff_only


@frappe.whitelist()
@staff_only
def get_dashboard_data():
	"""
	Returns analytical KPI metrics, weekly revenue trend, popular dishes,
	recent orders, kitchen queue, and floor table occupancy for the Restaurant Dashboard.

	All metrics are computed in real time from the centralized, persistent
	shared RestaurantStore, ensuring full cross-module consistency with
	Floor & Table Management, Kitchen Orders, and Billing.
	"""
	data = RestaurantStore.get_dashboard_data()
	arrivals = frappe.get_all(
		"Restaurant Reservation",
		filters={"booking_date": frappe.utils.nowdate(), "status": "Confirmed"},
		fields=["booking_ref", "booking_time", "customer_name", "party_size", "table_no"],
		order_by="start_time asc",
		limit=4,
	)
	return {**data, "arrivals": arrivals}


@frappe.whitelist()
@staff_only
def get_customers(search=None):
	"""
	Returns customer registry for the Dashboard Customer Management dialog.
	"""
	return RestaurantStore.get_customers_list(search=search)


@frappe.whitelist()
@staff_only
def mark_waiter_handled(table_no):
	return RestaurantStore.mark_waiter_handled(table_no)


@frappe.whitelist()
@staff_only
def mark_bill_handled(table_no):
	return RestaurantStore.mark_bill_handled(table_no)

