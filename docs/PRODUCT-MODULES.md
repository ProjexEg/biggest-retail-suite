# Product modules and feature flags

Core: POS, customers, models/variants, SKU/QR/Code128, stock ledger, stock intake (not purchasing), transfers, returns/exchanges, cashboxes, shifts, attendance, audit, invoices, offline sync, online orders.

Feature flags (admin-controlled): `coupons`, `automatic_promotions`, `gift_cards`, `loyalty`, `customer_wallet`, `price_lists`, `suspended_sales`, `customer_display`, `credit_sales`, `whatsapp_notifications`, `multi_language`, `online_store_stock_mode`, `eta_connector`, `meta_pixel`, `advanced_reports`.

Each flag has `enabled`, `scope`, `updated_by`, `updated_at`, `config_version`. Sensitive flags require an online one-time grant. The API must enforce flags; hiding a menu is not authorization.
