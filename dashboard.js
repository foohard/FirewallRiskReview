// Build both views from the complete policy, independent of list searches or filters.
// Only aggregate numbers and fixed copy go into the downloadable report.
const groups = [
  ['rdp', 'Possible RDP from any source', 'Confirm who needs remote administration and review the approved connection path.'],
  ['scope', 'Broad access', 'Ask application owners which sources, destinations and services they need.'],
  ['expiry', 'Expired dates', 'Confirm whether an extension was approved and whether the firewall enforces the end date.'],
  ['logging', 'Rules with logging off', 'Confirm where your team records these connections and who reviews them.'],
  ['owner', 'Missing owner', 'Identify the team responsible for confirming that access is still needed.'],
  ['justification', 'Missing business reason', 'Record why each connection is needed and who approved it.'],
  ['hits', 'Zero recorded hits', 'Check the counter period and any failover or seasonal use before removing access.']
];
const fields = [
  ['enabled', 'rule status'], ['logging', 'logging'], ['owner', 'owner'],
  ['justification', 'business reason'], ['hits', 'hit count'], ['expiry', 'expiration date']
];
const priorities = ['High', 'Medium', 'Low'];
const number = n => n.toLocaleString('en-US');
const fraction = (n, total) => number(n) + ' of ' + number(total);
const method = 'The policy review score is the percentage of checked rules with no flags, rounded down. Each rule counts once. All priorities count equally, so review high-priority findings even with a high score.';
const limits = 'The export alone cannot establish who needs access, actual network reachability or compliance. A review decision leaves the original finding and score intact.';

export function dashboardData(result) {
  const {rows, coverage = {}, warnings = []} = result;
  const checked = rows.filter(r => r.state === 'active');
  const flagged = checked.filter(r => r.findings.length);
  const active = checked.length;
  const flags = flagged.length;
  const unknown = rows.filter(r => r.state === 'unknown').length;
  const eligible = active + unknown;
  const skipped = rows.length - eligible;
  const missing = fields.filter(([key]) => !coverage[key]).map(([, label]) => label);
  const issues = [];
  if (!active) issues.push('No enabled allow rules could be checked.');
  if (unknown) issues.push('Review the unassessed rows.');
  if (missing.length) issues.push('Missing or empty fields include ' + missing.join(', ') + '.');
  if (warnings.length) issues.push('Resolve the import warnings before scoring.');
  const score = issues.length ? null : Math.floor(100 * (active - flags) / active);
  const counts = priorities.map(p => flagged.filter(r => r.priority === p).length);
  const statusCount = status => flagged.filter(r => r.reviewStatus === status).length;
  const fixed = statusCount('Remediated'), intended = statusCount('Reviewed as intended');
  const accepted = statusCount('Reviewed and risk accepted');
  const decided = fixed + intended + accepted;
  const categories = groups.map(([code, label, action]) => {
    const hits = flagged.flatMap(r => r.findings.filter(f => f.code === code));
    const level = priorities.findIndex(p => hits.some(f => f.priority === p));
    return {code, label, action, count:hits.length, level};
  }).filter(group => group.count).sort((a, b) => a.level - b.level || b.count - a.count);

  const decisionText = flags ? number(fixed) + ' marked remediated, ' + number(intended) +
    ' reviewed as intended and ' + number(accepted) + ' with risk accepted. ' +
    number(flags - decided) + ' still awaiting a final decision.' : 'There are no flagged rules to track.';
  const first = categories[0];
  const lead = !active ? 'Check the export before drawing conclusions.' :
    !first ? 'No flags appeared in the fields checked. Confirm the business need with your application owners.' :
    'We recommend reviewing ' + first.label.toLowerCase().replace('rdp', 'RDP') + ' first. ' + first.action;
  return {active, flags, skipped, unknown, eligible, total:rows.length, score, counts,
    fixed, intended, accepted, decided, decisionText, categories, lead,
    issues:issues.join(' '), fieldCount:fields.length - missing.length};
}

function metrics(d) {
  return [
    ['Policy review score', d.score === null ? 'Withheld' : d.score + '/100',
      d.score === null ? 'See coverage details' : 'Share without flags'],
    ['Rule coverage', d.eligible ? fraction(d.active, d.eligible) : 'No eligible rules',
      number(d.skipped) + ' denied or disabled'],
    ['Decisions recorded', d.flags ? fraction(d.decided, d.flags) : 'No flags', 'Flagged rules only']
  ];
}

