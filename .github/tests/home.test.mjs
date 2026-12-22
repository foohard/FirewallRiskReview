import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { runInNewContext } from 'node:vm';

const read = path => readFileSync(new URL('../../'+path, import.meta.url));
const html = read('index.html').toString();
const script = read('home.js').toString();

test('The new homepage keeps demo links, review choices and locally versioned assets', () => {
  for (const href of ['/analyzer#demo','/rule-checker#demo','/compare#demo','/pilot#review','/pilot#governance','/pilot#msp']) {
    assert.ok(html.includes('href="'+href+'"'), href);
  }
  for (const source of [html,read('home.css').toString()]) {
    for (const [,path,version] of source.matchAll(/"\/([\w./-]+)\?v=([0-9a-f]+)"/g)) {
      assert.equal(createHash('sha256').update(read(path)).digest('hex').slice(0,10),version,path);
    }
  }
  assert.doesNotMatch(script,/\b(fetch|sendBeacon|localStorage|innerHTML|XMLHttpRequest)\b/);
});

function setup(){
  function element(attributes={}) {
    const listeners={}, classes=new Set();
    return {hidden:true, attributes,
      setAttribute(k,v){attributes[k]=v},getAttribute(k){return attributes[k]},
      addEventListener(k,fn){listeners[k]=fn},click(target=this){listeners.click({target})},
      closest(){return this},classList:{toggle(name){if(classes.delete(name))return false;classes.add(name);return true}}};
  }
  const elements = Object.fromEntries(['.chooser','.toggle','#navigation','.art','.motion','[data-year]'].map(s=>[s,element()]));
  const options=[...html.matchAll(/<button [^>]*aria-controls="(finding-R-\d+)"/g)].map(([,id])=>{
    assert.ok(html.includes('id="'+id+'"'));
    elements[id]=element();
    return element({'aria-controls':id});
  });
  elements['.chooser'].querySelectorAll=()=>options;
  elements['#navigation'].querySelectorAll=()=>[];
  const one = name=>elements[name];
  const media={matches:true,addEventListener(){}};
  runInNewContext(script,{document:{...element(),querySelector:one,getElementById:one},window:{matchMedia:()=>media}});
  return {one,options};
}

test('Each sample rule shows exactly its own assessment and announces selection',()=>{
  const {one,options}=setup();
  assert.equal(options.length,4);
  assert.equal(one('.chooser').hidden,false);
  for(const selected of options){
    one('.chooser').click(selected);
    for(const option of options){
      assert.equal(option.getAttribute('aria-pressed'),String(selected===option));
      assert.equal(one(option.getAttribute('aria-controls')).hidden,option!==selected);
    }
  }
});

test('Mobile navigation and motion have reversible keyboard-accessible controls',()=>{
  const {one}=setup();
  for (const selector of ['.toggle','.motion']) assert.equal(one(selector).hidden,false);
  for (const expanded of [true,false]){
    one('.toggle').click();
    assert.equal(one('.toggle').getAttribute('aria-expanded'),String(expanded));
    one('.motion').click();
    assert.equal(one('.motion').getAttribute('aria-label'),expanded?'Resume animation':'Pause animation');
  }
});
