"""The restaurant's side of a stay.

The restaurant app keeps its own orders, so before a guest leaves, the hotel
asks it which ones are not on the bill yet. An app answers through the
`hotel_open_orders` hook: a function taking the reservation and returning
dicts with order_id, amount, delivered and message. Without such an app
there is nothing to ask.
"""

import frappe
from frappe import _


def open_restaurant_orders(reservation: str) -> list[dict] | None:
	"""Orders that must be delivered, cancelled or paid before departure.
	None when the restaurant could not be asked."""
	orders: list[dict] = []
	for path in frappe.get_hooks("hotel_open_orders"):
		try:
			orders.extend(frappe.get_attr(path)(reservation) or [])
		except Exception:
			frappe.log_error(title="Could not read restaurant orders for check-out")
			return None
	return orders


def assert_no_open_restaurant_orders(reservation: str) -> None:
	"""Refuses a check-out that would leave food unpaid. A restaurant that
	cannot be reached is logged and does not keep a guest from leaving."""
	orders = open_restaurant_orders(reservation)
	if orders:
		frappe.throw("<br>".join(o["message"] for o in orders),
		             title=_("Restaurant orders still open"))
