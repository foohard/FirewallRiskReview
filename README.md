# Firewall Risk Review

Cloudflare Pages serves the repository root. The production branch is `main`. No build command or third-party form provider is needed. The legacy upload directory redirects to the homepage.

- The homepage links directly to the sample PDF, Excel tracker and CSV. They use fictional data.
- The paid review request form stays at `/pilot` to preserve existing links. The corresponding verification action remains `pilot_inquiry`. A page view or download does not establish purchase intent.
- Pages runs `_worker.js` only on `/api/*`. Static downloads stay independent of the inquiry service.

## Search resources

- /firewall-change-request-template has a plain-text ticket and a fictional two-hour vendor scenario. Update the download and the matching on-page ticket together. The copy button only writes the blank text.
- /firewall-rule-review-checklist has eight steps, a print option and the sample tracker. Inputs stay in the page. Rule 301 follows the comparison demo. The downloadable sample tracker is separate.
- Search discovery is optional on /pilot. Only an explicit selection adds a readable line to the private message, above the notes. The database source stays website. No referrer, search term, checker event, client identifier or rule is passed to the form. No new bindings or migrations are needed.

## Free tools

- [/rule-checker](https://firewallriskreview.com/rule-checker#demo) assesses one proposed rule. The sample links contain no input. Enter a single service or port. Copy the findings to a ticket or use the browser print dialog to save a PDF. Addresses and justification are omitted unless the reviewer opts in.
- [/analyzer](https://firewallriskreview.com/analyzer#demo) checks a policy, tracks decisions and exports an aggregate executive summary, a technical HTML report and remediation trackers.
- [/compare](https://firewallriskreview.com/compare#demo) takes two flat exports of the same policy and optionally the earlier analyzer CSV tracker with rule names and IDs included. Up to 5,000 rules and 2 MiB per policy. The previous tracker supports 5,000 rows and 32 MiB. Verify stable IDs first. Unique names are weaker evidence. Reused IDs, a renamed rule without an identifier, partial exports and missing columns require manual confirmation. The comparison detects changes to mapped fields, relative rule order and wildcard changes. Counter changes alone are separate from configuration changes. Never assume an absent rule was fixed or a past acceptance is still valid.

The tools are local static modules with no request API or analytics. Keep the three page policies in the HTML and _headers synchronized. When changing an asset, refresh its SHA-256 query string (first ten hex digits), including in modules which import it, working up to the HTML pages. Tests use Node.js 24 and the native test runner. Smoke-test the three #demo links, encrypted file save and reopen, mapping cancellation, and the downloads after deployment.

### Column matching and scoring

The analyzer and comparison accept CSV and TSV including common Palo Alto and FortiGate column aliases, with an editable field preview. Select matching columns explicitly if labels are ambiguous. Source and destination are address columns. Zones and applications are contextual. Native configuration files, group expansion and traffic-path verification are outside the scope. The dashboard reports the percentage of checked rules without flags, rounded down. It omits a score when supporting fields are unavailable, warnings exist, rules are unassessed or no allow rule is eligible. Review decisions do not alter the original score. A high score cannot guarantee low risk.

### Continuing a review

Choose Save review to download an encrypted .frr file. It includes the entire source, including extra columns, mappings, decisions, notes and next review dates. Store the passphrase separately. There is no recovery mechanism. The browser uses Web Crypto with PBKDF2-SHA-256 and AES-GCM. A saved review opens locally via Resume a review. Rerunning the original data on the current UTC day can reopen a decision when flags change or a review date arrives. The exported CSV and Excel trackers include reviewer-entered notes and dates and are unencrypted. Handle all downloads as confidential.

## Analyzer maintenance

Share [the interactive demo](https://firewallriskreview.com/analyzer#demo) to open the 12 fictional rules directly. The link never includes visitor data. **New analysis** clears the example and removes the fragment. The request form opens separately so visitors can refer to the results. Leaving or refreshing the analyzer clears imported data.

Open `/analyzer` and choose **Run sample** for a synthetic policy. Use Node.js 24 and `node --test .github/tests/*.test.mjs` to run the analyzer tests from the repository root. No build or server bindings are needed. Serve the root with a local web server for development and open `/analyzer.html`. ES modules require an HTTP origin. Keep the analyzer separate from the inquiry API and monitoring scripts. The page has a dedicated content security policy and a no-transform cache directive. It reads local files with a strict UTF-8 decoder. It does not transmit inputs or save results to browser storage.

The scope is flattened CSV or TSV with one rule per row and Source, Destination, Service and Action columns. See the in-page format guide and CSV template. The cap is 5,000 rules, 256 columns and 2 MiB. Only enabled allow rules receive findings. Unknown rows are listed separately. A missing status column means enabled. Scope checks use explicit wildcard tokens or full ranges, with no ruleset simulation or vendor object expansion. Optional fields drive evidence checks. The interactive listing shows imported values, while static HTML and tracker downloads omit raw network fields and default to line numbers. Findings can refer to inferred services. Treat even redacted downloads as confidential.

The sample contains 12 rows with 10 assessed and 7 flagged (2 high, 3 medium, 2 low). Smoke-test switching input modes, invalid headers, downloading the template and exporting the results. Confirm the HTML download prints, flagged rules only count once, and no requests are made by the analysis. New analysis should clear results and inputs. Confirm the request form and samples still work separately.

### Decisions and public access

The analyzer assigns High review priority to enabled allow rules with an unrestricted source and an explicit RDP name or port 3389 token. The port suggests the service but cannot prove its identity or external reachability. Public HTTPS has its own review guidance. Denied and disabled rows are excluded.

Open a flagged rule to select a review status. The choice stays in the current tab until the reviewer saves a copy. It is included in exported reports and trackers. Excel offers a dropdown and a decision guide. CSV retains the decision as text. An approved design, a verified fix and an authorized acceptance of remaining risk are separate outcomes. Selecting a status never changes the finding, acts as approval or alters a firewall.

## Services and inquiries

The homepage compares the free analyzer, a professional review starting at $1,500 for one export of up to 500 rules, and ongoing governance by agreement. The five-business-day delivery target applies to the base professional review after scope and information are complete.

Links to `/pilot#review`, `/pilot#governance` and `/pilot#msp` suggest one editable service. The analyzer links only to a fixed destination. It passes no rule data, counts or decisions. Review requests can include optional service choices, estimated size and preferred frequency. The API validates these selections and stores readable labels with any notes in the existing D1 `message` column. No migration or alert changes are required.

For a professional review, agree on the scope and a secure transfer method before collecting the export. Request only the supporting business context and usage evidence the review needs. Document assumptions, unknowns, recommended changes and what the customer should test. Keep risk acceptance with the customer's authorized owner.

For ongoing governance, agree on scope, schedule, retention and price separately. Establish a baseline, compare later exports and work with the customer to recertify access. Revisit unresolved findings and expiring exceptions. Deliver an updated tracker and a summary of changes each cycle. The form starts an inquiry only. It does not enroll a customer, schedule work, charge a payment method or monitor their firewall.

## Contact options

Set the production variable `CONTACT_EMAIL` to a monitored address that may be published. This enables direct email even when the database form is disabled. The Pages form stores inquiries. A separate scheduled Worker sends a reference and a private dashboard link to the operator.

For private submissions, bind a Cloudflare D1 database as `LEADS_DB` in the Pages project's production environment. Run the following SQL once in the D1 console.

```sql
CREATE TABLE IF NOT EXISTS inquiries (
  reference TEXT PRIMARY KEY NOT NULL,
  created_at TEXT NOT NULL,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 100),
  email TEXT NOT NULL CHECK (length(email) BETWEEN 3 AND 254),
  company TEXT NOT NULL DEFAULT '' CHECK (length(company) <= 160),
  company_type TEXT NOT NULL CHECK (company_type IN ('MSP', 'MSSP', 'Security consultant', 'Internal IT/security team', 'Other')),
  platform TEXT NOT NULL DEFAULT '' CHECK (length(platform) <= 120),
  message TEXT NOT NULL DEFAULT '' CHECK (length(message) <= 2000),
  source TEXT NOT NULL DEFAULT 'website' CHECK (source = 'website'),
  status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'contacted', 'qualified', 'closed'))
);

CREATE INDEX IF NOT EXISTS inquiries_created_at ON inquiries (created_at DESC);
```

Configure a Turnstile widget for the production domain. Set `TURNSTILE_SITE_KEY` as a production variable and `TURNSTILE_SECRET_KEY` as an encrypted secret. Never put a secret or customer information in Git. Redeploy after changing bindings or variables.

The form stays disabled until the production hostname, keys, binding and table are available. Pages preview domains deliberately disable submissions. The API verifies the Turnstile token, action and hostname before writing one row. Only a confirmed insert returns a success reference.

## Verify and operate

1. Open the homepage, PDF, Excel tracker, CSV, review request page and privacy notice on the deployed domain. Check that `/api/config` only exposes public settings.
2. After activation, submit an authorized test with synthetic contact data and make sure the returned reference exists in D1. Remove that test record before counting inquiries.
3. Review submissions privately in the D1 console. Owner alerts run separately from this Pages project. Record the outcome in `status` as new, contacted, qualified or closed.

```sql
SELECT created_at, reference, company_type, status
FROM inquiries ORDER BY created_at DESC LIMIT 50;
```

## Measuring organic demand

The homepage and public guides point to /firewall-rule-review-service, /msp-firewall-reviews and /quarterly-firewall-rule-review. The latter links to a printable report based on the same fictional exports as the comparison demo. /zero-hit-firewall-rules answers the operational question behind many cleanup reviews. Keep the live sitemap current when adding or retiring a resource.

The quarterly quote link uses /pilot#quarterly. It suggests ongoing governance and a quarterly schedule when there are no existing choices. The customer can edit either. Asking for a quote never starts a subscription or grants access to a firewall.

The public pages post only predefined page and action codes to /api/interest. Each type of action counts once per page load. No counter runs on /analyzer, /rule-checker or /compare. The script suppresses counting for browsers signaling DNT or GPC and sends only the site origin as the request referrer. It classifies a small set of search hosts in the browser without sending their names, referrer URLs or queries. Page loads may include bots, staff and repeat visits. Privacy settings and blocked requests can undercount. There is no cross-page identity or attribution. A tool click is not a completed analysis. A search referrer does not prove the visit was unpaid. Use Search Console for actual Google search impressions and clicks.

On the first accepted event the Worker initializes a daily counter and two private reporting views in the existing D1 binding. No public read API is available. There are no customer identifiers in the daily counter. The Worker does not alter the inquiries schema. An analytics outage must not block a quote. Open D1 Studio on the bound database to inspect these views.

```sql
SELECT * FROM acquisition_28d;
SELECT * FROM interest_by_page_28d ORDER BY quote_clicks DESC, search_entries DESC;
SELECT * FROM interest_daily ORDER BY day DESC, page, action LIMIT 100;
```

The rolling period uses UTC today and the preceding 27 dates. The counts_since field shows the first day public counts were available. The same period can include older inbox submissions from before counters went live. Skip launch-day QA traffic when benchmarking. Saved requests come from the actual inbox. Quarterly requests and self-reported search are indicators based on the optional lines in the saved message. Check them against genuine inquiries. Tests, spam and duplicates can appear. A form start means focus in the inquiry form, and an email click cannot confirm delivery.

### Weekly review

1. In Search Console, review indexing and compare non-brand search clicks and impressions by landing page and query. Inspect an important missing page before rewriting it. Keep /pilot for contact, with the primary pricing answer on /firewall-rule-review-service.
2. In D1 compare tool, sample and quote interest by page. If engaged pages rarely generate quote clicks, improve the nearby offer. If many forms start with no genuine inquiries, verify mobile, validation and delivery before adding traffic.
3. Review genuine requests privately. Mark an inquiry qualified only after confirming a buyer, a real scope and a plausible timeline. Confirm the source in the reply if unknown. Count a sale only once the first payment is received. Reconcile by request reference privately, keeping payment records outside this public repository. Closed can mean won or lost.
4. Offer a one-time baseline when a buyer has only one export. For a quarterly quote, separate that initial review from the recurring scope, evidence, delivery dates, per-cycle price and next review date. Agree on each item before work starts. Do not treat a past acceptance as automatic renewal.
