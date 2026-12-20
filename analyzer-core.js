// Local, read-only triage of flattened policy exports. No system access or I/O.
const MAX_BYTES = 2 * 1024 * 1024;
const MAX_RULES = 5000;
const required = ['source', 'destination', 'service', 'action'];
const optional = ['name', 'enabled', 'logging', 'owner', 'justification', 'hits', 'expiry'];
const aliases = {
  source: ['src', 'source address', 'source addresses', 'src address', 'src addr', 'srcaddr', 'source ip', 'src ip'],
  destination: ['dest', 'dst', 'destination address', 'destination addresses', 'dest address', 'dst address', 'dst addr', 'destination ip', 'dest ip', 'dst ip'],
  service: ['services', 'service name', 'service port', 'port', 'ports', 'destination port', 'destination ports', 'dest port', 'dst port', 'dport'],
  action: ['rule action', 'policy action', 'decision', 'verdict'],
  name: ['rule', 'policy', 'rule name', 'policy name', 'label'],
  id: ['rule id', 'policy id', 'rule number', 'rule no', 'rule #', '#', 'uid', 'uuid'],
  enabled: ['is enabled', 'active', 'status', 'state', 'rule status', 'rule enabled', 'policy status'],
  disabled: ['is disabled', 'rule disabled', 'inactive'],
  logging: ['log', 'logs', 'log enabled', 'logging enabled', 'log traffic', 'logtraffic', 'log setting'],
  owner: ['rule owner', 'policy owner', 'business owner', 'assigned to'],
  justification: ['business justification', 'business purpose', 'purpose', 'reason', 'description', 'comment', 'comments', 'notes'],
  hits: ['hit count', 'hits count', 'rule hits', 'hit counter', 'usage count'],
  expiry: ['expires', 'expiry date', 'expiration', 'expiration date', 'expires on', 'valid until']
};
const normalize = text => text.toLowerCase().replace(/[\s_.\-/]+/g, '');
const fields = new Map();
for (const [key, labels] of Object.entries(aliases)) {
  for (const label of [key, ...labels]) fields.set(normalize(label), key);
}

// Detect delimiters on the first populated line, outside quoted fields.
function separator(text) {
  let quoted = false;
  for (let i = text.search(/\S/); i >= 0 && i < text.length; i++) {
    const c = text[i];
    if (c === '"') quoted = !quoted;
    if (quoted) continue;
    if (c === '\t' || c === ',') return c;
    if (c === '\n') break;
  }
  throw new Error('Use a comma-separated CSV or tab-separated table with a header row.');
}

function* records(text) {
  const delimiter = separator(text);
  let cells = [], value = '', line = 1, start = 1, quoted = false, closed = false;
  for (let i = 0; i <= text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === undefined) throw new Error(`Unclosed quote in the record starting on line ${start}.`);
      if (c === '"') {
        if (text[i + 1] === '"') { value += '"'; i++; }
        else { quoted = false; closed = true; }
      } else {
        if (c === '\n') line++;
        value += c;
      }
    } else if (c === delimiter || c === '\n' || c === undefined) {
      cells.push(value.trim());
      if (cells.length > 256) throw new Error(`Too many columns on line ${start}. Keep up to 256 columns.`);
      value = '';
      closed = false;
      if (c === delimiter) continue;
      if (cells.some(Boolean)) yield {line: start, cells};
      start = ++line;
      cells = [];
    } else if (c === '"' && !closed && !value.trim()) {
      quoted = true;
      value = '';
    } else {
      if (c === '"' || (closed && c !== ' ' && c !== '\t')) {
        throw new Error(`Unexpected text or quote on line ${line}. Double quotes inside a quoted value must be paired.`);
      }
      value += c;
    }
  }
}

