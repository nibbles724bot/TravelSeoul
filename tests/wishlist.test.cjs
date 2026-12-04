const {test}=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs');const vm=require('node:vm');const {webcrypto}=require('node:crypto');const path=require('node:path');
const html=fs.readFileSync(path.join(__dirname,'../wishlist.html'),'utf8');
const source=fs.readFileSync(path.join(__dirname,'../wishlist.js'),'utf8').replace(/void load\(\);\s*$/,'');
const ID='12345678-1234-4123-8123-123456789abc';
const wish={id:ID,author:'旅伴',title:'想去美術館',day:2,body:'一起去看展',createdAt:'2026-12-03T01:00:00.000Z'};
function page() {
  const elements = new Map();
  const all = [];
  const changes = [];
  class Element {
    constructor(tag = 'div', id = '') {
      this.tagName = tag.toUpperCase(); this.id = id; this.children = [];
      this.attributes = {}; this.listeners = {}; this.dataset = {}; this.style = {};
      this.value = ''; this.disabled = false; this.hidden = false; this.className = '';
      this._text = ''; all.push(this);
    }
    set textContent(value) {
      this._text = String(value); this.children = [];
      if (this.id === 'group-count') changes.push(this._text);
    }
    get textContent() { return this._text + this.children.map(child => child.textContent ?? String(child)).join(''); }
    set innerHTML(value) { throw new Error('Untrusted HTML rendering is forbidden in these flows'); }
    append(...children) { this.children.push(...children); }
    replaceChildren(...children) { this.children = children; this._text = ''; }
    setAttribute(key, value) { this.attributes[key] = String(value); }
    getAttribute(key) { return this.attributes[key] ?? null; }
    addEventListener(type, handler) { this.listeners[type] = handler; }
    focus() { this.focused = true; }
    select() {}
    remove() { this.removed = true; }
    reset() {
      if(this.id==='wish-form'){for(const id of ['wish-author','wish-title','wish-body'])elements.get(id).value='';elements.get('wish-day').value='0';return;}
      for (const id of ['name', 'memo']) elements.get(id).value = '';
      elements.get('people').value = '1'; elements.get('date').value = '';
      if (elements.has('participation')) elements.get('participation').value = 'joining';
      if (elements.has('joining')) elements.get('joining').checked = true;
      if (elements.has('not-joining')) elements.get('not-joining').checked = false;
    }
  }
  const get = id => {
    if (!elements.has(id)) elements.set(id, new Element('div', id));
    return elements.get(id);
  };
  for (const match of html.matchAll(/\bid="([^"]+)"/g)) get(match[1]);
  get('people').value = '1'; get('date').value = '';
  get('participation').value = 'joining';
  get('joining').checked = true; get('not-joining').checked = false;
  const storage = () => {
    const map = new Map();
    return {getItem: key => map.get(key) ?? null, setItem: (key, value) => map.set(key, String(value)),
      removeItem: key => map.delete(key)};
  };
  const timers = new Map(); let nextTimer = 0;
  const ctx = {
    URL, URLSearchParams, console, AbortController, crypto: webcrypto, Uint8Array,
    localStorage: storage(), sessionStorage: storage(),
    location: {href: 'https://example.test/registration.html?api=https%3A%2F%2Fscript.google.com%2Fmacros%2Fs%2Fevil%2Fexec'},
    history: {replaceState(_state, _title, url) { ctx.location.href = url; }},
    navigator: {clipboard: {writeText: async () => {}}},
    setTimeout(callback, delay) { const id = ++nextTimer; timers.set(id, {callback, delay}); return id; },
    clearTimeout(id) { timers.delete(id); }, setInterval() {},
    document: {getElementById: get, createElement: tag => new Element(tag), hidden: false,
      head: new Element('head'),
      querySelectorAll(selector) {
        if (selector === '.delete-button' || selector === '.edit-button') return all.filter(el => el.className === selector.slice(1) && !el.removed);
        if (selector.includes('button')) return all.filter(el=>el.tagName==='BUTTON');
        if (selector.includes('form input')) return all.filter(el=>['INPUT','TEXTAREA','SELECT'].includes(el.tagName));
        return [];
      }},
    fetch: () => { throw new Error('Unexpected live network call'); }
  };
  ctx.window = ctx; ctx.confirm = () => true;
  vm.createContext(ctx); vm.runInContext(source, ctx);
  const run = code => vm.runInContext(code, ctx);
  get('wish-day').value='0';get('day-filter').value='all';
  return {ctx, run, get, changes, timers, all,
    rpc(fn) { ctx._rpc = fn; run('jsonp = (...args) => _rpc(...args);'); }};
}

test('wishes and replies render as literal text and filter by day',()=>{
 const p=page();p.ctx._wish={...wish,title:'<img src=x onerror=alert(1)>'};p.ctx._comment={id:'reply',wishId:ID,author:'朋友',body:'<script>test</script>',createdAt:wish.createdAt};
 p.run('wishes=[_wish];comments=[_comment];render()');
 assert.match(p.get('wish-list').textContent,/<img src=x/);assert.match(p.get('wish-list').textContent,/<script>test/);
 assert.equal(p.all.filter(el=>el.tagName==='IMG').length,0);
 p.get('day-filter').value='3';p.run('render()');assert.match(p.get('wish-list').textContent,/這一天還有空白/);
});
test('failed wish submission keeps input and reuses the same ID on retry',async()=>{
 const p=page();p.get('wish-author').value='旅伴';p.get('wish-title').value='想去美術館';p.get('wish-body').value='一起去看展';p.get('wish-day').value='2';
 const writes=[];let fails=true;p.ctx.fetch=async(_url,options)=>{writes.push(JSON.parse(options.body));if(fails)throw new Error('暫時斷線');return{ok:true,json:async()=>({ok:true,wish:{...wish,id:writes.at(-1).id}})}};
 await p.get('wish-form').listeners.submit({preventDefault(){}});assert.equal(p.get('wish-title').value,'想去美術館');
 fails=false;await p.get('wish-form').listeners.submit({preventDefault(){}});
 assert.equal(writes[0].id,writes[1].id);assert.match(p.get('wish-message').textContent,/已送出/);assert.equal(p.get('wish-title').value,'');
});
test('reply submission keeps discussion under the original wish and preserves unsent drafts across renders',async()=>{
 const p=page();p.ctx._wish=wish;p.run('wishes=[_wish];render()');
 const form=p.all.find(el=>el.id==='reply-form-'+ID),author=p.all.find(el=>el.id==='reply-author-'+ID),body=p.all.find(el=>el.id==='reply-body-'+ID);
 author.value='朋友';body.value='也想參加';body.listeners.input();p.run('render()');
 const latest=p.all.filter(el=>el.id==='reply-body-'+ID).at(-1);assert.equal(latest.value,'也想參加');
 p.ctx.fetch=async(_url,options)=>{const payload=JSON.parse(options.body);assert.equal(payload.wishId,ID);return{ok:true,json:async()=>({ok:true,comment:{...payload,createdAt:wish.createdAt}})}};
 await form.listeners.submit({preventDefault(){}});assert.match(p.get('wish-list').textContent,/也想參加/);assert.match(p.get('list-message').textContent,/已送出/);
});
