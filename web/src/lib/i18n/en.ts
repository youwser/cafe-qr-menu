/**
 * English dictionary — the source of truth for message keys.
 * Add zh.ts / ms.ts later as `Partial<Messages>`; missing keys fall back to English.
 * Placeholders use {name} syntax.
 */
export const en = {
  // common
  'app.takeaway': 'Takeaway only',
  'app.notConfigured': 'Backend not configured. Copy web/.env.example to web/.env.local.',
  'app.loading': 'Loading…',
  'app.retry': 'Try again',
  'app.back': 'Back',
  'app.close': 'Close',

  // menu
  'menu.title': 'Menu',
  'menu.search': 'Search menu',
  'menu.soldOut': 'Sold out',
  'menu.loadError': 'Could not load the menu. Check your connection and try again.',
  'menu.paused': 'Online ordering is paused right now. Please order at the truck.',
  'menu.footer': 'Tap an item to choose hot or iced, size, sugar and extras.',
  'menu.viewOrder': 'View order',

  'cat.coffee': 'Coffee',
  'cat.noncoffee': 'Non-coffee',
  'cat.tea': 'Tea',
  'cat.special': 'Specials & Seasonal',
  'cat.pastry': 'Pastry & Snacks',
  'cat.addon': 'Add-ons',

  // options
  'opt.temp': 'Temperature',
  'opt.hot': 'Hot',
  'opt.iced': 'Iced',
  'opt.size': 'Size',
  'opt.regular': 'Regular',
  'opt.large': 'Large',
  'opt.sugar': 'Sugar',
  'opt.sugar100': 'Normal',
  'opt.sugar50': 'Less',
  'opt.sugar0': 'None',
  'opt.extras': 'Extras',
  'opt.extra_shot': 'Extra shot',
  'opt.oat_milk': 'Oat milk',
  'opt.vanilla': 'Vanilla',
  'opt.hazelnut': 'Hazelnut',
  'opt.servedIced': 'Served iced only.',
  'opt.notes': 'Notes',
  'opt.notesPlaceholder': 'e.g. Less ice',
  'opt.qty': 'Quantity',
  'opt.add': 'Add · {price}',

  // cart
  'cart.title': 'Your order',
  'cart.empty': 'Your order is empty',
  'cart.items.one': '1 item',
  'cart.items.other': '{n} items',
  'cart.pickupName': 'Name for pickup',
  'cart.required': 'Required',
  'cart.nameError': 'Please enter a name so we can call you.',
  'cart.baristaNote': 'Notes for the barista',
  'cart.payment': 'Payment',
  'cart.tng': "Touch 'n Go eWallet",
  'cart.fpx': 'FPX Online Banking',
  'cart.total': 'Total',
  'cart.pay': 'Pay {price}',
  'cart.placeholder': 'Cart, pickup name, barista note and payment method go here.',

  // order status
  'order.number': 'Your order number',
  'order.for': 'For {name}',
  'order.notFound': 'We could not find this order. Check the link.',
  'order.items': 'Your items',
  'order.paidVia': 'Paid · {method}',
  'order.refreshing': 'Updates every few seconds.',
  'status.awaiting_payment': 'Waiting for payment',
  'status.received': 'Received',
  'status.preparing': 'Preparing',
  'status.ready': 'Ready',
  'status.collected': 'Collected',
  'status.expired': 'Payment window expired',
  'status.cancelled': 'Cancelled',
  'statusMsg.awaiting_payment': 'Waiting for the payment confirmation.',
  'statusMsg.received': 'We have your order and will start it shortly.',
  'statusMsg.preparing': 'Your order is being made.',
  'statusMsg.ready': 'Ready! Please collect at the truck.',
  'statusMsg.collected': 'Collected. Enjoy, and thank you.',
  'statusMsg.expired': 'This order was not paid in time. You have not been charged.',
  'statusMsg.cancelled': 'This order was cancelled. Please speak to us at the truck.',
  'method.tng': "Touch 'n Go eWallet",
  'method.fpx': 'FPX',
  'method.cash': 'Cash',

  // mock gateway
  'mock.title': 'Mock payment',
  'mock.note': 'Development only. No real payment is made.',
  'mock.pay': 'Simulate successful payment',
  'mock.fail': 'Simulate failed payment',
  'mock.badLink': 'This payment link is not valid.',

  // staff
  'staff.title': 'Staff',
  'staff.signIn': 'Sign in',
  'staff.signOut': 'Sign out',
  'staff.email': 'Email',
  'staff.password': 'Password',
  'staff.signInError': 'Sign-in failed. Check your email and password.',
  'staff.notOwner': 'This account is not allowed to manage orders.',
  'staff.orders': 'Orders',
  'staff.stats': 'Sales',
  'staff.menu': 'Menu',
  'staff.col.new': 'New',
  'staff.col.preparing': 'Preparing',
  'staff.col.ready': 'Ready',
  'staff.col.done': 'Done',
  'staff.pauseOnline': 'Pause online orders',
  'staff.manualCash': 'Manual order (cash)',
  'staff.exportCsv': 'Export CSV',
  'staff.boardPlaceholder': 'Order board (live via Supabase Realtime) goes here.',
  'staff.statsPlaceholder': "Today's sales, best sellers and CSV export go here.",
  'staff.menuPlaceholder': 'Sold-out toggles per item go here.'
} as const;

export type MessageKey = keyof typeof en;
export type Messages = Record<MessageKey, string>;
