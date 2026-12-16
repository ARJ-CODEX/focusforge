# Lessons Learned — FocusForge

This note records audit findings, decisions, fixes, and reusable rules for future ARJO and FORGE applications. It is intentionally factual: proposals that were not approved are not presented as standards.

## Approved product rules applied

- Everything in the app and repository is English.
- The license is the proprietary A.R.J License, not MIT or a permissive brand license.
- FocusForge uses FORGE only; ARJO branding must not appear inside it.
- FORGE visual identity is glossy black dominant, shiny gold secondary, and vivid glossy red for action.
- Menus and Back/Close navigation must be clear.
- Graphics, animation, and performance are product requirements, not decoration added at the end.
- Every app should feel complete, comprehensive, smooth, and excellent—not like a rough prototype.

## Audit findings that mattered most

1. **Best-effort alerts were on the critical path.** The timer called sound/notification code before recording the session and changing phase. On mobile browsers where the page `Notification` constructor throws, completion could abort.
2. **A deadline-based display is not the same as reliable completion.** Remaining time was accurate while the page lived, but running state was not persisted and background completion was not caught up.
3. **UTC dates are wrong for daily user statistics.** “Today” and streaks must use the user's local calendar.
4. **Parsed JSON is not validated data.** Settings, tasks, statistics, and timer state all need shape, type, range, and duplicate checks before use.
5. **Storage can throw.** Quota, private browsing, blocked storage, and malformed JSON must never break boot or user actions.
6. **Settings are part of session integrity.** Changing focus minutes mid-session must not rewrite progress or credited minutes for the session already in progress.
7. **Keyboard support is more than shortcuts.** Tasks need real buttons, visible delete actions, focus indicators, modal focus containment, initial focus, Escape, and focus return.
8. **Global shortcuts need scoping.** Space must not hijack focused buttons; Ctrl/Cmd/Alt combinations and typing must remain untouched.
9. **README claims are product behavior.** Theme preference, offline support, demo links, share features, and license text must match the implementation exactly.
10. **Legacy names survive in invisible places.** Storage keys need a migration path; renaming visible branding without migrating data would lose user state.

## Decisions and fixes

- Extracted pure timer/date/storage logic into `core.js` so it can be tested heavily in Node without a browser or dependencies.
- Persisted timer mode, deadline, remaining milliseconds, session duration, and credited focus minutes.
- Added deterministic, bounded catch-up for expired phases. Auto-started phases chain from their scheduled end times; non-auto-start phases stop cleanly at the next full phase.
- Recorded statistics and transitioned phase before chime/notification attempts.
- Preferred `ServiceWorkerRegistration.showNotification()` for persistent mobile-compatible notifications, with guarded fallback.
- Added a PWA manifest, SVG icon, and service worker. Documents are network-first to avoid stale deploys; static shell assets use stale-while-revalidate.
- Added a real menu plus Back/Close controls, Escape handling, browser Back handling for overlays, and focus return.
- Made task check/select/delete real buttons with accessible names and pressed states.
- Increased primary touch targets to at least 44px and input text to 16px.
- Strengthened glossy black/gold/red identity while keeping animation transform/opacity-based and respecting `prefers-reduced-motion`.
- Rendered progress with `scaleX` and updated timer text only when the displayed second changes.

## Testing lessons

- Heavy tests should include pure-logic tests, hostile/malformed data, storage failures, migration, shortcut scoping, security regressions, static brand/license checks, PWA files, navigation, motion/performance rules, and a DOM smoke harness.
- A DOM smoke harness caught integration issues that syntax checks could not, including focus-return behavior.
- Repeating the suite several times helps expose timing-sensitive tests.
- A local HTTP smoke check should verify every shell asset returns successfully and with expected sizes/content.
- No browser automation was available in the audit environment, so real-device notification behavior, install prompts, and visual rendering still need manual verification on Android/iOS/desktop browsers.

## Reusable checklist for future ARJO/FORGE apps

- [ ] English only in UI, README, comments, commits, metadata, and license
- [ ] Proprietary A.R.J License; no permissive template text left behind
- [ ] Exactly one brand: ARJO or FORGE
- [ ] Correct glossy color ratio for the brand
- [ ] Clear menu, Back, Close, Escape, and browser Back behavior
- [ ] Complete polished states: hover, active, focus, disabled, loading, success, error, empty
- [ ] Smooth transform/opacity animation with reduced-motion support
- [ ] Local dates for user-facing daily data
- [ ] Sanitized storage/import data and guarded writes
- [ ] Critical state transitions complete before best-effort alerts or analytics
- [ ] Keyboard operation for every pointer action
- [ ] 44px primary touch targets and visible focus
- [ ] README claims verified against implementation
- [ ] Offline/PWA behavior tested, including stale-cache behavior
- [ ] Heavy automated tests plus manual device checks recorded before release
- Icons are transparent outside the brand frame, with glossy black only inside the frame.

## User guide and distinct experience

- Keep the complete guide both in GitHub (`GUIDE.md`) and inside the app.
- Give each app a distinct menu/animation character when needed so apps do not feel repetitive.
- Record approved rules and lessons learned, then reuse them in later apps.

## Deep audit additions — 2026-12-16

11. **Declared metadata must match real files.** A manifest that points PNG sizes at an SVG, and a precache list missing a loaded script, both pass casual inspection and fail only at install/offline time. Test declarations against the filesystem and file headers.
12. **An SVG wrapper around a raster is not a vector icon.** Check for embedded `data:image` payloads; regenerate every format from the flat vector master and verify launcher masks and small sizes.
13. **Cycle state is not a daily total.** Cadence counters need their own persisted field with explicit reset points; deriving them from today's totals breaks at midnight and after manual navigation.
14. **Bounded loops need a terminal state.** A catch-up bound that leaves the timer still expired creates a spin/credit loop; truncation must land in a defined paused state.
15. **Migration must never destroy the only copy.** Validate before copying, and preserve corrupt legacy values for recovery instead of deleting them.
16. **Silent failure is data loss.** Quota errors, invalid form values, unsaved settings, and destructive navigation all need visible feedback or confirmation — but only when something would actually be lost.
17. **Best-effort platform APIs need bounds.** `serviceWorker.ready` can hang forever; race it with a timeout. Disconnect audio nodes, suspend on page hide, and clear undo timers so nothing outlives its purpose.
18. **History must be designed, not accumulated.** Daily counters roll over into a bounded, sanitized history record; weekly views merge today from the authoritative counters.
