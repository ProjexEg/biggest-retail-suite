# Rules the branch program must never break

These are requirements, not descriptions of how the code happens to work today. A change that breaks
one of them is a bug even if every test passes.

## The warehouse is invisible to a branch

A branch may know what other **branches** hold. It must never learn what the main warehouse holds, in
any screen, any list, any dialog, any export, or any API response this program returns.

- The availability list shows other branches only. The warehouse is filtered out in three places on
  purpose: the database function (`branch_availability`, migration 0044), the server boundary
  (`/v1/cloud/availability` strips any `main_warehouse` row), and the till's own option builder.
- Requesting from the warehouse is blind: the request carries the item and the quantity the branch
  wants, nothing else, and goes through `request_from_warehouse`, which picks the warehouse itself and
  returns no stock numbers.
- No export this program produces may contain a warehouse quantity. Exports of transfers may name the
  warehouse as a sender, because the branch asked it, but never its stock.

## A queued request is never dropped

A request the branch accepted offline stays queued until the server answers. Only a 4xx rule refusal
from the server rejects it; a plain `fetch failed`, a timeout or a 5xx means still offline.

## The branch's numbers are the website's numbers

Every screen reads the same rows the website shows for the same account. If a screen stops at a row
limit the website does not have, that is a parity bug.
