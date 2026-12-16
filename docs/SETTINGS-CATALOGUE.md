# The settings catalogue

Every setting lives in `setting_definitions` (key, label, value_type, min/max, default) and its value in
`settings_versions` (versioned, one row per change). `get_setting(key)` returns the current value or the default.
`set_setting(key, value, grant)` writes a new version.

For a long time every key here was decoration: defined, displayed, written, and read by nothing. The `get_setting`
function had no callers at all. The column **Read by** is the point of this page — a setting with nothing in that column
is a switch that changes nothing, and should be removed rather than left on a screen.

A key whose consumer is the till says "carried to the till": the cloud stores it, carries the value and the definition
to every branch on the change feed (0130), and the counter is where it is enforced. That is a real consumer, one step
away from this repository; it is not the same as wired, and the difference is worth keeping visible.

| Key | Type | Default | Read by | State |
|---|---|---|---|---|
| `stock.low_threshold` | number | 3 | `admin_overview_stats` — the dashboard's low-stock count (rows with on_hand between 1 and threshold−1) | wired |
| `returns.window_days` | number | 14 | `post_sale_return` — a return older than the window is refused (`RETURN_WINDOW_EXPIRED`) | wired |
| `pos.offline_max_quantity` | number | 5 | `provision_branch_offline_quota` — a per-item offline quota above the limit is refused (`OFFLINE_LIMIT_EXCEEDED`) | wired |
| `attendance.warning_threshold` | number | −4 | `admin_attendance_report` — the `warning` column | wired |
| `attendance.report_threshold` | number | −8 | `admin_attendance_report` — the `escalate` column | wired |
| `attendance.accumulation` | text (`monthly` / `cumulative`) | monthly | `admin_attendance_report` — whether the report counts the month or the running total (0127) | wired |
| `customers.cashier_sees_full_phone` | boolean | false | the till, through the change feed (0130): the cloud carries the value and the definition, the counter masks or shows the phone | carried to the till |
| `pos.max_discount_percent` | number | 10 | the till, through the change feed (0130): the discount is taken at the counter, the cloud records the sale after it happened | carried to the till |
| `returns.max_reprints` | number | 3 | `record_sale_print` — a print beyond the cap is refused (`allowed = false`), against the per-invoice counter in `sale_prints` (0128) | wired |
| `store.reservation_minutes` | — | — | removed in 0129 — it was a second switch for the hold `inventory_policy.hold_mode` already owns | removed |

Removed: `attendance.auto_payroll_deduction`. It toggled a payroll deduction, and this system has no payroll; a switch
for something that does not exist is worse than no switch.

## How each wired setting was proved

The rule applied to every one: change the value and watch the behaviour change, then put the value back.

- `stock.low_threshold` — at 4 (the owner's stored value) the dashboard read 96 low rows; at 10, 225; at 3, 64; back to
  4, 96 again.
- `returns.window_days` — a sale dated 40 days back was refused with `RETURN_WINDOW_EXPIRED`; a sale from today passed.
- `pos.offline_max_quantity` — with the limit at 6, a quota of 10 for an item holding 14 units was refused
  (`OFFLINE_LIMIT_EXCEEDED`), a quota of 6 was accepted; with the limit raised to 12, the quota of 10 was accepted.
- `attendance.warning_threshold` / `report_threshold` — carried into the attendance report as `warning` and `escalate`
  per employee, so the screen colours a row instead of guessing a number.

## Adding a setting

1. Insert its definition (with a default that is safe if nothing reads it yet).
2. Write the code that reads it **in the same change** — otherwise it is decoration from the day it is added.
3. Prove it by changing the value and watching the behaviour, and say in the pull request which value you used and what
   you put back.
