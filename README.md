# Firewall Risk Review

Cloudflare Pages serves the repository root. The production branch is `main`. No build command or third-party form provider is needed. The legacy upload directory redirects to the homepage.

- The homepage links directly to the sample PDF and CSV. Both use fictional data.
- The offer links to `/pilot`, a separate page for understanding interest in the pilot. A page view or download does not establish purchase intent.
- Pages runs `_worker.js` only on `/api/*`. Static downloads stay independent of the inquiry service.

## Contact options

Set the production variable `CONTACT_EMAIL` to a monitored address that may be published. This enables direct email even when the database form is disabled. The site never sends mail automatically.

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

1. Open the homepage, PDF, CSV, pilot page and privacy notice on the deployed domain. Check that `/api/config` only exposes public settings.
2. After activation, submit an authorized test with synthetic contact data and make sure the returned reference exists in D1. Remove that test record before counting inquiries.
3. Review submissions privately in the D1 console. This site does not send email notifications. Record the outcome in `status` as new, contacted, qualified or closed.

```sql
SELECT created_at, reference, company_type, status
FROM inquiries ORDER BY created_at DESC LIMIT 50;
```
