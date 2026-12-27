import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const Core = require("../core.js");
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (name) => readFileSync(join(root, name), "utf8");
// Synthetic checksum fixture for format tests only; it is not a real license.
const FORMAT_VALID_KEY = "FF-PRO-ABCD-1234-EFGH-5674";

test("support config is placeholder-only with no payment destination", () => {
  assert.deepEqual({ ...Core.SUPPORT_CONFIG }, {
    sponsorUrl: null,
    cryptoCheckoutUrl: null,
    cryptoWalletAddress: null,
    paymentProvider: null,
    licenseVerifierConfigured: false,
  });
});

test("feature flags keep current and advanced features free", () => {
  const entitlement = Core.sanitizeEntitlementState(null);
  assert.equal(entitlement.plan, "free");
  for (const feature of ["timer", "tasks", "statistics", "history7Day", "exportImport", "wakeLock"]) {
    assert.equal(Core.hasFeature(entitlement, feature), true, feature);
    assert.equal(Core.FEATURE_FLAGS[feature].tier, "free");
    assert.equal(Core.FEATURE_FLAGS[feature].available, true);
  }
  for (const feature of ["advancedReports", "focusProfiles", "extendedInsights", "ambientSound", "dailyGoal"]) {
    assert.equal(Core.hasFeature(entitlement, feature), true, feature);
    assert.equal(Core.FEATURE_FLAGS[feature].tier, "free");
    assert.equal(Core.FEATURE_FLAGS[feature].available, true);
  }
  assert.equal(Core.hasFeature(entitlement, "unknownFeature"), false);
});

test("stored Pro claims are downgraded without a configured verifier", () => {
  for (const hostile of [
    { plan: "pro", status: "active", verified: true },
    { plan: "pro", status: "active", verified: false },
    { plan: "pro" },
    { status: "active" },
    "pro",
    null,
  ]) {
    const entitlement = Core.sanitizeEntitlementState(hostile);
    assert.equal(entitlement.plan, "free");
    assert.equal(entitlement.verified, false);
    assert.equal(entitlement.features.advancedReports, true); // free for everyone, no entitlement needed
  }
});

test("license format validation normalizes and checks checksum", () => {
  assert.deepEqual(Core.validateLicenseKeyFormat(""), { valid: false, code: "empty", normalized: "" });
  assert.equal(Core.validateLicenseKeyFormat("not-a-key").code, "invalid_format");
  assert.equal(Core.validateLicenseKeyFormat("FF-PRO-ABCD-1234-EFGH-5675").code, "invalid_checksum");
  const lower = Core.validateLicenseKeyFormat(`  ${FORMAT_VALID_KEY.toLowerCase()}  `);
  assert.equal(lower.valid, true);
  assert.equal(lower.normalized, FORMAT_VALID_KEY);
  assert.equal(Core.normalizeLicenseKey("ff pro_abcd"), "FF-PRO-ABCD");
});

test("activation attempt never grants Pro or stores the key in state", () => {
  const result = Core.attemptLicenseActivation(FORMAT_VALID_KEY, Core.SUPPORT_CONFIG, 123456789);
  assert.equal(result.ok, false);
  assert.equal(result.code, "verifier_not_configured");
  assert.equal(result.entitlement.plan, "free");
  assert.equal(result.entitlement.status, "format_valid_unverified");
  assert.equal(result.entitlement.updatedAt, 123456789);
  assert.doesNotMatch(JSON.stringify(result), /ABCD|5674/);

  const invalid = Core.attemptLicenseActivation("FF-PRO-XXXX", Core.SUPPORT_CONFIG, 123456789);
  assert.equal(invalid.code, "invalid_format");
  assert.equal(invalid.entitlement.plan, "free");
});

test("Pro & Support UI is clear, reachable, and points support to the coffee icon", () => {
  const html = read("index.html");
  const app = read("app.js");
  for (const id of ["pro-support-section", "plan-badge",
    "license-form", "license-key-input", "license-activate", "license-status", "license-reset",
    "footer-pro-support"]) {
    assert.match(html, new RegExp(`id="${id}"`), `missing #${id}`);
  }
  assert.match(html, /data-menu-action="pro-support-section"/);
  assert.doesNotMatch(html, /sponsor-placeholder|crypto-placeholder|Sponsor link — not configured yet/);
  assert.match(html, /coffee icon/);
  assert.match(html, /arj-donate\.pages\.dev/);
  assert.match(html, /not configured yet/);
  assert.match(html, /does\s+not grant Pro, charge you, or send the key anywhere/);
  assert.match(html, /Do not send money or crypto to/);
  assert.match(html, /Included free/);
  assert.match(html, /Now included free/);
  assert.match(app, /attemptLicenseActivation/);
  assert.match(app, /renderProSupport/);
  assert.doesNotMatch(app, /setJSON\(KEYS\.entitlement,[^)]*license/i);
});

test("no wallet address, checkout link, or non-A.R.J credit is published", () => {
  const published = ["index.html", "app.js", "core.js", "guide.js", "README.md", "GUIDE.md"]
    .map(read).join("\n");
  assert.doesNotMatch(published, /\bbc1[ac-hj-np-z02-9]{25,}\b/i);
  assert.doesNotMatch(published, /\b0x[a-fA-F0-9]{40}\b/);
  assert.doesNotMatch(published, /\b[13][a-km-zA-HJ-NP-Z1-9]{25,34}\b/);
  // The one approved A.R.J donate page (coffee icon) is allowed; every
  // other checkout/sponsor/donate/payment href stays forbidden.
  assert.doesNotMatch(
    published.replaceAll('href="https://arj-donate.pages.dev"', ""),
    /href="[^"]*(checkout|sponsor|donate|paypal|stripe)/i);
  assert.match(published, /A\.R\.J/);
  assert.doesNotMatch(published, /ARJO|[\u0600-\u06FF]/);
});

test("README and guides explain free plan, donate page, and license limits", () => {
  for (const text of [read("README.md"), read("GUIDE.md"), read("guide.js")]) {
    assert.match(text, /Pro (&|and) Support/);
    assert.match(text, /not configured yet/);
    assert.match(text, /arj-donate\.pages\.dev/);
    assert.match(text, /license verifier/);
    assert.match(text, /not locked behind Pro/);
  }
  assert.match(read("sw.js"), /focusforge-v16/);
});
