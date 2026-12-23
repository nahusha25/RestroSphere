// Copyright (c) 2026, Nahusha and contributors
// For license information, please see license.txt

// The RestroSphere frame around every restaurant screen: navigation, theme, settings, printing.

frappe.provide('frappe.restaurant');

(function () {
	const R = frappe.restaurant;
	const API = 'restaurant_management.restaurant_management.services.pos_api.';
	const SCREENS = [
		['dashboard', 'restaurant-dashboard', 'layout-dashboard', 'Dashboard'],
		['floor', 'restaurant-floor-management', 'layout-grid', 'Floor'],
		['orders', 'restaurant-order-management', 'utensils', 'Orders'],
		...(frappe.boot.restaurant && frappe.boot.restaurant.has_hotel ? [['orders', 'restaurant-rooms', 'bed-double', 'Rooms']] : []),
		['kitchen', 'restaurant-kitchen-display', 'chef-hat', 'Kitchen'],
		['billing', 'restaurant-billing-payments', 'receipt-indian-rupee', 'Billing'],
		['menu', 'restaurant-menu-management', 'book-open', 'Menu'],
		['inventory', 'restaurant-inventory', 'package', 'Stock'],
		['customers', 'restaurant-customers', 'users', 'Guests'],
		['reports', 'restaurant-reports', 'chart-column', 'Reports'],
	];

	R.api = (method, args, opts = {}) => new Promise((resolve, reject) => {
		frappe.call({ method: API + method, args, ...opts, callback: r => resolve(r.message), error: reject });
	});
	R.esc = value => frappe.utils.escape_html(String(value ?? ''));
	R.icon = name => `<svg class="rs-i" aria-hidden="true"><use href="#icon-${name}"></use></svg>`;
	R.money = value => {
		const n = Math.round((Number(value) || 0) * 100) / 100;
		return '₹' + n.toLocaleString('en-IN', Number.isInteger(n) ? {} : { minimumFractionDigits: 2, maximumFractionDigits: 2 });
	};
	R.color = name => getComputedStyle(document.body).getPropertyValue(`--rs-${name}`).trim();
	R.can = area => !frappe.boot.restaurant || frappe.boot.restaurant.areas.includes(area);
	R.toast = (message, indicator = 'green') => frappe.show_alert({ message, indicator });

	/* Minutes since a server timestamp. The server's clock wins, so a wrong tablet clock does no harm. */
	R.minutes_since = stamp => {
		if (!stamp) return 0;
		const now = frappe.datetime.system_datetime ? frappe.datetime.str_to_obj(frappe.datetime.system_datetime()) : new Date();
		return Math.max(0, Math.floor((now - frappe.datetime.str_to_obj(stamp)) / 60000));
	};
	R.duration = minutes => (minutes < 60 ? `${minutes}m` : `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, '0')}m`);

	/* ---------------------------------------------------------------- printing */
	R.print = (html, width = '80mm') => {
		const frame = document.createElement('iframe');
		frame.className = 'rs-print-frame';
		document.body.appendChild(frame);
		const doc = frame.contentDocument;
		doc.open();
		doc.write(`<!DOCTYPE html><html><head><meta charset="utf-8"><style>
			@page{margin:4mm} body{margin:0 auto;max-width:${width};font:14px/1.4 ui-monospace,Consolas,monospace;color:#000}
			h1{font-size:30px;margin:0;line-height:1.1} .c{text-align:center} .row{display:flex;justify-content:space-between}
			hr{border:0;border-top:1px dashed #000;margin:8px 0} table{width:100%;border-collapse:collapse} td{padding:4px 0;vertical-align:top}
			.q{width:44px;font-weight:800;font-size:18px} .d{font-weight:700;font-size:16px} .n{font-size:13px} .t+.t{page-break-before:always}
		</style></head><body>${html}</body></html>`);
		doc.close();
		setTimeout(() => {
			frame.contentWindow.focus();
			frame.contentWindow.print();
			setTimeout(() => frame.remove(), 60000);
		}, 250);
	};

	R.print_kot = async (order_id, round_no) => {
		const tickets = await R.api('get_kitchen_ticket', { order_id, round_no });
		R.print(tickets.map(t => `
			<div class="t">
				<div class="c">${__('KITCHEN ORDER')}${t.reprint ? ` &middot; ${__('REPRINT')}` : ''}<h1>${R.esc(t.table_no)}</h1>${R.esc(t.service_type)}${t.round > 1 ? ` &middot; ${__('Round {0}', [t.round])}` : ''}</div>
				<hr><div class="row"><span>${R.esc(t.batch_id)}</span><span>${R.esc(t.time)}</span></div><hr>
				<table>${t.items.map(i => `<tr><td class="q">${i.qty}&times;</td><td><div class="d">${R.esc(i.name)}</div>${i.notes ? `<div class="n">&raquo; ${R.esc(i.notes)}</div>` : ''}</td></tr>`).join('')}</table>
				${t.notes ? `<hr><b>${__('Note')}:</b> ${R.esc(t.notes)}` : ''}
			</div>`).join(''));
	};

	R.print_bill = async bill_no => {
		const r = await frappe.call({
			method: 'restaurant_management.restaurant_management.page.restaurant_billing_payments.restaurant_billing_payments.get_receipt',
			args: { bill_no },
		});
		R.print(r.message.receipt_html);
	};

	/* ------------------------------------------------------------------- theme */
	R.set_theme = theme => {
		localStorage.setItem('restrosphere-theme', theme);
		apply_theme();
	};
	function apply_theme() {
		const kitchen = (frappe.get_route() || [])[0] === 'restaurant-kitchen-display';
		const theme = kitchen ? 'dark' : localStorage.getItem('restrosphere-theme') || 'light';
		document.body.classList.toggle('rs-dark', document.body.classList.contains('rs-app') && theme === 'dark');
		$('.rs-theme').html(R.icon(theme === 'dark' ? 'sun' : 'moon')).attr('title', theme === 'dark' ? __('Light mode') : __('Dark mode')).toggle(!kitchen);
		$(document).trigger('restrosphere-theme');
	}

	/* -------------------------------------------------------------- navigation */
	function build_rail() {
		if (document.querySelector('.rs-rail')) return;
		const links = SCREENS.filter(([area]) => R.can(area)).map(([, route, icon, label]) => `
			<a class="rs-nav" href="/desk/${route}" data-route="${route}">${R.icon(icon)}<span>${__(label)}</span></a>`).join('');
		const sells = R.can('orders') || R.can('floor') || R.can('billing');
		$(`<nav class="rs-rail" aria-label="${__('Restaurant')}">
			<a class="rs-logo" href="/desk/${(SCREENS.find(([a]) => R.can(a)) || SCREENS[1])[1]}" title="RestroSphere"><i></i></a>
			${sells ? `<button type="button" class="rs-sell">${R.icon('plus')}<span>${__('New order')}</span></button>` : ''}
			<div class="rs-links">${links}<a class="rs-nav rs-book" href="/customer-booking" target="_blank" rel="noopener" title="${__('Open the page where guests book a table')}">${R.icon('calendar-plus')}<span>${__('Booking')}</span></a></div>
			<div class="rs-foot">
				<button type="button" class="rs-theme"></button>
				${frappe.boot.restaurant && frappe.boot.restaurant.can_approve ? `<button type="button" class="rs-settings" title="${__('Restaurant settings')}">${R.icon('settings')}</button>` : ''}
				<a href="/desk" class="rs-exit" title="${__('Back to all apps')}">${R.icon('log-out')}</a>
			</div>
		</nav>`).appendTo(document.body)
			.on('click', '.rs-book', e => {
				e.preventDefault();
				e.stopPropagation();
				window.open('/customer-booking', '_blank');
			})
			.on('click', '.rs-nav:not(.rs-book), .rs-logo', function (e) {
				if (e.ctrlKey || e.metaKey) return;
				e.preventDefault();
				frappe.set_route(this.getAttribute('href').split('/').pop());
			})
			.on('click', '.rs-sell', () => R.open_pos_dialog({ on_success: () => R.refresh_screen() }))
			.on('click', '.rs-theme', () => R.set_theme(document.body.classList.contains('rs-dark') ? 'light' : 'dark'))
			.on('click', '.rs-settings', () => R.open_settings())
			.on('click', '.rs-exit', e => {
				e.preventDefault();
				document.body.classList.remove('rs-app', 'rs-dark');
				frappe.set_route('');
			});
	}

	/* Reloads whichever screen is open, after something changed it from outside. */
	R.refresh_screen = () => {
		const page = $('.page-container:visible')[0];
		if (!page) return;
		const screen = ['dashboard', 'floor_mgmt', 'order_mgmt', 'kds', 'billing_mgmt', 'menu_mgmt', 'inventory_view', 'customers_page', 'reports_page', 'rooms_page'].map(k => page[k]).find(Boolean);
		if (screen) (screen.refresh || screen.fetch_data || screen.load_data || screen.refresh_data || (() => {})).call(screen);
	};

	/* Frappe empties its breadcrumb while a workspace loads, which left screens without a title. */
	function show_title(route, title, tries = 20) {
		const area = document.querySelector(`#page-${route} .page-head .title-area`);
		if (!area) return tries && setTimeout(() => show_title(route, title, tries - 1), 150);
		if (!area.querySelector('.rs-title')) $('<h1 class="rs-title"></h1>').text(title).prependTo(area);
	}

	/* Delivered food that did not reach a hotel bill: a badge on Rooms, and a message the first time it is seen. */
	const seen = new Set();
	R.check_room_charges = async () => {
		if (!frappe.boot.restaurant || !frappe.boot.restaurant.has_hotel || !R.can('orders')) return;
		const failed = (await R.api('get_failed_room_charges').catch(() => null)) || [];
		$('.rs-nav[data-route="restaurant-rooms"]').toggleClass('has-alert', failed.length > 0).attr('data-alert', failed.length || null);
		failed.filter(f => !seen.has(f.order_id)).forEach(f => {
			seen.add(f.order_id);
			frappe.show_alert({ message: __('{0} for {1} is not on the hotel bill. Open Rooms to fix it.', [R.esc(f.formatted_amount), R.esc(f.table_no)]), indicator: 'red' }, 15);
		});
	};
	setInterval(() => { if (!document.hidden && document.body.classList.contains('rs-app')) R.check_room_charges(); }, 30000);

	function on_route() {
		const route = (frappe.get_route() || [])[0] || location.pathname.split('/').pop();
		const screen = SCREENS.find(([, r]) => r === route);
		document.body.classList.toggle('rs-app', Boolean(screen));
		if (screen) {
			build_rail();
			R.check_room_charges();
			show_title(route, __(screen[3]));
			$('.rs-nav').each(function () {
				const active = this.dataset.route === route;
				this.classList.toggle('active', active);
				if (active) this.setAttribute('aria-current', 'page');
				else this.removeAttribute('aria-current');
			});
		}
		apply_theme();
	}
	$(document).on('app_ready', () => {
		frappe.router.on('change', on_route);
		on_route();
	});

	/* ---------------------------------------------------------------- settings */
	R.open_settings = async () => {
		const s = await R.api('get_settings');
		const dialog = new frappe.ui.Dialog({
			title: __('Restaurant settings'),
			fields: [
				{ fieldname: 'name', fieldtype: 'Data', label: __('Restaurant name'), reqd: 1 },
				{ fieldname: 'tagline', fieldtype: 'Data', label: __('Tagline') },
				{ fieldname: 'phone', fieldtype: 'Data', label: __('Phone') },
				{ fieldtype: 'Column Break' },
				{ fieldname: 'gstin', fieldtype: 'Data', label: __('GSTIN') },
				{ fieldname: 'fssai', fieldtype: 'Data', label: __('FSSAI licence') },
				{ fieldname: 'upi_id', fieldtype: 'Data', label: __('UPI ID'), description: __('Payments go to this ID. Bills and the payment screen show a QR code with the amount filled in.') },
				{ fieldtype: 'Section Break' },
				{ fieldname: 'address', fieldtype: 'Small Text', label: __('Address on the bill') },
				{ fieldtype: 'Section Break', label: __('Approvals and printing') },
				{ fieldname: 'discount_limit', fieldtype: 'Float', label: __('Discount a cashier can give alone (%)'), description: __('Anything larger, and every refund, needs a manager.') },
				{ fieldname: 'print_kot', fieldtype: 'Check', label: __('Print a kitchen ticket after every order') },
				{ fieldtype: 'Column Break' },
				{ fieldname: 'pin', fieldtype: 'Password', no_new_password: 1, label: s.has_manager_pin ? __('New manager PIN') : __('Manager PIN'), description: s.has_manager_pin ? __('Leave empty to keep the current PIN.') : __('4 to 8 digits. Managers type it to approve on a cashier\'s screen.') },
			],
			primary_action_label: __('Save settings'),
			async primary_action(values) {
				const pin = values.pin;
				delete values.pin;
				if (pin && !/^\d{4,8}$/.test(pin)) return frappe.msgprint(__('The manager PIN must be 4 to 8 digits.'));
				const fields = ['name', 'tagline', 'phone', 'gstin', 'fssai', 'upi_id', 'address'];
				fields.forEach(f => { values[f] = values[f] || ''; });
				await R.api('save_settings', { values: { ...values, discount_limit: values.discount_limit || 0, print_kot: values.print_kot || 0 } });
				if (pin) await R.api('set_manager_pin', { pin });
				dialog.hide();
				R.toast(__('Settings saved'));
				R.refresh_screen();
			},
		});
		dialog.set_values({ ...s, print_kot: s.print_kot ? 1 : 0 });
		dialog.show();
	};
})();
