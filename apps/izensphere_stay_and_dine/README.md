# Izensphere Stay & Dine

A hotel system connected to [RestroSphere](https://github.com/nahusha25/RestroSphere), my restaurant platform. A guest can order food to the room and pay for it at checkout.

> **Based on Kamra PMS.** This is a modified version of [Kamra PMS](https://github.com/Kamra-PMS/kamra-pms), an open-source hotel system, changed by Nahusha R in 2026. It is not affiliated with or endorsed by the Kamra project.

![Hotel bill that includes a room-service order](https://nahushar.online/assets/projects/hotel-folio.webp)

## What comes from Kamra PMS

The hotel side: rooms, rates, reservations, front desk, housekeeping, guest bills, night audit, reports and the other hotel tools. Credit for these goes to the Kamra contributors.

## What I added

- **Room service to the kitchen:** an order from a room appears on RestroSphere's kitchen display.
- **Food on the hotel bill:** when the order is delivered, it is added to the guest's bill with GST.
- **One booking page:** guests can book a room, reserve a table or order in-room dining from one place.
- **Izensphere name and branding**

The connection code is in the RestroSphere repository, mainly in [`restaurant_store.py`](https://github.com/nahusha25/RestroSphere/blob/version-16/restaurant_management/restaurant_management/services/restaurant_store.py). This app holds the hotel side.

## A problem worth explaining: charging only once

If a delivery is confirmed twice, the guest must not pay twice. Before adding a charge, the system looks for that order number on the guest's bill and skips it if it is already there. It also refuses to add charges to a closed bill.

## Tech stack

- **Backend:** Python, Frappe Framework v16, MariaDB
- **Frontend:** React, TypeScript, Vite, Tailwind CSS

## Installation

Follow the steps in the [RestroSphere README](https://github.com/nahusha25/RestroSphere#installation), which installs both apps. The hotel app also needs the Frappe `payments` app.

## Licence and credit

Licensed under GNU AGPL v3, the same as Kamra PMS. The original copyright notices are kept in the source files. See [`license.txt`](license.txt).

"Kamra" and "Kamra PMS" are names of the Kamra project, and are used here only to give credit.

## Author of the changes

Nahusha R: [Portfolio](https://nahushar.online) | [LinkedIn](https://www.linkedin.com/in/nahushar)
