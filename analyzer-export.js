// All exports are generated in memory. Names and IDs are opt-in. Tracker notes are explicitly entered by the reviewer.
import { trackerXlsx, trackerStatuses } from './tracker-xlsx.js?v=1cbb1b03e6';
export { trackerStatuses };
const priorities = ['High', 'Medium', 'Low', 'Unassessed'];
const unclear = {
  title: 'Missing or unclear rule details',
  reason: 'The analyzer could not determine what this rule allows or whether it is enabled.',
  next: 'Check the action, status, source, destination and service in your export. After correcting the row, run the analysis again.'
};

function reviewItems(rows) {
  return rows.filter(row => row.state === 'unknown' || row.findings.length)
    .map(row => {
      const unknown = row.state === 'unknown';
      return {
        line: row.line,
        name: row.name, id:row.id, memo:row.memo, nextDate:row.nextDate,
        status: trackerStatuses.includes(row.reviewStatus) ? row.reviewStatus : 'Open',
        priority: unknown ? 'Unassessed' : row.priority,
        findings: unknown ? [unclear] : row.findings
      };
    })
    .sort((a, b) => priorities.indexOf(a.priority) - priorities.indexOf(b.priority) || a.line - b.line);
}

// Keep a single line per field and remove invisible formatting controls, including bidi overrides.
function plain(value) {
  return String(value ?? '').replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, ' ').trim();
}

function csvCell(value) {
  const text = plain(value);
  // Protect formula-like text before CSV quoting, including full-width operators.
  const guard = /^[=+@-]/u.test(text.normalize('NFKC').trimStart()) ? "'" : '';
  return '"' + guard + text.replaceAll('"', '""') + '"';
}

function trackerTable(result, includeNames) {
  const table = [['Review date (UTC)', 'Dataset', 'Input line', ...(includeNames ? ['Rule name','Rule ID'] : []),
    'Review priority', 'Findings', 'Evidence', 'Next steps', 'Reviewer', 'Target date', 'Status', 'Decision and evidence',
    'Risk owner', 'Business justification', 'Compensating controls', 'Approval reference', 'Approval date', 'Next review date']];
  for (const item of reviewItems(result.rows)) {
    const list = field => item.findings.map(f => f[field]).join(' | ');
    table.push([result.date, result.sample ? 'Sample' : 'Policy', String(item.line), ...(includeNames ? [plain(item.name),plain(item.id)] : []),
      item.priority, list('title'), list('reason'), list('next'), '', '', item.status, plain(item.memo), '', '', '', '', '', plain(item.nextDate)]);
  }
  return table;
}

export function csvTracker(result, includeNames = false) {
  const table = trackerTable(result, includeNames);
  const choices = trackerStatuses.join(' | ');
  return '\uFEFF' + table.map((cells,i) => [...cells,i ? choices : 'Available statuses'].map(csvCell).join(',')).join('\r\n') + '\r\n';
}

export function excelTracker(result, includeNames = false) {
  const table = trackerTable(result, includeNames);
  const headings = table[0];
  const first = ['Input line', ...(includeNames ? ['Rule name','Rule ID'] : []), 'Status', 'Review priority', 'Findings'];
  const order = [...first, ...headings.filter(key => !first.includes(key))].map(key => headings.indexOf(key));
  return trackerXlsx(table.map(row => order.map(i => row[i])));
}

