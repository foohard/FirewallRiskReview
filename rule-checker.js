import { assess, samples, safeguards, zones, purposes, scope, ticket } from './rule-assessment.js?v=e60d80d7cc';

const $ = id => document.getElementById(id);
const form = $('rule-form');
const keys = ['from','to','source','destination','protocol','service','action','logging','purpose','expiry','reason'];
let last = null;
let sample = false;

function addOptions(id,values) {
  $(id).append(new Option('Select one','',true,true));
  for (const value of values) $(id).append(new Option(value,value));
}
addOptions('from',zones);
addOptions('to',zones);
addOptions('purpose',purposes);
function read() {
  const rule = Object.fromEntries(keys.map(id=>[id,$(id).value.trim()]));
  for (const key of Object.keys(safeguards)) rule[key] = $(key).checked;
  return rule;
}
function write(tag, text, parent) {
  const node = document.createElement(tag);
  node.textContent = text;
  parent.append(node);
  return node;
}
function clearCopy() {
  $('manual').hidden = true;
  $('manual-text').value = '';
  $('copied').textContent = '';
}
function invalidate() {
  if (last) $('fresh').hidden = false;
  last = null;
  $('error').hidden = true;
  $('error').textContent = '';
  for (const field of form.querySelectorAll('[aria-invalid]')) {
    field.removeAttribute('aria-invalid');
    field.setCustomValidity('');
  }
  $('include').checked = false;
  clearCopy();
  $('details').hidden = true;
  $('assessment').hidden = true;
  for (const id of ['details','guidance','dataset','result-title','priority','action-note','context']) $(id).replaceChildren();
  $('welcome').hidden = false;
}
function sync() {
  const all = $('protocol').value === 'Any';
  const disabled = all || $('protocol').value === 'ICMP';
  $('service').disabled = disabled;
  if (disabled) $('service').value = '';
  $('service').placeholder = disabled ? (all ? 'All services' : 'No ports') : '443, HTTPS or Any';
  $('service-help').textContent = disabled ? (all ? 'This covers all protocols and ports.' : 'ICMP has no destination port. Confirm the required message types separately.') : 'Use one port from 1 to 65535, a service name such as HTTPS or RDP, or Any.';
  $('safeguards').hidden = $('safeguards').disabled = $('action').value === 'Deny';
  if ($('safeguards').disabled) for (const key of Object.keys(safeguards)) $(key).checked = false;
}
function clear() {
  form.reset();
  sample = false;
  invalidate();
  sync();
  $('fresh').hidden = true;
}
function focusHeading(id) {
  $(id).focus({preventScroll:true});
  $(id).scrollIntoView({block:'start'});
}
function run() {
  const rule = read();
  const date = new Date().toISOString().slice(0,10);
  let result;
  try { result = assess(rule,date); }
  catch (err) {
    invalidate();
    $('error').textContent = err.message;
    $('error').hidden = false;
    const field = $(err.field);
    if (field) {
      field.setAttribute('aria-invalid','true');
      field.setCustomValidity(err.message);
      field.reportValidity();
    }
    return;
  }
  const data = (sample ? 'Fictional example' : 'Single-rule assessment') + ', ' + date + ' UTC';
  invalidate();
  last = {rule,result:{...result,dataset:data}};
  $('dataset').textContent = data;
  $('priority').className = 'badge ' + result.priority;
  $('priority').textContent = result.priority + ' review priority';
  $('action-note').textContent = 'Automated check';
  $('result-title').textContent = result.title;
  $('context').textContent = result.context;
  const guide = $('guidance');
  write('p',result.facts,guide);
  write('h3','What to check',guide);
  const list = write('ul','',guide);
  for (const item of result.review) write('li',item,list);
  write('h3','Evidence and approval',guide);
  write('p',result.evidence,guide);
  write('p',result.timing,guide);
  $('scope').textContent = scope;
  $('welcome').hidden = true;
  $('assessment').hidden = false;
  focusHeading('result-title');
}
function useSample(key) {
  clear();
  for (const [id,value] of Object.entries(samples[key])) {
    if (typeof value === 'boolean') $(id).checked = value;
    else $(id).value = value;
  }
  sync();
  sample = true;
  run();
}
function removeDemo() {
  if (location.hash === '#demo') history.replaceState(null,'',location.pathname);
}
form.onsubmit = event => {
  event.preventDefault();
  run();
};
form.oninput = form.onchange = () => { sample = false; invalidate(); sync(); removeDemo(); };
$('clear').onclick = ()=>{clear();removeDemo();focusHeading('from');};
$('edit').onclick = ()=>focusHeading('from');
for (const key of Object.keys(samples)) $(key).onclick = ()=>{removeDemo();useSample(key);};
$('include').onchange = () => {
  clearCopy();
  const details = $('details');
  details.replaceChildren();
  details.hidden = !last || !$('include').checked;
  if (details.hidden) return;
  write('h3','Rule details',details);
  for (const [name, value] of [['Source',last.rule.source], ['Destination',last.rule.destination], ['Justification',last.rule.reason || 'Not supplied']]) {
    const field = write('p','',details);
    write('strong',name + ' ',field);
    write('span',value,field);
  }
};
$('print').onclick = ()=>{ if (last) window.print(); };
$('copy').onclick = async () => {
  if (!last) return;
  clearCopy();
  const active = last, include = $('include').checked;
  const value = ticket(active.result,active.rule,include);
  const stillActive = () => last === active && $('include').checked === include;
  try {
    await navigator.clipboard.writeText(value);
    if (stillActive()) $('copied').textContent = 'Copied to your clipboard. Check the text before sharing.';
  } catch {
    if (!stillActive()) return;
    $('manual').hidden = false;
    $('manual-text').value = value;
    $('manual-text').focus();
    $('manual-text').select();
  }
};
window.addEventListener('pagehide',clear);
clear();
$('check').disabled = false;
if (location.hash === '#demo') useSample('vendor');
