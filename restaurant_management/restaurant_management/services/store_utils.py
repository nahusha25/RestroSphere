# Copyright (c) 2026, Nahusha and contributors
# For license information, please see license.txt

"""Small shared helpers for the restaurant store: locking, access checks and formatting."""

import functools
import hmac
import math
import re
import time
from contextlib import contextmanager

import frappe
from frappe import _

try:
	import fcntl
except ImportError:  # not available on Windows, where the app is only edited, not served
	fcntl = None

LOCK_WAIT_SECONDS = 15
MAX_WRONG_PASSCODES = 10
PASSCODE_WINDOW_SECONDS = 10 * 60


@contextmanager
def store_lock(path):
	"""
	Lets one request at a time read, change and save the store file. Without it two staff saving at the
	same moment would silently overwrite each other. Nested use within a request is safe.
	"""
	depth = getattr(frappe.local, "restaurant_store_lock_depth", 0)
	if depth or not fcntl:
		frappe.local.restaurant_store_lock_depth = depth + 1
		try:
			yield
		finally:
			frappe.local.restaurant_store_lock_depth = depth
		return

	with open(path + ".lock", "a") as lock_file:
		deadline = time.monotonic() + LOCK_WAIT_SECONDS
		while True:
			try:
				fcntl.flock(lock_file, fcntl.LOCK_EX | fcntl.LOCK_NB)
				break
			except BlockingIOError:
				if time.monotonic() > deadline:
					frappe.throw(_("The restaurant is busy saving another change. Please try again."))
				time.sleep(0.02)
		frappe.local.restaurant_store_lock_depth = 1
		try:
			yield
		finally:
			frappe.local.restaurant_store_lock_depth = 0
			fcntl.flock(lock_file, fcntl.LOCK_UN)


def store_locked(fn):
	"""Runs a store method, or an endpoint built on several of them, under the store lock."""

	@functools.wraps(fn)
	def wrapper(*args, **kwargs):
		from restaurant_management.restaurant_management.services.restaurant_store import RestaurantStore

		store = args[0] if args and isinstance(args[0], type) and issubclass(args[0], RestaurantStore) else RestaurantStore
		if not store.uses_file_lock:
			return fn(*args, **kwargs)
		with store_lock(store.get_file_path()):
			return fn(*args, **kwargs)

	return wrapper


def is_staff():
	"""Staff use desk accounts. A website customer who merely has a login is not staff."""
	user = getattr(frappe.session, "user", None)
	return user == "Administrator" or bool(
		user and user != "Guest" and frappe.get_cached_value("User", user, "user_type") == "System User"
	)


MANAGER_ROLES = {"System Manager", "Restaurant Owner", "Restaurant Manager", "F&B Manager", "Hotel Admin"}
ROLE_AREAS = {
	"Restaurant Cashier": {"floor", "orders", "billing", "customers"},
	"Restaurant Waiter": {"floor", "orders"},
	"Restaurant Kitchen": {"kitchen"},
}
ALL_AREAS = {"dashboard", "floor", "orders", "kitchen", "billing", "menu", "inventory", "customers", "reports"}
PAGE_AREAS = {
	"restaurant_dashboard": "dashboard",
	"restaurant_floor_management": "floor",
	"restaurant_order_management": "orders",
	"restaurant_kitchen_display": "kitchen",
	"restaurant_billing_payments": "billing",
	"restaurant_menu_management": "menu",
	"restaurant_inventory": "inventory",
	"restaurant_customers": "customers",
	"restaurant_reports": "reports",
}
# The store's own api_* endpoints are matched on their name, first match wins
STORE_AREAS = (
	("payment", "billing"), ("bill", "billing"), ("receipt", "billing"), ("folio", "billing"),
	("room_qr", "orders"), ("room_service", "orders"),
	("reports", "reports"), ("kitchen", "kitchen"), ("kds", "kitchen"), ("customer_base_url", "floor"),
	("customer", "customers"), ("reservations", "floor"), ("table_qr", "floor"), ("waiter", "floor"),
	("stock", "inventory"), ("inventory", "inventory"), ("wastage", "inventory"), ("supplier", "inventory"),
	("purchase", "inventory"), ("goods", "inventory"), ("batch", "inventory"), ("order", "orders"),
)
SHARED_ENDPOINTS = {
	"lookup_customer": {"floor", "orders", "customers"},
	"get_customer_history": {"floor", "orders", "customers"},
	"mark_bill_handled": {"floor", "billing"},
}


def staff_areas():
	"""
	The screens the current user may work in. Owners and managers get everything. A cashier, waiter or cook
	gets their own screens. Staff who were never given one of those roles keep the access they had before.
	"""
	roles = set(frappe.get_roles())
	mine = [areas for role, areas in ROLE_AREAS.items() if role in roles]
	if can_approve() or not mine:
		return set(ALL_AREAS)
	return set().union(*mine)


