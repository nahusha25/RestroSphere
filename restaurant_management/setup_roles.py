# Copyright (c) 2026, Nahusha and contributors
# For license information, please see license.txt

import frappe

ROLES = ("Restaurant Owner", "Restaurant Cashier", "Restaurant Waiter", "Restaurant Kitchen")


def create_roles():
	"""Runs before install and before every migrate, so the pages can refer to these roles."""
	for role in ROLES:
		if not frappe.db.exists("Role", role):
			frappe.get_doc({"doctype": "Role", "role_name": role, "desk_access": 1}).insert(ignore_permissions=True)


def extend_bootinfo(bootinfo):
	"""Tells the screens what this person may use. The server checks it again on every request."""
	from restaurant_management.restaurant_management.services.store_utils import can_approve, staff_areas

	bootinfo.restaurant = {
		"areas": sorted(staff_areas()), "can_approve": can_approve(),
		"has_hotel": "izensphere_stay_and_dine" in frappe.get_installed_apps(),
	}
