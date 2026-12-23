// Copyright (c) 2026, Nahusha and contributors
// For license information, please see license.txt

frappe.pages['restaurant-rooms'].on_page_load = function (wrapper) {
	const page = frappe.ui.make_app_page({ parent: wrapper, title: __('Rooms'), single_column: true });
	page.add_button(__('Refresh'), () => wrapper.rooms_page.refresh(), 'refresh-cw');
	wrapper.rooms_page = new RestaurantRooms(page);
};

frappe.pages['restaurant-rooms'].on_page_show = function (wrapper) {
	wrapper.rooms_page.refresh();
	clearInterval(wrapper.rooms_timer);
	wrapper.rooms_timer = setInterval(() => {
		if (!document.hidden && $(wrapper).is(':visible') && !$('.modal.show, .rs-pos, .rs-pay').length) wrapper.rooms_page.refresh();
	}, 20000);
};

frappe.pages['restaurant-rooms'].on_page_hide = wrapper => clearInterval(wrapper.rooms_timer);

/** Room service for guests of Stay & Dine: who is in house, what is cooking for them, and what is not on a bill yet. */
class RestaurantRooms {
	constructor(page) {
		this.query = '';
		this.$el = $(`<div class="restaurant-rooms-wrapper">
			<div class="rooms-top"></div>
			<div class="rooms-bar"><h2>${__('Guests in house')}</h2><input type="search" placeholder="${__('Search room or guest')}" aria-label="${__('Search room or guest')}"></div>
			<div class="rooms-grid"></div>
			<div class="rooms-done"></div>
		</div>`).appendTo(page.main.empty());
		const me = this;
		this.$el
			.on('input', '.rooms-bar input', function () { me.query = this.value.trim().toLowerCase(); me.render_rooms(); })
			.on('click', '.room-order', function () { me.order_for(this.dataset.stay); })
			.on('click', '.room-qr', function () { me.show_qr(me.data.stays.find(s => s.reservation === this.dataset.stay)); })
			.on('click', '.room-retry', function () { me.retry(this.dataset.id); })
			.on('click', '.room-pay', function () { frappe.restaurant.open_payment(this.dataset.id, () => me.refresh()); });
	}

	async refresh() {
		this.data = await frappe.restaurant.api('get_rooms_data');
		this.render();
		frappe.restaurant.check_room_charges();
	}

	render() {
		const { esc, icon, money, can } = frappe.restaurant;
		const open = this.data.orders.filter(o => !o.settled);
		const stuck = open.filter(o => o.finished);
		const coming = open.filter(o => !o.finished);
		const dishes = o => o.items.map(i => `${i.qty} &times; ${esc(i.name)}`).join(', ');
		const port = url => { try { const u = new URL(url); return u.port || (u.protocol === 'https:' ? '443' : '80'); } catch (e) { return ''; } };
		const wrong_address = port(this.data.base_url) !== port(location.origin);

		this.$el.find('.rooms-top').html(`
			${stuck.length ? `<section class="rooms-alert" role="alert"><h2>${icon('triangle-alert')}${stuck.length === 1 ? __('1 delivered order is not on a hotel bill') : __('{0} delivered orders are not on a hotel bill', [stuck.length])}</h2>
				${stuck.map(o => `<article><div><b>${__('Room {0}', [esc(o.room_number)])} &middot; ${esc(o.customer)}</b><span>${dishes(o)}</span><small>${esc(o.order_id)}${o.folio_error ? ` &middot; ${esc(o.folio_error)}` : ''}</small></div>
					<strong>${money(o.total)}</strong>
					<div class="rooms-actions">${o.in_house && o.can_charge && (can('orders') || can('billing')) ? `<button type="button" class="rs-btn primary room-retry" data-id="${esc(o.order_id)}">${__('Add to hotel bill')}</button>` : ''}
					${can('billing') ? `<button type="button" class="rs-btn room-pay" data-id="${esc(o.order_id)}">${__('Take payment')}</button>` : ''}</div></article>`).join('')}</section>` : ''}
			${coming.length ? `<section class="rooms-coming"><h2>${__('On the way to rooms')}</h2>${coming.map(o => `<article><b>${esc(o.room_number)}</b><div><span>${dishes(o)}</span><small>${esc(o.customer)} &middot; ${esc(o.created_time_str)}</small></div><em class="rs-status s-${esc(o.status.toLowerCase())}">${esc(__(o.status))}</em><strong>${money(o.total)}</strong></article>`).join('')}</section>` : ''}
			${wrong_address ? `<p class="rooms-note">${icon('triangle-alert')}<span>${__('QR codes currently open {0}, which is not this site. Change the customer address in the Floor screen menu before printing.', [`<b>${esc(this.data.base_url)}</b>`])}</span></p>` : ''}`);

		const done = this.data.orders.filter(o => o.settled && o.status !== 'Cancelled').slice(0, 12);
		this.$el.find('.rooms-done').html(done.length ? `<h2>${__('Recent room service')}</h2>${done.map(o => `<article><b>${esc(o.room_number)}</b><div><span>${dishes(o)}</span><small>${esc(o.customer)} &middot; ${esc(o.created_time_str)}</small></div><em>${o.payment_status === 'Paid' ? __('Paid') : __('On hotel bill')}</em><strong>${money(o.total)}</strong></article>`).join('')}` : '');
		this.render_rooms();
	}

