// Compare mapped fields, never infer end-to-end reachability or automatic approval.
import { records } from './analyzer-core.js?v=c077fefa64';
import { trackerStatuses } from './tracker-xlsx.js?v=fcb0a4d17d';

export const labels = {
  id:'Rule ID', ruleName:'Rule name', sourceZone:'Source zone', source:'Source',
  destinationZone:'Destination zone', destination:'Destination', application:'Application',
  service:'Service', action:'Action', enabled:'Enabled', disabled:'Disabled', logging:'Logging',
  owner:'Owner', justification:'Justification', expiry:'Expiry'
};
const key = s => /^(?:-|n\/a|none|null|unknown|unassigned|unspecified|tbd)$/i.test(s || '') ? '' : s || '';

function index(rows, field) {
  const map = new Map();
  for (const row of rows) {
    const value = key(row[field]);
    if (value) map.set(value, map.has(value) ? null : row);
  }
  return map;
}

// A null index entry is ambiguous. Match on ID before considering any names.
function pairRows(left,right) {
  const used = new Set(), pairs = [];
  const ids = [index(left,'id'),index(right,'id')];
  const names = [index(left,'ruleName'),index(right,'ruleName')];
  const duplicate = row => (row.id && ids.some(map => map.get(row.id) === null));
  function link(a,b,by) {
    used.add(a);
    used.add(b);
    pairs.push({a,b,by});
  }
  for (const a of left) {
    const b = ids[1].get(key(a.id));
    if (b && !duplicate(a)) link(a,b,'ID');
  }
  for (const a of left) {
    if (used.has(a) || duplicate(a)) continue;
    const b = names[1].get(key(a.ruleName));
    if (!b || used.has(b) || duplicate(b) || !names[0].get(a.ruleName)) continue;
    if (!key(a.id) || !key(b.id)) link(a,b,'Name');
  }
  for (const [side,rows] of [left,right].entries()) {
    for (const r of rows) {
      if (used.has(r)) continue;
      const name = key(r.ruleName);
      const uncertain = duplicate(r) || (!key(r.id) && (!name || !names[side].get(name))) ||
        (name && names[1-side].has(name));
      pairs.push({a:side ? null : r, b:side ? r : null, by:uncertain ? 'Manual' : 'Only'});
    }
  }
  return pairs;
}

// Flag every rule whose position crosses another matched rule. Inserting a row
// above a block should not make the whole block look reordered.
function reordered(pairs) {
  const matches = pairs.filter(p=>p.a && p.b).sort((p,q)=>p.a.line-q.a.line);
  const moved = new Set();
  let hi = -Infinity, lo = Infinity;
  for (const p of matches) {
    if (p.b.line < hi) moved.add(p);
    hi = Math.max(hi,p.b.line);
  }
  for (const p of matches.reverse()) {
    if (p.b.line > lo) moved.add(p);
    lo = Math.min(lo,p.b.line);
  }
  return moved;
}

function parseTracker(text) {
  if (!text || new TextEncoder().encode(text).length > 32*1048576 || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffd]/.test(text)) {
    throw Error('Choose a UTF-8 tracker CSV up to 32 MiB.');
  }
  const input = records(text.replace(/^\uFEFF/,'').replace(/\r\n?/g,'\n'));
  const headers = input.next().value?.cells.map(s=>s.toLowerCase());
  if (!headers || !headers.includes('status') || !headers.some(h=>h==='rule id' || h==='rule name')) {
    throw Error('Export the previous CSV tracker with rule names and IDs included. A line number can’t identify a rule between reviews.');
  }
  if (new Set(headers).size !== headers.length) throw Error('The tracker includes duplicate column names.');
  const rows = [];
  for (const {line,cells} of input) {
    if (rows.length >= 5000 || cells.length !== headers.length) throw Error('Check tracker columns and the 5,000-row limit.');
    const get = label => cells[headers.indexOf(label)] || '';
    const status = get('status');
    if (!trackerStatuses.includes(status)) throw Error('Check the review status on tracker line '+line+'.');
    const due = get('next review date');
    if (due && (!/^\d{4}-\d\d-\d\d$/.test(due) || !Number.isFinite(Date.parse(due)) ||
      new Date(due).toISOString().slice(0,10) !== due)) throw Error('Use YYYY-MM-DD for the next review date on tracker line '+line+'.');
    rows.push({id:get('rule id'),ruleName:get('rule name'),status,due});
  }
  if (!rows.length) throw Error('Choose a tracker with at least one decision or remove the optional file.');
  return rows;
}

