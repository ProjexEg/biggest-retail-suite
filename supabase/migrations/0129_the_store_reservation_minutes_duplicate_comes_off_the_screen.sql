-- 0129: store.reservation_minutes comes off the settings screen.
-- The real control is inventory_policy.hold_mode ('timed' or 'until_closed') with hold_minutes, which create_store_order
-- already reads to set the reservation's expiry, and which the storefront settings page already edits. A second switch for
-- the same thing is worse than none: one of them would silently win.

delete from public.setting_definitions where key = 'store.reservation_minutes';
