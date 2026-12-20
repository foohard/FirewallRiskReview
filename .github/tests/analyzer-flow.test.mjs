// Local UI unit tests using a minimal DOM harness. Use synthetic data in browser smoke tests.
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import test from 'node:test';
import { analyze } from '../../analyzer-core.js';
import { htmlReport,csvTracker,excelTracker,trackerStatuses } from '../../analyzer-export.js';

const source = name => readFileSync(new URL('../../'+name,import.meta.url),'utf8');
const app = source('analyzer.js').replace(/^import .*;$/gm,'');
const html = source('analyzer.html');
const header='Name,Source,Destination,Service,Action\n';

function session(hash=''){
  const nodes={}, blobs=new Map(), events={}, downloads=[];
  class Node {
    constructor(tag){
      this.tag=tag;
      this.children=[];
      this.value='';
      this.hidden=false;
      this.dataset={};
      this.classList={add(){},remove(){},toggle(){}};
      this.parentElement={};
    }
    set textContent(text) { this.children=[String(text)]; }
    get textContent() { return this.children.map(c=>typeof c==='string'?c:c.textContent).join(''); }
    set innerHTML(_){throw Error('Unexpected use of innerHTML');}
    append(...nodes){this.children.push(...nodes);}
    prepend(...nodes){this.children.unshift(...nodes);}
    replaceChildren(...nodes){this.children=[...nodes];}
    addEventListener(event,handler){this['on'+event]=handler;}
    click(){if(this.tag==='a')downloads.push([this.download,blobs.get(this.href)]);else return this.onclick?.();}
    setAttribute(key,value){this[key]=value;}
    showModal(){this.open=true;}
    close(){this.open=false;}
    focus(){}
    scrollIntoView(){}
    remove(){}
  }
  for(const [tag,type,id] of html.matchAll(/<([a-z0-9]+)\b[^<>]*\bid="([^"]+)"[^<>]*>/g)){
    nodes[id]=new Node(type);
    nodes[id].hidden=tag.includes(' hidden');
  }
  const document={
    createElement(tag){return new Node(tag);},getElementById(id){return nodes[id];},
    querySelectorAll(q){return q==='dialog[open]'?Object.values(nodes).filter(n=>n.tag==='dialog'&&n.open):[];},
    body:new Node('body')
  };
  const location = {hash, pathname:'/analyzer'};
  const window={
    location,
    history:{replaceState(state,title,path){assert.equal(path,location.pathname);location.hash='';}},
    addEventListener(evt,handler){events[evt]=handler;},scrollTo(){}
  };
  const URL={createObjectURL(blob){const id='blob:local'+blobs.size;blobs.set(id,blob);return id;},revokeObjectURL(id){blobs.delete(id);}};
  vm.runInNewContext(app,{document,window,analyze,htmlReport,csvTracker,excelTracker,trackerStatuses,Blob,TextDecoder,URL,setTimeout(){},fetch:()=>assert.fail('network call')});
  const click=id=>nodes[id].click();
  const input=(id,value)=>{nodes[id].value=value;nodes[id].oninput();};
  const upload=(...files)=>nodes.picker.onchange({target:{files}});
  const paste=data=>{click('paste-mode');input('paste',data);click('run');};
  const download=async id=>{click(id);return downloads.at(-1)[1].text();};
  return {n:nodes,click,input,upload,paste,events,blobs,download,location};
}
test('The exact demo link loads only fictional rules, then resets to a blank import',()=>{
  const {n,click,events,paste,location}=session('#demo');
  assert.match(n.dataset.textContent,/Fictional data/);
  assert.equal(n.live.textContent,'12 total rules, 7 flagged.');
  events.pagehide();
  assert.equal(n.rows.children.length,0);
  events.pageshow({persisted:true});
  assert.equal(n.rows.children.length,12);
  click('reset');
  assert.equal(location.hash,'');
  assert.equal(n.report.hidden,true);
  paste(header+'Private,Office,Portal,HTTPS,Allow');
  assert.equal(location.hash,'');
  assert.match(n.rows.textContent,/Private/);
  events.pagehide();
  events.pageshow({persisted:true});
  assert.equal(n.rows.children.length,0);
  assert.equal(n.report.hidden,true);
  for (const other of ['','#demo=Private','#demo?file=test','#main']) {
    assert.equal(session(other).n.report.hidden,true);
  }
});
test('Both pilot links preserve the analyzer tab with no data in the destination',()=>{
  const links = html.match(/<a\b[^>]*href="\/pilot[^"]*"[^>]*>.*?<\/a>/g);
  assert.equal(links.length,2);
  for(const link of links) {
    assert.match(link,/href="\/pilot"/);
    assert.match(link,/target="_blank"/);
    assert.match(link,/rel="noopener noreferrer"/);
    assert.match(link,/opens in a new tab/);
  }
  const pilotIntro=source('pilot.html').split('id="sample-fallback"')[0];
  assert.match(pilotIntro,/five business days/);
  assert.match(pilotIntro,/Firewall_Risk_Review_Tracker\.csv/);
});
test('Offline application has local resources, strict CSP, no telemetry or persistence APIs',()=>{
  assert.match(html,/connect-src 'none'/);
  assert.match(html,/form-action 'none'/);
  assert.doesNotMatch(html,/<(?:script|iframe|img)[^>]+src="(?:https?:)?\/\//i);
  for(const name of ['analyzer.js','analyzer-core.js','analyzer-export.js','tracker-xlsx.js']) {
    assert.doesNotMatch(source(name),/\b(?:fetch|WebSocket|XMLHttpRequest|EventSource|sendBeacon|localStorage|sessionStorage|indexedDB|innerHTML)\b/);
  }
});
test('Sample computes live totals, search, filter, and reset',()=>{
  const {n,click,input}=session();
  click('sample');
  assert.equal(n.report.hidden,false);
  assert.equal(n.rows.children.length,12);
  n.stats.children.find(b=>b.dataset.filter==='High').click();
  assert.equal(n.rows.children.length,2);
  input('search','migration');
  assert.equal(n.rows.children.length,1);
  assert.match(n.rows.textContent,/Next step/);
  input('search','nonexistent-keyword');
  assert.match(n.rows.textContent,/No rules match/);
  click('reset');
  assert.equal(n.rows.children.length,0);
  assert.equal(n.search.value,'');
  assert.equal(n.report.hidden,true);
  assert.equal(n.filter.value,'all');
});
test('File validation, UTF-8 decoding, drag and drop, template roundtrip',async()=>{
  const {n,click,upload,download}=session();
  const csv=await download('template');
  const good=new File([csv],'policy.csv');
  for(const [file,expect] of [[new File([],'blank.csv'),/empty/],[new File(['bad'],'config.conf'),/unsupported/],[new File([Buffer.alloc(2097153)],'big.csv'),/exceeds/]]) {
    upload(file); assert.match(n.error.textContent,expect);
  }
  upload(good,good);assert.match(n.error.textContent,/one policy/);
  upload(new File([Buffer.from([255,255])],'invalid.csv'));
  await click('browse');assert.match(n.error.textContent,/UTF-8/);
  click('remove');
  n.drop.ondrop({preventDefault(){},dataTransfer:{files:[good]}});
  await click('browse');
  assert.equal(n.rows.children.length,1);
  click('reset');
  upload(new File([csv.replaceAll(',','\t')],'test.tsv'));
  await click('browse');
  assert.equal(n.rows.children.length,1);
});
test('Plain-text display, sanitized export defaults, optional names, pagehide cleanup',async()=>{
  const {n,click,paste,download,events,blobs}=session();
  paste(header+'<img src=x onerror=alert(1)>,Any,private-destination,Any,Allow\n=5+3,private-source,Any,private-service,Allow\nUnclear,Any,Any,Any,Maybe');
  assert.equal(n.paste.value,'');
  assert.match(n.rows.textContent,/<img src=x/);
  assert.match(n.breakdown.textContent,/1 unassessed/);
  n.filter.value='unknown';n.filter.onchange();assert.equal(n.rows.children.length,1);
  click('export');
  for(const id of ['download','csv']){
    const body=await download(id);
    assert.doesNotMatch(body,/private-(source|destination|service)|onerror|=5\+3/);
    assert.match(body,/High/);
  }
  n.names.checked=true;
  assert.match(await download('download'),/&lt;img src=x onerror=alert\(1\)&gt;/);
  assert.match(await download('csv'),/"'=5\+3"/);
  events.pagehide();
  assert.equal(blobs.size,0);
  assert.equal(n.names.checked,false);
  assert.equal(n.rows.textContent,'');
  assert.equal(n.exports.open,false);
});
test('Malformed input, clear, upper limit and paging',()=>{
  const {n,click,paste}=session();
  paste('Source,Destination,Action\nA,B,Allow'); assert.match(n.error.textContent,/service/i);
  click('clear'); assert.equal(n.paste.value,''); assert.equal(n.run.disabled,true);
  paste(header+'Office,A,B,HTTPS,Allow\n'.repeat(5001));
  assert.match(n.error.textContent,/5,000/);
  paste(header+'Office,A,B,HTTPS,Allow\n'.repeat(5000));
  assert.equal(n.rows.children.length,20);
  click('next');assert.match(n.count.textContent,/21–40/);
  click('prev');assert.match(n.count.textContent,/^1–20/);
});
test('An outstanding read cannot overwrite a manual reset or a different selection',async()=>{
  const {n,click,upload}=session();
  let release;
  upload({name:'slow.csv',size:10,arrayBuffer:()=>new Promise(r=>release=r)});
  const pending=click('browse');
  click('remove');
  release(new TextEncoder().encode(header+'Private,A,B,HTTPS,Allow'));
  await pending;
  assert.equal(n.report.hidden,true);
  assert.equal(n.rows.children.length,0);
});

test('analyzer loads only local code, blocks connections and uses unique element IDs',()=>{
  const ids=[...html.matchAll(/\bid="([^"]+)"/g)].map(m=>m[1]);
  assert.equal(ids.length,new Set(ids).size);
  const policy=html.match(/http-equiv="Content-Security-Policy" content="([^"]+)"/)?.[1];
  for (const rule of ["default-src 'none'","script-src 'self'","connect-src 'none'","form-action 'none'","frame-src 'none'"]) {
    assert.ok(policy?.includes(rule));
    assert.ok(source('_headers').split('\n/analyzer\n')[1].includes(rule));
  }
  assert.match(source('_headers'),/\/analyzer\n +Cache-Control: public, no-transform/);
  assert.ok(!/<form\b|src="https?:/i.test(html));
  for(const file of ['analyzer.js','analyzer-core.js','analyzer-export.js','tracker-xlsx.js']){
    assert.doesNotMatch(source(file),/\b(?:fetch|XMLHttpRequest|WebSocket|sendBeacon|EventSource|localStorage|sessionStorage|indexedDB|innerHTML)\b/);
  }
});

test('Reviewer decisions survive filtering and exports without suppressing the original finding, then reset',async()=>{
  const {n,click,input,download}=session('#demo');
  function chooser() {
    const panel=n.rows.children[0].children[1].children.at(-1);
    return panel.children.find(el=>el.tag==='select');
  }
  const pick=chooser();
  assert.equal(pick.value,'Open');
  assert.ok(pick.children.some(el=>el.value==='Reviewed and risk accepted'));
  assert.ok(pick.children.some(el=>el.value==='Reviewed as intended'));
  pick.value='Reviewed and risk accepted'; pick.onchange();
  assert.match(n.rows.textContent,/authorized risk owner/);
  input('search','migration');
  assert.equal(chooser().value,'Open');
  const body=await download('download');
  assert.match(body,/High[\s\S]+Review status · Reviewed and risk accepted[\s\S]+RDP from any source/);
  assert.doesNotMatch(body,/Admin server|TCP\/3389/);
  assert.match(await download('csv'),/,"Reviewed and risk accepted","","",/);
  const workbook=await download('xlsx');
  assert.ok(workbook.startsWith('PK'));
  assert.match(workbook,/r="B2"[^>]*>.*?Reviewed and risk accepted<\/t>/);
  assert.doesNotMatch(workbook,/Admin server|TCP\/3389/);
  input('search','');
  assert.equal(chooser().value,'Reviewed and risk accepted');
  assert.equal(n.live.textContent,'12 total rules, 7 flagged.');
  click('reset');click('sample');
  assert.equal(chooser().value,'Open');
});
