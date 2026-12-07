/**
 * c.js — the one-line install boot (src/cdn-boot.ts) and the built bundle.
 *
 *   <script async src="https://cross-deck.com/c.js" data-key="cd_pub_live_…"></script>
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { CrossdeckClient } from "../src/crossdeck";
import { bootFromScript, findScriptTag, optionsFromScript } from "../src/cdn-boot";

const BOOTED_KEY = Symbol.for("@cross-deck/web:c.js-booted");

function tag(attrs: Record<string, string>) {
  return { getAttribute: (n: string) => (n in attrs ? attrs[n]! : null) };
}

beforeEach(() => {
  delete (globalThis as Record<symbol, unknown>)[BOOTED_KEY];
});
afterEach(() => {
  delete (globalThis as Record<symbol, unknown>)[BOOTED_KEY];
});

describe("optionsFromScript", () => {
  it("needs only data-key", () => {
    expect(optionsFromScript(tag({ "data-key": " cd_pub_live_abc " }))).toEqual({
      publicKey: "cd_pub_live_abc",
    });
  });

  it("returns null without a key", () => {
    expect(optionsFromScript(tag({}))).toBeNull();
    expect(optionsFromScript(tag({ "data-key": "" }))).toBeNull();
    expect(optionsFromScript(null)).toBeNull();
  });

  it("maps the optional data-* attributes to existing init options", () => {
    expect(
      optionsFromScript(
        tag({
          "data-key": "cd_pub_test_abc",
          "data-app-id": "app_web_1",
          "data-environment": "sandbox",
          "data-app-version": "2026.12.07",
          "data-cookie-domain": "none",
          "data-debug": "",
          "data-respect-dnt": "true",
          "data-auto-track": "false",
        }),
      ),
    ).toEqual({
      publicKey: "cd_pub_test_abc",
      appId: "app_web_1",
      environment: "sandbox",
      appVersion: "2026.12.07",
      cookieDomain: "none",
      debug: true,
      respectDnt: true,
      autoTrack: false,
    });
  });

  it('treats "false" / "0" as off and leaves auto-track on unless switched off', () => {
    expect(
      optionsFromScript(tag({ "data-key": "cd_pub_test_abc", "data-debug": "false", "data-auto-track": "" })),
    ).toEqual({ publicKey: "cd_pub_test_abc", debug: false });
  });
});

describe("findScriptTag", () => {
  it("prefers document.currentScript, falls back to a c.js tag with a key", () => {
    const current = tag({ "data-key": "a" });
    const other = tag({ "data-key": "b" });
    expect(findScriptTag({ currentScript: current, querySelector: () => other })).toBe(current);
    expect(findScriptTag({ currentScript: null, querySelector: () => other })).toBe(other);
    expect(findScriptTag(undefined)).toBeNull();
  });
});

describe("bootFromScript", () => {
  function fakeClient() {
    const client = new CrossdeckClient();
    const init = vi.spyOn(client, "init").mockImplementation(() => undefined);
    return { client, init };
  }

  it("inits from data-key and exposes window.Crossdeck in both shapes", () => {
    const { client, init } = fakeClient();
    const win: Record<string, unknown> = {};
    bootFromScript(client, { currentScript: tag({ "data-key": "cd_pub_live_abc" }) }, win);
    expect(init).toHaveBeenCalledWith({ publicKey: "cd_pub_live_abc" });
    expect(win.Crossdeck).toBe(client);
    expect((win.Crossdeck as { Crossdeck: unknown }).Crossdeck).toBe(client);
  });

  it("logs one clear line and does not throw when the key is missing", () => {
    const { client, init } = fakeClient();
    const log = { error: vi.fn() };
    expect(() => bootFromScript(client, { currentScript: tag({}) }, {}, log)).not.toThrow();
    expect(init).not.toHaveBeenCalled();
    expect(log.error).toHaveBeenCalledTimes(1);
    expect(String(log.error.mock.calls[0]![0])).toContain("data-key");
  });

  it("never throws into the host page when init() rejects the key", () => {
    const client = new CrossdeckClient();
    const log = { error: vi.fn() };
    expect(() =>
      bootFromScript(client, { currentScript: tag({ "data-key": "not_a_key" }) }, {}, log),
    ).not.toThrow();
    expect(log.error).toHaveBeenCalledTimes(1);
  });

  it("drains callbacks queued before load, then runs new ones straight away", () => {
    const { client } = fakeClient();
    const seen: string[] = [];
    const win: Record<string, unknown> = {
      crossdeckQueue: [(cd: unknown) => seen.push(cd === client ? "queued" : "wrong")],
    };
    bootFromScript(client, { currentScript: tag({ "data-key": "cd_pub_live_abc" }) }, win);
    expect(seen).toEqual(["queued"]);
    (win.crossdeckQueue as { push: (fn: unknown) => void }).push(() => seen.push("later"));
    expect(seen).toEqual(["queued", "later"]);
  });

  it("boots once even when the tag is on the page twice", () => {
    const { client, init } = fakeClient();
    const doc = { currentScript: tag({ "data-key": "cd_pub_live_abc" }) };
    bootFromScript(client, doc, {});
    bootFromScript(client, doc, {});
    expect(init).toHaveBeenCalledTimes(1);
  });
});

// The built artefact — runs dist/c.js in a sandbox the way a browser would run
// the one line, and checks it boots and reports. Skipped before `npm run build`.
const cJs = path.resolve(__dirname, "..", "dist", "c.js");
const builtIt = fs.existsSync(cJs) ? it : it.skip;

describe("dist/c.js", () => {
  builtIt("boots from the tag and sends the first heartbeat with only the key", async () => {
    const calls: Array<{ url: string; init: RequestInit }> = [];
    const fetchStub = (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return Promise.resolve(
        new Response(
          JSON.stringify({ object: "heartbeat", ok: true, projectId: "p", appId: "app_web_x", platform: "web", env: "production", serverTime: Date.now() }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      );
    };
    const script = tag({ "data-key": "cd_pub_live_abc", "data-auto-track": "false" });
    const noop = () => undefined;
    const errors: unknown[] = [];
    const win: Record<string, unknown> = { addEventListener: noop, removeEventListener: noop };
    const sandbox: Record<string, unknown> = {
      window: win,
      document: {
        currentScript: script,
        querySelector: () => null,
        addEventListener: noop,
        removeEventListener: noop,
        visibilityState: "visible",
        cookie: "",
      },
      location: { hostname: "example.com", search: "", href: "https://example.com/" },
      fetch: fetchStub,
      console: { log() {}, info() {}, warn() {}, error: (...a: unknown[]) => errors.push(a) },
      setTimeout,
      clearTimeout,
      Response,
      Headers,
      URL,
      URLSearchParams,
      TextEncoder,
      AbortController,
      crypto: globalThis.crypto,
      Promise,
    };
    sandbox.globalThis = sandbox;
    win.location = sandbox.location;
    vm.runInNewContext(fs.readFileSync(cJs, "utf8"), sandbox);
    const cd = win.Crossdeck as { diagnostics: () => { started: boolean }; Crossdeck: unknown };
    expect(cd).toBeDefined();
    expect(cd.Crossdeck).toBe(cd);
    expect(cd.diagnostics().started).toBe(true);
    expect(errors).toEqual([]);
    await new Promise((r) => setTimeout(r, 10));
    const heartbeat = calls.find((c) => c.url.includes("/sdk/heartbeat"));
    expect(heartbeat).toBeDefined();
    expect(heartbeat!.url.startsWith("https://api.cross-deck.com/")).toBe(true);
  });
});
