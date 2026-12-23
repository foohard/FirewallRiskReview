import { analyzeMapped, resolveMapping, cancelMapping } from './mapping.js?v=d683aedd90';
import { compare, labels, categories, changeCsv } from './compare-core.js?v=4d7b4f7641';

const $ = id=>document.getElementById(id);
const node = (tag, text, cls) => {
  const el = document.createElement(tag);
  if (text !== undefined) el.textContent=text;
  if (cls) el.className=cls;
  return el;
};
const header='ID,Name,Source,Destination,Service,Action,Enabled,Logging,Owner,Justification,Hits,Expiry\n';
const previous=header + [
  '301,Vendor support,Support hosts,App server,RDP,Allow,Yes,Yes,Platform,Temporary support,4,',
  '184,Backup,Storage,Archive,HTTPS,Allow,Yes,Yes,Operations,Replication,312,',
  '296,Migration,Developers,Staging,HTTPS,Allow,Yes,Yes,QA,Migration,12,',
  '117,Payroll,HQ,Payroll API,HTTPS,Allow,Yes,No,Finance,Payroll,116,',
  '427,Contractors,Any,Portal,HTTPS,Allow,Yes,Yes,Facilities,Portal access,112,',
  '502,Default deny,Any,Any,Any,Deny,Yes,Yes,Security,Default,2,'
].join('\n');
const current=previous.replace('Support hosts','Any').replace('312,','427,')
  .replace(/296,Migration.*\n/,'').replace('No,Finance','Yes,Finance').replace('Any,Portal','Partner network,Portal')
  .replace('502,Default','503,New portal,Staff,Directory,HTTPS,Allow,Yes,Yes,IT,Lookups,13,\n502,Default');
const sampleTracker='Rule ID,Rule name,Status,Next review date\n301,Vendor support,Reviewed and risk accepted,\n184,Backup,Reviewed and risk accepted,2025-03-31';
const sides=['prior','latest'];
let report=null, page=0, generation=0;
const urls=new Set();
const limit=20;
function error(msg='') {
  $('error').textContent=msg;
  $('error').hidden=!msg;
}
function clear(side) {
  $(side+'-text').value='';
  $(side+'-file').value='';
}
function reset() {
  generation++;
  cancelMapping();
  for (const side of sides) clear(side);
  for (const id of ['tracker','search']) $(id).value='';
  for (const id of ['stats','overview','trend-rows','kind','brief','tasks','decisions','warnings','rows','count']) $(id).replaceChildren();
  for (const url of urls) URL.revokeObjectURL(url);
  urls.clear();
  $('run').disabled=false;
  $('demo').disabled=false;
  $('trend-details').open=$('notes').open=document.querySelector('.tracker').open=false;
  $('filter').value='all';
  $('map').checked=$('identify').checked=false;
  $('report').hidden=true;
  $('start').hidden=false;
  page=0;
  report=null;
  error();
}

