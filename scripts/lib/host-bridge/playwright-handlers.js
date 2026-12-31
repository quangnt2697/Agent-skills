/**
 * Host Bridge Browser / Playwright Handlers (`scripts/lib/host-bridge/playwright-handlers.js`)
 *
 * Barrel module re-exporting các handler đã tách theo domain:
 * - `browser-launch.js` (resolveAgentBrowserBin, launchHostChromium, probeUrlHead)
 * - `locator-discovery.js` (/discover-web-locators)
 * - `agent-browser.js` (/agent-browser)
 * - `web-vitals.js` (/web-vitals)
 * - `html-renderer.js` (/render-html)
 * - `asis-dom-capture.js` (/capture-asis-dom)
 */

export { resolveAgentBrowserBin } from './browser-launch.js';
export { handleDiscoverWebLocators } from './locator-discovery.js';
export { handleAgentBrowser } from './agent-browser.js';
export { handleWebVitals } from './web-vitals.js';
export { handleRenderHtml } from './html-renderer.js';
export { handleCaptureAsisDom } from './asis-dom-capture.js';
