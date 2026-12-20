const MAX_BODY_BYTES = 16 * 1024;
const SITEVERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";
const PRODUCTION_HOSTS = ["firewallriskreview.com", "www.firewallriskreview.com"];
const COMPANY_TYPES = new Set([
  "MSP", "MSSP", "Security consultant", "Internal IT/security team", "Other",
]);
const SERVICES = new Map([
  ["review", "Independent firewall risk review"],
  ["optimization", "Optimization and least privilege"],
  ["audit", "Audit readiness"],
  ["migration", "Migration and policy cleanup"],
  ["governance", "Ongoing firewall governance"],
  ["msp", "MSP/MSSP reviews"],
  ["unsure", "Unsure, seeking advice"],
]);
const RULE_COUNTS = new Map([
  ["1-100", "1–100"], ["101-500", "101–500"], ["501-1000", "501–1,000"],
  ["1001-5000", "1,001–5,000"], ["5001+", "5,001+"], ["unsure", "Unsure"],
]);
const FREQUENCIES = new Map([
  ["once", "One-time"], ["quarterly", "Quarterly"], ["semiannual", "Every six months"],
  ["annual", "Annually"], ["unsure", "Unsure"],
]);
const DISCOVERY_CHOICES = new Map([
  ["google", "Google Search"], ["bing", "Bing"], ["other-search", "Other search engine"],
  ["referral", "Referral"], ["other", "Other"],
]);

class RequestError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

function json(value, status = 200, extraHeaders = {}) {
  return Response.json(value, {
    status,
    headers: {
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "strict-origin-when-cross-origin",
      ...extraHeaders,
    },
  });
}

function error(status, code, message, headers) {
  return json({ ok: false, code, message }, status, headers);
}

function configuredKey(value) {
  if (typeof value !== "string" || value !== value.trim()) return false;
  if (!/^[a-zA-Z0-9_-]{20,512}$/.test(value)) return false;
  if (/replace|placeholder|your[_-]|example|change[_-]?me/i.test(value)) return false;
  // Cloudflare's published dummy keys must never enable the production form.
  if (/^[123]x0+[a-zA-Z]{2}$/.test(value)) return false;
  return true;
}

function hasRequiredConfiguration(env) {
  return typeof env.LEADS_DB?.prepare === "function"
    && configuredKey(env.TURNSTILE_SITE_KEY)
    && configuredKey(env.TURNSTILE_SECRET_KEY);
}

function validEmail(value) {
  if (typeof value !== "string" || value.length > 254 || /[\u0000-\u0020\u007f]/.test(value)) return false;
  const match = value.match(/^([^\s@<>]+)@([a-zA-Z0-9.-]+\.[a-zA-Z]{2,63})$/);
  return Boolean(match && match[1].length <= 64 && !match[2].includes("..")
    && match[2].split(".").every((part) => /^[a-zA-Z0-9](?:[a-zA-Z0-9-]*[a-zA-Z0-9])?$/.test(part)));
}

function contactEmail(env) {
  const email = typeof env.CONTACT_EMAIL === "string" ? env.CONTACT_EMAIL.trim() : "";
  return validEmail(email) && !/[?#]/.test(email) ? email : null;
}

async function configuration(env) {
  let enabled = hasRequiredConfiguration(env);
  if (enabled) {
    try {
      // A bound but unmigrated database must not advertise a working form.
      await env.LEADS_DB.prepare("SELECT reference, created_at, name, email, company, company_type, platform, message, source FROM inquiries LIMIT 0").first();
    } catch {
      enabled = false;
    }
  }
  return {
    formEnabled: enabled,
    contactEmail: contactEmail(env),
    turnstileSiteKey: enabled ? env.TURNSTILE_SITE_KEY : null,
  };
}

async function readJsonBody(request) {
  const declared = request.headers.get("content-length");
  if (declared !== null && (!/^\d+$/.test(declared) || Number(declared) > MAX_BODY_BYTES)) {
    throw new RequestError(413, "body_too_large", "The inquiry is too large. Shorten your message and try again.");
  }
  if (!request.body) throw new RequestError(400, "invalid_body", "Enter your contact details and try again.");
  const reader = request.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_BODY_BYTES) {
        await reader.cancel();
        throw new RequestError(413, "body_too_large", "The inquiry is too large. Shorten your message and try again.");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  try {
    const data = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
    if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error("Invalid object");
    return data;
  } catch {
    throw new RequestError(400, "invalid_body", "The form could not be read. Refresh the page and try again.");
  }
}

function textField(data, key, max, required = false) {
  if (data[key] === undefined && !required) return "";
  if (typeof data[key] !== "string") {
    throw new RequestError(400, "invalid_fields", "Check your contact details and try again.");
  }
  const value = data[key].trim();
  if (value.length > max || (required && !value) || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value)) {
    throw new RequestError(400, "invalid_fields", "Check your contact details and message length, then try again.");
  }
  return value;
}

