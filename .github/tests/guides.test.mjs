import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import vm from 'node:vm';

const file = path => readFileSync(new URL('../../' + path, import.meta.url), 'utf8');
const template = 'firewall-change-request-template';
const review = 'firewall-rule-review-checklist';

test('Both guides have static crawlable content, reciprocal links and correctly versioned assets', () => {
  for (const [path, other] of [[template,review],[review,template]]) {
    const html = file(path + '.html');
    const canonical = 'https://firewallriskreview.com/' + path;
    assert.equal((html.match(/<h1>/g) || []).length, 1);
    assert.ok(html.includes('rel="canonical" href="' + canonical + '"'));
    assert.ok(file('sitemap.xml').includes('<loc>' + canonical + '</loc>'));
    for (const source of ['index.html','rule-checker.html',other + '.html']) {
      assert.ok(file(source).includes('href="/' + path + '"'));
    }
    for (const href of ['/rule-checker#demo','/pilot#review']) assert.ok(html.includes('href="' + href + '"'));
    for (const [,target,version] of html.matchAll(/"\/([\w-]+\.(?:css|js))\?v=([a-f0-9]+)"/g)) {
      assert.equal(createHash('sha256').update(file(target)).digest('hex').slice(0,10), version, target);
    }
  }
  assert.doesNotMatch(file('guides.js'), /fetch\(|sendBeacon|localStorage|sessionStorage|XMLHttpRequest/);
});

function render(path) {
  const html = file(path + '.html');
  const boxes = Array.from(html.matchAll(/type="checkbox"/g), () => ({checked:false}));
  const ids = Object.fromEntries(Array.from(html.matchAll(/ id="([^"]+)"/g), ([,id]) => [id, {
    addEventListener(event, cb) {this[event]=cb;},
    querySelectorAll() {return boxes;}
  }]));
  if (ids.ticket) ids.ticket.textContent = html.split('id="ticket">')[1].split('</pre>')[0].replace(/<\/?b>/g,'');
  const results = {ids, boxes};
  const context = {
    document:{getElementById:id=>ids[id],createRange:()=>({selectNodeContents(el){results.selected=el;}})},
    window:{addEventListener(){},print(){results.printed=true;},getSelection:()=>({removeAllRanges(){},addRange(){}})},
    navigator:{clipboard:{writeText(text){results.copied=text;}}}
  };
  vm.runInNewContext(file('guides.js'),context);
  ids['print-guide'].click();
  assert.ok(results.printed);
  return {context, results};
}

test('Ticket copies the same blank text as the download and selects text when clipboard is unavailable', async () => {
  const {context,results} = render(template);
  const filename = 'Firewall_Change_Request_Template.txt';
  assert.ok(file('_headers').includes('/downloads/'+filename+'\n  Content-Disposition: attachment; filename="'+filename+'"'));
  assert.ok(file(template+'.html').includes('download="'+filename+'"'));
  await results.ids['copy-template'].click();
  assert.equal(results.copied,file('downloads/Firewall_Change_Request_Template.txt').trim());
  context.navigator.clipboard=null;
  await results.ids['copy-template'].click();
  assert.equal(results.selected,results.ids.ticket);
});

test('Checklist reports progress and resets all eight steps', () => {
  const {results:{ids, boxes}} = render(review);
  assert.equal(boxes.length,8);
  assert.equal(ids.completion.value,0);
  boxes[2].checked=true;
  ids['review-steps'].change();
  assert.equal(ids.completion.value,1);
  for(const box of boxes) box.checked=true;
  ids['review-steps'].change();
  assert.equal(ids.completion.value,8);
  ids['reset-steps'].click();
  assert.equal(ids.completion.value,0);
  assert.ok(boxes.every(box=>!box.checked));
});
