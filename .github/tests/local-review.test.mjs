import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeMapped, inspectColumns, resolveMapping, cancelMapping } from '../../mapping.js';
import { openReview, saveReview, reconstruct } from '../../local-review.js';
import { csvTracker, htmlReport } from '../../analyzer-export.js';
import { executiveReport } from '../../dashboard.js';

const passphrase = 'fictional demo passphrase 0472';
const data = [
  'Asset\tOrigin\tEndpoint\tAccess\tDecision\tReference\tLogging\tInternal only',
  'PrivateLabel\tAny\tPrivateEndpoint\t3389\tAllow\tPrivateRuleId\tYes\tIgnoredColumn',
  'Second\tOffice\tPortal\tHTTPS\tAllow\tB\tOff\tIgnoredColumn',
  'Third\tOffice\tPortal\tHTTPS\tDeny\tC\tYes\tIgnoredColumn'
].join('\r\n');
const mapping = {name:0, source:1, destination:2, service:3, action:4, id:5, logging:6};
const accepted = 'Reviewed and risk accepted';
const note = 'Owner confirmed • ticket A-01\nReview by the deadline';
const future = '2999-11-20';

function fixture() {
  const result = {...analyzeMapped(data,mapping), data, mapping, sample:false};
  Object.assign(result.rows[0], {reviewStatus:accepted, memo:note, nextDate:future});
  result.rows[1].memo = '=PrivateMemo()';
  return result;
}