const entities = {'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'};
const escape = value => plain(value).replace(/[&<>"']/g, char => entities[char]);

const reportStyle = `
  *{box-sizing:border-box}
  body{margin:0;background:#edf2f7;color:#1a3349;font:15px/1.55 system-ui,sans-serif}
  main{margin:28px auto;padding:36px 44px;background:white;max-width:920px;border-top:5px solid #00759c;overflow-wrap:anywhere}
  header,footer,.label{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px}
  header,footer{font-size:13px;color:#48607a}
  header b{color:#0a6586;font-size:15px}
  h1,h2,h3,p,ul{margin:0}
  h1,h2,h3{color:#0c253f;line-height:1.2;letter-spacing:-.02em}
  h1{font-size:30px;margin:28px 0 10px}
  h2{font-size:19px;margin:24px 0 8px}
  h3{font-size:16px;flex:1 1 180px}
  ul{padding-left:20px}
  .metrics{display:grid;grid-template-columns:repeat(4,1fr);gap:12px;margin:20px 0 12px}
  .metrics div{border-top:3px solid;padding:7px 10px;background:#f5f8fc;font-weight:600;font-size:13px}
  .metrics b{display:block;font-size:25px;line-height:1.2}
  .p0{color:#a12640}.p1{color:#8a5003}.p2{color:#096499}.p3{color:#495d71}
  article{border:1px solid #cedbe5;border-radius:8px;margin-top:14px;padding:14px 18px}
  .label{border-bottom:1px solid #dae5ee;padding-bottom:8px}
  .label strong{font-size:13px}
  .finding{margin-top:10px}
  .finding p{margin-top:2px}
  .note{color:#405a70;font-size:14px;margin-top:6px}
  footer{margin-top:24px;border-top:1px solid #ccd9e6;padding-top:12px}
  @media screen and (max-width:640px){main{margin:0;padding:22px 16px}.metrics{grid-template-columns:1fr 1fr}}
  @page{margin:16mm}
  @media print{
    body{background:white;font-size:10pt;line-height:1.4}
    main{margin:0;padding:8pt 0 0;max-width:none}
    h1{font-size:21pt;margin-top:16pt}h2{font-size:14pt}h3{font-size:11pt}
    header,footer,.note,.metrics div,.label strong{font-size:9pt}
    article{padding:8pt 10pt}
    h1,h2,h3,.label{break-after:avoid}
    .metrics,article,.finding{break-inside:avoid}
    p,li{orphans:2;widows:2}
  }
`;

function itemMarkup(item, includeNames) {
  const name = includeNames && item.name ? ' (<bdi>' + escape(item.name) + '</bdi>)' : '';
  const findings = item.findings.map(f => `
      <div class="finding"><b>${escape(f.title)}</b>
      <p>${escape(f.reason)}</p><p><strong>Next step</strong><br>${escape(f.next)}</p></div>`).join('');
  return `<article>
    <div class="label"><h3>Line ${escape(item.line)}${name}</h3>
    <strong class="p${priorities.indexOf(item.priority)}">${escape(item.priority)}</strong></div>
    <p class="note"><strong>Review status</strong> ${escape(item.status)}</p>
    ${item.status === 'Reviewed and risk accepted' ? '<p class="note">Your team recorded this decision. Keep the risk owner\'s approval, justification, controls and next review date with the tracker.</p>' : ''}
    ${findings}
  </article>`;
}

export function htmlReport(result, includeNames = false) {
  const {rows, coverage, warnings} = result;
  const items = reviewItems(rows);
  const counts = priorities.map(priority => items.filter(item => item.priority === priority).length);
  const flagged = counts[0] + counts[1] + counts[2];
  const active = rows.filter(row => row.state === 'active').length;
  const skipped = rows.length - active - counts[3];
  const missing = ['logging', 'owner', 'justification', 'hits', 'expiry'].filter(key => !coverage[key]);
  const gaps = [...warnings];
  if (missing.length) gaps.push('Your export has missing or empty fields for ' + missing.join(', ') + '. The analyzer could not verify those details.');
  const scope = !active ? 'There were no enabled allow rules with enough information to check.' :
    flagged ? `The analyzer flagged ${active === 1 ? 'the only enabled allow rule' : `${flagged} of the ${active} enabled allow rules`} it checked.` :
    'The analyzer found no issues in the fields it checked for enabled allow rules.';
  const metrics = priorities.map((key, i) => `<div class="p${i}"><b>${counts[i]}</b>${key}</div>`).join('');
  const findings = items.map(item => itemMarkup(item, includeNames)).join('\n');
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Firewall policy review${result.sample ? ' (sample)' : ''}</title>
<style>${reportStyle}</style>
</head>
<body><main>
<header><b>Firewall Risk Review</b><span>${result.sample ? 'Fictional sample' : 'Local analysis'}, ${escape(result.date)} UTC</span></header>
<h1>Firewall policy review</h1>
<p><strong>${scope}</strong></p>
<div class="metrics">${metrics}</div>
<p>${rows.length} imported, ${active} assessed, ${skipped} disabled or denied, ${counts[3]} unassessed</p>
<p class="note">Each rule counts once at its highest priority. An unassessed rule had missing or unclear information.</p>
<h2>What this report can tell you</h2>
${gaps.length ? '<ul>' + gaps.map(gap => '<li>' + escape(gap) + '</li>').join('') + '</ul>' : ''}
<p class="note">The analyzer checks the values in your export. It cannot see inside object groups or account for rule order, address translation or the path traffic takes. Before you change a rule, we recommend confirming who needs the access, what depends on it and who can approve the change.</p>
${items.length ? '<h2>Rules that need a closer look</h2><p class="note">Each line number shows where the rule starts in your original file, counting the header.</p>' + findings : ''}
<footer><span>Automated review by Firewall Risk Analyzer</span><span>${includeNames ? 'Rule names included' : 'Rule names omitted'}</span></footer>
</main></body>
</html>`;
}
