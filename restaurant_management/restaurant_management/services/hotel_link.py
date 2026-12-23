# Copyright (c) 2026, Nahusha and contributors
# For license information, please see license.txt

"""
Everything that connects the restaurant to the optional hotel app, Stay & Dine. Mixed into RestaurantStore.

The hotel owns the guest's bill (the folio); the restaurant owns the order. One order becomes at most one
line on a folio, recognised by its order number.
"""

import re

import frappe
from frappe import _

from restaurant_management.restaurant_management.services.store_utils import money, rupees, store_locked

ROOM = "Room"
ON_FOLIO = "Charged to Room"


def is_room_service(order):
	return (
		order.get("service_type") == "Room Service"
		or order.get("area") == "Room Service"
		or str(order.get("table_no") or "").startswith("Room ")
	)


def is_settled(order):
	return order.get("status") in ("Cancelled", "Paid") or order.get("payment_status") in ("Paid", ON_FOLIO)


def is_finished(order):
	"""Every dish has reached the guest, so the order can be billed."""
	return order.get("status") == "Served" or (is_room_service(order) and order.get("status") == "Delivered")


def open_orders_for_stay(reservation):
	"""
	Called by Stay & Dine before a guest checks out (hook `hotel_open_orders`): the restaurant orders for this
	stay that are not on the hotel bill yet, whether the food is still coming or the charge failed.
	"""
	from restaurant_management.restaurant_management.services.restaurant_store import RestaurantStore

	found = []
	for order in RestaurantStore.get_data().get("orders", []):
		if not is_room_service(order) or is_settled(order):
			continue
		if reservation not in (order.get("reservation"), order.get("customer_id")):
			continue
		delivered = order.get("status") in ("Served", "Delivered", "Billed")
		found.append({
			"order_id": order["order_id"], "amount": rupees(order.get("total")), "delivered": delivered,
			"message": (
				_("Room service {0} ({1}) was delivered but is not on the bill. In the restaurant, open Rooms and add it to the bill or take payment.")
				if delivered
				else _("Room service {0} ({1}) is still being prepared. Deliver it, or cancel it in the kitchen, before check-out.")
			).format(order["order_id"], money(order.get("total"))),
		})
	return found


