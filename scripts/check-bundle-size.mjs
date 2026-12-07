#!/usr/bin/env node
/**
 * Bundle-size budget enforcement.
 *
 * Runs after `npm run build` (via `npm run size`) and fails the
 * release if any of the published bundles exceeds its budget. The
 * budgets are gzipped-byte counts — what actually goes over the
 * wire when a CDN serves the file.
 *
 * Why this matters: an SDK that crept to 100 KB silently would be a
 * conversion-rate-killer for every customer's site. Locking in a
 * budget at release time is what Stripe / Mixpanel do too.
 *
 * Budgets are intentionally generous on the first release of each
 * subpackage; tighten later as we see the real shape.
 */

import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

const distDir = path.resolve(new URL(".", import.meta.url).pathname, "../dist");

// Budgets target the gzipped wire size. The React / Vue subpackages
// re-bundle the core (splitting: false in tsup.config.ts — keeps the
// publish artefact dependency-free and tree-shake-friendly for
// bundlers). Consumers only pay for ONE entry point, never both.
//
// For comparison (single-pillar SDKs):
//   Mixpanel-browser:   55 KB gz (analytics only)
//   Segment analytics.js: 30 KB gz (analytics only)
//   PostHog-js:         40 KB gz (analytics only)
//   Sentry browser:     30 KB gz (errors only)
//   RevenueCat web:     ~18 KB gz (revenue only)
//
// Crossdeck at ~30 KB ships all three (analytics + revenue + errors)
// in one bundle — competitive with single-pillar SDKs.
// Budgets raised for v1.1.0 (May 2026): the durable last-known-good
// entitlement cache + staleness signal add device-storage
// persistence, boot hydration, and refresh-failure tracking —
// ~0.8 KB gzipped of real code. core ESM 32 → 33 KB, core CJS
// 33 → 34 KB (CJS also carries CommonJS boilerplate the ESM build
// avoids), react / vue ESM 32 → 33 KB. The UMD build holds at 18 KB.
// Still well under the single-pillar competitive ceiling — Sentry
// 30 KB (errors-only), Mixpanel 55 KB (analytics-only), PostHog
// 40 KB (analytics-only) — for one bundle that ships all three
// pillars.
//
// Budgets raised again May 2026 — Batch B audit fix (PR #390): the
// queue's pendingBatch slot, persistAll(), isPermanent4xx() helper,
// onPermanentFailure callback, and the loud `console.error` +
// `sdk.flush_permanent_failure` debug signal add ~1.5 KB gzipped of
// non-removable bank-grade durability code. Pre-fix the queue lost
// the in-flight batch on a hard-crash mid-flight AND retried 4xx
// errors forever with the same Idempotency-Key. Costs +2 KB across
// the bundles; still under every single-pillar competitor's ceiling.
// core ESM 33 → 35 KB, core CJS 34 → 36 KB, react / vue ESM 33 → 35
// KB, UMD 18 → 19 KB.
//
// Budgets raised again v1.4.0 (May 2026) — Phase 1.3 of bank-grade
// reconciliation: the per-user entitlement-cache isolation needs a
// sync SHA-256 over developerUserId so storage keys are physically
// separated per user (`crossdeck:entitlements:<sha256>`). Pure-JS
// SHA-256 (~80 LOC + K constants) adds ~2 KB gzipped — the explicit
// tradeoff for keeping setFromList/clear/hydrate sync (no
// SubtleCrypto async cascade through identify()/getEntitlements()/
// useEntitlement) AND working on RN/Hermes without a polyfill dep.
// Still well under every single-pillar competitor's ceiling.
// core ESM 35 → 38 KB, core CJS 36 → 39 KB, react / vue ESM 35 → 38
// KB, UMD 19 → 21 KB.
//
// Budgets nudged again v1.4.0 (May 2026) — Phase 2.2.a + 3.5 added
// idempotency-key derivation (~0.4 KB) + purchase.completed funnel
// emission (~0.1 KB) on the syncPurchases path. Cumulative pushed
// core ESM to ~38.05 KB; raise to 39 KB across the ESM bundles to
// stay one safety-margin KB above current size.
//
// Budgets nudged again v1.4.0 (May 2026) — Phase 6.2 SDK error-
// codes catalogue backfill added 15 backend-emitted code entries
// per SDK (description + resolution + retryable flag each) so
// getErrorCode() returns Stripe-style remediation for every wire
// code instead of `undefined`. ~1 KB gzipped. Raise core ESM
// 39 → 41, core CJS 40 → 42, react/vue ESM 39 → 41, UMD 21 → 23.
// Still well below every single-pillar competitor's ceiling.
//
// Budgets nudged again v1.5.0 (May 2026) — CrossdeckContracts
// public API + bundled-contracts snapshot. The SDK now ships every
// bank-grade contract that applies to it as a typed, queryable
// dataset (CrossdeckContracts.all/byId/byPillar/withStatus/
// findByTestName + reportContractFailure helper). The JSON payload
// of 7 contracts alone is ~13 KB raw / ~3 KB gzipped; query helpers
// + types add a fraction of a KB. Trade-off accepted: shipping the
// contract registry inside every release is what makes
// "drift between SDK code and the contracts it claims" structurally
// impossible — same atomic-versioning logic Stripe uses for its
// API surface. Raise core ESM 41 → 45, core CJS 42 → 45, react/vue
// ESM 41 → 45, UMD 23 → 26. Still well below every single-pillar
// competitor's ceiling (Mixpanel 55, Sentry 30 errors-only, PostHog
// 40 analytics-only) for a one-bundle, three-pillar SDK that now
// also ships its own verification dataset.
//
// Budgets nudged again v1.5.1 (May 2026) — runtime contract verifier
// layer. The SDK now self-tests its own structural contracts at
// runtime: per-user cache isolation, idempotency-key determinism,
// error-envelope shape, flush-interval parity, super-property merge
// precedence. Verifiers run on every relevant SDK operation
// (identify / syncPurchases / track / error parse), emit PASS lines
// to the developer's console when logVerifierResults is true, and
// fire reportContractFailure to the reliability channel on FAIL.
// Three new CrossdeckOptions flags (verifyContractsAtBoot,
// logVerifierResults, disableContractAssertions). ~6 KB gzipped of
// real code — the framework (VerifierReporter, dispatchers,
// observation types) is ~2 KB; the five verifier implementations
// + their evidence strings are ~4 KB.
//
// Trade-off accepted: shipping runtime self-verification inside
// every release is the structural difference between "we have CI
// tests for these contracts" and "every install in the field tests
// these contracts as it operates and reports failures to us". The
// platform-hardening signal is the moat; the bundle bytes are the
// rent.
//
// Raise core ESM 45 → 55, core CJS 45 → 55, react/vue ESM 45 → 55,
// UMD 26 → 32. Still under every named competitor's ceiling for a
// one-bundle, three-pillar SDK that ships its own verification
// dataset AND self-verifies at runtime.
//
// Budgets nudged v1.6.0 (May 2026) — two autocapture fidelity fixes.
// Session continuity across full-page navigations (persist + resume the
// session through page loads, rolling 30-min inactivity window,
// markActivity on every tracked event) + click-autocapture label
// resolution (boundary-aware text extraction, container/heading-aware
// resolver that stops mashing nested controls into one label). ~1 KB
// gzipped of real code: core ESM landed at 55.7, core CJS at 56.2 — over
// the old 55 ceiling. Raise core ESM + CJS 55 → 58 for a ~2 KB margin.
// react/vue ESM (48.6 / 48.4) and UMD (31.4) stay comfortably under and
// are left unchanged.
//
// Budget nudged again (May 2026) — the per-(contract×SDK) runtimeVerified
// flag + a 7th runtime verifier (sdk-error-codes-catalogue: a frozen list
// of the 15 backend wire codes it asserts the catalogue covers). ~0.4 KB
// gzipped of real verification code. UMD min landed at 32.32 over the old
// 32 ceiling; raise UMD 32 → 33 for margin. core ESM (56.5) / CJS (57.0) /
// react (51.5) / vue (51.2) all stay under their ceilings, unchanged. This
// is the moat paying rent again: another contract the SDK now tests live.
//
// Budgets nudged v1.7.0 (Jun 2026) — Event Envelope v1 conformance. Every
// event now carries the batch-level envelopeVersion, a per-session monotonic
// seq (co-sampled with the occurrence timestamp at track() time), and the
// standardized top-level context object — including Web's browser/
// browserVersion detection (UA-Client-Hints with a userAgent fallback). The
// SDK now speaks the same server-owned wire contract as Swift / Node / RN, so
// a delayed-flush batch of multiple sessions can no longer collapse onto one
// timeline instant. ~0.5 KB gzipped of real code: core ESM landed at 57.78,
// core CJS at 58.26 — CJS over the old 58 ceiling. Raise core ESM + CJS
// 58 → 60 for a ~2 KB margin. react/vue ESM (52.7 / 52.5) and UMD (32.8) stay
// comfortably under and are left unchanged.
//
// Budgets nudged v1.8.0 (Jun 2026) — PARK on version-rejection. A third event-
// queue outcome (HTTP 426 / sdk_version_unsupported): hold the events, hush,
// signal once, backfill on upgrade. ~0.5 KB gzipped of real code (the PARK
// branch + onParked + the catalogue entry + minVersion/surface on the error).
// core ESM/CJS (58.8 / 59.3) and react/vue (53.7 / 53.5) stay under their
// ceilings; UMD landed at 33.5 over the old 33. Raise UMD 33 → 35 for margin.
//
// Budgets nudged v1.10.x (Jul 2026) — campaign-arrival connect (the HubSpot
// identity bridge, ~0.4 KB) + exception-safe unload handlers (iabjs teardown
// defense, ~0.2 KB). core CJS landed at 60.08 over the old 60 ceiling, core ESM
// at 59.60 right against it. Raise core ESM + CJS 60 → 62 for a ~2 KB margin.
// react/vue (54.5 / 54.3) and UMD stay under and are left unchanged.
//
// Budgets nudged v1.13.0 (Jul 2026) — Crossdeck Trust, the human-proof panel
// native to the SDK (trust.ts engine + Crossdeck.trust namespace + React
// <CrossdeckTrust>/useTrustToken + Vue useTrustToken). ~0.8 KB gzipped of real
// code: core ESM landed at 63.61 / CJS 64.10 over the old 63; react 57.86 / vue
// 57.51 over the old 57; UMD 36.00 against the old 36. Raise core ESM/CJS 63 → 65,
// react/vue 57 → 59, UMD 36 → 37 — each ~1 KB above current for a safety margin.
//
// 2026-07-28 (CD-155): the registry-backed singleton (singleton.ts) that shares
// ONE Crossdeck instance across every entry point — the fix for the duplicate-
// singleton defect that showed a paying customer the paywall — is load-bearing
// correctness code that ships in every bundle. It pushed core CJS to 65.24 and
// react to 59.03, just over the old 65/59. Raise core ESM/CJS 65 → 67 and
// react/vue 59 → 61 (~1.7 KB above current) so a tiny future change doesn't
// refight the budget. UMD unaffected (registry code is trivially small).
// v1.14.0 re-baseline. Two things moved at once, so the numbers are NOT
// comparable to the 1.13.x line:
//
//  1. MEASUREMENT (stricter): these are now the gzipped ENTRY + every chunk
//     it imports STATICALLY. Code splitting had turned an entry into a thin
//     shell, so the old entry-only measurement would have reported ~7 KB for
//     a 67 KB download. Lazily-imported chunks are excluded on purpose.
//  2. CONTENT: the consent WIDGET left core (~7 KB off ESM and off UMD) and
//     is now fetched only when `consentBanner` is switched on. In its place
//     core gained a little genuine enforcement: GPC honoured by default,
//     identity opt-in, URL-param stripping, history-wrap control.
//
// Net effect: core is ~7 KB lighter than the un-shipped 1.14.0 build and
// ~1 KB above the 1.13.5 line for the new core features. Budgets below are
// set just above the measured truth so any future creep still trips.
const BUDGETS = [
  { file: "index.mjs", maxGzipKb: 68, label: "core ESM" },
  // CJS does not code-split (esbuild splitting is ESM-only, and forcing it
  // duplicated shared code). It is a compatibility path, not a browser
  // download path, so it stays one file and inlines the widget.
  { file: "index.cjs", maxGzipKb: 76, label: "core CJS" },
  { file: "react.mjs", maxGzipKb: 62, label: "react ESM" },
  { file: "vue.mjs", maxGzipKb: 61, label: "vue ESM" },
  // Widget externalised to the companion crossdeck-consent.umd.min.js.
  { file: "crossdeck.umd.min.js", maxGzipKb: 38, label: "UMD min" },
  // c.js — the one-line install served from cross-deck.com (v1.15.0). Same
  // SDK as the UMD plus the data-key boot; smaller than the UMD because it
  // exposes only the client, so unused exports tree-shake out (31.6 KB).
  { file: "c.js", maxGzipKb: 33, label: "c.js 1-line" },
];


