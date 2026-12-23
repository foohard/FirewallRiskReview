// Read-only review of a single proposed rule. No packet tests or firewall access.
export const zones = ['Internet', 'Internal', 'DMZ', 'Management', 'Partner', 'VPN', 'Cloud', 'OT', 'Other'];
export const purposes = ['Vendor support', 'Public website', 'Administration', 'Application traffic', 'Backup and recovery', 'Temporary project', 'Other'];
export const safeguards = {mfa:'MFA', gateway:'gateway or VPN', segment:'segmentation', ddos:'DDoS protection', waf:'web application firewall'};
export const samples = {
  vendor: {from:'Internet', to:'Internal', source:'Any', destination:'Support server', protocol:'TCP', service:'3389', action:'Allow', logging:'Enabled', purpose:'Vendor support', reason:'Vendor troubleshooting during maintenance.'},
  website: {from:'Internet', to:'DMZ', source:'Any', destination:'Public web proxy', protocol:'TCP', service:'HTTPS', action:'Allow', logging:'Enabled', purpose:'Public website', reason:'Public access to the company website.', segment:true, ddos:true, waf:true},
  backup: {from:'Internal', to:'Cloud', source:'Backup agent', destination:'Backup vault', protocol:'TCP', service:'443', action:'Allow', logging:'Disabled', purpose:'Backup and recovery', reason:'Nightly copy and quarterly restore testing.', segment:true}
};
const services = new Map(Object.entries({rdp:3389, https:443, http:80, ssh:22, dns:53, ntp:123, smtp:25, smb:445, ldap:389, ldaps:636, snmp:161}));
function invalid(field, message) { throw Object.assign(new Error(message), {field}); }

function readService({service, protocol}) {
  if (protocol === 'ICMP' || protocol === 'Any') return {label:protocol};
  let value = (service || '').trim().toLowerCase();
  const prefix = value.match(/^(tcp|udp)[/ :_-]+(\d+)$/);
  const suffix = value.match(/^(\d+)\/(tcp|udp)$/);
  if (prefix || suffix) {
    const wire = prefix ? prefix[1] : suffix[2];
    if (wire.toUpperCase() !== protocol) invalid('service','The port and selected protocol disagree. Check the protocol and enter only the port number.');
    value = prefix ? prefix[2] : suffix[1];
  }
  if (['any','all','*'].includes(value)) return {label:protocol + ' / Any port', broad:true};
  const port = services.get(value) || (/^\d{1,5}$/.test(value) && Number(value));
  if (!port || port > 65535) invalid('service','Use a port from 1 to 65535, Any, or a service name such as RDP, HTTPS, HTTP, SSH, DNS, NTP, SMTP, SMB, LDAP, LDAPS or SNMP.');
  if (protocol === 'UDP' && ['ssh','http','smtp','smb','ldaps'].includes(value)) invalid('service','Check the protocol for this service. If you intend a specific UDP port, enter its number.');
  return {label:protocol + '/' + port, port};
}

function anyAddress(value) {
  return value.split(/[,;]+/).some(v => /^(?:any|all|\*|0\.0\.0\.0\/0|::\/0|0:0:0:0:0:0:0:0\/0)$/i.test(v.trim()));
}

