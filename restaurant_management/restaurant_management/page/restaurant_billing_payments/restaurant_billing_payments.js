// Copyright (c) 2026, Nahusha and contributors
// For license information, please see license.txt

frappe.pages['restaurant-billing-payments'].on_page_load = function (wrapper) {
	let page = frappe.ui.make_app_page({
		parent: wrapper,
		title: __('Billing'),
		single_column: true
	});

	frappe.breadcrumbs.add('Restaurant Management');

	// Primary Action: Generate Bill
	page.set_primary_action(__('Generate Bill'), function () {
		if (wrapper.billing_mgmt) {
			wrapper.billing_mgmt.open_generate_bill_dialog();
		}
	}, 'plus');

	// Secondary Action: Refresh
	page.add_button(__('Refresh'), function () {
		if (wrapper.billing_mgmt) {
			wrapper.billing_mgmt.fetch_data();
		}
	}, 'refresh-cw');

	page.add_button(__('Close the day'), () => wrapper.billing_mgmt.open_day_close(), 'lock');

	wrapper.billing_mgmt = new BillingPayments(wrapper, page);
};

frappe.pages['restaurant-billing-payments'].on_page_show = function (wrapper) {
	if (wrapper.billing_mgmt) {
		wrapper.billing_mgmt.fetch_data();
		wrapper.billing_mgmt.start_auto_refresh();
	}
};

frappe.pages['restaurant-billing-payments'].on_page_hide = function (wrapper) {
	if (wrapper.billing_mgmt) {
		wrapper.billing_mgmt.stop_auto_refresh();
	}
};

class BillingPayments {
	constructor(wrapper, page) {
		this.wrapper = wrapper;
		this.page = page;
		this.$container = $(this.wrapper).find('.layout-main-section');
		this.data = null;
		this.active_tab = 'All'; // 'All', 'Unpaid', 'Paid'
		this.selected_area = 'All';
		this.search_query = '';
		this.date_filter = '';

		this.init();
	}

	init() {
		this.$container.html(`
			<div class="billing-payments-wrapper">
				<div class="billing-live-requests-banner"></div>

				<div class="billing-kpi-grid"></div>

				<div class="served-orders-container"></div>

				<div class="billing-filter-bar"></div>

				<div class="billing-table-card">
					<div class="billing-table-container"></div>
				</div>
			</div>
		`);

		this.bind_global_events();
		this.fetch_data();
		this.start_auto_refresh();
	}

	start_auto_refresh() {
		this.stop_auto_refresh();
		let self = this;
		this.refresh_interval = setInterval(() => {
			if ($('.modal.show:visible').length > 0) return;
			self.fetch_data_silent();
		}, 2500);
	}

	stop_auto_refresh() {
		if (this.refresh_interval) {
			clearInterval(this.refresh_interval);
			this.refresh_interval = null;
		}
	}

	fetch_data_silent() {
		let self = this;
		frappe.call({
			method: 'restaurant_management.restaurant_management.page.restaurant_billing_payments.restaurant_billing_payments.get_billing_data',
			args: {
				status: self.active_tab,
				area: self.selected_area,
				search: self.search_query,
				date_filter: self.date_filter
			},
			callback: function (r) {
				if (r.message) {
					self.data = r.message;
					self.render_all();
				}
			}
		});
	}

	bind_global_events() {
		let self = this;
		this.$container.on('click', '.btn-refresh-billing', function () {
			self.fetch_data();
		});

		this.$container.on('click', '.btn-quick-generate-bill', function () {
			self.open_generate_bill_dialog();
		});

		this.$container.on('click', '.btn-open-requested-bill', function () {
			let order_id = $(this).data('order-id');
			let table_no = $(this).data('table');
			if (order_id) {
				self.open_receipt_dialog(order_id);
			} else if (table_no) {
				self.open_receipt_dialog(table_no);
			}
		});

		this.$container.on('click', '.btn-mark-bill-done', function () {
			let table_no = $(this).data('table');
			if (!table_no) return;
			frappe.call({
				method: 'restaurant_management.restaurant_management.page.restaurant_billing_payments.restaurant_billing_payments.mark_bill_handled',
				args: { table_no: table_no },
				callback: function (r) {
					frappe.show_alert({ message: __('Bill request for Table {0} marked handled', [table_no]), indicator: 'green' });
					self.fetch_data();
				}
			});
		});
	}

