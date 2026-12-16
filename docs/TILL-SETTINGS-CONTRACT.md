# The till-side settings: keys, types, defaults, and who enforces what

Three settings govern behaviour at the till, and the till is the only place that can enforce them: the cloud never sees
a discount figure, the phone is displayed on the till's screen, and the till prints its own paper. This page is the
contract for the till's settings mirror. It is written so the till can read these keys and own the enforcement, with no
second copy of the rule anywhere else.

## How a setting is stored and read

- `setting_definitions` holds one row per key: `key`, `label`, `value_type` (`boolean` / `number` / `text`), `min_value`,
  `max_value`, `default_value`.
- `settings_versions` holds the value history; the current value is the highest `version` for that company and key.
- `get_setting(key)` returns the current value, or the definition's default when no version exists — as `jsonb`.
- A key that is absent from both means the till must use the default written below and must not fail.

## The three keys

| Key | Type | Range | Default | What it means |
|---|---|---|---|---|
| `customers.cashier_sees_full_phone` | boolean | — | `false` | When false, a cashier sees the customer's phone masked (last four digits only, e.g. `·····1234`). When true, the full number. Managers and the office are not affected. |
| `pos.max_discount_percent` | number | 0 – 100 | `10` | The largest discount, as a percentage of the line or invoice total, that a till sale may carry. Above it the sale is refused at the till, before it is committed. `0` means no discount at all; the till should treat an absent key as 10. |
| `returns.max_reprints` | number | 0 – 20 | `3` | How many times one invoice may be printed at the till. `0` means no cap. Counted per invoice, on the till's own record of its own prints. |

The live values today, read from the database: `customers.cashier_sees_full_phone` false, `pos.max_discount_percent` 11,
`returns.max_reprints` 4.

## What each side owns

- **The till enforces all three.** It is the only place with the discount figure, the cashier's screen and its own
  printer.
- **The cloud does not duplicate them.** There is no cloud-side check of a discount cap and no cloud-side phone masking;
  the cloud records what happened. If a rule needs to be seen by the office, it should be a conflict record rather than
  a second refusal, so the two sides cannot disagree about whether a sale was allowed.
- **The console has its own print counter**, `sale_prints` with `record_sale_print`, because the office also prints
  invoices from the console. That counter is about the office's paper, not the till's; the two are separate on purpose.

## How the till should read them

1. Mirror `setting_definitions` and `settings_versions` with the rest of the configuration it already mirrors, so a
   changed value reaches the till on its next sync.
2. Read the current value with the definition's default as the fallback, and keep working if the key is missing.
3. Re-read on sync, not only at boot: a discount cap changed at 10am must apply to the 10:05 sale.
4. Log the refusal in the till's own words, with the key and the limit in the message, so a cashier knows which rule
   stopped the sale and what the limit is.
