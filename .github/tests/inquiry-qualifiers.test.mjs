import test from "node:test";
import assert from "node:assert/strict";
import worker from "../../_worker.js";

const origin = "https://firewallriskreview.com";

function intake(t) {
  const records = [];
  const verify = t.mock.method(globalThis, "fetch", async () =>
    Response.json({ success: true, hostname: "firewallriskreview.com", action: "pilot_inquiry" }));
  const env = {
    TURNSTILE_SITE_KEY: "0x4AAAAAAAfakeunitSiteKey12345",
    TURNSTILE_SECRET_KEY: "0x4AAAAAAAfakeunitSecretKey12345",
    LEADS_DB: {
      prepare(sql) {
        assert.match(sql, /^INSERT INTO inquiries/);
        return { bind(...values) { return { async run() {
          records.push(values);
          return { success: true, meta: { changes: 1 } };
        } }; } };
      },
    },
  };
  function send(fields) {
    return worker.fetch(new Request(origin + "/api/inquiries", {
      method: "POST",
      headers: { Origin: origin, "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "Example Engineer", email: "engineer@example.net", companyType: "MSP",
        turnstileToken: "synthetic-browser-token", ...fields,
      }),
    }), env);
  }
  return { send, records, verify };
}

test("all six services and full-length form notes fit in the existing private message column", async (t) => {
  const { send, records } = intake(t);
  const message = "x".repeat(1500);
  const response = await send({
    services: ["review", "optimization", "audit", "migration", "governance", "msp"],
    ruleCount: "1001-5000", frequency: "semiannual", discovery: "other-search", message,
  });
  assert.equal(response.status, 201);
  const [row] = records;
  assert.equal(row.length, 9);
  assert.equal(row[7], [
    "Services — Independent firewall risk review, Optimization and least privilege, Audit readiness, Migration and policy cleanup, Ongoing firewall governance, MSP/MSSP reviews",
    "Estimated rules — 1,001–5,000", "Preferred frequency — Every six months",
    "How you found us — Other search engine", "", "Notes", message,
  ].join("\n"));
  assert.ok(row[7].length <= 2000);
  assert.deepEqual(await response.json(), { ok: true, reference: row[0] });
});

test("blank selections retain legacy notes and individual choices are optional", async (t) => {
  const { send, records } = intake(t);
  const message = "x".repeat(2000);
  for (const [fields, expected] of [
    [{ message }, message], [{ services: [], ruleCount: "", frequency: "", discovery: "", message }, message],
    [{ services: ["unsure"] }, "Services — Unsure, seeking advice"],
    [{ ruleCount: "5001+" }, "Estimated rules — 5,001+"],
    [{ frequency: "quarterly" }, "Preferred frequency — Quarterly"],
  ]) {
    assert.equal((await send(fields)).status, 201);
    assert.equal(records.at(-1)[7], expected);
  }
});

test("voluntary discovery answers appear in the private message and leave the website source intact", async (t) => {
  const { send, records } = intake(t);
  for (const [discovery, label] of [
    ["google", "Google Search"], ["bing", "Bing"], ["other-search", "Other search engine"],
    ["referral", "Referral"], ["other", "Other"],
  ]) {
    const response = await send({ discovery });
    assert.equal(response.status, 201);
    const row = records.at(-1);
    assert.equal(row[7], "How you found us — " + label);
    assert.equal(row[8], "website");
    assert.deepEqual(await response.json(), { ok: true, reference: row[0] });
  }
});

test("invalid selections and oversized combined messages are rejected before verification or storage", async (t) => {
  const { send, records, verify } = intake(t);
  for (const fields of [
    { services: "review" }, { services: null }, { services: ["unknown"] }, { services: ["__proto__"] },
    { services: [["review"]] }, { services: ["review", "review"] }, { services: ["review", "unsure"] },
    { ruleCount: 100 }, { ruleCount: ["101-500"] }, { ruleCount: "0-100" }, { ruleCount: null },
    { frequency: false }, { frequency: "monthly" }, { frequency: {} }, { frequency: "quarterly " },
    { discovery: "https://example.org/?q=private" }, { discovery: "__proto__" }, { discovery: "google " },
    { discovery: 0 }, { discovery: null }, { discovery: ["bing"] }, { discovery: {} }, { discovery: true },
    { discovery: "referral", message: "x".repeat(2000) },
    { services: ["audit"], message: "x".repeat(2000) },
  ]) {
    const response = await send(fields);
    assert.equal(response.status, 400, JSON.stringify(fields));
    assert.equal((await response.json()).code, "invalid_fields");
  }
  assert.equal(verify.mock.callCount(), 0);
  assert.equal(records.length, 0);
});