/**
 * Gzipped size of an entry plus every chunk it imports STATICALLY
 * (transitively). Dynamic `import()` targets are excluded on purpose:
 * they are not part of the initial download.
 */
function gzippedGraphKb(entryPath) {
  const dir = path.dirname(entryPath);
  const seen = new Set();
  let bytes = 0;
  const visit = (file) => {
    if (seen.has(file) || !fs.existsSync(file)) return;
    seen.add(file);
    const src = fs.readFileSync(file);
    bytes += zlib.gzipSync(src).length;
    const text = src.toString("utf8");
    // Static ESM (`from"./chunk-X.mjs"`) and CJS (`require("./chunk-X.cjs")`).
    // A dynamic `import("./x")` is skipped by requiring `from` / `require`.
    const re = /(?:from\s*|require\(\s*)["'](\.\/[^"']+\.(?:mjs|cjs|js))["']/g;
    let m;
    while ((m = re.exec(text)) !== null) visit(path.join(dir, m[1]));
  };
  visit(entryPath);
  return bytes / 1024;
}

let failed = false;
console.log("\nBundle-size budget check (gzipped):");
console.log("─".repeat(60));

for (const { file, maxGzipKb, label } of BUDGETS) {
  const full = path.join(distDir, file);
  if (!fs.existsSync(full)) {
    console.log(`  ${label.padEnd(14)}  ${file.padEnd(28)}  MISSING`);
    failed = true;
    continue;
  }
  // Measure the REAL initial payload, not just the entry file. Code
  // splitting turns an entry into a thin shell that statically imports
  // chunks; measuring the shell alone would report ~7 KB for a 67 KB
  // download and make this gate blind. So: follow STATIC imports
  // transitively and sum them. Lazily-imported chunks (the opt-in consent
  // widget) are deliberately NOT counted — a customer who never switches
  // consent on never downloads them, which is the whole point.
  const kb = gzippedGraphKb(full);
  const ok = kb <= maxGzipKb;
  const status = ok ? "ok" : "FAIL";
  const bar = `${kb.toFixed(2).padStart(6)} KB / ${String(maxGzipKb).padStart(3)} KB`;
  console.log(`  ${label.padEnd(14)}  ${file.padEnd(28)}  ${bar}  ${status}`);
  if (!ok) failed = true;
}

console.log("─".repeat(60));
if (failed) {
  console.error(
    "\nBundle-size budget exceeded. Either trim the change or update the\n" +
      "budget in scripts/check-bundle-size.mjs with a justifying CHANGELOG note.\n",
  );
  process.exit(1);
}
console.log("All bundles within budget.\n");
