'use strict';
const WISH_API='https://seoul-registration-api.jky95k8szm.chatgpt.site/api/wishes';
const $=id=>document.getElementById(id);
let wishes=[],comments=[],loading=false,busy=false,generation=0;
const drafts=new Map(),opened=new Set(),requests=new Map();
const dayLabel=day=>day===0?'都可以，一起討論':'Day '+day;
function el(tag,className,text){const node=document.createElement(tag);if(className)node.className=className;if(text!==undefined)node.textContent=text;return node;}
function message(target,text,kind=''){target.textContent=text;target.dataset.kind=kind;}
function stamp(value){const date=new Date(value);return Number.isNaN(date.getTime())?'':date.toLocaleString('zh-TW',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',hour12:false,timeZone:'Asia/Seoul'})+'（韓國時間）';}
function textValue(value,label,max){const text=value.trim();if(!text||Array.from(text).length>max)throw new Error(label+'請填寫 1–'+max+' 個字。');return text;}
function setBusy(value){busy=value;document.querySelectorAll('form input,form textarea,form select').forEach(input=>input.disabled=value);document.querySelectorAll('button[data-write],#wish-form button[type=submit]').forEach(button=>button.disabled=value);}
async function api(payload){
 const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),12000);
 try{
  const response=await fetch(WISH_API,{credentials:'omit',cache:'no-store',signal:controller.signal,...(payload?{method:'POST',headers:{'Content-Type':'text/plain;charset=UTF-8'},body:JSON.stringify(payload)}:{})});
  const data=await response.json();if(!response.ok||data.ok!==true)throw new Error(data.message||'暫時無法連線，請稍後重試。');return data;
 }catch(error){if(error.name==='AbortError')throw new Error('連線逾時，請再試一次；相同內容重送不會重複新增。');throw error;}
 finally{clearTimeout(timer);}
}
function requestFor(key,values){const signature=JSON.stringify(values),previous=requests.get(key);if(previous?.signature===signature)return previous.payload;const payload={...values,id:crypto.randomUUID()};requests.set(key,{signature,payload});return payload;}
function field(form,id,label,tag,max,value=''){
 const labelNode=el('label','',label);labelNode.htmlFor=id;const input=el(tag);input.id=id;input.name=tag==='input'?'author':'body';input.required=true;input.maxLength=max*2;input.value=value;if(tag==='textarea')input.rows=3;else input.autocomplete='off';form.append(labelNode,input);return input;
}
function render(){
 const target=$('wish-list'),filter=$('day-filter').value;
 $('wish-count').textContent=wishes.length+' 則';
 target.replaceChildren();
 const visible=wishes.filter(w=>filter==='all'||String(w.day)===filter);
 if(!visible.length){const empty=el('div','empty-state');empty.append(el('h3','',wishes.length?'這一天還有空白，等你的靈感。':'第一個旅行願望，會是什麼？'),el('p','',wishes.length?'換個天數看看，或投下一個新願望。':'想去的地方、想吃的料理，都可以從這裡開始。'));target.append(empty);return;}
 for(const wish of visible){
  const article=el('article','wish-card');article.id='wish-'+wish.id;
  const titleNode=el('h3','',wish.title),bodyNode=el('p','wish-body',wish.body);titleNode.translate=false;bodyNode.translate=false;article.append(el('span','wish-day',dayLabel(wish.day)),titleNode,bodyNode);
  const byline=el('div','byline');byline.append(Object.assign(el('strong','',wish.author),{translate:false}),el('span','',stamp(wish.createdAt)));article.append(byline);
  const replies=comments.filter(c=>c.wishId===wish.id),actions=el('div','wish-actions');
  const toggle=el('button','secondary','留言討論 · '+replies.length);toggle.type='button';toggle.setAttribute('aria-expanded',String(opened.has(wish.id)));toggle.setAttribute('aria-controls','reply-form-'+wish.id);
  const remove=el('button','delete-button','刪除願望');remove.type='button';remove.dataset.write='';remove.setAttribute('aria-label','刪除願望：'+wish.title);remove.addEventListener('click',()=>removeItem('delete_wish',wish.id,wish.title));actions.append(toggle,remove);article.append(actions);
  const repliesNode=el('div','replies');
  for(const comment of replies){
   const reply=el('div','reply'),meta=el('div','byline');meta.append(Object.assign(el('strong','',comment.author),{translate:false}),el('span','',stamp(comment.createdAt)));
   const del=el('button','delete-button','刪除');del.type='button';del.dataset.write='';del.setAttribute('aria-label','刪除留言：'+comment.author);del.addEventListener('click',()=>removeItem('delete_comment',comment.id,comment.author+' 的留言'));meta.append(del);reply.append(meta,Object.assign(el('p','',comment.body),{translate:false}));repliesNode.append(reply);
  }
  article.append(repliesNode);
  const form=el('form','reply-form');form.id='reply-form-'+wish.id;form.autocomplete='off';form.hidden=!opened.has(wish.id);
  const draft=drafts.get(wish.id)||{author:'',body:''};
  const author=field(form,'reply-author-'+wish.id,'姓名／暱稱','input',40,draft.author),body=field(form,'reply-body-'+wish.id,'回覆這個願望','textarea',500,draft.body);
  const keep=()=>drafts.set(wish.id,{author:author.value,body:body.value});author.addEventListener('input',keep);body.addEventListener('input',keep);
  const submit=el('button','primary','送出留言');submit.type='submit';submit.dataset.write='';const status=el('p','message');status.setAttribute('role','status');form.append(submit,status);
  toggle.addEventListener('click',()=>{form.hidden=!form.hidden;toggle.setAttribute('aria-expanded',String(!form.hidden));if(form.hidden)opened.delete(wish.id);else{opened.add(wish.id);author.focus();}});
  form.addEventListener('submit',async event=>{
   event.preventDefault();if(busy)return;
   try{
    const values={action:'comment',wishId:wish.id,author:textValue(author.value,'暱稱',40),body:textValue(body.value,'留言',500)};
    setBusy(true);message(status,'正在送出留言…');const data=await api(requestFor(wish.id,values));
    generation++;comments=[...comments.filter(c=>c.id!==data.comment.id),data.comment];drafts.delete(wish.id);requests.delete(wish.id);render();message($('list-message'),'留言已送出。','success');synced();
   }catch(error){message(status,error.message,'error');}finally{setBusy(false);}
  });
  article.append(form);target.append(article);
 }
 setBusy(busy);
}
function synced(){$('sync-status').textContent='已同步 '+new Date().toLocaleTimeString('zh-TW',{hour:'2-digit',minute:'2-digit',hour12:false});}
async function load(){
 if(loading||busy)return;loading=true;$('refresh').disabled=true;const version=generation;
 $('sync-status').textContent='正在更新願望…';
 try{const data=await api();if(version!==generation)return;wishes=data.wishes;comments=data.comments;render();synced();}
 catch(error){$('sync-status').textContent='連線未完成，可再按重新整理。';message($('list-message'),error.message,'error');}
 finally{loading=false;$('refresh').disabled=false;}
}
async function removeItem(action,id,title){
 if(busy)return;const dialog=$('delete-dialog');$('delete-title').textContent=action==='delete_wish'?'刪除這則願望？':'刪除這則留言？';const originalTitle=el('span','',title);originalTitle.translate=false;$('delete-copy').replaceChildren(originalTitle,el('span','',action==='delete_wish'?' 與底下留言將一起移除。':' 將從討論中移除。'));
 dialog.returnValue='cancel';const confirmed=new Promise(resolve=>dialog.addEventListener('close',()=>resolve(dialog.returnValue==='delete'),{once:true}));dialog.showModal();if(!await confirmed||busy)return;
 setBusy(true);
 try{await api({action,id});generation++;if(action==='delete_wish'){wishes=wishes.filter(w=>w.id!==id);comments=comments.filter(c=>c.wishId!==id);drafts.delete(id);opened.delete(id);}else comments=comments.filter(c=>c.id!==id);render();synced();message($('list-message'),'已刪除。','success');}
 catch(error){message($('list-message'),error.message,'error');}finally{setBusy(false);}
}
$('wish-form').addEventListener('submit',async event=>{
 event.preventDefault();if(busy)return;
 const status=$('wish-message');
 try{
  const values={action:'wish',author:textValue($('wish-author').value,'暱稱',40),title:textValue($('wish-title').value,'標題',80),day:Number($('wish-day').value),body:textValue($('wish-body').value,'願望內容',1000)};
  setBusy(true);message(status,'正在送出願望…');const data=await api(requestFor('wish',values));
  generation++;wishes=[data.wish,...wishes.filter(w=>w.id!==data.wish.id)];requests.delete('wish');$('wish-form').reset();$('day-filter').value='all';render();synced();message(status,'願望已送出，等旅伴一起聊聊！','success');
 }catch(error){message(status,error.message,'error');}finally{setBusy(false);}
});
$('day-filter').addEventListener('change',render);
$('refresh').addEventListener('click',()=>{message($('list-message'),'');void load();});
setInterval(()=>{if(!document.hidden&&!/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName||''))void load();},60000);
void load();
