// Local UI unit tests using a minimal DOM harness. Use synthetic data in browser smoke tests.
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import test from 'node:test';
import { analyzeMapped, resolveMapping, cancelMapping } from '../../mapping.js';
import { renderDashboard, executiveReport } from '../../dashboard.js';
import { saveReview, openReview, MAX_REVIEW } from '../../local-review.js';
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
    close(){this.open=false;this.onclose?.();}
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
  nodes.dashboard.ownerDocument = document;
  vm.runInNewContext(app,{document,window,renderDashboard,executiveReport,openReview,saveReview,MAX_REVIEW,cancelMapping,analyzeMapped,resolveMapping,htmlReport,csvTracker,excelTracker,trackerStatuses,Blob,TextDecoder,URL,setTimeout(){},fetch:()=>assert.fail('network call')});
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
    assert.match(link,/href="\/pilot#review"/);
    assert.match(link,/target="_blank"/);
    assert.match(link,/rel="noopener noreferrer"/);
  }
  assert.match(links[0],/opens in a new tab/);
  assert.match(links[1],/aria-describedby="review-privacy">Request a professional review/);
  assert.match(html,/id="review-privacy">Opens in a new tab\. Your rules and results stay here\./);
  assert.match(html,/id="stats"[\s\S]+id="breakdown"[\s\S]+id="expert"[\s\S]+id="rows"/);
  assert.match(html,/\$1,500<\/strong> for one export of up to 500 rules/);
  const pilotIntro=source('pilot.html').split('id="sample-fallback"')[0];
  assert.match(pilotIntro,/five business days/);
  assert.match(pilotIntro,/Firewall_Risk_Review_Tracker\.csv/);
});
test('The review prompt uses the original rule totals, never search, filter or individual finding counts',()=>{
  const {n,click,input,paste,events}=session('#demo');
  assert.equal(n.expert.hidden,false);
  assert.match(n['expert-title'].textContent,/7 flagged rules in this sample/);
  assert.match(n['expert-context'].textContent,/2 are high priority/);
  assert.match(n.breakdown.textContent,/10 enabled allow rules checked, 3 without flags, 2 disabled or denied/);
  n.stats.children.find(b=>b.dataset.filter==='High').click();
  input('search','Migration');
  assert.equal(n.rows.children.length,1);
  assert.match(n['expert-context'].textContent,/2 are high priority/);
  click('reset');
  assert.equal(n.expert.hidden,true);
  assert.equal(n['expert-title'].textContent,'');
  paste(header+'Private,Any,Any,RDP,Allow\nOther,Any,Portal,HTTPS,Allow\nUnknown,A,B,T,Maybe\nDefault,Any,Any,Any,Deny');
  assert.match(n['expert-title'].textContent,/2 flagged rules/);
  assert.doesNotMatch(n['expert-title'].textContent,/sample|Private/);
  assert.match(n['expert-context'].textContent,/1 is high priority/);
  assert.match(n.breakdown.textContent,/2 enabled allow rules checked, 0 without flags, 1 disabled or denied, 1 unassessed/);
  assert.equal(n['review-hint'].hidden,false);
  events.pagehide();
  assert.equal(n['expert-title'].textContent,'');
  assert.equal(n['expert-context'].textContent,'');
});
test('Review wording follows single, clean, unassessed and skipped rules without giving false reassurance',()=>{
  const {n,paste,click}=session();
  paste(header+'Private,Any,Portal,RDP,Allow');
  assert.match(n['expert-title'].textContent,/the flagged rule need/);
  assert.match(n['expert-context'].textContent,/marked it as high priority/);
  assert.equal(n.live.textContent,'1 total rule, 1 flagged.');
  assert.equal(n.count.textContent,'1 rule');
  click('reset');
  paste(header+'Public,Any,Portal,HTTPS,Allow');
  assert.match(n['expert-context'].textContent,/flag alone/);
  assert.doesNotMatch(n['expert-context'].textContent,/high priority/);
  click('reset');
  paste(header+'Allowed,A,B,T,Allow\nInvalid,A,B,T,Unknown\nBlocked,A,B,T,Deny');
  assert.match(n['expert-context'].textContent,/no flags in the rule it checked/);
  assert.match(n.breakdown.textContent,/1 enabled allow rule checked, 1 without flags, 1 disabled or denied, 1 unassessed/);
  assert.equal(n['review-hint'].hidden,true);
  assert.equal(n.coverage.open,true);
  click('reset');
  paste(header+'Blocked,A,B,T,Deny\nInvalid,A,B,T,Unknown');
  assert.match(n.breakdown.textContent,/No rules checked, 1 disabled or denied, 1 unassessed/);
  assert.equal(n['review-hint'].hidden,true);
  assert.equal(n.expert.hidden,true);
  assert.equal(n['expert-context'].textContent,'');
  assert.equal(n.coverage.open,true);
});
test('The scope note uses all exported rows, including skipped rules',()=>{
  const {n,paste,click}=session();
  for(const count of [500,501,5000]){
    paste(header+'Portal,A,B,T,Allow\n'+'Default,Any,Any,Any,Deny\n'.repeat(count-1));
    assert.equal(n['larger-export'].hidden,count<=500);
    assert.match(n['expert-context'].textContent,/no flags in the rule it checked/);
    click('reset');
  }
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
  click('next');assert.match(n.count.textContent,/21 to 40/);
  click('prev');assert.match(n.count.textContent,/^1 to 20/);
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
  assert.match(body,/High[\s\S]+Review status<\/strong> Reviewed and risk accepted[\s\S]+RDP from any source/);
  assert.doesNotMatch(body,/Admin server|TCP\/3389/);
  assert.match(await download('csv'),/,"Reviewed and risk accepted","","",/);
  const workbook=await download('xlsx');
  assert.ok(workbook.startsWith('PK'));
  assert.match(workbook,/r="B2"[^>]*>.*?Reviewed and risk accepted<\/t>/);
  assert.doesNotMatch(workbook,/Admin server|TCP\/3389/);
  input('search','');
  assert.equal(chooser().value,'Reviewed and risk accepted');
  assert.equal(n.live.textContent,'12 total rules, 7 flagged.');
  click('reset');assert.equal(n.discard.open,true);click('discard-ok');click('sample');
  assert.equal(chooser().value,'Open');
});

