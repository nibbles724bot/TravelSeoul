import {test} from 'node:test';import assert from 'node:assert/strict';import {DatabaseSync} from 'node:sqlite';import{readFileSync,readdirSync}from'node:fs';import worker from '../worker/index.js';
const ID='12345678-1234-4123-8123-123456789abc',REQUEST='12345678-1234-4123-8123-123456789abd';
function fixture(registrationOpen=true){const sql=new DatabaseSync(':memory:');for(const f of readdirSync('drizzle').filter(f=>f.endsWith('.sql')))sql.exec(readFileSync('drizzle/'+f,'utf8'));const db={prepare(query){return{bind(...args){return statement(args)},...statement([])};function statement(args){return{first:async()=>sql.prepare(query).get(...args)||null,all:async()=>({results:sql.prepare(query).all(...args)}),run:async()=>sql.prepare(query).run(...args)}}},batch:async statements=>Promise.all(statements.map(s=>s.run()))};const env={REGISTRATION_OPEN:registrationOpen?'true':'false',DB:db,MIGRATION_TOKEN:'private-import-key'};return async(method='GET',body,action='list',headers={})=>{const url='https://api.example/'+(action==='import'?'api/import':action==='wishes'?'api/wishes':'api/registrations?action='+action);const response=await worker.fetch(new Request(url,{method,headers,...(body===undefined?{}:{body:JSON.stringify(body)})}),env);return{status:response.status,headers:response.headers,data:method==='OPTIONS'?null:await response.json()}};}
const row={id:ID,name:'旅伴 <花>',people:2,date:'',memo:'=測試\n原文',participation:'joining',passportSubmitted:false};
test('real SQL preserves data, handles idempotency and conflicts, and allows public deletion',async()=>{const call=fixture();assert.equal((await call('POST',row)).data.registration.memo,row.memo);assert.equal((await call('POST',row)).data.duplicate,true);assert.equal((await call('POST',{...row,name:'不同'})).status,409);assert.equal((await call()).data.total,1);assert.equal((await call('POST',{action:'delete',id:ID,requestId:REQUEST})).data.deleted,true);assert.equal((await call()).data.total,0);assert.equal((await call('POST',{action:'delete',id:ID,requestId:REQUEST})).data.deleted,true);});
test('validates participation, optional dates, Unicode memo and protects SQL structure',async()=>{const call=fixture();assert.equal((await call('POST',{...row,date:'2027-02-30'})).status,400);assert.equal((await call('POST',{...row,memo:'😀'.repeat(201)})).status,400);assert.equal((await call()).data.total,0);assert.equal((await call('POST',{...row,name:"';DROP TABLE registrations;--",participation:'not_joining',people:0})).data.ok,true);assert.equal((await call()).data.total,1);});
test('private import preserves IDs and timestamps and rejects unauthorized imports',async()=>{const call=fixture(),rows=[{...row,createdAt:'2026-12-03T01:02:03.000Z'}];assert.equal((await call('POST',{registrations:rows},'import')).status,403);assert.equal((await call('POST',{registrations:rows},'import',{Authorization:'Bearer private-import-key'})).data.imported,1);assert.equal((await call('POST',{registrations:rows},'import',{Authorization:'Bearer private-import-key'})).data.imported,1);assert.deepEqual((await call()).data.registrations,rows);});
test('GET never deletes and CORS supports the GitHub Pages frontend',async()=>{const call=fixture();await call('POST',row);assert.equal((await call('GET',undefined,'delete')).status,400);assert.equal((await call()).data.total,1);const options=await call('OPTIONS');assert.equal(options.status,204);assert.equal(options.headers.get('Access-Control-Allow-Origin'),'*');});

test('updates preserve ID and creation time, support retries, optional date and participation',async()=>{
 const call=fixture();const original=(await call('POST',row)).data.registration;
 const updated={...row,action:'update',expected:original,name:'新名字',people:3,date:'2027-04-03',memo:'修改後'};
 const saved=(await call('POST',updated)).data.registration;
 assert.equal(saved.name,'新名字');assert.equal(saved.people,3);assert.equal(saved.createdAt,original.createdAt);
 assert.deepEqual((await call('POST',updated)).data.registration,saved);
 assert.equal((await call()).data.total,1);
 assert.equal((await call('POST',{...updated,expected:saved,date:''})).data.registration.date,'');
 const latest=(await call()).data.registrations[0];
 assert.equal((await call('POST',{...updated,expected:latest,participation:'not_joining',people:0,date:''})).data.registration.participation,'not_joining');
});
test('updates reject stale edits, invalid changes and deleted records without recreating them',async()=>{
 const call=fixture();await call('POST',row);
 const edit={...row,action:'update',expected:row,name:'其他人修改'};
 assert.equal((await call('POST',edit)).data.ok,true);
 assert.equal((await call('POST',{...edit,name:'舊畫面的修改'})).data.error,'edit_conflict');
 assert.equal((await call('POST',{...edit,date:'2027-02-30'})).status,400);
 assert.equal((await call('POST',{...edit,expected:null})).status,400);
 await call('POST',{action:'delete',id:ID,requestId:REQUEST});
 assert.equal((await call('POST',edit)).data.error,'not_found');assert.equal((await call()).data.total,0);
});