	fetch_data() {
		let self = this;
		frappe.call({
			method: 'restaurant_management.restaurant_management.page.restaurant_billing_payments.restaurant_billing_payments.get_billing_data',
			args: {
				status: self.active_tab,
				area: self.selected_area,
				search: self.search_query,
				date_filter: self.date_filter
			},
			callback: function (r) {
				if (r.message) {
					self.data = r.message;
					self.render_all();
				}
			}
		});
	}

	render_all() {
		this.render_bill_requests();
		this.render_kpis();
		this.render_served_orders();
		this.render_filters();
		this.render_bills_table();
	}

	render_bill_requests() {
		let $banner = this.$container.find('.billing-live-requests-banner');
		let requests = (this.data && this.data.bill_requests) || [];
		if (!requests.length) {
			$banner.empty().hide();
			return;
		}

		let html = `
			<div class="billing-alerts-card" style="background: var(--rs-info-soft); border: 1.5px solid var(--rs-info); border-left: 5px solid var(--rs-info); border-radius: 8px; padding: 12px 16px; margin-bottom: 1.25rem; box-shadow: 0 2px 6px rgba(59, 130, 246, 0.15);">
				<div style="display: flex; align-items: center; justify-content: space-between; margin-bottom: 8px;">
					<div style="font-weight: 800; color: var(--rs-info-ink); font-size: 0.95rem; display: flex; align-items: center; gap: 8px;">
						<span class="rm-pulse-dot" style="background: var(--rs-info); width: 8px; height: 8px; border-radius: 50%; display: inline-block;"></span>
						<i class="fa fa-file-text-o"></i> <span>${__('Guest Bill Requests')} (${requests.length})</span>
					</div>
					<span style="font-size: 0.78rem; color: var(--rs-info-ink); font-weight: 600;">${__('Guests waiting for consolidated bill')}</span>
				</div>
				<div class="billing-requests-list" style="display: flex; flex-direction: column; gap: 8px;">
		`;

		requests.forEach(req => {
			html += `
				<div class="billing-request-item" data-table="${req.table_no}" data-order-id="${req.order_id || ''}" style="background: var(--rs-surface); border: 1px solid var(--rs-info-line); border-radius: 6px; padding: 10px 14px; display: flex; align-items: center; justify-content: space-between; gap: 10px;">
					<div style="display: flex; align-items: center; gap: 12px;">
						<div style="background: var(--rs-info-soft); color: var(--rs-info-ink); width: 34px; height: 34px; border-radius: 6px; display: flex; align-items: center; justify-content: center; font-weight: 800; font-size: 0.85rem;">
							${req.table_no}
						</div>
						<div>
							<div style="font-weight: 800; color: var(--rs-ink); font-size: 0.92rem;">
								Table ${req.table_no} &bull; ${req.customer || 'Guest'}
							</div>
							<div style="font-size: 0.78rem; color: var(--rs-muted); margin-top: 2px;">
								<i class="fa fa-clock-o text-primary"></i> ${__('Requested at')} <strong>${req.time_str || req.requested_at}</strong>
								${req.order_id ? ` &bull; Order ID: <strong>${req.order_id}</strong>` : ''}
							</div>
						</div>
					</div>
					<div style="display: flex; gap: 6px;">
						<button type="button" class="btn btn-xs btn-primary btn-open-requested-bill" data-order-id="${req.order_id || ''}" data-table="${req.table_no}" style="background: var(--rs-info); border-color: var(--rs-info); font-weight: 700; padding: 5px 12px;">
							<i class="fa fa-eye"></i> ${__('View Bill')}
						</button>
						<button type="button" class="btn btn-xs btn-default btn-mark-bill-done" data-table="${req.table_no}" style="color: var(--rs-ink-2); border-color: var(--rs-line-2); font-weight: 600; padding: 5px 10px;">
							<i class="fa fa-check"></i> ${__('Done')}
						</button>
					</div>
				</div>
			`;
		});

		html += `
				</div>
			</div>
		`;

		$banner.html(html).show();
	}