def can_approve():
	"""Owners and managers may approve discounts and refunds, and change settings."""
	user = getattr(frappe.session, "user", None)
	return user == "Administrator" or bool(user and user != "Guest" and MANAGER_ROLES & set(frappe.get_roles()))


def _areas_for(fn):
	page = fn.__module__.rsplit(".", 1)[-1]
	name = fn.__name__.removeprefix("api_")
	if page in PAGE_AREAS:
		return SHARED_ENDPOINTS.get(name, set()) | {PAGE_AREAS[page]}
	return next(({area} for part, area in STORE_AREAS if part in name), None) if page == "restaurant_store" else None


def staff_only(fn=None, *, areas=None):
	"""Allows restaurant staff only, and only those whose role covers the screen this endpoint serves."""
	if fn is None:
		return functools.partial(staff_only, areas=areas)
	needed = set(areas) if areas else _areas_for(fn)

	@functools.wraps(fn)
	def wrapper(*args, **kwargs):
		if not is_staff():
			frappe.throw(_("Only restaurant staff can do this."), frappe.PermissionError)
		if needed and not needed & staff_areas():
			frappe.throw(_("Your role does not include this. Please ask a manager."), frappe.PermissionError)
		return fn(*args, **kwargs)

	return wrapper


def check_visit_code(table, code, *also_valid, quiet=False):
	"""
	True when a guest's passcode matches. Guessing is blocked after several different wrong codes. Repeats
	of one code do not count: a phone left open from an earlier visit keeps sending its old one.
	"""
	code = str(code or "").strip()
	expected = str(table.get("visit_code") or "").strip()
	if not code or not expected:
		return False

	ip = getattr(frappe.local, "request_ip", None) or "local"
	key = f"restaurant_wrong_passcodes:{table.get('table_no')}:{ip}"
	wrong = frappe.cache.get_value(key, expires=True) or []
	if len(wrong) >= MAX_WRONG_PASSCODES:
		if quiet:
			return False
		frappe.throw(_("Too many wrong passcodes. Please ask your server for help."), frappe.TooManyRequestsError)
	if any(hmac.compare_digest(code.encode(), valid.encode()) for valid in (expected, *also_valid)):
		return True
	if code not in wrong:
		frappe.cache.set_value(key, [*wrong, code[:64]], expires_in_sec=PASSCODE_WINDOW_SECONDS)
	return False


def number(value):
	"""float() that also refuses nan and infinity, which would corrupt stock totals."""
	value = float(value)
	if not math.isfinite(value):
		raise ValueError("not a finite number")
	return value


def rupees(value):
	"""Keeps paise, but stores whole amounts as plain integers."""
	value = round(float(value or 0), 2)
	return int(value) if value == int(value) else value


def next_number(prefix, existing):
	"""PREFIX-<this year>-0001 style numbers. The sequence carries on across years, so it never repeats."""
	used = [int(m[1]) for m in (re.match(rf"{prefix}-\d{{4}}-(\d+)$", str(n or "")) for n in existing) if m]
	return f"{prefix}-{frappe.utils.now_datetime().year}-{max(used, default=0) + 1:04d}"


def clean_text(value):
	"""Guest and staff text ends up inside HTML on several screens, so markup characters are dropped."""
	return re.sub(r"[<>`]", "", str(value or "")).replace('"', "'").strip()


def money(value):
	"""₹1,250 for whole rupees, ₹1,250.50 otherwise."""
	value = round(float(value or 0), 2)
	return f"₹{int(value):,}" if value == int(value) else f"₹{value:,.2f}"


def net_total(bill):
	"""What the restaurant kept from a bill after refunds."""
	return round(bill.get("total", 0) - (bill.get("refunded") or 0), 2)


def paid_by(bill, method, net=False):
	"""How much of a paid bill came in by one method. Bills from before split payments hold a single method."""
	if bill.get("payments"):
		amount = sum(p["amount"] for p in bill["payments"] if p["method"] == method)
	else:
		label = bill.get("payment_method") or "Cash"
		single = "UPI" if "UPI" in label else "Card" if "Card" in label else "Cash"
		amount = bill.get("total", 0) if single == method else 0
	if net:
		amount -= sum(r["amount"] for r in bill.get("refunds", []) if r["method"] == method)
	return round(amount, 2)


def bill_day(bill):
	return str(bill.get("bill_date") or bill.get("created_at") or "")[:10]


def time_ago(order, minutes=False):
	"""How long ago an order was placed, worked out now rather than stored when it was created."""
	try:
		elapsed = int((frappe.utils.now_datetime() - frappe.utils.get_datetime(order["created_at"])).total_seconds() // 60)
	except Exception:
		return 0 if minutes else order.get("time_ago", "")
	elapsed = max(0, elapsed)
	if minutes:
		return elapsed
	if elapsed < 1:
		return _("Just now")
	if elapsed < 60:
		return _("{0} min ago").format(elapsed)
	if elapsed < 24 * 60:
		return _("{0} hr ago").format(elapsed // 60)
	return _("{0} days ago").format(elapsed // (24 * 60))
