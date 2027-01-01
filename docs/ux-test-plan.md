# UX smoothness test plan

The **minimum** a customer (phone, after scanning the QR) and the owner (iPad) need for the
app to feel smooth. Each requirement has a pass/fail threshold and says how it is tested:
`CU-x` / `ST-x` = automated (`web/tests/ux/`), `M-x` = manual on real devices (checklist below).

Run: `npm run test:ux` (builds both apps, serves on ports 4317/4318).
Options: `PW_CHROMIUM_EXECUTABLE=/path/to/chrome`, `UX_EVIDENCE_DIR=<dir>` (screenshots +
`metrics.json`), `UX_SKIP_BUILD=1` (reuse `build/` and `build-demo/`).

**Test setup**
- Customer app: production build with a fake API host. Every Supabase call (menu, `get_order_status`,
  `create-order`, mock gateway) is answered by route mocks (`tests/ux/fixtures.ts`). No backend, no keys.
- Staff app: the demo build (in-memory data, about 120 ms latency per call).
- Chromium with device emulation (iPhone 13, 360×640 Android, iPad gen 7 portrait/landscape).
  Network and CPU are throttled through the Chrome DevTools Protocol. Safari/WebKit behaviour is covered by the manual checks.
- Network profiles (DevTools presets, CPU 4× slower for a mid-range phone):
  - Fast 4G: 165 ms latency, about 8 Mbit/s down.
  - Slow 4G: 563 ms latency, about 1.4 Mbit/s down.
  Mocked API responses skip CDP throttling, so each one gets 2 × RTT + 80 ms of extra delay.
- LCP and CLS come from `PerformanceObserver`. CLS here is the plain sum of shifts, which is stricter than the windowed score.
  Tap latency has two measures:
  - Time from tap to visible change, measured in the page with rAF.
  - Event Timing (input → next paint).
- `test.fixme` marks a requirement whose test is written but needs the customer app (feat/customer-app).
  Remove `.fixme` when the app lands. The tests use en.ts strings and roles, not testids.

## 1. Minimum requirements

### Speed
| ID | Requirement | Pass if | How |
|---|---|---|---|
| CU-1 | First load after QR scan | Fast 4G: LCP ≤ 2.5 s **and** menu items visible ≤ 3.0 s. Slow 4G: LCP ≤ 4.0 s, menu ≤ 5.0 s | auto, cold cache |
| CU-2 | Download budget for the menu page | JS ≤ 100 KB gz, CSS ≤ 20 KB gz, ≤ 25 requests, **no supabase-js** on customer pages | auto |
| CU-1/ST-1 | No layout shift | CLS ≤ 0.1 (menu, status, board) | auto |
| ST-2 | Tap response | Visible change ≤ 100 ms after a tap at 4× CPU; input→paint (Event Timing) ≤ 200 ms | auto (staff); customer item/cart taps in M-C3 |
| CU-3 | Status updates reach the phone | Shown ≤ 6 s after the server changes; polling stops at collected/expired/cancelled | auto |
| CU-4 | Back from the TNG/bank app | Status refreshed ≤ 1 s after the page is visible again | auto (fixme), M-C5 |
| ST-1 | iPad cold start | Login LCP ≤ 2.5 s (Fast 4G); board ≤ 1.5 s after "Sign in" | auto |
| ST-13 | iPad reload | Still signed in; board back ≤ 1.5 s | auto |

### Effort
| ID | Requirement | Pass if | How |
|---|---|---|---|
| CU-9 | 1 drink (iced latte), menu → payment page | ≤ 6 taps (typing the name not counted) | auto (fixme), M-C2 |
| CU-10 | 3 items (2 drinks + pastry) | ≤ 10 taps; total and "Pay RM …" visible without scrolling at 360×640 | auto (fixme), M-C2 |
| — | Scan → paid on a real phone | 1 drink ≤ 60 s, including the TNG app | M-C2 |
| CU-12 | No dead ends; Back works | Cart survives refresh and Back; Back from status never reopens payment; every error has a next step | auto (fixme), M-C4 |
| CU-17 | No zoom on focus / zoom allowed | Inputs ≥ 16 px; viewport has no `maximum-scale` / `user-scalable=no` | auto |
| M-C3 | Keyboard never covers the focused field or the Pay button | Field visible while typing (iOS + Android) | manual |
| ST-4 | iPad: 3-item cash order | ≤ 9 taps (1 category tap allowed) | auto; human ≤ 20 s in M-S1 |

### Clarity
| ID | Requirement | Pass if | How |
|---|---|---|---|
| CU-5 | Every order state explains itself | awaiting payment, expired ("not charged"), cancelled ("speak to us"), unknown link: each says what happened and what to do | auto |
| CU-6 | Menu fails to load | Message plus "Try again", which recovers | auto |
| CU-7 | Online ordering paused | Said before choosing anything; no path to payment | auto + fixme (CU-7b) |
| CU-7b | Sold out | Visible and cannot be added | auto (fixme) |
| CU-8 | Network lost on status page | Message ≤ 15 s; recovers by itself | auto (fixme) |
| CU-13 | Missing pickup name | Says what to do, focuses the field, sends nothing | auto (fixme) |
| CU-14 | Payment failed | Clear message plus one-tap retry, cart kept | auto (fixme) |
| CU-10 | Prices and totals | Line prices and total visible before "Pay"; Pay button shows the amount | auto (fixme) |

