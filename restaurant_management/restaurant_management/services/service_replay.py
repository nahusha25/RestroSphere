# Copyright (c) 2026, Nahusha and contributors
# For license information, please see license.txt

"""
Dinner-service simulator behind the public /showcase page.

It plays a whole evening through the real RestaurantStore (seating, QR and POS orders, KDS, recipe
stock, purchase orders, GST billing, payment, table release) and records what happened as a compact
timeline that the browser can replay and scrub.

Every run uses an in-memory sandbox built from DEFAULT_DATA. It never reads or writes the site's live
store, so the result is safe to show to anonymous visitors.
"""

import copy
import heapq
import itertools
import random

import frappe
from frappe import _

from restaurant_management.restaurant_management.services.restaurant_store import DEFAULT_DATA, RestaurantStore

REPLAY_VERSION = 1
OPENING_MINUTE = 18 * 60 + 30  # 6:30 PM
LAST_SEATING = 225  # minutes after opening
MAX_WAIT = 18  # minutes a party waits for a table before leaving

SCENARIOS = {
	"friday": {"label": "Friday night", "parties": 48, "peak": 100, "spread": 50, "cooks": 6, "seed": 51},
	"tuesday": {"label": "Quiet Tuesday", "parties": 20, "peak": 105, "spread": 70, "cooks": 3, "seed": 4},
	"festival": {"label": "Festival rush", "parties": 78, "peak": 95, "spread": 48, "cooks": 6, "seed": 54},
}

GUEST_NAMES = (
	"Aarav Ananya Arjun Bhavya Chetan Deepa Divya Farhan Gauri Harish Isha Jaya Karthik Kavya Kiran Lakshmi "
	"Manoj Meera Naveen Neha Nikhil Pooja Pranav Priya Rahul Rekha Rohan Sahana Sanjay Shreya Sneha Suresh "
	"Tanvi Tara Uday Varun Vidya Vikram Yash Zoya"
).split()

# Cooking time range in minutes, per menu category
COOK_MINUTES = {
	"Starters": (8, 12),
	"Soups": (6, 9),
	"Main Course – Veg": (11, 16),
	"Main Course – Non-Veg": (13, 18),
	"Rice & Biryani": (10, 14),
	"Breads": (4, 7),
	"Desserts": (3, 5),
	"Beverages": (2, 4),
}


def _build_sandbox():
	"""Returns a RestaurantStore whose data lives in memory, isolated to this run."""

	class SandboxStore(RestaurantStore):
		uses_file_lock = False
		_memory = copy.deepcopy(DEFAULT_DATA)

		@classmethod
		def get_data(cls):
			return cls._memory

		@classmethod
		def save_data(cls, data):
			cls._memory = data

	for item in SandboxStore._memory["menu_items"]:
		recipe = RestaurantStore.DEFAULT_DISH_RECIPES.get(item["item_id"])
		if recipe:
			item["recipe_details"] = copy.deepcopy(recipe)
	return SandboxStore


