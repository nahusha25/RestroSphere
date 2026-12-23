// Copyright (c) 2026, Nahusha and contributors
// For license information, please see license.txt

frappe.pages['restaurant-dashboard'].on_page_load = function (wrapper) {
	const page = frappe.ui.make_app_page({ parent: wrapper, title: __('Dashboard'), single_column: true });
	frappe.breadcrumbs.add('Restaurant Management');
	page.set_primary_action(__('New Order (POS)'), () => frappe.restaurant.open_pos_dialog({ on_success: () => wrapper.dashboard.refresh() }), 'plus');
	page.add_button(__('Refresh'), () => wrapper.dashboard.refresh(), 'refresh-cw');
	wrapper.dashboard = new RestaurantDashboard(page);
};

frappe.pages['restaurant-dashboard'].on_page_show = wrapper => wrapper.dashboard && wrapper.dashboard.start();
frappe.pages['restaurant-dashboard'].on_page_hide = wrapper => wrapper.dashboard && wrapper.dashboard.stop();

const STAGES = {
	free: __('Free'), reserved: __('Reserved'), waiting: __('No order yet'), cooking: __('In kitchen'),
	ready: __('Food ready'), eating: __('Dining'), bill: __('Wants bill'), joined: __('Joined'),
};

// Where each table stands on the floor plan, in percent. The floor screen uses the same places.
const SPOTS = {
	'T-01': [19.5, 44.8], 'T-02': [18.2, 58.4], 'T-03': [55.7, 45.5], 'T-04': [70.4, 39.4], 'T-05': [33.2, 43.2], 'T-06': [42.8, 42.8],
	'T-07': [55.7, 64.5], 'T-08': [79.5, 42.8], 'T-09': [33.9, 76.8], 'T-10': [44.6, 64.5], 'T-11': [45.1, 76.8], 'T-12': [75, 58.4],
};
const PLAN_AREA = 'Main Dining Hall';
const OPEN_SPOTS = [[32, 34], [68, 34], [32, 66], [68, 66], [50, 50], [50, 20], [50, 80], [15, 50]];

class RestaurantDashboard {
	constructor(page) {
		const R = frappe.restaurant;
		const quick = [
			['takeaway', 'shopping-bag', __('Takeaway'), 'orders'],
			['book', 'calendar-plus', __('Book a table'), 'floor'],
			['qr', 'qr-code', __('Table QR codes'), 'floor'],
			['pay', 'wallet', __('Take payment'), 'billing'],
		].filter(q => R.can(q[3]));
		this.area = PLAN_AREA;
		this.$el = $(`
			<div class="dash first">
				<div class="d-calls"></div>
				<section class="d-hero">
					<div class="d-plan"></div>
					<div class="d-sales">
						<p class="d-hello"></p>
						<strong class="d-total">₹0</strong>
						<p class="d-growth"></p>
						<dl></dl>
						<div class="d-quick">${quick.map(([k, i, label]) => `<button type="button" data-quick="${k}">${R.icon(i)}${label}</button>`).join('')}</div>
					</div>
					<nav class="d-flow" aria-label="${__('Orders today')}"></nav>
				</section>
				<section class="d-hours d-card"></section>
				<section class="d-kitchen d-card"></section>
				<section class="d-dishes"></section>
				<section class="d-arrivals d-card"></section>
				<section class="d-money d-card"></section>
				<section class="d-orders d-card"></section>
			</div>`).appendTo(page.main.empty());
		const me = this;
		this.$el
			.on('click', '[data-go]', function () { frappe.set_route(this.dataset.go); })
			.on('click', '[data-area]', function () { me.area = this.dataset.area; me.render_plan(me.data); })
			.on('click', '[data-table]', function () {
				R.focus_table = this.dataset.table;
				frappe.set_route('restaurant-floor-management');
			})
			.on('click', '[data-quick]', function () {
				if (this.dataset.quick === 'takeaway') R.open_pos_dialog({ service: 'Takeaway', on_success: () => me.refresh() });
				else if (this.dataset.quick === 'book') window.open('/book', '_blank');
				else if (this.dataset.quick === 'pay') frappe.set_route('restaurant-billing-payments');
				else me.pick_qr();
			});
	}