function mapHeaders(headers) {
  const indexes = new Map();
  for (const [index, label] of headers.entries()) {
    const key = fields.get(normalize(label));
    if (!key) continue;
    if (indexes.has(key)) throw new Error(`Multiple columns map to ${key}. Keep one or rename the extra column.`);
    indexes.set(key, index);
  }
  if (indexes.has('disabled') && indexes.has('enabled')) {
    throw new Error('Keep either an Enabled or a Disabled column so rule status is unambiguous.');
  }
  const missing = required.filter(key => !indexes.has(key));
  if (missing.length) throw new Error(`Missing required columns — ${missing.join(', ')}. Use the template for field names.`);
  return indexes;
}

function flag(value) {
  if (/^(?:true|yes|y|1|enabled|enable|active|on)$/i.test(value)) return true;
  if (/^(?:false|no|n|0|disabled|disable|inactive|off)$/i.test(value)) return false;
  return null;
}
const absent = text => /^(?:|[-–—]+|n\/?a|null|unknown|unspecified|unassigned|none|tbd)$/i.test(text);

function classify(row, indexes) {
  const inverted = indexes.has('disabled');
  const hasStatus = inverted || indexes.has('enabled');
  const raw = inverted ? row.disabled : row.enabled;
  let status = hasStatus ? flag(raw) : true;
  if (inverted && status !== null && /^(?:true|false|yes|no|y|n|0|1|on|off)$/i.test(raw)) status = !status;
  if (status === false) return 'disabled';
  if (/^(?:deny|denied|drop|reject|block|discard|refuse|reset-both|reset-client|reset-server)$/i.test(row.action)) return 'deny';
  if (!/^(?:allow|allowed|accept|permit|pass)$/i.test(row.action) || status === null) return 'unknown';
  if ([row.source, row.destination, row.service].some(absent)) return 'unknown';
  return 'active';
}

function unrestricted(value, service) {
  // Match whole tokens, never substrings within an object or alias.
  return value.split(/[,;\n]/).some(item => {
    const token = item.trim();
    return /^(?:any|all|\*)$/i.test(token) || (service
      ? /^(?:0|1)\s*-\s*65535$/.test(token)
      : /^(?:0\.0\.0\.0|::|0:0:0:0:0:0:0:0)\/0$/.test(token));
  });
}

function review(row, coverage, gaps, today) {
  const findings = [];
  function add(code, priority, title, reason, next) {
    findings.push({code, priority, title, reason, next});
  }
  const broad = ['source', 'destination', 'service'].filter(key => unrestricted(row[key], key === 'service'));
  if (broad.length) {
    const several = broad.length > 1;
    add('scope', several ? 'High' : 'Medium', several ? 'Multiple broad fields' : 'Broad rule scope',
      `The ${broad.length===3?'source, destination and service':broad.join(' and ')} ${several?'fields have unrestricted values':'field has an unrestricted value'}.`,
      'Confirm the intended endpoints and services with the owner. Check any other limits before proposing a narrower scope.');
  }
  if (coverage.expiry && !absent(row.expiry) && !/^(?:never|permanent|no expiry)$/i.test(row.expiry)) {
    const date = /^\d{4}-\d{2}-\d{2}$/.test(row.expiry) && Date.parse(row.expiry);
    if (date === false || !Number.isFinite(date) || new Date(date).toISOString().slice(0, 10) !== row.expiry) gaps.expiry++;
    else if (row.expiry < today) {
      add('expiry', 'Medium', 'Expiry date has passed',
        'The recorded end date is before today in UTC.',
        'Check for an approved extension and confirm whether the firewall enforces the recorded date.');
    }
  }
  if (coverage.logging) {
    const log = flag(row.logging);
    if (log === false || /^(?:none|never|no logging)$/i.test(row.logging)) {
      add('logging', 'Medium', 'Logging marked off',
        'The export explicitly marks rule logging as off.',
        'Check other monitoring sources and the logging requirement for this traffic.');
    } else if (log === null && !/^(?:all|utm|security|start|end|both|session (?:start|end))$/i.test(row.logging)) gaps.logging++;
  }
  if (coverage.owner && absent(row.owner)) {
    add('owner', 'Low', 'Owner missing', 'The owner field has no named contact.',
      'Find the team accountable for approving and reviewing this rule.');
  }
  if (coverage.justification && absent(row.justification)) {
    add('justification', 'Low', 'Purpose missing', 'The export has no recorded purpose for this rule.',
      'Check the change record and document the business reason for access.');
  }
  if (coverage.hits) {
    if (/^0+$/.test(row.hits)) {
      add('hits', 'Low', 'Zero recorded hits', 'The supplied hit counter reads zero.',
        'Verify the observation window, resets and seasonal use. A zero counter alone cannot establish that a rule is unused.');
    } else if (!/^\d+$/.test(row.hits)) gaps.hits++;
  }
  // Findings are added in priority order, with scope first.
  return findings;
}

