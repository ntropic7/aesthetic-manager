import test from 'node:test';
import assert from 'node:assert/strict';
import {RemoteState,configurationReady,serverMode} from '../web/sync.js';
const sessionStore=new Map();
globalThis.localStorage={getItem:k=>sessionStore.get(k)||null,setItem:(k,v)=>sessionStore.set(k,v),removeItem:k=>sessionStore.delete(k)};
globalThis.window={ONGEOL_CONFIG:{apiMode:'supabase',supabaseUrl:'https://test123.supabase.co',supabasePublishableKey:'sb_publishable_test123'}};
let member=false, staff=[], positions=[], expectedAuth=[];
// A minimal stand-in for the row storage functions of migration 008.
let mode='document', seq=0, rows=new Map(), denyEdits=false;
const bumpOther=key=>{const r=rows.get(key);r.version+=1;r.seq=++seq;}
globalThis.fetch=async (url,opts={})=>{
 const u=String(url), body=opts.body&&!(opts.body instanceof Blob)?JSON.parse(opts.body):{};
 const fail=(msg,s=400)=>new Response(JSON.stringify({message:msg}),{status:s,headers:{'Content-Type':'application/json'}});
 const key=(t,id,kind)=>t==='shop_records'?`shop_records/${kind}/${id}`:`${t}/${id}`;
 let data;
 if(u.includes('/auth/v1/token?grant_type=password'))data={access_token:'token-a',refresh_token:'refresh-a',expires_in:3600,user:{id:'u1',email:'u@test.example'}};
 else if(u.endsWith('/auth/v1/user')&&opts.method==='PUT')data={id:'u1',email:'u@test.example',user_metadata:body.data||{}};
 else if(u.endsWith('/auth/v1/user'))data={id:'u1',email:'u@test.example'};
 else if(u.includes('/rest/v1/shop_members?'))data=member?[{shop_id:'11111111-1111-4111-8111-111111111111',user_id:'u1',role:'owner'}]:[];
 else if(u.includes('/rest/v1/rpc/aesthetic_create_shop_v3')){member=true;staff.push({id:'staff-first',name:body.p_staff_name,position_id:'pos-first',access_role:'therapist',auth_user_id:body.p_link_creator?'u1':null,active:true});positions.push({id:'pos-first',name:body.p_staff_position_name});data='11111111-1111-4111-8111-111111111111';}
 else if(u.includes('/rest/v1/rpc/aesthetic_add_position')){const x={id:'pos-1',name:body.p_name};positions.push(x);data=x.id;}
 else if(u.includes('/rest/v1/rpc/aesthetic_get_connection_code'))data='12345678-1234-4234-8234-123456789abc';
 else if(u.includes('/rest/v1/rpc/aesthetic_rotate_connection_code'))data='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
 else if(u.includes('/rest/v1/shop_join_requests?'))data=[{id:'req-1',user_email:'new@shop.example',status:'pending',created_at:'2026-10-25T11:00:00Z'}];
 else if(u.includes('/rest/v1/rpc/aesthetic_review_join')){assert.equal(body.p_request,'req-1');assert.equal(body.p_action,'approve');assert.equal(body.p_staff,'staff-1');data=true;}
 else if(u.includes('/rest/v1/rpc/aesthetic_my_join_request'))data={status:'pending',shop_name:'테스트샵'};
 else if(u.includes('/rest/v1/rpc/aesthetic_request_join')){assert.equal(body.p_code,'12345678-1234-4234-8234-123456789abc');data='pending';}
 else if(u.includes('/rest/v1/rpc/aesthetic_staff_dependencies'))data={reservations:2};
 else if(u.includes('/rest/v1/rpc/aesthetic_reassign_staff'))data=1;
 else if(u.includes('/rest/v1/rpc/aesthetic_delete_staff'))data=true;
 else if(u.includes('/rest/v1/rpc/aesthetic_create_staff_v2')){const x={id:'staff-1',name:body.p_name,position_id:body.p_position_id,access_role:body.p_access_role,active:true};staff.push(x);data=x.id;}
 else if(u.includes('/rest/v1/rpc/aesthetic_invite_staff'))data='11111111-aaaa-4aaa-8aaa-111111111111';
 else if(u.includes('/rest/v1/staff_profiles?'))data=staff;
 else if(u.includes('/rest/v1/staff_positions?'))data=positions;
 else if(u.endsWith('/auth/v1/otp')){assert.equal(body.phone,'+821012345678');data={};}
 else if(u.endsWith('/auth/v1/verify')){
   assert.equal(body.phone,'+821012345678');
   data=body.type==='phone_change'?{user:{id:'u1',phone:body.phone}}:{access_token:'token-phone',refresh_token:'refresh-phone',expires_in:3600,user:{id:'u1',phone:body.phone}};
 }
 else if(u.endsWith('/auth/v1/user')&&opts.method==='PUT') {assert.equal(body.phone,'+821012345678');data={user:{id:'u1',phone:body.phone}};}
 else if(u.includes('/rest/v1/shops?'))data=[{name:'테스트샵'}];
 else if(u.includes('/rest/v1/rpc/ongeol_migrate_to_rows')){mode='rows';data=seq;}
 else if(u.includes('/rest/v1/rpc/ongeol_pull')){
   const tables={};for(const r of rows.values())if(r.seq>body.p_since)(tables[r.t]||=[]).push({...r.row,id:r.id,version:r.version,deleted:false});
   data={mode,role:'owner',seq,staff:staff.filter(x=>x.active).map(x=>x.name),tables};
 }
 else if(u.includes('/rest/v1/rpc/ongeol_apply')){
   assert.equal(opts.headers.Authorization,'Bearer token-a');
   if(denyEdits)return fail('edit_access_denied',403);
   for(const c of body.p_changes){const cur=rows.get(key(c.t,c.id,c.kind));if((cur?.version??null)!==c.v)return fail('version_conflict');}
   seq+=1;
   data={seq,rows:body.p_changes.map(c=>{const k=key(c.t,c.id,c.kind),cur=rows.get(k),version=(cur?.version||0)+1;
     rows.set(k,{t:c.t,id:c.id,row:c.row,version,seq});return {t:c.t,id:c.id,version}})};
 }else if(u.includes('/storage/v1/object/sign'))data={signedURL:'/object/sign/ongeol-private/x.jpg?token=mock'};
 else if(u.includes('/storage/v1/object/ongeol-private/'))data={Key:'uploaded'};
 else throw Error('unexpected URL '+url);
 return new Response(JSON.stringify(data),{status:200,headers:{'Content-Type':'application/json'}});
};
test('Supabase configuration checks valid, unsafe keys rejected',()=>{
 assert.equal(configurationReady(),true);assert.equal(serverMode(),true);
 window.ONGEOL_CONFIG.supabasePublishableKey='service_role_danger';assert.equal(configurationReady(),false);
 window.ONGEOL_CONFIG.supabasePublishableKey='sb_publishable_test123';
});
test('password login, owner onboarding, shop data read, and rows saved with versions',async()=>{
 const errors=[],r=new RemoteState(m=>errors.push(m));
 await r.login('u@test.example','anything'); assert.equal(r.token,'token-a');
 assert.equal(await r.membership(),null);await r.createShop('테스트샵','첫 직원','원장',true);
 assert.equal((await r.membership()).role,'owner');
 assert.equal((await r.read()).customers.length,0);assert.equal(r.staff.length,1);assert.equal(r.positions.length,1);assert.equal(r.staff[0].linked_role,'owner');assert.equal(r.staff[0].access_role,'therapist');
 const pos=await r.addPosition('실장');await r.addStaff('김민지',pos,'therapist');await r.listStaff();
 assert.equal(r.staff.length,2);assert.equal(r.staff[1].position_id,pos);assert.equal(r.positions[1].name,'실장');assert.equal(r.shopName,'테스트샵');
 assert.equal(mode,'rows','the first load moves the shop to row storage');
 const state=r.state;state.customers.push({id:'C1',name:'가상 고객'});state.photos.push({id:'PH1',cid:'C1',storagePath:'x.jpg',dataUrl:'sensitive data'});
 r.write(state);
 while(r.running)await new Promise(res=>setTimeout(res,5));
 assert.equal(rows.get('customers/C1').row.name,'가상 고객');assert.equal(rows.get('customers/C1').version,1);
 assert.deepEqual(rows.get('shop_records/photos/PH1').row,{kind:'photos',data:{cid:'C1',storagePath:'x.jpg'}},'signed photo URLs are never uploaded');
 assert.equal(errors.length,0);
});
test('an edit based on a row another device already changed is not silently accepted',async()=>{
 const errors=[],notices=[],r=new RemoteState(m=>errors.push(m));r.onNotice=m=>notices.push(m);r.shopId='11111111-1111-4111-8111-111111111111';r.role='owner';
 const state=await r.read();bumpOther('customers/C1'); // 다른 기기가 먼저 저장했다고 가정
 state.customers[0].name='이 기기 수정';r.write(state);while(r.running)await new Promise(res=>setTimeout(res,5));
 assert.equal(r.failed,false);assert.match(notices[0],/다른 기기/);assert.equal(rows.get('customers/C1').row.name,'가상 고객');
 assert.equal(state.customers[0].name,'가상 고객','the local edit is replaced by the server copy');assert.deepEqual(errors,[]);
});

