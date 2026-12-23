app_name = "restaurant_management"
app_title = "Restaurant Management"
app_publisher = "Nahusha"
app_description = "Restaurant Management System"
app_email = "nahusha07@gmail.com"
app_license = "mit"

# Apps
# ------------------

# required_apps = []

# Each item in the list will be shown as an app in the apps page
add_to_apps_screen = [
	{
		"name": "restaurant_management",
		"logo": "/assets/restaurant_management/logo.jpg",
		"title": "Restaurant Management",
		"route": "/restaurant_management"
	}
]

# Includes in <head>
# ------------------

# include js, css files in header of desk.html
# app_include_css = "/assets/restaurant_management/css/restaurant_management.css"
app_include_js = [
	"/assets/restaurant_management/js/restaurant_management.js",
	"/assets/restaurant_management/js/shell.js",
	"/assets/restaurant_management/js/pos.js",
]

# include js, css files in header of web template
# web_include_css = "/assets/restaurant_management/css/restaurant_management.css"
# web_include_js = "/assets/restaurant_management/js/restaurant_management.js"

# include custom scss in every website theme (without file extension ".scss")
# website_theme_scss = "restaurant_management/public/scss/website"

# include js, css files in header of web form
# webform_include_js = {"doctype": "public/js/doctype.js"}
# webform_include_css = {"doctype": "public/css/doctype.css"}

# include js in page
# page_js = {"page" : "public/js/file.js"}

# include js in doctype views
# doctype_js = {"doctype" : "public/js/doctype.js"}
# doctype_list_js = {"doctype" : "public/js/doctype_list.js"}
# doctype_tree_js = {"doctype" : "public/js/doctype_tree.js"}
# doctype_calendar_js = {"doctype" : "public/js/doctype_calendar.js"}

# Svg Icons
# ------------------
# include app icons in desk
# app_include_icons = "restaurant_management/public/icons.svg"

# Home Pages
# ----------

# application home page (will override Website Settings)
# home_page = "login"

# website user home page (by Role)
# role_home_page = {
# 	"Role": "home_page"
# }

# Generators
# ----------

# automatically create page for each record of this doctype
# website_generators = ["Web Page"]

# automatically load and sync documents of this doctype from downstream apps
# importable_doctypes = [doctype_1]

# Jinja
# ----------

# add methods and filters to jinja environment
# jinja = {
# 	"methods": "restaurant_management.utils.jinja_methods",
# 	"filters": "restaurant_management.utils.jinja_filters"
# }

# Installation
# ------------

# before_install = "restaurant_management.install.before_install"
# after_install = "restaurant_management.install.after_install"

# Uninstallation
# ------------

# before_uninstall = "restaurant_management.uninstall.before_uninstall"
# after_uninstall = "restaurant_management.uninstall.after_uninstall"

# Integration Setup
# ------------------
# To set up dependencies/integrations with other apps
# Name of the app being installed is passed as an argument

# before_app_install = "restaurant_management.utils.before_app_install"
# after_app_install = "restaurant_management.utils.after_app_install"

# Integration Cleanup
# -------------------
# To clean up dependencies/integrations with other apps
# Name of the app being uninstalled is passed as an argument

# before_app_uninstall = "restaurant_management.utils.before_app_uninstall"
# after_app_uninstall = "restaurant_management.utils.after_app_uninstall"

# Build
# ------------------
# To hook into the build process

# after_build = "restaurant_management.build.after_build"

# Desk Notifications
# ------------------
# See frappe.core.notifications.get_notification_config

# notification_config = "restaurant_management.notifications.get_notification_config"

# Awesome Bar
# -----------
# Extra search results: list of dicts with label, description, route, index.
# route: ["List", "ToDo"], "/desk/docs/some/page", or "https://example.com"
# awesomebar_search = ["restaurant_management.search.awesomebar_results"]

# Permissions
# -----------
# Permissions evaluated in scripted ways

# permission_query_conditions = {
# 	"Event": "frappe.desk.doctype.event.event.get_permission_query_conditions",
# }
#
# has_permission = {
# 	"Event": "frappe.desk.doctype.event.event.has_permission",
# }

# Document Events
# ---------------
# Hook on document methods and events

# doc_events = {
# 	"*": {
# 		"on_update": "method",
# 		"on_cancel": "method",
# 		"on_trash": "method"
# 	}
# }

# Scheduled Tasks
# ---------------

# scheduler_events = {
# 	"all": [
# 		"restaurant_management.tasks.all"
# 	],
# 	"daily": [
# 		"restaurant_management.tasks.daily"
# 	],
# 	"hourly": [
# 		"restaurant_management.tasks.hourly"
# 	],
# 	"weekly": [
# 		"restaurant_management.tasks.weekly"
# 	],
# 	"monthly": [
# 		"restaurant_management.tasks.monthly"
# 	],
# }

# Testing
# -------

# before_tests = "restaurant_management.install.before_tests"

# Extend DocType Class
# ------------------------------
#
# Specify custom mixins to extend the standard doctype controller.
# extend_doctype_class = {
# 	"Task": "restaurant_management.custom.task.CustomTaskMixin"
# }

# Overriding Methods
# ------------------------------
#
# override_whitelisted_methods = {
# 	"frappe.desk.doctype.event.event.get_events": "restaurant_management.event.get_events"
# }
#
# each overriding function accepts a `data` argument;
# generated from the base implementation of the doctype dashboard,
# along with any modifications made in other Frappe apps
# override_doctype_dashboards = {
# 	"Task": "restaurant_management.task.get_dashboard_data"
# }

# exempt linked doctypes from being automatically cancelled
#
# auto_cancel_exempted_doctypes = ["Auto Repeat"]

# Ignore links to specified DocTypes when deleting documents
# -----------------------------------------------------------

# ignore_links_on_delete = ["Communication", "ToDo"]

# Request Events
# ----------------
app_include_css = "/assets/restaurant_management/css/restrosphere.css"

before_install = "restaurant_management.setup_roles.create_roles"
before_migrate = ["restaurant_management.setup_roles.create_roles"]
extend_bootinfo = "restaurant_management.setup_roles.extend_bootinfo"

before_request = ["restaurant_management.utils.before_request"]
# after_request = ["restaurant_management.utils.after_request"]

# Website Route Rules
# --------------------
website_route_rules = [
	{"from_route": "/book", "to_route": "book"},
	{"from_route": "/customer-booking", "to_route": "customer_booking"},
	{"from_route": "/booking", "to_route": "customer_booking"},
]

# Fixtures
fixtures = [
	{
		"dt": "Desktop Icon",
		"filters": [
			["name", "in", ["Customer Booking", "RestroSphere", "Restaurant Management", "RestroSphere"]]
		]
	}
]

# Stay & Dine asks this before a guest checks out, so food that is still cooking is never left unpaid
hotel_open_orders = "restaurant_management.restaurant_management.services.hotel_link.open_orders_for_stay"
