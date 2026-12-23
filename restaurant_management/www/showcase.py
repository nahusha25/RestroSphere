# Copyright (c) 2026, Nahusha and contributors
# For license information, please see license.txt

import frappe

from restaurant_management import __version__

no_cache = 1


def get_context(context):
	context.no_cache = 1
	context.show_sidebar = False
	context.title = "RestroSphere | A night of service, replayed"
	context.asset_version = __version__
	context.is_staff = frappe.get_cached_value("User", frappe.session.user, "user_type") == "System User"
	return context
