// A stand-in for the shop's database, small enough to read.
//
// The tests are about who is let in, not about SQL: each statement the server sends is answered here by the table
// it names, and the ones the authorization paths never reach are left to throw. `queries` keeps every statement so
// a test can assert the branch filter is really in the pull, not only in the result.
import express from 'express';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';

type Row = Record<string, any>;

export class FakeDb {
  devices = new Map<string, Row>();
  enrolment = new Map<string, Row>();
  enrolmentTable = false;
  branches: Row[] = [];
  changeLog: Row[] = [];
  sales: Row[] = [];
  queries: Array<{ sql: string; params: any[] }> = [];

  pool = {
    query: async (sql: string, params: any[] = []) => this.query(sql, params),
    connect: async () => { throw new Error('connect() is not used by these routes'); },
    end: async () => undefined,
  } as any;

  async query(sql: string, params: any[] = []): Promise<{ rows: Row[] }> {
    const text = String(sql).replace(/\s+/g, ' ').trim();
    this.queries.push({ sql: text, params });

    if (/^create table if not exists public\.local_device_enrolment/.test(text)) {
      this.enrolmentTable = true;
      return { rows: [] };
    }
    if (/^select id, company_id, branch_id, token_hash, active from public\.sync_devices where id = \$1/.test(text)) {
      const row = this.devices.get(params[0]);
      return { rows: row ? [{ ...row }] : [] };
    }
    if (/^select token_hash, active from public\.sync_devices where id = \$1/.test(text)) {
      const row = this.devices.get(params[0]);
      return { rows: row ? [{ token_hash: row.token_hash, active: row.active }] : [] };
    }
    if (/^select id, company_id, active from public\.branches where id = \$1/.test(text)) {
      const row = this.branches.find((branch) => branch.id === params[0]);
      return { rows: row ? [{ ...row }] : [] };
    }
    if (/from public\.local_device_enrolment where device_id = \$1/.test(text)) {
      if (!this.enrolmentTable) { const error: any = new Error('relation does not exist'); error.code = '42P01'; throw error; }
      const row = this.enrolment.get(params[0]);
      return { rows: row ? [{ ...row }] : [] };
    }
    if (/^insert into public\.local_device_enrolment/.test(text)) {
      const existing = this.enrolment.get(params[0]);
      if (existing?.rejected_at) return { rows: [] };
      this.enrolment.set(params[0], {
        device_id: params[0], company_id: params[1], branch_id: params[2], token_hash: params[3],
        device_name: params[4] ?? existing?.device_name ?? null,
        requested_at: new Date().toISOString(), approved_at: null, approved_by: null, rejected_at: null,
      });
      return { rows: [] };
    }
    if (/^select device_id, company_id, branch_id, device_name, requested_at from public\.local_device_enrolment/.test(text)) {
      if (!this.enrolmentTable) { const error: any = new Error('relation does not exist'); error.code = '42P01'; throw error; }
      return { rows: [...this.enrolment.values()].filter((row) => !row.approved_at && !row.rejected_at) };
    }
    if (/^insert into public\.sync_devices/.test(text)) {
      const [id, company_id, branch_id, token_hash, , device_name] = params;
      const existing = this.devices.get(id) || {};
      this.devices.set(id, { ...existing, id, company_id, branch_id, token_hash, active: true, device_name: device_name ?? existing.device_name ?? null });
      return { rows: [] };
    }
    if (/^update public\.local_device_enrolment set approved_at/.test(text)) {
      const row = this.enrolment.get(params[0]);
      if (row) { row.approved_at = new Date().toISOString(); row.approved_by = params[1]; }
      return { rows: [] };
    }
    if (/^update public\.local_device_enrolment set rejected_at/.test(text)) {
      const row = this.enrolment.get(params[0]);
      if (row) row.rejected_at = new Date().toISOString();
      return { rows: [] };
    }
    if (/^update public\.sync_devices set active = false/.test(text)) {
      const row = this.devices.get(params[0]);
      if (row) row.active = false;
      return { rows: [] };
    }
    if (/^update public\.sync_devices set last_seen_at = now\(\)/.test(text)) return { rows: [] };
    if (/^update public\.sync_devices set last_cursor/.test(text)) return { rows: [] };
    if (/select public\.ingest_outbox_batch/.test(text)) return { rows: [{ result: { ingested: JSON.parse(params[0] || '[]').length } }] };
    if (/select public\.process_branch_outbox/.test(text)) return { rows: [{ result: { processed: 0 } }] };
    if (/from public\.outbox where id = any/.test(text)) return { rows: [] };
    if (/from public\.change_log where company_id = \$1 and seq > \$2/.test(text)) {
      // The filter lives in the statement. When it is there the rows are cut the way Postgres cuts them; when it
      // is missing (the old query) everything in the company comes back, which is what the test is watching for.
      const [companyId, cursor, branchId] = params;
      let rows = this.changeLog.filter((row) => row.company_id === companyId && Number(row.seq) > Number(cursor));
      const filtered = /payload->>'branch_id' = \$3/.test(text) && /entity = 'customers'/.test(text);
      if (filtered) {
        rows = rows.filter((row) => {
          if (!['branch_offline_quotas', 'cashboxes', 'customers'].includes(row.entity)) return true;
          if (row.entity === 'customers') return this.sales.some((sale) => sale.customer_id === row.entity_id && sale.branch_id === branchId);
          return row.payload?.branch_id === branchId;
        });
      }
      return { rows: rows.slice(0, 500).map((row) => ({ ...row })) };
    }
    throw new Error(`FakeDb has no answer for: ${text.slice(0, 160)}`);
  }
}

/** Serves one express app on a random loopback port and hands back its base URL. */
export async function serve(app: express.Express): Promise<{ url: string; close: () => Promise<void> }> {
  const server: Server = await new Promise((resolve) => {
    const listening = app.listen(0, '127.0.0.1', () => resolve(listening));
  });
  const address = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${address.port}`,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

export const json = (response: Response) => response.json() as Promise<any>;