	render_kpis() {
		let summary = (this.data && this.data.summary) || {};
		let todays_bills = summary.todays_bills || 0;
		let paid_bills = summary.paid_bills || 0;
		let pending_payments = summary.pending_payments || 0;
		let todays_revenue = summary.formatted_revenue || '₹0';

		let html = `
			<div class="billing-kpi-card kpi-today">
				<div class="billing-kpi-header">
					<span class="billing-kpi-title">${__("Today's Bills")}</span>
					<div class="billing-kpi-icon"><i class="fa fa-file-text-o"></i></div>
				</div>
				<div class="billing-kpi-value">${todays_bills}</div>
				<div class="billing-kpi-subtext">${__('Total bills generated today')}</div>
			</div>

			<div class="billing-kpi-card kpi-paid">
				<div class="billing-kpi-header">
					<span class="billing-kpi-title">${__('Paid Bills')}</span>
					<div class="billing-kpi-icon"><i class="fa fa-check-circle"></i></div>
				</div>
				<div class="billing-kpi-value text-success">${paid_bills}</div>
				<div class="billing-kpi-subtext">${__('Fully settled transactions')}</div>
			</div>

			<div class="billing-kpi-card kpi-pending">
				<div class="billing-kpi-header">
					<span class="billing-kpi-title">${__('Pending Payments')}</span>
					<div class="billing-kpi-icon"><i class="fa fa-clock-o"></i></div>
				</div>
				<div class="billing-kpi-value text-warning">${pending_payments}</div>
				<div class="billing-kpi-subtext">${__('Awaiting guest settlement')}</div>
			</div>

			<div class="billing-kpi-card kpi-revenue">
				<div class="billing-kpi-header">
					<span class="billing-kpi-title">${__("Today's Collected Revenue")}</span>
					<div class="billing-kpi-icon"><i class="fa fa-inr"></i></div>
				</div>
				<div class="billing-kpi-value text-primary">${todays_revenue}</div>
				<div class="billing-kpi-subtext">${__('Exact settled revenue')}</div>
			</div>
		`;

		this.$container.find('.billing-kpi-grid').html(html);
	}

	render_served_orders() {
		let served = (this.data && this.data.served_orders) || [];
		let $container = this.$container.find('.served-orders-container');

		if (!served.length) {
			$container.html('');
			return;
		}

		let cards_html = served.map(order => {
			let order_id = frappe.utils.escape_html(order.order_id);
			let table_no = frappe.utils.escape_html(order.table_no || 'T-??');
			let customer = frappe.utils.escape_html(order.customer || 'Walk-in Guest');
			let amount = frappe.utils.escape_html(order.formatted_amount || `₹${order.total}`);
			let items_count = (order.items && order.items.length) || 0;

			return `
				<div class="served-order-card" data-order-id="${order_id}">
					<div class="served-order-info">
						<div class="served-order-top">
							<span class="served-order-table"><i class="fa fa-table text-muted"></i> ${table_no}</span>
							<span class="served-order-id">${order_id}</span>
						</div>
						<div class="served-order-customer"><i class="fa fa-user-o text-muted"></i> ${customer} &bull; ${items_count} items</div>
						<div class="served-order-amount">${amount}</div>
					</div>
					<div>
						<button class="btn btn-primary btn-xs btn-generate-bill-direct" data-order-id="${order_id}">
							${__('Take payment')}
						</button>
					</div>
				</div>
			`;
		}).join('');

		let banner_html = `
			<div class="served-orders-banner">
				<div class="served-orders-header">
					<div class="served-orders-title">
						<i class="fa fa-bell-o text-primary"></i> ${__('Ready to pay')}
						<span class="served-orders-count-badge">${served.length}</span>
					</div>
					<div style="font-size: 0.8rem; color: var(--rs-muted);">
						${__('Every round has been served')}
					</div>
				</div>
				<div class="served-orders-grid">
					${cards_html}
				</div>
			</div>
		`;

		$container.html(banner_html);

		let self = this;
		$container.find('.btn-generate-bill-direct').on('click', function () {
			frappe.restaurant.open_payment($(this).data('order-id'), () => self.fetch_data());
		});
	}

