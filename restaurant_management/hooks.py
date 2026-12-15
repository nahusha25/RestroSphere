Getting Izen-Bistro
$ git clone file:///home/frappe/context/apps/izensphere_stay_and_dine  --depth 1 --origin upstream
Cloning into 'izensphere_stay_and_dine'...
Ignoring dependencies of file:///home/frappe/context/apps/izensphere_stay_and_dine. To install dependencies use --resolve-deps
Installing izensphere_stay_and_dine
$ uv pip install --quiet -e /home/frappe/frappe-bench/apps/izensphere_stay_and_dine  --python /home/frappe/frappe-bench/env/bin/python
$ yarn install --check-files
yarn install v1.22.22
[1/4] Resolving packages...
[2/4] Fetching packages...
[3/4] Linking dependencies...
[4/4] Building fresh packages...
success Saved lockfile.
Done in 0.03s.
$ bench build --app izensphere_stay_and_dine
Linking /home/frappe/frappe-bench/apps/frappe/frappe/public to ./assets/frappe
/home/frappe/frappe-bench/apps/frappe/node_modules to ./assets/frappe/node_modules
/home/frappe/frappe-bench/apps/izensphere_stay_and_dine/izensphere_stay_and_dine/public to ./assets/izensphere_stay_and_dine
/home/frappe/frappe-bench/apps/izensphere_stay_and_dine/node_modules to ./assets/izensphere_stay_and_dine/node_modules
/home/frappe/frappe-bench/apps/crm/crm/public to ./assets/crm
/home/frappe/frappe-bench/apps/crm/node_modules to ./assets/crm/node_modules
/home/frappe/frappe-bench/apps/india_compliance/india_compliance/public to ./assets/india_compliance
/home/frappe/frappe-bench/apps/india_compliance/node_modules to ./assets/india_compliance/node_modules
/home/frappe/frappe-bench/apps/restaurant_management/restaurant_management/public to ./assets/restaurant_management
/home/frappe/frappe-bench/apps/erpnext/erpnext/public to ./assets/erpnext
/home/frappe/frappe-bench/apps/erpnext/node_modules to ./assets/erpnext/node_modules
/home/frappe/frappe-bench/apps/lms/lms/public to ./assets/lms
/home/frappe/frappe-bench/apps/lms/node_modules to ./assets/lms/node_modules
/home/frappe/frappe-bench/apps/payments/payments/public to ./assets/payments
Application Assets Linked


yarn run v1.22.22
$ node esbuild --production --apps izensphere_stay_and_dine --run-build-command
File                                                        Size

 DONE  Total Build Time: 66.993ms


Running build command for izensphere_stay_and_dine
$ cd frontend && npm ci --no-audit --no-fund && npm run build
npm warn Unknown env config "version-commit-hooks". This will stop working in the next major version of npm.
npm warn Unknown env config "version-tag-prefix". This will stop working in the next major version of npm.
npm warn Unknown env config "version-git-message". This will stop working in the next major version of npm.
npm warn Unknown env config "argv". This will stop working in the next major version of npm.
npm warn Unknown env config "version-git-tag". This will stop working in the next major version of npm.

added 109 packages in 3s
npm warn Unknown env config "version-commit-hooks". This will stop working in the next major version of npm.
npm warn Unknown env config "version-tag-prefix". This will stop working in the next major version of npm.
npm warn Unknown env config "version-git-message". This will stop working in the next major version of npm.
npm warn Unknown env config "argv". This will stop working in the next major version of npm.
npm warn Unknown env config "version-git-tag". This will stop working in the next major version of npm.

> kamra-frontend@2.0.0 build
> tsc -b && vite build

src/screens/PublicCheckin.tsx(160,10): error TS6133: 'signature' is declared but its value is never read.
src/screens/PublicCheckin.tsx(160,21): error TS6133: 'setSignature' is declared but its value is never read.
error Command failed with exit code 1.
info Visit https://yarnpkg.com/en/docs/cli/run for documentation about this command.
Error: Command failed: yarn build
    at genericNodeError (node:internal/errors:985:15)
    at wrappedFn (node:internal/errors:539:14)
    at checkExecSyncError (node:child_process:925:11)
    at execSync (node:child_process:997:15)
    at run_build_command_for_apps (/home/frappe/frappe-bench/apps/frappe/esbuild/esbuild.js:565:3)
    at execute (/home/frappe/frappe-bench/apps/frappe/esbuild/esbuild.js:145:3)
    at process.processTicksAndRejections (node:internal/process/task_queues:103:5) {
  status: 1,
  signal: null,
  output: [ null, null, null ],
  pid: 164,
  stdout: null,
  stderr: null
}
error Command failed with exit code 1.
info Visit https://yarnpkg.com/en/docs/cli/run for documentation about this command.
Traceback (most recent call last):
  File "/home/frappe/frappe-bench/apps/frappe/frappe/utils/bench_helper.py", line 48, in invoke
    return super().invoke(ctx)
           ~~~~~~~~~~~~~~^^^^^
  File "/home/frappe/frappe-bench/env/lib/python3.14/site-packages/click/core.py", line 1970, in invoke
    return _process_result(sub_ctx.command.invoke(sub_ctx))
                           ~~~~~~~~~~~~~~~~~~~~~~^^^^^^^^^
  File "/home/frappe/frappe-bench/env/lib/python3.14/site-packages/click/core.py", line 1353, in invoke
    return ctx.invoke(self.callback, **ctx.params)
           ~~~~~~~~~~^^^^^^^^^^^^^^^^^^^^^^^^^^^^^
  File "/home/frappe/frappe-bench/env/lib/python3.14/site-packages/click/core.py", line 907, in invoke
    return callback(*args, **kwargs)
  File "/home/frappe/frappe-bench/apps/frappe/frappe/commands/utils.py", line 90, in build
    bundle(
    ~~~~~~^
    	mode,
     ^^^^^
    ...<6 lines>...
    	esbuild_target=esbuild_target,
     ^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^
    )
    ^
  File "/home/frappe/frappe-bench/apps/frappe/frappe/bundler.py", line 265, in bundle
    frappe.commands.popen(command, cwd=frappe_app_path, env=get_node_env(), raise_err=True)
    ~~~~~~~~~~~~~~~~~~~~~^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^
  File "/home/frappe/frappe-bench/apps/frappe/frappe/commands/__init__.py", line 97, in popen
    raise subprocess.CalledProcessError(return_, command)