	render_rooms() {
		const { esc, icon, money, can } = frappe.restaurant;
		const { stays, orders } = this.data;
		const many = new Set(stays.map(s => s.property)).size > 1;
		const shown = stays.filter(s => `${s.room_number} ${s.guest_name} ${s.hotel}`.toLowerCase().includes(this.query));
		const takes_orders = can('orders') || can('floor');
		this.$el.find('.rooms-grid').html(shown.length ? shown.map(s => {
			const open = orders.filter(o => !o.settled && o.reservation === s.reservation);
			return `<article class="room-card ${open.length ? 'busy' : ''}">
				<header><b>${esc(s.room_number)}</b>${s.can_charge ? '' : `<em>${__('No room charges')}</em>`}</header>
				<h3>${esc(s.guest_name)}</h3>
				<p>${many ? `${esc(s.hotel)}<br>` : ''}${s.check_out_date ? __('Leaves {0}', [frappe.datetime.str_to_user(s.check_out_date)]) : ''}</p>
				<p class="room-open">${open.length ? `${open.length === 1 ? __('1 open order') : __('{0} open orders', [open.length])} &middot; ${money(open.reduce((n, o) => n + o.total, 0))}` : ''}</p>
				${takes_orders ? `<footer><button type="button" class="rs-btn primary room-order" data-stay="${esc(s.reservation)}" ${s.can_charge ? '' : `disabled title="${__('The front desk blocked room charges for this guest')}"`}>${icon('plus')}${__('Order food')}</button>
				<button type="button" class="rs-btn room-qr" data-stay="${esc(s.reservation)}" title="${__('QR code for this room')}" aria-label="${__('QR code for room {0}', [esc(s.room_number)])}">${icon('qr-code')}</button></footer>` : ''}
			</article>`;
		}).join('') : `<div class="rs-empty">${icon('bed-double')}<b>${this.query ? __('No room or guest matches') : __('No guests are checked in')}</b><span>${this.query ? '' : __('Guests appear here as soon as the front desk checks them in.')}</span></div>`);
	}

	order_for(reservation) {
		frappe.restaurant.open_pos_dialog({ service: 'Room Service', reservation, on_success: () => this.refresh() });
	}

	async retry(order_id) {
		const done = await frappe.restaurant.api('retry_room_charge', { order_id }, { freeze: true });
		if (done) frappe.restaurant.toast(__('Added to the hotel bill'));
		this.refresh();
	}

	show_qr(stay) {
		const R = frappe.restaurant;
		const { esc } = R;
		const show = async for_stay => {
			const card = await R.api('get_room_qr', { reservation: stay.reservation, for_stay });
			if (!card) return;
			dialog.card = { ...card, for_stay };
			dialog.get_field('card').$wrapper.html(`
				<div class="room-qr-pick"><button type="button" data-stay="0" class="${for_stay ? '' : 'active'}">${__('Card for the room')}</button>${stay.code ? `<button type="button" data-stay="1" class="${for_stay ? 'active' : ''}">${__('For this guest')}</button>` : ''}</div>
				<div class="room-qr-card">${card.svg}<b>${__('Room {0}', [esc(card.room_number)])}</b>
				<p>${for_stay ? __('Opens the menu for {0} without a code. It stops working after check-out.', [esc(card.guest_name)]) : __('Can stay in the room for every guest. They type their stay code to order.')}</p>
				${!for_stay && card.code ? `<p>${__('Code for {0}:', [esc(card.guest_name)])} <strong>${esc(card.code)}</strong></p>` : ''}</div>`)
				.find('.room-qr-pick button').on('click', function () { show(Number(this.dataset.stay)); });
		};
		const dialog = new frappe.ui.Dialog({
			title: __('Room {0}', [stay.room_number]),
			fields: [{ fieldname: 'card', fieldtype: 'HTML' }],
			primary_action_label: __('Print'),
			primary_action: () => {
				const c = dialog.card;
				if (c) R.print(`<div class="c">${__('IN-ROOM DINING')}<h1>${__('Room {0}', [esc(c.room_number)])}</h1><div style="width:62mm;margin:10px auto">${c.svg.replace('<svg ', '<svg style="width:100%;height:auto" ')}</div><b>${__('Scan to see the menu and order')}</b>${c.for_stay ? `<br>${esc(c.guest_name)}` : `<br>${__('Your stay code is with the front desk')}`}</div>`);
			},
		});
		dialog.show();
		show(0);
	}
}
