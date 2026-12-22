# Copyright (c) 2026, Nahusha and contributors
# For license information, please see license.txt

import datetime
import json
import frappe
try:
	from restaurant_management.restaurant_management.services.restaurant_store import RestaurantStore
	from restaurant_management.restaurant_management.services.reservation_service import ReservationService
except ImportError:
	from restaurant_management.services.restaurant_store import RestaurantStore
	from restaurant_management.services.reservation_service import ReservationService

no_cache = 1


def get_context(context):
	context.no_cache = 1
	context.show_sidebar = False
	context.full_width = True
	context.title = "Book a table | RestroSphere"

	rest_info = RestaurantStore.get_restaurant_info()
	rules = ReservationService.get_operating_rules()
	today_str = frappe.utils.nowdate()
	today_date = datetime.date.fromisoformat(today_str)
	tomorrow_str = (today_date + datetime.timedelta(days=1)).isoformat()

	# Generate 8 calendar dates (today + 7 advance days, inclusive)
	date_list = []
	for i in range(rules["advance_days"] + 1):
		d = today_date + datetime.timedelta(days=i)
		d_str = d.isoformat()
		if i == 0:
			label = "Today"
			sub = d.strftime("%d %b")
		elif i == 1:
			label = "Tomorrow"
			sub = d.strftime("%d %b")
		else:
			label = d.strftime("%a")
			sub = d.strftime("%d %b")

		date_list.append({
			"date": d_str,
			"day_label": label,
			"sub_label": sub,
			"full_label": d.strftime("%A, %d %B %Y"),
			"is_today": (i == 0),
			"is_tomorrow": (i == 1)
		})

	context.restaurant_info = rest_info
	context.rules = rules
	context.date_list = date_list
	context.today = today_str
	context.tomorrow = tomorrow_str
	context.max_capacity = rules["max_capacity"]
	context.dish_image = "/assets/restaurant_management/images/dishes/biryani_bowl.jpg"

	# Menu & prices for the "View Menu" modal on table booking
	data = RestaurantStore.get_data()
	menu_items = []
	for it in data.get("menu_items", []):
		menu_items.append({
			"item_id": it.get("item_id"),
			"name": it.get("name"),
			"category": it.get("category"),
			"price": it.get("price"),
			"is_veg": it.get("is_veg", True),
			"image": it.get("image", "/assets/restaurant_management/images/dishes/placeholder.jpg"),
			"description": it.get("description", ""),
			"available": it.get("available", True),
		})
	category_order = ["Starters", "Main Course", "Breads", "Rice & Biryani", "Desserts", "Beverages"]
	raw_cats = set(i.get("category") for i in menu_items if i.get("category"))
	ordered_cats = [c for c in category_order if c in raw_cats] + [c for c in sorted(raw_cats) if c not in category_order]
	context.menu_categories = ordered_cats
	context.menu_items_json = json.dumps(menu_items)
	csrf = ""
	try:
		csrf = getattr(getattr(frappe.local, "session", None), "data", {}).get("csrf_token", "")
		if not csrf and hasattr(frappe, "session") and hasattr(frappe.session, "data"):
			csrf = frappe.session.data.get("csrf_token", "")
	except Exception:
		pass
	if not csrf:
		try:
			from frappe.sessions import get_csrf_token
			csrf = get_csrf_token() or ""
		except Exception:
			pass
	context.csrf_token = csrf

	# Support direct booking management link: /book?ref=BK-...&token=...
	booking_ref = frappe.form_dict.get("ref") or frappe.form_dict.get("booking_ref")
	cancel_token = frappe.form_dict.get("token") or frappe.form_dict.get("cancel_token")
	manage_booking = None
	if booking_ref and cancel_token:
		try:
			manage_booking = ReservationService.get_booking_by_token(booking_ref, cancel_token)
		except Exception as e:
			context.manage_error = str(e)

	context.manage_booking = manage_booking
	context.manage_booking_json = frappe.as_json(manage_booking) if manage_booking else "null"
	context.booking_ref = booking_ref
	context.cancel_token = cancel_token

	return context
