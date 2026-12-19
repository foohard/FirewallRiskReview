"use strict";

(() => {
  const year = new Date().getFullYear();
  document.querySelectorAll("[data-year]").forEach((element) => { element.textContent = String(year); });

  const form = document.getElementById("inquiry-form");
  if (!form) return;

  const fields = document.getElementById("inquiry-fields");
  const button = document.getElementById("submit-inquiry");
  const availability = document.getElementById("availability-status");
  const status = document.getElementById("submission-status");
  const verification = document.getElementById("verification");
  const heading = document.getElementById("request-title");
  const fallback = document.getElementById("sample-fallback");
  const contact = document.getElementById("contact-fallback");
  let config = null;
  let widgetId = null;
  let verificationToken = "";
  let pending = false;

  function showStatus(message, variant = "") {
    status.textContent = message;
    status.className = `form-status ${variant}`.trim();
    status.hidden = false;
  }

  function showUnavailable(message) {
    fields.disabled = true;
    form.hidden = true;
    heading.textContent = contact.hidden ? "Review the sample package" : "Ask about a pilot";
    fallback.hidden = false;
    availability.textContent = message;
    availability.hidden = !message;
  }

  function setToken(token) {
    verificationToken = typeof token === "string" ? token : "";
    button.disabled = pending || Boolean(config?.turnstileSiteKey && !verificationToken);
  }

  function resetVerification() {
    if (widgetId !== null && window.turnstile) {
      setToken("");
      window.turnstile.reset(widgetId);
    }
  }

  async function loadVerification(siteKey) {
    await new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
      script.async = true;
      script.defer = true;
      const timer = window.setTimeout(() => reject(new Error("Verification timed out")), 15000);
      script.onload = () => { window.clearTimeout(timer); resolve(); };
      script.onerror = () => { window.clearTimeout(timer); reject(new Error("Verification unavailable")); };
      document.head.append(script);
    });
    if (!window.turnstile) throw new Error("Verification unavailable");
    widgetId = window.turnstile.render(verification, {
      sitekey: siteKey,
      action: "pilot_inquiry",
      theme: "dark",
      size: verification.clientWidth < 300 ? "compact" : "flexible",
      callback: (token) => { setToken(token); if (status.dataset.verificationError) { status.hidden = true; delete status.dataset.verificationError; } },
      "expired-callback": () => setToken(""),
      "timeout-callback": () => setToken(""),
      "error-callback": () => {
        setToken("");
        status.dataset.verificationError = "true";
        showStatus("Verification could not finish. Reload this page and try again.", "error");
      }
    });
  }

  async function initialise() {
    try {
      const response = await fetch("/api/config", {
        headers: { Accept: "application/json" },
        credentials: "same-origin",
        cache: "no-store",
        signal: AbortSignal.timeout(12000)
      });
      if (!response.ok) throw new Error("Configuration unavailable");
      config = await response.json();
      if (!config || typeof config !== "object") throw new Error("Invalid configuration");

      if (typeof config.contactEmail === "string" && /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(config.contactEmail)) {
        const link = document.getElementById("contact-email");
        link.href = `mailto:${encodeURIComponent(config.contactEmail).replace("%40", "@")}?subject=Firewall%20review%20pilot%20inquiry`;
        link.textContent = config.contactEmail;
        contact.hidden = false;
      }

      if (config.formEnabled !== true || typeof config.turnstileSiteKey !== "string" || !config.turnstileSiteKey) {
        showUnavailable(contact.hidden ? "Online inquiries are temporarily unavailable. Both samples are available now." : "");
        return;
      }

      heading.textContent = "Ask about a pilot";
      fallback.hidden = true;
      availability.textContent = "Loading the verification check…";
      availability.hidden = false;
      button.disabled = true;
      form.hidden = false;
      await loadVerification(config.turnstileSiteKey);

      fields.disabled = false;
      availability.hidden = true;
      button.disabled = Boolean(config.turnstileSiteKey && !verificationToken);
    } catch {
      showUnavailable("We could not load the inquiry form. Refresh to try again.");
    }
  }

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (pending || fields.disabled || config?.formEnabled !== true) return;
    if (!form.reportValidity()) return;

    const values = new FormData(form);
    const payload = {
      name: String(values.get("name") || "").trim(),
      email: String(values.get("email") || "").trim(),
      company: String(values.get("company") || "").trim(),
      companyType: String(values.get("company_type") || ""),
      platform: String(values.get("platform") || "").trim(),
      message: String(values.get("message") || "").trim(),
      website: String(values.get("website") || ""),
      turnstileToken: verificationToken
    };

    if (!payload.name) {
      showStatus("Add your name before sending the inquiry.", "error");
      status.focus();
      return;
    }
    if (config.turnstileSiteKey && !verificationToken) {
      showStatus("Complete the verification check before sending your inquiry.", "error");
      status.focus();
      return;
    }

    pending = true;
    fields.disabled = true;
    button.disabled = true;
    form.setAttribute("aria-busy", "true");
    showStatus("Sending your inquiry…");

    try {
      const response = await fetch("/api/inquiries", {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        credentials: "same-origin",
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(25000)
      });
      const result = await response.json().catch(() => null);
      if (!response.ok || result?.ok !== true || typeof result.reference !== "string" || !result.reference) {
        if (response.status === 429) throw new Error("Too many attempts were received. Wait a few minutes before trying again.");
        if (response.status === 400 || response.status === 422) throw new Error("Check the form entries and complete a fresh verification check, then try again.");
        throw new Error("We could not confirm receipt of your inquiry. Try again in a few minutes.");
      }

      form.hidden = true;
      form.reset();
      heading.textContent = "Inquiry received";
      showStatus(`We’ll follow up at the email address you provided. Your reference is ${result.reference.slice(0, 120)}.`, "success");
      status.focus();
    } catch (error) {
      fields.disabled = false;
      const message = error?.name === "TimeoutError" || error?.name === "AbortError"
        ? "The confirmation took too long. We could not confirm receipt. Try again in a few minutes."
        : error instanceof TypeError
          ? "The connection was interrupted. Check your connection and try again."
          : error.message;
      showStatus(message, "error");
      resetVerification();
      status.focus();
    } finally {
      pending = false;
      form.removeAttribute("aria-busy");
      button.disabled = Boolean(config?.turnstileSiteKey && !verificationToken);
    }
  });

  initialise();
})();
