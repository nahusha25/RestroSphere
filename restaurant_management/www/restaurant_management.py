# Copyright (c) 2026, Nahusha and contributors
# For license information, please see license.txt

import frappe

from restaurant_management.restaurant_management.services.store_utils import staff_areas

no_cache = 1

# The first of these that a person may use is where the app icon takes them
SCREENS = (
	("dashboard", "restaurant-dashboard"),
	("floor", "restaurant-floor-management"),
	("orders", "restaurant-order-management"),
	("kitchen", "restaurant-kitchen-display"),
	("billing", "restaurant-billing-payments"),
	("menu", "restaurant-menu-management"),
	("inventory", "restaurant-inventory"),
	("customers", "restaurant-customers"),
	("reports", "restaurant-reports"),
)


def home_for(areas):
	"""The first screen these areas allow, or the guest booking page for people who are not staff."""
	return next((f"/desk/{page}" for area, page in SCREENS if area in areas), "/customer-booking")


def get_context(context):
	"""The app icon opens /restaurant_management, which sends each person to their own screen."""
	if frappe.session.user == "Guest":
		target = "/login?redirect-to=/restaurant_management"
	else:
		is_staff = frappe.get_cached_value("User", frappe.session.user, "user_type") == "System User"
		target = home_for(staff_areas() if is_staff else ())
	frappe.local.flags.redirect_location = target
	raise frappe.Redirect(302)
