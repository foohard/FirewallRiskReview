import { analyzeMapped, resolveMapping, cancelMapping } from './mapping.js?v=d683aedd90';
import { renderDashboard, executiveReport } from './dashboard.js?v=32fd9016de';
import { saveReview, openReview, MAX_REVIEW } from './local-review.js?v=9c90a95436';
import { htmlReport, csvTracker, excelTracker, trackerStatuses } from './analyzer-export.js?v=2f6e4e08d0';

const $ = id => document.getElementById(id);
const headers = 'Name,Source,Destination,Service,Action,Enabled,Logging,Owner,Justification,Hits,Expiry';
const example = [
  headers,
  'Remote Desktop,Any,Admin server,TCP/3389,Allow,Yes,Yes,Infrastructure,Server administration,36,',
  'Migration exception,Any,App tier,Any,Allow,Yes,Yes,Platform,Transition,104,2024-06-30',
  'Staff portal,Corporate,Portal,HTTPS,Allow,Yes,Yes,Workplace,Staff access,832,',
  'Public website,Any,Web server,HTTPS,Allow,Yes,Yes,Web team,Public website,81,',
  'Archive sync,App tier,Archive,HTTPS,Allow,Yes,Yes,,Nightly copy,0,',
  'Legacy approval,Operations,Reporting,HTTPS,Allow,Yes,Yes,Analytics,Trial,7,2024-03-01',
  'Client reporting,Analysts,Dashboard,HTTPS,Allow,Yes,Yes,Analytics,Reporting,57,',
  'Inventory updates,Warehouse,Inventory,HTTPS,Allow,Yes,Yes,Logistics,,202,',
  'Time service,Branch,Time servers,NTP,Allow,Yes,Yes,Operations,Time sync,52,',
  'Backup copy,Storage,Archive,HTTPS,Allow,Yes,No,Storage,Backup,5,',
  'Retired exception,Any,Any,Any,Allow,No,No,IT,Retired,0,',
  'Default deny,Any,Any,Any,Deny,Yes,Yes,Operations,Default,12,'
].join('\r\n');

