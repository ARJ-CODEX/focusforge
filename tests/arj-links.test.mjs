import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (name) => readFileSync(join(root, name), "utf8");

// Approved A.R.J links design (NoteForge prototype): three 46px circular
// icons — GitHub, apps home, donate — in an attached full-width bottom
// bar footer (no floating pill) at the very
// bottom above "© A.R.J" (no year), and the same icons in the menu footer.
test("A.R.J links: exact destinations, twice (menu footer + bottom bar)", () => {
  const html = read("index.html");
  for (const href of [
    "https://github.com/ARJ-CODEX",
    "https://arj-apps.pages.dev",
    "https://arj-donate.pages.dev",
  ]) {
    const occurrences = html.split(`href="${href}" target="_blank" rel="noopener noreferrer"`).length - 1;
    assert.equal(occurrences, 2, `${href} must appear in menu and bar footer`);
  }
  assert.equal(html.split('class="arj-links"').length - 1, 2);
  assert.equal(html.split('src="arj-home.webp"').length - 1, 2);
  assert.equal(html.split('src="arj-donate.webp"').length - 1, 2);
  // Menu copy lives inside #app-menu, after the menu grid.
  const menu = html.slice(html.indexOf('id="app-menu"'), html.indexOf('class="modes"'));
  assert.match(menu, /menu-grid[\s\S]*class="arj-links"/);
  // Bar footer: icons above the copyright line, and no year anywhere.
  assert.match(html, /<footer class="arj-footer"><nav class="arj-links"[\s\S]*?<p class="arj-copy">© A\.R\.J<\/p><\/footer>/);
  // The bar must stay outside <main class="app">: .app's fade-up animation
  // retains a transform, which would trap the fixed bar at the page end
  // instead of the viewport bottom (caught by screenshot geometry).
  assert.ok(html.indexOf('class="arj-footer"') > html.indexOf("</main>"),
    "arj-footer must be outside main.app");
  assert.doesNotMatch(html, /©\s*(?:19|20)\d\d/);
  for (const asset of ["arj-home.webp", "arj-donate.webp"]) {
    assert.ok(existsSync(join(root, asset)), `${asset} must ship with the app`);
    const bytes = readFileSync(join(root, asset));
    assert.equal(bytes.subarray(0, 4).toString("ascii"), "RIFF", asset);
    assert.equal(bytes.subarray(8, 12).toString("ascii"), "WEBP", asset);
  }
});

test("A.R.J links: CSP stays self-only and SW precaches the icons", () => {
  const html = read("index.html");
  assert.match(html, /img-src 'self' data: blob:/);
  const sw = read("sw.js");
  assert.match(sw, /const CACHE = "focusforge-v16";/);
  for (const asset of ["arj-home.webp", "arj-donate.webp"]) {
    assert.match(sw, new RegExp(`"${asset.replace(".", "\\.")}"`), `${asset} in SW shell`);
  }
});

test("A.R.J links: reserved strip, no overlap at any scroll position", () => {
  const css = read("style.css");
  assert.match(css, /\.arj-links a\{width:46px;height:46px;flex:none;padding:0;border-radius:50%/);
  // Attached bottom bar, never a floating pill: full width, flush with
  // the bottom edge, top border only, no radius/shadow/margin.
  assert.match(css, /\.arj-footer\{position:fixed;left:0;right:0;bottom:0;z-index:29;transform:none;width:auto;max-width:none;margin:0;/);
  assert.match(css, /\.arj-footer\{[^}]*border:none;border-top:1px solid[^}]*border-radius:0;[^}]*box-shadow:none;/);
  assert.doesNotMatch(css, /\.arj-footer\{[^}]*border-radius:999px/);
  // Reserved strip equals the exact bar height: 100dvh shell, .app is
  // the scroller and ends at the bar's top border, so content never
  // slides under it at any scroll position.
  assert.match(css, /html,body\{height:100dvh;overflow:hidden\}/);
  assert.match(css, /:root\{--arj-bar:calc\(74px \+ max\(8px,env\(safe-area-inset-bottom,0px\)\)\)\}/);
  assert.match(css, /body\{padding-bottom:var\(--arj-bar\)\}/);
  assert.match(css, /\.app\{max-height:100%;overflow-y:auto;overscroll-behavior:contain;/);
  assert.match(css, /body\.modal-open \.app\{overflow-y:hidden\}/);
  assert.match(css, /\.app>\*\{flex:none\}/); // scroller never shrinks children (menu sliver)
  // Brand-home scrolls the .app scroller, not the (locked) window.
  assert.match(read("app.js"), /querySelector\("\.app"\)\?\.scrollTo\(\{ top: 0,/);
  // Undo toast sits above the bar instead of covering it.
  assert.match(css, /\.undo-toast\{bottom:calc\(var\(--arj-bar\) \+ 10px\)\}/);
  // Menu is in-flow inside the scroller and scrolls internally, so its
  // items/icons stay clear of the bar at every height.
  assert.match(css, /\.app-menu\{max-height:calc\(100dvh - 240px\);overflow-y:auto\}/);
  // Bar hides under modal/guide overlays (which also layer above it).
  assert.match(css, /body:has\(\.modal-overlay:not\(\[hidden\]\)\) \.arj-footer/);
  assert.match(css, /body:has\(\.arj-guide-backdrop\) \.arj-footer\{display:none\}/);
  // Reduced motion and touch hover are handled for the icons.
  assert.match(css, /@media\(prefers-reduced-motion:reduce\)\{\.arj-links a\{transition:none\}\}/);
  assert.match(css, /@media\(hover:none\)\{\.arj-links a:hover\{transform:none\}\}/);
});
