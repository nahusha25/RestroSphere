# RestroSphere

**A complete restaurant operating system for Frappe v16: from the QR code on the table to the GST bill.**

![A Friday night replayed in RestroSphere](docs/images/showcase.gif)

Open **`/showcase`** and watch a full evening of service in two minutes. The guests are simulated. Everything else is real: each seating, order, kitchen ticket, gram of stock, purchase order and payment runs through the same engine that runs the live restaurant. Drag the timeline to move through the night, or switch to a quiet Tuesday or a festival rush.

## What it does

| | |
|---|---|
| ![Guest menu on a phone](docs/images/guest-menu.jpg) | **Guests order from their table.** Scan the QR code, enter the table passcode, order, add another round, call a waiter or ask for the bill. No app and no login. |
| ![Kitchen display](docs/images/kitchen.jpg) | **The kitchen sees every round.** Tickets show live timers and turn yellow after 15 minutes, then red after 25. Each dish opens its exact ingredients. Starting a ticket deducts its recipe from kitchen stock, once. |
| ![Order screen](docs/images/pos.jpg) | **Orders take a few taps.** Dine-in, takeaway and delivery share one screen, with dish photos, notes and GST worked out as you go. |
| ![Floor plan](docs/images/floor.jpg) | **Staff run the floor visually.** Seat walk-ins, check in reservations, move tables and see what each party is waiting for. |
| ![Reports](docs/images/reports.jpg) | **The numbers reconcile.** GST bills, UPI, card and cash payments, revenue by area and by dish, wastage and purchasing. |

**Live floor:** staff also get a *Live floor* tab on `/showcase`, which shows the real dining room as it is right now. It works well on a wall screen.

![Closing report](docs/images/closing-report.jpg)

## How an order flows

```mermaid
flowchart LR
    A[Reservation or walk-in] --> B[Table seated<br/>passcode issued]
    B --> C[QR or POS order]
    C --> D[Kitchen display]
    D -->|start cooking| E[(Kitchen stock)]
    F[(Warehouse)] -->|transfer| E
    G[Purchase order] -->|goods receipt| F
    D -->|served| H[GST bill]
    H --> I[Payment]
    I --> J[Table free<br/>reports updated]
```

## Engineering notes

- **The showcase is a test of the engine.** [`service_replay.py`](restaurant_management/restaurant_management/services/service_replay.py) is a discrete-event simulator that drives the real `RestaurantStore` in an in-memory sandbox. Tests check that opening stock, minus what was cooked, plus deliveries, equals closing stock for every ingredient, and that payments add up to revenue.
- **Safe to make public.** The replay never reads or writes live data, only three preset evenings exist, and results are cached.
- **No front-end dependencies.** The isometric scene is plain Canvas 2D. Every frame is a function of the current minute, so the timeline scrubs both ways.
- **Guest ordering is guarded.** Each seating gets a new passcode, and repeated submissions return the original order instead of creating a duplicate.

## Routes

| Page | Route |
|---|---|
| Showcase and live floor | `/showcase` |
| Reserve a table | `/book` |
| Order from a table | `/order?table=T-03` |
| Dashboard | `/desk/restaurant-dashboard` |
| Floor and tables | `/desk/restaurant-floor-management` |
| Kitchen display | `/desk/restaurant-kitchen-display` |
| Orders | `/desk/restaurant-order-management` |
| Menu and recipes | `/desk/restaurant-menu-management` |
| Billing and payments | `/desk/restaurant-billing-payments` |
| Inventory and purchasing | `/desk/restaurant-inventory` |
| Customers | `/desk/restaurant-customers` |
| Reports | `/desk/restaurant-reports` |

## Install

Needs Frappe 16.66 or newer.

```bash
cd $PATH_TO_YOUR_BENCH
bench get-app https://github.com/nahusha25/RestroSphere.git --branch version-16
bench --site <your-site> install-app restaurant_management
```

Run the tests:

```bash
bench --site <your-site> set-config allow_tests true
bench --site <your-site> run-tests --app restaurant_management
```

## Current limits

Orders, tables, menu and stock are stored in one JSON file per site, which suits a demo or a single small outlet. Saves are locked, so staff working at the same moment do not overwrite each other, but move this data to Frappe DocTypes before heavy use. Reservations already use a DocType with table locking.

## Optional: hotel integration

RestroSphere runs on its own. If you also install **Stay & Dine** from the [`hotel-version-16`](https://github.com/nahusha25/RestroSphere/tree/hotel-version-16) branch, it adds a Rooms screen, room-service ordering and table bills that post to the guest's folio, a check-out guard for unpaid food, and room booking on `/customer-booking`. Its README has the [install steps](https://github.com/nahusha25/RestroSphere/tree/hotel-version-16#installation).

## License

RestroSphere is MIT licensed. Icons are from [Lucide](https://lucide.dev) (ISC). Stay & Dine has its own licence (AGPL-3.0).
