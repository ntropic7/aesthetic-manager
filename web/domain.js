/** Pure domain rules. UI and backend should ultimately share these contracts. */
export const asMins = text => {
  if (!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(String(text))) return NaN;
  const [h,m]=String(text).split(':').map(Number);return h*60+m;
};
export const blocksTime = item => !item.archived && !['CANCELLED','NO_SHOW'].includes(item.status);
export function bookingConflict(appointments,candidate,ignoreId){
  if(!blocksTime(candidate))return null;
  const start=asMins(candidate.time), duration=Number(candidate.minutes),end=start+duration;
  if (!Number.isFinite(start) || !Number.isFinite(duration) || duration<=0) return null;
  return appointments.find(r=>r.id!==ignoreId&&r.date===candidate.date&&blocksTime(r)&&
    Number.isFinite(asMins(r.time))&& start<asMins(r.time)+Number(r.minutes)&&end>asMins(r.time)&&
    ((Boolean(candidate.staff)&&r.staff===candidate.staff)||(Boolean(candidate.room)&&r.room===candidate.room)))||null;
}
export function validateSlot(candidate,open=540,close=1260){
  const mins=asMins(candidate.time),duration=Number(candidate.minutes);
  return Number.isFinite(mins)&&Number.isFinite(duration)&&Number.isInteger(duration)&&duration>=15&&duration%15===0&&mins%15===0&&mins>=open&&mins+duration<=close;
}
export const remainingVisits = membership => membership?Math.max(0,membership.total-membership.used):0;
export const revenueTotal = payments => payments.filter(x=>!x.voided).reduce((sum,x)=>sum+Number(x.amount||0),0);

/** Validate complete shop state before scheduling persistence. Does not replace DB constraints. */
export function validateShopState(data) {
  if (!data || !Array.isArray(data.reservations) || !Array.isArray(data.customers))
    return {ok:false, code:'INVALID_STATE'};
  const ids=new Set();
  for (const r of data.reservations) {
    if (!r.id || ids.has(r.id)) return {ok:false,code:'DUPLICATE_RESERVATION_ID'};
    ids.add(r.id);
    if (!blocksTime(r)) continue;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(r.date||'')) || !validateSlot(r))
      return {ok:false,code:'INVALID_RESERVATION_SLOT',id:r.id};
    if (!r.staff || !r.room || !r.cid) return {ok:false,code:'INCOMPLETE_RESERVATION',id:r.id};
    if (!data.customers.some(c=>c.id===r.cid)) return {ok:false,code:'MISSING_RESERVATION_CUSTOMER',id:r.id};
    const overlap=bookingConflict(data.reservations,r,r.id);
    if (overlap) return {ok:false,code:'RESERVATION_CONFLICT',id:r.id,conflictId:overlap.id};
  }
  for(const c of data.customers) {
    const m=c.membership;
    if (!m) continue;
    if (![m.total,m.used].every(Number.isInteger) || m.total<=0 || m.used<0 || m.used>m.total)
      return {ok:false,code:'INVALID_MEMBERSHIP',id:c.id};
  }
  // Pass balances come from the ledger; a pass may never be overdrawn (the server enforces this too).
  const passes=new Set((data.membershipPasses||[]).map(p=>p.id)), balance=new Map();
  for(const u of (data.membershipUsages||[])) {
    if (!u.membershipId) continue;
    if (!passes.has(u.membershipId) || !Number.isInteger(Number(u.delta||0))) return {ok:false,code:'INVALID_MEMBERSHIP',id:u.id};
    balance.set(u.membershipId,(balance.get(u.membershipId)||0)+Number(u.delta||0));
  }
  for(const [id,b] of balance) if (b<0) return {ok:false,code:'INVALID_MEMBERSHIP',id};
  for(const p of (data.payments||[])) {
    if (!Number.isSafeInteger(p.amount) || p.amount<0) return {ok:false,code:'INVALID_PAYMENT',id:p.id};
  }
  return {ok:true};
}