export function renderDashboard(element, current, filterCallback) {
  const doc = element.ownerDocument || document;
  const d = dashboardData(current);
  function node(tag, text, css) {
    const el = doc.createElement(tag);
    if (css) el.className = css;
    if (text !== undefined) el.textContent = text;
    return el;
  }
  const panel = node('details', undefined, 'dash-panel');
  panel.open = !!element.children[0]?.open;
  const header = node('summary');
  for (const [title, value, caption] of metrics(d)) {
    const metric = node('span', undefined, 'dash-metric');
    metric.append(node('span', title), node('strong', value), node('small', caption));
    header.append(metric);
  }
  const trigger = node('span', undefined, 'dash-trigger');
  trigger.append(node('span', 'View breakdown', 'dash-open'), node('span', 'Hide breakdown', 'dash-close'));
  header.append(trigger);
  panel.append(header);

  const body = node('div', undefined, 'dash-body');
  const categories = node('div');
  categories.append(node('h3', 'Findings by category'));
  if (d.flags) {
    categories.append(node('p','Select a category to see the rules. Bars show the share of checked rules. A rule can appear in more than one category.'));
    for (const {code,label,count,level} of d.categories) {
      const button = node('button', undefined, 'dash-category ' + priorities[level]);
      button.type = 'button';
      button.setAttribute('aria-label', 'Show ' + number(count) + (count === 1 ? ' rule' : ' rules') + ' for ' + label);
      const meter = node('progress');
      meter.max = d.active;
      meter.value = count;
      meter.setAttribute('aria-hidden', 'true');
      button.append(node('span', label), meter, node('b',number(count)));
      button.addEventListener('click', () => filterCallback(code));
      categories.append(button);
    }
  } else categories.append(node('p', d.lead));
  const actions = node('div');
  if (d.flags) {
    actions.append(node('h3','What to check first'));
    const list = node('ol');
    for (const group of d.categories.slice(0, 5)) list.append(node('li', group.action));
    actions.append(list, node('h4','Review progress'), node('p', d.decisionText));
  }
  actions.append(node(d.flags ? 'h4' : 'h3','Coverage and scoring'));
  if (d.issues) actions.append(node('p', d.issues, 'dash-warning'));
  actions.append(node('p', fraction(d.fieldCount, fields.length) +
    ' supporting fields contain data. Rule coverage excludes denied and disabled rules.'), node('p', method), node('p', limits));
  body.append(categories, actions);
  panel.append(body);
  element.replaceChildren(panel);
}

const reportStyles = `
*{box-sizing:border-box}
body{margin:0 auto;max-width:860px;padding:34px;color:#142941;font:15px/1.46 system-ui,sans-serif}
h1,h2,p{margin:0}
header,footer{display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap;color:#205773;font-size:.83em;font-weight:650}
header{border-bottom:2px solid #08769d;padding-bottom:11px}
h1{font-size:2em;line-height:1.15;letter-spacing:-.04em;margin:18px 0 8px}
h2{font-size:1.14em;margin:18px 0 5px}
p+p{margin-top:5px}
.metrics{display:grid;grid-template-columns:repeat(3,1fr);border:1px solid #b6cbd8;border-radius:8px;margin:17px 0 10px}
.metrics div{padding:10px 14px}
.metrics div+div{border-left:1px solid #b6cbd8}
span,small{display:block;font-size:.83em;color:#405a74}
strong{display:block;font-size:1.4em;color:#005c7e;letter-spacing:-.02em}
table{width:100%;border-collapse:collapse;font-size:.92em}
th,td{text-align:left;padding:7px 8px;border-bottom:1px solid #c8d5dd;vertical-align:top}
thead th{color:#205773;font-size:.87em}
th:first-child{width:24%}
th:nth-child(2),td:nth-child(2){text-align:right}
td:nth-child(2){font-weight:700;color:#005c7e}
tr{break-inside:avoid}
.note{font-size:.87em;color:#415970}
footer{margin-top:17px;padding-top:10px;border-top:1px solid #b6cbd8}
@media screen and (max-width:600px){body{padding:15px;font-size:14px}.metrics{display:block}.metrics div+div{border:0;border-top:1px solid #b6cbd8}th,td{padding:5px 3px;overflow-wrap:anywhere}}
@page{size:auto;margin:13mm}
@media print{body{padding:0;font-size:10pt;line-height:1.34}h1{font-size:19pt}h2{margin-top:11px}th,td{padding:5px 6px}.metrics{margin:11px 0 8px}.metrics div{padding:7px 10px}h2,thead{break-after:avoid}}
`;

export function executiveReport(current) {
  const d = dashboardData(current);
  const date = typeof current.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(current.date) ? current.date + ' UTC' : '';
  const rows = d.categories.map(c => `<tr><th scope="row">${c.label}</th><td>${number(c.count)}</td><td>${c.action}</td></tr>`).join('');
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Firewall policy executive summary</title><style>${reportStyles}</style></head>
<body><header><span>Firewall Risk Review</span><span>${current.sample ? 'Fictional sample, ' : ''}${date}</span></header>
<main><h1>Firewall policy review</h1>
<p>${d.lead}</p>
<div class="metrics">${metrics(d).map(([label,value,caption]) => `<div><span>${label}</span><strong>${value}</strong><small>${caption}</small></div>`).join('')}</div>
<p>${number(d.total)} total, ${number(d.active)} checked, ${number(d.unknown)} unassessed, ${number(d.flags)} flagged</p>
<p class="note">Each flagged rule counts once at its highest priority. ${d.counts.map((n,i) => number(n) + ' ' + priorities[i].toLowerCase()).join(', ')}.</p>
${d.issues ? `<p><b>Score withheld.</b> ${d.issues}</p>` : ''}
${rows ? `<h2>Where to focus</h2>
<p class="note">Categories are ordered by priority, then by the number of rules. A rule can appear in several categories.</p>
<table><thead><tr><th scope="col">Category</th><th scope="col">Rules</th><th scope="col">Recommended action</th></tr></thead><tbody>${rows}</tbody></table>` : ''}
<h2>Review progress</h2><p>${d.decisionText}</p>
<h2>Scope and limitations</h2><p class="note">${fraction(d.fieldCount, fields.length)} supporting fields contain data. Rule coverage excludes denied and disabled rules. ${method}</p>
<p class="note">${limits}</p></main>
<footer><span>FirewallRiskReview.com</span><span>Automated executive summary</span></footer></body></html>`;
}
