"""Online sign-up and booking: a full room type is refused politely, and a
phone number typed by a stranger never opens someone else's bookings."""

from unittest.mock import patch

import frappe
from frappe.tests import IntegrationTestCase
from frappe.utils import add_days, nowdate

from izensphere_stay_and_dine import api, cashier, dashboards, folio, no_show, public_api
from izensphere_stay_and_dine.izensphere_stay_and_dine.doctype.reservation.reservation import InventoryRefused
from izensphere_stay_and_dine.tests.audit_fixtures import ensure_user, make_property, make_reservation, make_room, make_room_type

PROP = "UT Safety Hotel"
PHONE = "9811100001"


class TestOnlineBookingSafety(IntegrationTestCase):
	def setUp(self):
		frappe.set_user("Administrator")
		make_property(PROP, no_show_charge="First Night", waive_no_show_fee_for_ota=1)
		self.rt = make_room_type(PROP, "STD")
		self.room = make_room(PROP, self.rt, "101")
		self.day = add_days(nowdate(), 20)
		# sign-up commits so the new account can log in; keep the test's own data out of the site
		self.enterContext(patch.object(frappe.db, "commit"))

	def tearDown(self):
		frappe.set_user("Administrator")
		frappe.db.rollback()

	def sign_up(self, email, phone=PHONE, name="Someone Else"):
		public_api.customer_register(name, email, frappe.generate_hash(length=12), phone)
		return email

	def desk_booking(self):
		return api.create_booking(
			property=PROP, room_type=self.rt, check_in_date=self.day, check_out_date=add_days(self.day, 1),
			guest_name="Real Guest", phone=PHONE, adults=1)

	def history(self, user):
		frappe.set_user(user)
		out = public_api.get_customer_booking_history()
		frappe.set_user("Administrator")
		return [b["reservation"] for b in out["bookings"]]

	def test_full_room_type_is_refused_not_crashed(self):
		self.desk_booking()
		with self.assertRaises(InventoryRefused):
			self.desk_booking()

	def test_signing_up_with_someone_elses_phone_shows_nothing(self):
		booking = self.desk_booking()
		frappe.db.set_value("Guest", booking["guest"], "email", "real@example.com")
		stranger = self.sign_up("ut.stranger@example.com")
		self.assertEqual(self.history(stranger), [])
		guest = frappe.db.get_value("Guest", booking["guest"], ["full_name", "email"], as_dict=True)
		self.assertEqual((guest.full_name, guest.email), ("Real Guest", "real@example.com"))

	def test_signing_up_with_someone_elses_email_shows_nothing(self):
		booking = self.desk_booking()
		frappe.db.set_value("Guest", booking["guest"], "email", "ut.owner@example.com")
		self.assertEqual(self.history(self.sign_up("ut.owner@example.com", phone="9811100002")), [])

	def test_online_booking_never_uses_another_accounts_guest(self):
		real = self.desk_booking()["guest"]
		me = self.sign_up("ut.me@example.com", name="My Self")
		mine = public_api._online_guest(me, "My Self", PHONE, me)
		self.assertNotEqual(mine, real)
		self.assertEqual(mine, public_api._online_guest(me, "My Self", PHONE, me))
		frappe.db.set_value("Guest", real, "blacklisted", 1)
		self.assertEqual(public_api._online_guest(me, "My Self", PHONE, me), real)

	def test_no_show_follows_the_hotel_setting(self):
		res = frappe.get_doc("Reservation", self.desk_booking()["reservation"])
		first_night = folio.policy_fee(res, "First Night")
		self.assertGreater(first_night, 0)
		pol = no_show.policy(PROP)
		self.assertEqual(pol.charge, "First Night")
		row = folio.apply_no_show(res, pol, no_show.fee_decision(res, pol), self.day)
		self.assertEqual(row["fee_amount"], first_night)
		frappe.db.set_value("Property", PROP, "no_show_charge", "None")
		self.assertEqual(no_show.policy(PROP).charge, "None")

	def test_no_show_follows_a_policy_the_hotel_wrote(self):
		res = frappe.get_doc("Reservation", self.desk_booking()["reservation"])
		stay = float(res.amount_before_tax)
		own = {"policy_code": "MINE", "no_show_fee_type": "One Night Tariff"}
		self.assertEqual(no_show._fee_terms("None", own), ("First Night", 0.0))
		for kind, amount, expected in (("Percentage", 50, stay / 2), ("Percentage", 0, stay), ("Fixed Fee", 750, 750)):
			basis, figure = no_show._fee_terms("None", {**own, "no_show_fee_type": kind, "no_show_fee_amount": amount})
			self.assertAlmostEqual(folio.policy_fee(res, basis, amount=figure), expected, places=2)

	def test_cash_out_needs_a_till_someone_opened(self):
		ensure_user("ut.safety.desk@test.local", ["Front Desk"])
		frappe.set_user("ut.safety.desk@test.local")
		with self.assertRaisesRegex(frappe.ValidationError, "NO_OPEN_SESSION"):
			cashier.require_open_session(PROP, till_only=True)

	def test_a_stale_room_flag_is_not_a_guest(self):
		frappe.db.set_value("Room", self.room, "occupancy_status", "Occupied")
		out = dashboards.property_dashboard(PROP)
		self.assertEqual(out["occupancy_now"]["occupied"], 0)
		self.assertEqual({k: len(v) for k, v in out["trend"].items()},
		                 {"arrivals": 8, "departures": 8, "in_house": 8, "revenue": 8})
		make_reservation(PROP, self.rt, nowdate(), add_days(nowdate(), 1), status="Checked In", room=self.room)
		out = dashboards.property_dashboard(PROP)
		self.assertEqual(out["occupancy_now"]["occupied"], 1)
		self.assertEqual((out["trend"]["arrivals"][-1], out["trend"]["in_house"][-1]), (1, 1))
