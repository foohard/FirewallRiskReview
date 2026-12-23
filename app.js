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
  const services = Array.from(document.querySelectorAll('input[name="services"]'));
  const requestedService = new Map([
    ["#review", "review"],
    ["#governance", "governance"],
    ["#quarterly", "governance"],
    ["#msp", "msp"]
  ]).get(window.location.hash);

  // Preserve restored choices when someone returns to the form.
  if (requestedService && !services.some(choice => choice.checked)) {
    const preset = services.find(choice => choice.value === requestedService);
    if (preset) {
      preset.checked = true;
      const frequency = document.getElementById("frequency");
      if (window.location.hash === "#quarterly" && !frequency.value) {
        frequency.value = "quarterly";
      }
    }
  }
  const schedule = document.getElementById("frequency");
  const picker = document.getElementById("service-picker");
  const summary = document.getElementById("service-summary");
  function updateServiceLabel() {
    const chosen = services.filter(service => service.checked);
    const label = chosen.length === 1 ? chosen[0].labels?.[0]?.textContent.trim() : "";
    const quarterly = chosen.length === 1 && chosen[0].value === "governance" && schedule.value === "quarterly";
    summary.textContent = quarterly ? "Quarterly firewall review · Edit" : label ? label + " · Edit"
      : chosen.length ? chosen.length + " services selected · Edit" : "Choose a service (optional)";
  }
  schedule.addEventListener("change", updateServiceLabel);
  picker.open = !services.some(choice => choice.checked);
  updateServiceLabel();
  for (const choice of services) {
    choice.addEventListener("change", () => {
      if (!choice.checked) { updateServiceLabel(); return; }
      for (const other of services) {
        if (choice !== other && (choice.value === "unsure" || other.value === "unsure")) {
          other.checked = false;
        }
      }
      updateServiceLabel();
    });
  }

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
    heading.textContent = contact.hidden ? "What your report will look like" : "Tell us about your firewall";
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
        showStatus("We couldn’t verify your request. Reload this page and try again.", "error");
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
        link.href = `mailto:${encodeURIComponent(config.contactEmail).replace("%40", "@")}?subject=Firewall%20risk%20review%20request`;
        link.textContent = config.contactEmail;
        contact.hidden = false;
      }

      if (config.formEnabled !== true || typeof config.turnstileSiteKey !== "string" || !config.turnstileSiteKey) {
        showUnavailable(contact.hidden ? "Our form is temporarily unavailable. You can still view the sample report and tracker." : "");
        return;
      }

      heading.textContent = "Get a quote by email";
      fallback.hidden = true;
      availability.textContent = "We’re getting the form ready…";
      availability.hidden = false;
      button.disabled = true;
      form.hidden = false;
      await loadVerification(config.turnstileSiteKey);

      fields.disabled = false;
      availability.hidden = true;
      button.disabled = Boolean(config.turnstileSiteKey && !verificationToken);
    } catch {
      showUnavailable("We couldn’t load the form. Refresh the page to try again.");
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
      services: values.getAll("services"),
      ruleCount: String(values.get("ruleCount") || ""),
      frequency: String(values.get("frequency") || ""),
      message: String(values.get("message") || "").trim(),
      website: String(values.get("website") || ""),
      turnstileToken: verificationToken
    };
    const discovery = values.get("discovery");
    if (discovery) payload.discovery = discovery;

    if (!payload.name) {
      showStatus("We need your name to respond to your request.", "error");
      status.focus();
      return;
    }
    if (config.turnstileSiteKey && !verificationToken) {
      showStatus("Complete the verification check before sending your request.", "error");
      status.focus();
      return;
    }

    pending = true;
    fields.disabled = true;
    button.disabled = true;
    form.setAttribute("aria-busy", "true");
    showStatus("Sending your request…");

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
        if (response.status === 429) throw new Error("We’ve received several attempts. Wait a few minutes and try again.");
        if (response.status === 400 || response.status === 422) throw new Error("Check your details and complete the verification again.");
        throw new Error("We could not confirm that we received your request. Try again in a few minutes.");
      }

      form.hidden = true;
      form.reset();
      heading.textContent = "Thank you. We received your request.";
      showStatus(`We’ll email you to discuss your review. Your reference number is ${result.reference.slice(0, 120)}.`, "success");
      status.focus();
    } catch (error) {
      fields.disabled = false;
      const message = error?.name === "TimeoutError" || error?.name === "AbortError"
        ? "We could not confirm that we received your request in time. Try again in a few minutes."
        : error instanceof TypeError
          ? "We lost the connection. Check your internet connection and try again."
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
