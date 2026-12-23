// Branch scoping for the console screens that read a company-wide table.
//
// `customers` carries no branch: a customer belongs to the company and is shared by every branch that serves them.
// A branch account still may not read the whole book - the office's customers from every governorate are not its
// business - so the branch's own customers are the ones it actually sold to, read from `sales.branch_id`.
// The list is resolved here and handed to the table as an `id in (…)` condition; the durable fix is a policy or a
// view on the server, and this keeps the screen honest until that lands.

export type BaseFilter = [string, 'eq' | 'neq' | 'is' | 'gte' | 'lte' | 'in' | 'or', unknown];

/** No row can carry this id, so an empty scope answers «nothing» instead of an invalid `in ()` request. */
const NO_ROW = '00000000-0000-0000-0000-000000000000';

/**
 * The ids of the customers this branch served. Reads the branch's sales newest first and collects their customers;
 * `limit` bounds the read so a busy branch cannot turn one page open into an unbounded download.
 */
export async function fetchBranchCustomerIds(
  db: any,
  companyId: string,
  branchId: string,
  maxSales = 20000,
): Promise<string[]> {
  const ids = new Set<string>();
  const page = 1000;
  for (let from = 0; from < maxSales; from += page) {
    const { data, error } = await db.from('sales')
      .select('customer_id')
      .eq('company_id', companyId)
      .eq('branch_id', branchId)
      .not('customer_id', 'is', null)
      .order('occurred_at', { ascending: false })
      .range(from, from + page - 1);
    if (error) throw error;
    const rows = data || [];
    for (const row of rows) if (row?.customer_id) ids.add(String(row.customer_id));
    if (rows.length < page) break;
  }
  return [...ids];
}

/** The customer table's fixed conditions for a branch: its own customers only. */
export function branchCustomerBase(companyId: string, customerIds: string[]): BaseFilter[] {
  const base: BaseFilter[] = [['company_id', 'eq', companyId], ['merged_into', 'is', null]];
  base.push(customerIds.length ? ['id', 'in', customerIds] : ['id', 'eq', NO_ROW]);
  return base;
}

/** A transfer belongs to a branch when it leaves that branch's location or arrives at it. */
export function locationScopeFilter(locationId: string): string {
  return `from_location.eq.${locationId},to_location.eq.${locationId}`;
}
