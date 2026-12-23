// Local, read-only triage of flattened policy exports. No system access or I/O.
const MAX_BYTES = 2 * 1024 * 1024;
const MAX_RULES = 5000;
const required = ['source', 'destination', 'service', 'action'];
const optional = ['name', 'enabled', 'logging', 'owner', 'justification', 'hits', 'expiry'];
const aliases = {
  source: ['src', 'source address', 'source addresses', 'src address', 'src addr', 'srcaddr', 'source ip', 'src ip', 'source address(es)', 'srcaddr name','original source','source ip addresses','source network'],
  destination: ['dest', 'dst', 'destination address', 'destination addresses', 'dest address', 'dst address', 'dst addr', 'destination ip', 'dest ip', 'dst ip'],
  service: ['services', 'service name', 'service port', 'port', 'ports', 'destination port', 'destination ports', 'dest port', 'dst port', 'dport', 'destination port(s)', 'service(s)', 'protocol/service','services & applications'],
  action: ['rule action', 'policy action', 'decision', 'verdict'],
  name: ['rule', 'policy', 'rule name', 'policy name', 'label'],
  id: ['rule id', 'policy id', 'rule uuid', 'policy uuid', 'uid', 'uuid', 'rule uid', 'policy uid', 'security rule uuid'],
  sourceZone: ['source zone','from','from zone','src zone','srcintf','source interface','incoming interface'],
  destinationZone: ['destination zone','to','to zone','dst zone','dstintf','destination interface','outgoing interface'],
  application: ['application', 'applications', 'application name', 'app', 'application(s)'],
  enabled: ['is enabled', 'active', 'status', 'state', 'rule status', 'rule enabled', 'policy status'],
  disabled: ['is disabled', 'rule disabled', 'inactive'],
  logging: ['log', 'logs', 'log enabled', 'logging enabled', 'log traffic', 'logtraffic', 'log setting', 'log allowed traffic', 'logging setting','log at session end'],
  owner: ['rule owner', 'policy owner', 'business owner', 'assigned to'],
  justification: ['business justification', 'business purpose', 'purpose', 'reason', 'description', 'comment', 'comments', 'notes'],
  hits: ['hit count', 'hits count', 'rule hits', 'hit counter', 'usage count', 'hitcount total'],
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
  throw new Error('The first row needs column names separated by commas or tabs.');
}

export function* records(text) {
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
      if (cells.length > 256) throw new Error(`Too many columns on line ${start}. The analyzer accepts up to 256 columns.`);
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
    if (indexes.has(key)) throw new Error(`More than one column matches ${key}. Rename or remove the extra column.`);
    indexes.set(key, index);
  }
  return indexes;
}

function validateIndexes(indexes) {
  if (indexes.has('disabled') && indexes.has('enabled')) {
    throw new Error('Your file includes both Enabled and Disabled columns. Choose one to show the status of each rule.');
  }
  const missing = required.filter(key => !indexes.has(key));
  if (missing.length) throw new Error(`Your header is missing ${missing.join(', ')}. The CSV template shows the column names the analyzer expects.`);
  return indexes;
}

function flag(value) {
  if (/^(?:true|yes|y|1|enabled|enable|active|on)$/i.test(value)) return true;
  if (/^(?:false|no|n|0|disabled|disable|inactive|off)$/i.test(value)) return false;
  return null;
}
const absent = text => /^(?:|[-\u2013\u2014]+|n\/?a|null|unknown|unspecified|unassigned|none|tbd)$/i.test(text);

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

// Match explicit service tokens only. A port alone cannot identify the application.
function listedService(value, pattern) {
  return value.split(/[,;\n]/).some(token => pattern.test(token.trim()));
}
const remoteDesktop = /^(?:(?:ms[-_ ]?)?rdp|ms-wbt-server|remote desktop(?: protocol)?|(?:(?:tcp|udp)(?:\s*[-_:\/]\s*|\s+))?3389|3389\s*\/\s*(?:tcp|udp))$/i;
const webService = /^(?:https|(?:tcp(?:\s*[-_:\/]\s*|\s+))?443|443\s*\/\s*tcp)$/i;

