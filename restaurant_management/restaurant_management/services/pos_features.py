# Copyright (c) 2026, Nahusha and contributors
# For license information, please see license.txt

"""Point-of-sale features that sit on top of the order engine and are mixed into RestaurantStore."""

import copy
import datetime
import hashlib
import hmac
import io
import json
import re
import secrets
from urllib.parse import quote, urlencode

import frappe
from frappe import _

from restaurant_management.restaurant_management.services.store_utils import (
	bill_day,
	can_approve,
	clean_text,
	money,
	net_total,
	number,
	paid_by,
	rupees,
	store_locked,
)

GST_RATE = 0.05
OFF_PREMISE = ("Takeaway", "Delivery")
PAYMENT_METHODS = {"cash": "Cash", "upi": "UPI", "card": "Card"}
SETTING_FIELDS = ("name", "tagline", "phone", "gstin", "fssai", "address", "upi_id")
MERGED_FIELDS = (
	"customer", "customer_id", "customer_mobile", "order_id", "order_amount", "order_status", "visit_id", "visit_code",
	"seated_time", "seated_at",
)


def _now():
	return frappe.utils.now_datetime().strftime("%Y-%m-%d %H:%M:%S")


def _user():
	return getattr(frappe.session, "user", None) or "Administrator"


def is_off_premise(order):
	return order.get("service_type") in OFF_PREMISE