	start() {
		this.stop();
		this.refresh();
		this.timer = setInterval(() => this.refresh(), 5000);
	}

	stop() {
		clearInterval(this.timer);
	}

	async refresh() {
		const r = await frappe.call({ method: 'restaurant_management.restaurant_management.page.restaurant_dashboard.restaurant_dashboard.get_dashboard_data' });
		const seen = JSON.stringify(r.message);
		if (!r.message || seen === this.seen) return;
		this.seen = seen;
		this.data = r.message;
		this.render(r.message);
	}

	/* The floor screen owns the printable QR stand, so choose a table here and open it there. */
	pick_qr() {
		frappe.prompt([{ fieldname: 'table', fieldtype: 'Select', reqd: 1, label: __('Table'), options: this.data.live_tables.map(t => t.table_no), default: this.data.live_tables[0].table_no }], v => {
			frappe.restaurant.focus_table = v.table;
			frappe.restaurant.focus_qr = true;
			frappe.set_route('restaurant-floor-management');
		}, __('Table QR code'), __('Show the code'));
	}

	count_to(el, value) {
		const from = this.shown || 0;
		this.shown = value;
		cancelAnimationFrame(this.counting);
		if (from === value || matchMedia('(prefers-reduced-motion: reduce)').matches || document.hidden) {
			el.textContent = frappe.restaurant.money(value);
			return;
		}
		const begin = performance.now();
		const step = now => {
			const p = Math.min(1, (now - begin) / 900);
			el.textContent = frappe.restaurant.money(p === 1 ? value : Math.round(from + (value - from) * (1 - (1 - p) ** 4)));
			if (p < 1) this.counting = requestAnimationFrame(step);
		};
		this.counting = requestAnimationFrame(step);
	}

	/* One series, so the labels carry the meaning and no legend is needed. */
	bars(points, highlight) {
		const { money } = frappe.restaurant;
		const top = Math.max(...points.map(p => p.value), 1);
		return `<div class="d-bars" role="img" aria-label="${points.map(p => `${p.label}: ${money(p.value)}`).join(', ')}">${points.map((p, i) => `
			<div class="${highlight(p, i) ? 'now' : ''} ${p.later ? 'later' : ''}" tabindex="0" data-tip="${p.label} · ${money(p.value)}"><i style="height:${p.value ? Math.max(4, p.value / top * 100) : 0}%"></i><span>${p.label}</span></div>`).join('')}</div>`;
	}

	render_plan(d) {
		const { esc, money } = frappe.restaurant;
		const areas = [...new Set(d.live_tables.map(t => t.area))];
		if (!areas.includes(this.area)) this.area = areas[0];
		const here = d.live_tables.filter(t => t.area === this.area);
		const used = Object.keys(STAGES).filter(s => s !== 'free' && here.some(t => t.stage === s));
		this.$el.find('.d-plan').toggleClass('is-open', this.area !== PLAN_AREA).html(`
			<div class="d-map">${here.map((t, i) => {
				const [x, y] = (this.area === PLAN_AREA && SPOTS[t.table_no]) || OPEN_SPOTS[i % OPEN_SPOTS.length];
				return `<button type="button" class="d-lamp stage-${t.stage}" style="left:${x}%;top:${y}%;--n:${i}" data-table="${esc(t.table_no)}" title="${esc([t.table_no, STAGES[t.stage], t.customer].filter(Boolean).join(' · '))}"><b>${esc(t.table_no.replace('T-', ''))}</b>${t.total ? `<span>${money(Math.round(t.total))}</span>` : ''}</button>`;
			}).join('')}</div>
			<div class="d-areas">${areas.map(a => {
				const all = d.live_tables.filter(t => t.area === a);
				return `<button type="button" data-area="${esc(a)}" aria-pressed="${a === this.area}">${esc(__(a))} <b>${all.filter(t => t.stage !== 'free' && t.stage !== 'reserved').length}/${all.length}</b></button>`;
			}).join('')}</div>
			<div class="d-key">${used.map(s => `<span class="legend-item"><i class="stage-dot stage-${s}"></i>${STAGES[s]}</span>`).join('')}</div>`);
	}

