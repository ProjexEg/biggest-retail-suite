export type Grant={id:string;permission:string;scope:string;status:'pending'|'approved'|'used'|'expired'|'rejected';remainingUses:number;expiresAt:string;};
export function canUseGrant(g:Grant,now=new Date()){return g.status==='approved'&&g.remainingUses>0&&new Date(g.expiresAt)>now;}
export function consumeGrant(g:Grant,now=new Date()):Grant{if(!canUseGrant(g,now))throw new Error('A valid one-time super-admin grant is required');const remainingUses=g.remainingUses-1;return {...g,remainingUses,status:remainingUses===0?'used':'approved'};}
