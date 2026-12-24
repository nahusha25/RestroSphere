import frappe

no_cache = 1


def get_context(context):
	"""The app's former address. Saved links and guest QR codes keep working."""
	path = (frappe.request.path if frappe.request else "").replace("/izensphere-stay-and-dine", "/stay-and-dine", 1)
	query = frappe.request.query_string.decode() if frappe.request else ""
	frappe.local.flags.redirect_location = (path or "/stay-and-dine") + (f"?{query}" if query else "")
	raise frappe.Redirect