test('wishes and replies persist, retries do not duplicate, and deleting a wish removes its discussion',async()=>{
 const call=fixture(),wish={action:'wish',id:ID,author:'旅伴',title:'想看展覽',day:2,body:'美術館與咖啡'};
 const saved=await call('POST',wish,'wishes');assert.equal(saved.data.wish.day,2);
 assert.equal((await call('POST',wish,'wishes')).data.wish.id,ID);
 const comment={action:'comment',id:REQUEST,wishId:ID,author:'另一位',body:'我也想去！'};
 assert.equal((await call('POST',comment,'wishes')).data.comment.body,comment.body);
 await call('POST',comment,'wishes');
 const listed=(await call('GET',undefined,'wishes')).data;assert.equal(listed.wishes.length,1);assert.equal(listed.comments.length,1);
 assert.equal((await call('POST',{action:'delete_wish',id:ID},'wishes')).data.deleted,true);
 const empty=(await call('GET',undefined,'wishes')).data;assert.equal(empty.wishes.length,0);assert.equal(empty.comments.length,0);
 assert.equal((await call('POST',{...comment,id:ID},'wishes')).status,404);
});
test('wish validation rejects invalid days, long Unicode, ID collisions and orphan replies; comments delete independently',async()=>{
 const call=fixture(),wish={action:'wish',id:ID,author:'旅伴',title:'<script>alert(1)</script>',day:0,body:'<img src=x>'};
 assert.equal((await call('POST',{...wish,day:7},'wishes')).status,400);
 assert.equal((await call('POST',{...wish,body:'🌸'.repeat(1001)},'wishes')).status,400);
 assert.equal((await call('POST',wish,'wishes')).data.wish.title,wish.title);
 assert.equal((await call('POST',{...wish,title:'不同內容'},'wishes')).status,409);
 const comment={action:'comment',id:REQUEST,wishId:ID,author:'朋友',body:'一起去'};
 await call('POST',comment,'wishes');assert.equal((await call('POST',{...comment,body:'不同'},'wishes')).status,409);
 await call('POST',{action:'delete_comment',id:REQUEST},'wishes');
 const listed=(await call('GET',undefined,'wishes')).data;assert.equal(listed.wishes.length,1);assert.equal(listed.comments.length,0);
 assert.equal((await call('GET',undefined,'delete_wish')).status,400);
});

test('passport handoff defaults to pending, can be marked and cleared, and remains independent from trip totals',async()=>{
 const call=fixture();const legacy={...row};delete legacy.passportSubmitted;
 const original=(await call('POST',legacy)).data.registration;assert.equal(original.passportSubmitted,false);
 const changed=(await call('POST',{...row,action:'update',expected:original,passportSubmitted:true})).data.registration;
 assert.equal(changed.passportSubmitted,true);assert.equal(changed.people,row.people);assert.equal(changed.createdAt,original.createdAt);
 assert.equal((await call()).data.registrations[0].passportSubmitted,true);
 assert.equal((await call('POST',{...row,action:'update',expected:original,name:'舊畫面'})).data.error,'edit_conflict');
 const cleared=(await call('POST',{...row,action:'update',expected:changed,passportSubmitted:false})).data.registration;
 assert.equal(cleared.passportSubmitted,false);
 assert.equal((await call('POST',{...row,id:REQUEST,passportSubmitted:'yes'})).status,400);
 const no=(await call('POST',{...row,id:REQUEST,people:0,participation:'not_joining',passportSubmitted:true})).data.registration;
 assert.equal(no.passportSubmitted,false);
});

test('closed registration rejects new entries while existing list remains readable',async()=>{const call=fixture(false);const rejected=await call('POST',row);assert.equal(rejected.status,403);assert.equal(rejected.data.error,'registration_closed');assert.equal((await call()).data.total,0);});

test('closed registration retains existing replies and passport editing',async()=>{
 const call=fixture(false);const original={...row,createdAt:'2026-12-03T01:02:03.000Z'};
 await call('POST',{registrations:[original]},'import',{Authorization:'Bearer private-import-key'});
 assert.equal((await call()).data.total,1);
 const saved=await call('POST',{...original,action:'update',expected:original,passportSubmitted:true});
 assert.equal(saved.data.registration.passportSubmitted,true);assert.equal((await call()).data.total,1);
 assert.equal((await call('POST',{...row,id:REQUEST})).status,403);
 assert.equal((await call()).data.total,1);
});
test('sixth itinerary day accepts wishes',async()=>{const call=fixture(false);assert.equal((await call('POST',{action:'wish',id:ID,author:'旅伴',title:'金浦回程前午餐',body:'一起吃飯',day:6},'wishes')).status,200);});