	render(d) {
		const R = frappe.restaurant;
		const { esc, money, icon } = R;
		const k = d.kpis;
		const find = c => this.$el.find(c);

		find('.d-calls').html((d.alerts || []).map(a => `
			<button type="button" class="call-${a.type}" data-table="${esc(a.table_no)}">${icon(a.type === 'bill' ? 'receipt' : 'bell')}<b>${esc(a.table_no)}</b>${a.type === 'bill' ? __('wants the bill') : __('is calling a waiter')}<small>${esc(a.time_str || '')}</small></button>`).join(''));

		const now = new Date();
		const user = (frappe.session.user_fullname || '').split(' ')[0];
		const hello = now.getHours() < 12 ? __('Good morning') : now.getHours() < 17 ? __('Good afternoon') : __('Good evening');
		find('.d-hello').html(`<b>${hello}${user && user !== 'Administrator' ? `, ${esc(user)}` : ''}</b>${now.toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long' })}`);
		this.count_to(find('.d-total')[0], k.today_revenue);
		const growth = parseFloat(k.revenue_growth) || 0;
		find('.d-growth').html(`${__('taken today')}${growth ? `<em class="${growth > 0 ? 'up' : 'down'}">${__('{0} against yesterday', [esc(k.revenue_growth)])}</em>` : ''}`);
		find('.d-sales dl').html([[k.today_orders, k.today_orders === 1 ? __('order') : __('orders')], [`${k.active_tables}<small>/${k.total_tables}</small>`, __('tables seated')], [k.pending_payments, k.pending_payments === 1 ? __('bill open') : __('bills open')]].map(([n, label]) => `<div><dd>${n}</dd><dt>${label}</dt></div>`).join(''));

		const f = d.flow;
		find('.d-flow').html([
			['new', 'bell', __('New'), 'restaurant-order-management'], ['cooking', 'flame', __('Cooking'), 'restaurant-kitchen-display'], ['ready', 'concierge-bell', __('Ready'), 'restaurant-kitchen-display'],
			['served', 'utensils', __('Served'), 'restaurant-floor-management'], ['paid', 'circle-check', __('Paid'), 'restaurant-billing-payments'],
		].map(([key, i, label, go]) => `<button type="button" class="${key} ${f[key] ? 'on' : ''}" data-go="${go}">${icon(i)}<b>${f[key]}</b><span>${label}</span></button>`).join('<i></i>'));

		this.render_plan(d);

		const sold = d.hours.reduce((n, h) => n + h.value, 0);
		find('.d-hours').html(`<header><h3>${__('Orders through the day')}</h3><span><b>${money(sold)}</b> ${__('ordered')}</span></header>${this.bars(d.hours, p => p.now)}`);

		const queue = [...d.kitchen_queue].sort((a, b) => b.elapsed_mins - a.elapsed_mins);
		find('.d-kitchen').html(`
			<header><h3>${__('In the kitchen')}</h3><button type="button" data-go="restaurant-kitchen-display">${__('Open kitchen')}</button></header>
			${queue.length ? queue.slice(0, 4).map(q => `<div class="d-ticket ${q.elapsed_mins >= 25 ? 'very-late' : q.elapsed_mins >= 15 ? 'late' : ''}"><b>${esc(q.table)}</b><span>${esc(q.items_summary)}</span><em>${q.elapsed_mins}m</em></div>`).join('') : `<div class="d-calm">${icon('chef-hat')}<b>${__('All caught up')}</b></div>`}
			<footer>${[queue.length > 4 ? __('{0} more waiting', [queue.length - 4]) : '', k.avg_prep_time ? __('Dishes take {0} on average', [esc(k.avg_prep_time)]) : ''].filter(Boolean).map(t => `<span>${t}</span>`).join('')}</footer>`);

		const dishes = [
			...d.popular_dishes.map(x => ({ ...x, note: __('{0} sold', [x.orders]), value: money(x.revenue) })),
			...d.more_dishes.map(x => ({ ...x, note: __('Not ordered yet'), value: money(x.price) })),
		].slice(0, 5);
		find('.d-dishes').html(`<header><h3>${d.popular_dishes.length ? __('Most ordered dishes') : __('On your menu')}</h3><button type="button" data-go="restaurant-menu-management">${__('Open menu')}</button></header>
			<div>${dishes.map((x, i) => `<button type="button" data-go="restaurant-menu-management" ${x.image ? `style="--photo:url('${encodeURI(x.image).replace(/'/g, '%27')}')"` : ''}>${x.orders ? `<i>${i + 1}</i>` : ''}<b>${esc(x.name)}</b><span>${x.note}<em>${x.value}</em></span></button>`).join('')}</div>`);

		const arrivals = d.arrivals || [];
		find('.d-arrivals').html(`<header><h3>${__('Arriving today')}</h3><button type="button" data-go="restaurant-floor-management">${__('Open floor')}</button></header>
			${arrivals.length ? arrivals.map(a => `<button type="button" class="d-arrival" data-table="${esc(a.table_no)}"><b>${esc(a.booking_time)}</b><span>${esc(a.customer_name)}<small>${__('{0} guests', [a.party_size])}</small></span><em>${esc(a.table_no)}</em></button>`).join('') : `<div class="d-calm">${icon('calendar-plus')}<b>${__('No bookings waiting')}</b></div>`}`);

		const days = d.sales_analytics;
		const paid = Object.entries(d.payments).filter(p => p[1] > 0).sort((a, b) => b[1] - a[1]);
		const total = paid.reduce((n, p) => n + p[1], 0);
		find('.d-money').html(`<header><h3>${__('Last 7 days')}</h3><span><b>${money(days.total_weekly_revenue)}</b></span></header>
			${this.bars(days.labels.map((label, i) => ({ label, value: days.datasets[0].values[i] })), (p, i) => i === 6)}
			${paid.length ? `<div class="d-paid"><h4>${__('How guests paid today')}</h4><div>${paid.map(([m, v]) => `<span style="flex:${v}" title="${esc(m)} ${money(v)}"></span>`).join('')}</div><p>${paid.map(([m, v]) => `<span>${esc(__(m))} <b>${Math.round(v / total * 100)}%</b></span>`).join('')}</p></div>` : ''}`);

		find('.d-orders').html(`<header><h3>${__('Latest orders')}</h3><button type="button" data-go="restaurant-order-management">${__('All orders')}</button></header>
			${d.recent_orders.length ? `<div class="d-table"><table><tbody>${d.recent_orders.slice(0, 6).map(o => `<tr><td><b>${esc(o.table)}</b></td><td>${esc(o.customer)}<small>${esc(o.order_id)}</small></td><td>${__('{0} dishes', [o.items])}</td><td><em class="rs-status s-${o.status.toLowerCase()}">${__(o.status)}</em></td><td>${esc(o.time_ago)}</td><td><b>${money(o.amount)}</b></td></tr>`).join('')}</tbody></table></div>` : `<div class="d-calm">${icon('receipt')}<b>${__('No orders yet')}</b></div>`}`);
		setTimeout(() => this.$el.removeClass('first'), 1400);
	}
}