	render_filters() {
		let areas = (this.data && this.data.areas) || ['Main Dining Hall', 'Garden Patio', 'Rooftop Terrace'];
		let self = this;

		let area_options = `<option value="All">${__('All Dining Areas')}</option>`;
		areas.forEach(a => {
			let sel = self.selected_area === a ? 'selected' : '';
			area_options += `<option value="${frappe.utils.escape_html(a)}" ${sel}>${frappe.utils.escape_html(a)}</option>`;
		});

		let html = `
			<div class="billing-filter-tabs">
				<button class="billing-tab-btn ${self.active_tab === 'All' ? 'active' : ''}" data-tab="All">
					<i class="fa fa-list"></i> ${__('All Bills')}
				</button>
				<button class="billing-tab-btn ${self.active_tab === 'Unpaid' ? 'active' : ''}" data-tab="Unpaid">
					<i class="fa fa-clock-o text-warning"></i> ${__('Pending Payments')}
				</button>
				<button class="billing-tab-btn ${self.active_tab === 'Paid' ? 'active' : ''}" data-tab="Paid">
					<i class="fa fa-check-circle text-success"></i> ${__('Paid Bills')}
				</button>
			</div>

			<div class="billing-filter-controls">
				<div class="billing-search-box">
					<i class="fa fa-search billing-search-icon"></i>
					<input type="text" class="billing-search-input" placeholder="${__('Search bill #, order #, table, customer...')}" value="${frappe.utils.escape_html(self.search_query)}">
				</div>

				<select class="billing-select billing-area-select">
					${area_options}
				</select>
			</div>
		`;

		let $bar = this.$container.find('.billing-filter-bar');
		if ($bar[0].contains(document.activeElement) && document.activeElement.matches('input, select')) return; // keep the cursor while typing
		$bar.html(html);

		// Events
		$bar.find('.billing-tab-btn').on('click', function () {
			self.active_tab = $(this).data('tab');
			self.fetch_data();
		});

		$bar.find('.billing-area-select').on('change', function () {
			self.selected_area = $(this).val();
			self.fetch_data();
		});

		let search_timer = null;
		$bar.find('.billing-search-input').on('input', function () {
			let val = $(this).val();
			clearTimeout(search_timer);
			search_timer = setTimeout(() => {
				self.search_query = val;
				self.fetch_data();
			}, 300);
		});
	}

