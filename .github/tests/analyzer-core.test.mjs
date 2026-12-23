import test from 'node:test';
import assert from 'node:assert/strict';
import {analyze} from '../../analyzer-core.js';

const header = 'Source,Destination,Service,Action';
const run = data => analyze(header + '\n' + data);
const codes = row => row.findings.map(finding => finding.code);
const csv = (...lines) => analyze(lines.join('\n'));
const normal = 'branch,office,sync,allow';

test('accepts a minimal policy with an explicit status assumption and no invented evidence', () => {
  const {rows, warnings, coverage} = run(normal);
  assert.equal(rows[0].state, 'active');
  assert.equal(rows[0].priority, 'None');
  assert.deepEqual(codes(rows[0]), []);
  assert.equal(rows[0].line, 2);
  assert.match(warnings.join(' '), /treated as enabled/);
  assert.deepEqual(coverage, {name:false, enabled:false, logging:false, owner:false, justification:false, hits:false, expiry:false});
});

test('normalizes UTF-8 BOM, CRLF, escaped quotes, quoted lists and multiline values while preserving source line numbers', () => {
  const text = '\uFEFF\r\nRule Name,Source Address,Destination,Service,Action,Description\r\n' +
    '"A, ""Quoted""","branch, staff",hq,sync,permit,"Line A\r\nLine B"\r\n\r\nB,staff,*,"mail, all",accept,Done\r\n';
  const {rows} = analyze(text);
  assert.deepEqual(rows.map(r => r.line), [3,6]);
  assert.equal(rows[0].name, 'A, "Quoted"');
  assert.equal(rows[0].source, 'branch, staff');
  assert.equal(rows[0].priority, 'None');
  assert.equal(rows[1].priority, 'High');
  assert.deepEqual(codes(rows[1]), ['scope']);
});

test('supports TSV, aliases, raw IDs and reverse enabled flags', () => {
  const {rows, coverage} = csv(
    'Policy_ID\t SRC IP \tDSt_Addr\tPorts\tDecision\tDisabled\tHit Count',
    '007\tbranch\tserver\t443\tAllow\tNo\t0',
    '009\tany\tserver\t*\tAllow\tYES\t0',
    '010\tany\tserver\t*\tAllow\tDisabled\t0'
  );
  assert.equal(rows[0].name, '007');
  assert.equal(coverage.name, true);
  assert.equal(coverage.enabled, true);
  assert.equal(coverage.hits, true);
  assert.deepEqual(rows.map(r => r.state), ['active','disabled','disabled']);
  assert.deepEqual(rows.map(r => r.priority), ['Low','None','None']);
});

test('matches only explicit broad scope tokens and classifies the maximum priority per rule', () => {
  const {rows} = csv(header+',Logging',
    'many,all-staff,anything,allow,yes',
    'ANY,office,sync,pass,yes',
    '0.0.0.0/0,::/0,sync,permit,no',
    'admin,*,1-65535,ACCEPT,yes',
    'branch,office,all,Allow,off',
    '0.0.0.0,office,sync,allow,true');
  assert.deepEqual(rows.map(r=>r.priority),['None','Medium','High','High','Medium','None']);
  assert.deepEqual(codes(rows[2]),['scope','logging']);
  assert.match(rows[2].findings[0].reason,/source and destination/);
  for (const row of rows) for (const f of row.findings) {
    for (const k of ['code','priority','title','reason','next']) assert.ok(f[k]);
  }
});

test('disabled, denying and uninterpretable rules are never assigned review findings', () => {
  const {rows, warnings} = csv(header+',Enabled,Logging',
    'any,any,*,allow,false,no',
    'any,any,*,drop,yes,no',
    'any,any,*,deny,true,no',
    'any,any,*,reject,yes,no',
    'any,any,*,Unsupported,yes,no',
    'any,any,*,allow,maybe,no',
    ',any,*,allow,true,no',
    'any,any,*,allow,,no');
  assert.deepEqual(rows.map(r=>r.state),['disabled','deny','deny','deny','unknown','unknown','unknown','unknown']);
  assert.ok(rows.every(r=>r.priority==='None' && r.findings.length===0));
  assert.match(warnings.join(' '),/4 rows were skipped/);
});

test('entirely empty optional fields do not create findings and blank status never opts into review', () => {
  const a=csv(header+',Owner,Logging,Hits,Justification,Expiry',normal+',,,,,');
  assert.ok(Object.values(a.coverage).every(v=>!v));
  assert.deepEqual(codes(a.rows[0]),[]);
  const b=csv(header+',Enabled','any,any,any,allow,');
  assert.equal(b.rows[0].state,'unknown');
});