class ServiceSimulator:
	"""Discrete-event simulation: a heap of (minute, callback) drives the store through one evening."""

	def __init__(self, scenario="friday"):
		self.key = scenario if scenario in SCENARIOS else "friday"
		self.config = SCENARIOS[self.key]
		self.rng = random.Random(self.config["seed"])
		self.store = _build_sandbox()
		self.data = self.store.get_data()
		self.now = 0.0
		self.heap = []
		self.tie = itertools.count()
		self.events = []
		self.waiting = []
		self.tickets = []
		self.free_cooks = self.config["cooks"]
		self.on_order = {}
		self.ticket_minutes = []
		self.menu = self.data["menu_items"]
		self.menu_index = {m["item_id"]: i for i, m in enumerate(self.menu)}
		self.inventory = {i["name"]: i for i in self.data["inventory"]}
		self.inventory_index = {i["name"]: n for n, i in enumerate(self.data["inventory"])}
		self.table_index = {t["table_no"]: i for i, t in enumerate(self.data["tables"])}

	# ------------------------------------------------------------------ engine
	def at(self, delay, callback, *args):
		heapq.heappush(self.heap, (self.now + max(0.0, delay), next(self.tie), callback, args))

	def log(self, kind, **details):
		self.events.append({"t": round(self.now, 2), "k": kind, **details})

	def run(self):
		self.open_kitchen()
		opening_stock = {name: item["quantity"] for name, item in self.inventory.items()}
		arrivals = sorted(
			min(LAST_SEATING, max(1.0, self.rng.gauss(self.config["peak"], self.config["spread"])))
			for _i in range(self.config["parties"])
		)
		for number, minute in enumerate(arrivals):
			self.at(minute, self.arrive, number)
		while self.heap:
			self.now, _tie, callback, args = heapq.heappop(self.heap)
			callback(*args)
		return self.build_result(opening_stock)

	# ------------------------------------------------------------------- stock
	def open_kitchen(self):
		"""Morning prep: move an opening par level from the warehouse to the kitchen."""
		for item in self.data["inventory"]:
			if item["unit"] != "pcs":
				self.store.transfer_warehouse_to_kitchen(
					item_code=item["item_code"], qty=round(item["warehouse_stock"] * 0.15, 2), staff_name="Opening prep"
				)

	def ensure_kitchen_stock(self, items):
		"""The store refuses to cook without kitchen stock, so staff move what a ticket needs first."""
		for name, needed in self.store.validate_order_ingredients(self.data, items).items():
			item = self.inventory[name]
			if item["kitchen_stock"] >= needed:
				continue
			shortfall = needed - item["kitchen_stock"]
			qty = round(min(item["warehouse_stock"], max(shortfall, item["reorder_level"] * 0.8)), 2)
			if qty < shortfall:
				qty = item["warehouse_stock"]
			self.store.transfer_warehouse_to_kitchen(item_code=item["item_code"], qty=qty, staff_name="Kitchen runner")
			self.log("transfer", i=self.inventory_index[name], q=qty)

	def reorder_if_low(self):
		for name, item in self.inventory.items():
			if item["quantity"] > item["reorder_level"] or name in self.on_order:
				continue
			supplier = next((s for s in self.data["suppliers"] if name in s.get("supplied_items", [])), None)
			if not supplier:
				continue
			qty = round(item["reorder_level"] * 4)
			po = self.store.create_purchase_order(
				supplier["supplier_id"], [{"item_name": name, "qty": qty}], notes="Auto-reorder at minimum level"
			)
			self.on_order[name] = po["po_number"]
			self.log("po", i=self.inventory_index[name], q=qty, left=item["quantity"], ref=po["po_number"])
			self.at(self.rng.uniform(14, 22), self.receive_delivery, name, qty)

	def receive_delivery(self, name, qty):
		po_number = self.on_order.pop(name)
		self.store.confirm_goods_receipt(po_number)
		self.log("delivery", i=self.inventory_index[name], q=qty, ref=po_number)

	# ------------------------------------------------------------------ guests
	def arrive(self, number):
		party = {
			"n": number,
			"name": self.rng.choice(GUEST_NAMES),
			"size": self.rng.choices((1, 2, 3, 4, 5, 6), (3, 34, 16, 28, 9, 10))[0],
			"since": self.now,
		}
		self.log("arrive", p=number, name=party["name"], size=party["size"])
		if not self.try_seat(party):
			self.waiting.append(party)
			self.log("wait", p=number)
			self.at(MAX_WAIT, self.give_up, party)

	def give_up(self, party):
		if party in self.waiting:
			self.waiting.remove(party)
			self.log("leave", p=party["n"], size=party["size"])

	def try_seat(self, party):
		free = [t for t in self.data["tables"] if t["status"] == "Available" and t["capacity"] >= party["size"]]
		if not free:
			return False
		snuggest = min(t["capacity"] for t in free)
		table = self.rng.choice([t for t in free if t["capacity"] == snuggest])
		self.store.seat_walk_in(table["table_no"], customer=party["name"], guests=party["size"])
		self.log("seat", p=party["n"], tb=self.table_index[table["table_no"]], g=party["size"], w=round(self.now - party["since"], 1))
		self.at(self.rng.uniform(3, 7), self.place_order, table, party)
		return True

	def choose_dishes(self, party, second_round=False):
		size, cart = party["size"], {}

		def add(categories, count):
			choices = [m for m in self.menu if m["category"] in categories and m.get("available", True)]
			for _i in range(count):
				dish = self.rng.choice(choices)["item_id"]
				cart[dish] = cart.get(dish, 0) + 1

		if second_round:
			add(["Desserts"], max(1, round(size * 0.6)))
			add(["Beverages"], round(size * 0.4))
		else:
			add(["Starters", "Soups"], max(1, round(size * 0.5)))
			add(["Main Course – Veg", "Main Course – Non-Veg"], max(1, round(size * 0.6)))
			add(["Rice & Biryani"], round(size * 0.35))
			add(["Breads"], max(1, round(size * 0.9)))
			add(["Beverages"], round(size * 0.7))
		return [{"item_id": dish, "qty": qty} for dish, qty in cart.items()]

	def in_stock(self, items):
		"""Drops dishes the store would reject because their ingredients have run out."""
		kept = []
		for item in items:
			needs = self.store.get_item_recipe_requirements(item["item_id"], ordered_qty=item["qty"], data=self.data)
			spare = all(
				self.inventory[i["inventory_item_name"]]["quantity"] > 3 * i.get("stock_deduct_qty", 0)
				for i in needs.get("ingredients", [])
				if needs.get("can_deduct_inventory") and i.get("is_mapped") and i.get("inventory_item_name") in self.inventory
			)
			if spare:
				kept.append(item)
		return kept or [{"item_id": "ITEM-012", "qty": 1}]

	# ------------------------------------------------------------------ orders
	def place_order(self, table, party):
		items = self.in_stock(self.choose_dishes(party))
		order = self.store.create_order(table["table_no"], customer=party["name"], items=items)
		via = "qr" if self.rng.random() < 0.7 else "pos"
		self.send_to_kitchen(table, party, order, order["batches"][0], via)

	def place_second_round(self, table, party, order):
		items = self.in_stock(self.choose_dishes(party, second_round=True))
		result = self.store.add_items_to_order(order_id=order["order_id"], items=items)
		self.send_to_kitchen(table, party, result["order"], result["new_batch"], "qr")

	def send_to_kitchen(self, table, party, order, batch, via):
		self.log(
			"order",
			tb=self.table_index[table["table_no"]],
			b="#" + batch["batch_id"].split("-", 2)[2],
			r=batch["round"],
			via=via,
			d=[[self.menu_index[i["item_id"]], i["qty"]] for i in batch["items"]],
			amt=sum(i["amount"] for i in batch["items"]),
		)
		self.tickets.append((table, party, order, batch, self.now))
		self.start_cooking()

	def start_cooking(self):
		while self.free_cooks and self.tickets:
			table, party, order, batch, ordered_at = self.tickets.pop(0)
			self.free_cooks -= 1
			self.ensure_kitchen_stock(batch["items"])
			already_used = len(order.get("consumed_ingredients", []))
			self.store.update_kitchen_status(batch["batch_id"], "Preparing")
			used = {}
			for entry in order.get("consumed_ingredients", [])[already_used:]:
				index = self.inventory_index[entry["ingredient"]]
				used[index] = round(used.get(index, 0) + entry["qty"], 3)
			self.log("cook", b="#" + batch["batch_id"].split("-", 2)[2], u=[[i, q] for i, q in used.items()])
			self.reorder_if_low()
			categories = [self.menu[self.menu_index[i["item_id"]]]["category"] for i in batch["items"]]
			slowest = max(self.rng.uniform(*COOK_MINUTES.get(c, (6, 10))) for c in categories)
			self.at(slowest + 0.4 * len(batch["items"]), self.finish_cooking, table, party, order, batch, ordered_at)

	def finish_cooking(self, table, party, order, batch, ordered_at):
		self.free_cooks += 1
		self.store.update_kitchen_status(batch["batch_id"], "Ready")
		self.ticket_minutes.append(self.now - ordered_at)
		self.log("ready", b="#" + batch["batch_id"].split("-", 2)[2], m=round(self.now - ordered_at, 1))
		self.at(self.rng.uniform(0.8, 2.2), self.serve, table, party, order, batch)
		self.start_cooking()

	def serve(self, table, party, order, batch):
		self.store.update_kitchen_status(batch["batch_id"], "Served")
		self.log("serve", tb=self.table_index[table["table_no"]], b="#" + batch["batch_id"].split("-", 2)[2])
		if batch["round"] == 1 and self.rng.random() < 0.5:
			self.at(self.rng.uniform(14, 22), self.place_second_round, table, party, order)
		else:
			meal = (18, 32) if batch["round"] == 1 else (8, 15)
			self.at(self.rng.uniform(*meal), self.bill, table, order)

	# ----------------------------------------------------------------- billing
	def bill(self, table, order):
		bill = self.store.generate_bill(order["order_id"])
		self.log("bill", tb=self.table_index[table["table_no"]], amt=bill["total"])
		self.at(self.rng.uniform(1.5, 4), self.pay, table, order)

	def pay(self, table, order):
		method = self.rng.choices(("UPI", "Card", "Cash"), (64, 24, 12))[0]
		reference = "" if method == "Cash" else f"SIM-{self.rng.randrange(10**8):08d}"
		result = self.store.process_payment(order["order_id"], payment_method=method, payment_reference=reference)
		self.log("pay", tb=self.table_index[table["table_no"]], amt=result["bill"]["total"], m=method)
		for party in list(self.waiting):
			if self.try_seat(party):
				self.waiting.remove(party)

	# ----------------------------------------------------------------- results
	def build_result(self, opening_stock):
		data = self.data
		paid = [b for b in data["bills"] if b["payment_status"] == "Paid"]
		revenue = round(sum(b["total"] for b in paid), 2)

		dishes, zones, methods = {}, {}, {}
		for bill in paid:
			zones[bill["area"]] = round(zones.get(bill["area"], 0) + bill["total"], 2)
			methods[bill["payment_method"]] = methods.get(bill["payment_method"], 0) + 1
			for item in bill["items"]:
				dishes[item["item_id"]] = dishes.get(item["item_id"], 0) + item["qty"]
		top = sorted(dishes.items(), key=lambda d: (-d[1], d[0]))[:5]
		seated = [e for e in self.events if e["k"] == "seat"]

		return {
			"version": REPLAY_VERSION,
			"scenario": self.key,
			"label": self.config["label"],
			"scenarios": [{"key": k, "label": v["label"]} for k, v in SCENARIOS.items()],
			"opening_minute": OPENING_MINUTE,
			"duration": round(self.now + 3, 1),
			"cooks": self.config["cooks"],
			"tables": [{"no": t["table_no"], "area": t["area"], "cap": t["capacity"]} for t in data["tables"]],
			"menu": [
				{"name": m["name"], "price": m["price"], "veg": bool(m.get("is_veg")), "img": m.get("image", "")}
				for m in self.menu
			],
			"stock": [
				{"name": n, "unit": i["unit"], "open": opening_stock[n], "low": i["reorder_level"], "close": i["quantity"]}
				for n, i in self.inventory.items()
			],
			"events": self.events,
			"summary": {
				"revenue": revenue,
				"bills": len(paid),
				"guests": sum(e["g"] for e in seated),
				"parties": len(seated),
				"walkouts": sum(1 for e in self.events if e["k"] == "leave"),
				"tickets": len(self.ticket_minutes),
				"avg_ticket": round(sum(self.ticket_minutes) / max(1, len(self.ticket_minutes)), 1),
				"avg_bill": round(revenue / max(1, len(paid))),
				"turns": round(len(seated) / len(data["tables"]), 1),
				"purchase_orders": sum(1 for e in self.events if e["k"] == "po"),
				"top_dishes": [{"i": self.menu_index[d], "qty": q} for d, q in top],
				"zones": zones,
				"methods": methods,
			},
		}


