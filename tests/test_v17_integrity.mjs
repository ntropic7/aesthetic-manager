import test from 'node:test';
import assert from 'node:assert/strict';
import {asMins, validateSlot, bookingConflict, validateShopState} from '../web/domain.js';
const R={id:'R1',cid:'C1',date:'2026-10-30',time:'10:00',minutes:60,staff:'직원 A',room:'공간 A',status:'CONFIRMED'};
const C={id:'C1',name:'시연 고객',membership:{id:'M1',total:5,used:2}};
const data=(reservations=[R], customers=[C],payments=[])=>({customers,reservations,payments});
test('reject malformed clock and non-quarter-hour duration',()=>{
  for(const time of ['24:00','10:77','abc','9:00','10:0',''])assert.equal(Number.isFinite(asMins(time)),false,time);
  assert.equal(validateSlot({...R,minutes:22}),false);
  assert.equal(validateSlot({...R,time:'09:15',minutes:45}),true);
  assert.equal(validateSlot({...R,time:'20:45',minutes:30}),false);
});
test('reject double booking regardless of different customer',()=>{
  const conflicting={...R,id:'R2',cid:'C2',time:'10:30',room:'공간 B'};
  const customer2={id:'C2',name:'다른 고객'};
  assert.equal(bookingConflict([R],conflicting,'R2').id,'R1');
  assert.equal(validateShopState(data([R,conflicting],[C,customer2])).code,'RESERVATION_CONFLICT');
  assert.equal(validateShopState(data([R,{...conflicting,status:'CANCELLED'}],[C,customer2])).ok,true);
});
test('reject duplicate booking IDs and malformed guest references',()=>{
  assert.equal(validateShopState(data([R,{...R}])).code,'DUPLICATE_RESERVATION_ID');
  assert.equal(validateShopState(data([{...R,time:'10:75'}])).code,'INVALID_RESERVATION_SLOT');
  assert.equal(validateShopState(data([{...R,staff:''}])).code,'INCOMPLETE_RESERVATION');
  assert.equal(validateShopState(data([{...R,cid:'DELETED'}])).code,'MISSING_RESERVATION_CUSTOMER');
});
test('reject negative/overused membership balances and invalid prices',()=>{
  assert.equal(validateShopState(data()).ok,true);
  assert.equal(validateShopState(data([R],[{...C,membership:{total:3,used:4}}])).code,'INVALID_MEMBERSHIP');
  assert.equal(validateShopState(data([R],[C],[{id:'P1',amount:-1}])).code,'INVALID_PAYMENT');
  assert.equal(validateShopState(data([R],[C],[{id:'P1',amount:1000.5}])).code,'INVALID_PAYMENT');
});
test('server-side SQL includes write guards without weakening RLS',async()=>{
  const {readFileSync}=await import('node:fs');
  const sql=readFileSync(new URL('../supabase/migrations/006_state_integrity_guard.sql',import.meta.url),'utf8');
  assert.match(sql,/BEFORE INSERT OR UPDATE OF data/);
  assert.match(sql,/reservation_conflict/);
  assert.match(sql,/invalid_membership_balance/);
  assert.match(sql,/invalid_payment_amount/);
  assert.doesNotMatch(sql,/DISABLE ROW LEVEL SECURITY/i);
  // Regression: `a.COALESCE(r->>'status','')` parses as a call to a function in schema "a".
  // CREATE succeeds, but every save then fails at runtime. Use COALESCE(a.r->>...) instead.
  const install=readFileSync(new URL('../supabase/INSTALL_NEW_PROJECT.sql',import.meta.url),'utf8');
  for(const text of [sql,install])assert.doesNotMatch(text,/\b[a-z]\.COALESCE\(/i);
});
