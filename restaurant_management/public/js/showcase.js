// Copyright (c) 2026, Nahusha and contributors
// For license information, please see license.txt
//
// Replays a simulated evening (services/service_replay.py) on an isometric canvas.
// Everything drawn is a pure function of the current minute, so scrubbing works in both directions.

(function () {
	'use strict';

	const API = '/api/method/restaurant_management.restaurant_management.services.service_replay.';
	const $ = (id) => document.getElementById(id);
	const stage = $('stage');
	const canvas = $('scene');
	const ctx = canvas.getContext('2d');
	const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
	const isStaff = document.body.dataset.staff === '1';

	const MINUTES_PER_SECOND = 2.2;
	const SPEEDS = [1, 2, 4];
	const WALK = 2.6; // minutes a party takes to reach its table or the door
	const DOOR = [-3.2, 5.9];

	const rupees = (n) => '₹' + Math.round(n).toLocaleString('en-IN');
	const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
	const lerp = (a, b, t) => a + (b - a) * t;
	const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

	let replay = null;
	let live = null;
	let liveTimer = null;
	let minute = 0;
	let playing = false;
	let speed = 1;
	let hovered = -1;
	let lastFrame = 0;
	let cameraTime = 0;
	let loadToken = 0;

	// ================================================================= layout
	const HALL_X = [1.9, 4.9, 7.9, 10.7];
	const SLOTS = {
		'Main Dining Hall': [2, 4.6, 7.2].flatMap((y) => HALL_X.map((x) => [x, y, 0])),
		'Garden Patio': HALL_X.map((x) => [x, 11.7, 0]),
		'Rooftop Terrace': [1.4, 3.7, 6, 8.3].map((y) => [15, y, 1.1])
	};

	function place(tables) {
		const used = {};
		return tables.map((t) => {
			const n = (used[t.area] = (used[t.area] || 0) + 1) - 1;
			const slot = (SLOTS[t.area] || [])[n];
			return slot ? { ...t, x: slot[0], y: slot[1], z: slot[2] } : null;
		});
	}

	// Aisle route between a starting point and a table
	function route(from, table) {
		if (table.z) {
			return [from, [12.3, from[1], 0], [13.2, from[1], table.z], [13.4, table.y, table.z], [table.x - 0.9, table.y, table.z]];
		}
		return [from, [table.x + 1.45, from[1], 0], [table.x + 1.45, table.y, 0], [table.x + 0.8, table.y, 0]];
	}

	function along(points, p) {
		const lengths = [];
		let total = 0;
		for (let i = 1; i < points.length; i++) {
			const d = Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]);
			lengths.push(d);
			total += d;
		}
		let left = clamp(p, 0, 1) * total;
		for (let i = 0; i < lengths.length; i++) {
			if (left <= lengths[i] || i === lengths.length - 1) {
				const f = lengths[i] ? clamp(left / lengths[i], 0, 1) : 1;
				return [0, 1, 2].map((k) => lerp(points[i][k] || 0, points[i + 1][k] || 0, f));
			}
			left -= lengths[i];
		}
	}

	// ================================================================== state
	// Folds the timeline up to minute t. Cheap enough (about 500 events) to run every frame.
	function stateAt(t) {
		const s = {
			tables: replay.tables.map(() => ({ guests: 0, stage: '', amount: 0, name: '', since: 0 })),
			tickets: new Map(),
			waiting: new Map(),
			parties: new Map(),
			stock: replay.stock.map((i) => i.open),
			onOrder: new Set(),
			revenue: 0,
			guests: 0,
			walkers: [],
			carriers: [],
			sparks: [],
			payments: [],
			last: null
		};
		for (const e of replay.events) {
			if (e.t > t) break;
			const age = t - e.t;
			const table = e.tb === undefined ? null : s.tables[e.tb];
			switch (e.k) {
				case 'arrive':
					s.parties.set(e.p, e);
					break;
				case 'wait':
					s.waiting.set(e.p, s.parties.get(e.p));
					s.last = e;
					break;
				case 'leave':
					s.waiting.delete(e.p);
					s.last = e;
					break;
				case 'seat':
					s.waiting.delete(e.p);
					s.guests += e.g;
					Object.assign(table, { guests: e.g, stage: 'Reading the menu', amount: 0, name: s.parties.get(e.p).name, since: e.t, party: e.p });
					if (age < WALK) s.walkers.push({ tb: e.tb, n: e.g, p: age / WALK, party: e.p, inbound: true });
					s.last = { ...e, name: table.name };
					break;
				case 'order':
					table.stage = 'Order in the kitchen';
					table.amount += e.amt;
					s.tickets.set(e.b, { ...e, status: 'new' });
					if (age < 1.4) s.sparks.push({ tb: e.tb, p: age / 1.4 });
					s.last = { ...e, name: table.name };
					break;
				case 'cook': {
					const ticket = s.tickets.get(e.b);
					ticket.status = 'cooking';
					ticket.start = e.t;
					for (const [i, q] of e.u) s.stock[i] -= q;
					break;
				}
				case 'ready': {
					const ticket = s.tickets.get(e.b);
					ticket.status = 'ready';
					s.tables[ticket.tb].stage = 'Food at the pass';
					break;
				}
				case 'serve':
					s.tickets.delete(e.b);
					table.stage = 'Eating';
					if (age < 1.8) s.carriers.push({ tb: e.tb, p: age / 1.8 });
					break;
				case 'bill':
					table.stage = 'Bill on the table';
					table.amount = e.amt;
					break;
				case 'pay':
					s.revenue += e.amt;
					if (age < WALK) s.walkers.push({ tb: e.tb, n: table.guests, p: 1 - age / WALK, party: table.party, inbound: false });
					if (age < 3.4) s.payments.push({ tb: e.tb, amt: e.amt, p: age / 3.4 });
					s.last = { ...e, name: table.name };
					Object.assign(table, { guests: 0, stage: '', amount: 0, name: '' });
					break;
				case 'po':
					s.onOrder.add(e.i);
					s.last = e;
					break;
				case 'delivery':
					s.onOrder.delete(e.i);
					s.stock[e.i] += e.q;
					s.last = e;
					break;
			}
		}
		return s;
	}

	function liveState() {
		const stages = { Confirmed: 'Order in the kitchen', Preparing: 'Order in the kitchen', Ready: 'Food at the pass', Served: 'Eating', Billed: 'Bill on the table' };
		return {
			tables: live.tables.map((t, i) => ({ guests: t.guests, stage: t.guests ? stages[t.stage] || 'Reading the menu' : '', amount: 0, name: '', since: 0, party: i, alert: t.alert })),
			tickets: new Map(live.tickets.map((q, i) => [i, { b: q.table, text: q.items, status: q.status === 'Preparing' ? 'cooking' : 'new' }])),
			waiting: new Map(), walkers: [], carriers: [], sparks: [], payments: [],
			revenue: live.kpis.today_revenue,
			guests: live.tables.reduce((n, t) => n + t.guests, 0)
		};
	}

	// ================================================================ drawing
	let camera = 0; // 0 = intro framing, 1 = full view
	let narrow = false;
	let W = 0, H = 0, U = 30, OX = 0, OY = 0, floorLayer = null, tables = [];

	const project = (x, y, z = 0) => [OX + (x - y) * U, OY + (x + y) * U * 0.5 - z * U];

	function resize() {
		const box = canvas.getBoundingClientRect();
		const ratio = Math.min(devicePixelRatio || 1, 2);
		W = box.width;
		H = box.height;
		canvas.width = Math.round(W * ratio);
		canvas.height = Math.round(H * ratio);
		ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
		narrow = innerWidth <= 760;
		const wide = { l: innerWidth > 1080 ? 185 : 40, r: 280, t: 70, b: 110 };
		const beside = { l: Math.min(500, W * 0.36), r: 20, t: 70, b: 40 }; // leaves room for the intro text
		const area = narrow ? { l: 6, r: 6, t: 8, b: 4 } : Object.fromEntries(Object.keys(wide).map((k) => [k, lerp(beside[k], wide[k], camera)]));
		const w = W - area.l - area.r;
		const h = H - area.t - area.b;
		// World bounds in units: 30.8 wide (-13.7 to 17.1), 17.2 tall (-3.9 to 13.3)
		U = Math.min(w / 30.8, h / 17.2);
		OX = area.l + w / 2 - 1.7 * U;
		OY = area.t + (h - 17.2 * U) / 2 + 3.9 * U;
		floorLayer = document.createElement('canvas');
		floorLayer.width = canvas.width;
		floorLayer.height = canvas.height;
		const f = floorLayer.getContext('2d');
		f.setTransform(ratio, 0, 0, ratio, 0, 0);
		drawFloors(f);
	}

	function poly(c, points, fill, stroke) {
		c.beginPath();
		points.forEach((p, i) => (i ? c.lineTo(p[0], p[1]) : c.moveTo(p[0], p[1])));
		c.closePath();
		if (fill) { c.fillStyle = fill; c.fill(); }
		if (stroke) { c.strokeStyle = stroke; c.lineWidth = 1; c.stroke(); }
	}

	const flat = (c, x, y, w, d, z, fill, stroke) =>
		poly(c, [project(x, y, z), project(x + w, y, z), project(x + w, y + d, z), project(x, y + d, z)], fill, stroke);

	function box(c, x, y, z, w, d, h, top, left, right) {
		poly(c, [project(x, y + d, z), project(x + w, y + d, z), project(x + w, y + d, z + h), project(x, y + d, z + h)], left);
		poly(c, [project(x + w, y, z), project(x + w, y + d, z), project(x + w, y + d, z + h), project(x + w, y, z + h)], right);
		flat(c, x, y, w, d, z + h, top);
	}

	function line(c, a, b, color, width) {
		c.beginPath();
		c.moveTo(a[0], a[1]);
		c.lineTo(b[0], b[1]);
		c.strokeStyle = color;
		c.lineWidth = width;
		c.stroke();
	}

	function drawFloors(c) {
		// Kitchen
		box(c, 0, -3.6, -0.35, 12, 3.6, 0.35, '#aeb9cc', '#39415f', '#2d3450');
		for (let x = 1; x < 12; x++) line(c, project(x, -3.6), project(x, 0), 'rgba(40,50,80,.16)', 1);
		for (let y = -3; y < 0; y++) line(c, project(0, y), project(12, y), 'rgba(40,50,80,.16)', 1);
		// Dining hall, with plank floor
		box(c, 0, 0, -0.35, 12, 9.4, 0.35, '#7a5136', '#3d2a28', '#2e2127');
		for (let i = 0; i < 24; i++) {
			flat(c, i * 0.5, 0, 0.5, 9.4, 0, ['#80563a', '#754c33', '#7b5238', '#6f4830'][(i * 7) % 4]);
			for (let y = (i % 3) * 1.1 + 0.6; y < 9.4; y += 3.1) line(c, project(i * 0.5, y), project(i * 0.5 + 0.5, y), 'rgba(35,18,14,.35)', 1);
		}
		// Garden patio
		box(c, 0, 9.9, -0.35, 12, 3.4, 0.35, '#41695a', '#22403d', '#1a3134');
		for (let x = 0; x < 12; x++) for (let k = 0; k < 3; k++) if ((x + k) % 2) flat(c, x, 9.95 + k * 1.12, 1, 1.12, 0, '#487363');
		// Rooftop terrace
		box(c, 12.9, 0, -0.35, 3.9, 9.4, 1.45, '#59648f', '#2f3860', '#262e52');
		for (let y = 1; y < 9.4; y += 1.05) line(c, project(12.9, y, 1.1), project(16.8, y, 1.1), 'rgba(20,26,56,.28)', 1);
		for (let i = 0; i < 4; i++) box(c, 12 + i * 0.225, 5.2, 0, 0.225, 1.4, 0.27 * (i + 1), '#7d88b3', '#454f7c', '#39426c');
		// Rear walls: kitchen back, and the left wall with its door and windows
		poly(c, [project(0, -3.6), project(12, -3.6), project(12, -3.6, 2), project(0, -3.6, 2)], '#8391b0');
		poly(c, [project(0, -3.6), project(0, 0), project(0, 0, 2), project(0, -3.6, 2)], '#6d7a9b');
		for (const [a, b] of [[0, 5.1], [6.7, 9.4]]) {
			poly(c, [project(0, a), project(0, b), project(0, b, 2), project(0, a, 2)], '#a8674a');
			poly(c, [project(0, a, 1.92), project(0, b, 1.92), project(0, b, 2), project(0, a, 2)], '#d9946c');
		}
		for (const y of [0.6, 2.1, 3.6, 7.3]) {
			poly(c, [project(0, y, 0.6), project(0, y + 1.1, 0.6), project(0, y + 1.1, 1.6), project(0, y, 1.6)], '#2b3a6b');
			line(c, project(0, y + 0.55, 0.6), project(0, y + 0.55, 1.6), '#d9946c', 1.5);
		}
	}

	function glow(x, y, radius, color, alpha) {
		const g = ctx.createRadialGradient(x, y, 0, x, y, radius);
		g.addColorStop(0, `rgba(${color},${alpha})`);
		g.addColorStop(1, `rgba(${color},0)`);
		ctx.fillStyle = g;
		ctx.fillRect(x - radius, y - radius, radius * 2, radius * 2);
	}

	const CLOTHES = ['#e2665a', '#4fa3c7', '#e8b04a', '#8b6fc0', '#5fa777', '#d97fa5', '#e9e2d2', '#3f6fb5'];
	const SKIN = ['#8d5a3b', '#a86f4a', '#c48a60', '#74472e'];
	const HAIR = ['#1f1720', '#2b1d1a', '#3a2620'];

	function person(x, y, z, seed, options = {}) {
		const [px, py] = project(x, y, z);
		const r = U * 0.17;
		const body = options.seated ? U * 0.42 : U * 0.62;
		if (!options.seated) {
			ctx.fillStyle = 'rgba(10,8,20,.3)';
			ctx.beginPath();
			ctx.ellipse(px, py, r * 1.2, r * 0.6, 0, 0, 7);
			ctx.fill();
		}
		const lift = options.bob ? Math.abs(Math.sin(options.bob * 9)) * U * 0.06 : 0;
		ctx.fillStyle = options.coat || CLOTHES[seed % CLOTHES.length];
		ctx.beginPath();
		ctx.roundRect(px - r, py - body - lift, r * 2, body, [r, r, r * 0.5, r * 0.5]);
		ctx.fill();
		const hy = py - body - r * 0.75 - lift;
		ctx.fillStyle = HAIR[seed % HAIR.length];
		ctx.beginPath();
		ctx.arc(px, hy - r * 0.12, r * 0.92, 0, 7);
		ctx.fill();
		ctx.fillStyle = SKIN[(seed * 3) % SKIN.length];
		ctx.beginPath();
		ctx.arc(px + r * 0.1, hy + r * 0.16, r * 0.72, 0, 7);
		ctx.fill();
		if (options.toque) {
			ctx.fillStyle = '#fff';
			ctx.beginPath();
			ctx.roundRect(px - r * 0.75, hy - r * 1.9, r * 1.5, r * 1.3, r * 0.5);
			ctx.fill();
		}
		if (options.tray) {
			ctx.fillStyle = '#f4efe2';
			ctx.beginPath();
			ctx.ellipse(px + r * 1.5, py - body - lift, r * 1.35, r * 0.6, 0, 0, 7);
			ctx.fill();
			ctx.fillStyle = '#d9772e';
			ctx.beginPath();
			ctx.ellipse(px + r * 1.5, py - body - lift - r * 0.2, r * 0.7, r * 0.35, 0, 0, 7);
			ctx.fill();
		}
	}

	const SEATS = [[-0.78, 0], [0.78, 0], [0, -0.78], [0, 0.78], [-0.78, 0.6], [0.78, 0.6]];

	const STAGE_COLOR = {
		'Reading the menu': '#8fcbff',
		'Order in the kitchen': '#ffb347',
		'Food at the pass': '#7fe0a8',
		'Eating': '#ffe3b0',
		'Bill on the table': '#f7a8c4'
	};

	function drawTable(t, info, index, arriving) {
		const long = t.cap >= 6;
		const w = t.cap <= 2 ? 0.8 : 1.05;
		const d = long ? 1.6 : w;
		const seats = long ? [[-0.8, -0.5], [0.8, -0.5], [-0.8, 0.05], [0.8, 0.05], [-0.8, 0.6], [0.8, 0.6]] : SEATS;
		const count = Math.min(info.guests, seats.length);
		const chairs = clamp(t.cap, 2, seats.length);
		const shown = arriving ? 0 : count;
		const chair = (s) => box(ctx, t.x + s[0] - 0.17, t.y + s[1] - 0.17, t.z, 0.34, 0.34, 0.32, '#5a4038', '#38262a', '#2c1e25');

		for (let i = 0; i < chairs; i++) {
			if (seats[i][0] + seats[i][1] >= 0) continue;
			chair(seats[i]);
			if (i < shown) person(t.x + seats[i][0], t.y + seats[i][1], t.z + 0.3, info.party * 5 + i, { seated: true });
		}
		const lit = info.guests > 0;
		box(ctx, t.x - w / 2, t.y - d / 2, t.z + 0.12, w, d, 0.42, lit ? '#fbf3e0' : '#a59d9c', lit ? '#d9c7a4' : '#6f6a75', lit ? '#c2ad88' : '#5e5a69');
		if (lit && !arriving) {
			const [cx, cy] = project(t.x, t.y, t.z + 0.54);
			if (info.stage === 'Eating' || info.stage === 'Bill on the table') {
				for (let i = 0; i < shown; i++) {
					const [sx, sy] = project(t.x + seats[i][0] * 0.42, t.y + seats[i][1] * 0.42, t.z + 0.54);
					ctx.fillStyle = '#fff';
					ctx.beginPath();
					ctx.ellipse(sx, sy, U * 0.15, U * 0.075, 0, 0, 7);
					ctx.fill();
					if (info.stage === 'Eating') {
						ctx.fillStyle = ['#d9672b', '#c93f2b', '#e0a53a', '#7d9a45'][(info.party + i) % 4];
						ctx.beginPath();
						ctx.ellipse(sx, sy - U * 0.015, U * 0.09, U * 0.045, 0, 0, 7);
						ctx.fill();
					}
				}
			}
			ctx.fillStyle = '#ffdf9c';
			ctx.fillRect(cx - U * 0.03, cy - U * 0.14, U * 0.06, U * 0.12);
		}
		for (let i = 0; i < chairs; i++) {
			if (seats[i][0] + seats[i][1] < 0) continue;
			chair(seats[i]);
			if (i < shown) person(t.x + seats[i][0], t.y + seats[i][1], t.z + 0.3, info.party * 5 + i, { seated: true });
		}
		if (index === hovered) {
			flatRing(t, 1.35, '#ffffff');
		}
	}

	function flatRing(t, radius, color) {
		const [x, y] = project(t.x, t.y, t.z);
		ctx.strokeStyle = color;
		ctx.lineWidth = 2;
		ctx.beginPath();
		ctx.ellipse(x, y, U * radius, U * radius * 0.5, 0, 0, 7);
		ctx.stroke();
	}

	function stageFlag(t, info) {
		const [x, y] = project(t.x, t.y, t.z + 1.75);
		ctx.fillStyle = info.alert ? '#ff6b6b' : STAGE_COLOR[info.stage] || '#fff';
		ctx.beginPath();
		ctx.arc(x, y, Math.max(3, U * 0.12), 0, 7);
		ctx.fill();
	}

	const STATIONS = [0.9, 2.8, 4.7, 6.6, 8.5, 10.4];

	function drawKitchen(cooking, cooks, clock) {
		for (let i = 0; i < STATIONS.length; i++) {
			const x = STATIONS[i];
			const busy = i < cooking;
			box(ctx, x - 0.65, -3.5, 0, 1.3, 0.8, 0.62, '#d5dce9', '#8f9bb5', '#7a86a2');
			const [px, py] = project(x, -3.1, 0.62);
			ctx.fillStyle = '#2b3047';
			ctx.beginPath();
			ctx.ellipse(px, py, U * 0.3, U * 0.15, 0, 0, 7);
			ctx.fill();
			if (busy) {
				const flicker = calm ? 1 : 0.8 + 0.2 * Math.sin(clock * 14 + i * 2);
				ctx.fillStyle = '#ff8a2b';
				ctx.beginPath();
				ctx.moveTo(px - U * 0.2, py);
				ctx.quadraticCurveTo(px - U * 0.12, py - U * 0.34 * flicker, px, py - U * 0.52 * flicker);
				ctx.quadraticCurveTo(px + U * 0.12, py - U * 0.34 * flicker, px + U * 0.2, py);
				ctx.fill();
				ctx.fillStyle = '#ffe08a';
				ctx.beginPath();
				ctx.ellipse(px, py - U * 0.08, U * 0.08, U * 0.14 * flicker, 0, 0, 7);
				ctx.fill();
			}
			if (i < cooks) {
				const sway = busy && !calm ? Math.sin(clock * 4 + i) * 0.12 : 0;
				person(x + 0.1 + sway, -2.2, 0, i + 3, { coat: '#f7f5ef', toque: true });
			}
		}
		// The pass
		box(ctx, 1.6, -0.55, 0, 8.8, 0.5, 0.75, '#e7ecf5', '#6f7ea3', '#5d6b8f');
	}

	function plant(x, y, z, size) {
		box(ctx, x - 0.22, y - 0.22, z, 0.44, 0.44, 0.36, '#b5653f', '#8a4a30', '#713b28');
		const [px, py] = project(x, y, z + 0.36);
		for (const [dx, dy, r, color] of [[0, -0.42, 0.36, '#2f6b4f'], [-0.24, -0.22, 0.27, '#3b7f5c'], [0.25, -0.24, 0.27, '#275a46'], [0.03, -0.62, 0.24, '#4a9469']]) {
			ctx.fillStyle = color;
			ctx.beginPath();
			ctx.arc(px + dx * U * size, py + dy * U * size, r * U * size, 0, 7);
			ctx.fill();
		}
	}

	function sky(progress) {
		if (narrow) return; // the canvas sits inline on phones, so it keeps the page colour
		const mix = (a, b) => a.map((v, i) => Math.round(lerp(v, b[i], progress)));
		const g = ctx.createLinearGradient(0, 0, 0, H);
		g.addColorStop(0, `rgb(${mix([49, 52, 100], [13, 18, 40])})`);
		g.addColorStop(0.55, `rgb(${mix([104, 74, 116], [20, 27, 56])})`);
		g.addColorStop(1, `rgb(${mix([63, 48, 88], [16, 21, 44])})`);
		ctx.fillStyle = g;
		ctx.fillRect(0, 0, W, H);
		if (progress < 0.15) return;
		for (let i = 0; i < 70; i++) {
			const x = ((i * 7919) % 1000) / 1000 * W;
			const y = ((i * 6143) % 1000) / 1000 * H * 0.5;
			ctx.fillStyle = `rgba(230,236,255,${0.5 * clamp((progress - 0.15) * 2, 0, 1) * (0.4 + (i % 5) / 8)})`;
			ctx.fillRect(x, y, 1.6, 1.6);
		}
	}

	function stringLights(clock) {
		const posts = [[16.6, 0.1], [16.6, 3.2], [16.6, 6.3], [16.6, 9.3]];
		for (const [x, y] of posts) line(ctx, project(x, y, 1.1), project(x, y, 3.3), '#8b96c4', 2);
		for (let k = 0; k < 3; k++) {
			for (let i = 0; i <= 8; i++) {
				const f = i / 8;
				const [x, y] = project(16.6, lerp(posts[k][1], posts[k + 1][1], f), 3.3 - Math.sin(f * Math.PI) * 0.55);
				glow(x, y, U * 0.34, '255,205,120', 0.42);
				ctx.fillStyle = '#ffe9bd';
				ctx.beginPath();
				ctx.arc(x, y, Math.max(1.4, U * 0.05), 0, 7);
				ctx.fill();
			}
		}
	}

	function draw(s, clock, progress) {
		ctx.clearRect(0, 0, W, H);
		sky(progress);
		ctx.drawImage(floorLayer, 0, 0, W, H);

		const arriving = new Set(s.walkers.filter((w) => w.inbound).map((w) => w.tb));
		const cooking = [...s.tickets.values()].filter((t) => t.status === 'cooking').length;

		// Light pools on the floor
		ctx.globalCompositeOperation = 'lighter';
		tables.forEach((t, i) => {
			if (!t || !s.tables[i].guests) return;
			const [x, y] = project(t.x, t.y, t.z);
			ctx.save();
			ctx.translate(x, y);
			ctx.scale(1, 0.52);
			glow(0, 0, U * 2, '255,170,80', 0.5);
			ctx.restore();
		});
		if (cooking) {
			for (let i = 0; i < Math.min(cooking, STATIONS.length); i++) {
				const [kx, ky] = project(STATIONS[i], -2.5, 0);
				ctx.save();
				ctx.translate(kx, ky);
				ctx.scale(1, 0.5);
				glow(0, 0, U * 1.5, '255,130,50', 0.4);
				ctx.restore();
			}
		}
		ctx.globalCompositeOperation = 'source-over';

		drawKitchen(cooking, replay && !live ? replay.cooks : 6, clock);

		// Everything standing on the floor, painted back to front
		const items = [];
		const add = (x, y, z, paint) => items.push([x + y + z * 0.01, paint]);
		tables.forEach((t, i) => t && add(t.x, t.y, t.z, () => drawTable(t, s.tables[i], i, arriving.has(i))));
		for (const [x, y, z, size] of [[0.5, 0.5, 0, 0.9], [11.5, 0.5, 0, 0.9], [0.5, 8.9, 0, 0.9], [0.4, 12.9, 0, 1.2], [3.4, 10.2, 0, 1], [6.4, 10.2, 0, 1], [9.4, 10.2, 0, 1], [11.6, 12.9, 0, 1.2], [13.3, 0.4, 1.1, 0.9], [13.3, 9, 1.1, 0.9]]) {
			add(x, y, z, () => plant(x, y, z, size));
		}
		for (const w of s.walkers) {
			const t = tables[w.tb];
			if (!t) continue;
			const path = route(DOOR, t);
			for (let i = 0; i < w.n; i++) {
				const p = w.p - i * 0.045;
				if (p < 0 || p > 1) continue;
				const [x, y, z] = along(path, p);
				add(x, y, z, () => person(x, y, z, w.party * 5 + i, { bob: calm ? 0 : p * 3 + i }));
			}
		}
		for (const c of s.carriers) {
			const t = tables[c.tb];
			if (!t) continue;
			const [x, y, z] = along(route([6, 0.6, 0], t), c.p);
			add(x, y, z, () => person(x, y, z, 1, { coat: '#1d2440', tray: true, bob: calm ? 0 : c.p * 3 }));
		}
		let q = 0;
		for (const party of s.waiting.values()) {
			for (let i = 0; i < party.size && q < 15; i++, q++) {
				const x = -0.7 - Math.floor(q / 3) * 0.6;
				const y = 5.2 + (q % 3) * 0.6;
				add(x, y, 0, () => person(x, y, 0, party.p * 5 + i));
			}
		}
		items.sort((a, b) => a[0] - b[0]).forEach((i) => i[1]());

		stringLights(clock);

		// Order sparks fly from the table to the pass
		for (const k of s.sparks) {
			const t = tables[k.tb];
			if (!t) continue;
			const a = project(t.x, t.y, t.z + 1);
			const b = project(6, -0.3, 0.9);
			const point = (f) => [lerp(a[0], b[0], f), lerp(a[1], b[1], f) - Math.sin(f * Math.PI) * U * 2.4];
			for (let i = 0; i < 14; i++) {
				const f = k.p * 1.1 - i * 0.014;
				if (f < 0 || f > 1) continue;
				const [x, y] = point(f);
				ctx.fillStyle = `rgba(143,203,255,${1 - i / 14})`;
				ctx.beginPath();
				ctx.arc(x, y, U * 0.13 * (1 - i / 18), 0, 7);
				ctx.fill();
			}
		}
		tables.forEach((t, i) => t && s.tables[i].guests && !arriving.has(i) && stageFlag(t, s.tables[i]));
		for (const m of s.payments) {
			const t = tables[m.tb];
			if (!t) continue;
			const [x, y] = project(t.x, t.y, t.z + 1.5 + m.p * 1.6);
			ctx.globalAlpha = clamp((1 - m.p) * 2, 0, 1);
			ctx.font = `600 ${Math.max(12, U * 0.5)}px "Segoe UI", system-ui, sans-serif`;
			ctx.textAlign = 'center';
			ctx.lineWidth = 4;
			ctx.strokeStyle = 'rgba(14,19,40,.8)';
			ctx.strokeText('+' + rupees(m.amt), x, y);
			ctx.fillStyle = '#ffd594';
			ctx.fillText('+' + rupees(m.amt), x, y);
			ctx.globalAlpha = 1;
		}
	}

	// ================================================================= panels
	function timeLabel(m) {
		const total = Math.floor(replay.opening_minute + m) % 1440;
		const h = Math.floor(total / 60);
		return `${h % 12 || 12}:${String(total % 60).padStart(2, '0')} ${h >= 12 ? 'PM' : 'AM'}`;
	}

	function setText(id, value) {
		const el = $(id);
		if (el.textContent !== value) el.textContent = value;
	}

	const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

	function captionFor(e) {
		if (!e) return 'Doors are open.';
		const table = e.tb === undefined ? '' : replay.tables[e.tb].no;
		const item = e.i === undefined ? null : replay.stock[e.i];
		switch (e.k) {
			case 'seat': return `${e.name}, party of ${e.g}, takes ${table}.`;
			case 'order': {
				const dishes = e.d.reduce((n, d) => n + d[1], 0);
				if (e.r > 1) return `${table} adds ${plural(dishes, 'more item')} from their phone.`;
				return e.via === 'qr' ? `${table} scans the QR code and orders ${plural(dishes, 'dish').replace('dishs', 'dishes')}.` : `A server takes ${table}'s order for ${plural(dishes, 'dish').replace('dishs', 'dishes')}.`;
			}
			case 'pay': return `${e.name} pays ${rupees(e.amt)} by ${e.m === 'Card' ? 'card' : e.m === 'Cash' ? 'cash' : 'UPI'}. ${table} is free.`;
			case 'wait': return 'Every suitable table is taken. A party waits at the door.';
			case 'leave': return `A party of ${e.size} gives up waiting and leaves.`;
			case 'po': return `${item.name} is down to ${+e.left.toFixed(1)} ${item.unit}. Purchase order ${e.ref} goes out for ${e.q} ${item.unit}.`;
			case 'delivery': return `${e.q} ${item.unit} of ${item.name.toLowerCase()} arrives and goes into the warehouse.`;
		}
		return '';
	}

	let ticketKey = '';
	function renderTickets(s) {
		const list = [...s.tickets.values()];
		const order = { ready: 0, cooking: 1, new: 2 };
		list.sort((a, b) => order[a.status] - order[b.status] || (a.t || 0) - (b.t || 0));
		const room = innerWidth <= 760 ? 3 : Math.max(2, Math.floor((H - 480) / 74));
		const shown = list.slice(0, room);
		const key = shown.map((t) => t.b + t.status).join() + list.length;
		if (key !== ticketKey) {
			ticketKey = key;
			const previous = new Set([...$('tickets').children].map((el) => el.dataset.b));
			$('tickets').innerHTML = shown.map((t) => {
				const lines = t.text || t.d.map(([i, q]) => `${q} ${replay.menu[i].name}`);
				const label = { ready: 'Ready', cooking: 'Cooking', new: 'Queued' }[t.status];
				const title = t.tb === undefined ? t.b : replay.tables[t.tb].no;
				return `<li class="ticket is-${t.status}" data-b="${esc(t.b)}"${previous.has(String(t.b)) ? ' style="animation:none"' : ''}><header><span>${esc(title)}</span><span>${label}</span></header><p>${esc(lines.join(', '))}</p><div class="bar"><i></i></div></li>`;
			}).join('') + (list.length > shown.length ? `<li class="more">${list.length - shown.length} more waiting</li>` : '');
			setText('rail-count', list.length ? `(${list.length})` : '');
		}
		shown.forEach((t, i) => {
			const bar = $('tickets').children[i].querySelector('i');
			const done = t.status === 'ready' ? 1 : t.status === 'new' ? 0 : t.start === undefined ? 0.5 : clamp((minute - t.start) / (readyAt.get(t.b) - t.start), 0, 1);
			bar.style.transform = `scaleX(${done.toFixed(3)})`;
		});
	}

	let readyAt = new Map();
	let pantryItems = [];

	$('legend').innerHTML = Object.entries(STAGE_COLOR).map(([name, color]) => `<li><i style="background:${color}"></i>${name}</li>`).join('');

	function renderPantry(s) {
		pantryItems.forEach((i, n) => {
			const item = replay.stock[i];
			const left = Math.max(0, s.stock[i]);
			const li = $('stock').children[n];
			li.classList.toggle('is-low', left <= item.low);
			li.querySelector('i').style.transform = `scaleX(${clamp(left / item.open, 0, 1).toFixed(3)})`;
			const label = s.onOrder.has(i) ? 'on order' : `${left.toFixed(1)} ${item.unit}`;
			const out = li.querySelector('.row span:last-child');
			if (out.textContent !== label) out.textContent = label;
		});
	}

	function preparePanels() {
		readyAt = new Map(replay.events.filter((e) => e.k === 'ready').map((e) => [e.b, e.t]));
		// Show the ingredients this evening uses hardest
		const used = replay.stock.map(() => 0);
		for (const e of replay.events) if (e.k === 'cook') for (const [i, q] of e.u) used[i] += q / replay.stock[i].open;
		pantryItems = used.map((u, i) => [u, i]).sort((a, b) => b[0] - a[0]).slice(0, 5).map((p) => p[1]);
		$('stock').innerHTML = pantryItems.map((i) => {
			const item = replay.stock[i];
			return `<li><div class="row"><span>${esc(item.name)}</span><span></span></div><div class="gauge"><i></i><b style="left:${((item.low / item.open) * 100).toFixed(1)}%" title="Reorder level"></b></div></li>`;
		}).join('');

		// Revenue curve behind the scrubber
		const total = replay.summary.revenue || 1;
		let sum = 0;
		let path = 'M0,100';
		for (const e of replay.events) {
			if (e.k !== 'pay') continue;
			const x = ((e.t / replay.duration) * 1000).toFixed(1);
			path += `L${x},${(100 - (sum / total) * 100).toFixed(1)}`;
			sum += e.amt;
			path += `L${x},${(100 - (sum / total) * 100).toFixed(1)}`;
		}
		path += 'L1000,0L1000,100Z';
		$('curve').innerHTML = `<defs><clipPath id="played"><rect id="played-rect" x="0" y="-10" width="0" height="120"/></clipPath></defs><path class="area" d="${path}"/><path class="area done" clip-path="url(#played)" d="${path}"/><line class="base" x1="0" y1="100" x2="1000" y2="100"/>`;
		const step = innerWidth <= 760 ? 90 : 30;
		let marks = '';
		for (let m = 0; m < replay.duration - 12; m += step) marks += `<span style="left:${((m / replay.duration) * 100).toFixed(2)}%">${timeLabel(m)}</span>`;
		$('marks').innerHTML = marks;
	}

	function renderReceipt() {
		const z = replay.summary;
		const row = (a, b, c = '') => `<div class="${c}"><dt>${esc(a)}</dt><dd>${esc(b)}</dd></div>`;
		$('receipt').innerHTML = `<h2>RestroSphere</h2><p class="sub">${esc(replay.label)}, closing report</p>
			<dl>${row('Guests served', z.guests)}${row('Parties seated', z.parties)}${z.walkouts ? row('Left without a table', z.walkouts) : ''}${row('Kitchen tickets', z.tickets)}${row('Avg. order to pass', z.avg_ticket + ' min')}${row('Purchase orders raised', z.purchase_orders)}</dl>
			<dl>${z.top_dishes.map((d) => row(replay.menu[d.i].name, '× ' + d.qty)).join('')}</dl>
			<dl>${Object.entries(z.methods).sort((a, b) => b[1] - a[1]).map(([m, n]) => row(m, plural(n, 'bill'))).join('')}${row('Average bill', rupees(z.avg_bill))}</dl>
			<dl>${row('TOTAL', rupees(z.revenue), 'total')}</dl>
			<p class="note">Simulated guests, real engine. Stock, GST and payments were computed by the same code that runs the live restaurant.</p>`;
	}

	// =============================================================== playback
	const ICONS = { play: '<svg viewBox="0 0 20 20"><path d="M5 2.5v15l12.5-7.5z"/></svg>', pause: '<svg viewBox="0 0 20 20"><path d="M4 2.5h4.2v15H4zM11.8 2.5H16v15h-4.2z"/></svg>' };

	function setPlaying(on) {
		playing = on;
		$('play').innerHTML = on ? ICONS.pause : ICONS.play;
		$('play').setAttribute('aria-label', on ? 'Pause' : 'Play');
	}

	function render(now) {
		if (live) {
			const s = liveState();
			draw(s, calm ? 0 : now / 1000, 0.8);
			setText('clock', new Date().toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' }).toUpperCase());
			updateReadout(s);
			renderTickets(s);
			const busy = s.tables.filter((t) => t.guests).length;
			setText('caption', busy ? `${plural(live.kpis.active_orders, 'active order')} right now.` : 'The dining room is empty. Seat a party from Floor & Tables to see it here.');
			return;
		}
		const s = stateAt(minute);
		draw(s, calm ? 0 : now / 1000, clamp(minute / 110, 0, 1));
		setText('clock', timeLabel(minute));
		updateReadout(s);
		renderTickets(s);
		renderPantry(s);
		setText('caption', captionFor(s.last));
		$('seek').value = (minute / replay.duration) * 1000;
		$('seek').setAttribute('aria-valuetext', timeLabel(minute));
		$('played-rect').setAttribute('width', (minute / replay.duration) * 1000);
	}

	function updateReadout(s) {
		setText('k-rev', rupees(s.revenue));
		setText('k-guests', String(s.guests));
		setText('k-tables', `${s.tables.filter((t) => t.guests).length} / ${s.tables.length}`);
		updateTip(s);
	}

	function frame(now) {
		const elapsed = Math.min(0.1, (now - lastFrame) / 1000);
		lastFrame = now;
		if (live || replay) {
			if (camera < 1 && !stage.classList.contains('is-intro')) {
				cameraTime = calm ? 1 : Math.min(1, cameraTime + elapsed / 1.1);
				camera = 1 - Math.pow(1 - cameraTime, 3);
				resize();
			}
			if (playing && !live) {
				minute = Math.min(replay.duration, minute + elapsed * MINUTES_PER_SECOND * speed);
				if (minute >= replay.duration) finish();
			}
			render(now);
		}
		requestAnimationFrame(frame);
	}

	function finish() {
		setPlaying(false);
		renderReceipt();
		$('closing').hidden = false;
		$('replay').focus({ preventScroll: true });
	}

	function seekTo(m) {
		minute = clamp(m, 0, replay.duration);
		$('closing').hidden = true;
	}

	function start() {
		stage.classList.remove('is-intro');
		$('intro').hidden = true;
		$('closing').hidden = true;
		if (minute >= replay.duration) minute = 0;
		resize();
		setPlaying(true);
	}

	// ================================================================== hover
	let pointer = null;
	function updateTip(s) {
		hovered = -1;
		const tip = $('tip');
		if (pointer && !stage.classList.contains('is-intro')) {
			let best = U * 1.1;
			tables.forEach((t, i) => {
				if (!t) return;
				const [x, y] = project(t.x, t.y, t.z + 0.4);
				const d = Math.hypot(x - pointer[0], (y - pointer[1]) * 1.4);
				if (d < best) { best = d; hovered = i; }
			});
		}
		if (hovered < 0) { tip.hidden = true; return; }
		const t = tables[hovered];
		const info = s.tables[hovered];
		const [x, y] = project(t.x, t.y, t.z + 1.6);
		const html = `<strong>${esc(t.no)}, seats ${t.cap}</strong>${info.guests ? `${info.name ? esc(info.name) + ', ' : ''}${plural(info.guests, 'guest')}<br>${esc(info.stage)}${info.amount ? ', ' + rupees(info.amount) : ''}` : 'Free'}`;
		if (tip.innerHTML !== html) tip.innerHTML = html;
		tip.hidden = false;
		tip.style.left = clamp(x, 90, W - 90) + 'px';
		tip.style.top = canvas.offsetTop + y + 'px';
	}

	// ================================================================ loading
	async function get(method, params = '') {
		const response = await fetch(API + method + params, { headers: { Accept: 'application/json' } });
		if (!response.ok) throw new Error(`${method} returned ${response.status}`);
		return (await response.json()).message;
	}

	function renderModes(active) {
		const modes = replay ? replay.scenarios : [];
		$('modes').innerHTML = modes.map((m) => `<button type="button" data-key="${m.key}" aria-pressed="${m.key === active}">${esc(m.label)}</button>`).join('') +
			(isStaff ? `<button type="button" data-key="live" aria-pressed="${active === 'live'}">Live floor</button>` : '');
	}

	async function load(key, autoplay) {
		const token = ++loadToken;
		clearInterval(liveTimer);
		try {
			if (key === 'live') {
				const data = await get('get_live_floor');
				if (token !== loadToken) return;
				live = data;
				liveTimer = setInterval(() => get('get_live_floor').then((d) => { if (live && token === loadToken) live = d; }).catch(() => setText('caption', 'Connection lost. Retrying…')), 4000);
				tables = place(live.tables);
				setPlaying(false);
				stage.classList.remove('is-intro');
				$('intro').hidden = true;
				$('closing').hidden = true;
			} else {
				const data = await get('get_service_replay', '?scenario=' + encodeURIComponent(key));
				if (token !== loadToken) return;
				live = null;
				replay = data;
				tables = place(replay.tables);
				preparePanels();
				seekTo(autoplay ? 0 : 118); // the intro sits over a full dining room
				if (autoplay) start();
			}
			stage.classList.toggle('is-live', key === 'live');
			ticketKey = '';
			$('tickets').innerHTML = '';
			setText('rail-count', '');
			setText('k-guests-label', key === 'live' ? 'Guests in now' : 'Guests seated');
			renderModes(key);
			resize();
			$('open').disabled = false;
			$('open').textContent = 'Open the doors';
		} catch (error) {
			console.error(error);
			if (token !== loadToken) return;
			if (stage.classList.contains('is-intro')) {
				$('open').disabled = false;
				$('open').textContent = 'Try again';
				$('intro-text').textContent = 'The evening could not be loaded. Check your connection, then try again.';
			} else {
				setText('caption', 'That view could not be loaded. Please try again.');
			}
		}
	}

	$('open').addEventListener('click', () => {
		if (!replay) return load('friday', false);
		minute = 0;
		start();
	});
	$('replay').addEventListener('click', () => { minute = 0; start(); });
	$('play').addEventListener('click', () => {
		if (minute >= replay.duration) { minute = 0; $('closing').hidden = true; }
		setPlaying(!playing);
	});
	$('speed').addEventListener('click', () => {
		speed = SPEEDS[(SPEEDS.indexOf(speed) + 1) % SPEEDS.length];
		$('speed').textContent = speed + '×';
	});
	$('seek').addEventListener('input', (e) => seekTo((e.target.value / 1000) * replay.duration));
	$('modes').addEventListener('click', (e) => {
		const button = e.target.closest('button');
		if (button) load(button.dataset.key, true);
	});
	document.addEventListener('keydown', (e) => {
		if (!replay || live || stage.classList.contains('is-intro') || /^(INPUT|BUTTON|A)$/.test(e.target.tagName)) return;
		if (e.code === 'Space') { e.preventDefault(); $('play').click(); }
		if (e.code === 'ArrowRight') seekTo(minute + 5);
		if (e.code === 'ArrowLeft') seekTo(minute - 5);
	});
	canvas.addEventListener('pointermove', (e) => { pointer = [e.offsetX, e.offsetY]; });
	canvas.addEventListener('pointerdown', (e) => { pointer = [e.offsetX, e.offsetY]; });
	canvas.addEventListener('pointerleave', () => { pointer = null; });
	addEventListener('resize', () => { resize(); if (replay && !live) preparePanels(); });

	// Lets screenshots and tests jump to an exact minute
	window.restroShowcase = {
		seek(m) { stage.classList.remove('is-intro'); $('intro').hidden = true; camera = cameraTime = 1; resize(); setPlaying(false); seekTo(m); },
		finish() { stage.classList.remove('is-intro'); $('intro').hidden = true; camera = cameraTime = 1; resize(); minute = replay.duration; finish(); },
		ready: () => Boolean(replay)
	};

	stage.classList.add('is-intro');
	setPlaying(false);
	resize();
	const wanted = new URLSearchParams(location.search).get('scenario');
	const preset = ['tuesday', 'festival'].includes(wanted) ? wanted : 'friday';
	load(preset, false).then(() => wanted === 'live' && isStaff && load('live', true));
	requestAnimationFrame(frame);
})();
