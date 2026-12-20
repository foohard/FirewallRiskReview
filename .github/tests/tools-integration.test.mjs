import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {compare} from '../../compare-core.js';
import {analyzeMapped} from '../../mapping.js';
import {csvTracker} from '../../analyzer-export.js';
const file = f=>readFileSync(new URL('../../'+f,import.meta.url),'utf8');

test('Each private tool blocks connections, stays out of form routes and loads only versioned local modules',()=>{
  const headers=file('_headers'), checked=new Set();
  function visit(name) {
    if(checked.has(name)) return;
    checked.add(name);
    const body=file(name);
    assert.doesNotMatch(body,/\b(?:fetch|sendBeacon|localStorage|sessionStorage|indexedDB|WebSocket|innerHTML|XMLHttpRequest)\b/);
    for(const [,target,hash] of body.matchAll(/['"]\.?\/([\w-]+\.(?:css|js))(?:\?v=([a-f0-9]+))?['"]/g)) {
      assert.equal(hash,createHash('sha256').update(file(target)).digest('hex').slice(0,10),target);
      visit(target);
    }
  }
  for(const route of ['rule-checker','analyzer','compare']) {
    const page=file(route+'.html'), policy=headers.split('\n/'+route+'\n')[1].split('\n\n')[0];
    for (const rule of ["default-src 'none'","connect-src 'none'","form-action 'none'","object-src 'none'"]) {
      assert.ok(policy.includes(rule) && page.includes(rule));
    }
    assert.match(policy,/no-transform/);
    assert.ok(file('index.html').includes('href="/'+route+'"'));
    assert.ok(file('sitemap.xml').includes('/'+route+'</loc>'));
    assert.doesNotMatch(page,/<(?:script|iframe|img)[^>]+src="(?:https?:)?\/\//i);
    visit(route+'.html');
  }
  assert.ok(checked.has('local-review.js') && checked.has('compare-core.js') && checked.has('rule-assessment.js'));
});
test('A dated decision in an exported named tracker matches the old ID, and expanded scope reopens it',()=>{
  const prior='Policy UUID,Name,SrcAddr,DstAddr,Service,Action,Logtraffic\nA5,Vendor,Team,Host,RDP,Accept,disable';
  const previous=analyzeMapped(prior);
  previous.rows[0].reviewStatus='Reviewed and risk accepted';
  previous.rows[0].nextDate='2999-05-21';
  const tracker=csvTracker(previous,true);
  const now=analyzeMapped(prior.replace('Vendor,Team','Renamed,Any'));
  const item=compare(previous,now,tracker).items[0];
  assert.equal(item.stale,true);assert.equal(item.by,'ID');
  assert.equal(item.due,false);assert.equal(item.decision.due,'2999-05-21');
  assert.equal(item.b.priority,'High');assert.equal(item.b.reviewStatus,undefined);
  assert.throws(()=>compare(previous,now,csvTracker(previous)),/names and IDs/);
});
