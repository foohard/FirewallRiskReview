import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {assess, samples, ticket} from '../../rule-assessment.js';

const run = patch=>assess({...samples.vendor,...patch}, '2026-12-20');
test('Internet RDP needs a restricted source even if compensating controls are reported',()=>{
  for (const service of ['rdp','3389']) {
    const result=run({service,source:'0.0.0.0/0',mfa:true,gateway:true});
    assert.equal(result.priority,'High');
    assert.match(result.title,/Remote Desktop/);
    assert.match(result.review.join(' '),/DMZ.*DDoS/);
    assert.match(result.review.join(' '),/bypass/);
    assert.match(result.timing,/end date/);
    assert.match(result.evidence,/authorized risk owner/);
  }
});
test('Public HTTPS and remote administration produce different recommendations',()=>{
  const web = assess(samples.website);
  assert.equal(web.priority,'Low');
  assert.match(web.review.join(' '),/public site/);
  assert.doesNotMatch(web.review.join(' '),/administration/);
  assert.equal(assess({...samples.website,segment:false}).priority,'Medium');
  assert.equal(assess({...samples.website,service:'Any'}).priority,'High');
  assert.equal(run({source:'::/0',from:'Internal',service:'22'}).priority,'High');
  assert.equal(run({protocol:'Any',service:''}).priority,'High');
  assert.equal(run({protocol:'ICMP',service:''}).context.includes('3389'),false);
});
test('Deny is assessed for operational impact, never described as permitted',()=>{
  const result=run({action:'Deny',destination:'Any',service:'Any'});
  assert.equal(result.priority,'High');
  assert.match(result.review.join(' '),/default deny/);
  assert.doesNotMatch(result.review.join(' '),/Require a managed gateway/);
});
test('Supports date checks, missing details, logging and recovery exceptions',()=>{
  assert.match(run({expiry:'2026-12-19'}).timing,/passed/);
  assert.match(run({expiry:'2026-12-20'}).timing,/by 2026-12-20/);
  const recovery=run({...samples.backup,reason:''});
  assert.equal(recovery.priority,'Medium');
  assert.match(recovery.review.join(' '),/restore or failover.*Logging is disabled.*purpose/);
});
test('Rejects invalid fields and invalid service combinations',()=>{
  for (const [key,value] of [['source','  '],['destination',';'],['purpose',''],['expiry','2026-02-29'],['protocol','TCPIP'],['action',''],['service','0'],['service','65536'],['service','1.3'],['service','abc'],['service','443,80']]) {
    assert.throws(()=>run({[key]:value}),{field:key});
  }
  assert.throws(()=>run({protocol:'UDP',service:'ssh'}),{field:'service'});
  assert.doesNotThrow(()=>run({protocol:'UDP',service:'65535'}));
});
test('Ticket omits the raw source, destination and justification by default',()=>{
  const rule = {...samples.vendor,source:'secret1',destination:'secret2',reason:'secret3'};
  const result={...assess(rule),dataset:'Test'};
  assert.doesNotMatch(ticket(result,rule),/secret/);
  assert.match(ticket(result,rule,true),/secret1[\s\S]*secret2[\s\S]*secret3/);
});
test('No storage or outbound data features. Request links have static addresses and no referrer',()=>{
  const source = path => readFileSync(new URL('../../'+path,import.meta.url),'utf8');
  const html=source('rule-checker.html');
  const script=source('rule-checker.js')+source('rule-assessment.js');
  assert.doesNotMatch(script,/fetch\(|localStorage|sessionStorage|indexedDB|innerHTML|insertAdjacentHTML|location\.search|sendBeacon|XMLHttpRequest/);
  assert.match(script,/addEventListener\('pagehide',clear/);
  assert.match(html,/connect-src 'none'/);
  assert.match(html,/form-action 'none'/);
  assert.doesNotMatch(html,/<(?:select|input|textarea) [^>]*\bname=/);
  assert.equal(html.match(/href="\/pilot#review" target="_blank" rel="noopener noreferrer"/g)?.length,2);
  const ids=Array.from(html.matchAll(/\bid="([^"]+)"/g),m=>m[1]);
  assert.equal(ids.length,new Set(ids).size);
  for (const [,id] of script.matchAll(/\$\('([^']+)'\)/g)) assert.ok(ids.includes(id),id);
});

import vm from 'node:vm';
import * as assessment from '../../rule-assessment.js';
test('Port notation must match the explicitly selected protocol',()=>{
  for (const service of ['TCP/3389','3389/tcp','tcp 3389']) {
    assert.match(run({service}).title,/Remote Desktop/);
    assert.match(run({service}).facts,/Any source/);
  }
  assert.throws(()=>run({service:'UDP/443'}),{field:'service'});
});
test('Sample, redacted copy, consent, validation, print and local clearing work together',async()=>{
  const load = file => readFileSync(new URL('../../'+file,import.meta.url),'utf8');
  const nodes={}, events={};
  let copied='', printed=0;
  class Element {
    hidden=false; checked=false; value=''; content=[];
    set textContent(text){this.content=[text];}
    get textContent(){return this.content.map(v=>v.textContent??v).join('');}
    append(el){this.content.push(el);}
    replaceChildren(){this.content=[];}
    focus(){} scrollIntoView(){} reportValidity(){}
    querySelectorAll(){return Object.values(nodes).filter(n=>n['aria-invalid']);}
    setAttribute(k,v){this[k]=v;} removeAttribute(k){delete this[k];}
    setCustomValidity(v){this.error=v;}
    reset(){for (const n of Object.values(nodes)) { n.value=''; n.checked=false; }}
  }
  for (const [,id] of load('rule-checker.html').matchAll(/\bid="([^"]+)"/g)) nodes[id]=new Element();
  const location={hash:'#demo',pathname:'/rule-checker'};
  vm.runInNewContext(load('rule-checker.js').replace(/^import .*;$/gm,''),{
    ...assessment, location, Option:Element, history:{replaceState(){location.hash='';}},
    window:{addEventListener(k,cb){events[k]=cb;},print(){printed++;}},
    document:{getElementById:key=>nodes[key],createElement:()=>new Element()},
    navigator:{clipboard:{writeText:value=>{copied=value;}}}
  });
  assert.equal(nodes.assessment.hidden,false);
  assert.match(nodes.priority.textContent,/High/);
  await nodes.copy.onclick();
  assert.doesNotMatch(copied,/Support server/);
  nodes.include.checked=true;
  nodes.include.onchange();
  await nodes.copy.onclick();
  assert.match(copied,/Support server/);
  nodes.print.onclick();
  assert.equal(printed,1);
  const form=nodes['rule-form'];
  nodes.service.value='99999';
  form.oninput();
  assert.equal(nodes.assessment.hidden,true);
  assert.equal(nodes.details.textContent,'');
  assert.equal(location.hash,'');
  form.onsubmit({preventDefault(){}});
  assert.match(nodes.service.error,/65535/);
  nodes.website.onclick();
  assert.equal(nodes.service.error,'');
  assert.match(nodes.priority.textContent,/Low/);
  assert.equal(nodes.include.checked,false);
  events.pagehide();
  assert.equal(nodes.assessment.hidden,true);
  assert.equal(nodes.source.value,'');
  assert.equal(nodes.guidance.textContent,'');
});