test('Encrypted save and resume preserves mapped policy, decisions and notes, excludes unrelated app state', async () => {
  const result = fixture();
  result.search = 'PrivateSearch';
  result.rows[0].temporaryLabel = 'Temporary state';
  const file = await saveReview(result,passphrase);
  assert.ok(file instanceof Uint8Array);
  assert.doesNotMatch(new TextDecoder().decode(file),/Private|IgnoredColumn|Owner confirmed|fictional demo passphrase/);
  const resumed = await openReview(file.buffer,passphrase);
  assert.equal(resumed.reopened,0);
  assert.equal(resumed.sample,false);
  assert.equal(resumed.search,undefined);
  assert.equal(resumed.rows[0].temporaryLabel,undefined);
  assert.equal(resumed.rows[0].reviewStatus,accepted);
  assert.equal(resumed.rows[0].memo,note);
  assert.equal(resumed.rows[0].nextDate,future);
  assert.equal(resumed.rows[0].id,'PrivateRuleId');
  assert.equal(resumed.rows[0].destination,'PrivateEndpoint');
  assert.equal(resumed.rows[1].reviewStatus,'Open');
  assert.equal(resumed.rows[1].memo,'=PrivateMemo()');
  assert.equal(resumed.rows[2].state,'deny');
  for (const redacted of [htmlReport(resumed),csvTracker(resumed),executiveReport(resumed)]) {
    assert.doesNotMatch(redacted,/PrivateLabel|PrivateEndpoint|PrivateRuleId|IgnoredColumn|PrivateSearch/);
  }
  assert.doesNotMatch(executiveReport(resumed),/PrivateMemo|ticket A-01/);
  assert.match(csvTracker(resumed),/'=PrivateMemo\(\)/);
  assert.match(csvTracker(resumed),/ticket A-01/);
  assert.match(csvTracker(resumed),/2999-11-20/);
  assert.match(csvTracker(resumed,true),/PrivateLabel.*PrivateRuleId/);
});

test('A wrong passphrase, damaged download or unrecognized file cannot restore a review', async () => {
  const file = await saveReview(fixture(), passphrase);
  await assert.rejects(openReview(file,'wrong demo passphrase'),/passphrase/i);
  const damaged = file.slice();
  damaged[damaged.length-1] ^= 1;
  await assert.rejects(openReview(damaged,passphrase),/couldn't open/);
  await assert.rejects(openReview(new Uint8Array(128),passphrase),/valid .*frr/i);
  await assert.rejects(openReview(file.slice(0,16),passphrase),/valid .*frr/i);
  await assert.rejects(openReview(file,''),/passphrase/i);
  for (const bad of ['', 'too short', ' '.repeat(15), 'x'.repeat(257)]) {
    await assert.rejects(saveReview(fixture(),bad), /passphrase/i);
  }
  const invalid = fixture();
  invalid.rows[0].nextDate='2026-02-30';
  await assert.rejects(saveReview(invalid,passphrase),/valid.*date/i);
});

test('A saved review re-evaluates active findings and dates on the UTC day it is opened', async t => {
  t.mock.timers.enable({apis:['Date'],now:Date.parse('2026-08-15T23:59:00Z')});
  const text = [
    'Source,Destination,Service,Action,Expiry',
    'Any,Remote,3389,Allow,2026-08-15',
    'Any,Portal,HTTPS,Allow,Never',
    'Any,Other,HTTPS,Allow,Never',
    'Any,App,HTTPS,Allow,Never',
    'Office,DB,HTTPS,Allow,2026-08-15'
  ].join('\n');
  const auto = await resolveMapping(text);
  const result = {...analyzeMapped(text,auto),data:text,mapping:auto,sample:true};
  assert.equal(result.rows[4].findings.length,0);
  const due = '2026-08-16';
  Object.assign(result.rows[0],{reviewStatus:accepted,memo:note,nextDate:future});
  Object.assign(result.rows[1],{reviewStatus:'Remediated',nextDate:due});
  Object.assign(result.rows[2],{reviewStatus:'Reviewed as intended',nextDate:future});
  Object.assign(result.rows[3],{reviewStatus:'Remediation planned',nextDate:due});
  const file = await saveReview(result,passphrase);
  t.mock.timers.tick(60000);
  const restored = await openReview(file,passphrase);
  assert.equal(restored.sample,true);
  assert.equal(restored.saved,'2026-08-15');
  assert.equal(restored.date,due);
  assert.equal(restored.reopened,2);
  assert.equal(restored.rows[0].previousStatus,accepted);
  assert.equal(restored.rows[0].reviewStatus,'In review');
  assert.equal(restored.rows[0].memo,note);
  assert.equal(restored.rows[1].previousStatus,'Remediated');
  assert.equal(restored.rows[1].reviewStatus,'In review');
  assert.equal(restored.rows[2].reviewStatus,'Reviewed as intended');
  assert.equal(restored.rows[3].reviewStatus,'Remediation planned');
  assert.ok(restored.rows[4].findings.some(f=>f.code==='expiry'));
});

test('Saved payload validation rejects duplicate decisions, invalid dates, extra statuses and missing rows', () => {
  const decision = {line:2, status:'Open', memo:'', nextDate:'', flags:'rdp-High'};
  const payload = {version:1, data, mapping, sample:false, saved:'2026-11-01', decisions:[decision]};
  assert.equal(reconstruct(payload).rows[0].reviewStatus,'Open');
  for (const patch of [
    {version:3},{sample:'false'},{saved:'2026-11-31'},{mapping:null},{decisions:[decision,decision]},
    {decisions:[null]},{decisions:[] ,data:null},{decisions:[{...decision,line:4}]},
    ...[{status:'Approved automatically'},{line:5},{memo:'x'.repeat(601)},{nextDate:'2026-02-31'}]
      .map(fields=>({decisions:[{...decision,...fields}]}))
  ]) assert.throws(()=>reconstruct({...payload,...patch}));
});

test('FortiGate and Palo Alto column suggestions keep addresses, zones, service, application and IDs distinct', () => {
  const forti = 'Policy ID,UUID,srcintf,srcaddr,dstintf,dstaddr,service,action,status,logtraffic\n1,ABC,WAN,Any,LAN,Server,3389,Accept,enable,all';
  const suggested = inspectColumns(forti);
  assert.match(suggested.hint,/FortiGate/);
  assert.deepEqual(suggested.conflicts,[]);
  assert.equal(suggested.matches.id,1);
  assert.equal(suggested.review,true);
  const a = analyzeMapped(forti).rows[0];
  assert.deepEqual([a.id,a.sourceZone,a.source,a.destinationZone,a.destination,a.priority],['ABC','WAN','Any','LAN','Server','High']);
  const palo = '#,Rule UUID,Name,From,Source,To,Destination,Application,Service,Action,Disabled\n4,DEF,Web,Outside,Any,DMZ,Front,ssl,tcp/443,Allow,No';
  assert.match(inspectColumns(palo).hint,/Palo Alto/);
  const b = analyzeMapped(palo).rows[0];
  assert.deepEqual([b.id,b.sourceZone,b.destinationZone,b.application,b.service,b.state],['DEF','Outside','DMZ','ssl','tcp/443','active']);
  assert.equal(analyzeMapped(palo.replace(',No',',Yes')).rows[0].state,'disabled');
});

test('Custom mappings require distinct, valid columns and fail closed on ambiguous fields', async () => {
  const normal = 'Source,Destination,Service,Action\nA,B,HTTPS,Allow';
  assert.deepEqual(await resolveMapping(normal),{source:0,destination:1,service:2,action:3});
  const meta = inspectColumns(data);
  assert.ok(meta.review && meta.missing.includes('source'));
  assert.equal(analyzeMapped(data,mapping).rows[0].priority,'High');
  const duplicate = 'Source,SrcAddr,Destination,Service,Action,Enabled,Disabled\nA,Any,B,HTTPS,Allow,Yes,Yes';
  assert.deepEqual(inspectColumns(duplicate).conflicts,['source','enabled','disabled']);
  assert.throws(()=>analyzeMapped(duplicate),/matching columns/);
  for (const bad of [null, [], {}, {...mapping,src:7}, {...mapping, action:3},
    {...mapping, name:-1}, {...mapping,id:8}, {...mapping, logging:'6'},
    {...mapping,destination:1.4},{source:0,destination:1,service:2,action:3,enabled:4,disabled:5}]) {
    assert.throws(()=>analyzeMapped(data,bad));
  }
  assert.throws(()=>inspectColumns('Source,Destination,Service,Action'));
  assert.throws(()=>analyzeMapped(normal+'\nToo,Few,Columns'));
  assert.throws(()=>inspectColumns('Source,Service,Action\nA,T,Allow'));
});

test('Mapping editor previews the first row, blocks duplicate assignments and cleans up on accept or cancel', async t => {
  const live = [];
  const body = { append(el){live.push(el);} };
  const old = globalThis.document;
  t.after(() => {
    cancelMapping();
    if (old === undefined) delete globalThis.document;
    else globalThis.document = old;
  });
  globalThis.document = {body, createElement(tag) {
    return {
      tag, children:[], append(...nodes){this.children.push(...nodes);},
      setAttribute(k,v){this[k] = v;},
      set innerHTML(value){assert.fail('Imported text cannot be treated as HTML.');},
      showModal(){this.open=true;}, close(){this.open=false;},
      remove(){live.splice(live.indexOf(this),1);}
    };
  }};
  const result = resolveMapping(data);
  assert.equal(live.length,1);
  const dialog = live[0];
  const grid = dialog.children.find(el=>el.className==='map-grid');
  const control = label => grid.children.find(item=>item.children.some(el=>el['aria-label']===label));
  const choose = (label,i) => {
    const [caption,select,preview] = control(label).children;
    assert.ok(caption.textContent.includes(label));
    select.value = String(i);
    select.onchange();
    return preview.textContent;
  };
  assert.match(choose('Source address',1),/Any/);
  assert.match(choose('Destination address',2),/PrivateEndpoint/);
  choose('Service or port',2);
  const [message,buttons] = dialog.children.find(el=>el.className==='map-bottom').children;
  const confirm = buttons.children.find(button=>button.className==='primary');
  confirm.onclick();
  assert.ok(message.textContent);
  assert.equal(dialog.open,true);
  choose('Service or port',3);
  confirm.onclick();
  const chosen = await result;
  assert.equal(live.length,0);
  assert.equal(analyzeMapped(data,chosen).rows[0].priority,'High');
  const plain = 'Source,Destination,Service,Action\nA,B,HTTPS,Allow';
  const forced = resolveMapping(plain,true);
  assert.equal(live.length,1);
  const replacement = resolveMapping(data);
  assert.equal(await forced,null);
  assert.equal(live.length,1);
  cancelMapping();
  assert.equal(await replacement,null);
  assert.equal(live.length,0);
});