	render_bills_table() {
		let bills = (this.data && this.data.bills) || [];
		let $tableContainer = this.$container.find('.billing-table-container');

		if (!bills.length) {
			$tableContainer.html(`
				<div class="billing-empty-state">
					<div class="billing-empty-icon"><i class="fa fa-file-text-o"></i></div>
					<div class="billing-empty-title">${__('No Bills Found')}</div>
					<div style="font-size: 0.85rem;">${__('There are no bills matching your current filter criteria.')}</div>
				</div>
			`);
			return;
		}

		let rows_html = bills.map(bill => {
			let bill_no = frappe.utils.escape_html(bill.bill_no);
			let order_id = frappe.utils.escape_html(bill.order_id);
			let table_no = frappe.utils.escape_html(bill.table_no);
			let area = frappe.utils.escape_html(bill.area || 'Main Dining Hall');
			let cust_name = frappe.utils.escape_html(bill.customer_name || 'Guest');
			let cust_mobile = bill.customer_mobile ? `+91 ${frappe.utils.escape_html(bill.customer_mobile)}` : '<span class="text-muted">-</span>';
			let cust_id = bill.customer_id ? `<span class="badge" style="font-size: 0.7rem; background: var(--rs-sunken-2); color: var(--rs-ink-2);">${frappe.utils.escape_html(bill.customer_id)}</span>` : '';
			let date_time = `${frappe.utils.escape_html(bill.bill_date || '')} ${frappe.utils.escape_html(bill.bill_time || '')}`;
			let total_fmt = frappe.utils.escape_html(bill.formatted_total || `₹${bill.total}`);
			let is_paid = bill.payment_status === 'Paid';

			let status_badge = is_paid
				? `<span class="badge-bill-paid"><i class="fa fa-check"></i> ${__('Paid')}</span>${(bill.refunds || []).length ? `<div class="bill-refunded">${__('{0} refunded', [frappe.restaurant.money(bill.refunds.reduce((n, x) => n + x.amount, 0))])}</div>` : ''}`
				: `<span class="badge-bill-unpaid"><i class="fa fa-clock-o"></i> ${__('Pending Payment')}</span>`;

			let payment_info = '-';
			if (is_paid) {
				let mode = bill.payment_method === 'Room' ? __('Hotel bill') : frappe.utils.escape_html(bill.payment_method || 'Cash');
				let ref = bill.payment_reference ? `<div style="font-size: 0.72rem; color: var(--rs-muted); font-family: monospace;">Ref: ${frappe.utils.escape_html(bill.payment_reference)}</div>` : '';
				payment_info = `
					<div>
						<span class="badge-payment-mode"><i class="fa fa-credit-card"></i> ${mode}</span>
						${ref}
					</div>
				`;
			}

			let action_buttons = `
				<div class="bill-actions">
					<button class="bill-action-btn btn-view btn-view-receipt" data-bill-no="${bill_no}" title="${__('View Bill Receipt')}">
						<i class="fa fa-eye"></i> ${__('View')}
					</button>
					${!is_paid ? `
						<button class="bill-action-btn btn-pay btn-process-payment" data-bill-no="${bill_no}" title="${__('Record Payment')}">
							<i class="fa fa-check"></i> ${__('Pay')}
						</button>
					` : ''}
					${is_paid && bill.payment_method !== 'Room' ? `<button class="bill-action-btn btn-refund" data-bill-no="${bill_no}">${__('Refund')}</button>` : ''}
					<button class="bill-action-btn btn-print-receipt" data-bill-no="${bill_no}" title="${__('Print Tax Invoice')}">
						<i class="fa fa-print"></i>
					</button>
					<button class="bill-action-btn btn-download-pdf" data-bill-no="${bill_no}" title="${__('Download PDF / Tax Invoice')}">
						<i class="fa fa-download"></i>
					</button>
				</div>
			`;

			return `
				<tr data-bill-no="${bill_no}">
					<td>
						<strong style="color: var(--rs-ink); font-family: monospace; font-size: 0.9rem;">${bill_no}</strong>
						<div style="font-size: 0.74rem; color: var(--rs-muted);">${order_id}</div>
					</td>
					<td>
						<strong style="color: var(--rs-ink);"><i class="fa fa-table text-muted"></i> ${table_no}</strong>
						<div style="font-size: 0.74rem; color: var(--rs-muted);">${area}</div>
					</td>
					<td>
						<div><strong>${cust_name}</strong> ${cust_id}</div>
						<div style="font-size: 0.75rem; color: var(--rs-muted);">${cust_mobile}</div>
					</td>
					<td>
						<div style="font-size: 0.8rem; color: var(--rs-ink-2);">${date_time}</div>
					</td>
					<td>
						<strong style="font-size: 0.95rem; color: var(--rs-ink);">${total_fmt}</strong>
						<div style="font-size: 0.72rem; color: var(--rs-muted);">(incl. 5% GST)</div>
					</td>
					<td>${status_badge}</td>
					<td>${payment_info}</td>
					<td style="text-align: right;">${action_buttons}</td>
				</tr>
			`;
		}).join('');

		let table_html = `
			<table class="billing-table">
				<thead>
					<tr>
						<th>${__('Bill / Order')}</th>
						<th>${__('Table & Area')}</th>
						<th>${__('Customer')}</th>
						<th>${__('Date & Time')}</th>
						<th>${__('Total Amount')}</th>
						<th>${__('Payment Status')}</th>
						<th>${__('Settlement')}</th>
						<th style="text-align: right;">${__('Actions')}</th>
					</tr>
				</thead>
				<tbody>
					${rows_html}
				</tbody>
			</table>
		`;

		$tableContainer.html(table_html);

		let self = this;
		$tableContainer.find('.btn-view-receipt').on('click', function () {
			let bill_no = $(this).data('bill-no');
			self.open_receipt_dialog(bill_no);
		});

		$tableContainer.find('.btn-process-payment').on('click', function () {
			let bill_no = $(this).data('bill-no');
			let bill = bills.find(b => b.bill_no === bill_no);
			if (bill) {
				self.open_payment_dialog(bill);
			}
		});

		$tableContainer.find('.btn-refund').on('click', function () {
			self.open_refund_dialog(bills.find(b => b.bill_no === this.dataset.billNo));
		});

		$tableContainer.find('.btn-print-receipt').on('click', function () {
			let bill_no = $(this).data('bill-no');
			self.print_receipt(bill_no);
		});

		$tableContainer.find('.btn-download-pdf').on('click', function () {
			let bill_no = $(this).data('bill-no');
			self.download_pdf(bill_no);
		});
	}