test('Dashboard, encrypted download, resume and tracker edits work together',async()=>{
  const {n,click,paste,location,events,blobs,download}=session();
  paste(header+'Private-Rule-A,Any,Admin,3389,Allow\nOffice,Staff,App,HTTPS,Allow');
  assert.match(n.dashboard.textContent,/Withheld/);
  const fields=n.rows.children[0].children[1].children.at(-1).children;
  const select=fields.find(n=>n.tag==='select');
  select.value='Reviewed and risk accepted';select.onchange();
  const memo=fields.at(-1).children[0].children.at(-1);
  memo.value='Private ticket';memo.oninput();
  assert.match(await download('csv'),/Private ticket/);
  assert.doesNotMatch(await download('executive'),/Private ticket|Private-Rule-A/);
  click('save');
  assert.equal(n.vault.open,true);
  const pass='fictional phrase for unit tests';
  n.password.value=pass;
  await click('vault-submit');assert.match(n['vault-error'].textContent,/match/);
  n.repeat.value=pass;
  await click('vault-submit');
  assert.equal(n.vault.open,false);
  assert.equal(n.password.value,'');
  const file=new File([[...blobs.values()].at(-1)],'local.frr');
  assert.doesNotMatch(await file.text(),/Private ticket|Private-Rule-A/);
  click('reset');assert.equal(n.report.hidden,true);
  assert.equal(n.dashboard.textContent,'');
  click('resume');
  n['review-file'].files=[file];n.password.value=pass;
  await click('vault-submit');
  assert.match(n['session-note'].textContent,/Reopened/);
  assert.match(n.rows.textContent,/Private-Rule-A/);
  assert.match(await download('csv'),/Reviewed and risk accepted.*Private ticket/);
  assert.equal(n.password.value,'');
  assert.equal(location.hash,'');
  events.pagehide();assert.equal(n.rows.textContent,'');
});

test('Resume checks encrypted content when the browser changes the filename',async()=>{
  const {n,click,blobs}=session('#demo');
  const pass='sample test passphrase only';
  click('save');n.password.value=n.repeat.value=pass;
  await click('vault-submit');
  const copy=new File([[...blobs.values()].at(-1)],'renamed');
  click('reset');click('resume');
  n['review-file'].files=[new File(['plain data'],'wrong.frr')];
  n.password.value=pass;
  await click('vault-submit');
  assert.equal(n.report.hidden,true);
  assert.match(n['vault-error'].textContent,/valid/);
  n['review-file'].files=[copy];
  await click('vault-submit');
  assert.equal(n.report.hidden,false);
  assert.match(n['session-note'].textContent,/Reopened/);
});