const priorities = ['High','Medium','Low','None'];
const scopeLabels = {enabled:'rule status', logging:'logging', hits:'hit counts', expiry:'expiry dates', owner:'owners', justification:'justification'};
const stateLabels = {disabled:'Disabled rule', deny:'Deny rule', unknown:'Missing or unclear rule details', active:'No issues found in the fields checked'};
const pageSize = 20;
let current = null, selected = null, page = 0, generation = 0;
let ordered = [], dirty = false, operation = 0;
function changed() {
  dirty=true;
  $('session-note').hidden=true;
}
function clearVault() {
  operation++;
  for(const id of ['password','repeat','review-file']) $(id).value='';
  $('vault-error').hidden=true;
  $('vault-error').textContent='';
  $('vault-submit').disabled=false;
}
function announce(text) {
  $('session-note').textContent=text;
  $('session-note').hidden=false;
}
const downloads = new Set();

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}
function error(message = '') {
  $('error').textContent = message;
  $('error').hidden = !message;
}
function fileState(file) {
  generation++;
  selected = file;
  $('picker').value = '';
  $('drop').classList.toggle('chosen', !!file);
  $('drop-title').textContent = file ? file.name : 'Drop a CSV or TSV file here';
  $('file-note').textContent = file ? Math.max(1,Math.ceil(file.size / 1024)).toLocaleString('en-US') + ' KB, ready to analyze' : 'Up to 5,000 rules (2 MiB max)';
  $('browse').textContent = file ? 'Analyze rules' : 'Browse files';
  $('browse').disabled = false;
  $('remove').hidden = !file;
  error();
}
function choose(files) {
  // Resetting the input can invalidate its live FileList. Keep references first.
  files = Array.from(files || []);
  if (!files.length) return;
  fileState(null);
  if (files.length !== 1) return error('Choose one policy file at a time.');
  const file = files[0];
  if (!/\.(csv|tsv)$/i.test(file.name)) return error('The analyzer reads .csv and .tsv files. Raw firewall configurations are unsupported.');
  if (!file.size) return error('This file is empty. Choose a file with a header and at least one rule.');
  if (file.size > 2097152) return error('Your file exceeds 2 MiB. You can analyze the rules in smaller batches.');
  fileState(file);
  $('live').textContent = 'File selected. Choose Analyze rules to continue.';
  $('browse').focus({preventScroll:true});
}
function mode(isFile) {
  $('file-mode').setAttribute('aria-pressed', String(isFile));
  $('paste-mode').setAttribute('aria-pressed', String(!isFile));
  $('file-pane').hidden = !isFile;
  $('paste-pane').hidden = isFile;
  generation++;
  $('browse').disabled = false;
  error();
  if (!isFile) $('paste').focus({preventScroll:true});
}
function wipe() {
  dirty=false;
  cancelMapping();
  clearVault();
  $('map-toggle').checked=false;
  $('session-note').hidden=true;
  $('session-note').textContent='';
  $('dashboard').replaceChildren();
  current = null;
  ordered = [];
  page = 0;
  fileState(null);
  for (const id of ['paste','search']) $(id).value = '';
  for (const id of ['stats','rows','coverage-body','breakdown','dataset','live','count','coverage-title','expert-title','expert-context']) $(id).replaceChildren();
  $('expert').hidden = $('larger-export').hidden = $('review-hint').hidden = true;
  $('names').checked = false;
  $('coverage').open = false;
  $('run').disabled = true;
  $('filter').value = 'all';
  for (const modal of document.querySelectorAll('dialog[open]')) modal.close();
  $('report').hidden = true;
  $('intro').hidden = false;
  mode(true);
  for (const url of downloads) URL.revokeObjectURL(url);
  downloads.clear();
}
async function runAnalysis(data, sample = false) {
  const token=++generation;
  try {
    const choice=resolveMapping(data,!sample && $('map-toggle').checked);
    const mapping=choice instanceof Promise || typeof choice?.then==='function' ? await choice : choice;
    if (!mapping || generation!==token) return;
    display({...analyzeMapped(data,mapping),data,mapping,sample,date:new Date().toISOString().slice(0,10)});
  } catch (e) {
    if(generation===token) error(e.message);
    else if(current) throw e;
  } finally {
    if(generation===token) $('browse').disabled=false;
  }
}
function display(result) {
  wipe();
  current=result;
  if (current.saved) announce('Reopened the review saved on '+current.saved+'. We checked the original export again today.'+
    (current.reopened ? ' We reopened '+current.reopened+(current.reopened===1?' decision':' decisions')+' for follow-up.' : ''));
  ordered = [...current.rows].sort((a,b) => priorities.indexOf(a.priority) - priorities.indexOf(b.priority) || a.line - b.line);
  $('intro').hidden = true;
  $('report').hidden = false;
  summary();
  showRows();
  $('results-title').focus({preventScroll:true});
  window.scrollTo(0,0);
}
const number = n => n.toLocaleString('en-US');
function reviewPrompt(active, flagged, high) {
  $('review-hint').hidden = !flagged;
  if (!active) return;
  $('expert').hidden = false;
  $('larger-export').hidden = current.rows.length <= 500;
  let question, context;
  if (flagged) {
    question = flagged === 1 ? 'Does the flagged rule need to change?' :
      'Which of the ' + number(flagged) + ' flagged rules' + (current.sample ? ' in this sample' : '') + ' need to change?';
    if (!high) context = 'A flag alone doesn\'t mean you should remove a rule.';
    else if (flagged === 1) context = 'The analyzer marked it as high priority.';
    else context = number(high) + (high === 1 ? ' is' : ' are') + ' high priority.';
  } else {
    question = 'Who still needs this access?';
    context = 'The analyzer found no flags in the ' + (active === 1 ? 'rule' : number(active) + ' rules') + ' it checked.';
  }
  $('expert-title').textContent = question;
  $('expert-context').textContent = context;
}
function summary() {
  const {rows, warnings, coverage, sample} = current;
  const count = state => rows.filter(r=>r.state === state).length;
  const active = count('active'), unknown = count('unknown'), skipped = rows.length - active - unknown;
  const flagged = rows.filter(r=>r.findings.length).length;
  $('dataset').textContent = sample ? 'Fictional data for a sample policy' : 'Your policy was processed locally';
  const byPriority = {High:0, Medium:0, Low:0};
  for (const row of rows) if (row.priority !== 'None') byPriority[row.priority]++;
  const stats = [['all','Total rules',rows.length],['flagged','Flagged rules',flagged],...Object.entries(byPriority).map(([p,n])=>[p,p+' priority',n])];
  for (const [id,label,value] of stats) {
    const btn = element('button',undefined,'stat ' + id);
    btn.dataset.filter = id;
    btn.append(element('span',label),element('strong',number(value)));
    btn.addEventListener('click',()=>{ $('search').value=''; $('filter').value=id; page=0; showRows(); });
    $('stats').append(btn);
  }
  const exclusions = number(skipped) + ' disabled or denied, ' + number(unknown) + ' unassessed';
  $('breakdown').textContent = active ?
    number(active) + ' enabled allow ' + (active===1?'rule':'rules') + ' checked, ' + number(active-flagged) + ' without flags, ' + exclusions :
    'No rules checked, ' + exclusions + '. Choose New analysis and include enabled allow rules with a clear action, source, destination and service.';
  refreshDashboard();
  reviewPrompt(active, flagged, byPriority.High);
  const missing = Object.keys(scopeLabels).filter(key=> !coverage[key]).map(key=>scopeLabels[key]);
  $('coverage-title').textContent = missing.length || warnings.length ? 'What the analyzer couldn\'t check' : 'How to read these results';
  $('coverage').open = !active || !!unknown || (!flagged && !!(missing.length || warnings.length));
  $('coverage').classList.toggle('limited',!!(missing.length || warnings.length));
  if (missing.length) $('coverage-body').append(element('p', 'Your export has missing or empty fields for ' + missing.join(', ') + '. The analyzer can\'t verify those details.'));
  for (const warning of warnings) $('coverage-body').append(element('p',warning));
  $('coverage-body').append(element('p','Each rule counts once at its highest priority. Select a rule to see what the analyzer found and what we recommend checking. A rule with no flags may still allow more access than your team needs.'));
  $('live').textContent = number(rows.length) + (rows.length === 1 ? ' total rule, ' : ' total rules, ') + number(flagged) + ' flagged.';
}
function refreshDashboard() {
  renderDashboard($('dashboard'),current,code=>{
    $('search').value='';
    $('filter').value='case-'+code;
    page=0;
    showRows();
    $('list-title').scrollIntoView({block:'start'});
    $('filter').focus({preventScroll:true});
  });
}
function reviewControl(r, label) {
  const panel = element('div', undefined, 'decision');
  const title = element('label','Review status');
  const select = element('select');
  select.id = 'decision-' + r.line;
  select.setAttribute('autocomplete','off');
  title.setAttribute('for',select.id);
  for (const choice of trackerStatuses) {
    const option = element('option',choice);
    option.value = choice;
    select.append(option);
  }
  const note = element('p');
  note.id = 'decision-note-' + r.line;
  note.setAttribute('aria-live','polite');
  select.setAttribute('aria-describedby',note.id);
  const summary = element('small', undefined, 'decision-summary');
  label.append(summary);
  function refresh() {
    summary.textContent = r.reviewStatus || 'Open';
    summary.hidden = summary.textContent === 'Open';
    note.textContent = r.reviewStatus === 'Reviewed and risk accepted'
      ? 'Use this only after the authorized risk owner approves the remaining risk. Record the owner, reason, controls, approval reference and dates in the tracker. The original finding stays visible.'
      : r.reviewStatus === 'Reviewed as intended'
        ? 'Use this when the rule matches the approved design and needs no exception. Record the evidence in the tracker.'
        : 'This status records your decision. Export your tracker before leaving or starting a new analysis.';
  }
  select.value = r.reviewStatus || 'Open';
  select.onchange = () => {
    r.reviewStatus = trackerStatuses.includes(select.value) ? select.value : 'Open';
    changed();
    refresh();
    refreshDashboard();
  };
  refresh();
  panel.append(title,select,note);
  if (r.previousStatus) panel.append(element('p','Your previous decision was "'+r.previousStatus+'". The findings changed or the next review date arrived. Confirm the decision again.','due'));
  const items=element('div',undefined,'entry-fields');
  const notesLabel=element('label','Decision notes (optional)');
  const memo=element('textarea');
  memo.rows=2;
  memo.maxLength=600;
  memo.setAttribute('autocomplete','off');
  memo.spellcheck=false;
  memo.placeholder='Reason, reviewer or approval reference. Included in trackers.';
  memo.value=r.memo || '';
  memo.oninput=()=>{ r.memo=memo.value; changed(); };
  notesLabel.append(memo);
  const dateLabel=element('label','Next review (optional)');
  const date=element('input');
  date.type='date';
  date.max='9999-12-31';
  date.setAttribute('autocomplete','off');
  date.value=r.nextDate || '';
  date.oninput=()=>{ r.nextDate=date.value; changed(); };
  dateLabel.append(date);
  items.append(notesLabel,dateLabel);
  panel.append(items);
  return panel;
}
function renderRule(r) {
  const details = element('details',undefined,'rule');
  const sum = element('summary');
  const label = element('span',undefined,'ruleid');
  label.append(element('strong',r.name),element('small','Line ' + r.line));
  const priority = r.priority !== 'None' ? r.priority : r.state === 'active' ? 'No flags' : r.state === 'unknown' ? 'Unassessed' : 'Skipped';
  const issue = r.findings.length ? r.findings[0].title : stateLabels[r.state];
  const more = r.findings.length > 1 ? '  +' + (r.findings.length - 1) : '';
  sum.append(label,element('span',priority,'badge ' + r.priority),element('span',issue+more,'issue'));
  const body = element('div',undefined,'detail');
  const facts = element('dl');
  for (const key of ['Source','Destination','Service','Action']) facts.append(element('dt',key),element('dd',r[key.toLowerCase()] || 'Missing'));
  for (const [name,field] of [['Rule ID','id'],['Source zone','sourceZone'],['Destination zone','destinationZone'],['Application','application']]) {
    if (r[field]) facts.append(element('dt',name),element('dd',r[field]));
  }
  body.append(facts);
  for (const f of r.findings) {
    const block = element('div',undefined,'finding');
    const heading = element('h4', f.title);
    heading.prepend(element('span',f.priority,'badge '+f.priority));
    const next = element('p',f.next);
    next.prepend(element('strong','Next step  '));
    block.append(heading,element('p',f.reason),next);
    body.append(block);
  }
  if (r.state === 'unknown') body.append(element('p','Check the action and status for this rule. Make sure the source, destination and service each have a value.'));
  if (!r.findings.length && r.state !== 'unknown') body.append(element('p',r.state==='active'?'The analyzer found no issues in the fields it checked. Your team can confirm who still needs the access and what the rule allows in practice.':'The analyzer only checks enabled allow rules.'));
  if (r.findings.length) body.append(reviewControl(r,label));
  details.append(sum,body);
  return details;
}
function showRows() {
  if (!current) return;
  const value = $('filter').value, query = $('search').value.trim().toLowerCase();
  for (const btn of $('stats').children) btn.setAttribute('aria-pressed',String(btn.dataset.filter===value));
  const rows = ordered.filter(r=>{
    const match = (value.startsWith('case-') && r.findings.some(f=>f.code===value.slice(5))) || value==='all' || value===r.priority || (value==='flagged' && r.findings.length) ||
      (value==='clean' && r.state==='active' && !r.findings.length) || (value==='unknown' && r.state==='unknown') ||
      (value==='skipped' && ['deny','disabled'].includes(r.state));
    return match && (!query || [r.name,r.id,r.sourceZone,r.destinationZone,r.application,r.source,r.destination,r.service,r.action,...r.findings.map(f=>f.title)].some(x=>x.toLowerCase().includes(query)));
  });
  const size = rows.length;
  page = Math.max(0,Math.min(page, Math.ceil(size/pageSize)-1));
  const start = page * pageSize;
  $('rows').replaceChildren(...rows.slice(start,start+pageSize).map(renderRule));
  if (!size) $('rows').append(element('p','No rules match this selection. Try another filter or search.','empty'));
  $('count').textContent = size === 1 ? '1 rule' : size ? (start+1)+' to '+Math.min(start+pageSize,size)+' of '+size+' rules' : '0 rules';
  $('prev').disabled = page===0;
  $('next').disabled = start+pageSize>=size;
  $('prev').parentElement.hidden = size<=pageSize;
}
function download(body, type, filename) {
  const a = document.createElement('a');
  const url = URL.createObjectURL(new Blob([body],{type:type.startsWith('text/') ? type+';charset=utf-8' : type}));
  downloads.add(url);
  a.href = url;
  a.download = filename;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(()=>{URL.revokeObjectURL(url);downloads.delete(url);},30000);
}
function template() {
  download(headers+'\r\nOffice portal,Office,Portal,HTTPS,Allow,Yes,Yes,IT,Staff access,15,\r\n','text/csv','firewall-rules-template.csv');
}
$('file-mode').onclick = ()=>mode(true);
$('paste-mode').onclick = ()=>mode(false);
$('sample').onclick = ()=>runAnalysis(example,true);
$('picker').onchange = e=>choose(e.target.files);
$('browse').onclick = async ()=>{
  if (!selected) { $('picker').click(); return; }
  const token = ++generation;
  $('browse').disabled = true;
  try {
    const bytes = await selected.arrayBuffer();
    if (token !== generation) return;
    await runAnalysis(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
  } catch {
    if (token===generation) error('Your browser couldn\'t read this file. Save it as UTF-8 CSV or TSV and try again.');
  } finally {
    if (token===generation) $('browse').disabled = false;
  }
};
$('remove').onclick = ()=>{fileState(null);$('browse').focus();};
for (const event of ['dragover','drop']) window.addEventListener(event,e=>{
  if (e.dataTransfer?.types.includes('Files')) e.preventDefault();
});
$('drop').onclick = e=>{
  if (!selected && !e.target.closest('button')) $('picker').click();
};
$('drop').ondragover = e=>{ e.preventDefault(); $('drop').classList.add('over'); };
$('drop').ondragleave = ()=>$('drop').classList.remove('over');
$('drop').ondrop = e=>{ e.preventDefault(); $('drop').classList.remove('over'); choose(e.dataTransfer.files); };
$('paste').oninput = ()=>{ $('run').disabled = !$('paste').value.trim(); error(); };
$('run').onclick = ()=>runAnalysis($('paste').value);
$('clear').onclick = ()=>{ $('paste').value=''; $('run').disabled=true; error(); $('paste').focus(); };
$('reset').onclick = ()=>dirty ? $('discard').showModal() : resetReview();
$('discard-ok').onclick=resetReview;
$('keep').onclick=()=>{ $('discard').close(); showVault(true); };
function resetReview() {
  wipe();
  if (window.location.hash === '#demo') window.history.replaceState(null, '', window.location.pathname);
  window.scrollTo(0,0);
  $('file-mode').focus({preventScroll:true});
}
$('search').oninput = $('filter').onchange = ()=>{ page=0; showRows(); };
for (const [id,delta] of [['prev',-1],['next',1]]) $(id).onclick = ()=>{ page+=delta; showRows(); $('list-title').scrollIntoView({block:'start'}); };
for (const b of document.querySelectorAll('[data-guide]')) b.onclick = ()=>$('guide').showModal();
for (const b of document.querySelectorAll('[data-close]')) b.onclick = ()=>b.closest('dialog').close();
$('template').onclick = $('template-guide').onclick = template;
$('export').onclick = ()=>{ $('names').checked=false; $('exports').showModal(); };
$('download').onclick = ()=>download(htmlReport(current,$('names').checked),'text/html',(current.sample?'sample-':'')+'firewall-review-'+current.date+'.html');
$('csv').onclick = ()=>download(csvTracker(current,$('names').checked),'text/csv',(current.sample?'sample-':'')+'firewall-tracker-'+current.date+'.csv');
$('xlsx').onclick = ()=>download(excelTracker(current,$('names').checked),'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',(current.sample?'sample-':'')+'firewall-tracker-'+current.date+'.xlsx');
$('executive').onclick=()=>download(executiveReport(current),'text/html',(current.sample?'sample-':'')+'firewall-summary-'+current.date+'.html');
function showVault(saving) {
  clearVault();
  $('vault-title').textContent=saving?'Save review':'Resume a review';
  $('vault-intro').textContent=saving ?
    'This encrypted .frr file includes your entire original export, even skipped columns, plus your matches, decisions, dates and notes. Choose a new passphrase of at least 12 characters.' :
    'Select a trusted .frr file and enter its passphrase. Your browser rechecks the original rules today and restores your decisions.';
  $('file-label').hidden=saving;
  $('repeat-label').hidden=!saving;
  $('vault-submit').textContent=saving?'Download encrypted review':'Open review';
  $('vault-submit').onclick=()=>processFile(saving);
  $('vault').showModal();
  $(saving?'password':'review-file').focus();
}
async function processFile(saving) {
  const id=++operation;
  const password=$('password').value;
  $('vault-submit').disabled=true;
  $('vault-error').hidden=true;
  try {
    if (saving) {
      if (password!==$('repeat').value) throw new Error('The passphrases don\'t match. Enter the same one twice.');
      const file=await saveReview(current,password);
      if (id!==operation || !$('vault').open) return;
      download(file,'application/octet-stream',(current.sample?'sample-':'')+'firewall-review-'+current.date+'.frr');
      dirty=false;
      $('vault').close();
      announce('Review download requested. Confirm the .frr file is on your device before leaving. Save again after any edits.');
    } else {
      const file=$('review-file').files?.[0];
      // Some browsers rename a download. Check the format and authentication tag in openReview.
      if (!file) throw new Error('Choose your saved .frr review file.');
      if (!file.size || file.size>MAX_REVIEW) throw new Error('This file is empty or over the 32 MiB review limit.');
      const bytes=await file.arrayBuffer();
      if (id!==operation) return;
      const result=await openReview(bytes,password);
      if (id===operation && $('vault').open) display(result);
    }
  } catch(e) {
    if(id===operation) {
      $('vault-error').textContent=e.message;
      $('vault-error').hidden=false;
    }
  } finally {
    if (id===operation) $('vault-submit').disabled=false;
  }
}
$('vault').onclose=clearVault;
$('save').onclick=()=>showVault(true);
$('resume').onclick=()=>showVault(false);
window.addEventListener('beforeunload',event=>{
  if(dirty) { event.preventDefault();event.returnValue=true; }
});
window.addEventListener('pagehide',wipe);
// A shareable link can load only the built-in example, never a visitor's data.
function start() {
  if (window.location.hash === '#demo') runAnalysis(example, true);
  else wipe();
}
window.addEventListener('pageshow',e=>{ if(e.persisted) start(); });
start();
$('loader').hidden = true;
$('ready').hidden = false;