class PosFeatures:
	# ------------------------------------------------------------------ pricing
	@staticmethod
	def reprice(order, bill=None):
		"""
		The one place totals are worked out: items, less discount, plus any delivery charge, plus 5% GST.
		Updates the order and, when it is still unpaid, its bill.
		"""
		subtotal = rupees(sum(rupees(i.get("amount", i.get("qty", 1) * i.get("price", 0))) for i in order.get("items", [])))
		discount = order.get("discount") or {}
		if discount.get("type") == "percent":
			off = subtotal * discount["value"] / 100
		else:
			off = discount.get("value", 0)
		off = rupees(min(subtotal, max(0, off)))
		charge = rupees(order.get("delivery_charge")) if order.get("items") else 0
		taxable = rupees(subtotal - off + charge)
		tax = round(taxable * GST_RATE, 2)
		cgst = round(tax / 2, 2)
		totals = {
			"subtotal": subtotal, "discount_amount": off, "delivery_charge": charge, "taxable": taxable,
			"tax": tax, "cgst": cgst, "sgst": round(tax - cgst, 2), "total": round(taxable + tax, 2),
		}
		targets = [order]
		if bill and bill.get("payment_status") != "Paid":
			targets.append(bill)
			bill["discount"] = copy.deepcopy(order.get("discount"))
			bill["items"] = [
				{
					**{k: i[k] for k in ("item_id", "name", "dish", "portion", "addons", "round") if i.get(k)},
					"qty": int(i.get("qty", 1)),
					"price": rupees(i.get("price")),
					"amount": rupees(i.get("amount", i.get("qty", 1) * i.get("price", 0))),
					"formatted_price": money(i.get("price")),
					"formatted_amount": money(i.get("amount", i.get("qty", 1) * i.get("price", 0))),
				}
				for i in order.get("items", [])
			]
			bill["grand_total"] = totals["total"]
		for target in targets:
			target.update(totals)
			target.update({f"formatted_{k}": money(v) for k, v in totals.items()})
			target["formatted_amount"] = target["formatted_total"]
		return totals

	@staticmethod
	def price_line(menu_item, wanted, round_no):
		"""Turns a requested dish into an order line, using only prices from the menu."""
		portion = None
		if menu_item.get("portions"):
			name = clean_text(wanted.get("portion"))
			portion = next((p for p in menu_item["portions"] if p["name"] == name), None)
			if name and not portion:
				frappe.throw(_("{0} is not served as '{1}'.").format(menu_item["name"], name))
			portion = portion or menu_item["portions"][0]
		names = wanted.get("addons") or []
		addons = []
		for name in dict.fromkeys(a.get("name") if isinstance(a, dict) else a for a in names):
			addon = next((a for a in menu_item.get("addons", []) if a["name"] == name), None)
			if not addon:
				frappe.throw(_("'{0}' is not an add-on for {1}.").format(clean_text(name), menu_item["name"]))
			addons.append({"name": addon["name"], "price": addon["price"]})
		try:
			qty = int(wanted.get("qty") or wanted.get("quantity") or 1)
		except (ValueError, TypeError):
			qty = 1
		if qty <= 0:
			frappe.throw(_("Item quantity must be greater than zero"))

		price = rupees((portion["price"] if portion else menu_item["price"]) + sum(a["price"] for a in addons))
		label = menu_item["name"]
		if portion:
			label += f" ({portion['name']})"
		if addons:
			label += " + " + ", ".join(a["name"] for a in addons)
		line = {
			"item_id": menu_item["item_id"], "name": label, "dish": menu_item["name"], "qty": qty, "price": price,
			"amount": rupees(price * qty), "round": round_no,
		}
		if portion:
			line["portion"] = portion["name"]
		if addons:
			line["addons"] = addons
		note = clean_text(wanted.get("notes") or wanted.get("special_instructions"))
		if note:
			line["notes"] = note
		return line

	@staticmethod
	def add_lines(existing, new_lines):
		"""Adds to a matching line, so two rounds of the same dish show as one on the bill."""
		def key(line):
			return line.get("item_id"), line.get("name"), line.get("price"), line.get("notes") or ""

		for line in new_lines:
			match = next((e for e in existing if key(e) == key(line)), None)
			if match:
				match["qty"] = int(match.get("qty", 1)) + int(line.get("qty", 1))
				match["amount"] = rupees(match.get("amount", 0) + line.get("amount", 0))
			else:
				existing.append(copy.deepcopy(line))

	@staticmethod
	def clean_options(options, what):
		"""Validates the portions or add-ons typed into the menu editor."""
		if isinstance(options, str):
			options = json.loads(options or "[]")
		cleaned = []
		for option in options or []:
			name = clean_text(option.get("name"))
			if not name:
				continue
			try:
				price = rupees(number(option.get("price") or 0))
				factor = number(option.get("stock_factor") or 1)
			except (ValueError, TypeError):
				frappe.throw(_("Please enter a valid price for {0}.").format(name))
			if price < 0 or (what == "portion" and price == 0) or not 0 < factor <= 20:
				frappe.throw(_("Please enter a valid price for {0}.").format(name))
			if any(c["name"].lower() == name.lower() for c in cleaned):
				frappe.throw(_("'{0}' is listed twice.").format(name))
			cleaned.append({"name": name, "price": price, **({"stock_factor": factor} if what == "portion" else {})})
		return cleaned

	# -------------------------------------------------------- takeaway and delivery
	@classmethod
	def off_premise_slot(cls, data, service_type, details, mobile):
		"""Takeaway and delivery orders have no table; they get a numbered token for the day instead."""
		details = details or {}
		extra = {}
		if service_type == "Delivery":
			extra["address"] = clean_text(details.get("address"))
			if not extra["address"] or not mobile:
				frappe.throw(_("Delivery orders need a mobile number and an address."))
			try:
				extra["delivery_charge"] = rupees(number(details.get("delivery_charge") or 0))
			except (ValueError, TypeError):
				extra["delivery_charge"] = -1
			if extra["delivery_charge"] < 0:
				frappe.throw(_("Please enter a valid delivery charge."))
		today = _now()[:10]
		tokens = [
			o.get("token", 0) for o in data.get("orders", [])
			if o.get("service_type") == service_type and str(o.get("created_at"))[:10] == today
		]
		extra["token"] = max(tokens, default=0) + 1
		if details.get("pickup_time"):
			extra["pickup_time"] = clean_text(details["pickup_time"])
		return {"table_no": f"{service_type} {extra['token']}", "area": service_type, "status": "Available"}, extra

	@classmethod
	@store_locked
	def dispatch_delivery(cls, order_id, rider=""):
		data = cls.get_data()
		order = cls._find_order(data, order_id)
		if order.get("service_type") != "Delivery" or order.get("status") != "Ready":
			frappe.throw(_("Only a delivery order that is ready can leave the restaurant."))
		order["rider"] = clean_text(rider)
		order["dispatched_at"] = _now()
		cls.save_data(data)
		return order

	@staticmethod
	def _find_order(data, order_id):
		order = next((o for o in data.get("orders", []) if o.get("order_id") == order_id), None)
		if not order:
			frappe.throw(_("Order {0} not found").format(order_id))
		return order

	@staticmethod
	def _find_bill(data, bill_no):
		bill = next((b for b in data.get("bills", []) if bill_no in (b.get("bill_no"), b.get("order_id"))), None)
		if not bill:
			frappe.throw(_("Bill {0} not found").format(bill_no))
		return bill

	# ------------------------------------------------------------- manager approval
	@staticmethod
	def _hash_pin(pin, salt):
		return hashlib.pbkdf2_hmac("sha256", str(pin).encode(), bytes.fromhex(salt), 200_000).hex()

	@classmethod
	@store_locked
	def set_manager_pin(cls, pin):
		if not re.fullmatch(r"\d{4,8}", str(pin or "")):
			frappe.throw(_("The manager PIN must be 4 to 8 digits."))
		data = cls.get_data()
		salt = secrets.token_hex(16)
		data["manager_pin"] = {"salt": salt, "hash": cls._hash_pin(pin, salt)}
		cls.save_data(data)

	@classmethod
	def check_approval(cls, data, pin, action):
		"""Managers approve with their own login. Anyone else needs a manager to type the PIN."""
		if can_approve():
			return _user()
		saved = data.get("manager_pin")
		if not saved:
			frappe.throw(_("{0} needs a manager. Ask the owner to sign in, or to set a manager PIN in Settings.").format(action))
		key = f"restaurant_wrong_pins:{_user()}"
		wrong = frappe.cache.get_value(key, expires=True) or 0
		if wrong >= 5:
			frappe.throw(_("Too many wrong PINs. Please wait ten minutes or ask a manager to sign in."))
		if pin and hmac.compare_digest(cls._hash_pin(pin, saved["salt"]), saved["hash"]):
			return _("Manager PIN, entered by {0}").format(_user())
		if pin:
			frappe.cache.set_value(key, wrong + 1, expires_in_sec=600)
			frappe.throw(_("That manager PIN is not correct."))
		frappe.throw(_("{0} needs the manager PIN.").format(action))

	# -------------------------------------------------------------------- discounts
	@classmethod
	@store_locked
	def apply_discount(cls, order_id, discount_type="percent", value=0, reason="", pin=""):
		"""Sets the discount on an open order. A value of 0 removes it."""
		data = cls.get_data()
		order = cls._find_order(data, order_id)
		if order.get("payment_status") in ("Paid", "Charged to Room") or order.get("status") in ("Paid", "Cancelled"):
			frappe.throw(_("Order {0} is already closed.").format(order_id))
		if order.get("service_type") == "Room Service":
			frappe.throw(_("Room service is charged by the hotel, so discount it there."))
		try:
			value = rupees(number(value or 0))
		except (ValueError, TypeError):
			value = -1
		if discount_type not in ("percent", "amount") or value < 0 or (discount_type == "percent" and value > 100):
			frappe.throw(_("Please enter a valid discount."))
		if value:
			subtotal = sum(i.get("amount", 0) for i in order.get("items", []))
			if discount_type == "amount" and value > subtotal:
				frappe.throw(_("The discount is more than the food total of {0}.").format(money(subtotal)))
			reason = clean_text(reason)
			if not reason:
				frappe.throw(_("Please give a reason for the discount."))
			percent = value if discount_type == "percent" else (value * 100 / subtotal if subtotal else 0)
			limit = (data.get("restaurant_info") or {}).get("discount_limit", 10)
			approved_by = _user()
			if percent > limit:
				approved_by = cls.check_approval(data, pin, _("A discount above {0}%").format(limit))
			order["discount"] = {
				"type": discount_type, "value": value, "reason": reason, "given_by": _user(), "approved_by": approved_by,
				"at": _now(),
			}
		else:
			order.pop("discount", None)
		cls._reprice_everywhere(data, order)
		cls.save_data(data)
		return order

	@classmethod
	def _reprice_everywhere(cls, data, order):
		bill = next((b for b in data.get("bills", []) if b.get("order_id") == order["order_id"]), None)
		cls.reprice(order, bill)
		for table in data.get("tables", []):
			if table.get("order_id") == order["order_id"]:
				table["order_amount"] = order["formatted_amount"]
				table["order_status"] = order["status"]

	# ------------------------------------------------------------- payments and UPI
	@staticmethod
	def clean_payments(payments, total):
		"""Checks that every share has a method, and that the shares add up to the bill exactly."""
		if isinstance(payments, str):
			payments = json.loads(payments)
		if not payments or len(payments) > 20:
			frappe.throw(_("Please enter between 1 and 20 payments."))
		cleaned = []
		for p in payments:
			method = PAYMENT_METHODS.get(str(p.get("method") or "").strip().lower())
			if not method:
				frappe.throw(
					_("Invalid payment method '{0}'. Allowed methods: Cash, UPI, Card.").format(clean_text(p.get("method"))),
					frappe.ValidationError,
				)
			reference = clean_text(p.get("reference"))
			if method != "Cash" and not reference:
				frappe.throw(_("Transaction reference is required for {0} payments.").format(method), frappe.ValidationError)
			try:
				amount = rupees(number(p.get("amount")))
			except (ValueError, TypeError):
				amount = -1
			if amount < 0 or (amount == 0 and total):
				frappe.throw(_("Every payment needs an amount."))
			cleaned.append({
				"method": method, "amount": amount, "reference": reference, "label": clean_text(p.get("label")),
				"at": _now(), "by": _user(),
			})
		paid = sum(p["amount"] for p in cleaned)
		if abs(paid - total) > 0.005:
			frappe.throw(_("The payments add up to {0}, but the bill is {1}.").format(money(paid), money(total)))
		return cleaned

	@staticmethod
	def qr_svg(text, color="#1d1a17"):
		from pyqrcode import create

		stream = io.BytesIO()
		create(text, error="M", encoding="utf-8").svg(
			stream, scale=6, background="#ffffff", module_color=color, quiet_zone=2, xmldecl=False, omithw=True
		)
		return stream.getvalue().decode().strip()

	@classmethod
	def get_upi_qr(cls, bill_no, amount=None):
		"""A UPI code with the amount already filled in. The cashier still confirms that the money arrived."""
		data = cls.get_data()
		source = next(
			(b for b in data.get("bills", []) + data.get("orders", []) if bill_no in (b.get("bill_no"), b.get("order_id"))), None
		)
		if not source:
			frappe.throw(_("Bill {0} not found").format(bill_no))
		info = data.get("restaurant_info") or {}
		if not info.get("upi_id"):
			return {"configured": False}
		amount = rupees(number(amount if amount not in (None, "") else source.get("total", 0)))
		if not 0 < amount <= source.get("total", 0):
			frappe.throw(_("Please enter a valid amount."))
		link = "upi://pay?" + urlencode(
			{
				"pa": info["upi_id"], "pn": info.get("name") or "Restaurant", "am": f"{amount:.2f}", "cu": "INR",
				"tn": source.get("bill_no") or source.get("order_id"),
			},
			quote_via=quote,
			safe="@",
		)
		return {
			"configured": True, "amount": amount, "formatted_amount": money(amount), "upi_id": info["upi_id"],
			"link": link, "svg": cls.qr_svg(link),
		}

	@classmethod
	@store_locked
	def refund_bill(cls, bill_no, amount, reason="", method="Cash", pin=""):
		"""Records money given back on a paid bill. It cannot exceed what is left of the payment."""
		data = cls.get_data()
		bill = cls._find_bill(data, bill_no)
		if bill.get("payment_status") != "Paid":
			frappe.throw(_("Only a paid bill can be refunded."))
		if bill.get("payment_method") == "Room":
			frappe.throw(_("This bill is on the guest's hotel bill. Ask the front desk to correct it there."))
		try:
			amount = rupees(number(amount))
		except (ValueError, TypeError):
			amount = 0
		left = rupees(net_total(bill))
		if not 0 < amount <= left:
			frappe.throw(_("Enter an amount between ₹1 and {0}.").format(money(left)))
		method = PAYMENT_METHODS.get(str(method).lower())
		reason = clean_text(reason)
		if not method or not reason:
			frappe.throw(_("Please choose how the money was returned and give a reason."))
		approved_by = cls.check_approval(data, pin, _("A refund"))
		bill.setdefault("refunds", []).append({
			"amount": amount, "method": method, "reason": reason, "by": _user(), "approved_by": approved_by, "at": _now(),
		})
		bill["refunded"] = rupees(sum(r["amount"] for r in bill["refunds"]))
		bill["formatted_refunded"] = money(bill["refunded"])
		order = next((o for o in data.get("orders", []) if o.get("order_id") == bill.get("order_id")), None)
		if order:
			order["refunded"] = bill["refunded"]
		cls.save_data(data)
		return bill

	# -------------------------------------------------------------- merging tables
	@staticmethod
	def sync_merged_tables(data):
		"""A merged table always mirrors its main table, and is freed together with it."""
		tables = {t.get("table_no"): t for t in data.get("tables", [])}
		for table in tables.values():
			if not table.get("merged_into"):
				continue
			main = tables.get(table["merged_into"])
			if main and main.get("status") == "Occupied" and table.get("status") == "Occupied":
				table.update({f: main.get(f) for f in MERGED_FIELDS})
			else:
				table.update({f: "" for f in MERGED_FIELDS})
				table.update({
					"status": "Available", "merged_into": "", "guests": 0, "current_booking_ref": "", "reservation_id": "",
					"reservation_time": "", "notes": "", "waiter_request": None, "bill_request": None,
				})

	@staticmethod
	def status_from_rounds(order):
		live = [b.get("status") for b in order.get("batches", []) if b.get("status") != "Cancelled"]
		for status in ("Preparing", "Confirmed", "Ready"):
			if status in live:
				return status
		return "Served"

	@classmethod
	@store_locked
	def merge_tables(cls, main_table, other_table):
		"""Seats one party across two tables with a single order and bill."""
		data = cls.get_data()
		tables = {t.get("table_no"): t for t in data.get("tables", [])}
		main, other = tables.get(main_table), tables.get(other_table)
		if not main or not other or main is other:
			frappe.throw(_("Please choose two different tables."))
		if main.get("status") != "Occupied":
			frappe.throw(_("Seat guests at {0} first.").format(main_table))
		if main.get("merged_into") or other.get("merged_into") or any(t.get("merged_into") == other_table for t in tables.values()):
			frappe.throw(_("One of these tables is already joined to another. Separate it first."))

		joining = other.get("status") == "Occupied"
		orders = {o["order_id"]: o for o in data.get("orders", [])}
		bills = {b.get("order_id"): b for b in data.get("bills", [])}
		order, extra = orders.get(main.get("order_id")), orders.get(other.get("order_id") if joining else None)
		if extra and not order:
			extra.update({"table_no": main_table, "area": main.get("area", "")})
			if extra["order_id"] in bills:
				bills[extra["order_id"]].update({"table_no": main_table, "area": main.get("area", "")})
			main["order_id"] = extra["order_id"]
			order = extra
		elif extra:
			if extra.get("discount"):
				frappe.throw(_("Remove the discount on {0} before joining the tables.").format(other_table))
			for batch in extra.get("batches", []):
				number_ = len(order["batches"]) + 1
				batch.update({"round": number_, "round_name": f"Round {number_}", "batch_id": f"{order['order_id']}-R{number_}"})
				for line in batch.get("items", []):
					line["round"] = number_
				order["batches"].append(batch)
				if batch.get("status") != "Cancelled":
					cls.add_lines(order["items"], batch.get("items", []))
			order["inventory_deducted"] = bool(order.get("inventory_deducted") or extra.get("inventory_deducted"))
			order["status"] = cls.status_from_rounds(order)
			order["badge_class"] = {"Confirmed": "badge-info", "Preparing": "badge-preparing", "Ready": "badge-warning"}.get(
				order["status"], "badge-served"
			)
			extra.update({
				"status": "Cancelled", "badge_class": "badge-neutral", "items": [], "batches": [], "merged_into": order["order_id"],
				"cancellation_reason": f"Joined with {order['order_id']}",
			})
			cls.reprice(extra, bills.get(extra["order_id"]))
			if extra["order_id"] in bills:
				bills[extra["order_id"]]["status"] = "Cancelled"
		if joining:
			main["guests"] = int(main.get("guests") or 0) + int(other.get("guests") or 0)
			for field in ("waiter_request", "bill_request"):
				if other.get(field) and not main.get(field):
					main[field] = {**other[field], "table_no": main_table}
		other.update({"status": "Occupied", "merged_into": main_table, "guests": 0, "waiter_request": None, "bill_request": None})
		if order:
			cls._reprice_everywhere(data, order)
		cls.save_data(data)
		return cls.get_floor_data()

	@classmethod
	@store_locked
	def separate_table(cls, table_no):
		"""Frees a joined table. The party, the order and the bill stay with the main table."""
		data = cls.get_data()
		table = next((t for t in data.get("tables", []) if t.get("table_no") == table_no), None)
		if not table or not table.get("merged_into"):
			frappe.throw(_("Table {0} is not joined to another table.").format(table_no))
		cls._complete_booking(table)
		table["status"] = "Available"
		cls.save_data(data)
		return cls.get_floor_data()

	@staticmethod
	def _complete_booking(table):
		ref = table.get("current_booking_ref") or table.get("reservation_id")
		if ref and frappe.db.get_value("Restaurant Reservation", {"booking_ref": ref}, "status") == "Seated":
			frappe.db.set_value("Restaurant Reservation", {"booking_ref": ref}, "status", "Completed")
			frappe.db.commit()

	# --------------------------------------------------------------- kitchen ticket
	@classmethod
	@store_locked
	def get_kitchen_ticket(cls, order_id, round_no=None):
		"""What to print on the kitchen order ticket (KOT), and whether it is a reprint."""
		data = cls.get_data()
		order = next(
			(o for o in data.get("orders", []) if o["order_id"] == order_id or any(b.get("batch_id") == order_id for b in o.get("batches", []))),
			None,
		)
		if not order:
			frappe.throw(_("Order {0} not found").format(order_id))
		batches = [
			b for b in order.get("batches", [])
			if b.get("status") != "Cancelled"
			and (order_id == b.get("batch_id") or (order_id == order["order_id"] and (not round_no or b.get("round") == int(round_no))))
		]
		if not batches:
			frappe.throw(_("There is nothing to print for this order."))
		tickets = []
		for batch in batches:
			batch["kot_prints"] = int(batch.get("kot_prints") or 0) + 1
			tickets.append({
				"batch_id": batch["batch_id"], "round": batch.get("round", 1), "table_no": order["table_no"],
				"service_type": order.get("service_type") or "Dine-in", "area": order.get("area", ""),
				"customer": order.get("customer", ""), "time": batch.get("created_time_str", ""), "date": str(batch.get("created_at"))[:10],
				"items": batch.get("items", []), "notes": batch.get("notes", ""), "reprint": batch["kot_prints"] > 1,
			})
		cls.save_data(data)
		return tickets

	# ------------------------------------------------------------------ day closing
	@classmethod
	def get_day_summary(cls):
		"""Money taken since the drawer was last closed, and the cash that should be in it."""
		data = cls.get_data()
		closings = data.get("day_closings", [])
		since = closings[-1]["at"] if closings else f"{_now()[:10]} 00:00:00"
		taken, refunded, bills = dict.fromkeys(PAYMENT_METHODS.values(), 0), dict.fromkeys(PAYMENT_METHODS.values(), 0), 0
		discounts = charged_to_rooms = 0
		for bill in data.get("bills", []):
			if bill.get("payment_status") != "Paid":
				continue
			paid_at = bill.get("paid_at") or bill.get("created_at") or ""
			if paid_at > since:
				bills += 1
				discounts += bill.get("discount_amount") or 0
				if bill.get("payment_method") == "Room":
					charged_to_rooms += bill.get("total") or 0
				for method in taken:
					taken[method] += paid_by(bill, method)
			for refund in bill.get("refunds", []):
				if refund["at"] > since:
					refunded[refund["method"]] += refund["amount"]
		unpaid = [
			{"order_id": o["order_id"], "table_no": o.get("table_no"), "formatted_amount": money(o.get("total"))}
			for o in data.get("orders", [])
			if o.get("status") not in ("Paid", "Cancelled", "Delivered") and o.get("payment_status") not in ("Paid", "Charged to Room")
		]
		return {
			"since": since,
			"bills": bills,
			"taken": {m: rupees(v) for m, v in taken.items()},
			"refunded": {m: rupees(v) for m, v in refunded.items()},
			"discounts": rupees(discounts),
			"charged_to_rooms": rupees(charged_to_rooms),
			"total": rupees(sum(taken.values()) - sum(refunded.values())),
			"cash_movement": rupees(taken["Cash"] - refunded["Cash"]),
			"suggested_opening": closings[-1].get("left_in_drawer", 0) if closings else 0,
			"unpaid_orders": unpaid,
			"history": closings[-15:][::-1],
		}

	@classmethod
	@store_locked
	def close_day(cls, opening_cash=0, counted_cash=0, left_in_drawer=0, note=""):
		try:
			opening, counted, left = (rupees(number(v or 0)) for v in (opening_cash, counted_cash, left_in_drawer))
		except (ValueError, TypeError):
			opening = counted = left = -1
		if min(opening, counted, left) < 0:
			frappe.throw(_("Please enter the cash amounts as numbers."))
		if left > counted:
			frappe.throw(_("You cannot leave more cash in the drawer than you counted."))
		summary = cls.get_day_summary()
		expected = rupees(opening + summary["cash_movement"])
		difference = rupees(counted - expected)
		note = clean_text(note)
		if difference and not note:
			frappe.throw(_("Cash differs from the expected {0}. Please add a note.").format(money(expected)))
		data = cls.get_data()
		closing = {
			"at": _now(), "since": summary["since"], "by": _user(), "opening_cash": opening, "expected_cash": expected,
			"counted_cash": counted, "difference": difference, "left_in_drawer": left, "note": note,
			"bills": summary["bills"], "taken": summary["taken"], "refunded": summary["refunded"],
			"discounts": summary["discounts"], "charged_to_rooms": summary["charged_to_rooms"], "total": summary["total"],
		}
		data.setdefault("day_closings", []).append(closing)
		cls.save_data(data)
		return closing

	# --------------------------------------------------------------------- settings
	@classmethod
	def get_pos_settings(cls):
		info = cls.get_restaurant_info()
		return {
			**{f: info.get(f) or "" for f in SETTING_FIELDS},
			"discount_limit": info.get("discount_limit", 10),
			"print_kot": bool(info.get("print_kot")),
			"has_manager_pin": bool(cls.get_data().get("manager_pin")),
			"can_approve": can_approve(),
		}

	@classmethod
	@store_locked
	def save_pos_settings(cls, values):
		if isinstance(values, str):
			values = json.loads(values)
		update = {f: clean_text(values[f]) for f in SETTING_FIELDS if f in values}
		if "name" in update and not update["name"]:
			frappe.throw(_("The restaurant needs a name."))
		if update.get("upi_id") and not re.fullmatch(r"[\w.\-]{2,256}@[A-Za-z][\w.\-]{1,64}", update["upi_id"]):
			frappe.throw(_("That does not look like a UPI ID. It should look like name@bank."))
		if "discount_limit" in values:
			try:
				limit = number(values["discount_limit"] or 0)
			except (ValueError, TypeError):
				limit = -1
			if not 0 <= limit <= 100:
				frappe.throw(_("The discount limit must be between 0 and 100."))
			update["discount_limit"] = limit
		if "print_kot" in values:
			update["print_kot"] = str(values["print_kot"]).lower() in ("1", "true")
		cls.update_restaurant_info(**update)
		return cls.get_pos_settings()