subprocess.CalledProcessError: Command 'yarn run production --apps izensphere_stay_and_dine --run-build-command' returned non-zero exit status 1.

Command 'yarn run production --apps izensphere_stay_and_dine --run-build-command' returned non-zero exit status 1.
ERROR: bench build --app izensphere_stay_and_dine
subprocess.CalledProcessError: Command 'bench build --app izensphere_stay_and_dine' returned non-zero exit status 1.

The above exception was the direct cause of the following exception:

Traceback (most recent call last):
  File "/home/frappe/.local/bin/bench", line 7, in <module>
    sys.exit(cli())
             ~~~^^
  File "/home/frappe/.local/lib/python3.14/site-packages/bench/cli.py", line 132, in cli
    bench_command()
    ~~~~~~~~~~~~~^^
  File "/home/frappe/.local/lib/python3.14/site-packages/bench/commands/make.py", line 181, in get_app
    get_app(
    ~~~~~~~^
    	git_url,
     ^^^^^^^^
    ...<7 lines>...
    	compress_artifacts=compress_artifacts,
     ^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^
    )
    ^
  File "/home/frappe/.local/lib/python3.14/site-packages/bench/app.py", line 787, in get_app
    app.install(verbose=verbose, skip_assets=skip_assets, restart_bench=restart_bench)
    ~~~~~~~~~~~^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^
  File "/home/frappe/.local/lib/python3.14/site-packages/bench/utils/render.py", line 126, in wrapper_fn
    return fn(*args, **kwargs)
  File "/home/frappe/.local/lib/python3.14/site-packages/bench/app.py", line 254, in install
    install_app(
    ~~~~~~~~~~~^
    	app=app_name,
     ^^^^^^^^^^^^^
    ...<6 lines>...
    	using_cached=using_cached,
     ^^^^^^^^^^^^^^^^^^^^^^^^^^
    )
    ^
  File "/home/frappe/.local/lib/python3.14/site-packages/bench/app.py", line 969, in install_app
    build_assets(bench_path=bench_path, app=app, using_cached=using_cached)
    ~~~~~~~~~~~~^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^
  File "/home/frappe/.local/lib/python3.14/site-packages/bench/utils/bench.py", line 405, in build_assets
    exec_cmd(command, cwd=bench_path, env=env)
    ~~~~~~~~^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^
  File "/home/frappe/.local/lib/python3.14/site-packages/bench/utils/__init__.py", line 193, in exec_cmd
    raise CommandFailedError(cmd) from subprocess.CalledProcessError(return_code, cmd)
bench.exceptions.CommandFailedError: bench build --app izensphere_stay_and_dine

process "/bin/sh -c bench get-app file:///home/frappe/context/apps/izensphere_stay_and_dine   `#stage-apps-izensphere_stay_and_dine`" did not complete successfully: exit code: 1
------
[stage-0 38/41] RUN --mount=type=cache,sharing=locked,target=/home/frappe/.cache,uid=1000,gid=1000   --mount=type=bind,source=apps/izensphere_stay_and_dine,target=/home/frappe/context/apps/izensphere_stay_and_dine   bench get-app file:///home/frappe/context/apps/izensphere_stay_and_dine   `#stage-apps-izensphere_stay_and_dine`:
File "/home/frappe/.local/lib/python3.14/site-packages/bench/app.py", line 969, in install_app
build_assets(bench_path=bench_path, app=app, using_cached=using_cached)
~~~~~~~~~~~~^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^
File "/home/frappe/.local/lib/python3.14/site-packages/bench/utils/bench.py", line 405, in build_assets
exec_cmd(command, cwd=bench_path, env=env)
~~~~~~~~^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^
File "/home/frappe/.local/lib/python3.14/site-packages/bench/utils/__init__.py", line 193, in exec_cmd
raise CommandFailedError(cmd) from subprocess.CalledProcessError(return_code, cmd)
bench.exceptions.CommandFailedError: bench build --app izensphere_stay_and_dine
17.80
------
failed to solve: process "/bin/sh -c bench get-app file:///home/frappe/context/apps/izensphere_stay_and_dine   `#stage-apps-izensphere_stay_and_dine`" did not complete successfully: exit code: 1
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
# add_to_apps_screen = [
# 	{
# 		"name": "restaurant_management",
# 		"logo": "/assets/restaurant_management/logo.png",
# 		"title": "Restaurant Management",
# 		"route": "/restaurant_management",
# 		"has_permission": "restaurant_management.api.permission.has_app_permission"
# 	}
# ]

# Includes in <head>
# ------------------

# include js, css files in header of desk.html
# app_include_css = "/assets/restaurant_management/css/restaurant_management.css"
app_include_js = "/assets/restaurant_management/js/restaurant_management.js"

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


