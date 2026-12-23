// Copyright (c) 2026, Nahusha and contributors
// For license information, please see license.txt

// Full-screen point of sale and the payment screen. Both are shared by every restaurant page.

frappe.provide('frappe.restaurant');

(function () {
	const R = frappe.restaurant;
	const { esc, icon, money } = R;
	const ORDERS = 'restaurant_management.restaurant_management.page.restaurant_order_management.restaurant_order_management.';
	const SERVICE = [['Dine-in', 'armchair'], ['Takeaway', 'shopping-bag'], ['Delivery', 'bike']];
	if (frappe.boot.restaurant && frappe.boot.restaurant.has_hotel) SERVICE.push(['Room Service', 'bed-double', 'Room']);
	const same = text => (text || '').replace(/[—–]/g, '-').trim().toLowerCase();

	/**
	 * Opens the point of sale.
	 * @param {string} [options.target_table_no] table to order for
	 * @param {string} [options.existing_order_id] order that receives another round
	 * @param {Object} [options.existing_table] table details from the floor
	 * @param {Function} [options.on_success] called after an order was sent
	 */
	R.open_pos_dialog = async (options = {}) => {
		if (R.pos) R.pos.close(true);
		const data = await R.api('get_pos_data', {}, { freeze: true, freeze_message: __('Opening the till...') });
		R.pos = new PointOfSale(data, options);
	};

	class PointOfSale {
		constructor(data, options) {
			this.options = options;
			this.cart = [];
			this.category = 'All';
			this.query = '';
			this.diet = 'all';
			this.service = options.service || 'Dine-in';
			this.guest = { name: '', mobile: '', id: '' };
			this.delivery = { address: '', delivery_charge: '', pickup_time: '' };
			this.load(data);
			this.stay = this.stays.find(s => s.reservation === options.reservation) || null;
			this.order = this.orders.find(o => o.order_id === options.existing_order_id) || null;
			this.table_no = options.target_table_no || (this.order ? this.order.table_no : '');
			if (this.order) this.service = this.order.service_type || 'Dine-in';
			const table = options.existing_table || this.tables.find(t => t.table_no === this.table_no);
			const known = this.order || table || {};
			this.guest = { name: known.customer || '', mobile: known.customer_mobile || '', id: known.customer_id || '' };
			if (this.stay) this.guest = { name: this.stay.guest_name, mobile: '', id: '' };
			this.build();
		}

		load(data) {
			this.orders = data.orders || [];
			this.tables = (data.all_tables || []).filter(t => t.area !== 'Room Service' && !String(t.table_no).startsWith('Room '));
			this.menu = data.menu_items || [];
			this.categories = data.menu_categories || [];
			this.customers = data.customers || [];
			this.settings = data.settings || {};
			this.stays = data.stays || [];
		}

		build() {
			this.$el = $(`
				<div class="rs-pos" role="dialog" aria-modal="true" aria-label="${__('Point of sale')}">
					<header class="pos-top">
						<button type="button" class="rs-round pos-close" title="${__('Close')}">${icon('arrow-left')}</button>
						<div class="pos-seg" role="tablist">${SERVICE.map(([name, i, label]) => `<button type="button" role="tab" data-service="${name}">${icon(i)}<span>${__(label || name)}</span></button>`).join('')}</div>
						<label class="pos-search">${icon('search')}<input type="search" placeholder="${__('Search dishes')}" aria-label="${__('Search dishes')}"><kbd>/</kbd></label>
						<div class="pos-diet"><button type="button" data-diet="veg" title="${__('Vegetarian only')}"><i class="diet veg"></i>${__('Veg')}</button><button type="button" data-diet="nonveg" title="${__('Non-vegetarian only')}"><i class="diet nonveg"></i>${__('Non-veg')}</button></div>
						<button type="button" class="pos-running">${icon('clock')}<span>${__('Running orders')}</span><b></b></button>
					</header>
					<nav class="pos-cats"></nav>
					<main class="pos-menu"></main>
					<aside class="pos-bill">
						<div class="pos-who"></div>
						<div class="pos-lines"></div>
						<div class="pos-sum"></div>
					</aside>
					<button type="button" class="pos-peek"></button>
				</div>`).appendTo(document.body);
			document.body.classList.add('rs-pos-open');
			this.bind();
			this.render_all();
			if (this.service === 'Dine-in' && !this.table_no) this.pick_table();
			if (this.service === 'Room Service' && !this.stay && !this.order) this.pick_room();
		}

		bind() {
			const me = this;
			this.$el
				.on('click', '.pos-close', () => this.close())
				.on('click', '.pos-seg button', function () { me.set_service(this.dataset.service); })
				.on('input', '.pos-search input', function () { me.query = this.value.trim().toLowerCase(); me.render_menu(); })
				.on('click', '.pos-diet button', function () { me.diet = me.diet === this.dataset.diet ? 'all' : this.dataset.diet; me.render_menu(); })
				.on('click', '.pos-cats button', function () { me.category = this.dataset.cat; me.render_cats(); me.render_menu(); me.$el.find('.pos-menu')[0].scrollTop = 0; })
				.on('click', '.pos-dish', function () { me.tap(this.dataset.id, this); })
				.on('click', '.pos-line [data-step]', function () { me.step(this.closest('.pos-line').dataset.key, Number(this.dataset.step)); })
				.on('click', '.pos-line .pos-line-edit', function () { me.edit_line(this.closest('.pos-line').dataset.key); })
				.on('click', '.pos-table', () => (this.service === 'Room Service' ? this.pick_room() : this.pick_table()))
				.on('click', '.pos-guest', () => (this.service === 'Room Service' ? this.pick_room() : this.edit_guest()))
				.on('click', '.pos-running', () => this.show_running())
				.on('click', '.pos-send', () => this.send())
				.on('click', '.pos-pay', () => this.send(true))
				.on('click', '.pos-take-payment', () => this.pay())
				.on('click', '.pos-discount', () => R.open_discount(this.order, order => { this.order = order; this.render_bill(); }))
				.on('click', '.pos-peek', () => this.$el.toggleClass('show-bill'))
				.on('change', '.pos-note', function () { me.note = this.value; });
			this.keys = e => {
				if ($('.modal.show, .rs-pay, .pos-sheet').length) return;
				if (e.key === 'Escape') this.close();
				if (e.key === '/' && !/INPUT|TEXTAREA/.test(document.activeElement.tagName)) {
					e.preventDefault();
					this.$el.find('.pos-search input').focus();
				}
			};
			document.addEventListener('keydown', this.keys);
		}

		close(force) {
			const leave = () => {
				document.removeEventListener('keydown', this.keys);
				document.body.classList.remove('rs-pos-open');
				this.$el.remove();
				$('.pos-sheet').remove();
				R.pos = null;
			};
			if (force || !this.cart.length) return leave();
			frappe.confirm(__('This order has not been sent to the kitchen. Close it and lose these dishes?'), leave);
		}

		render_all() {
			this.$el.find('.pos-seg button').each((_, b) => {
				const on = b.dataset.service === this.service;
				b.classList.toggle('active', on);
				b.setAttribute('aria-selected', on);
				b.disabled = Boolean(this.order) && !on;
			});
			this.$el.find('.pos-running b').text(this.open_orders().length || '');
			this.render_cats();
			this.render_menu();
			this.render_bill();
		}

		open_orders() {
			return this.orders.filter(o => !['Paid', 'Cancelled', 'Delivered'].includes(o.status) && o.service_type !== 'Room Service');
		}

		set_service(service) {
			if (service === this.service) return;
			this.service = service;
			this.table_no = '';
			if (this.stay) this.guest = { name: '', mobile: '', id: '' };
			this.stay = null;
			this.render_all();
			if (service === 'Dine-in') this.pick_table();
			if (service === 'Delivery') this.edit_guest();
			if (service === 'Room Service') this.pick_room();
		}

		/* ---------------------------------------------------------------- menu */
		render_cats() {
			const names = ['All', ...this.categories.filter(c => this.menu.some(m => same(m.category) === same(c)))];
			this.$el.find('.pos-cats').html(names.map(name => {
				const dishes = name === 'All' ? this.menu : this.menu.filter(m => same(m.category) === same(name));
				const photo = (dishes.find(d => d.image) || {}).image;
				return `<button type="button" class="${name === this.category ? 'active' : ''}" data-cat="${esc(name)}">
					${name === 'All' ? `<i>${icon('layout-grid')}</i>` : `<i style="background-image:url('${esc(photo || '')}')"></i>`}
					<span>${esc(__(name))}</span><small>${dishes.length}</small></button>`;
			}).join(''));
		}

		render_menu() {
			this.$el.find('.pos-diet button').each((_, b) => b.classList.toggle('active', b.dataset.diet === this.diet));
			const shown = this.menu.filter(m =>
				(this.category === 'All' || this.query || same(m.category) === same(this.category)) &&
				(this.diet === 'all' || (this.diet === 'veg') === Boolean(m.is_veg)) &&
				(!this.query || `${m.name} ${m.item_id} ${m.category}`.toLowerCase().includes(this.query)));
			if (!shown.length) {
				this.$el.find('.pos-menu').html(`<div class="rs-empty">${icon('search')}<b>${__('No dishes found')}</b><span>${__('Try another word or category.')}</span></div>`);
				return;
			}
			this.$el.find('.pos-menu').html(`<div class="pos-grid">${shown.map(m => {
				const gone = m.available === false || m.stock_status === 'out_of_stock';
				const count = this.cart.filter(l => l.item_id === m.item_id).reduce((n, l) => n + l.qty, 0);
				const from = m.portions && m.portions.length > 1;
				const price = m.portions && m.portions.length ? Math.min(...m.portions.map(p => p.price)) : m.price;
				return `<button type="button" class="pos-dish ${gone ? 'gone' : ''}" data-id="${esc(m.item_id)}" ${gone ? 'disabled' : ''}>
					<span class="pos-photo">${m.image ? `<img src="${esc(m.image)}" alt="" loading="lazy">` : `<em>${esc(m.name[0])}</em>`}
						${count ? `<b class="pos-count">${count}</b>` : ''}
						${gone ? `<b class="pos-flag">${m.available === false ? __('Not available') : __('Sold out')}</b>` : m.stock_status === 'low_stock' ? `<b class="pos-flag low">${__('Low stock')}</b>` : ''}</span>
					<span class="pos-dish-name"><i class="diet ${m.is_veg ? 'veg' : 'nonveg'}"></i>${esc(m.name)}</span>
					<span class="pos-price">${from ? `<small>${__('from')}</small> ` : ''}${money(price)}</span></button>`;
			}).join('')}</div>`);
		}

		tap(id, el) {
			const item = this.menu.find(m => m.item_id === id);
			if ((item.portions && item.portions.length > 1) || (item.addons || []).length) return this.choose_options(item);
			this.add(item, { portion: item.portions && item.portions[0] ? item.portions[0].name : '' });
			el.classList.remove('bump');
			void el.offsetWidth;
			el.classList.add('bump');
		}

		add(item, { portion = '', addons = [], notes = '', qty = 1 } = {}) {
			const p = (item.portions || []).find(x => x.name === portion);
			const extra = addons.map(n => item.addons.find(a => a.name === n)).filter(Boolean);
			const key = [item.item_id, portion, addons.join('+'), notes].join('|');
			const line = this.cart.find(l => l.key === key);
			if (line) line.qty += qty;
			else {
				this.cart.push({
					key, item_id: item.item_id, name: item.name, portion, addons, notes, qty, is_veg: item.is_veg, image: item.image,
					price: (p ? p.price : item.price) + extra.reduce((s, a) => s + a.price, 0),
				});
			}
			this.fresh = key;
			this.render_menu();
			this.render_bill();
		}

		step(key, by) {
			const line = this.cart.find(l => l.key === key);
			line.qty += by;
			if (line.qty < 1) this.cart = this.cart.filter(l => l !== line);
			this.render_menu();
			this.render_bill();
		}

		choose_options(item, line) {
			const start = line || { portion: item.portions && item.portions.length ? item.portions[0].name : '', addons: [], notes: '', qty: 1 };
			const $sheet = this.sheet(`
				<div class="pos-option-head">${item.image ? `<img src="${esc(item.image)}" alt="">` : ''}<div><h3><i class="diet ${item.is_veg ? 'veg' : 'nonveg'}"></i>${esc(item.name)}</h3><p>${esc(item.description || '')}</p></div></div>
				${(item.portions || []).length ? `<h4>${__('Portion')}</h4><div class="pos-choices">${item.portions.map(p => `<label><input type="radio" name="rs-portion" value="${esc(p.name)}" ${p.name === start.portion ? 'checked' : ''}><span>${esc(p.name)}<b>${money(p.price)}</b></span></label>`).join('')}</div>` : ''}
				${(item.addons || []).length ? `<h4>${__('Add-ons')}</h4><div class="pos-choices">${item.addons.map(a => `<label><input type="checkbox" value="${esc(a.name)}" ${start.addons.includes(a.name) ? 'checked' : ''}><span>${esc(a.name)}<b>+ ${money(a.price)}</b></span></label>`).join('')}</div>` : ''}
				<h4>${__('Note for the kitchen')}</h4>
				<div class="pos-quick">${['Less spicy', 'Extra spicy', 'No onion', 'No garlic', 'Jain'].map(n => `<button type="button">${__(n)}</button>`).join('')}</div>
				<input type="text" class="rs-input pos-line-note" maxlength="140" value="${esc(start.notes)}" placeholder="${__('Anything the chef should know')}">
				<button type="button" class="rs-btn primary wide">${line ? __('Update dish') : __('Add to order')}</button>`);
			$sheet.on('click', '.pos-quick button', function () {
				const $note = $sheet.find('.pos-line-note');
				$note.val([$note.val(), this.textContent].filter(Boolean).join(', '));
			});
			$sheet.on('click', '.rs-btn.primary', () => {
				if (line) this.cart = this.cart.filter(l => l !== line);
				this.add(item, {
					portion: $sheet.find('input[type=radio]:checked').val() || '',
					addons: $sheet.find('input[type=checkbox]:checked').get().map(c => c.value),
					notes: $sheet.find('.pos-line-note').val().trim(),
					qty: start.qty,
				});
				$sheet.remove();
			});
		}

		edit_line(key) {
			const line = this.cart.find(l => l.key === key);
			this.choose_options(this.menu.find(m => m.item_id === line.item_id), line);
		}

		sheet(html, wide) {
			$('.pos-sheet').remove();
			const $sheet = $(`<div class="pos-sheet"><div class="pos-sheet-body ${wide ? 'wide' : ''}"><button type="button" class="rs-round pos-sheet-close" title="${__('Close')}">${icon('x')}</button>${html}</div></div>`).appendTo(document.body);
			const shut = e => { if (e.key === 'Escape') { $sheet.remove(); document.removeEventListener('keydown', shut, true); e.stopPropagation(); } };
			document.addEventListener('keydown', shut, true);
			$sheet.on('click', e => { if (e.target === $sheet[0]) $sheet.remove(); }).on('click', '.pos-sheet-close', () => $sheet.remove());
			return $sheet;
		}

		/* --------------------------------------------------- table, guest, orders */
		pick_table() {
			if (this.order) return;
			const areas = [...new Set(this.tables.map(t => t.area))];
			const $sheet = this.sheet(`<h3>${__('Which table?')}</h3><p class="rs-muted">${__('Tables with a running order get another round.')}</p>
				${areas.map(area => `<h4>${esc(__(area))}</h4><div class="pos-tables">${this.tables.filter(t => t.area === area).map(t => {
					const busy = t.status === 'Occupied';
					return `<button type="button" class="${busy ? 'busy' : ''} ${t.table_no === this.table_no ? 'active' : ''}" data-table="${esc(t.table_no)}"><b>${esc(t.table_no)}</b><span>${busy ? esc(t.customer || __('Seated')) : __('{0} seats', [t.capacity])}</span>${busy && t.order_id ? `<small>${esc(t.order_amount || '')}</small>` : ''}</button>`;
				}).join('')}</div>`).join('')}`, true);
			$sheet.on('click', '.pos-tables button', e => {
				const table = this.tables.find(t => t.table_no === e.currentTarget.dataset.table);
				this.table_no = table.table_no;
				this.order = table.order_id ? this.orders.find(o => o.order_id === table.order_id) || null : null;
				if (table.status === 'Occupied') this.guest = { name: table.customer || '', mobile: table.customer_mobile || '', id: table.customer_id || '' };
				$sheet.remove();
				this.render_all();
			});
		}

		pick_room() {
			if (this.order) return;
			const many = new Set(this.stays.map(s => s.property)).size > 1;
			const $sheet = this.sheet(`<h3>${__('Which room?')}</h3><p class="rs-muted">${__('The food goes on the guest\'s hotel bill when it is delivered.')}</p>${R.room_buttons(this.stays, many, this.stay && this.stay.reservation)}`, true);
			$sheet.on('click', '.pos-tables button', e => {
				this.stay = this.stays.find(s => s.reservation === e.currentTarget.dataset.stay);
				this.guest = { name: this.stay.guest_name, mobile: '', id: '' };
				$sheet.remove();
				this.render_all();
			});
		}

		edit_guest() {
			const delivery = this.service === 'Delivery';
			const takeaway = this.service === 'Takeaway';
			const dialog = new frappe.ui.Dialog({
				title: delivery ? __('Delivery details') : __('Guest details'),
				fields: [
					{ fieldname: 'mobile', fieldtype: 'Data', label: __('Mobile number'), reqd: delivery, description: __('A returning guest is found by their number.') },
					{ fieldname: 'name', fieldtype: 'Data', label: __('Name') },
					{ fieldname: 'known', fieldtype: 'HTML' },
					{ fieldname: 'address', fieldtype: 'Small Text', label: __('Delivery address'), hidden: !delivery, reqd: delivery },
					{ fieldname: 'delivery_charge', fieldtype: 'Currency', label: __('Delivery charge'), hidden: !delivery },
					{ fieldname: 'pickup_time', fieldtype: 'Data', label: __('Pickup time'), hidden: !takeaway, description: __('For example 8:30 PM') },
				],
				primary_action_label: __('Done'),
				primary_action: v => {
					const mobile = (v.mobile || '').replace(/\D/g, '').slice(-10);
					if (v.mobile && mobile.length !== 10) return frappe.msgprint(__('Please enter a 10-digit mobile number.'));
					const known = this.customers.find(c => mobile && c.mobile === mobile);
					this.guest = { name: v.name || '', mobile, id: known ? known.customer_id : '' };
					this.delivery = { address: v.address || '', delivery_charge: v.delivery_charge || '', pickup_time: v.pickup_time || '' };
					dialog.hide();
					this.render_bill();
				},
			});
			const show_known = () => {
				const mobile = (dialog.get_value('mobile') || '').replace(/\D/g, '').slice(-10);
				const c = this.customers.find(x => mobile.length === 10 && x.mobile === mobile);
				if (c && !dialog.get_value('name')) dialog.set_value('name', c.name);
				dialog.get_field('known').$wrapper.html(c ? `<div class="rs-known">${icon('star')} ${__('Returning guest: {0} visits', [c.total_visits || 1])}</div>` : '');
			};
			dialog.set_values({ ...this.guest, ...this.delivery });
			dialog.get_field('mobile').$input.attr('inputmode', 'numeric').on('input', show_known);
			dialog.get_field('name').$input.attr('list', 'rs-guests').after(`<datalist id="rs-guests">${this.customers.map(c => `<option value="${esc(c.name)}">${esc(c.mobile)}</option>`).join('')}</datalist>`)
				.on('change', e => {
					const c = this.customers.filter(x => x.name === e.target.value);
					if (c.length === 1 && !dialog.get_value('mobile')) dialog.set_value('mobile', c[0].mobile).then(show_known);
				});
			dialog.show();
			show_known();
		}

		show_running() {
			const open = this.open_orders();
			const $sheet = this.sheet(`<h3>${__('Running orders')}</h3>${open.length ? `<div class="pos-orders">${open.map(o => `
				<button type="button" data-id="${esc(o.order_id)}"><b>${esc(o.table_no)}</b><span>${esc(o.customer || '')}<small>${esc(o.order_id)} &middot; ${esc(o.time_ago || '')}</small></span>
				<em class="rs-status s-${esc(o.status.toLowerCase())}">${esc(__(o.status))}</em><strong>${money(o.total)}${o.payment_status === 'Paid' ? `<small>${__('Paid')}</small>` : ''}</strong></button>`).join('')}</div>` : `<div class="rs-empty">${icon('utensils')}<b>${__('Nothing running')}</b></div>`}`, true);
			$sheet.on('click', '.pos-orders button', e => {
				this.order = open.find(o => o.order_id === e.currentTarget.dataset.id);
				this.service = this.order.service_type || 'Dine-in';
				this.table_no = this.order.table_no;
				this.guest = { name: this.order.customer, mobile: this.order.customer_mobile, id: this.order.customer_id };
				$sheet.remove();
				this.render_all();
			});
		}

		/* ---------------------------------------------------------------- bill */
		totals() {
			const fresh = this.cart.reduce((s, l) => s + l.price * l.qty, 0);
			const subtotal = fresh + (this.order ? this.order.subtotal || 0 : 0);
			const d = (this.order && this.order.discount) || {};
			const off = Math.round((d.type === 'percent' ? subtotal * d.value / 100 : Math.min(d.value || 0, subtotal)) * 100) / 100;
			const charge = this.order ? this.order.delivery_charge || 0 : this.service === 'Delivery' ? Number(this.delivery.delivery_charge) || 0 : 0;
			const tax = Math.round((subtotal - off + charge) * 5) / 100;
			return { fresh, subtotal, off, charge, tax, total: subtotal - off + charge + tax };
		}

		render_bill() {
			const t = this.totals();
			const count = this.cart.reduce((n, l) => n + l.qty, 0);
			const room = this.service === 'Room Service';
			const place = room && !this.order ? (this.stay ? this.stay.room_number : __('Choose room')) : this.service === 'Dine-in' ? this.table_no || __('Choose table') : this.order ? this.order.table_no : __(this.service);
			const paid = this.order && this.order.payment_status === 'Paid';
			this.$el.find('.pos-who').html(`
				<button type="button" class="pos-table ${(this.service === 'Dine-in' && !this.table_no) || (room && !this.stay && !this.order) ? 'needs' : ''}" ${this.order || !(room || this.service === 'Dine-in') ? 'disabled' : ''}><small>${room ? __('Room') : this.service === 'Dine-in' ? __('Table') : __('Order')}</small><b>${esc(place)}</b></button>
				<button type="button" class="pos-guest ${this.service === 'Delivery' && !this.delivery.address && !this.order ? 'needs' : ''}">${icon('user')}<span><b>${esc(this.guest.name || __('Add guest'))}</b><small>${esc(this.guest.mobile || (this.service === 'Delivery' ? __('Address needed') : room ? __('Goes on the hotel bill') : __('Optional')))}</small></span></button>`);

			const old = this.order ? this.order.items || [] : [];
			this.$el.find('.pos-lines').html(`
				${old.length ? `<details class="pos-old" ${this.cart.length ? '' : 'open'}><summary>${__('Already ordered')} <b>${old.reduce((n, i) => n + Number(i.qty || 1), 0)}</b></summary>${old.map(i => `<div class="pos-old-line"><span>${i.qty} &times; ${esc(i.name)}</span><span>${money(i.amount)}</span></div>`).join('')}</details>` : ''}
				${this.cart.map(l => `
					<div class="pos-line ${l.key === this.fresh ? 'fresh' : ''}" data-key="${esc(l.key)}">
						<button type="button" class="pos-line-edit" title="${__('Edit dish')}"><b>${esc(l.name)}</b><small>${esc([l.portion, ...l.addons, l.notes].filter(Boolean).join(' · ') || __('Add a note'))}</small></button>
						<div class="pos-step"><button type="button" data-step="-1" aria-label="${__('One less')}">${icon(l.qty > 1 ? 'minus' : 'trash-2')}</button><b>${l.qty}</b><button type="button" data-step="1" aria-label="${__('One more')}">${icon('plus')}</button></div>
						<strong>${money(l.price * l.qty)}</strong>
					</div>`).join('')}
				${!this.cart.length && !old.length ? `<div class="rs-empty">${icon('utensils')}<b>${__('Start with a dish')}</b><span>${__('Tap a photo to add it here.')}</span></div>` : ''}
				${this.cart.length ? `<input type="text" class="rs-input pos-note" maxlength="200" placeholder="${__('Note for the whole order')}" value="${esc(this.note || '')}">` : ''}`);
			this.fresh = null;

			const row = (label, value) => `<div><span>${label}</span><span>${value}</span></div>`;
			const may_bill = R.can('billing');
			this.$el.find('.pos-sum').html(`
				${row(__('Subtotal'), money(t.subtotal))}
				${t.off ? row(__('Discount'), `&minus; ${money(t.off)}`) : ''}
				${t.charge ? row(__('Delivery'), money(t.charge)) : ''}
				${row(__('GST 5%'), money(t.tax))}
				<div class="pos-total"><span>${__('Total')}</span><span>${money(t.total)}</span></div>
				${this.cart.length || !this.order ? `
					<button type="button" class="rs-btn primary wide pos-send" ${count ? '' : 'disabled'}>${icon('chef-hat')}${this.order ? __('Send round to kitchen') : __('Send to kitchen')}${count ? `<b>${count}</b>` : ''}</button>
					${this.service !== 'Dine-in' && !room && may_bill && !this.order ? `<button type="button" class="rs-btn wide pos-pay" ${count ? '' : 'disabled'}>${icon('wallet')}${__('Send and take payment')}</button>` : ''}`
				: `<div class="pos-pair">${may_bill && !paid && !room ? `<button type="button" class="rs-btn pos-discount">${icon('percent')}${__('Discount')}</button>
					<button type="button" class="rs-btn primary pos-take-payment" ${['Served', 'Billed'].includes(this.order.status) || this.service !== 'Dine-in' ? '' : `disabled title="${__('Serve every round first')}"`}>${icon('wallet')}${__('Take payment')}</button>` : `<span class="rs-muted">${paid ? __('Paid') : __('Tap a dish to add another round.')}</span>`}</div>`}`);
			this.$el.find('.pos-peek').html(`${icon('receipt')}<span>${count ? __('{0} new', [count]) : __('Bill')}</span><b>${money(t.total)}</b>`);
		}

		async send(then_pay) {
			if (this.busy || !this.cart.length) return;
			if (this.service === 'Dine-in' && !this.table_no) return this.pick_table();
			if (this.service === 'Room Service' && !this.order && !this.stay) return this.pick_room();
			if (this.service === 'Delivery' && !this.order && (!this.delivery.address || !this.guest.mobile)) return this.edit_guest();
			const items = JSON.stringify(this.cart.map(({ item_id, qty, portion, addons, notes, name }) => ({ item_id, qty, portion, addons, notes, name })));
			const notes = this.$el.find('.pos-note').val() || '';
			const call = (method, args) => new Promise((resolve, reject) => frappe.call({ method, args, freeze: true, freeze_message: __('Sending to the kitchen...'), callback: r => resolve(r.message), error: reject }));
			this.busy = true;
			try {
				let order, round = 1;
				if (this.order) {
					const res = await call(ORDERS + 'add_items_to_order', { order_id: this.order.order_id, table_no: this.table_no, items, notes });
					order = res.order;
					round = res.round;
				} else if (this.service === 'Dine-in') {
					order = await call(ORDERS + 'create_order', { table_no: this.table_no, customer: this.guest.name || 'Walk-in Guest', customer_mobile: this.guest.mobile, customer_id: this.guest.id, items, notes });
				} else if (this.service === 'Room Service') {
					const res = await R.api('create_room_order', { reservation: this.stay.reservation, items, notes }, { freeze: true, freeze_message: __('Sending to the kitchen...') });
					order = res.order;
					round = res.round;
				} else {
					order = await R.api('create_off_premise_order', { service_type: this.service, items, notes, customer: this.guest.name || __('Walk-in Guest'), customer_mobile: this.guest.mobile, details: JSON.stringify(this.delivery) }, { freeze: true });
				}
				if (!order) return;
				R.toast(__('{0} is in the kitchen', [order.table_no]));
				if (this.settings.print_kot) R.print_kot(order.order_id, round);
				if (this.options.on_success) this.options.on_success(order);
				this.close(true);
				if (then_pay) R.open_payment(order.order_id, () => R.refresh_screen());
			} finally {
				this.busy = false;
			}
		}

		pay() {
			const id = this.order.order_id;
			const done = this.options.on_success;
			this.close(true);
			R.open_payment(id, () => (done ? done() : R.refresh_screen()));
		}
	}

	/* Rooms with a checked-in guest, for picking one. Rooms the front desk blocked are shown but cannot be used. */
	R.room_buttons = (stays, many, active) => (stays.length ? `<div class="pos-tables">${stays.map(s => `<button type="button" class="${s.reservation === active ? 'active' : ''}" data-stay="${esc(s.reservation)}" ${s.can_charge ? '' : 'disabled'}><b>${esc(s.room_number)}</b><span>${esc(s.guest_name)}</span>${s.can_charge ? (many ? `<small>${esc(s.hotel)}</small>` : '') : `<small>${__('No room charges')}</small>`}</button>`).join('')}</div>`
		: `<div class="rs-empty">${icon('bed-double')}<b>${__('No guests are checked in')}</b></div>`);

	/* ------------------------------------------------------------------ discount */
	R.open_discount = (order, done) => {
		const d = order.discount || {};
		const dialog = new frappe.ui.Dialog({
			title: __('Discount for {0}', [order.table_no]),
			fields: [
				{ fieldname: 'type', fieldtype: 'Select', label: __('Type'), options: [{ value: 'percent', label: __('Percent of the food total') }, { value: 'amount', label: __('Amount in rupees') }], default: d.type || 'percent' },
				{ fieldname: 'value', fieldtype: 'Float', label: __('Discount'), default: d.value, reqd: 1 },
				{ fieldname: 'reason', fieldtype: 'Data', label: __('Reason'), default: d.reason, reqd: 1, description: __('Printed on the bill and kept for the owner.') },
				{ fieldname: 'pin', fieldtype: 'Password', no_new_password: 1, label: __('Manager PIN'), hidden: frappe.boot.restaurant && frappe.boot.restaurant.can_approve, description: __('Only needed for a large discount.') },
			],
			primary_action_label: __('Apply discount'),
			primary_action: v => save({ discount_type: v.type, value: v.value, reason: v.reason, pin: v.pin || '' }),
		});
		const save = async args => {
			const saved = await R.api('apply_discount', { order_id: order.order_id, ...args });
			dialog.hide();
			R.toast(saved.discount_amount ? __('{0} off', [money(saved.discount_amount)]) : __('Discount removed'));
			done(saved);
		};
		if (d.value) dialog.set_secondary_action_label(__('Remove discount')), dialog.set_secondary_action(() => save({ value: 0 }));
		dialog.show();
	};

	/* ------------------------------------------------------------------- payment */
	const BILLING = 'restaurant_management.restaurant_management.page.restaurant_billing_payments.restaurant_billing_payments.';
	R.open_payment = async (order_id, done) => {
		$('.rs-pay').remove();
		const r = await frappe.call({ method: BILLING + 'generate_bill', args: { order_id }, freeze: true });
		if (r.message) new Payment(r.message, done || (() => R.refresh_screen()));
	};

	class Payment {
		constructor(bill, done) {
			this.bill = bill;
			this.done = done;
			this.shares = [{ method: 'Cash', amount: bill.total, reference: '', received: '' }];
			this.active = 0;
			this.$el = $(`<div class="rs-pay" role="dialog" aria-modal="true" aria-label="${__('Payment')}"><div class="pay-box"><section class="pay-bill"></section><section class="pay-main"></section></div></div>`).appendTo(document.body);
			const me = this;
			this.$el
				.on('click', '.pay-close', () => this.close())
				.on('click', '[data-split]', function () { me.split(Number(this.dataset.split)); })
				.on('click', '.pay-share', function (e) { if (!$(e.target).is('input')) { me.active = Number(this.dataset.i); me.render(); } })
				.on('click', '.pay-method', function () { me.current().method = this.dataset.method; me.render(); })
				.on('click', '.pay-detail [data-stay]', function () { me.stay = me.stays.find(s => s.reservation === this.dataset.stay); me.render(); })
				.on('change', '.pay-amount', function () { me.set_amount(Number(this.dataset.i), Number(this.value) || 0); })
				.on('input', '.pay-ref', function () { me.current().reference = this.value; me.render_confirm(); })
				.on('input', '.pay-received', function () { me.current().received = this.value; me.render_change(); })
				.on('click', '[data-cash]', function () { me.current().received = this.dataset.cash; me.$el.find('.pay-received').val(this.dataset.cash); me.render_change(); })
				.on('click', '.pay-discount', () => R.open_discount({ ...this.bill, table_no: this.bill.table_no }, order => {
					Object.assign(this.bill, { discount: order.discount, subtotal: order.subtotal, discount_amount: order.discount_amount, delivery_charge: order.delivery_charge, tax: order.tax, total: order.total });
					this.split(1);
				}))
				.on('click', '.pay-print', () => R.print_bill(this.bill.bill_no))
				.on('click', '.pay-confirm', () => this.confirm());
			this.keys = e => { if (e.key === 'Escape' && !$('.modal.show').length) this.close(); };
			document.addEventListener('keydown', this.keys);
			this.render();
		}

		close() {
			document.removeEventListener('keydown', this.keys);
			this.$el.remove();
			this.done();
		}

		current() { return this.shares[this.active]; }

		split(count) {
			const paise = Math.round(this.bill.total * 100);
			const each = Math.floor(paise / count);
			this.shares = Array.from({ length: count }, (_, i) => ({
				method: 'Cash', reference: '', received: '', amount: (i === 0 ? paise - each * (count - 1) : each) / 100,
			}));
			this.active = 0;
			this.render();
		}

		/* The remaining shares absorb the difference, so the total always matches the bill. */
		set_amount(i, amount) {
			const total = Math.round(this.bill.total * 100);
			const wanted = Math.max(0, Math.min(total, Math.round(amount * 100)));
			this.shares[i].amount = wanted / 100;
			const others = this.shares.filter((_, n) => n !== i);
			const rest = total - wanted;
			const each = Math.floor(rest / others.length);
			others.forEach((s, n) => { s.amount = (n === 0 ? rest - each * (others.length - 1) : each) / 100; });
			this.render();
		}

		render() {
			const b = this.bill;
			const row = (l, v, c = '') => `<div class="pay-row ${c}"><span>${l}</span><span>${v}</span></div>`;
			this.$el.find('.pay-bill').html(`
				<header><small>${esc(b.bill_no)}</small><h2>${esc(b.table_no)}</h2><span>${esc(b.customer_name || '')}</span></header>
				<div class="pay-items">${(b.items || []).map(i => row(`${i.qty} &times; ${esc(i.name)}`, money(i.amount))).join('')}</div>
				<footer>${row(__('Subtotal'), money(b.subtotal))}
					${b.discount_amount ? row(`${__('Discount')} <small>${esc((b.discount || {}).reason || '')}</small>`, `&minus; ${money(b.discount_amount)}`, 'off') : ''}
					${b.delivery_charge ? row(__('Delivery'), money(b.delivery_charge)) : ''}${row(__('GST 5%'), money(b.tax))}
					<div class="pay-tools"><button type="button" class="pay-discount">${icon('percent')}${b.discount_amount ? __('Change discount') : __('Add discount')}</button><button type="button" class="pay-print">${icon('printer')}${__('Print bill')}</button></div></footer>`);
			const s = this.current();
			const many = this.shares.length > 1;
			// One bill goes to one room; room service has its own way onto the hotel bill
			const may_room = !many && frappe.boot.restaurant && frappe.boot.restaurant.has_hotel && b.service_type !== 'Room Service' && b.total > 0;
			const notes = [...new Set([s.amount, Math.ceil(s.amount / 50) * 50, Math.ceil(s.amount / 100) * 100, Math.ceil(s.amount / 500) * 500])].slice(0, 4);
			this.$el.find('.pay-main').html(`
				<button type="button" class="rs-round pay-close" title="${__('Close')}">${icon('x')}</button>
				<div class="pay-total"><small>${__('To pay')}</small><b>${money(b.total)}</b></div>
				<div class="pay-split"><span>${__('Split between')}</span>${[1, 2, 3, 4, 5, 6].map(n => `<button type="button" data-split="${n}" class="${n === this.shares.length ? 'active' : ''}">${n}</button>`).join('')}</div>
				${many ? `<div class="pay-shares">${this.shares.map((x, i) => `<div class="pay-share ${i === this.active ? 'active' : ''}" data-i="${i}"><span>${__('Payment {0}', [i + 1])}</span><label>₹<input type="number" class="pay-amount" data-i="${i}" min="0" step="0.01" value="${x.amount}" aria-label="${__('Amount for payment {0}', [i + 1])}"></label><small>${__(x.method)}</small></div>`).join('')}</div>` : ''}
				<div class="pay-methods ${may_room ? 'four' : ''}">${[['Cash', 'banknote'], ['UPI', 'smartphone'], ['Card', 'credit-card'], ...(may_room ? [['Room', 'bed-double']] : [])].map(([m, i]) => `<button type="button" class="pay-method ${m === s.method ? 'active' : ''}" data-method="${m}">${icon(i)}${__(m)}</button>`).join('')}</div>
				<div class="pay-detail">${s.method === 'Room' ? `<div class="pay-rooms">${this.stays ? R.room_buttons(this.stays, new Set(this.stays.map(x => x.property)).size > 1, this.stay && this.stay.reservation) : ''}</div>` : s.method === 'Cash' ? `
					<label class="pay-field"><span>${__('Cash received')}</span><input type="number" class="rs-input pay-received" min="0" step="0.01" value="${esc(s.received)}" placeholder="${s.amount}"></label>
					<div class="pay-notes">${notes.map((n, i) => `<button type="button" data-cash="${n}">${i ? money(n) : __('Exact')}</button>`).join('')}</div><div class="pay-change"></div>`
				: `${s.method === 'UPI' ? '<div class="pay-qr"></div>' : ''}<label class="pay-field"><span>${s.method === 'UPI' ? __('UPI reference number') : __('Card slip number')}</span><input type="text" class="rs-input pay-ref" value="${esc(s.reference)}" placeholder="${s.method === 'UPI' ? __('Last digits from the guest\'s app') : __('From the card machine')}"></label>`}</div>
				<button type="button" class="rs-btn primary wide pay-confirm"></button>`);
			this.render_change();
			this.render_confirm();
			if (s.method === 'UPI') this.show_qr(s.amount);
			if (s.method === 'Room' && !this.stays) R.api('get_rooms_data').then(d => { this.stays = d.stays; this.render(); });
		}

		async show_qr(amount) {
			const $qr = this.$el.find('.pay-qr');
			const code = await R.api('get_upi_qr', { bill_no: this.bill.bill_no, amount });
			$qr.html(code.configured
				? `${code.svg}<div><b>${__('Scan to pay {0}', [code.formatted_amount])}</b><span>${__('Any UPI app. Check that the money arrived, then type the reference.')}</span></div>`
				: `<div class="pay-noqr">${icon('qr-code')}<span>${__('Add your UPI ID in Settings to show a payment QR code here.')}</span></div>`);
		}

		render_change() {
			const s = this.current();
			const change = (Number(s.received) || 0) - s.amount;
			this.$el.find('.pay-change').html(!s.received ? '' : change >= 0 ? `<span>${__('Give back')}</span><b>${money(change)}</b>` : `<span class="short">${__('Still short')}</span><b class="short">${money(-change)}</b>`);
		}

		render_confirm() {
			if (this.current().method === 'Room') {
				this.$el.find('.pay-confirm').prop('disabled', !this.stay).html(`${icon('check')}${this.stay ? __('Charge {0} to room {1}', [money(this.bill.total), esc(this.stay.room_number)]) : __('Choose the guest\'s room')}`);
				return;
			}
			const waiting = this.shares.findIndex(s => s.method !== 'Cash' && !s.reference.trim());
			this.$el.find('.pay-confirm').prop('disabled', waiting >= 0 && this.bill.total > 0)
				.html(`${icon('check')}${waiting >= 0 ? (this.shares.length > 1 ? __('Enter the reference for payment {0}', [waiting + 1]) : __('Enter the reference to finish')) : __('Confirm {0}', [money(this.bill.total)])}`);
		}

		async confirm() {
			if (this.busy) return;
			if (this.shares.some(s => s.method === 'Cash' && s.received && Number(s.received) < s.amount)) return frappe.msgprint(__('The cash received is less than the amount due.'));
			this.busy = true;
			try {
				const payments = this.shares.map((s, i) => ({ method: s.method, amount: s.amount, reference: s.reference, label: this.shares.length > 1 ? __('Payment {0}', [i + 1]) : '' }));
				const room = this.current().method === 'Room' && this.stay;
				const res = room
					? await R.api('charge_bill_to_room', { order_id: this.bill.order_id, reservation: room.reservation }, { freeze: true })
					: await R.api('settle_bill', { order_id: this.bill.order_id, payments: JSON.stringify(payments) }, { freeze: true });
				if (!res) return;
				this.$el.find('.pay-box').addClass('paid').html(`<div class="pay-done"><i>${icon('check')}</i><h2>${money(this.bill.total)}</h2><p>${room ? __('On the hotel bill of {0}, room {1}.', [esc(room.guest_name), esc(room.room_number)]) : res.released_table ? __('Paid. {0} is free again.', [esc(res.released_table)]) : __('Paid.')}</p>
					<div><button type="button" class="rs-btn pay-print">${icon('printer')}${__('Print receipt')}</button><button type="button" class="rs-btn primary pay-close">${__('Done')}</button></div></div>`);
			} finally {
				this.busy = false;
			}
		}
	}
})();