	execute_generate_bill(order_id) {
		let self = this;
		frappe.call({
			method: 'restaurant_management.restaurant_management.page.restaurant_billing_payments.restaurant_billing_payments.generate_bill',
			args: { order_id: order_id },
			freeze: true,
			freeze_message: __('Generating Bill for {0}...', [order_id]),
			callback: function (r) {
				if (r.message) {
					frappe.show_alert({
						message: __('Bill {0} generated successfully!', [r.message.bill_no]),
						indicator: 'green'
					});
					self.fetch_data();
					self.open_receipt_dialog(r.message.bill_no);
				}
			}
		});
	}

	open_generate_bill_dialog() {
		let self = this;
		let served = (this.data && this.data.served_orders) || [];

		if (!served.length) {
			frappe.msgprint({
				title: __('No Eligible Orders'),
				message: __('There are currently no orders in <b>Served</b> status ready to be billed.<br><br>Orders in <i>Preparing</i> or <i>Ready</i> status cannot be billed prematurely according to kitchen operations policy.'),
				indicator: 'orange'
			});
			return;
		}

		let options = served.map(o => ({
			label: `${o.order_id} - Table ${o.table_no} (${o.customer || 'Guest'}) - ${o.formatted_amount || '₹' + o.total}`,
			value: o.order_id
		}));

		let d = new frappe.ui.Dialog({
			title: __('Generate Guest Bill'),
			fields: [
				{
					fieldname: 'order_id',
					label: __('Select Served Order'),
					fieldtype: 'Select',
					options: options,
					default: options[0].value,
					reqd: 1
				},
				{
					fieldname: 'order_preview_html',
					fieldtype: 'HTML',
					options: ''
				}
			],
			primary_action_label: __('Generate Bill'),
			primary_action: function (values) {
				d.hide();
				self.execute_generate_bill(values.order_id);
			}
		});

		function update_preview(oid) {
			let order = served.find(o => o.order_id === oid);
			if (!order) return;
			let items_list = (order.items || []).map(it => `
				<div style="display: flex; justify-content: space-between; font-size: 0.82rem; padding: 4px 0; border-bottom: 1px dashed var(--rs-line);">
					<span>${frappe.utils.escape_html(it.name)} &times; ${it.qty}</span>
					<strong style="color: var(--rs-ink);">${it.formatted_amount || '₹' + it.amount}</strong>
				</div>
			`).join('');

			let html = `
				<div style="background: var(--rs-sunken); border: 1px solid var(--rs-line); border-radius: 8px; padding: 12px; margin-top: 10px;">
					<div style="display: flex; justify-content: space-between; font-weight: 700; margin-bottom: 8px;">
						<span>Table ${frappe.utils.escape_html(order.table_no)} &bull; ${frappe.utils.escape_html(order.customer)}</span>
						<span class="text-primary">${order.formatted_amount}</span>
					</div>
					<div style="max-height: 180px; overflow-y: auto;">
						${items_list}
					</div>
					<div style="margin-top: 8px; font-size: 0.78rem; color: var(--rs-muted);">
						Tax: ₹${order.tax} (5% GST) &bull; Subtotal: ₹${order.subtotal}
					</div>
				</div>
			`;
			d.fields_dict.order_preview_html.$wrapper.html(html);
		}

		d.fields_dict.order_id.$input.on('change', function () {
			update_preview($(this).val());
		});

		d.show();
		update_preview(options[0].value);
	}

	open_payment_dialog(bill) {
		frappe.restaurant.open_payment(bill.order_id, () => this.fetch_data());
	}