test('personal contact is optional metadata, not SMS login',async()=>{
 const r=new RemoteState(()=>{});
 await r.login('u@test.example','anything');
 const user=await r.updateContactPhone('010-1111-2222');
 assert.equal(user.user_metadata.contact_phone,'010-1111-2222');
 assert.rejects(()=>r.updateContactPhone('bad-phone'),/연락처/);
});

test('new shop cannot be created without first staff',async()=>{
 const r=new RemoteState(()=>{});await assert.rejects(r.createShop('매장',''),/첫 직원/);
});

test('join requires a pending request, and only manager approval connects an existing profile',async()=>{
 const r=new RemoteState(()=>{});await r.login('u@test.example','pw');await r.membership();
 const requests=await r.loadJoinRequests();assert.equal(requests.length,1);
 assert.match(r.connectionCode,/^[0-9a-f-]{36}$/);
 assert.equal(await r.requestJoin('12345678-1234-4234-8234-123456789abc'),'pending');
 assert.equal((await r.myJoinRequest()).status,'pending');
 await r.reviewJoin({p_request:'req-1',p_action:'approve',p_staff:'staff-1'});
 assert.equal(await r.rotateConnectionCode(),'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
 assert.deepEqual(await r.staffDependencies('staff-1'),{reservations:2});
 await r.reassignStaff('staff-1','staff-2');await r.deleteStaff('staff-2');
 await assert.rejects(()=>r.joinShop('fake'),/관리자 승인/);
});

test('save status is confirmed only after server acknowledgement', async()=>{
 const statuses=[];const errors=[];const r=new RemoteState(m=>errors.push(m),s=>statuses.push(s));
 await r.login('u@test.example','pw');r.shopId='11111111-1111-4111-8111-111111111111';r.role='owner';
 const state=await r.read();state.reservations.push({id:'R1',cid:'C1',date:'2026-12-10',time:'10:00',minutes:60,service:'',staff:'',room:'',status:'CONFIRMED',archived:false});
 assert.equal(r.write(state),true);
 assert.equal(statuses[0],'saving');
 while(r.running)await new Promise(res=>setTimeout(res,5));
 assert.equal(statuses.at(-1),'saved');assert.equal(rows.get('reservations/R1').version,1);
 denyEdits=true;state.reservations[0].status='ARRIVED';
 r.write(state);
 while(r.running)await new Promise(res=>setTimeout(res,5));
 assert.equal(statuses.at(-1),'failed');assert.equal(r.failed,true);
 assert.equal(r.write(state),false);
 assert.ok(errors.some(x=>x.includes('edit_access_denied')));denyEdits=false;
});
