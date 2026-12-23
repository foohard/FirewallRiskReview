// Public pages only. Count a given action once per page load, without a visitor ID.
(() => {
  'use strict';
  const pages = new Map([
    ['/', 'home'], ['/pilot', 'quote'],
    ['/firewall-rule-review-service', 'review'], ['/msp-firewall-reviews', 'msp'],
    ['/quarterly-firewall-rule-review', 'quarterly'], ['/quarterly-firewall-review-report', 'report'],
    ['/firewall-rule-review-checklist', 'checklist'], ['/firewall-change-request-template', 'template'],
    ['/zero-hit-firewall-rules', 'unused']
  ]);
  const page = pages.get(location.pathname);
  if (!page || !['firewallriskreview.com','www.firewallriskreview.com'].includes(location.hostname)
      || navigator.globalPrivacyControl || navigator.doNotTrack === '1' || window.doNotTrack === '1') return;

  const sent = new Set();
  function count(event) {
    if (!event || sent.has(event) || document.visibilityState !== 'visible') return;
    sent.add(event);
    // No page URL, cookies, input values, original referrer or query strings.
    try {
      fetch('/api/interest', {
        method: 'POST', credentials: 'omit', referrerPolicy: 'origin', redirect: 'error',
        cache: 'no-store', keepalive: true, headers: {'Content-Type': 'text/plain'},
        body: page + '.' + event
      }).catch(() => {});
    } catch { /* A failed count must never interrupt navigation or the form. */ }
  }

  function viewed() {
    if (document.visibilityState !== 'visible') return;
    document.removeEventListener('visibilitychange', viewed);
    let search = false;
    try {
      const host = new URL(document.referrer).hostname.replace(/^www\./,'');
      search = ['google.com','google.co.uk','google.ca','google.com.au','google.de',
        'google.co.in','google.fr','bing.com','duckduckgo.com','search.yahoo.com',
        'search.brave.com','ecosia.org'].includes(host);
    } catch { /* Referrer missing, hidden or not a URL. */ }
    count(search ? 'search_entry' : 'other_view');
  }
  document.addEventListener('visibilitychange',viewed);
  viewed();

  const destinations = new Map([
    ['/analyzer','analyzer'], ['/rule-checker','checker'], ['/compare','compare'],
    ['/downloads/Firewall_Risk_Review_Sample.pdf','sample_pdf'],
    ['/downloads/Firewall_Risk_Review_Tracker.xlsx','tracker'],
    ['/downloads/Firewall_Risk_Review_Tracker.csv','tracker'],
    ['/downloads/Firewall_Change_Request_Template.txt','template_file'],
    ['/quarterly-firewall-review-report','report_example']
  ]);
  const requests = new Map([['#review','request_review'],['#quarterly','request_quarterly'],
    ['#governance','request_governance'],['#msp','request_msp']]);

  document.addEventListener('click', event => {
    if (!event.isTrusted) return;
    if (page === 'home' && event.target.closest('.chooser button')) { count('sample_interaction'); return; }
    if (event.target.closest('#print-guide, [data-count-print]')) { count('print'); return; }
    const a = event.target.closest('a[href]');
    if (!a) return;
    if (a.id === 'contact-email' && a.protocol === 'mailto:') { count('email_click'); return; }
    if (a.origin !== location.origin) return;
    if (a.pathname === '/pilot') { count(requests.get(a.hash) || 'request_general'); return; }
    if (a.pathname === '/' && a.hash === '#sample') { count('sample_link'); return; }
    const action = destinations.get(a.pathname);
    if (action) count(['analyzer','checker','compare'].includes(action) && a.hash === '#demo' ? action + '_demo' : action);
  });

  if (page === 'quote') {
    const form = document.getElementById('inquiry-form');
    form?.addEventListener('focusin', event => { if (event.isTrusted) count('form_start'); });
  }
})();
