/** Supabase REST adapter. No privileged keys, no npm dependency, no mock cloud writes. */
import { buildState, diffRows, mergeRows, revertToBase, canonical } from './rowsync.js';
export const serverMode = () => window.ONGEOL_CONFIG?.apiMode === 'supabase';
const conf = () => window.ONGEOL_CONFIG || {};
export function configurationReady(){
  const c=conf();
  return /^https:\/\/[a-z0-9-]+\.supabase\.co\/?$/i.test(c.supabaseUrl||'') &&
    !!c.supabasePublishableKey && !/REPLACE|YOUR_PROJECT|secret|service_role/i.test(c.supabasePublishableKey);
}
export class ApiFailure extends Error { constructor(msg,status=0,code=''){super(String(msg||'요청 실패'));this.status=status;this.code=code||''} }
const KEY='ongeol_supabase_session_v07';
const enc = text => encodeURIComponent(text);
// The session lives in localStorage and is shared by every open tab of the app.
const readStoredSession = () => {try{const s=JSON.parse(localStorage.getItem(KEY)||'null');return s?.access_token&&s?.refresh_token?s:null}catch{return null}};
// True only when the auth server definitively refused the session (revoked, reused or unknown refresh token).
// Network errors, timeouts, rate limits and 5xx keep the stored session, so a short outage never logs anyone out.
export const isSessionRejected = e => e instanceof ApiFailure && e.status>=400 && e.status<500 && e.status!==408 && e.status!==429;
export const isTransientFailure = e => !(e instanceof ApiFailure) || e.status===0 || e.status===408 || e.status===429 || e.status>=500;
// Access rights always come from shop_members, never staff_profiles.access_role.
// The latter is only a default role to use when attaching a *new* account.
export function withAccountRoles(profiles, members) {
  const roleByUser = new Map((members || []).map(m => [m.user_id, m.role]));
  return (profiles || []).map(p => ({
    ...p,
    linked_role: p.auth_user_id ? (roleByUser.get(p.auth_user_id) || null) : null
  }));
}
const POLL_MS=20000;
const newOpId=()=>globalThis.crypto?.randomUUID?.()||'10000000-1000-4000-8000-100000000000'.replace(/[018]/g,c=>(c^Math.random()*16>>c/4).toString(16));
// What to tell the owner when the server refuses a change (see migration 008 for the codes).
const REFUSED={
  version_conflict:'다른 기기에서 먼저 바꾼 내용이 있어서, 방금 수정은 저장하지 않고 최신 내용으로 맞췄어요. 확인한 뒤 다시 해 주세요.',
  reservation_conflict:'같은 시간에 이미 다른 예약이 있어서 방금 예약은 저장하지 않았어요. 예약판을 확인해 주세요.',
  reservation_crosses_midnight:'자정을 넘는 예약은 저장할 수 없어요.',
  membership_balance_insufficient:'회원권 잔여가 부족해서 저장하지 않았어요.',
  membership_pass_expired:'회원권 유효기간이 지나서 차감하지 않았어요.',
  membership_pass_not_active:'사용할 수 없는 회원권이라 차감하지 않았어요.',
  shop_privacy_documents_required:'매장 개인정보 문서 확인이 먼저 필요해요. 설정에서 확인해 주세요.',
  customer_lawful_basis_missing:'고객 정보 처리 근거가 기록되지 않아 저장하지 않았어요.',
  separate_sensitive_consent_evidence_required:'알레르기·주의사항 같은 민감정보는 별도 동의 기록이 있어야 저장돼요.',
  photo_consent_evidence_required:'사진 동의 기록이 있어야 사진을 저장할 수 있어요.',
  recording_consent_evidence_required:'녹음 동의 기록이 있어야 저장할 수 있어요.',
  marketing_consent_evidence_required:'마케팅 수신 동의 기록이 있어야 저장할 수 있어요.',
};
export const refusedChangeText=e=>{const code=Object.keys(REFUSED).find(k=>String(e?.message||'').includes(k));
  return code?REFUSED[code]:'서버가 방금 수정을 받아들이지 않아 되돌렸어요: '+(e?.message||'알 수 없는 오류');};