	open_refund_dialog(bill) {
		const R = frappe.restaurant;
		const left = Math.round((bill.total - (bill.refunds || []).reduce((n, x) => n + x.amount, 0)) * 100) / 100;
		if (left <= 0) return frappe.msgprint(__('This bill has already been refunded in full.'));
		const dialog = new frappe.ui.Dialog({
			title: __('Refund {0}', [bill.bill_no]),
			fields: [
				{ fieldname: 'amount', fieldtype: 'Float', label: __('Amount to give back'), default: left, reqd: 1, description: __('Up to {0}', [R.money(left)]) },
				{ fieldname: 'method', fieldtype: 'Select', label: __('Give it back by'), options: ['Cash', 'UPI', 'Card'], default: ['UPI', 'Card'].includes(bill.payment_method) ? bill.payment_method : 'Cash', description: __('This records the refund. Send UPI and card refunds from your payment app or card machine.') },
				{ fieldname: 'reason', fieldtype: 'Data', label: __('Reason'), reqd: 1 },
				{ fieldname: 'pin', fieldtype: 'Password', no_new_password: 1, label: __('Manager PIN'), hidden: frappe.boot.restaurant && frappe.boot.restaurant.can_approve },
			],
			primary_action_label: __('Record refund'),
			primary_action: async v => {
				await R.api('refund_bill', { bill_no: bill.bill_no, amount: v.amount, method: v.method, reason: v.reason, pin: v.pin || '' });
				dialog.hide();
				R.toast(__('{0} refunded', [R.money(v.amount)]));
				this.fetch_data();
			},
		});
		dialog.show();
	}

	async open_day_close() {
		const R = frappe.restaurant;
		const { money, esc } = R;
		const s = await R.api('get_day_summary');
		const methods = Object.keys(s.taken);
		const dialog = new frappe.ui.Dialog({
			title: __('Close the day'),
			size: 'large',
			fields: [
				{ fieldname: 'summary', fieldtype: 'HTML' },
				{ fieldtype: 'Section Break' },
				{ fieldname: 'opening_cash', fieldtype: 'Float', label: __('Cash in the drawer at the start'), default: s.suggested_opening },
				{ fieldname: 'counted_cash', fieldtype: 'Float', label: __('Cash counted now'), reqd: 1 },
				{ fieldtype: 'Column Break' },
				{ fieldname: 'left_in_drawer', fieldtype: 'Float', label: __('Cash left for tomorrow') },
				{ fieldname: 'note', fieldtype: 'Data', label: __('Note') },
				{ fieldtype: 'Section Break' },
				{ fieldname: 'result', fieldtype: 'HTML' },
			],
			primary_action_label: __('Close the day'),
			primary_action: async v => {
				const c = await R.api('close_day', { opening_cash: v.opening_cash || 0, counted_cash: v.counted_cash || 0, left_in_drawer: v.left_in_drawer || 0, note: v.note || '' });
				dialog.hide();
				R.toast(__('Day closed'));
				R.print(`<div class="c"><h1>${__('Day closing')}</h1>${esc(c.at)}<br>${esc(c.by)}</div><hr>${methods.map(m => `<div class="row"><span>${m}</span><span>${money(c.taken[m] - c.refunded[m])}</span></div>`).join('')}<hr><div class="row"><b>${__('Total')}</b><b>${money(c.total)}</b></div><hr><div class="row"><span>${__('Cash expected')}</span><span>${money(c.expected_cash)}</span></div><div class="row"><span>${__('Cash counted')}</span><span>${money(c.counted_cash)}</span></div><div class="row"><b>${__('Difference')}</b><b>${money(c.difference)}</b></div>${c.note ? `<p>${esc(c.note)}</p>` : ''}`);
				this.fetch_data();
			},
		});
		dialog.get_field('summary').$wrapper.html(`
			<div class="day-total"><span>${__('Taken since {0}', [frappe.datetime.str_to_user(s.since)])}</span><b>${money(s.total)}</b><small>${__('{0} bills', [s.bills])}${s.discounts ? ` &middot; ${__('{0} in discounts', [money(s.discounts)])}` : ''}</small></div>
			<div class="day-methods">${methods.map(m => `<div><span>${__(m)}</span><b>${money(s.taken[m] - s.refunded[m])}</b>${s.refunded[m] ? `<small>${__('after {0} refunded', [money(s.refunded[m])])}</small>` : ''}</div>`).join('')}</div>
			${s.charged_to_rooms ? `<p>${__('{0} went on hotel bills and is not part of this total.', [money(s.charged_to_rooms)])}</p>` : ''}
			${s.unpaid_orders.length ? `<p class="day-warning">${__('{0} orders are not paid yet:', [s.unpaid_orders.length])} ${s.unpaid_orders.slice(0, 8).map(o => `${esc(o.table_no)} (${esc(o.formatted_amount)})`).join(', ')}</p>` : ''}`);
		const history = s.history.length ? `<details class="day-history"><summary>${__('Earlier closings')}</summary><table>${s.history.map(h => `<tr><td>${frappe.datetime.str_to_user(h.at)}</td><td>${money(h.total)}</td><td>${h.difference ? __('Cash {0} by {1}', [h.difference < 0 ? __('short') : __('over'), money(Math.abs(h.difference))]) : __('Cash matched')}</td><td>${esc(h.note || '')}</td></tr>`).join('')}</table></details>` : '';
		const compare = () => {
			const expected = Math.round(((Number(dialog.get_value('opening_cash')) || 0) + s.cash_movement) * 100) / 100;
			const counted = dialog.get_field('counted_cash').$input.val();
			const gap = Math.round(((Number(String(counted).replace(/,/g, '')) || 0) - expected) * 100) / 100;
			dialog.get_field('result').$wrapper.html(`<div class="day-result ${counted === '' ? '' : gap ? 'off' : 'ok'}"><span>${__('The drawer should hold {0}', [money(expected)])}</span><b>${counted === '' ? '' : gap ? __('{0} {1}', [money(Math.abs(gap)), gap < 0 ? __('short') : __('over')]) : __('Matches')}</b></div>${gap && counted !== '' ? `<p class="rs-muted">${__('Add a note to explain the difference.')}</p>` : ''}${history}`);
		};
		['opening_cash', 'counted_cash'].forEach(f => dialog.get_field(f).$input.on('input change', compare));
		dialog.show();
		compare();
	}