// Keep the original inbox schema and preserve notes from older form clients.
function inquiryMessage(data) {
  const { services = [], ruleCount = "", frequency = "", discovery = "" } = data;
  if (!Array.isArray(services) || services.length > SERVICES.size
    || services.some((key) => !SERVICES.has(key)) || new Set(services).size !== services.length
    || (services.includes("unsure") && services.length !== 1)
    || (ruleCount !== "" && !RULE_COUNTS.has(ruleCount))
    || (frequency !== "" && !FREQUENCIES.has(frequency))
    || (discovery !== "" && !DISCOVERY_CHOICES.has(discovery))) {
    throw new RequestError(400, "invalid_fields", "Check your selections and try again.");
  }
  const details = [];
  if (services.length) details.push("Services — " + services.map((key) => SERVICES.get(key)).join(", "));
  if (ruleCount) details.push("Estimated rules — " + RULE_COUNTS.get(ruleCount));
  if (frequency) details.push("Preferred frequency — " + FREQUENCIES.get(frequency));
  if (discovery) details.push("How you found us — " + DISCOVERY_CHOICES.get(discovery));
  const notes = textField(data, "message", 2000);
  if (!details.length) return notes;
  const message = details.join("\n") + (notes ? "\n\nNotes\n" + notes : "");
  if (message.length > 2000) {
    throw new RequestError(400, "invalid_fields", "Shorten your notes and try again.");
  }
  return message;
}

function validateFields(data) {
  if (textField(data, "website", 500)) {
    throw new RequestError(400, "invalid_fields", "The inquiry could not be accepted. Refresh the page and try again.");
  }
  const fields = {
    name: textField(data, "name", 100, true),
    email: textField(data, "email", 254, true),
    company: textField(data, "company", 160),
    companyType: textField(data, "companyType", 60, true),
    platform: textField(data, "platform", 120),
    message: inquiryMessage(data),
    turnstileToken: textField(data, "turnstileToken", 2048, true),
  };
  if (!validEmail(fields.email) || !COMPANY_TYPES.has(fields.companyType)) {
    throw new RequestError(400, "invalid_fields", "Enter a valid email address and select your company type.");
  }
  return fields;
}

async function verifyTurnstile(token, hostname, env) {
  let response;
  let result;
  try {
    response = await fetch(SITEVERIFY_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ secret: env.TURNSTILE_SECRET_KEY, response: token }),
      signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) throw new Error("Verification unavailable");
    result = await response.json();
  } catch {
    throw new RequestError(503, "verification_unavailable", "Verification is temporarily unavailable. Refresh the page and try again.");
  }
  if (result?.success !== true || result.hostname !== hostname || result.action !== "pilot_inquiry") {
    throw new RequestError(400, "verification_failed", "Verification expired or failed. Complete the check and try again.");
  }
}

async function submitInquiry(request, url, env) {
  if (request.method !== "POST") {
    return error(405, "method_not_allowed", "Use the inquiry form to send a request.", { Allow: "POST" });
  }
  if (request.headers.get("origin") !== url.origin || request.headers.get("sec-fetch-site") === "cross-site") {
    return error(403, "origin_not_allowed", "Submit your inquiry from the Firewall Risk Review website.");
  }
  if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
    return error(415, "unsupported_content_type", "Submit your inquiry using the website form.");
  }
  if (!hasRequiredConfiguration(env)) {
    return error(503, "form_unavailable", "The inquiry form is temporarily unavailable. You can still view the sample report.");
  }
  try {
    const fields = validateFields(await readJsonBody(request));
    await verifyTurnstile(fields.turnstileToken, url.hostname, env);
    const reference = crypto.randomUUID();
    const createdAt = new Date().toISOString();
    let saved;
    try {
      saved = await env.LEADS_DB.prepare(
        "INSERT INTO inquiries (reference, created_at, name, email, company, company_type, platform, message, source) "
        + "VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
      ).bind(reference, createdAt, fields.name, fields.email, fields.company,
        fields.companyType, fields.platform, fields.message, "website").run();
    } catch {
      throw new RequestError(503, "storage_unavailable", "We could not confirm your inquiry was saved. Try again shortly.");
    }
    if (saved?.success !== true || saved.meta?.changes !== 1) {
      throw new RequestError(503, "storage_unavailable", "We could not confirm your inquiry was saved. Try again shortly.");
    }
    return json({ ok: true, reference }, 201);
  } catch (cause) {
    if (cause instanceof RequestError) return error(cause.status, cause.code, cause.message);
    // Do not log form contents, tokens, IPs, or upstream error responses.
    return error(500, "request_failed", "The inquiry could not be completed. Refresh the page and try again.");
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname.startsWith("/api/")) {
      // Never activate intake on the default Pages domain or a preview branch.
      const pagesHost = url.hostname === "firewallriskreview.pages.dev"
        || url.hostname.endsWith(".firewallriskreview.pages.dev");
      if (pagesHost && request.method === "GET" && url.pathname === "/api/config") {
        return json({ formEnabled: false, contactEmail: null, turnstileSiteKey: null });
      }
      if (url.protocol !== "https:" || !PRODUCTION_HOSTS.includes(url.hostname)) {
        return error(403, "host_not_allowed", "Use the Firewall Risk Review website to submit inquiries.");
      }
      if (url.pathname === "/api/config") {
        if (request.method !== "GET") return error(405, "method_not_allowed", "Method not allowed.", { Allow: "GET" });
        return json(await configuration(env));
      }
      if (url.pathname === "/api/inquiries") return submitInquiry(request, url, env);
      return error(404, "not_found", "This endpoint does not exist.");
    }
    if (env.ASSETS?.fetch) return env.ASSETS.fetch(request);
    return new Response("Not found", { status: 404, headers: { "X-Content-Type-Options": "nosniff" } });
  },
};