### Robustness
| ID | Requirement | Pass if | How |
|---|---|---|---|
| CU-11, CU-16, ST-3, ST-3b | Double tap | One order or payment per double tap; on the board, a double tap never acts on the **next** card | auto |
| CU-8, ST-6 | Slow / offline network | Offline state shown ≤ 1 s (staff) / ≤ 15 s (customer); recovers by itself when back online | auto |
| CU-4 | Returning from the payment app | See Speed | auto (fixme), M-C5 |
| CU-19, ST-12 | Rotation | No sideways scroll; half-entered ticket and fields kept | auto |
| CU-17 | Small screen 360×640 | No sideways scroll; primary action reachable | auto (android-360 project) |
| CU-18, ST-11 | Large text (200 %) | No sideways scroll; actions reachable | auto (viewport halved = 200 % page zoom), M-C6 |
| CU-19, ST-10 | Reduced motion | No running animations when `prefers-reduced-motion: reduce` | auto |

### Accessibility basics
| ID | Requirement | Pass if | How |
|---|---|---|---|
| CU-17, ST-8 | Contrast | WCAG AA: 4.5:1 text, 3:1 for ≥ 24 px. Applies to sold-out and dimmed rows (they still need to be read) | auto |
| CU-17, ST-9 | Touch targets | Phone ≥ 44 × 44 px; iPad ≥ 48 × 48 px (all buttons, links, inputs, labels) | auto |
| M-C7 | Labels | Every input has a visible label; VoiceOver reads item, price and options | manual |
| ST-14 | Focus | Focus is never dropped to `<body>` after an action | auto |
| CU-15, ST-14 | Screen-reader announcements | Cart count changes, status changes and staff toasts are announced | auto |

### Staff iPad
| ID | Requirement | Pass if | How |
|---|---|---|---|
| ST-4, M-S1 | 3-item cash order | ≤ 9 taps; ≤ 20 s for the owner | auto + manual |
| ST-2, ST-3 | One-tap advance | 1 tap, feedback ≤ 100 ms, double tap safe | auto |
| ST-5 | Undo | 1 tap, offered ≥ 4.5 s, restores the order; each recently advanced order keeps its own undo | auto |
| ST-6, M-S3 | Reconnect | Banner ≤ 1 s after a drop; missed orders shown ≤ 2 s after reconnect; banner clears ≤ 5 s after the device is back online | auto + manual |
| ST-7, M-S2 | Readable at arm's length (~60 cm) | Order no ≥ 24 px; name, items and buttons ≥ 16 px; nothing < 13 px | auto + manual |

## 2. Results (staff demo build, Chromium, iPad portrait + landscape, 9 Dec 2026)

All 15 staff checks (ST-1 … ST-14, ST-3b) pass in both orientations after the fixes in section 3.

| Requirement | Measured |
|---|---|
| ST-1 cold start | login LCP 1.8–2.3 s; board 0.46–0.76 s after Sign in; CLS 0.058 (was 0.22 in portrait some runs) |
| ST-2 tap response | visible change 13–40 ms; input→paint 40–104 ms. Opening "New cash order" ~40 ms (was 74–156 ms) |
| ST-3 / ST-3b double tap | one order per double tap on Start preparing, Mark paid, Create order. Double tap on the sheet's × does not hit Sign out / Start shift |
| ST-4 3-item cash order | 9 taps (1 category tap) |
| ST-5 undo | toast Undo at 4.5 s; each recently advanced order keeps "Undo · back to …" on its card for 50 s |
| ST-6 reconnect | banner 13–75 ms; catch-up 0.6 s; banner clears after the device is back online |
| ST-7 font sizes | order no 26 px, name 18, items 16, buttons 17; nothing under 13 px on any staff screen |
| ST-8 contrast | AA on board, cash sheet, menu page |
| ST-9 … ST-14 | targets ≥ 48 px, reduced motion, 200 % zoom, rotation, reload 1.05 s, focus moves to the next card |

Customer (placeholder screens, fixture API) passing now:
- CU-1: Fast 4G LCP 1.1–1.3 s, menu 1.6–1.8 s; Slow 4G LCP 3.3 s, menu 4.5 s.
- CU-2: JS 47.6 KB gz, CSS 1.5 KB, **25 requests, at the limit**.
- After the warm redesign (feat/redesign-customer): CU-1 Fast 4G LCP 1.3–2.0 s; Slow 4G LCP
  3.4–3.5 s, menu 3.3–3.5 s (the menu fetch now starts when the app boots, not in the page's
  onMount). CU-2: JS 67.5 KB gz, CSS 7.5 KB gz, 24–25 requests including the 3 self-hosted
  font files (Zen Kaku Gothic New 500/700 + Noto Sans variable, Latin subsets, ~55 KB, swap);
  the favicon is inlined to stay inside the budget. CU-3, CU-5, CU-18 and CU-19 pass now
  (the status page has one polite live region).
