import frappe


def execute():
	"""The app is now called Stay & Dine. Drop the old desk icon (the new one ships with the app) and move the
	site's home page to the new address, unless the hotel chose its own."""
	if frappe.db.table_exists("Desktop Icon"):
		frappe.db.delete("Desktop Icon", {"name": "Izen Stay & Dine"})

	if frappe.db.get_single_value("Website Settings", "home_page") == "izensphere-stay-and-dine":
		frappe.db.set_single_value("Website Settings", "home_page", "stay-and-dine")