export class RemoteState {
  constructor(onError,onStatus=()=>{}){this.onError=onError;this.onStatus=onStatus;this.session=null;this.shopId=null;this.role=null;this.shopName='';this.staff=[];this.positions=[];this.privacy={};this.joinRequests=[];this.connectionCode="";this.running=false;this.failed=false;this.refreshing=null;this.dirty=false;
    this.retryTimer=null;this.retryDelay=0;this.onSignedOut=()=>{};
    // Row sync (migration 008): last server version of every row, the in-flight batch, and the change number seen.
    this.state=null;this.rowBase=new Map();this.batch=null;this.seq=0;this.pollTimer=null;this.polling=false;
    this.onRemoteChange=()=>{};this.onNotice=message=>this.onError(message);
    this.session=readStoredSession();
    // Follow token rotations and logouts made in other tabs instead of replaying a stale refresh token.
    try{globalThis.addEventListener?.('storage',e=>{if(e.key!==KEY)return;const next=readStoredSession();
      if(next)this.session=next;else if(this.session){this.session=null;this.onSignedOut()}})}catch{}
    try{globalThis.addEventListener?.('online',()=>{if(this.state&&!this.failed)void this.flush()})}catch{}}
  get token(){return this.session?.access_token||''}
  get base(){return (conf().supabaseUrl||'').replace(/\/$/,'')}
  get apikey(){return conf().supabasePublishableKey||''}
  get user(){return this.session?.user||null}
  storeSession(value){this.session=value;try{if(value)localStorage.setItem(KEY,JSON.stringify(value));else localStorage.removeItem(KEY)}catch{}}
  async raw(path,{method='GET',payload,token=this.token,headers={},retry=true}={}){
    if(!configurationReady())throw new ApiFailure('config.js에 Supabase URL과 publishable key를 설정하세요.');
    const body=payload===undefined?undefined:(payload instanceof Blob?payload:JSON.stringify(payload));
    let res;
    try{res=await fetch(this.base+path,{method,headers:{'apikey':this.apikey,...(token?{'Authorization':'Bearer '+token}:{}),...(payload!==undefined&&!(payload instanceof Blob)?{'Content-Type':'application/json'}:{}),...headers},body});}
    catch{throw new ApiFailure('인터넷 연결이 불안정해요. 연결을 확인한 뒤 다시 시도해 주세요.',0,'network');}
    const text=await res.text();let json;
    try{json=text?JSON.parse(text):null}catch{json=text}
    if(!res.ok){
      if(res.status===401&&retry&&this.session?.refresh_token&&token===this.token&&path!='/auth/v1/token?grant_type=refresh_token'){
        await this.refresh();return this.raw(path,{method,payload,token:this.token,headers,retry:false});
      }
      throw new ApiFailure(json?.message||json?.error_description||json?.msg||json?.hint||json?.details||json?.error||text||'서버 오류',res.status,
        json?.error_code||(typeof json?.code==='string'?json.code:''));
    }
    return json;
  }
  async signup(email,password){const r=await this.raw('/auth/v1/signup',{method:'POST',payload:{email,password},token:this.apikey});if(r?.access_token)this.accept(r);return r;}
  async resendSignupEmail(email){return this.raw('/auth/v1/resend',{method:'POST',payload:{type:'signup',email},token:this.apikey});}
  accept(r){const until=Math.floor(Date.now()/1000)+Number(r.expires_in||3600);this.storeSession({...r,expires_at:r.expires_at||until});}
  async login(email,password){const r=await this.raw('/auth/v1/token?grant_type=password',{method:'POST',payload:{email,password},token:this.apikey});this.accept(r);return r;}
  async refresh(){if(this.refreshing)return this.refreshing;
    const run=async()=>{
      // Another tab may already have rotated the token. Supabase revokes the whole session when an
      // old refresh token is replayed, so adopt the newer stored session instead of refreshing again.
      const stored=readStoredSession();
      if(stored&&stored.refresh_token!==this.session?.refresh_token&&(stored.expires_at||0)*1000>Date.now()+60000){this.session=stored;return stored}
      const ref=stored?.refresh_token||this.session?.refresh_token;
      if(!ref)throw new ApiFailure('로그인 세션이 만료되었습니다. 다시 로그인하세요.',401,'session_missing');
      try{const r=await this.raw('/auth/v1/token?grant_type=refresh_token',{method:'POST',payload:{refresh_token:ref},token:this.apikey,retry:false});
        this.accept({...r,user:r.user||this.session?.user});return this.session;}
      catch(e){if(isSessionRejected(e))this.storeSession(null);throw e;}
    };
    // Web Locks serialise refreshes across tabs; browsers without it fall back to the stored-session check above.
    const locks=globalThis.navigator?.locks;
    this.refreshing=(locks?.request?locks.request('ongeol-auth-refresh',run):run()).finally(()=>{this.refreshing=null});
    return this.refreshing;
  }
  async ensureSession(){if(!this.session)return null;
    const stored=readStoredSession();if(stored&&stored.refresh_token!==this.session.refresh_token)this.session=stored;
    if((this.session.expires_at||0)*1000<Date.now()+120000)await this.refresh();return this.session;}
  /** true: signed in, false: no valid session. Throws (keeping the session) when the server can't be reached. */
  async restore(){if(!this.session)return false;
    try{await this.ensureSession();if(!this.session)return false;const u=await this.raw('/auth/v1/user');
      if(u?.id){this.session.user=u;this.storeSession(this.session);return true}return false;}
    catch(e){if(isSessionRejected(e)){this.storeSession(null);return false}throw e;}}
  // scope=local ends only this browser's session; the default (global) would sign out every device.
  async logout(){try{if(this.session)await this.raw('/auth/v1/logout?scope=local',{method:'POST'});}catch{}clearTimeout(this.retryTimer);this.retryTimer=null;clearInterval(this.pollTimer);this.pollTimer=null;this.storeSession(null);this.shopId=null;this.staff=[];this.positions=[];this.joinRequests=[];this.connectionCode="";this.state=null;this.rowBase=new Map();this.batch=null;this.seq=0;this.failed=false;this.dirty=false;this.onStatus('idle');}
  /** Sends a reset link. Supabase answers 200 even for unknown addresses, so callers must not reveal whether an account exists. */
  async recoverPassword(email,redirectTo=''){return this.raw('/auth/v1/recover'+(redirectTo?'?redirect_to='+enc(redirectTo):''),{method:'POST',payload:{email},token:this.apikey,retry:false});}
  /** For a reset e-mail template that links with {{ .TokenHash }}; the default template returns tokens in the URL hash instead. */
  async verifyRecovery(tokenHash){const r=await this.raw('/auth/v1/verify',{method:'POST',payload:{type:'recovery',token_hash:tokenHash},token:this.apikey,retry:false});this.accept(r);return r;}
  async updatePassword(password){await this.ensureSession();const u=await this.raw('/auth/v1/user',{method:'PUT',payload:{password}});
    if(u?.id&&this.session){this.session.user=u;this.storeSession(this.session)}return u;}
  async logoutOtherDevices(){try{await this.raw('/auth/v1/logout?scope=others',{method:'POST'});return true}catch{return false}}
  async rpc(name,parameters){await this.ensureSession();return this.raw('/rest/v1/rpc/'+name,{method:'POST',payload:parameters});}
  async membership(){await this.ensureSession();const r=await this.raw('/rest/v1/shop_members?select=shop_id,role&user_id=eq.'+enc(this.user?.id||'')+'&limit=1');
    const m=r?.[0];if(m){this.shopId=m.shop_id;this.role=m.role;return m}return null;
  }
  async createShop(name,staffName,positionName='',linkCreator=false){
    if(!String(staffName||'').trim())throw new ApiFailure('첫 직원 1명을 등록해 주세요.');
    const id=await this.rpc('aesthetic_create_shop_v3',{
      p_name:name,p_staff_name:staffName,p_staff_position_name:positionName||null,p_link_creator:!!linkCreator
    });this.shopId=id;this.role='owner';return id;
  }
  async listStaff(){if(!this.shopId)return [];
    const [staff,positions,members]=await Promise.all([
      this.raw('/rest/v1/staff_profiles?select=id,shop_id,name,title,position_id,access_role,auth_user_id,active&shop_id=eq.'+enc(this.shopId)+'&order=created_at.asc'),
      this.raw('/rest/v1/staff_positions?select=id,shop_id,name&shop_id=eq.'+enc(this.shopId)+'&order=created_at.asc'),
      this.raw('/rest/v1/shop_members?select=user_id,role&shop_id=eq.'+enc(this.shopId))
    ]);
    this.staff=withAccountRoles(staff,members);this.positions=positions||[];
    return this.staff;
  }
  async acknowledgeMyStaffNotice(id,version){return this.rpc('aesthetic_ack_own_staff_notice',{p_shop:this.shopId,p_staff:id,p_version:version});}
  async accountDocuments(){
    await this.ensureSession();
    return this.raw('/rest/v1/privacy_account_documents?select=document_key,version&user_id=eq.'+enc(this.user?.id||''));
  }
  async acknowledgeAccountDocument(key,version){return this.rpc('aesthetic_ack_account_doc',{p_document:key,p_version:version});}
  async privacyStatus(){
    if(!this.shopId)return {};
    this.privacy=await this.rpc('aesthetic_privacy_status',{p_shop:this.shopId});return this.privacy;
  }
  async acceptShopDocument(key,version){return this.rpc('aesthetic_accept_shop_doc',{p_shop:this.shopId,p_document:key,p_version:version});}
  async recordPrivacyEvidence(subjectKind,subjectRef,purpose,basis,method,version,reference='',action='RECORDED'){
    return this.rpc('aesthetic_privacy_evidence',{
      p_shop:this.shopId,p_subject_kind:subjectKind,p_subject_ref:subjectRef,p_purpose:purpose,
      p_basis:basis,p_method:method,p_version:version,p_reference:reference,p_action:action
    });
  }
  async addStaff(name,positionId=null,role='therapist'){
    return this.rpc('aesthetic_create_staff_v2',{p_shop:this.shopId,p_name:name,p_position_id:positionId||null,p_access_role:role});
  }
  async editStaff(id,name,positionId,role,active){
    return this.rpc('aesthetic_update_staff_v2',{p_shop:this.shopId,p_staff:id,p_name:name,p_position_id:positionId||null,p_access_role:role,p_active:!!active});
  }
  async addPosition(name){return this.rpc('aesthetic_add_position',{p_shop:this.shopId,p_name:name});}
  async editPosition(id,name){return this.rpc('aesthetic_update_position',{p_shop:this.shopId,p_position:id,p_name:name});}
  async deletePosition(id){return this.rpc('aesthetic_delete_position',{p_shop:this.shopId,p_position:id});}
  async updateContactPhone(value){
    await this.ensureSession();
    const phone=String(value||'').trim();
    if(phone && !/^[+0-9\-\s()]{8,22}$/.test(phone))throw new ApiFailure('연락처 형식을 확인해 줘.');
    const user=await this.raw('/auth/v1/user',{method:'PUT',payload:{data:{...(this.user?.user_metadata||{}),contact_phone:phone}}});
    if(!user?.id||user.id!==this.user?.id)throw new ApiFailure('개인정보 업데이트 응답 확인 실패');
    this.session.user=user;this.storeSession(this.session);return user;
  }
  async linkOwnerStaff(id){return this.rpc('aesthetic_link_owner_staff',{p_shop:this.shopId,p_staff:id});}
  async unlinkOwnerStaff(id){return this.rpc('aesthetic_unlink_owner_staff',{p_shop:this.shopId,p_staff:id});}
  async inviteStaff(id){return this.rpc('aesthetic_invite_staff',{p_shop:this.shopId,p_staff:id});}
  async renameShop(name){await this.rpc('aesthetic_rename_shop',{p_shop:this.shopId,p_name:name});this.shopName=name;}
  async requestJoin(code){return this.rpc('aesthetic_request_join',{p_code:code});}
  async myJoinRequest(){return this.rpc('aesthetic_my_join_request',{});}
  async loadJoinRequests(){if(this.role!=='owner')return [];
    const [code,requests]=await Promise.all([
      this.rpc('aesthetic_get_connection_code',{p_shop:this.shopId}),
      this.raw('/rest/v1/shop_join_requests?select=id,shop_id,user_email,status,created_at&shop_id=eq.'+enc(this.shopId)+'&order=created_at.desc')
    ]);
    this.connectionCode=code;this.joinRequests=requests||[];return this.joinRequests;
  }
  async rotateConnectionCode(){this.connectionCode=await this.rpc('aesthetic_rotate_connection_code',{p_shop:this.shopId});return this.connectionCode;}
  async reviewJoin(params){return this.rpc('aesthetic_review_join',{
    p_request:params.p_request,p_action:params.p_action,p_staff:params.p_staff||null,
    p_staff_name:params.p_staff_name||null,p_position:params.p_position||null,p_access_role:params.p_access_role||'therapist'
  });}
  async staffDependencies(staffId){return this.rpc('aesthetic_staff_dependencies',{p_shop:this.shopId,p_staff:staffId});}
  async reassignStaff(fromId,toId){return this.rpc('aesthetic_reassign_staff',{p_shop:this.shopId,p_from:fromId,p_to:toId});}
  async deleteStaff(staffId){return this.rpc('aesthetic_delete_staff',{p_shop:this.shopId,p_staff:staffId});}
  async disconnectStaff(staffId){return this.rpc('aesthetic_disconnect_staff',{p_shop:this.shopId,p_staff:staffId});}
  async joinShop(){throw new ApiFailure('기존 매장 가입은 관리자 승인 후 가능합니다.');}
  async invite(role='therapist'){return this.rpc('ongeol_create_invite',{p_shop:this.shopId,p_role:role});}
  /**
   * Loads the whole shop as rows (migration 008) and returns it in the app's state shape. The first
   * load of a shop still on the old JSON document moves it to row storage.
   */
  async read(){if(!this.shopId)throw new ApiFailure('매장 선택이 필요합니다.');await this.ensureSession();
    const shops=await this.raw('/rest/v1/shops?select=name&id=eq.'+enc(this.shopId)+'&limit=1');
    this.shopName=shops?.[0]?.name||'내 매장';
    let pulled=await this.rpc('ongeol_pull',{p_shop:this.shopId,p_since:0});
    if(pulled?.mode!=='rows'){
      if(!['owner','manager'].includes(this.role))throw new ApiFailure('매장 관리자 계정으로 먼저 한 번 접속해 주세요. 새 저장 방식으로 옮기는 작업이 필요해요.',403);
      await this.rpc('ongeol_migrate_to_rows',{p_shop:this.shopId});
      pulled=await this.rpc('ongeol_pull',{p_shop:this.shopId,p_since:0});
    }
    const {state,base}=buildState(pulled);
    this.rowBase=base;this.seq=Number(pulled.seq)||0;this.batch=null;this.failed=false;this.dirty=false;
    // DB staff profiles are authoritative. Zero profiles means zero real employees.
    const staff=await this.listStaff();state.staffNames=staff.filter(x=>x.active).map(x=>x.name);
    await this.hydratePhotos(state);this.state=state;this.startPolling();return state;
  }
  write(state){
    if(this.failed || !this.shopId) return false;
    this.state=state;this.dirty=true;this.onStatus('saving');
    if(!this.running)void this.flush();return true;
  }
  /**
   * Sends local changes as row batches. A batch keeps its op id until the server has answered, so a
   * retry after a lost response is recognised by the server and never applied twice.
   */
  async flush(){if(this.running)return;this.running=true;clearTimeout(this.retryTimer);this.retryTimer=null;
    while(!this.failed&&this.state){
      if(!this.batch){const changes=diffRows(this.state,this.rowBase);if(!changes.length)break;this.batch={op:newOpId(),changes};}
      const batch=this.batch;
      try{
        const r=await this.rpc('ongeol_apply',{p_shop:this.shopId,p_op:batch.op,p_changes:batch.changes.map(({key,json,...c})=>c)});
        if(!Array.isArray(r?.rows)||r.rows.length!==batch.changes.length||r.rows.some((x,i)=>String(x.id)!==batch.changes[i].id))
          throw new ApiFailure('apply_response_mismatch',500);
        batch.changes.forEach((c,i)=>{const version=Number(r?.rows?.[i]?.version);
          this.rowBase.set(c.key,{version,json:c.op==='del'?'':c.json,deleted:c.op==='del'})});
        this.batch=null;this.retryDelay=0;
      }catch(e){
        this.lastError=e;
        // A 500 that keeps coming back is a server-side error, not a connection problem; after a few tries
        // it is handled like a refusal instead of retrying forever.
        if(isTransientFailure(e)&&!(e.status===500&&(batch.attempts=(batch.attempts||0)+1)>=3)){
          // Connection problems: keep the batch and retry (2s, 4s … 30s, or as soon as the browser is back online).
          this.retryDelay=Math.min(this.retryDelay?this.retryDelay*2:2000,30000);this.onStatus('retrying');
          this.retryTimer=setTimeout(()=>{this.retryTimer=null;void this.flush()},this.retryDelay);break;
        }
        this.batch=null;
        if(!this.session||/edit_access_denied|not_signed_in|storage_not_migrated/.test(e.message)){
          this.failed=true;this.onStatus('failed');
          this.onError(!this.session?'로그인이 만료됐어요. 다시 로그인한 뒤 저장해 주세요.':'서버 저장 실패: '+e.message);break;
        }
        // The server refused this change (another device got there first, a booking overlaps, a pass ran
        // out, a consent record is missing ...). Take the server's current rows, undo the refused local
        // edits, and tell the owner what happened. Saving continues normally afterwards.
        try{await this.pullChanges()}catch{}
        const still=new Set(diffRows(this.state,this.rowBase).map(c=>c.key));
        revertToBase(this.state,this.rowBase,batch.changes.map(c=>c.key).filter(k=>still.has(k)));
        this.onNotice(refusedChangeText(e));this.onRemoteChange();
      }
    }
    this.running=false;this.dirty=!!this.batch||!!(this.state&&diffRows(this.state,this.rowBase).length);
    if(!this.failed&&!this.retryTimer)this.onStatus('saved');
  }
  /** Fetches rows other devices changed and merges them in. Returns true when anything changed. */
  async pullChanges(){
    const pulled=await this.rpc('ongeol_pull',{p_shop:this.shopId,p_since:this.seq});
    if(pulled?.mode!=='rows'||!this.state)return false;
    if(pulled.role&&pulled.role!==this.role)this.role=pulled.role;
    const result=mergeRows(this.state,this.rowBase,pulled.tables||{});
    this.seq=Math.max(this.seq,Number(pulled.seq)||0);
    let staffChanged=false;
    if(Array.isArray(pulled.staff)&&canonical(pulled.staff)!==canonical(this.state.staffNames||[])){this.state.staffNames=[...pulled.staff];staffChanged=true}
    if(result.changed)await this.hydratePhotos(this.state,true);
    if(result.overwritten.length)this.onNotice('다른 기기에서 바뀐 내용이 있어 화면을 최신 내용으로 맞췄어요.');
    return result.changed||staffChanged;
  }
  /** Polls for other devices' changes while the app is open and visible, and has nothing unsaved. */
  startPolling(){
    clearInterval(this.pollTimer);
    this.pollTimer=setInterval(()=>void this.poll(),POLL_MS);this.pollTimer?.unref?.(); // unref: Node tests only
    if(!this.pollListeners){this.pollListeners=true;
      try{globalThis.addEventListener?.('focus',()=>void this.poll())}catch{}
      try{globalThis.document?.addEventListener?.('visibilitychange',()=>{if(!globalThis.document.hidden)void this.poll()})}catch{}}
  }
  async poll(){
    if(!this.shopId||!this.state||this.running||this.batch||this.failed||this.polling)return false;
    if(globalThis.document?.hidden||diffRows(this.state,this.rowBase).length)return false;
    this.polling=true;
    try{const changed=await this.pullChanges();if(changed)this.onRemoteChange();return changed}
    catch{return false}
    finally{this.polling=false}
  }
  async uploadPhoto(cid,blob){if(!this.shopId)throw new ApiFailure('매장 선택이 필요합니다.');if(blob.size>3*1024*1024)throw new ApiFailure('사진은 3MB 이하로 압축해서 저장하세요.');
    const p=this.shopId+'/'+String(cid).replace(/[^A-Za-z0-9_-]/g,'')+'/'+crypto.randomUUID()+'.jpg';
    await this.ensureSession();await this.raw('/storage/v1/object/ongeol-private/'+p,{method:'POST',payload:blob,headers:{'Content-Type':'image/jpeg','x-upsert':'false'}});return p;
  }
  async photoUrl(path){await this.ensureSession();const j=await this.raw('/storage/v1/object/sign/ongeol-private/'+path,{method:'POST',payload:{expiresIn:3600}});
    const url=j?.signedURL||j?.signedUrl||'';if(!url)return '';
    if(url.startsWith('https://'))return url;
    return this.base+(url.startsWith('/storage/v1')?'':'/storage/v1')+(url.startsWith('/')?'':'/')+url;
  }
  async hydratePhotos(data,onlyMissing=false){if(!Array.isArray(data.photos))return;
    await Promise.all(data.photos.map(async p=>{if(p.storagePath&&!(onlyMissing&&p.dataUrl)){try{p.dataUrl=await this.photoUrl(p.storagePath)}catch{p.dataUrl='';}}}));
  }
  async analyze(){throw new ApiFailure('LLM 연결은 다음 단계에서 활성화합니다. 상담 내용은 직접 입력할 수 있습니다.');}
  async transcribe(){throw new ApiFailure('STT 연결은 다음 단계에서 활성화합니다. 녹음은 파일로 보관할 수 있습니다.');}
}
