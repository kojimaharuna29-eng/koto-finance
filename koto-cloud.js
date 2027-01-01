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
async function safetyBackup(){await putLocal('cloudSafetyBackupV1',{version:1,rows:structuredClone(rows),savedAt:new Date().toISOString()});}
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
 blocked=false;status('同步完成・本機 '+rows.length.toLocaleString()+' 筆（版本 '+meta.revision+'）','雲端已同步 · '+rows.length.toLocaleString()+' 筆');return true;
}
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
  let accounts=uniq(rows.filter(r=>r.v[1]===p.currency).map(r=>r.v[0]));
  for(const a of accounts)opt(ac,a,a);if(accounts.includes(p.accountHint))ac.value=p.accountHint;
  const pairs=[...new Map(rows.filter(r=>r.v[2]===p.type&&r.v[3]&&r.v[4]).map(r=>[JSON.stringify([r.v[3],r.v[4]]),[r.v[3],r.v[4]]])).values()].sort((a,b)=>(a[0]+'/'+a[1]).localeCompare(b[0]+'/'+b[1],'zh-Hant'));
  for(const pair of pairs)opt(ca,JSON.stringify(pair),pair.join('／'));
  const suggested=pairs.filter(x=>x[0]==='代購'||x[1]==='代購'||x[1]==='國際運費');if(suggested.length===1)ca.value=JSON.stringify(suggested[0]);
  const btn=document.createElement('button');btn.type='button';btn.className='primary';btn.textContent='確認入帳';btn.disabled=!linked()||blocked;
  btn.onclick=()=>{const account=ac.value,category=ca.value;if(!account||!category)return alert('請確認帳戶與分類');run(async()=>{if(!await syncCore())throw Error('請先完成帳本同步');const existing=rows.find(r=>r.id===entry.entry_id|| (r.v[1]===p.currency&&r.v[5]!==''&&Number(r.v[5])===Number(p.amount)&&dateKey(r.v[10])===dateKey(p.date)&&(r.v[8]===p.name||(p.description?.match(/[A-Z]{2}\d{9}[A-Z]{2}/)&&r.v[13].includes(p.description.match(/[A-Z]{2}\d{9}[A-Z]{2}/)[0])))));
   if(existing){if(!confirm('帳本內已有相符交易，不會新增。確認將此待入帳項目標記完成？'))return;}
   else{
     if(!rows.some(r=>r.v[0]===account&&r.v[1]===p.currency))throw Error('帳戶已變更，請重新選擇');
     const pair=JSON.parse(category);if(!rows.some(r=>r.v[2]===p.type&&r.v[3]===pair[0]&&r.v[4]===pair[1]))throw Error('分類已變更，請重新選擇');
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
function requestSync(){if(!ready||!owner)return;if(busy||editor.open||detail.open||preview)return;run(async()=>{await syncCore();await inbox();});}
commit=async function(next){await rawCommit(next);if(owner){status('已儲存本機，等待雲端同步','本機已儲存｜待同步');setTimeout(requestSync,200);}};
el('kfLogin').addEventListener('submit',async e=>{e.preventDefault();if(!client)return status('雲端元件尚未載入，請重新開啟網站');if(working)return;const email=el('kfEmail').value.trim(),password=el('kfPassword').value;await run(async()=>{const data=ok(await client.auth.signInWithPassword({email,password}));el('kfPassword').value='';owner=data.user;currentHead=null;meta=await getLocal('cloudSyncMetaV1');ui();await syncCore();await inbox();});});
el('kfSync').onclick=()=>requestSync();
el('kfUpload').onclick=()=>run(async()=>{if(!owner)return;if(meta&&meta.owner!==owner.id)throw Error('此裝置曾連結其他帳戶，請勿上傳');const h=await head();if(h.initialized)throw Error('雲端已存在帳本，不會以本機覆蓋');if(!rows.length)throw Error('本機沒有歷史交易，請從原裝置上傳');if(!confirm('將目前 '+rows.length.toLocaleString()+' 筆本機帳務建立為雲端帳本？本機資料不會刪除。'))return;await safetyBackup();const snap=rows.slice(),hash=await digest(snap);await push(h,snap,hash);await syncCore();await inbox();});
el('kfDownload').onclick=()=>run(async()=>{const r=await remote(),hash=await digest(rows),rh=await digest(r.records);if(hash===rh){await remember(r.revision,rh);}else{if(rows.length&&!confirm('雲端有 '+r.records.length.toLocaleString()+' 筆，本機有 '+rows.length.toLocaleString()+' 筆。將先下載本機 JSON 備份並保留本機安全副本，再載入雲端帳本。確認繼續？'))return;if(rows.length)backup();await pull(r,hash);}await syncCore();await inbox();});
el('kfLogout').onclick=()=>run(async()=>{ok(await client.auth.signOut({scope:'local'}));owner=null;currentHead=null;blocked=false;el('kfInboxItems').replaceChildren();status('已登出。此裝置的本機帳本仍保留。','雲端未登入｜本機資料保留');});
async function boot(){
 if(booted)return;if(!ready){setTimeout(boot,300);return;}booted=true;
 if(!window.supabase?.createClient){status('無法載入雲端登入元件；本機帳本仍可正常使用。','雲端元件未載入');return;}
 client=window.supabase.createClient(URL,KEY,{auth:{storageKey:'koto-finance-auth-v1',persistSession:true,autoRefreshToken:true,detectSessionInUrl:false}});
 meta=await getLocal('cloudSyncMetaV1');
 const session=ok(await client.auth.getSession()).session;owner=session?.user||null;ui();
 if(owner)requestSync();else status('請使用買賣 App 的帳號登入；本機資料不會刪除。','雲端尚未登入');
 client.auth.onAuthStateChange((event,session)=>{setTimeout(async()=>{const prev=owner?.id;owner=session?.user||null;if(prev!==owner?.id){currentHead=null;meta=await getLocal('cloudSyncMetaV1');}ui();if(owner&&(event==='SIGNED_IN'||event==='TOKEN_REFRESHED'))requestSync();else if(!owner)status('雲端尚未登入；本機帳本保留。','雲端未登入');},0);});
 window.addEventListener('online',requestSync);document.addEventListener('visibilitychange',()=>{if(!document.hidden)requestSync();});setInterval(()=>{if(!document.hidden)requestSync();},60000);
}
boot().catch(e=>status('雲端初始化失敗：'+e.message+'。本機資料仍保留。','雲端未就緒'));
})();