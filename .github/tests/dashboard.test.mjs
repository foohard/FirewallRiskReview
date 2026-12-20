import {test} from 'node:test';
import assert from 'node:assert/strict';
import {analyze} from '../../analyzer-core.js';
import {dashboardData, executiveReport, renderDashboard} from '../../dashboard.js';

const header = 'Name,Source,Destination,Service,Action,Enabled,Logging,Owner,Justification,Hits,Expiry';
const complete = [
  header,
  'Rule1,Office,Reporting,HTTPS,Allow,Yes,Yes,Application team,Payroll,12,Permanent',
  'Rule2,Any,Any,3389,Allow,Yes,No,,,0,2000-01-01',
  'Rule3,Office,Time,NTP,Allow,Yes,Yes,,Time service,12,Permanent',
  'Rule4,Any,Any,Any,Deny,Yes,No,,,0,',
  'Rule5,Any,Any,Any,Allow,No,No,,,0,'
].join('\n');

test('A rule counts once for scoring and once in each applicable breakdown', () => {
  const model = dashboardData(analyze(complete));
  assert.deepEqual([model.total,model.active,model.unknown,model.skipped,model.flags], [5,3,0,2,2]);
  assert.equal(model.score, 33);
  assert.deepEqual(model.counts, [1,0,1]);
  assert.deepEqual(model.categories.map(g => g.code),['rdp','scope','expiry','logging','owner','justification','hits']);
  assert.equal(model.categories.find(g => g.code === 'owner').count, 2);
  assert.ok(model.lead.includes('RDP'));
  assert.equal(model.decided,0);
});

test('Partial checks, skipped rows, malformed values and unknown actions cannot earn a perfect score', () => {
  const row = complete.split('\n')[1];
  const policy = [header,row].join('\n');
  assert.equal(dashboardData(analyze(policy)).score,100);
  for (const text of [
    'Source,Destination,Service,Action\nOffice,Reporting,HTTPS,Allow',
    policy.replace('Allow','Deny'),
    policy.replace('Allow','Unknown'),
    policy + '\n' + row.replace('Allow','Unknown'),
    policy.replace('Permanent','2024-02-31'),
    policy.replace(',12,',',n/a,'),
    policy.replace('Yes,Yes','Yes,what'),
  ]) {
    const current = analyze(text), data = dashboardData(current);
    assert.equal(data.score,null,text);
    assert.ok(data.issues);
    const html = executiveReport(current);
    assert.match(html,/Score withheld/);
    assert.doesNotMatch(html,/NaN|Infinity|100\/100/);
  }
});

test('Only final decisions advance progress, without modifying findings or policy score', () => {
  const current = analyze(complete);
  for (const status of ['Open','More information needed','In review','Remediation planned']) {
    current.rows[1].reviewStatus = status;
    assert.equal(dashboardData(current).decided,0);
  }
  current.rows[1].reviewStatus = 'Reviewed and risk accepted';
  current.rows[2].reviewStatus = 'Reviewed as intended';
  const summary = dashboardData(current);
  assert.deepEqual([summary.accepted,summary.intended,summary.fixed,summary.decided,summary.score],[1,1,0,2,33]);
  current.rows[1].reviewStatus = 'Remediated';
  assert.equal(dashboardData(current).fixed,1);
  assert.equal(dashboardData(current).score,33);
});

test('Standalone executive summary has no cell text, raw metadata, scripts or external requests', () => {
  const current = analyze(complete.replace('Rule1','<script>secret</script>'));
  current.sample = true;
  current.date = '2026-12-19';
  const report = executiveReport(current);
  assert.match(report,/Fictional sample · 2026-12-19 UTC/);
  assert.match(report,/@media print/);
  assert.match(report,/33\/100/);
  current.date = '<script>malicious</script>';
  current.warnings.push('malicious warning');
  current.rows[1].findings[0].next = 'malicious prompt';
  current.rows[1].reviewStatus = 'malicious status';
  for (const html of [report,executiveReport(current)]) {
    assert.doesNotMatch(html,/script>|secret|malicious|3389|Office|Reporting|Payroll|Application team|Rule2|https?:|href=|src=/i);
    assert.match(html,/default-src 'none'/);
  }
});

test('Interactive breakdown filters by category and stays expanded after status changes', () => {
  const nodes = [], calls = [];
  const doc = {createElement(tag) {
    const el = {
      tag, ownerDocument:doc, children:[], append(...items){this.children.push(...items);},
      setAttribute(k,v){this[k]=v;}, replaceChildren(...items){this.children = items;},
      addEventListener(k,fn){this[k] = fn;}
    };
    nodes.push(el);
    return el;
  }};
  const root = doc.createElement('section'), result = analyze(complete);
  renderDashboard(root,result,code => calls.push(code));
  assert.equal(root.children[0].open,false);
  const buttons = nodes.filter(n => n.tag === 'button');
  assert.equal(buttons.length,7);
  buttons[0].click();
  buttons[4].click();
  assert.deepEqual(calls,['rdp','owner']);
  root.children[0].open = true;
  result.rows[1].reviewStatus = 'Reviewed and risk accepted';
  renderDashboard(root,result,code => calls.push(code));
  assert.equal(root.children.length,1);
  assert.equal(root.children[0].open,true);
  assert.equal(root.children[0].children[0].children[2].children[1].textContent,'1 of 2');
});
