import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
import { analyzeMapped,resolveMapping,cancelMapping } from '../../mapping.js';
import { compare,changeCsv,categories,labels } from '../../compare-core.js';

const header='ID,Name,Source,Destination,Service,Action,Enabled,Logging,Hits\n';
const rule=(id,name=id,src='Office',hits=1)=>[id,name,src,'Payroll','HTTPS','Allow','Yes','Yes',hits].join(',');
const policy=(...rows)=>analyzeMapped(header+rows.join('\n'));
const tracker='Rule ID,Rule name,Status,Next review date\n1,Admin,Reviewed and risk accepted,2025-06-01';

test('Stable ID matches even after a rename and wider source. Revisit prior acceptance.',()=>{
  const a=policy(rule('1','Admin'));
  const b=policy(rule('1','Support','Any'));
  const result=compare(a,b,tracker,'2024-01-01');
  assert.equal(result.counts.changed,1);
  const [i]=result.items;
  assert.deepEqual(i.fields,['ruleName','source']);
  assert.equal(i.by,'ID'); assert.ok(i.stale); assert.equal(i.due,false);
  assert.match(i.access,/now unrestricted/);
  assert.deepEqual(i.appeared,['One unrestricted field']);
  assert.equal(b.rows[0].reviewStatus,undefined);
});
test('Use unique names only as a fallback and never compare conflicting IDs by name',()=>{
  const a=policy(rule('','Admin'),rule('7','Remote'));
  const b=policy(rule('','Admin'),rule('8','Remote'));
  const result=compare(a,b,tracker);
  assert.equal(result.counts.manual,2);
  assert.equal(result.counts.unchanged,1);
  const i=result.items.find(i=>i.by==='Name');
  assert.ok(i.stale);
});
test('Missing, anonymous and duplicate entries are never reported as confirmed fixes',()=>{
  const a=policy(rule('1'),rule('2'),rule('2'),rule(''));
  const b=policy(rule('2'),rule('3'),rule(''));
  assert.deepEqual(compare(a,b).counts,{changed:0,added:1,missing:1,manual:5,unchanged:0});
});
test('Reordering relative to another matched rule matters. Inserting and hit counts alone do not.',()=>{
  const a=policy(rule(1),rule(2),rule(3));
  const b=policy(rule(5),rule(1,'1','Office',0),rule(3),rule(2));
  const r=compare(a,b);
  assert.deepEqual(r.counts,{changed:2,added:1,missing:0,manual:0,unchanged:1});
  assert.ok(r.items.find(i=>i.b.id==='1').appeared.length);
  assert.equal(r.items.filter(i=>i.order).length,2);
});
test('An earlier, due review never grants new approval. Reject unsafe identity matches.',()=>{
  const a=policy(rule('1','Admin'));
  const r=compare(a,a,tracker,'2025-06-01');
  assert.ok(r.items[0].due && r.items[0].stale);
  assert.equal(r.items[0].b.reviewStatus,undefined);
  assert.throws(()=>compare(a,a,'Input line,Status\n2,Open'),/line number/);
  assert.throws(()=>compare(a,a,tracker.replace('06-01','02-30')),/YYYY/);
  assert.equal(compare(a,a,tracker+'\n1,Admin,Open,').unmatched,2);
});
test('Do not infer scope from disabled, unassessed or unknown service rows',()=>{
  const a=policy(rule('1'),rule('2'));
  const b=policy(rule('1','1','Any').replace('Yes','No'),rule('2','2','Any').replace('Allow','Unknown'));
  const result=compare(a,b);
  assert.equal(result.counts.changed,2);
  assert.ok(result.items.every(i=>!i.access));
  assert.equal(result.items.filter(i=>i.unknown).length,1);
});
test('CSV redacts raw network and identity data by default and quotes literal names on request',()=>{
  const a=policy(rule('1','=malicious','Confidential'));
  const b=policy(rule('1','=malicious','Any'));
  const r=compare(a,b);
  assert.doesNotMatch(changeCsv(r),/malicious|Confidential|Payroll/);
  assert.match(changeCsv(r,true),/'=malicious/);
  assert.doesNotMatch(changeCsv(r,true),/Confidential|Payroll/);
});

const source=name=>readFileSync(new URL('../../'+name,import.meta.url),'utf8');
const app=source('compare.js').replace(/^import .*;$/gm,'');
const html=source('compare.html');
function session(hash=''){
  const nodes={}, blobs=new Map(), events={}, downloads=[];
  class Node {
    constructor(tag){
      this.tag=tag;
      this.children=[];
      this.value='';
      this.hidden=false;this.files=[];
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
    querySelector(){return new Node('details');},body:new Node('body')
  };

  const location={hash,pathname:'/compare'};
  const history={replaceState(){location.hash='';}};
  const window={addEventListener(evt,handler){events[evt]=handler;},scrollTo(){}};
  const URL={createObjectURL(blob){const id='blob:local'+blobs.size;blobs.set(id,blob);return id;},revokeObjectURL(id){blobs.delete(id);}};
  vm.runInNewContext(app,{document,window,history,location,URL,analyzeMapped,resolveMapping,cancelMapping,
    compare,changeCsv,labels,categories,Blob,TextDecoder,setTimeout(){},fetch:()=>assert.fail('network call')});
  return {nodes,location,events,downloads,blobs};
}
test('Fictional example comparison highlights stale decisions and clears all data',async()=>{
  const {nodes:n,location,events,downloads,blobs}=session('#demo');
  assert.equal(n.report.hidden,false);
  assert.match(n.kind.textContent,/Fictional/);
  assert.match(n.rows.textContent,/Vendor support/);
  assert.match(n.rows.textContent,/Reassess accepted risk/);
  n.filter.value='prior';n.filter.onchange();
  assert.equal(n.rows.children.length,2);
  n.csv.click();
  assert.doesNotMatch(await downloads[0][1].text(),/Vendor support/);
  n.reset.click();
  assert.equal(n.report.hidden,true);
  assert.equal(location.hash,'');
  assert.equal(n.rows.textContent,'');
  assert.equal(blobs.size,0);
  n['prior-text'].value=header+rule(1);
  n['latest-text'].value=header+rule(1,'<b>','Any');
  await n.run.click();
  assert.equal(n.report.hidden,false);
  assert.match(n.rows.textContent,/<b>/);
  events.pagehide();
  assert.equal(n.rows.textContent,'');
  assert.equal(n['prior-text'].value,'');
});
