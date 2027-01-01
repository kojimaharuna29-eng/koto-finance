(function(){
'use strict';
const URL='https://YOUR_PROJECT.supabase.co', KEY="REPLACE_WITH_SUPABASE_PUBLISHABLE_KEY";
const el=id=>document.getElementById(id);
let client=null, owner=null, meta=null, currentHead=null, working=false, queued=false, booted=false, blocked=false;
const rawCommit=commit;
function status(t,short){el('kfStatus').textContent=t;el('kfCloudBadge').textContent=short||t;}
function ui(){el('kfLogin').hidden=!!owner;el('kfSignedIn').hidden=!owner;el('kfOwner').textContent=owner?'已登入：'+(owner.email||'已驗證帳號'):'';el('kfSync').disabled=working;el('kfUpload').hidden=!(owner&&currentHead&&!currentHead.initialized&&(!meta||meta.owner===owner.id));el('kfDownload').hidden=!(owner&&currentHead&&currentHead.initialized);el('kfUpload').disabled=working;el('kfDownload').disabled=working;el('kfLogout').disabled=working;el('kfInbox').hidden=!owner;}
function getLocal(k){return new Promise((ok,no)=>{let q=db.transaction('ledger').objectStore('ledger').get(k);q.onsuccess=()=>ok(q.result);q.onerror=()=>no(q.error);});}
function putLocal(k,v){return new Promise((ok,no)=>{let t=db.transaction('ledger','readwrite');t.objectStore('ledger').put(v,k);t.oncomplete=ok;t.onerror=()=>no(t.error);t.onabort=()=>no(t.error);});}
function canon(v){if(v===null||typeof v!=='object')return JSON.stringify(v);if(Array.isArray(v))return '['+v.map(canon).join(',')+']';return '{'+Object.keys(v).sort().map(k=>JSON.stringify(k)+':'+canon(v[k])).join(',')+'}';}
async function digest(a){let b=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(canon(a)));return Array.from(new Uint8Array(b),n=>n.toString(16).padStart(2,'0')).join('');}
function validRows(a){return Array.isArray(a)&&a.every(r=>r&&typeof r.id==='string'&&/^[a-z0-9-]+$/i.test(r.id)&&validate(r.v))&&new Set(a.map(r=>r.id)).size===a.length;}
function ok(r){if(r.error)throw Error(r.error.message);return r.data;}
function linked(){return !!(owner&&meta&&meta.owner===owner.id&&Number.isSafeInteger(meta.revision)&&typeof meta.hash==='string');}
async function head(){if(!owner)throw Error('請先登入');let h=ok(await client.from('koto_finance_cloud').select('revision,initialized').eq('user_id',owner.id).maybeSingle());if(!h)throw Error('此帳號尚未獲授權使用 KOTO Finance 雲端');h.revision=Number(h.revision);if(!Number.isSafeInteger(h.revision))throw Error('版本資料無效');currentHead=h;ui();return h;}
async function remote(){let r=ok(await client.from('koto_finance_cloud').select('records,revision,initialized').eq('user_id',owner.id).single());if(!r.initialized||!validRows(r.records))throw Error('雲端帳本尚未初始化或格式不符');r.revision=Number(r.revision);return r;}
async function remember(rev,hash){let m={owner:owner.id,revision:rev,hash};await putLocal('cloudSyncMetaV1',m);meta=m;currentHead={revision:rev,initialized:true};blocked=false;ui();}
async function safetyBackup(){await putLocal('cloudSafetyBackupV1',{...structuredClone(typeof fullBackup==='function'?fullBackup():{version:1,rows}),savedAt:new Date().toISOString()});}
async function push(h,snapshot,hash){
 if(!owner||!validRows(snapshot))throw Error('本機帳本格式無效，已停止上傳');
 const r=ok(await client.from('koto_finance_cloud').update({records:snapshot,initialized:true,revision:h.revision+1,updated_at:new Date().toISOString()}).eq('user_id',owner.id).eq('revision',h.revision).select('revision').maybeSingle());
 if(!r)throw Error('其他裝置已更新雲端，未覆蓋任何資料；請重新同步');
 await remember(Number(r.revision),hash);
}
async function pull(r,expectedLocalHash){
 if(editor.open||detail.open||busy||preview)throw Error('請先關閉編輯或匯入畫面，再同步');
 if(await digest(rows)!==expectedLocalHash)throw Error('本機資料剛剛已變更，未覆蓋，請重新同步');
 await safetyBackup();
 if(await digest(rows)!==expectedLocalHash)throw Error('本機資料剛剛已變更，未覆蓋');
 await rawCommit(r.records);
 await remember(r.revision,await digest(r.records));
}
async function syncCore(){
 if(!ready||!owner)return false;
 const h=await head();
 if(!linked()){
   blocked=true;
   status(h.initialized?'雲端已有帳本。請選擇下載雲端帳本；若此裝置有資料，會先備份，不會自動覆蓋。':'首次同步：請在保存完整歷史交易的裝置按「首次上傳本機帳本」。','等待首次同步｜本機資料保留');
   return false;
 }
 if(!h.initialized)throw Error('雲端未初始化，已停止同步');
 const snapshot=rows.slice(), hash=await digest(snapshot);
 if(h.revision===meta.revision){
   if(hash!==meta.hash)await push(h,snapshot,hash);
 }else{
   const r=await remote(), rh=await digest(r.records);
   if(rh===hash){await remember(r.revision,hash);}
   else if(hash===meta.hash){await pull(r,hash);}
   else{blocked=true;status('本機與雲端皆有新變更。兩份資料都已保留，請先匯出本機備份，再決定是否下載雲端帳本。','同步衝突｜資料保留');return false;}
 }
 blocked=false;status('交易同步完成・本機 '+rows.length.toLocaleString()+' 筆（版本 '+meta.revision+'）','雲端已同步 · '+rows.length.toLocaleString()+' 筆');await syncCatalog();return true;
}

/* Independent settings state; never writes koto_finance_cloud.records. */
const CATALOG_TABLE='koto_finance_settings_cloud',CATALOG_META='catalogSyncMetaV1';
let catalogTimer=null,catalogConflict=false,catalogOwnerMismatch=false;
function catalogMessage(t,conflict=false){catalogConflict=conflict;const p=el('kfCatalogPanel'),s=el('kfCatalogStatus'),v=el('kfCatalogConflict');if(!p||!s||!v)return;p.hidden=!owner;s.textContent=t;v.hidden=!conflict||!owner;}
function sameOwner(id){if(!owner||owner.id!==id)throw Error('登入帳號已變更，已停止設定同步')}
async function catalogHead(id){const r=ok(await client.from(CATALOG_TABLE).select('settings,revision').eq('user_id',id).maybeSingle());sameOwner(id);if(!r)return null;r.revision=Number(r.revision);if(!Number.isSafeInteger(r.revision)||r.revision<1)throw Error('設定版本格式無效');r.settings=normalizeCatalog(r.settings);return r}
async function catalogRemember(id,revision,hash){sameOwner(id);await putLocal(CATALOG_META,{owner:id,revision,hash});sameOwner(id);}
async function catalogWrite(id,remote,data,hash){
 sameOwner(id);let payload={settings:data,revision:remote?remote.revision+1:1,updated_at:new Date().toISOString()},result;
 if(remote)result=ok(await client.from(CATALOG_TABLE).update(payload).eq('user_id',id).eq('revision',remote.revision).select('revision').maybeSingle());
 else {const response=await client.from(CATALOG_TABLE).insert({user_id:id,...payload}).select('revision').single();if(response.error?.code==='23505')throw Error('其他裝置已建立設定；請重新同步');result=ok(response)}
 if(!result)throw Error('其他裝置已更新設定，未覆蓋；請重新同步');
 sameOwner(id);await catalogRemember(id,Number(result.revision),hash)
}
async function catalogPull(id,remote,expectedHash){
 let now=await digest(catalogSnapshot());sameOwner(id);if(now!==expectedHash||catalogBusy())throw Error('本機設定剛剛已變更，已停止下載');
 await putLocal('catalogSafetyBackupV1',{savedAt:new Date().toISOString(),settings:catalogSnapshot()});let current=catalogSnapshot();if(await digest(current)!==expectedHash||canon(catalogSnapshot())!==canon(current)||catalogBusy())throw Error('本機設定剛剛已變更，已停止下載');
 sameOwner(id);await applyCatalog(remote.settings);await catalogRemember(id,remote.revision,await digest(remote.settings));
}
async function syncCatalog(){
 if(!owner||!ready||!linked()||!el('kfCatalogPanel')||typeof catalogSnapshot!=='function')return;const id=owner.id;
 if(catalogBusy()){catalogMessage('設定待同步（編輯完成後會自動重試）');return}
 try{
 const local=catalogSnapshot(),lh=await digest(local),m=await getLocal(CATALOG_META),r=await catalogHead(id);
 if((m&&m.owner!==id)||catalogOwnerMismatch){catalogMessage('此裝置的設定可能屬於另一帳號。請選擇使用雲端設定，或備份後手動上傳本機設定。',true);return}
 if(!r){await catalogWrite(id,null,local,lh);catalogMessage('帳戶、分類及設定已同步');return}
 const rh=await digest(r.settings);
 if(rh===lh){await catalogRemember(id,r.revision,lh);catalogMessage('帳戶、分類及設定已同步');return}
 if(!m){
   // First use on a second device: retain the remote settings, union only missing local entries.
   const merged=catalogWithRows(catalogMerge(r.settings,local),rows),mh=await digest(merged);
   if(canon(catalogSnapshot())!==canon(local)||catalogBusy())throw Error('本機設定正在修改');
   await putLocal('catalogSafetyBackupV1',{savedAt:new Date().toISOString(),settings:local});
   if(canon(catalogSnapshot())!==canon(local)||catalogBusy())throw Error('本機設定正在修改');
   sameOwner(id);await applyCatalog(merged);
   if(mh===rh)await catalogRemember(id,r.revision,rh);else await catalogWrite(id,r,merged,mh);
   catalogMessage('帳戶、分類及設定已同步');return;
 }
 if(r.revision===m.revision&&rh===m.hash){if(lh!==m.hash)await catalogWrite(id,r,local,lh);else await catalogRemember(id,r.revision,rh);}
 else if(lh===m.hash){await catalogPull(id,r,lh);}
 else if(rh===m.hash){await catalogWrite(id,r,local,lh);}
 else {catalogMessage('設定同步衝突：本機與雲端皆有變更，兩份均保留。請先備份，再選擇要保留的設定版本。',true);return}
 catalogMessage('帳戶、分類及設定已同步');
 }catch(e){catalogMessage('設定同步待處理：'+(e.message||e)+'（本機設定保留）')}
}
async function resolveCatalog(useCloud){
 if(!linked()||!owner)throw Error('請先完成交易帳本同步');if(catalogBusy())throw Error('請先關閉編輯畫面');
 const id=owner.id,local=catalogSnapshot(),lh=await digest(local),remote=await catalogHead(id);
 if(useCloud){
   if(!confirm(remote?'用雲端帳戶／分類／設定取代本機設定？會先下載完整 JSON 備份，交易不變。':'雲端尚無設定。是否備份後清除本機獨立設定並從目前交易重新建立？交易不變。'))return;
   backup();if(remote)await catalogPull(id,remote,lh);else{
     await putLocal('catalogSafetyBackupV1',{savedAt:new Date().toISOString(),settings:local});
     if(canon(catalogSnapshot())!==canon(local)||catalogBusy())throw Error('本機設定正在修改');
     const empty=catalogWithRows({version:1,accounts:[],categories:{},ledgerMeta:{startedLocally:false},preferences:{}},rows);await applyCatalog(empty);await catalogWrite(id,null,empty,await digest(empty));
   }
 }else{
   if(!confirm('上傳本機帳戶／分類／設定，取代雲端設定？兩份設定先保留於本機，交易不變。'))return;
   backup();await putLocal('catalogConflictBackupV1',{savedAt:new Date().toISOString(),local,remote:remote?.settings??null});await catalogWrite(id,remote,local,lh);
 }
 catalogOwnerMismatch=false;catalogMessage('帳戶、分類及設定已同步');
}
window.kfCatalogChanged=()=>{clearTimeout(catalogTimer);catalogTimer=setTimeout(requestSync,350)};
if(el('kfCatalogPull'))el('kfCatalogPull').onclick=()=>run(async()=>{try{await resolveCatalog(true)}catch(e){catalogMessage('設定同步待處理：'+e.message,true)}});
if(el('kfCatalogPush'))el('kfCatalogPush').onclick=()=>run(async()=>{try{await resolveCatalog(false)}catch(e){catalogMessage('設定同步待處理：'+e.message,true)}});

function opt(select,value,label){let o=document.createElement('option');o.value=value;o.textContent=label;select.append(o);}
function control(label,select){let e=document.createElement('label');e.textContent=label;e.append(select);return e;}
async function inbox(){
 if(!owner)return;
 const entries=ok(await client.from('koto_finance_inbox').select('entry_id,payload,created_at').eq('user_id',owner.id).is('applied_at',null).order('created_at',{ascending:true}));
 const host=el('kfInboxItems');host.replaceChildren();
 if(!entries.length){let p=document.createElement('p');p.className='note';p.textContent='目前沒有待入帳交易。';host.append(p);return;}
 for(const entry of entries){
  const p=entry.payload;
  if(!p||typeof p.name!=='string'||!Number.isFinite(Number(p.amount)))continue;
  const card=document.createElement('div');card.className='panel compact';
  const title=document.createElement('strong');title.textContent=p.name+'　'+p.currency+' '+Number(p.amount).toLocaleString('zh-TW');
  const desc=document.createElement('p');desc.className='note';desc.textContent=[p.date,p.merchant,p.description].filter(Boolean).join('｜');card.append(title,desc);
  const ac=document.createElement('select'),ca=document.createElement('select');opt(ac,'','選擇既有帳戶');opt(ca,'','選擇既有主／子類別');
  let accountNames=uniq([...rows.filter(r=>r.v[1]===p.currency).map(r=>r.v[0]),...(typeof accounts!=='undefined'?accounts.filter(a=>a.currency===p.currency).map(a=>a.name):[])]);
  for(const a of accountNames)opt(ac,a,a);if(accountNames.includes(p.accountHint))ac.value=p.accountHint;
  const availablePairs=[...rows.filter(r=>r.v[2]===p.type&&r.v[3]).map(r=>[r.v[3],r.v[4]]),...(typeof categories!=='undefined'?(categories[p.type]||[]).flatMap(c=>[[c.name,''],...c.subs.map(s=>[c.name,s])]):[])];const pairs=[...new Map(availablePairs.map(pair=>[JSON.stringify(pair),pair])).values()].sort((a,b)=>(a[0]+'/'+a[1]).localeCompare(b[0]+'/'+b[1],'zh-Hant'));
  for(const pair of pairs)opt(ca,JSON.stringify(pair),pair.filter(Boolean).join('／'));
  const suggested=pairs.filter(x=>x[0]==='代購'||x[1]==='代購'||x[1]==='國際運費');if(suggested.length===1)ca.value=JSON.stringify(suggested[0]);
  const btn=document.createElement('button');btn.type='button';btn.className='primary';btn.textContent='確認入帳';btn.disabled=!linked()||blocked;
  btn.onclick=()=>{const account=ac.value,category=ca.value;if(!account||!category)return alert('請確認帳戶與分類');run(async()=>{if(!await syncCore())throw Error('請先完成帳本同步');const existing=rows.find(r=>r.id===entry.entry_id|| (r.v[1]===p.currency&&r.v[5]!==''&&Number(r.v[5])===Number(p.amount)&&dateKey(r.v[10])===dateKey(p.date)&&(r.v[8]===p.name||(p.description?.match(/[A-Z]{2}\d{9}[A-Z]{2}/)&&r.v[13].includes(p.description.match(/[A-Z]{2}\d{9}[A-Z]{2}/)[0])))));
   if(existing){if(!confirm('帳本內已有相符交易，不會新增。確認將此待入帳項目標記完成？'))return;}
   else{
     if(!rows.some(r=>r.v[0]===account&&r.v[1]===p.currency)&&!(typeof accounts!=='undefined'&&accounts.some(a=>a.name===account&&a.currency===p.currency)))throw Error('帳戶已變更，請重新選擇');
     const pair=JSON.parse(category);if(!rows.some(r=>r.v[2]===p.type&&r.v[3]===pair[0]&&r.v[4]===pair[1])&&!(typeof categories!=='undefined'&&(categories[p.type]||[]).some(x=>x.name===pair[0]&&(!pair[1]||x.subs.includes(pair[1])))))throw Error('分類已變更，請重新選擇');
     const same=rows.some(r=>r.v[1]===p.currency&&Number(r.v[5])===Number(p.amount)&&dateKey(r.v[10])===dateKey(p.date));if(same&&!confirm('當天已有相同金額交易。請確認不是同一筆支出，再繼續。'))return;
     const v=[account,p.currency,p.type,pair[0],pair[1],String(p.amount),'','',p.name,p.merchant||'',p.date,'','',p.description||'','',''];if(!validate(v))throw Error('交易格式無效');
     await rawCommit([...rows,{id:entry.entry_id,v,source:'cloud',exported:false}]);if(!await syncCore())throw Error('交易已保存在本機，但尚未同步，請先完成同步');
   }
   ok(await client.from('koto_finance_inbox').update({applied_at:new Date().toISOString()}).eq('user_id',owner.id).eq('entry_id',entry.entry_id).is('applied_at',null));
   status('已確認入帳並同步：'+p.name,'雲端已同步');await inbox();
  });};
  card.append(control('帳戶（'+p.currency+'）',ac),control('分類',ca),btn);host.append(card);
 }
}
async function run(fn){
 if(working){queued=true;return;}
 working=true;ui();
 try{await fn();}catch(e){blocked=true;status('雲端同步未完成：'+(e.message||e)+'。本機資料仍保留。','同步待處理｜本機保留');}
 finally{working=false;ui();if(queued){queued=false;setTimeout(requestSync,150);}}
}
function requestSync(){if(!ready||!owner)return;if(typeof catalogBusy==='function'?catalogBusy():(busy||editor.open||detail.open||preview))return;run(async()=>{await syncCore();await inbox();});}
commit=async function(next){await rawCommit(next);if(owner){status('已儲存本機，等待雲端同步','本機已儲存｜待同步');setTimeout(requestSync,200);}};
el('kfLogin').addEventListener('submit',async e=>{e.preventDefault();if(!client)return status('雲端元件尚未載入，請重新開啟網站');if(working)return;const email=el('kfEmail').value.trim(),password=el('kfPassword').value;await run(async()=>{const data=ok(await client.auth.signInWithPassword({email,password}));el('kfPassword').value='';owner=data.user;currentHead=null;meta=await getLocal('cloudSyncMetaV1');catalogOwnerMismatch=!!(meta&&meta.owner!==owner.id);catalogMessage('等待交易帳本同步');ui();await syncCore();await inbox();});});
el('kfSync').onclick=()=>requestSync();
el('kfUpload').onclick=()=>run(async()=>{if(!owner)return;if(meta&&meta.owner!==owner.id)throw Error('此裝置曾連結其他帳戶，請勿上傳');const h=await head();if(h.initialized)throw Error('雲端已存在帳本，不會以本機覆蓋');if(!rows.length)throw Error('本機沒有歷史交易，請從原裝置上傳');if(!confirm('將目前 '+rows.length.toLocaleString()+' 筆本機帳務建立為雲端帳本？本機資料不會刪除。'))return;await safetyBackup();const snap=rows.slice(),hash=await digest(snap);await push(h,snap,hash);await syncCore();await inbox();});
el('kfDownload').onclick=()=>run(async()=>{const r=await remote(),hash=await digest(rows),rh=await digest(r.records);if(hash===rh){await remember(r.revision,rh);}else{if(rows.length&&!confirm('雲端有 '+r.records.length.toLocaleString()+' 筆，本機有 '+rows.length.toLocaleString()+' 筆。將先下載本機 JSON 備份並保留本機安全副本，再載入雲端帳本。確認繼續？'))return;if(rows.length)backup();await pull(r,hash);}await syncCore();await inbox();});
el('kfLogout').onclick=()=>run(async()=>{ok(await client.auth.signOut({scope:'local'}));owner=null;currentHead=null;blocked=false;catalogMessage('等待登入');el('kfInboxItems').replaceChildren();status('已登出。此裝置的本機帳本仍保留。','雲端未登入｜本機資料保留');});
async function boot(){
 if(booted)return;if(!ready){setTimeout(boot,300);return;}booted=true;
 if(!window.supabase?.createClient){status('無法載入雲端登入元件；本機帳本仍可正常使用。','雲端元件未載入');return;}
 client=window.supabase.createClient(URL,KEY,{auth:{storageKey:'koto-finance-auth-v1',persistSession:true,autoRefreshToken:true,detectSessionInUrl:false}});
 meta=await getLocal('cloudSyncMetaV1');
 const session=ok(await client.auth.getSession()).session;owner=session?.user||null;catalogOwnerMismatch=!!(owner&&meta&&meta.owner!==owner.id);catalogMessage('等待交易帳本同步');ui();
 if(owner)requestSync();else status('請使用買賣 App 的帳號登入；本機資料不會刪除。','雲端尚未登入');
 client.auth.onAuthStateChange((event,session)=>{setTimeout(async()=>{const prev=owner?.id;owner=session?.user||null;if(prev!==owner?.id){currentHead=null;meta=await getLocal('cloudSyncMetaV1');catalogOwnerMismatch=!!(owner&&meta&&meta.owner!==owner.id);catalogMessage('等待交易帳本同步');}ui();if(owner&&(event==='SIGNED_IN'||event==='TOKEN_REFRESHED'))requestSync();else if(!owner)status('雲端尚未登入；本機帳本保留。','雲端未登入');},0);});
 window.addEventListener('online',requestSync);document.addEventListener('visibilitychange',()=>{if(!document.hidden)requestSync();});setInterval(()=>{if(!document.hidden)requestSync();},60000);
}
boot().catch(e=>status('雲端初始化失敗：'+e.message+'。本機資料仍保留。','雲端未就緒'));
})();