function accessNote(a,b,fields) {
  if (a.state !== 'active' || b.state !== 'active') return '';
  const any = (s,f) => /^(?:any|all|\*)$/i.test(s) || (f==='service' ?
    /^(?:0|1)\s*-\s*65535$/.test(s) : /^(?:0\.0\.0\.0|::|0:0:0:0:0:0:0:0)\/0$/.test(s));
  const notes = [];
  for (const f of ['source','destination','service']) {
    if (!fields.includes(f) || /[,;\n]/.test(a[f]+b[f]) || any(a[f],f)===any(b[f],f)) continue;
    // Only describe the literal wildcard change. A group may itself contain all hosts.
    notes.push(labels[f] + (any(b[f],f) ? ' now unrestricted' : ' no longer lists a wildcard'));
  }
  return notes.join(' · ');
}

const names = {changed:'Changed',added:'New',missing:'Missing',unchanged:'Unchanged',manual:'Unmatched'};
export const categories = names;
export function compare(previous,current,trackerText = null,today = new Date().toISOString().slice(0,10)) {
  const pairs = pairRows(previous.rows,current.rows);
  const moved = reordered(pairs);
  const tracking = new Map();
  let unmatched = 0;
  if (trackerText !== null) {
    const tracker = parseTracker(trackerText);
    for (const {a,b,by} of pairRows(previous.rows,tracker)) {
      if (a && b) tracking.set(a,{...b,by});
      else if (b) unmatched++;
    }
  }
  const items = pairs.map(p=>{
    const {a,b,by} = p;
    const fields = a && b ? Object.keys(labels).filter(k=>(a[k]||'')!==(b[k]||'')) : [];
    const order = moved.has(p);
    const status = by==='Manual' ? 'manual' : !a ? 'added' : !b ? 'missing' :
      (fields.length || order ? 'changed' : 'unchanged');
    const decision = tracking.get(a);
    const accepted = decision?.status === 'Reviewed and risk accepted';
    const due = !!decision?.due && decision.due <= today;
    const stale = accepted && (status!=='unchanged' || due || by!=='ID' || decision.by!=='ID' || b.state==='unknown');
    const access = a && b ? accessNote(a,b,fields) : '';
    const unknown = a?.state === 'unknown' || b?.state === 'unknown';
    const delta = (x,y) => x.findings.filter(f=>!y.findings.some(g=>f.code===g.code && f.priority===g.priority && f.title===g.title)).map(f=>f.title);
    const appeared = a && b ? delta(b,a) : [], disappeared = a && b ? delta(a,b) : [];
    return {a,b,by,fields,order,status,decision,accepted,due,stale,access,unknown,appeared,disappeared};
  });
  const counts = Object.fromEntries(Object.keys(names).map(k=>[k,0]));
  for (const item of items) counts[item.status]++;
  const rank = i=>i.stale ? 0 : i.status==='manual' || i.unknown ? 1 :
    i.status==='unchanged' && !i.due && !i.appeared.length && !i.disappeared.length ? 5 :
    i.b?.priority==='High' ? 2 : i.access ? 3 : 4;
  items.sort((a,b)=>rank(a)-rank(b));
  return {items,counts,unmatched,tracked:tracking.size,previous,current,today};
}

function quote(value) {
  const s=String(value??'').replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu,' ').trim();
  const guard=/^[=+@-]/u.test(s.normalize('NFKC').trimStart()) ? "'" : '';
  return '"'+guard+s.replaceAll('"','""')+'"';
}
export function changeCsv(report,identify=false) {
  const columns=['Comparison date (UTC)','Result','Previous line','Current line',
    ...(identify?['Previous ID','Previous name','Current ID','Current name']:[]),'Match','Fields changed',
    'Wildcard change','Previous priority','Current priority','Previous findings','Current findings',
    'Previous decision','Next review date','Check prior acceptance','Decision due','Unassessed details'];
  const lines=[columns.map(quote).join(',')];
  for (const i of report.items) {
    const {a,b}=i;
    const priority=r=>r ? r.state==='unknown'?'Unassessed':r.state!=='active'?'Skipped':r.priority : '';
    const findings=r=>r?.findings.map(f=>f.title).join(' | ');
    const row=[report.today,names[i.status],a?.line,b?.line,...(identify?[a?.id,a?.ruleName,b?.id,b?.ruleName]:[]),
      i.by,[...i.fields.map(k=>labels[k]),...(i.order?['Relative order']:[])].join(' | '),i.access,priority(a),priority(b),
      findings(a),findings(b),i.decision?.status,i.decision?.due,i.stale?'Yes':'',i.due?'Yes':'',i.unknown?'Yes':''];
    lines.push(row.map(quote).join(','));
  }
  return '\uFEFF'+lines.join('\r\n')+'\r\n';
}
