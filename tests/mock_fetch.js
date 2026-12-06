window.__cloud={privacyAccount:[],privacyShop:[],privacyEvidence:[],member:false,rev:0,staff:[],positions:[],shop:'e6ab12ff-ffff-4f48-a98a-ccbca2d55ab4',data:{customers:[],reservations:[],consultations:[],followups:[],audits:[],photos:[],waitlist:[],inventory:[],treatments:[],membershipUsages:[],payments:[],messageDrafts:[],staffShifts:[],intakeForms:[],consents:[],campaigns:[],snapshots:[],messageQueue:[],hygieneTasks:[],shopTasks:[],staffNames:[],rooms:['공간 A'],services:[],weekSeeded:true,shopConfig:{name:'테스트 스튜디오',parkingMinutes:120,cancelHours:24,commissions:[]}}};
Object.assign(window.__cloud,{mode:'document',seq:0,rows:new Map(),ops:new Map()});
// Tests read window.__cloud.data in the app's state shape. Once the shop is on row storage this is
// rebuilt from the stored rows with the app's own mapping, so assertions see exactly what was saved.
{const documentData=window.__cloud.data;delete window.__cloud.data;
 Object.defineProperty(window.__cloud,'data',{configurable:true,get(){const db=window.__cloud;
   if(db.mode!=='rows'||!window.__rowsync)return documentData;
   const tables={};for(const r of db.rows.values())if(!r.deleted)(tables[r.t]||=[]).push({...structuredClone(r.row),id:r.id,version:r.version,deleted:false});
   return window.__rowsync.buildState({staff:db.staff.filter(x=>x.active).map(x=>x.name),tables}).state}});}
