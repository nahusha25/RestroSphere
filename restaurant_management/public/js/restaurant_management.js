// Copyright (c) 2026, Nahusha and contributors
// For license information, please see license.txt

frappe.provide('frappe.restaurant');

// Current Frappe v16 builds dropped Font Awesome, which blanks every `fa fa-*` icon in this app.
// Load our small Lucide-based replacement only when the real font is missing.
(function ensure_icons() {
	let probe = document.createElement('i');
	probe.className = 'fa fa-check';
	probe.style.display = 'none';
	document.documentElement.appendChild(probe);
	let content = getComputedStyle(probe, '::before').content;
	probe.remove();
	if (content && content !== 'none' && content !== 'normal') return;
	let link = document.createElement('link');
	link.rel = 'stylesheet';
	link.href = '/assets/restaurant_management/css/icons.css';
	document.head.appendChild(link);
})();

$(document).on('app_ready', function () {
	// Global route guard to redirect any generic 'point-of-sale' route to the connected restaurant POS
	frappe.router.on('change', function () {
		let route = frappe.get_route();
		if (route && route[0] === 'point-of-sale') {
			frappe.set_route('restaurant-order-management', 'new-order');
		}
	});

	// If page was loaded directly on point-of-sale
	let currentRoute = frappe.get_route();
	if (currentRoute && currentRoute[0] === 'point-of-sale') {
		frappe.set_route('restaurant-order-management', 'new-order');
	}

	// Launcher tiles interaction: ensure clicking Customer Booking opens customer booking page directly
	$(document).on('click', '.desktop-icon[data-name="Customer Booking"], a[href="/book"], a[href="/customer-booking"], [data-label="Customer Booking"]', function (e) {
		e.preventDefault();
		window.location.href = '/customer-booking';
	});

	// Launcher tiles interaction: ensure clicking Restaurant opens staff dashboard
	$(document).on('click', '.desktop-icon[data-name="Restaurant"], [data-label="Restaurant"]', function (e) {
		let link = $(this).attr('data-link') || $(this).attr('href');
		if (!link || link === '/desk' || link.includes('restaurant-dashboard')) {
			e.preventDefault();
			frappe.set_route('desk', 'restaurant-dashboard');
		}
	});
});