	open_receipt_dialog(bill_no) {
		let self = this;
		if (this.receipt_dialog) {
			try { this.receipt_dialog.hide(); this.receipt_dialog.$wrapper.remove(); } catch (e) { }
			this.receipt_dialog = null;
		}

		frappe.call({
			method: 'restaurant_management.restaurant_management.page.restaurant_billing_payments.restaurant_billing_payments.get_receipt',
			args: { bill_no: bill_no },
			callback: function (r) {
				if (!r.message) return;
				let receipt = r.message;
				let is_paid = receipt.payment_status === 'Paid';

				self.receipt_dialog = new frappe.ui.Dialog({
					title: `${__('Guest Bill Receipt')} — ${frappe.utils.escape_html(bill_no)}`,
					fields: [
						{
							fieldname: 'receipt_html_area',
							fieldtype: 'HTML'
						}
					],
					primary_action_label: __('Print Bill'),
					primary_action: function () {
						self.print_receipt(bill_no, receipt.receipt_html);
					}
				});

				self.receipt_dialog.add_custom_action(__('Download PDF'), function () {
					self.download_pdf(bill_no);
				});

				if (!is_paid) {
					self.receipt_dialog.add_custom_action(__('Process Payment'), function () {
						self.receipt_dialog.hide();
						let bill = (self.data && self.data.bills || []).find(b => b.bill_no === bill_no) || receipt;
						self.open_payment_dialog(bill);
					}, 'btn-success');
				}

				self.receipt_dialog.fields_dict.receipt_html_area.$wrapper.html(`
					<div style="background: var(--rs-sunken-2); padding: 1.25rem; border-radius: 8px; max-height: 520px; overflow-y: auto;">
						${receipt.receipt_html}
					</div>
				`);

				self.receipt_dialog.show();
			}
		});
	}

	print_receipt(bill_no, receipt_html) {
		if (receipt_html) frappe.restaurant.print(receipt_html);
		else frappe.restaurant.print_bill(bill_no);
	}

	download_pdf(bill_no) {
		let url = `/api/method/restaurant_management.restaurant_management.page.restaurant_billing_payments.restaurant_billing_payments.download_bill_pdf?bill_no=${encodeURIComponent(bill_no)}`;
		window.open(url, '_blank');
	}
}