// Minimal stand-in for ongeol_pull / ongeol_apply / ongeol_migrate_to_rows (migration 008).
const rowKey=(t,id,kind)=>t==='shop_records'?`shop_records/${kind}/${id}`:`${t}/${id}`;
const rowsOf=(db,t)=>[...db.rows.values()].filter(r=>r.t===t&&!r.deleted);
window.__cloudCollection=(t,kind)=>[...window.__cloud.rows.values()].filter(r=>r.t===t&&!r.deleted&&(!kind||r.kind===kind)).map(r=>({...r.row,id:r.id}));
const nativeFetchForDataURL=window.fetch.bind(window);
window.fetch=async(url,opts={})=>{
 if(String(url).startsWith('data:'))return nativeFetchForDataURL(url,opts);
 const path=String(url);const b=opts.body&&typeof opts.body==='string'?JSON.parse(opts.body):{};
 const db=window.__cloud;let data,st=200;
 if(path.includes('/auth/v1/token?grant_type=password'))data={access_token:'test-token',refresh_token:'test-refresh',expires_in:3600,user:{id:'bb0ac294-cccc-4f48-955a-908bd270cee2',email:'test@example.com'}};
 else if(path.includes('/auth/v1/user'))data={id:'bb0ac294-cccc-4f48-955a-908bd270cee2',email:'test@example.com',user_metadata: b.data||{}};
 else if(path.includes('/rest/v1/privacy_account_documents?'))data=db.privacyAccount;
 else if(path.includes('/rest/v1/rpc/aesthetic_ack_account_doc')){db.privacyAccount.push({document_key:b.p_document,version:b.p_version});data=true;}
 else if(path.includes('/rest/v1/rpc/aesthetic_accept_shop_doc')){db.privacyShop.push(b.p_document);data=true;}
 else if(path.includes('/rest/v1/rpc/aesthetic_privacy_status'))data={processing_agreement:db.privacyShop.includes('processing_agreement'),shop_privacy_responsibility:db.privacyShop.includes('shop_privacy_responsibility'),evidence_count:db.privacyEvidence.length};
 else if(path.includes('/rest/v1/rpc/aesthetic_privacy_evidence')){db.privacyEvidence.push(b);data='ev-'+db.privacyEvidence.length;}
 else if(path.includes('/rest/v1/rpc/aesthetic_ack_own_staff_notice'))data=true;
 else if(path.includes('/rest/v1/shop_members?'))data=db.member?[{shop_id:db.shop,user_id:'bb0ac294-cccc-4f48-955a-908bd270cee2',role:'owner'}]:[];
 else if(path.includes('/rest/v1/rpc/aesthetic_create_shop_v3')){
   db.member=true;db.data.shopConfig.name=b.p_name;
   const pos=b.p_staff_position_name?{id:'pos-1',name:b.p_staff_position_name}:null;
   if(pos)db.positions.push(pos);
   db.staff.push({id:'staff-1',name:b.p_staff_name,position_id:pos?.id||null,access_role:'therapist',active:true,auth_user_id:b.p_link_creator?'bb0ac294-cccc-4f48-955a-908bd270cee2':null});
   db.data.staffNames=[b.p_staff_name];data=db.shop;
 }
 else if(path.includes('/rest/v1/rpc/aesthetic_get_connection_code'))data='cccccccc-cccc-4ccc-8ccc-cccccccccccc';
 else if(path.includes('/rest/v1/shop_join_requests?'))data=[];
 else if(path.includes('/rest/v1/rpc/aesthetic_staff_dependencies')){
    const profile=db.staff.find(x=>x.id===b.p_staff),n=profile?.name;
    const matches=rowsOf(db,'reservations').filter(x=>x.row.staff===n&&!['COMPLETED','CANCELLED','NO_SHOW'].includes(x.row.status)&&!x.row.archived).length;
    data=matches?{reservations:matches}:{};
 }
 else if(path.includes('/rest/v1/rpc/aesthetic_delete_staff')){
   const item=db.staff.find(x=>x.id===b.p_staff);
   if(db.staff.filter(x=>x.active).length<2){st=400;data={message:'at_least_one_staff_required'}}
   else if(item.auth_user_id){st=400;data={message:'linked_account_disconnect_first'}}
   else{db.staff=db.staff.filter(x=>x.id!==b.p_staff);db.data.staffNames=db.staff.filter(x=>x.active).map(x=>x.name);db.rev++;data=true}
 }
 else if(path.includes('/rest/v1/rpc/aesthetic_reassign_staff')){const from=db.staff.find(x=>x.id===b.p_from)?.name,to=db.staff.find(x=>x.id===b.p_to)?.name;db.seq++;
   for(const r of rowsOf(db,'reservations'))if(r.row.staff===from&&!['COMPLETED','CANCELLED','NO_SHOW'].includes(r.row.status)){r.row={...r.row,staff:to};r.version++;r.seq=db.seq}data=db.seq;}
 else if(path.includes('/rest/v1/rpc/aesthetic_disconnect_staff')){db.staff.find(x=>x.id===b.p_staff).auth_user_id=null;data=true;}
 else if(path.includes('/rest/v1/rpc/aesthetic_my_join_request'))data=null;
 else if(path.includes('/rest/v1/rpc/aesthetic_request_join'))data='pending';
 else if(path.includes('/rest/v1/rpc/aesthetic_review_join'))data=true;
 else if(path.includes('/rest/v1/rpc/aesthetic_add_position')){const item={id:'pos-'+(db.positions.length+1),name:b.p_name};db.positions.push(item);data=item.id;}
 else if(path.includes('/rest/v1/rpc/aesthetic_update_position')){const item=db.positions.find(x=>x.id===b.p_position);if(item)item.name=b.p_name;data=true;}
 else if(path.includes('/rest/v1/rpc/aesthetic_delete_position')){db.positions=db.positions.filter(x=>x.id!==b.p_position);data=true;}
 else if(path.includes('/rest/v1/rpc/aesthetic_create_staff_v2')){const item={id:'staff-'+(db.staff.length+1),name:b.p_name,position_id:b.p_position_id,title:null,access_role:b.p_access_role,auth_user_id:null,active:true};db.staff.push(item);data=item.id;}
 else if(path.includes('/rest/v1/rpc/aesthetic_update_staff_v2')){const item=db.staff.find(x=>x.id===b.p_staff); if(!item){st=404;data={message:'not found'}}else{Object.assign(item,{name:b.p_name,position_id:b.p_position_id,access_role:b.p_access_role,active:b.p_active});data=true}}
 else if(path.includes('/rest/v1/rpc/aesthetic_link_owner_staff')){const item=db.staff.find(x=>x.id===b.p_staff);if(item)item.auth_user_id='bb0ac294-cccc-4f48-955a-908bd270cee2';data=true;}
 else if(path.includes('/rest/v1/rpc/aesthetic_unlink_owner_staff')){const item=db.staff.find(x=>x.id===b.p_staff);if(item)item.auth_user_id=null;data=true;}
 else if(path.includes('/rest/v1/rpc/aesthetic_invite_staff'))data='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
 else if(path.includes('/rest/v1/staff_profiles?'))data=db.staff;
 else if(path.includes('/rest/v1/staff_positions?'))data=db.positions;
 else if(path.includes('/rest/v1/shops?'))data=[{name:'테스트 스튜디오'}];
 else if(path.includes('/rest/v1/rpc/ongeol_migrate_to_rows')){if(db.mode!=='rows'){db.mode='rows';db.seq++;
   for(const id of ['rooms','shopConfig'])if(db.data[id]!==undefined)db.rows.set(rowKey('shop_records',id,'settings'),{t:'shop_records',kind:'settings',id,row:{kind:'settings',data:{value:structuredClone(db.data[id])}},version:1,seq:db.seq,deleted:false});}
   data=db.seq;}
 else if(path.includes('/rest/v1/rpc/ongeol_pull')){
   const tables={};if(db.mode==='rows')for(const r of db.rows.values())if(r.seq>b.p_since)(tables[r.t]||=[]).push({...structuredClone(r.row),id:r.id,version:r.version,deleted:r.deleted});
   data={mode:db.mode,role:'owner',seq:db.seq,staff:db.staff.filter(x=>x.active).map(x=>x.name),tables};
 }
 else if(path.includes('/rest/v1/rpc/ongeol_apply')){
   const changes=b.p_changes||[];const customers=changes.filter(c=>c.t==='customers'&&c.op==='put');
   if(db.ops.has(b.p_op))data=db.ops.get(b.p_op);
   else if(customers.length&&!db.privacyShop.includes('processing_agreement')){st=403;data={message:'shop_privacy_documents_required'};}
   else if(customers.some(c=>!db.privacyEvidence.some(e=>e.p_subject_ref===c.id&&e.p_purpose==='customer_basic'))){st=403;data={message:'customer_lawful_basis_missing'};}
   else if(changes.some(c=>(db.rows.get(rowKey(c.t,c.id,c.kind))?.version??null)!==(c.v??null))){st=400;data={message:'version_conflict'};}
   else{db.seq++;data={seq:db.seq,rows:changes.map(c=>{const k=rowKey(c.t,c.id,c.kind),cur=db.rows.get(k),version=(cur?.version||0)+1;
       db.rows.set(k,{t:c.t,kind:c.kind,id:c.id,row:c.op==='del'?(cur?.row||{}):structuredClone(c.row),version,seq:db.seq,deleted:c.op==='del'});
       return {t:c.t,id:c.id,...(c.kind?{kind:c.kind}:{}),version}})};db.ops.set(b.p_op,data);}
 }
 else if(path.includes('/storage/'))data={signedURL:'/object/sign/ongeol-private/x.jpg?token=mock'};
 else{st=400;data={message:'unexpected '+path}}
 return {ok:st===200,status:st,text:async()=>JSON.stringify(data)};
};