async function read(file,tracker=false) {
  if (!file?.size || file.size>(tracker?32:2)*1048576 || !(tracker ? /\.csv$/i : /\.(csv|tsv)$/i).test(file.name)) {
    throw Error('Select a nonempty '+(tracker?'CSV':'CSV or TSV')+' file up to '+(tracker?32:2)+' MiB.');
  }
  try { return new TextDecoder('utf-8',{fatal:true}).decode(await file.arrayBuffer()); }
  catch { throw Error('We couldn\'t read this file. Save it as UTF-8 and try again.'); }
}
async function run(sample=false) {
  const token=++generation;
  let stage='';
  error();
  $('run').disabled=$('demo').disabled=true;
  try {
    const exports=[];
    for (const side of sides) {
      stage=side==='prior'?'Previous export':'Current export';
      if (sample) exports.push(analyzeMapped(side==='prior'?previous:current));
      else {
        const file=$(side+'-file').files[0], pasted=$(side+'-text').value;
        if (!file && !pasted.trim()) throw Error('Choose a file or paste rules with a header.');
        const text=file ? await read(file) : pasted;
        if (token!==generation) return;
        const map=await resolveMapping(text,$('map').checked,stage);
        if (!map || token!==generation) return;
        exports.push(analyzeMapped(text,map));
      }
    }
    stage='Previous tracker';
    const tracker=$('tracker').files[0];
    const text=sample ? sampleTracker : tracker ? await read(tracker,true) : null;
    if (token!==generation) return;
    const result=compare(exports[0],exports[1],text);
    reset();
    report={...result,sample};
    showReport(sample);
  } catch (e) {
    if (generation===token) error('Check the '+stage.toLowerCase()+'. '+e.message);
    else if (report) {reset();error('We couldn\'t display that comparison. Check your export and try again.');}
  } finally {
    if (token===generation) $('run').disabled=$('demo').disabled=false;
  }
}
function showTrends(previous,current) {
  const measures = [['All rules'],['Enabled allow rules','active'],['Unassessed','unknown'],['High priority','High'],
    ['Unrestricted RDP','rdp'],['Broad access','scope'],['Logging off','logging'],['Expired access','expiry'],
    ['Missing owner','owner'],['Missing business reason','justification'],['Zero recorded hits','hits']];
  function read(data,key) {
    if (!key) return data.rows.length;
    const eligible = data.rows.filter(r=>r.state==='active');
    if (key==='active') return eligible.length;
    if (key==='unknown') return data.rows.filter(r=>r.state===key).length;
    if (!eligible.length) return null;
    if (key==='High') return eligible.filter(r=>r.priority==='High').length;
    if (Object.hasOwn(data.coverage,key) && (!data.coverage[key] || !eligible.some(r=>r[key]))) return null;
    if (data.warnings.some(warning=>warning.startsWith(({logging:'Logging',hits:'Hit counts',expiry:'Expiry dates'})[key] || '___'))) return null;
    return eligible.filter(r=>r.findings.some(f=>f.code===key)).length;
  }
  for(const [label,key] of measures) {
    const row=node('tr'), head=node('th',label);
    head.setAttribute('scope','row');
    const a=read(previous,key), b=read(current,key);
    const delta=a===null || b===null ? 'N/A' : (b>a?'+':'')+(b-a);
    row.append(head,node('td',a??'N/A'),node('td',b??'N/A'),node('td',delta));
    $('trend-rows').append(row);
  }
}
function showReport(sample) {
  const {items,counts,previous:a,current:b,unmatched,tracked,today}=report;
  showTrends(a,b);
  $('start').hidden=true;
  $('report').hidden=false;
  $('kind').textContent='Firewall Risk Review ('+(sample?'Fictional example':'Local comparison')+', '+today+' UTC)';
  for (const [id,caption] of Object.entries(categories)) {
    const stat=node('button',undefined,'stat');
    stat.dataset.filter=id;
    stat.append(node('span',caption),node('strong',counts[id]));
    stat.onclick=()=>{
      $('filter').value=$('filter').value===id?'all':id;
      $('search').value='';
      filter();
      $('list').scrollIntoView({block:'start'});
    };
    $('stats').append(stat);
  }
  const count=predicate=>items.filter(predicate).length;
  const byName=count(i=>i.by==='Name'), stale=count(i=>i.stale), due=count(i=>i.due);
  $('overview').textContent='The previous export had '+a.rows.length+(a.rows.length===1?' rule':' rules')+
    ' and the current export has '+b.rows.length+'. We matched '+count(i=>i.by==='ID')+' by ID and '+byName+' by name.';
  const trend=(data,label)=>{
    const high=data.rows.filter(r=>r.priority==='High').length;
    return (data.rows.some(r=>r.state==='active') ? high+' high priority '+(high===1?'rule':'rules') :
      'no rules to assess')+' in the '+label+' export';
  };
  $('brief').textContent='We found '+trend(a,'previous')+' and '+trend(b,'current')+'. We applied today\'s checks to both files. Differences in export coverage can affect these totals.';
  const task=(n,label)=>{if(n) $('tasks').append(node('li',n+(n===1?' rule ':' rules ')+label));};
  task(count(i=>i.access.includes('now unrestricted')),'with a new wildcard. Confirm who needs the broader access.');
  task(stale,'with prior risk acceptance to reassess. Confirm the scope, owner and review date.');
  task(due,'past or at their next review date. Check the tracker for a renewal.');
  task(count(i=>i.order),'in a different relative order. Check the intended policy sequence.');
  task(count(i=>i.unknown),'with unclear rule details. Confirm the action, status and access fields.');
  task(count(i=>i.b?.priority==='High' && i.a?.priority!=='High'),'newly high priority or missing a reliable baseline. Review these first.');
  task(counts.manual,'without a reliable match. Check for missing, conflicting or duplicate IDs and names.');
  task(count(i=>i.access.includes('no longer lists')),'where a wildcard was removed. Verify the revised scope.');
  task(byName,'matched by name only. Verify that each name still refers to the same rule.');
  $('decisions').textContent=(tracked || unmatched) ? 'We matched '+tracked+' of '+(tracked+unmatched)+(tracked+unmatched===1?' entry':' entries')+' in the previous tracker. These decisions are for reference only.' : 'No previous tracker supplied. Prior approvals were not checked.';
  const note=t=>$('warnings').append(node('p',t));
  note('Use stable rule IDs, never sequence numbers. When an ID is unavailable we use an exact unique name. Unmatched rows are counted separately for each export. A renamed rule without an ID can look new or missing.');
  note('Unchanged means the compared policy fields and relative order match. Hit counts alone do not count as a policy change. We rerun the findings for each export. A finding that disappears still needs verification.');
  note('If a column is absent from one export, differences can reflect missing information. Only enabled allow rules receive risk findings.');
  for (const [title,data] of [['Previous',a],['Current',b]]) {
    for (const warning of data.warnings) note('In the '+title.toLowerCase()+' export, '+warning.charAt(0).toLowerCase()+warning.slice(1));
  }
  $('notes').open=!!counts.manual || unmatched>0 || !!a.warnings.length || !!b.warnings.length;
  showRows();
  $('title').focus({preventScroll:true});
  window.scrollTo(0,0);
}
function explain(i) {
  if (i.status==='manual') return 'Check the rule identity manually';
  if (!i.b) return 'Verify the export and change record';
  if (!i.a) return 'Confirm the new rule and owner';
  if (i.access) return i.access;
  if (i.unknown) return 'Check incomplete fields';
  if (i.fields.length) return i.fields.map(k=>labels[k]).join(', ');
  if (i.order) return 'Relative order changed';
  if (i.due) return 'Next review date reached';
  if (different(i)) return 'Findings changed';
  return 'No policy field changes';
}
function render(i) {
  const {a,b,decision}=i;
  const details=node('details',undefined,'rule');
  const summary=node('summary'), id=node('span',undefined,'ruleid');
  const lines=[a && 'Previous line '+a.line,b && 'Current line '+b.line].filter(Boolean);
  id.append(node('strong',(b||a).name),node('small',lines.join(', ')));
  const caution=i.stale?'Reassess accepted risk. ':i.due?'Review due. ':'';
  summary.append(id,node('span',categories[i.status],'badge '+i.status),node('span',caution+explain(i),'issue'));
  const detail=node('div',undefined,'detail');
  const note=text=>detail.append(node('p',text));
  if (i.by==='Name') note('Matched by unique name only. Verify the rule identity with the owner.');
  if (i.by==='ID') note('Matched by ID. Confirm both exports use the same stable identifier.');
  if (i.order) note('Relative order changed. Confirm rule precedence on the firewall.');
  if (decision) {
    note('The previous tracker shows "'+decision.status+'". We matched this rule by '+(decision.by==='ID'?'ID':'name')+'.'+(decision.due?' Review due on '+decision.due+'.':''));
    if (i.stale) note('Reassess the previous risk acceptance. Verify the current scope and approval with the risk owner before recording a decision.');
    else if (i.accepted) note('Verify that the original risk acceptance still applies. No approval has been carried forward.');
  }
  const table=node('table'), heading=node('thead'), row=node('tr'), body=node('tbody');
  for (const label of ['Field','Previous','Current']) row.append(node('th',label));
  heading.append(row);
  function field(label,left,right,changed=false) {
    const tr=node('tr',undefined,changed?'different':'');
    tr.append(node('th',label),node('td',left||'N/A'),node('td',right||'N/A'));
    body.append(tr);
  }
  for (const [key,label] of Object.entries({...labels,hits:'Hits'})) {
    if (a?.[key] || b?.[key]) field(label,a?.[key],b?.[key],i.fields.includes(key));
  }
  const result=r=>r && (r.state==='unknown'?'Unassessed':r.state!=='active'?'Skipped':r.findings.length?r.priority+' priority. '+r.findings.map(f=>f.title).join('. '):'No flags');
  field('Findings',result(a),result(b),different(i));
  table.append(heading,body);
  detail.append(table);
  if (i.appeared.length) note('New findings include '+i.appeared.join(', ')+'.');
  if (i.disappeared.length) note('The current export no longer flags '+i.disappeared.join(', ')+'. Verify the change before closing the finding.');
  if (b?.findings.length) note(b.findings[0].next);
  details.append(summary,detail);
  return details;
}
const different=i=>!!(i.appeared.length || i.disappeared.length);
function filter(){page=0;showRows();}
function showRows() {
  if (!report) return;
  const value=$('filter').value, q=$('search').value.toLowerCase().trim();
  for (const btn of $('stats').children) btn.setAttribute('aria-pressed',String(btn.dataset.filter===value));
  const selected=report.items.filter(i=>{
    if (!(value==='all'||i.status===value||value==='prior'&&(i.stale||i.due)||
      value==='unknown'&&i.unknown||value==='high'&&i.b?.priority==='High'||value==='delta'&&different(i))) return false;
    return !q || [i.a,i.b].some(r=>r && [r.id,r.name,r.source,r.destination,r.service].some(s=>s?.toLowerCase().includes(q)));
  });
  const start=page*limit;
  $('rows').replaceChildren(...selected.slice(start,start+limit).map(render));
  if (!selected.length) $('rows').append(node('p','No rows match this selection. Try another filter.','empty'));
  $('count').textContent=selected.length===1 ? '1 row' : selected.length ? (start+1)+' to '+Math.min(start+limit,selected.length)+' of '+selected.length : '0 rows';
  $('prev').disabled=!page;
  $('next').disabled=start+limit>=selected.length;
  $('prev').parentElement.hidden=selected.length<=limit;
}
for (const side of sides) {
  const file=$(side+'-file'),paste=$(side+'-text');
  file.onchange=()=>{if(file.files.length) paste.value='';};
  paste.oninput=()=>{if(paste.value.trim()) file.value='';};
  $(side+'-clear').onclick=()=>{invalidate();clear(side);};
}
function invalidate() {
  generation++;
  $('demo').disabled=$('run').disabled=false;
  error();
}
$('no-tracker').onclick=()=>{invalidate();$('tracker').value='';};
$('inputs').addEventListener('input',invalidate);
$('run').onclick=()=>run();
$('demo').onclick=()=>run(true);
$('print').onclick=()=>window.print();
$('filter').onchange=$('search').oninput=filter;
for (const [id,n] of [['next',1],['prev',-1]]) $(id).onclick=()=>{page+=n;showRows();$('list').scrollIntoView({block:'start'});};
$('csv').onclick=()=>{
  const blob=new Blob([changeCsv(report,$('identify').checked)],{type:'text/csv;charset=utf-8'});
  const url=URL.createObjectURL(blob), link=node('a');
  urls.add(url);
  link.href=url;
  link.download=(report.sample?'sample-':'')+'firewall-changes-'+report.today+'.csv';
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(()=>{URL.revokeObjectURL(url);urls.delete(url);},30000);
};
$('reset').onclick=()=>{
  reset();
  if (location.hash==='#demo') history.replaceState(null,'',location.pathname);
  window.scrollTo(0,0);
  $('prior-file').focus({preventScroll:true});
};
function start() {
  reset();
  $('inputs').hidden=false;
  if (location.hash==='#demo') run(true);
}
window.addEventListener('pagehide',reset);
window.addEventListener('pageshow',e=>{if(e.persisted) start();});
start();
