const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const COLUMNS='id,name,people,date,memo,participation,passport_submitted AS passportSubmitted,created_at AS createdAt';
const cors={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Methods':'GET,POST,OPTIONS','Access-Control-Allow-Headers':'Content-Type,Authorization','Access-Control-Max-Age':'86400','Cache-Control':'no-store','Content-Type':'application/json; charset=utf-8'};
function publicRow(row){return {...row,passportSubmitted:row.passportSubmitted===1||row.passportSubmitted===true};}
function reply(data,status=200){if(data.registration)data.registration=publicRow(data.registration);if(data.registrations)data.registrations=data.registrations.map(publicRow);return new Response(JSON.stringify(data),{status,headers:cors});}
function fail(message,code='invalid_request',status=400){const error=new Error(message);error.code=code;error.status=status;throw error;}
function validDate(date){if(typeof date!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(date))return false;const[y,m,d]=date.split('-').map(Number),v=new Date(Date.UTC(y,m-1,d));return y>=1900&&y<=2100&&v.getUTCFullYear()===y&&v.getUTCMonth()===m-1&&v.getUTCDate()===d;}
export function validate(input){
 if(!input||typeof input!=='object'||!UUID.test(input.id||''))fail('報名識別碼格式不正確。','invalid_id');
 if(input.website)fail('資料格式不正確。');
 const name=typeof input.name==='string'?input.name.trim():'';
 const memo=input.memo===undefined?'':typeof input.memo==='string'?input.memo.trim():null;
 const participation=input.participation===undefined?'joining':input.participation;
 const date=input.date===undefined?'':input.date;
 if(input.passportSubmitted!==undefined&&typeof input.passportSubmitted!=='boolean')fail('交件狀態格式不正確。','invalid_passport_status');
 const passportSubmitted=participation==='joining'&&input.passportSubmitted===true;
 const people=typeof input.people==='number'?input.people:typeof input.people==='string'&&/^\d{1,2}$/.test(input.people)?Number(input.people):NaN;
 if(!name||Array.from(name).length>40||/[\u0000-\u001f\u007f]/.test(name))fail('姓名請填寫 1–40 個字。','invalid_name');
 if(memo===null||Array.from(memo).length>200||/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(memo))fail('Memo 請在 200 個字元以內。','invalid_memo');
 if(participation!=='joining'&&participation!=='not_joining')fail('參加狀態不正確。','invalid_participation');
 if(!Number.isInteger(people)||(participation==='joining'?(people<1||people>99):people!==0))fail('人數格式不正確。','invalid_people');
 if(typeof date!=='string'||(participation==='not_joining'?date!=='':date!==''&&!validDate(date)))fail('希望日期格式不正確。','invalid_date');
 return{id:input.id.toLowerCase(),name,people,date,memo,participation,passportSubmitted};
}
function equal(a,b){return['id','name','people','date','memo','participation'].every(key=>a[key]===b[key])&&Boolean(a.passportSubmitted)===Boolean(b.passportSubmitted);}
function insert(db,row){return db.prepare('INSERT OR IGNORE INTO registrations(id,name,people,date,memo,participation,passport_submitted,created_at) VALUES(?,?,?,?,?,?,?,?)').bind(row.id,row.name,row.people,row.date,row.memo,row.participation,Number(row.passportSubmitted),row.createdAt);}
function textField(value,label,max){
 if(typeof value!=='string'||!value.trim()||Array.from(value.trim()).length>max||/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value))fail(label+'請填寫 1–'+max+' 個字。','invalid_field');
 return value.trim();
}
const WISH_COLUMNS='id,author,title,day,body,created_at AS createdAt';
const COMMENT_COLUMNS='id,wish_id AS wishId,author,body,created_at AS createdAt';
async function wishes(request,db){
 if(request.method==='GET'){
  const [w,c]=await Promise.all([db.prepare('SELECT '+WISH_COLUMNS+' FROM trip_wishes ORDER BY created_at DESC,id').all(),db.prepare('SELECT '+COMMENT_COLUMNS+' FROM wish_comments ORDER BY created_at,id').all()]);
  return reply({ok:true,wishes:w.results,comments:c.results});
 }
 if(request.method!=='POST')return reply({ok:false,error:'method_not_allowed'},405);
 const raw=await request.text();if(raw.length>8192)fail('內容過長。','invalid_body');
 let input;try{input=JSON.parse(raw);}catch{fail('資料格式不正確。','invalid_body');}
 if(!input||typeof input!=='object'||!UUID.test(input.id||''))fail('識別碼格式不正確。','invalid_id');
 const id=input.id.toLowerCase();
 if(input.action==='delete_wish'){
  await db.batch([db.prepare('DELETE FROM wish_comments WHERE wish_id=?').bind(id),db.prepare('DELETE FROM trip_wishes WHERE id=?').bind(id)]);
  return reply({ok:true,deleted:true});
 }
 if(input.action==='delete_comment'){
  await db.prepare('DELETE FROM wish_comments WHERE id=?').bind(id).run();return reply({ok:true,deleted:true});
 }
 if(input.website)fail('資料格式不正確。','invalid_body');
 const author=textField(input.author,'暱稱',40),createdAt=new Date().toISOString();
 if(input.action==='wish'){
  const title=textField(input.title,'標題',80),body=textField(input.body,'願望內容',1000),day=input.day;
  if(!Number.isInteger(day)||day<0||day>6)fail('請選擇希望安排的天數。','invalid_day');
  await db.prepare('INSERT OR IGNORE INTO trip_wishes(id,author,title,day,body,created_at) SELECT ?,?,?,?,?,? WHERE (SELECT COUNT(*) FROM trip_wishes)<200').bind(id,author,title,day,body,createdAt).run();
  const saved=await db.prepare('SELECT '+WISH_COLUMNS+' FROM trip_wishes WHERE id=?').bind(id).first();
  if(!saved)fail('許願池已滿，請先整理願望。','capacity_reached',409);
  if(saved.author!==author||saved.title!==title||saved.body!==body||saved.day!==day)fail('識別碼已被使用。','id_conflict',409);
  return reply({ok:true,wish:saved});
 }
 if(input.action==='comment'){
  if(!UUID.test(input.wishId||''))fail('願望識別碼格式不正確。','invalid_id');
  const wishId=input.wishId.toLowerCase(),body=textField(input.body,'留言',500);
  if(!await db.prepare('SELECT id FROM trip_wishes WHERE id=?').bind(wishId).first())fail('願望已被刪除，請重新整理。','not_found',404);
  await db.prepare('INSERT OR IGNORE INTO wish_comments(id,wish_id,author,body,created_at) SELECT ?,?,?,?,? WHERE EXISTS(SELECT 1 FROM trip_wishes WHERE id=?) AND (SELECT COUNT(*) FROM wish_comments)<2000').bind(id,wishId,author,body,createdAt,wishId).run();
  const saved=await db.prepare('SELECT '+COMMENT_COLUMNS+' FROM wish_comments WHERE id=?').bind(id).first();
  if(!saved)fail('暫時無法新增留言，請重新整理後重試。','capacity_reached',409);
  if(saved.wishId!==wishId||saved.author!==author||saved.body!==body)fail('識別碼已被使用。','id_conflict',409);
  return reply({ok:true,comment:saved});
 }
 fail('不支援的操作。','invalid_action');
}