test('checks accountability only in populated columns and keeps customer notes out of output', () => {
  const result=csv(header+',Business Owner,Description,Hits,Logging',
    normal+',SpecificOwner,SpecificPurpose,1,Yes',normal+',,,0,No');
  assert.deepEqual(codes(result.rows[0]),[]);
  assert.deepEqual(codes(result.rows[1]),['logging','owner','justification','hits']);
  assert.equal(result.rows[1].priority,'Medium');
  assert.doesNotMatch(JSON.stringify(result),/SpecificOwner|SpecificPurpose/);
});

test('expiry is a strict UTC calendar-day comparison and impossible dates are skipped', () => {
  const today = new Date().toISOString().slice(0,10);
  const result=csv(header+',Expiration Date',...['2000-02-29','2025-02-29','2099-12-31','never',today,'2000-01-01T00:00:00Z'].map(v=>normal+','+v));
  assert.deepEqual(result.rows.map(r=>r.priority),['Medium','None','None','None','None','None']);
  assert.match(result.warnings.join(' '),/invalid on 2 eligible rules/);
});

test('invalid counters and logging values are gaps and never become positive findings', () => {
  const result=csv(header+',Logging,Hits',normal+',unknown,-1',normal+',,bad');
  assert.deepEqual(result.rows.map(r=>r.priority),['None','None']);
  assert.match(result.warnings.join(' '),/Hit counts/);
  assert.match(result.warnings.join(' '),/Logging/);
});

test('rejects ambiguous columns, unsupported formats, binary data and ragged rows', () => {
  for (const text of ['',',,,\n',header,header+'\n,,,', 'a;b;c;d\n1;2;3;4',
    header+',SRC\n'+normal+',x',header+',Enabled,Disabled\n'+normal+',1,0',
    'Source,Destination,Action\nA,B,allow', 'Hello\0', 'XYZ\uFFFD',
    header+'\n'+normal+',extra',header+'\na,b',header+'\n"a,b,c,d',header+'\na"b,b,c,d',
    header+'\n"a"x,b,c,d',header+','.repeat(253)+'\n']) {
    assert.throws(()=>analyze(text),error=>error instanceof Error && !(error instanceof TypeError) && error.message.length>5);
  }
});

test('bad input does not echo secret strings in messages', () => {
  assert.throws(()=>run('DoNotRepeat"me,hq,sync,allow'),e=>!e.message.includes('DoNotRepeat'));
  assert.throws(()=>analyze('DoNotRepeatMe,destination,action,service\na,b,c,d'),e=>!e.message.includes('DoNotRepeatMe'));
  assert.doesNotMatch(run('a,b,c,DoNotRepeat').warnings.join(' '),/DoNotRepeat/);
});

test('input limits count UTF-8 bytes and actual records rather than newline count', () => {
  assert.throws(()=>run('€'.repeat(700000)),/2 MiB/);
  assert.equal(run((normal+'\n').repeat(5000)).rows.length,5000);
  assert.throws(()=>run((normal+'\n').repeat(5001)),/5,000/);
});

test('An unrestricted source plus an explicit RDP service or default port warrants high priority',()=>{
  for (const token of ['RDP','MS-RDP','Remote Desktop','3389','TCP/3389','3389/tcp','tcp 3389','TCP_3389','udp-3389','HTTPS;RDP']) {
    const row = run('Any,Admin,'+token+',allow').rows[0];
    assert.equal(row.priority, 'High');
    assert.deepEqual(codes(row),['rdp']);
    assert.match(row.findings[0].next,/multifactor authentication/);
    assert.match(row.findings[0].next,/DMZ/);
    assert.match(row.findings[0].next,/DDoS/);
    assert.match(row.findings[0].reason,/can't confirm internet reachability/);
  }
  const list=run('::/0,system,"http, rdp",permit\n0.0.0.0/0,any,tcp:3389,allow').rows;
  assert.deepEqual(codes(list[0]),['rdp']);
  assert.deepEqual(codes(list[1]),['rdp','scope']);
});
test('RDP specificity, HTTPS context and disabled or denied actions stay distinct',()=>{
  const {rows}=csv(header+',Enabled',
    'Any,server,rdp-group,allow,yes','Any,server,13389,allow,yes','Admin,system,3389,allow,yes',
    'Any,server,rdp,deny,yes','Any,server,rdp,allow,no','Any,server,rdp,allow,unknown',
    'Any,site,https,allow,yes','Any,server,All,allow,yes','Office,any,RDP,allow,yes');
  assert.deepEqual(rows.map(row=>row.priority),['Medium','Medium','None','None','None','None','Medium','High','Medium']);
  assert.ok(rows.every(row=>!codes(row).includes('rdp')));
  assert.match(rows[6].findings[0].next,/public website.*DMZ.*DDoS/);
});
