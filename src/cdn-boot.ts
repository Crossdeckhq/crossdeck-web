/**
 * The boot behind c.js — Crossdeck's one-line install:
 *
 *   <script async src="https://cross-deck.com/c.js" data-key="cd_pub_live_…"></script>
 *
 * Pure functions, kept apart from the entry (cdn.ts) so tests can drive them
 * against a fake document/window. The entry is the only caller in production.
 *
 * Cost rule: the boot adds no request of its own. It calls init() exactly as
 * an npm install would and nothing more — in particular it does NOT warm
 * entitlements (that would cost a read on every page view). Sites that gate
 * features call getEntitlements() themselves.
 */
import type { CrossdeckClient } from "./crossdeck";
import type { CrossdeckOptions, Environment } from "./types";

/** The smallest slice of an HTMLScriptElement the boot reads. */
export interface ScriptTagLike {
  getAttribute(name: string): string | null;
}

export interface BootDocument {
  currentScript?: ScriptTagLike | null;
  querySelector?(selector: string): ScriptTagLike | null;
}

export type CrossdeckQueueCallback = (crossdeck: CrossdeckClient) => void;

export interface BootWindow {
  Crossdeck?: unknown;
  /**
   * Callbacks queued by page code that may run before c.js has loaded:
   *   (window.crossdeckQueue = window.crossdeckQueue || []).push(function (cd) { … });
   * Drained once the SDK is up; afterwards push() runs callbacks immediately.
   */
  crossdeckQueue?: unknown;
}

interface Logger {
  error(...args: unknown[]): void;
}

/** Marks that a c.js copy already booted in this realm (two tags = one boot). */
const BOOTED_KEY = Symbol.for("@cross-deck/web:c.js-booted");

/**
 * Read init options from the tag's data-* attributes. Returns null when the
 * tag has no data-key. Every attribute maps 1:1 to an existing init option:
 *
 *   data-key            → publicKey      (required)
 *   data-app-id         → appId          (optional — the key identifies the app)
 *   data-environment    → environment    (optional — read from the key prefix)
 *   data-app-version    → appVersion
 *   data-cookie-domain  → cookieDomain
 *   data-debug          → debug          (present / "true" = on)
 *   data-respect-dnt    → respectDnt     (present / "true" = on)
 *   data-auto-track="false" → autoTrack: false
 */
export function optionsFromScript(el: ScriptTagLike | null | undefined): CrossdeckOptions | null {
  if (!el) return null;
  const attr = (name: string): string | undefined => {
    const v = el.getAttribute("data-" + name);
    return v == null ? undefined : v.trim();
  };
  const flag = (name: string): boolean | undefined => {
    const v = attr(name);
    return v === undefined ? undefined : v !== "false" && v !== "0";
  };

  const publicKey = attr("key");
  if (!publicKey) return null;
  const opts: CrossdeckOptions = { publicKey };

  const appId = attr("app-id");
  if (appId) opts.appId = appId;
  const environment = attr("environment");
  if (environment) opts.environment = environment as Environment;
  const appVersion = attr("app-version");
  if (appVersion) opts.appVersion = appVersion;
  const cookieDomain = attr("cookie-domain");
  if (cookieDomain) opts.cookieDomain = cookieDomain;
  const debug = flag("debug");
  if (debug !== undefined) opts.debug = debug;
  const respectDnt = flag("respect-dnt");
  if (respectDnt !== undefined) opts.respectDnt = respectDnt;
  if (flag("auto-track") === false) opts.autoTrack = false;
  return opts;
}

/** Find our own <script> tag: currentScript, else the first c.js tag with a key. */
export function findScriptTag(doc: BootDocument | undefined): ScriptTagLike | null {
  if (!doc) return null;
  if (doc.currentScript) return doc.currentScript;
  try {
    return doc.querySelector?.('script[data-key][src*="/c.js"],script[data-key][src*="/c/"]') ?? null;
  } catch {
    return null;
  }
}

/**
 * Boot the SDK from the script tag. Never throws — a broken install logs one
 * clear console line and leaves the host page alone.
 */
export function bootFromScript(
  client: CrossdeckClient,
  doc: BootDocument | undefined,
  win: BootWindow | undefined,
  log: Logger = console,
): void {
  // window.Crossdeck is the SDK itself, so both shapes work:
  //   window.Crossdeck.identify(…)            (one-line install)
  //   window.Crossdeck.Crossdeck.identify(…)  (the UMD bundle's shape)
  const api = client as CrossdeckClient & { Crossdeck?: CrossdeckClient };
  api.Crossdeck = client;
  if (win) win.Crossdeck = api;

  const registry = globalThis as Record<symbol, unknown>;
  if (!registry[BOOTED_KEY]) {
    const opts = optionsFromScript(findScriptTag(doc));
    if (!opts) {
      log.error(
        '[crossdeck] c.js needs your publishable key: <script async src="https://cross-deck.com/c.js" data-key="cd_pub_live_…"></script>',
      );
    } else {
      try {
        client.init(opts);
        registry[BOOTED_KEY] = true;
      } catch (err) {
        log.error("[crossdeck] " + (err instanceof Error ? err.message : String(err)));
      }
    }
  }

  if (!win) return;
  const run = (fn: unknown): void => {
    if (typeof fn !== "function") return;
    try {
      (fn as CrossdeckQueueCallback)(api);
    } catch (err) {
      log.error("[crossdeck] a crossdeckQueue callback threw:", err);
    }
  };
  const pending = win.crossdeckQueue;
  win.crossdeckQueue = {
    push: (...fns: unknown[]): number => {
      fns.forEach(run);
      return 0;
    },
  };
  if (Array.isArray(pending)) pending.forEach(run);
}
