import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';

const source = file => readFileSync(new URL('../../' + file, import.meta.url), 'utf8');
const html = source('pilot.html');
const script = source('app.js');

// Simulate the configured form. No calls to Cloudflare or the inquiry database.
async function session(hash, restored = []) {
  const nodes = {};
  const requests = [];
  const values = {name:'Example', email:'test@example.org', company_type:'Other'};
  const controls = {
    focus(){}, reset(){}, setAttribute(){}, removeAttribute(){},
    reportValidity(){ return true; },
    addEventListener(event, hook){ this[event] = hook; }
  };
  for (const [tag, id] of html.matchAll(/<[^<>]+\bid="([^"]+)"[^<>]*>/g)) {
    nodes[id] = {...controls, hidden:tag.includes(' hidden'), disabled:tag.includes(' disabled'), dataset:{}};
  }
  const choices = Array.from(html.matchAll(/<input type="checkbox" name="services" value="([^"]+)"/g),
    ([,value]) => ({...controls, value, checked:restored.includes(value)}));
  const selected = () => choices.filter(c => c.checked).map(c => c.value);
  const document = {
    getElementById(id){ return nodes[id]; },
    querySelectorAll(selector){ return selector === 'input[name="services"]' ? choices : []; },
    createElement(){ return {}; },
    head:{append(script){ script.onload(); }}
  };
  vm.runInNewContext(script, {
    AbortSignal, document,
    window:{location:{hash}, setTimeout, clearTimeout, turnstile:{
      render(element, opts){ opts.callback('synthetic-token'); return 1; }
    }},
    FormData:class {
      get(key){ return values[key] ?? ''; }
      getAll(key){ return key === 'services' ? selected() : []; }
    },
    fetch:async (path, options) => {
      requests.push({path, body: options.body && JSON.parse(options.body)});
      if (path === '/api/config') return Response.json({formEnabled:true, turnstileSiteKey:'test'});
      return Response.json({ok:true,reference:'synthetic-id'});
    }
  });
  await new Promise(resolve => setImmediate(resolve));
  const toggle = value => {
    const choice = choices.find(c => c.value === value);
    choice.checked = !choice.checked;
    choice.change();
  };
  return {selected, toggle, values, requests, nodes, send:() => nodes['inquiry-form'].submit({preventDefault(){}})};
}

test('Only known service links preselect an option and never submit a request', async () => {
  for (const service of ['review', 'governance', 'msp']) {
    assert.ok(html.includes('id="' + service + '"'));
    const page = await session('#' + service);
    assert.deepEqual(page.selected(), [service]);
    assert.deepEqual(page.requests.map(r => r.path), ['/api/config']);
  }
  for (const hash of ['', '#request', '#audit', '#review?count=3', '#msp&name=Example']) {
    assert.deepEqual((await session(hash)).selected(), []);
  }
  assert.deepEqual((await session('#review', ['migration'])).selected(), ['migration']);
});

test('Visitors can choose multiple services or request advice and clear all selections', async () => {
  const page = await session('#governance');
  page.toggle('audit');
  assert.deepEqual(page.selected(), ['audit','governance']);
  page.toggle('unsure');
  assert.deepEqual(page.selected(), ['unsure']);
  page.toggle('optimization');
  assert.deepEqual(page.selected(), ['optimization']);
  page.toggle('optimization');
  assert.deepEqual(page.selected(), []);
});

test('The form sends only the contact fields, explicit choices, notes and verification', async () => {
  const page = await session('#review');
  page.toggle('migration');
  Object.assign(page.values, {ruleCount:'101-500', frequency:'once', message:'  Review access.  '});
  await page.send();
  assert.equal(page.requests.length, 2);
  assert.deepEqual(page.requests[1], {path:'/api/inquiries', body:{
    name:'Example', email:'test@example.org', company:'', companyType:'Other', platform:'',
    services:['review','migration'], ruleCount:'101-500', frequency:'once', message:'Review access.',
    website:'', turnstileToken:'synthetic-token'
  }});
});

test('Discovery is optional, starts blank and only sends a choice on submission', async () => {
  const select = html.match(/<select id="discovery" name="discovery">([\s\S]*?)<\/select>/);
  assert.ok(select);
  assert.match(html, /<label for="discovery">How did you find us\? .*?\(optional\)/);
  assert.doesNotMatch(select[1], /\bselected\b/);
  const values = Array.from(select[1].matchAll(/<option value="([^"]*)"/g), ([,v]) => v);
  assert.deepEqual(values, ['', 'google', 'bing', 'other-search', 'referral', 'other']);
  assert.doesNotMatch(script, /document\.referrer|location\.search|URLSearchParams|sessionStorage|localStorage/);
  for (const choice of values) {
    const page = await session('#msp');
    page.values.discovery = choice;
    assert.deepEqual(page.requests.map(r => r.path), ['/api/config']);
    await page.send();
    assert.equal(page.requests[1].body.discovery, choice || undefined);
  }
});

test('Scope inputs are optional and use the supported ranges and frequencies', async () => {
  const options = name => {
    const select = html.split('name="' + name + '">')[1].split('</select>')[0];
    return Array.from(select.matchAll(/<option value="([^"]*)"/g), ([,value]) => value);
  };
  assert.deepEqual(options('ruleCount'), ['', '1-100','101-500','501-1000','1001-5000','5001+','unsure']);
  assert.deepEqual(options('frequency'), ['', 'once','quarterly','semiannual','annual','unsure']);
  assert.match(html, /<textarea[^>]+name="message"[^>]+maxlength="1500"/);
  const page = await session('#request');
  await page.send();
  const body = page.requests[1].body;
  assert.deepEqual([body.services, body.ruleCount, body.frequency], [[], '', '']);
});

test('The quarterly request has editable service and frequency defaults, with no automatic submission', async () => {
  const page = await session('#quarterly');
  assert.deepEqual(page.selected(),['governance']);
  assert.equal(page.nodes.frequency.value,'quarterly');
  assert.equal(page.nodes['service-picker'].open,false);
  assert.deepEqual(page.requests.map(r=>r.path),['/api/config']);
  page.toggle('governance');
  page.toggle('review');
  page.values.frequency='once';
  await page.send();
  assert.deepEqual(page.requests[1].body.services,['review']);
  assert.equal(page.requests[1].body.frequency,'once');
  const restored = await session('#quarterly',['migration']);
  assert.deepEqual(restored.selected(),['migration']);
  assert.notEqual(restored.nodes.frequency.value,'quarterly');
});
