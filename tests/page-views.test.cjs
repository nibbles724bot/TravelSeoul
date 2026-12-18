const {test}=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const fs=require('node:fs');
const source=fs.readFileSync(require('node:path').join(__dirname,'../page-views.js'),'utf8');
function page(url='https://example.test/index.html',defaultView='home'){
 const names=defaultView==='home'?['home','home','journey','flights','packing']:defaultView==='compare'?['compare','room-plan']:['room-plan','hotel','transport'];
 const panels=names.map(name=>({dataset:{pageView:name,pageLabel:name,...(name==='journey'?{pagePrefix:'day-'}:{})},hidden:false,querySelector(){return {setAttribute(){},focus(){}}}}));
 const events={},windowEvents={},changes=[];
 const links=[...new Set(names)].map(name=>({href:new URL('#'+name,url).href,attrs:{},setAttribute(k,v){this.attrs[k]=v},removeAttribute(k){delete this.attrs[k]}}));
 const ctx={URL,Set,location:new URL(url),history:{pushState(_,__,hash){ctx.location=new URL(hash,ctx.location)}},CustomEvent:class{constructor(type,options){this.type=type;this.detail=options.detail}},document:{querySelector(){return null},getElementById(){return null},title:'Title',body:{dataset:{defaultView}},querySelectorAll(selector){return selector==='nav a'?links:panels},addEventListener(type,fn){events[type]=fn},dispatchEvent(event){changes.push(event.detail.view)}}};
 ctx.window={scrollTo(){},addEventListener(type,fn){windowEvents[type]=fn}};ctx.location.replace=url=>ctx.redirect=url;
 vm.runInNewContext(source,ctx);
 return {ctx,panels,links,changes,windowEvents,visible:()=>panels.filter(p=>!p.hidden).map(p=>p.dataset.pageView),click(href,extra={}){let prevented=false;const link={href:new URL(href,ctx.location).href,hasAttribute(){return false}};events.click({target:{closest(){return link}},button:0,preventDefault(){prevented=true},...extra});return prevented}};
}
test('home starts with only its hero and ribbon visible',()=>{const p=page();assert.deepEqual(p.visible(),['home','home'])});
test('direct links open requested view and mark navigation',()=>{const p=page('https://example.test/index.html#journey');assert.deepEqual(p.visible(),['journey']);assert.equal(p.links[1].attrs['aria-current'],'page')});
test('switching views hides previous content and emits map refresh event',()=>{const p=page();assert.ok(p.click('#journey'));assert.deepEqual(p.visible(),['journey']);assert.equal(p.changes.at(-1),'journey');p.click('#packing');assert.deepEqual(p.visible(),['packing']);assert.equal(p.links[1].attrs['aria-current'],undefined)});
test('back navigation restores matching view',()=>{const p=page();p.click('#packing');p.ctx.location=new URL('https://example.test/index.html#flights');p.windowEvents.popstate();assert.deepEqual(p.visible(),['flights'])});
test('external pages and modified clicks retain native navigation',()=>{const p=page();assert.equal(p.click('rooms.html'),false);assert.equal(p.click('#flights',{ctrlKey:true}),false);assert.deepEqual(p.visible(),['home','home'])});
test('day links open the journey view and keep their own address',()=>{const p=page('https://example.test/index.html#day-3');assert.deepEqual(p.visible(),['journey']);assert.equal(p.links[1].attrs['aria-current'],'page');const q=page();assert.ok(q.click('#day-2'));assert.deepEqual(q.visible(),['journey']);assert.equal(q.ctx.location.hash,'#day-2');assert.equal(q.changes.at(-1),'journey')});
test('a bare prefix or unknown hash falls back to the default view',()=>{assert.deepEqual(page('https://example.test/index.html#day-').visible(),['home','home']);assert.deepEqual(page('https://example.test/index.html#nope').visible(),['home','home'])});
test('legacy main lodging links redirect to dedicated rooms page',()=>{const p=page('https://example.test/index.html#stay');assert.equal(p.ctx.redirect,'rooms.html#stay')});

test('PJ details remain without room allocations or prices',()=>{
 const html=fs.readFileSync(require('node:path').join(__dirname,'../rooms.html'),'utf8');
 assert.match(html,/明洞 PJ 酒店/);
 assert.match(html,/id="copy-address"/);
 assert.doesNotMatch(html,/room-plan|room-guests|stay-cost|訂單總價/);
 assert.doesNotMatch(html,/住宿評選|住宿比較|Stanford|data-page-view/);
});