export default {async fetch(request,env){
 if(request.method==='OPTIONS')return new Response(null,{status:204,headers:cors});
 try{
 const url=new URL(request.url),db=env.DB;
 if(!db)return reply({ok:false,error:'unavailable',message:'服務尚未就緒。'},503);
 if(url.pathname==='/api/wishes')return await wishes(request,db);
 if(url.pathname==='/api/import'){
  if(request.method!=='POST')return reply({ok:false,error:'method_not_allowed'},405);
  if(!env.MIGRATION_TOKEN||request.headers.get('Authorization')!=='Bearer '+env.MIGRATION_TOKEN)return reply({ok:false,error:'forbidden'},403);
  const body=await request.text();if(body.length>4000000)fail('匯入資料過大。');const input=JSON.parse(body);
  if(!Array.isArray(input.registrations)||input.registrations.length>5000)fail('匯入格式不正確。');
  const rows=input.registrations.map(raw=>{const row=validate(raw);if(typeof raw.createdAt!=='string'||!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(raw.createdAt)||!Number.isFinite(Date.parse(raw.createdAt)))fail('送出時間不正確。');return{...row,createdAt:raw.createdAt};});
  for(let i=0;i<rows.length;i+=100)await db.batch(rows.slice(i,i+100).map(row=>insert(db,row)));
  return reply({ok:true,imported:rows.length});
 }
 if(url.pathname!=='/api/registrations'&&url.pathname!=='/')return reply({ok:false,error:'not_found'},404);
 if(request.method==='GET'){
  const action=url.searchParams.get('action')||'list';
  if(action==='list'){const data=await db.prepare('SELECT '+COLUMNS+' FROM registrations ORDER BY created_at DESC,id').all();return reply({ok:true,registrations:data.results,total:data.results.length,serverTime:new Date().toISOString()});}
  if(action==='status'){const id=url.searchParams.get('id');if(!UUID.test(id||''))fail('報名識別碼格式不正確。','invalid_id');const registration=await db.prepare('SELECT '+COLUMNS+' FROM registrations WHERE id=?').bind(id.toLowerCase()).first();return reply(registration?{ok:true,found:true,registration}:{ok:true,found:false});}
  fail('不支援的操作。','invalid_action');
 }
 if(request.method!=='POST')return reply({ok:false,error:'method_not_allowed'},405);
 const body=await request.text();if(body.length>4096)fail('資料過大。');let input;try{input=JSON.parse(body);}catch{fail('資料格式不正確。');}
 if(!input||typeof input!=='object')fail('資料格式不正確。');
 const action=input.action||'register';
 if(action==='delete'){
  if(!UUID.test(input.id||'')||!UUID.test(input.requestId||''))fail('識別碼格式不正確。','invalid_id');
  await db.prepare('DELETE FROM registrations WHERE id=?').bind(input.id.toLowerCase()).run();return reply({ok:true,found:false,deleted:true});
 }
 if(action==='update'){
  const row=validate(input);
  if(!input.expected||input.expected.id!==row.id)fail('缺少原始回覆，請重新整理後再編輯。','invalid_expected');
  const expected=validate(input.expected),find=()=>db.prepare('SELECT '+COLUMNS+' FROM registrations WHERE id=?').bind(row.id).first();
  const existing=await find();
  if(!existing)fail('這筆回覆已被刪除，請重新整理名單。','not_found',404);
  if(equal(existing,row))return reply({ok:true,registration:existing});
  if(!equal(existing,expected))fail('這筆回覆剛被修改，請重新整理後再編輯。','edit_conflict',409);
  await db.prepare('UPDATE registrations SET name=?,people=?,date=?,memo=?,participation=?,passport_submitted=? WHERE id=? AND name=? AND people=? AND date=? AND memo=? AND participation=? AND passport_submitted=?').bind(row.name,row.people,row.date,row.memo,row.participation,Number(row.passportSubmitted),row.id,expected.name,expected.people,expected.date,expected.memo,expected.participation,Number(expected.passportSubmitted)).run();
  const saved=await find();
  if(!saved)fail('這筆回覆已被刪除，請重新整理名單。','not_found',404);
  if(!equal(saved,row))fail('這筆回覆剛被修改，請重新整理後再編輯。','edit_conflict',409);
  return reply({ok:true,registration:saved});
 }
 if(action!=='register')fail('不支援的操作。','invalid_action');
 if(env.REGISTRATION_OPEN!=='true')fail('報名已截止。','registration_closed',403);
 const row=validate(input),find=()=>db.prepare('SELECT '+COLUMNS+' FROM registrations WHERE id=?').bind(row.id).first();
 const existing=await find();if(existing){if(!equal(existing,row))fail('識別碼已被使用。','id_conflict',409);return reply({ok:true,duplicate:true,registration:existing});}
 row.createdAt=new Date().toISOString();
 await db.prepare('INSERT OR IGNORE INTO registrations(id,name,people,date,memo,participation,passport_submitted,created_at) SELECT ?,?,?,?,?,?,?,? WHERE (SELECT COUNT(*) FROM registrations)<5000').bind(row.id,row.name,row.people,row.date,row.memo,row.participation,Number(row.passportSubmitted),row.createdAt).run();
 const saved=await find();if(!saved)fail('名單已達容量。','capacity_reached',409);if(!equal(saved,row))fail('識別碼已被使用。','id_conflict',409);
 return reply({ok:true,registration:saved});
 }catch(error){return reply({ok:false,error:error.code||'service_unavailable',message:error.code?error.message:'暫時無法處理，請稍後重試。'},error.status||503);}
}};
