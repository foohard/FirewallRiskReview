import { analyze, checkedMapping, columnKey, inputRecords } from './analyzer-core.js?v=8a1101b90a';

const labels = {
  source: 'Source address', destination: 'Destination address', service: 'Service or port', action: 'Action',
  name: 'Rule name', id: 'Stable rule ID or UUID', sourceZone: 'Source zone or interface',
  destinationZone: 'Destination zone or interface', application: 'Application', enabled: 'Enabled or status',
  disabled: 'Disabled (inverse status)', logging: 'Logging', owner: 'Owner',
  justification: 'Business reason', hits: 'Hit count', expiry: 'Expiration date'
};
const required = ['source','destination','service','action'];
const clip = value => value.length > 68 ? value.slice(0,64) + ' (partial)' : value;
export function inspectColumns(text) {
  const input = inputRecords(text);
  const headers = input.next().value?.cells;
  if (!headers) throw new Error('Add column names and at least one rule.');
  const sample = input.next().value?.cells;
  if (!sample) throw new Error('Include at least one rule below the column names.');
  const matches = {}, conflicts = new Set();
  let review = false;
  headers.forEach((title,i) => {
    const field = columnKey(title);
    if (!field) { review = true; return; }
    if (Object.hasOwn(matches,field)) {
      // Prefer an explicit UUID over a sequence or platform-local policy ID.
      const uuid = s => /uuid|\buid\b/i.test(s);
      if (field==='id' && uuid(title)!==uuid(headers[matches[field]])) {
        if (uuid(title)) matches[field] = i;
      } else conflicts.add(field);
      review = true;
    } else matches[field] = i;
    if (title.toLowerCase()!==field.toLowerCase()) review = true;
  });
  if ('enabled' in matches && 'disabled' in matches) {
    conflicts.add('enabled'); conflicts.add('disabled'); review = true;
  }
  for (const key of conflicts) delete matches[key];
  const missing = required.filter(key => !Object.hasOwn(matches,key));
  if (headers.length < required.length) throw new Error('Your export needs separate source, destination, service and action columns.');
  const hint = headers.some(h=>/^(srcaddr|dstaddr|srcintf|dstintf|logtraffic)$/i.test(h)) ? 'FortiGate-style fields'
    : headers.some(h=>/^from$/i.test(h)) && headers.some(h=>/^to$/i.test(h)) && headers.some(h=>/^application$/i.test(h))
      ? 'Palo Alto-style fields' : 'CSV or TSV';
  return {headers,sample,matches,missing,conflicts:[...conflicts],hint,review:review || !!missing.length};
}
export function analyzeMapped(text,mapping) {
  if (mapping===undefined) {
    const info = inspectColumns(text);
    if (info.conflicts.length) throw new Error('Review the matching columns before continuing.');
    mapping = info.matches;
  }
  return analyze(text,mapping);
}

let cancel = null;
export function cancelMapping() { cancel?.(); }
function node(tag,value,cls) {
  const el = document.createElement(tag);
  if (value) el.textContent = value;
  if (cls) el.className = cls;
  return el;
}

// A plain header passes straight through. Unfamiliar fields open the same editor in both tools.
export function resolveMapping(text,force=false,label='Import rules') {
  const info = inspectColumns(text);
  if (!info.review && !force) return info.matches;
  cancelMapping();
  const {headers,matches,sample,conflicts} = info;
  return new Promise(resolve=>{
    const dialog=node('dialog',null,'column-editor');
    dialog.setAttribute('aria-labelledby','map-title');
    dialog.setAttribute('translate','no');
    const title=node('h2','Match your columns');
    title.id='map-title';
    const intro=node('div',null,'map-intro');
    intro.append(node('span',label+' ('+info.hint+')','eyebrow'),title,
      node('p','Check our suggestions against the first rule. Map each column only once. Leave fields you don\'t use blank.'));
    if (conflicts.length) intro.append(node('p','Confirm the columns for '+conflicts.map(key=>labels[key]).join(', ')+'.','map-warning'));
    const body=node('div',null,'map-grid');
    const selects=new Map();
    for (const [key,caption] of Object.entries(labels)) {
      const must=required.includes(key), index=matches[key];
      const item=node('label'), select=node('select'), example=node('span');
      select.setAttribute('aria-label',caption);
      select.autocomplete='off';
      const empty=node('option',must?'Choose a column':'Skip this field');
      empty.value=''; select.append(empty);
      headers.forEach((h,i)=>{
        const option=node('option',(i+1)+'. '+clip(h || '(untitled)'));
        option.value=String(i); select.append(option);
      });
      select.value=index===undefined ? '' : String(index);
      function preview() {
        example.textContent=select.value!=='' ? 'First row shows '+clip(sample[Number(select.value)] || '(empty)') :
          must ? 'Choose a matching column' : 'Excluded';
      }
      select.onchange=preview; preview();
      item.append(node('strong',caption+(must?' *':'')),select,example);
      selects.set(key,select);
      body.append(item);
    }
    const notes=node('p','* Required. Use a stable ID instead of the row number. Choose either Enabled or Disabled. Without a status column, we treat allow rules as enabled. Zones and applications provide context only.','map-notes');
    const error=node('p',null,'map-warning');
    error.setAttribute('role','alert');
    const bottom=node('div',null,'map-bottom'), buttons=node('div',null,'row');
    const dismiss=node('button','Cancel','plain'), ok=node('button','Use these columns','primary');
    buttons.append(dismiss,ok); bottom.append(error,buttons);
    function finish(value) {
      if (!dialog.open) return;
      cancel=null; dialog.close(); dialog.remove(); resolve(value);
    }
    cancel=dismiss.onclick=()=>finish(null);
    dialog.oncancel=e=>{e.preventDefault();finish(null);};
    ok.onclick=()=>{
      const map={};
      for (const [key,select] of selects) if (select.value!=='') map[key]=Number(select.value);
      try { checkedMapping(headers,map); }
      catch(e) { error.textContent=e.message; return; }
      finish(map);
    };
    dialog.append(intro,body,notes,bottom);
    document.body.append(dialog);
    dialog.showModal();
  });
}
