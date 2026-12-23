# Copyright (c) 2026, Nahusha and contributors
# For license information, please see license.txt

import frappe
from restaurant_management.restaurant_management.services.restaurant_store import RestaurantStore
from restaurant_management.restaurant_management.services.store_utils import staff_only


@frappe.whitelist()
@staff_only
def get_kds_data(area=None, search=None):
	"""
	Returns active kitchen tickets grouped into 3 columns (Confirmed, Preparing, Ready),
	live kitchen KPIs (New Orders, Preparing, Ready, Served Today), and filter options.
	"""
	return RestaurantStore.get_kds_data(area=area, search=search)


@frappe.whitelist()
@staff_only
def update_order_status(order_id, status):
	"""
	Updates kitchen order lifecycle status:
	- Confirmed -> Preparing (Start Preparing)
	- Preparing -> Ready (Mark Ready)
	- Ready -> Served (Mark Served)
	Propagates instantly to Order Management, Floor & Tables, and Dashboard.
	"""
	return RestaurantStore.update_kitchen_status(order_id_or_batch_id=order_id, new_status=status)


@frappe.whitelist()
@staff_only
def get_kitchen_stock_summary(category=None, search=None):
	"""
	Returns inventory items separated by warehouse and kitchen stock with recent movements.
	"""
	return RestaurantStore.get_kitchen_stock_summary(category=category, search=search)


@frappe.whitelist()
@staff_only
def transfer_warehouse_to_kitchen(item_name=None, item_code=None, qty=0, staff_name=None, reason=""):
	"""
	Transfers ingredients from warehouse storage to kitchen for active preparation.
	"""
	return RestaurantStore.transfer_warehouse_to_kitchen(
		item_name=item_name, item_code=item_code, qty=qty, staff_name=staff_name, reason=reason
	)


@frappe.whitelist()
@staff_only
def transfer_kitchen_to_warehouse(item_name=None, item_code=None, qty=0, staff_name=None, reason=""):
	"""
	Transfers unused ingredients from kitchen back to warehouse storage.
	"""
	return RestaurantStore.transfer_kitchen_to_warehouse(
		item_name=item_name, item_code=item_code, qty=qty, staff_name=staff_name, reason=reason
	)


@frappe.whitelist()
@staff_only
def reset_demo_data():
	"""
	Resets demo data to baseline.
	"""
	frappe.only_for("System Manager")
	RestaurantStore.reset_to_default()
	return RestaurantStore.get_kds_data()