@frappe.whitelist(allow_guest=True, methods=["GET"], rate_limit=None)
def get_service_replay(scenario="friday"):
	"""
	Public timeline for /showcase. Only the preset scenarios exist and each result is cached,
	so anonymous traffic cannot trigger repeated simulations.
	"""
	key = scenario if scenario in SCENARIOS else "friday"
	cache_key = f"restrosphere_replay:{REPLAY_VERSION}:{key}"
	cached = frappe.cache.get_value(cache_key)
	if not cached:
		cached = ServiceSimulator(key).run()
		frappe.cache.set_value(cache_key, cached, expires_in_sec=24 * 60 * 60)
	return cached


@frappe.whitelist(methods=["GET"])
def get_live_floor():
	"""Live state of the real dining room for the showcase wall display. Staff only, no guest details."""
	if frappe.get_cached_value("User", frappe.session.user, "user_type") != "System User":
		frappe.throw(_("Only restaurant staff can open the live floor."), frappe.PermissionError)

	dashboard = RestaurantStore.get_dashboard_data()
	tables = [
		{
			"no": t["table_no"],
			"area": t.get("area"),
			"cap": t.get("capacity", 4),
			"guests": int(t.get("guests") or 0) if t.get("status") == "Occupied" else 0,
			"stage": (t.get("order_status") or "Awaiting Order") if t.get("status") == "Occupied" else "",
			"alert": bool(t.get("waiter_request") or t.get("bill_request")),
		}
		for t in RestaurantStore.get_data().get("tables", [])
		if t.get("area") != "Room Service" and not str(t.get("table_no", "")).startswith("Room ")
	]
	kpis = dashboard["kpis"]
	return {
		"tables": tables,
		"kpis": {k: kpis[k] for k in ("today_revenue", "total_orders", "active_orders", "pending_kitchen_orders", "paid_bills")},
		"tickets": [
			{"table": q["table"], "status": q["status"], "items": q["items"][:4]} for q in dashboard["kitchen_queue"][:8]
		],
	}