export function analyze(text) {
  if (typeof text !== 'string' || !text.trim()) throw new Error('Paste a policy or choose a CSV file first.');
  if (text.length > MAX_BYTES || new TextEncoder().encode(text).byteLength > MAX_BYTES) {
    throw new Error('The input exceeds 2 MiB. Split it into smaller exports.');
  }
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\ufffd]/.test(text)) {
    throw new Error('Use a plain UTF-8 CSV or tab-separated file. Remove binary data and unsupported characters.');
  }
  const input = records(text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n'));
  const headers = input.next().value?.cells;
  if (!headers) throw new Error('Add a header row and at least one policy rule.');
  const indexes = mapHeaders(headers);
  const entries = [];
  for (const {cells, line} of input) {
    if (entries.length >= MAX_RULES) throw new Error('The input exceeds 5,000 rules. Split it into smaller exports.');
    if (cells.length !== headers.length) {
      throw new Error(`Line ${line} has ${cells.length} fields. Expected ${headers.length}. Check separators and quote any values containing them.`);
    }
    const entry = {line};
    for (const [key, index] of indexes) entry[key] = cells[index];
    entry.name = entry.name || entry.id || '';
    entry.state = classify(entry, indexes);
    entries.push(entry);
  }
  if (!entries.length) throw new Error('The header is present. Add at least one policy rule.');
  const coverage = {};
  for (const key of optional) {
    const field = key === 'enabled' && indexes.has('disabled') ? 'disabled' : key;
    coverage[key] = entries.some(entry => Boolean(entry[field]));
  }
  const today = new Date().toISOString().slice(0, 10);
  const gaps = {logging: 0, hits: 0, expiry: 0};
  const rows = entries.map(entry => {
    const {line, name, source, destination, service, action, state} = entry;
    const findings = state === 'active' ? review(entry, coverage, gaps, today) : [];
    return {line, name: name || `Rule on line ${line}`, source, destination, service, action, state,
      priority: findings[0]?.priority || 'None', findings};
  });
  const warnings = [];
  if (!indexes.has('enabled') && !indexes.has('disabled')) {
    warnings.push('No status column was provided. Allow rules were treated as enabled.');
  }
  const unknown = rows.filter(row => row.state === 'unknown').length;
  if (unknown) warnings.push(`${unknown} ${unknown === 1 ? 'row was' : 'rows were'} skipped due to unclear action, status or scope.`);
  const count = n => n + (n === 1 ? ' eligible rule' : ' eligible rules');
  if (gaps.logging) warnings.push(`Logging was blank or unrecognized on ${count(gaps.logging)}. Use Yes or No.`);
  if (gaps.hits) warnings.push(`Hit counts were blank or invalid on ${count(gaps.hits)}. Use nonnegative whole numbers.`);
  if (gaps.expiry) warnings.push(`Expiry dates were invalid on ${count(gaps.expiry)}. Use YYYY-MM-DD.`);
  return {rows, coverage, warnings};
}