- CU-3: 3.8 s. Also CU-5, CU-6, CU-7, CU-16, CU-17 (status, mock pay), CU-18 to CU-20.

Waiting for the customer app (`fixme`): CU-4, CU-7b, CU-8 to CU-15, and CU-17 menu.
CU-17 menu is fixme because the placeholder dims sold-out rows with `opacity: .45` (2.3:1). The new menu must not do this.

## 3. Issues found and fixed (staff)

| # | Issue | Fix | Commit |
|---|---|---|---|
| 1 | Double tap advanced the next card that slid under the finger | `staff.acceptTap()`: a second tap within 600 ms / 80 px of a board action is ignored (advance, Mark paid, Cancel + dialog, New cash order, Create, sheet ×, Sign out). Keyboard never blocked | 5ae84e3 |
| 2 | "Reconnecting…" stuck after the device came back online | On `online`: connecting → refetch → subscription's last status | 0b85050 |
| 3 | Opening "New cash order" slow on slow CPUs | Sheet content stays mounted once the menu is loaded | 5ae84e3 |
| 4 | Undo only for the last action | Per-card undo for 50 s (server: 60 s) plus the toast | 5ae84e3 |
| 5 | 11–12 px labels | ≥ 13 px on staff screens | 4439340 |
| 6 | Sold-out rows below AA (Menu page) | Muted colour, no opacity | 4439340 |
| 7 | Focus lost after advancing | Next card's action, else the tab | 5ae84e3 |
| 8 | Quantity badge over the tile name | Name padding | 71eb648 |
| 9 | `build:demo` failed on a clean checkout | Pass the demo mode to SvelteKit's analyse worker | 5ad4739 |
| 10 | Portrait nav stretched to 269 px while the board loads, then jumps (CLS 0.15) | `grid-template-rows: auto 1fr` | 71eb648 |

Still to check on real hardware:
- Realtime rejoin after a long outage, against Supabase (M-S3). The demo adapter keeps working while the browser is offline, so a tap made offline cannot fail there.
- The tap guard's 600 ms window with the owner's real rhythm (M-S4).

## 4. Real-device trial day checklist

Devices: iPhone (Safari), mid-range Android (Chrome), the truck's iPad on the phone hotspot.
Mock or sandbox payments only. Write each time down; a run fails if any box is unticked.

**Customer phones (each phone, cold: clear site data first)**
- [ ] M-C1 Scan the printed QR on the truck under daylight: camera opens the menu ≤ 3 s on 4G. Brand and items visible, nothing jumps.
- [ ] M-C2 Stopwatch, iced latte: scan → paid ≤ 60 s, ≤ 6 taps. 3-item order ≤ 10 taps.
- [ ] M-C3 Type the pickup name: the keyboard does not hide the field or Pay. No zoom on focus. Taps feel instant.
- [ ] M-C4 Back at every step (menu ↔ item ↔ cart ↔ pay ↔ status): no dead end, cart kept. Pull-to-refresh on the cart keeps it.
- [ ] M-C5 Pay in the TNG app (and DuitNow: save the QR, open it from the photos in a bank app), switch back: status shows "Received" ≤ 2 s. Repeat with the browser killed during payment: the status link still works.
- [ ] M-C6 Text size at max (iOS Larger Text, Android font 200 %, Safari aA 200 %): readable, nothing cut off.
- [ ] M-C7 VoiceOver / TalkBack: items, prices, options, cart total and status changes are read out. Every field has a label.
- [ ] M-C8 Airplane mode on the status page for 30 s, then off: you are told; it recovers by itself.
- [ ] M-C9 Rotate the phone on menu and cart: nothing lost.
- [ ] M-C10 In sunlight: prices, "Sold out" and the order number are readable.

**iPad (truck's iPad on the phone hotspot, at the order window)**
- [ ] M-S1 Owner enters 3 walk-up cash orders: each ≤ 20 s and ≤ 9 taps, without help.
- [ ] M-S2 From 60 cm away: order number, name, items and Unpaid/Paid are readable.
- [ ] M-S3 Turn the hotspot off 10 s, then on. Then off 2 min while a phone pays, then on.
  - [ ] Banner appears ≤ 1 s.
  - [ ] Banner clears ≤ 5 s after reconnect.
  - [ ] The order paid meanwhile appears ≤ 5 s, with the chime.
  - [ ] A status tap made offline is not lost silently.
- [ ] M-S4 Hurried double tap on "Start preparing" / "Mark ready": only that order moves.
- [ ] M-S5 Undo within 5 s restores the order. The customer's phone follows ≤ 6 s.
- [ ] M-S6 Lock and unlock the iPad, then switch apps: board refreshes. Screen stays awake after "Start shift"; chime is audible over the truck noise.
- [ ] M-S7 Rotate the iPad with the cash sheet open: ticket kept.
- [ ] M-S8 Safari edge swipe (back) with the cash sheet open: note what is lost. Expected: nothing, or a confirm.
