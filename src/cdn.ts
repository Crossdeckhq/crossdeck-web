/**
 * c.js entry — the one-line install, served from https://cross-deck.com/c.js:
 *
 *   <script async src="https://cross-deck.com/c.js" data-key="cd_pub_live_…"></script>
 *
 * The same SDK as the npm package and the UMD bundle, plus the boot in
 * cdn-boot.ts: read data-key, init() with the SDK defaults (page views,
 * sessions, clicks, errors, web vitals, an anonymous visitor id that holds
 * across pages and subdomains). Built by tsup (dist/c.js) and published to the
 * marketing site by scripts/build-c-js.mjs.
 */
import { Crossdeck } from "./singleton";
import { bootFromScript, type BootDocument, type BootWindow } from "./cdn-boot";

bootFromScript(
  Crossdeck,
  typeof document !== "undefined" ? (document as unknown as BootDocument) : undefined,
  typeof window !== "undefined" ? (window as unknown as BootWindow) : undefined,
);
