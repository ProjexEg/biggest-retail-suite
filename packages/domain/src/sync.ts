export type OutboxEvent={id:string;deviceId:string;branchId:string;kind:string;payload:unknown;createdAt:string;status:'pending'|'synced'|'failed'};
export function makeIdempotencyKey(e:OutboxEvent){return `${e.branchId}:${e.deviceId}:${e.id}`;}
export function nextBackoff(attempt:number){return Math.min(300_000,1000*Math.pow(2,Math.min(attempt,8)));}
