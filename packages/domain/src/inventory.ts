export type StockMovement={id:string;variantId:string;locationId:string;quantityDelta:number;kind:'intake'|'sale'|'return'|'transfer_out'|'transfer_in'|'adjustment'|'reservation_release';createdAt:string;referenceId?:string};
export function calculateAvailable(onHand:number,reserved:number,safetyStock=0){return Math.max(0,onHand-reserved-safetyStock);}
export function sumLedger(movements:StockMovement[],variantId:string,locationId:string){return movements.filter(m=>m.variantId===variantId&&m.locationId===locationId).reduce((n,m)=>n+m.quantityDelta,0);}
export function assertOfflineQuota(sold:number,quota:number){if(sold>quota)throw new Error('Offline sale quota exceeded. Connect to refresh branch allocation.');}