export function assess(r,today=new Date().toISOString().slice(0,10)) {
  for (const [field,options] of Object.entries({from:zones,to:zones,protocol:['TCP','UDP','ICMP','Any'],action:['Allow','Deny'],logging:['Enabled','Disabled','Unknown'],purpose:purposes})) {
    if (!options.includes(r[field])) invalid(field,'Choose a value for this field.');
  }
  for (const key of ['source','destination']) {
    if (!r[key]?.trim() || /^[,;\s]+$/.test(r[key]) || r[key].length > 160 || /^(?:none|null|n\/a|unknown|-)$/i.test(r[key].trim())) invalid(key,'Use an address, a group label or Any.');
  }
  if (r.expiry && (!/^\d{4}-\d{2}-\d{2}$/.test(r.expiry) || !Number.isFinite(Date.parse(r.expiry)) || new Date(r.expiry).toISOString().slice(0,10) !== r.expiry)) invalid('expiry','Choose a valid expiration date.');
  const {label,port,broad} = readService(r);
  const deny = r.action === 'Deny';
  const sourceAny = anyAddress(r.source), destAny = anyAddress(r.destination);
  const serviceAny = broad || r.protocol === 'Any';
  const internet = r.from === 'Internet';
  const external = internet || r.from === 'Partner';
  const admin = [3389,22,23,5900,5985,5986].includes(port) || r.purpose === 'Administration';
  const publicSite = r.purpose === 'Public website' && port === 443 && internet && !destAny;
  const temporary = ['Temporary project','Vendor support'].includes(r.purpose);
  const past = r.expiry && r.expiry < today;
  const controls = Object.keys(safeguards).filter(key=>r[key]).map(key=>safeguards[key]);
  const review = [];
  let priority = 'Low';
  function elevate(high=false) {
    if (high) priority = 'High';
    else if (priority === 'Low') priority = 'Medium';
  }
  let title;
  if (deny) {
    title = 'Check what this block could interrupt';
    review.push('This rule denies traffic. Check rule order and confirm which business connections would stop working. Test a rollback plan with the service owner.');
    if (sourceAny || destAny || serviceAny) {
      elevate(!!(sourceAny && destAny && serviceAny));
      review.push('Confirm whether a broad block is intentional. For a default deny, verify the approved exceptions above it.');
    }
  } else {
    if (admin && (sourceAny || external || serviceAny || destAny)) {
      elevate(true);
      title = port === 3389 ? 'Restrict Remote Desktop access' : 'Restrict administrative access';
      review.push('Limit administration to approved systems and specific services. Block direct internet access to administrative interfaces.');
    } else if (serviceAny || destAny || (sourceAny && !publicSite)) {
      elevate(!!((sourceAny && (destAny || serviceAny)) || (serviceAny && (destAny || external))));
      title = 'Confirm who needs this much access';
    } else if (publicSite) {
      title = 'Check the public web service boundary';
      review.push('A public site can serve visitors from any source. Confirm that the destination is the intended HTTPS endpoint and that only the required traffic reaches internal services.');
    } else {
      title = 'Verify the application dependency';
      review.push('Confirm the service owner needs this connection. Verify that group membership, destination and service match the approved request.');
    }
    if (sourceAny && !publicSite && !admin) review.push('Identify the specific hosts or groups that need access. A source of Any can include more systems than intended within the selected zone.');
    if (destAny) review.push('Limit destinations to the approved application endpoints. Review the membership of any address groups.');
    if (serviceAny) review.push('Replace unrestricted services with the specific protocols and ports the application uses.');
    if (admin || r.purpose === 'Vendor support') {
      if (!r.gateway || !r.mfa) elevate();
      review.push(r.gateway && r.mfa ? 'Verify that the rule cannot bypass your managed gateway or VPN and its MFA requirement.' : 'Require a managed gateway or VPN with multifactor authentication (MFA) for remote administration. Confirm that users cannot connect around it.');
    }
    if (external && r.to !== 'DMZ') {
      elevate(!publicSite && internet && ['Internal','Management','OT'].includes(r.to));
      if ((!admin && !serviceAny && !destAny && !sourceAny) || publicSite) title = 'Review access across the trust boundary';
      review.push('Confirm why traffic from outside needs this path. For a public service, isolate its entry point in a segmented DMZ and restrict connections to internal systems.');
    }
    if (internet) {
      const check = [!r.segment && 'DMZ segmentation', !r.ddos && 'upstream DDoS protection', (port === 443 || r.purpose === 'Public website') && !r.waf && 'web application protection'].filter(Boolean);
      if (check.length) {
        elevate();
        review.push('For internet-facing services, verify ' + check.join(', ') + '. Review patching and monitoring with the service owner.');
      } else review.push('Validate the stated safeguards against the deployed traffic path and check patching and monitoring.');
    }
    if (r.purpose === 'Public website' && port !== 443) {
      elevate();
      review.push('Explain why the site requires this service in addition to, or in place of, HTTPS.');
    }
    if (r.to === 'OT' || r.from === 'OT') {
      elevate();
      review.push('Confirm segmentation and the maintenance window with the operations owner before changing access to industrial systems.');
    }
    if (r.purpose === 'Backup and recovery') review.push('Use a restore or failover test to confirm the dependency. An idle traffic counter alone is insufficient to retire recovery access.');
  }
  if (r.logging !== 'Enabled') {
    elevate();
    review.push(r.logging === 'Disabled' ? 'Logging is disabled. Check the evidence your team needs and where it will be recorded.' : 'Confirm the logging setting and how your team will verify the change.');
  }
  if (!r.reason?.trim()) {
    elevate();
    review.push('Ask the requester to document the business purpose and the effect of losing this connection.');
  }
  let timing = 'Set the next review date with the owner and revisit the decision if the rule changes.';
  if (past) {
    elevate();
    timing = 'This date has passed. Confirm the current need and obtain a new approval before relying on the request.';
  } else if (r.expiry) timing = 'Confirm who will review the rule by ' + r.expiry + ' and check that the intended expiration is enforced.';
  else if (temporary) {
    elevate();
    timing = 'Agree on an end date and assign someone to confirm removal when this work ends.';
  }
  const owner = r.to === 'OT' || r.from === 'OT' ? 'operations and security owners' : 'application and security owners';
  return {
    title, priority,
    context: r.action + ' ' + label + ' from ' + r.from + ' to ' + r.to + ' (' + r.purpose + ')',
    facts: (sourceAny ? 'Any source' : 'Specified source') + ' to ' + (destAny ? 'any destination' : 'a specified destination') + '. Logging ' + r.logging.toLowerCase() + '. Expiration ' + (r.expiry || 'unspecified') + '. ' + (controls.length ? 'The requester listed ' + controls.join(', ') + '.' : 'The requester listed no safeguards.'),
    review,
    evidence: 'Attach the change reference, approved scope, test results and rollback plan. Ask the ' + owner + ' to confirm the change. The authorized risk owner must approve any remaining exception.',
    timing
  };
}

export const scope = 'These automated checks cover the stated rule. They cannot verify the service behind a port, address group contents, effective reachability or approval.';
export function ticket(result,rule,include=false) {
  const parts = ['Firewall Risk Review', result.dataset, '', result.priority + ' review priority', result.title, result.context, result.facts];
  if (include) parts.push('', 'Source', rule.source, 'Destination', rule.destination, 'Justification', rule.reason || 'Not supplied');
  return [...parts, '', 'What to check', ...result.review.map((item,i)=>(i+1) + '. ' + item), '', 'Evidence and approval', result.evidence, result.timing, '', scope].join('\n');
}
