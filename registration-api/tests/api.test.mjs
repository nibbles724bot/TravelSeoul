import {test} from 'node:test';import assert from 'node:assert/strict';import {DatabaseSync} from 'node:sqlite';import{readFileSync,readdirSync}from'node:fs';import worker from '../worker/index.js';
const ID='12345678-1234-4123-8123-123456789abc',REQUEST='12345678-1234-4123-8123-123456789abd';
function fixture(){const sql=new DatabaseSync(':memory:');for(const f of readdirSync('drizzle').filter(f=>f.endsWith('.sql')))sql.exec(readFileSync('drizzle/'+f,'utf8'));const db={prepare(query){return{bind(...args){return statement(args)},...statement([])};function statement(args){return{first:async()=>sql.prepare(query).get(...args)||null,all:async()=>({results:sql.prepare(query).all(...args)}),run:async()=>sql.prepare(query).run(...args)}}},batch:async statements=>Promise.all(statements.map(s=>s.run()))};const env={DB:db,MIGRATION_TOKEN:'private-import-key'};return async(method='GET',body,action='list',headers={})=>{const url='https://api.example/'+(action==='import'?'api/import':'api/registrations?action='+action);const response=await worker.fetch(new Request(url,{method,headers,...(body===undefined?{}:{body:JSON.stringify(body)})}),env);return{status:response.status,headers:response.headers,data:method==='OPTIONS'?null:await response.json()}};}
const row={id:ID,name:'旅伴 <花>',people:2,date:'',memo:'=測試\n原文',participation:'joining'};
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