class HotelLink:
	@staticmethod
	def is_hotel_installed():
		"""Room service needs the optional hotel app; RestroSphere must work without it."""
		return "izensphere_stay_and_dine" in frappe.get_installed_apps()

	@classmethod
	def get_in_house_stays(cls):
		"""Every checked-in guest who has a room."""
		if not cls.is_hotel_installed():
			return []
		stays = frappe.get_all(
			"Reservation",
			filters={"status": "Checked In", "room": ("is", "set")},
			fields=["name", "property", "guest_name", "room", "check_out_date", "room_charges_allowed", "precheckin_token"],
		)
		numbers = dict(frappe.get_all(
			"Room", filters={"name": ("in", [s.room for s in stays] or [""])}, fields=["name", "room_number"], as_list=True
		))
		hotels = dict(frappe.get_all("Property", fields=["name", "property_name"], as_list=True))
		rows = [
			{
				"reservation": s.name, "property": s.property, "hotel": hotels.get(s.property) or s.property,
				"guest_name": s.guest_name or _("Hotel Guest"), "room": s.room,
				# some hotels number a room "Room 4"; every screen adds the word itself
				"room_number": re.sub(r"^room\s+", "", str(numbers.get(s.room) or s.room.split("-")[-1]).strip(), flags=re.I),
				"check_out_date": str(s.check_out_date or ""),
				"can_charge": s.room_charges_allowed is None or bool(int(s.room_charges_allowed)),
				"code": str(s.precheckin_token or "")[:4],
			}
			for s in stays
		]
		return sorted(rows, key=lambda r: (r["hotel"], len(r["room_number"]), r["room_number"]))

	@classmethod
	def get_stay(cls, reservation):
		stay = next((s for s in cls.get_in_house_stays() if s["reservation"] == reservation), None)
		if not stay:
			frappe.throw(_("This guest is not checked in any more. Please choose another way to pay."))
		return stay

	@classmethod
	def get_rooms_data(cls):
		"""The Rooms screen: who is in house, and what the restaurant still has open for them."""
		stays = cls.get_in_house_stays()
		by_stay = {s["reservation"]: s for s in stays}
		orders = []
		for order in cls.get_data().get("orders", []):
			if not is_room_service(order):
				continue
			stay = by_stay.get(order.get("reservation")) or {}
			orders.append({
				**{k: order.get(k) or "" for k in (
					"order_id", "reservation", "customer", "status", "payment_status", "folio", "folio_error", "created_at",
					"created_time_str", "notes",
				)},
				"room_number": order.get("room") or str(order.get("table_no", "")).replace("Room", "").strip(),
				"hotel": stay.get("hotel", ""), "total": order.get("total") or 0,
				"items": [{"name": i.get("name"), "qty": i.get("qty", 1)} for i in order.get("items", [])],
				"settled": is_settled(order), "finished": order.get("status") in ("Served", "Delivered", "Billed"),
				"in_house": bool(stay), "can_charge": bool(stay.get("can_charge")),
			})
		orders.sort(key=lambda o: str(o["created_at"]), reverse=True)
		return {
			"stays": stays,
			"orders": [o for o in orders if not o["settled"]] + [o for o in orders if o["settled"]][:30],
			"base_url": cls.get_customer_base_url(),
		}

	@classmethod
	def get_failed_room_charges(cls):
		"""Delivered food that did not reach a hotel bill."""
		if not cls.is_hotel_installed():
			return []
		return [
			{"order_id": o["order_id"], "table_no": o.get("table_no"), "formatted_amount": money(o.get("total")), "error": o["folio_error"]}
			for o in cls.get_data().get("orders", [])
			if o.get("folio_error") and not is_settled(o)
		]

	# --------------------------------------------------------------- the hotel bill
	@classmethod
	def charge_folio(cls, order, reservation, label):
		"""
		Adds one order to the guest's hotel bill and commits it. It must succeed before the restaurant marks the
		order as settled: if anything fails afterwards, trying again finds the same line instead of adding another.
		"""
		order_id = order["order_id"]
		existing = frappe.get_all(
			"Folio Charge",
			filters={"reservation": reservation, "description": ("like", f"%({order_id})")},
			fields=["name", "parent"], limit=1,
		)
		if existing:
			return {"already_posted": True, "folio": existing[0].parent, "charge_name": existing[0].name}

		stay = frappe.get_doc("Reservation", reservation)
		if stay.status != "Checked In":
			frappe.throw(_("{0} has already checked out, so this cannot go on the hotel bill. Take payment instead.").format(stay.guest_name))

		from izensphere_stay_and_dine.business_date import get_business_date
		from izensphere_stay_and_dine.folio import _recalculate, target_folio
		from izensphere_stay_and_dine.ledger import save_folio
		from izensphere_stay_and_dine.pos import assert_room_charges_allowed

		assert_room_charges_allowed(stay.name)
		frappe.db.savepoint("restaurant_charge")
		try:
			folio = frappe.get_doc("Folio", target_folio(stay, "Food & Beverage", is_alcohol=0))
			if folio.status == "Closed":
				frappe.throw(_("Folio {0} is closed, so nothing can be added to it.").format(folio.name))
			amount = order.get("taxable")
			if amount is None:
				amount = order.get("subtotal") or round(float(order.get("total") or 0) / 1.05, 2)
			dishes = ", ".join(f"{i.get('name')} ×{int(i.get('qty', 1))}" for i in order.get("items", []))
			folio.append("charges", {
				"posting_date": get_business_date(stay.property),
				"charge_type": "Food & Beverage",
				"reservation": stay.name,
				"description": f"{label}: {dishes} ({order_id})",
				"qty": 1,
				"rate": rupees(amount),
				"amount": rupees(amount),
				"gst_rate": 5.0,
				"auto_posted": 1,
				"is_alcohol": 0,
			})
			_recalculate(folio)
			# save_folio also writes the hotel ledger, exactly once
			save_folio(folio)
		except Exception:
			frappe.db.rollback(save_point="restaurant_charge")
			raise
		frappe.db.commit()
		return {"folio": folio.name, "charge_name": folio.charges[-1].name}

	@classmethod
	@store_locked
	def post_room_service_order_to_folio(cls, order):
		"""Puts a delivered room service order on the guest's hotel bill. Safe to repeat."""
		if not order:
			return None
		data = cls.get_data()
		live = next((o for o in data.get("orders", []) if o.get("order_id") == order.get("order_id")), None) or order
		if live.get("payment_status") == "Paid":
			frappe.throw(_("Order {0} has already been paid.").format(live["order_id"]))
		if live.get("status") == "Cancelled":
			frappe.throw(_("Order {0} was cancelled.").format(live["order_id"]))
		if live.get("status") not in ("Served", "Delivered", "Billed"):
			frappe.throw(_("Order {0} has not been delivered yet.").format(live["order_id"]))

		room = live.get("room") or str(live.get("table_no", "")).replace("Room", "").strip()
		reservation = live.get("reservation") or order.get("reservation")
		if not reservation and room:
			stay = cls.get_active_room_reservation(room, property=live.get("property"))
			reservation = stay and stay.get("name")
		if not reservation:
			frappe.throw(_("No checked-in guest was found for room {0}.").format(room))

		posted = cls.charge_folio(live, reservation, "Room Service")
		live.update({
			"reservation": reservation, "posted_to_folio": True, "folio": posted["folio"], "folio_charge_id": posted["charge_name"],
			"payment_method": "Room Transfer", "payment_status": ON_FOLIO, "folio_error": "",
		})
		# A bill opened to take payment is not needed any more
		for bill in data.get("bills", []):
			if bill.get("order_id") == live["order_id"] and bill.get("payment_status") != "Paid":
				bill["status"] = "Cancelled"
		cls.save_data(data)
		return {"success": True, "order_id": live["order_id"], "total": rupees(live.get("total")), **posted}

	@classmethod
	def post_delivered_room_order(cls, order):
		"""After delivery. A failure must not undo the delivery, so it is kept on the order for staff to act on."""
		if not cls.is_hotel_installed() or not is_room_service(order) or is_settled(order):
			return
		try:
			posted = cls.post_room_service_order_to_folio(order)
			order.update({"posted_to_folio": True, "folio": posted["folio"], "payment_status": ON_FOLIO, "folio_error": ""})
		except Exception as e:
			frappe.log_error(title="Room charge failed", message=frappe.get_traceback())
			frappe.clear_messages()
			reason = frappe.utils.strip_html(str(e))[:200] if isinstance(e, frappe.ValidationError) else ""
			order["folio_error"] = reason or _("The hotel bill could not be reached.")
			data = cls.get_data()
			live = next((o for o in data.get("orders", []) if o.get("order_id") == order["order_id"]), None)
			if live:
				live["folio_error"] = order["folio_error"]
				cls.save_data(data)

	@classmethod
	@store_locked
	def charge_bill_to_room(cls, order_id, reservation):
		"""Settles a restaurant bill by moving it to the hotel bill of a guest who is checked in."""
		return cls.process_payment(order_id, room_stay=cls.get_stay(reservation))
