import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {DatabaseSync} from 'node:sqlite';
import worker from '../../_worker.js';

const file=path=>readFileSync(new URL('../../'+path, import.meta.url),'utf8');
const origin='https://firewallriskreview.com';
const measurement=file('interest.js');
const pages=['firewall-rule-review-service','quarterly-firewall-rule-review','msp-firewall-reviews','quarterly-firewall-review-report','zero-hit-firewall-rules'];

test('Buyers can reach the distinct offers and useful examples without analytics on private tools',()=>{
  const home=file('index.html'), sitemap=file('sitemap.xml');
  for (const slug of pages){
    const html=file(slug+'.html');
    const path=origin+'/'+slug;
    assert.ok(home.includes('href="/'+slug+'"') && sitemap.includes('<loc>'+path+'</loc>'));
    assert.ok(html.includes('rel="canonical" href="'+path+'"'));
    assert.equal((html.match(/<h1\b/g)||[]).length,1);
    assert.ok(html.includes('src="/interest.js?v=') && html.includes('href="/pilot#'));
    assert.ok(measurement.includes("'/"+slug+"'"));
  }
  for (const path of ['analyzer','rule-checker','compare','privacy']) assert.doesNotMatch(file(path+'.html'),/interest\.js|api\/interest/);
  assert.doesNotMatch(measurement,/localStorage|sessionStorage|FormData|\.cookie|\.value\b|location\.(href|hash|search)/);
});
function visit(pathname,opts={}){
  const sent=[], handlers={};
  const document={
    referrer:opts.referrer||'',visibilityState:'visible',
    addEventListener(k,fn){handlers[k]=fn},removeEventListener(){},
    getElementById(){return {addEventListener:document.addEventListener}}
  };
  runInNewContext(measurement,{navigator:opts.navigator||{},window:{},URL,
    location:{pathname,origin,hostname:'firewallriskreview.com'},document,
    fetch:async (url,options)=>{assert.equal(url,'/api/interest');sent.push(options);return {ok:true}}
  });
  return {sent,handlers,click(link){
    handlers.click({isTrusted:true,target:{closest(sel){return sel==='a[href]'?new URL(link,origin):null}}});
  }};
}
test('Count only fixed categories and skip privacy opt-outs, blocked pages and repeat actions',()=>{
  for (const path of ['/analyzer','/compare','/rule-checker','/anything']) assert.equal(visit(path).sent.length,0);
  for(const navigator of [{globalPrivacyControl:true},{doNotTrack:'1'}])assert.equal(visit('/',{navigator}).sent.length,0);
  const v=visit('/',{referrer:'https://www.google.com/search?q=confidential'});
  v.click('/analyzer?private=123#demo');v.click('/analyzer#demo');v.click('/pilot#quarterly');
  v.click('/downloads/Firewall_Risk_Review_Sample.pdf?v=abc');v.click('https://example.com/compare');
  assert.deepEqual(v.sent.map(s=>s.body),['home.search_entry','home.analyzer_demo','home.request_quarterly','home.sample_pdf']);
  assert.ok(v.sent.every(s=>s.credentials==='omit'&&s.referrerPolicy==='origin'&&s.keepalive));
  const q=visit('/pilot',{referrer:'https://google.com.bad.invalid/'});
  q.handlers.focusin({isTrusted:true});q.handlers.focusin({isTrusted:true});
  assert.deepEqual(q.sent.map(s=>s.body),['quote.other_view','quote.form_start']);
});
function database(){
  const sql=new DatabaseSync(':memory:');
  sql.exec(file('README.md').split('```sql')[1].split('```')[0]);
  const env={LEADS_DB:{
    prepare(text){return {bind(...args){this.args=args;return this},run(){
      const statement=sql.prepare(text);
      return this.args?statement.run(Object.fromEntries(this.args.map((arg,i)=>['?'+(i+1),arg]))):statement.run();
    }}},
    batch(statements){return statements.map(s=>s.run())}
  }};
  return {sql,env};
}
async function post(env,body,headers={},path='/api/interest'){
  const response=await worker.fetch(new Request(origin+path,{method:'POST',body,headers:{
    origin,'sec-fetch-site':'same-origin','content-type':'text/plain','content-length':String(Buffer.byteLength(body)),...headers
  }}),env);
  assert.equal(await response.text(),'');
  return response.status;
}
test('The counter rejects unknown fields, oversized, cross-site and read attempts, and respects privacy signals',async()=>{
  const {sql,env}=database();
  for (const body of ['home.submit','home.confirmed','home.form_start','analyzer.search_entry','private.tool','home.other_view.extra','x'.repeat(50)])assert.equal(await post(env,body),400);
  for(const headers of [{origin:'https://external.invalid'},{'sec-fetch-site':'cross-site'}])assert.equal(await post(env,'home.other_view',headers),403);
  assert.equal(await post(env,'home.other_view',{},'/api/interest?a=1'),403);
  assert.equal(await post(env,'home.other_view',{'content-type':'application/json'}),415);
  assert.equal(await post(env,'home.other_view',{'sec-gpc':'1'}),204);
  assert.equal(await post(env,'home.other_view',{dnt:'1'}),204);
  assert.equal((await worker.fetch(new Request(origin+'/api/interest'),env)).status,405);
  assert.equal(await post({},'home.other_view'),503);
  assert.equal(sql.prepare("select count(*) n from sqlite_master where name='interest_daily'").get().n,0);
  sql.close();
});
test('Private rolling totals distinguish self-reported requests from public events and never expose contact fields',async()=>{
  const {sql,env}=database();
  for (const label of ['home.search_entry','home.search_entry','review.other_view','review.request_quarterly','quote.form_start','home.analyzer_demo']) {
    assert.equal(await post(env,label),204);
  }
  const summary=()=>sql.prepare('select * from acquisition_28d').get();
  assert.equal(summary().saved_requests,0);
  sql.exec("insert into interest_daily values('2001-01-01','home','other_view',900)");
  sql.prepare("insert into inquiries(reference,created_at,name,email,company_type,message) values(?,datetime('now'),'Test','test@example.org','MSP',?)")
    .run('fictional','Preferred frequency — Quarterly\nHow you found us — Google Search\n\nNotes\nPrivate sample');
  const row=summary();
  assert.deepEqual([row.public_views,row.search_entries,row.demo_clicks,row.quote_clicks,row.form_starts,row.saved_requests,row.quarterly_requests,row.self_reported_search],[3,2,1,1,1,1,1,1]);
  assert.doesNotMatch(JSON.stringify(row),/Private|example|Test|fictional/);
  assert.deepEqual(sql.prepare('pragma table_info(interest_daily)').all().map(row=>row.name),['day','page','action','total']);
  assert.equal(sql.prepare("select count(*) n from interest_daily where page='home' and action='search_entry' and total=2").get().n,1);
  sql.close();
});