function review(row, coverage, gaps, today) {
  const findings = [];
  function add(code, priority, title, reason, next) {
    findings.push({code, priority, title, reason, next});
  }
  const broad = ['source', 'destination', 'service'].filter(key => unrestricted(row[key], key === 'service'));
  const anySource = broad.includes('source');
  const rdp = anySource && listedService(row.service, remoteDesktop);
  if (rdp) {
    add('rdp', 'High', 'Possible RDP from any source',
      'This rule allows any source to use Remote Desktop (RDP) or its usual port. The export alone can\'t confirm internet reachability.',
      'We recommend restricting RDP to approved administrative systems and blocking direct internet access. For remote access, use a managed gateway or VPN with multifactor authentication. Isolate the public-facing server or gateway in a segmented DMZ, allow only required connections to internal systems, and use upstream DDoS protection, timely patches and sign-in monitoring.');
  }
  if (broad.length && (!rdp || broad.length > 1)) {
    const several = broad.length > 1;
    const publicWeb = anySource && !several && listedService(row.service, webService);
    add('scope', several ? 'High' : 'Medium', several ? 'Multiple unrestricted fields' : 'One unrestricted field',
      `In this rule, the ${broad.length===3?'source, destination and service':broad.join(' and ')} ${several?'are':'is'} unrestricted. Other controls may still limit the traffic.`,
      publicWeb
        ? 'Confirm who needs access. If this is a public website, limit access to the intended web service. Isolate the public server or proxy in a DMZ, restrict internal connections and verify upstream DDoS protection, web application defenses, patching and monitoring.'
        : 'Ask the application owner which systems need to communicate and which services they use. Compare that list with what this rule allows.');
  }
  if (coverage.expiry && !absent(row.expiry) && !/^(?:never|permanent|no expiry)$/i.test(row.expiry)) {
    const date = /^\d{4}-\d{2}-\d{2}$/.test(row.expiry) && Date.parse(row.expiry);
    if (date === false || !Number.isFinite(date) || new Date(date).toISOString().slice(0, 10) !== row.expiry) gaps.expiry++;
    else if (row.expiry < today) {
      add('expiry', 'Medium', 'Past the expiration date',
        'The expiration date in your export has passed. The rule may still be active.',
        'We recommend checking for an approved extension and confirming whether your firewall enforces the date.');
    }
  }
  if (coverage.logging) {
    const log = flag(row.logging);
    if (log === false || /^(?:none|never|no logging)$/i.test(row.logging)) {
      add('logging', 'Medium', 'Logging is off',
        'Your export shows that logging is off for this rule.',
        'Does your team need a record of this traffic? If so, check whether another system already logs it.');
    } else if (log === null && !/^(?:all|utm|security|start|end|both|session (?:start|end))$/i.test(row.logging)) gaps.logging++;
  }
  if (coverage.owner && absent(row.owner)) {
    add('owner', 'Low', 'No owner listed', 'The Owner field doesn\'t identify a person or team.',
      'Check the original change request to see who approved the rule and who can confirm whether your team still needs it.');
  }
  if (coverage.justification && absent(row.justification)) {
    add('justification', 'Low', 'No business reason listed', 'Your export doesn\'t explain why this access is needed.',
      'Check the original request with the application owner and record the reason for the access.');
  }
  if (coverage.hits) {
    if (/^0+$/.test(row.hits)) {
      add('hits', 'Low', 'Zero recorded hits', 'Your export shows zero hits. The counter may have reset since the rule was last used.',
        'We recommend checking how long the counter has been running. A rule used only during failover or month-end processing may still be needed.');
    } else if (!/^\d+$/.test(row.hits)) gaps.hits++;
  }
  // Findings are added in priority order, with scope first.
  return findings;
}

