import test from 'node:test';
import assert from 'node:assert/strict';
import {analyze} from '../../analyzer-core.js';
import {csvTracker, htmlReport} from '../../analyzer-export.js';

const data = `Name,Source,Destination,Service,Action,Enabled,Logging,Owner,Justification,Hits,Expiry
NeverIncluded,SECRET_SRC,SECRET_DST,SECRET_PORT,Deny,Yes,Yes,SECRET_TEAM,SECRET_BUSINESS,19,
OneLow,SECRET_SRC,SECRET_DST,SECRET_PORT,Allow,Yes,Yes,SECRET_TEAM,SECRET_BUSINESS,0,
OneMedium,SECRET_SRC,SECRET_DST,SECRET_PORT,Allow,Yes,No,SECRET_TEAM,SECRET_BUSINESS,18,
OneUnassessed,SECRET_SRC,SECRET_DST,SECRET_PORT,Other,Yes,Yes,SECRET_TEAM,SECRET_BUSINESS,18,
OneHigh,any,*,SECRET_PORT,Allow,Yes,No,SECRET_TEAM,SECRET_BUSINESS,0,2001-08-21
Clean,SECRET_SRC,SECRET_DST,SECRET_PORT,Allow,Yes,Yes,SECRET_TEAM,SECRET_BUSINESS,20,
Off,any,any,any,Allow,No,No,SECRET_TEAM,SECRET_BUSINESS,0,`;
const from = input => ({...analyze(input), sample: true, date: '2026-12-19'});
const result = from(data);
const formulaInput = name => from('Source,Destination,Service,Action,Name\nany,any,any,Allow,"' + name.replaceAll('"','""') + '"');
const splitLines = text => text.trimEnd().split('\r\n');

test('only flagged and unclear rows are listed, with priority order, without raw data', () => {
  for (const build of [htmlReport, csvTracker]) {
    const output = build(result);
    assert.doesNotMatch(output, /SECRET_|OneLow|OneHigh|OneMedium|OneUnassessed|NeverIncluded/);
    const withNames = build(result, true);
    assert.ok(withNames.indexOf('OneHigh') < withNames.indexOf('OneMedium'));
    assert.ok(withNames.indexOf('OneMedium') < withNames.indexOf('OneLow'));
    assert.ok(withNames.indexOf('OneLow') < withNames.indexOf('OneUnassessed'));
    assert.doesNotMatch(withNames, /SECRET_|NeverIncluded|Clean|\bOff\b/);
    for (const row of result.rows.filter(r => r.findings.length)) {
      for (const f of row.findings) {
        assert.ok(output.includes(f.title));
        assert.ok(output.includes(f.next));
      }
    }
  }
  assert.deepEqual(result.rows.map(r => r.line), [2,3,4,5,6,7,8]);
});

test('printable HTML summarizes the full export and omits executable content', () => {
  const report = htmlReport(result);
  assert.match(report, /Fictional sample · 2026-12-19 UTC/);
  assert.match(report, /The analyzer flagged 3 of the 4 enabled allow rules it checked/);
  assert.match(report, /7 imported · 4 assessed · 2 disabled or denied · 1 unassessed/);
  assert.match(report, /Line 6/);
  assert.equal(report.match(/<article>/g).length, 4);
  assert.match(report, /default-src 'none'/);
  assert.match(report, /@media print/);
  assert.doesNotMatch(report, /<script|<link|<iframe|<img|href=|src=|https?:/i);
  const hostile = formulaInput('</bdi><img src=x onerror="bad"> "A" & B');
  const named = htmlReport(hostile, true);
  assert.doesNotMatch(named, /<img/i);
  assert.match(named, /&lt;img src=x onerror=&quot;bad&quot;&gt;/);
  assert.match(named, /&quot;A&quot; &amp; B/);
  assert.doesNotMatch(htmlReport(hostile), /onerror/);
});

test('CSV contains editable tracking fields, one line per rule, and quoted opt-in names', () => {
  const csv = csvTracker(result);
  assert.ok(csv.startsWith('\uFEFF'));
  const lines = splitLines(csv);
  assert.equal(lines.length, 5);
  assert.match(lines[0], /"Reviewer","Target date","Status","Decision and evidence"/);
  assert.doesNotMatch(lines[0], /Rule name/);
  assert.match(lines[1], /^"2026-12-19","Sample","6","High"/);
  assert.match(lines[4], /"5","Unassessed"/);
  const multiline = csvTracker(formulaInput('a,"x"\ny'), true);
  assert.equal(splitLines(multiline).length, 2);
  assert.match(multiline, /"a,""x"" y"/);
});

test('CSV neutralizes leading formula operators and normalizes invisible controls', () => {
  for (const op of ['=', '+', '-', '@', '＋', '－', '＝', '＠']) {
    const csv = csvTracker(formulaInput('  \t\u200B' + op + 'SUM(1,2)'), true);
    assert.ok(csv.includes('"\'' + op + 'SUM(1,2)"'));
    assert.doesNotMatch(csv, /\u200B/);
  }
});

test('coverage gaps, empty assessments and clean reviews are distinguished', () => {
  const clean = from('Source,Destination,Service,Action\ninternal,group,app,permit');
  clean.sample = false;
  const report = htmlReport(clean);
  assert.match(report, /Local analysis/);
  assert.match(report, /The analyzer found no issues in the fields it checked for enabled allow rules/);
  assert.match(report, /No status column/);
  assert.match(report, /logging, owner, justification, hits, expiry/);
  assert.equal(splitLines(csvTracker(clean)).length, 1);
  const none = from('Source,Destination,Service,Action\ninternal,group,app,deny');
  assert.match(htmlReport(none), /no enabled allow rules with enough information to check/);
  assert.doesNotMatch(htmlReport(none), /The analyzer found no issues/);
});