export function inputRecords(text) {
  if (typeof text !== 'string' || !text.trim()) throw new Error('Choose a CSV or TSV file, or paste your rules into the text box.');
  if (text.length > MAX_BYTES || new TextEncoder().encode(text).byteLength > MAX_BYTES) {
    throw new Error('Your data exceeds 2 MiB. You can analyze it in smaller batches.');
  }
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\ufffd]/.test(text)) {
    throw new Error('Use a plain UTF-8 CSV or tab-separated file. Remove binary data and unsupported characters.');
  }
  return records(text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n'));
}
export function columnKey(header) { return fields.get(normalize(header)); }

// Accept only unique, in-bounds indexes into this particular export.
export function checkedMapping(headers, mapping) {
  if (!mapping || typeof mapping !== 'object' || Array.isArray(mapping)) throw new Error('Choose the matching columns.');
  const indexes = new Map(), taken = new Set();
  for (const [key,i] of Object.entries(mapping)) {
    if (!Object.hasOwn(aliases,key) || !Number.isInteger(i) || i < 0 || i >= headers.length) throw new Error('Choose a valid column for each field.');
    if (taken.has(i)) throw new Error('Use each column only once. Two fields currently use the same column.');
    indexes.set(key,i);
    taken.add(i);
  }
  return validateIndexes(indexes);
}
export function analyze(text, mapping) {
  const input = inputRecords(text);
  const headers = input.next().value?.cells;
  if (!headers) throw new Error('Add a header row and at least one policy rule.');
  const indexes = mapping === undefined ? validateIndexes(mapHeaders(headers)) : checkedMapping(headers,mapping);
  const entries = [];
  for (const {cells, line} of input) {
    if (entries.length >= MAX_RULES) throw new Error('Your data exceeds 5,000 rules. You can analyze it in smaller batches.');
    if (cells.length !== headers.length) {
      throw new Error(`Line ${line} has ${cells.length} fields, but the header has ${headers.length}. Check for extra or missing separators. Put values containing a separator in quotation marks.`);
    }
    const entry = {line};
    for (const [key, index] of indexes) entry[key] = cells[index];
    entry.ruleName = entry.name || '';
    entry.name = entry.ruleName || entry.id || '';
    entry.state = classify(entry, indexes);
    entries.push(entry);
  }
  if (!entries.length) throw new Error('Your file has a header but no rules. Include at least one row below the header.');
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
    // Extra input metadata stays in memory for comparison, never in the standard exports.
    const extra = {};
    if (mapping !== undefined) {
      for (const key of ['id','ruleName','enabled','disabled','logging','owner','justification','hits','expiry','sourceZone','destinationZone','application']) {
        extra[key] = entry[key] || '';
      }
    }
    return {...extra, line, name: name || `Rule on line ${line}`, source, destination, service, action, state,
      priority: findings[0]?.priority || 'None', findings};
  });
  const warnings = [];
  if (!indexes.has('enabled') && !indexes.has('disabled')) {
    warnings.push('No status column was included in your export, so all allow rules were treated as enabled.');
  }
  const unknown = rows.filter(row => row.state === 'unknown').length;
  if (unknown) warnings.push(`${unknown} ${unknown === 1 ? 'row was' : 'rows were'} skipped because the action, status, source, destination or service was missing or unclear.`);
  const count = n => n + (n === 1 ? ' eligible rule' : ' eligible rules');
  if (gaps.logging) warnings.push(`Logging was blank or unrecognized on ${count(gaps.logging)}. Use Yes or No.`);
  if (gaps.hits) warnings.push(`Hit counts were blank or invalid on ${count(gaps.hits)}. Use nonnegative whole numbers.`);
  if (gaps.expiry) warnings.push(`Expiry dates were invalid on ${count(gaps.expiry)}. Use YYYY-MM-DD.`);
  return {rows, coverage, warnings};
}
