# Last Visible Tab & Window-Close Protection Research (2026-12-22)

**Research Date:** `2026-12-22`  
**Firefox Versions Covered:** Firefox 140, Firefox 142, Firefox 155, Firefox 156, and verified experimentally on **Firefox 162.0.1** (Windows, MV3 extension).  
**Related Workspaces Version:** `1.22` (Phase 25).

## 1. Root Cause in Firefox internals (`Tabbrowser.sys.mjs`)

- Firefox checks `browser.tabs.closeWindowWithLastTab` (default `true`) inside native `tabbrowser` (`#isLastTabInWindow()`), which evaluates remaining **visible** tabs (`!otherTab.hidden`), not tabs hidden via `browser.tabs.hide()`.
- In `Tabbrowser.sys.mjs` during tab closure:
  1. Firefox runs `#blurTab()` before closing the active tab (`FIREFOX_156_0_RELEASE/browser/components/tabbrowser/Tabbrowser.sys.mjs#L6458-L6470`).
  2. If the closing tab has an assigned `successorTabId`, Firefox activates the successor tab and **automatically clears its hidden state** (`#L6931-L6947`).
  3. Only *after* `#blurTab()` finishes does Firefox evaluate `#isLastTabInWindow()`.
- Because WebExtensions have no synchronous cancelable `onBeforeTabRemoved` event and `browser.browserSettings` does not expose `closeWindowWithLastTab` ([MDN tabs.update](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/tabs/update), [Bugzilla 1500479](https://bugzilla.mozilla.org/show_bug.cgi?id=1500479)), calling `browser.tabs.show()` or `browser.tabs.create()` inside `tabs.onRemoved` runs asynchronously after Firefox has already started closing the window on middle-click or `Ctrl+W`.
- Forcing `tabs.hide()` **before** assigning `successorTabId` clears/ignores the link in Firefox; assigning `successorTabId` **after** `tabs.hide()` finishes succeeds and keeps the hidden successor eligible during `#blurTab()`.

## 2. Empirical Results Matrix (Firefox 162.0.1)

| Scenario | Outcome |
|---|---|
| 1 visible tab + hidden tabs, no `successorTabId` | Window closed |
| Set `successorTabId` *before* `tabs.hide()` | Link cleared, window closed |
| Set `successorTabId` *after* `tabs.hide()` | Window stays open |
| Middle-click last visible tab with `successorTabId` set | Window stays open |
| `Ctrl+W` on last visible tab with `successorTabId` set | Window stays open |
| Click tab close button (`×`) with `successorTabId` set | Window stays open |
| Additional pinned guard tab (`pinned: true`) | Window stays open |
| Collapsed native `tabGroups` ([Bugzilla 1927536](https://bugzilla.mozilla.org/show_bug.cgi?id=1927536), Firefox 142+) | Window stays open |

## 3. Open-Source Extension Ecosystem Comparison (checked 2026-12-22)

- **Simple Tab Groups (`Drive4ik/simple-tab-groups`):** `addon/src/js/tabs.js#L1890-L1903` & `docs/BEHAVIOR-REMOVE-TABS.md` (experimentally reproduced the exact issue on Firefox 155; creates temporary tabs before extension-driven bulk closures and recommends `browser.tabs.closeWindowWithLastTab = false` in `about:config`).
- **Sidebery (`mbnuqw/sidebery`):** `src/services/tabs.fg.rm.ts#L313-L329` (`noEmpty`, pre-creating replacement tabs, managing `successorTabId`).
- **Tab Stash (`josh-berry/tab-stash`):** `src/model/tabs.ts#L712-L725` (pre-creates empty tab before hiding/closing all visible tabs).
- **Tree Style Tab (`piroor/treestyletab`):** `webextensions/background/successor-tab.js#L57-L86` (maintains `successorTabId` chains).
- **Panorama Tab Groups (`projectdelphai/panorama-tab-groups`):** `src/js/background.js#L105-L134` (standard `show`/`hide` without dedicated last-tab protection).

## 4. Adopted 3-Pillar Architecture in Workspaces

1. **Primary Protection (`tab-protection.js` — `successorTabId` chain after `tabs.hide()`):**
   - Keeps natural within-workspace succession first (`orderedVisible`) and links the final visible tab to the most recently accessed hidden workspace tab (`hiddenOwned[0]`, followed by remaining hidden tabs) using per-window serialized queues.
   - Chaining *all* visible tabs plus hidden tabs defeats fast `Ctrl+W` bursts where multiple tabs close faster than async `tabs.onActivated` recalculation.
   - Releases only extension-managed `successorTabId` links (`managedSuccessors`), never clobbering third-party extensions when uninvolved or in All Tabs mode.
   - In `tabs.onActivated`, detects when Firefox unhid/activated a managed hidden successor from another workspace and invokes `switchWorkspace()` into that workspace while preserving the activated tab.
2. **Local IndexedDB Session Journal (`session-journal.js` — `wsTabUuid` + `wsWindowUuid`):**
   - Assigns durable `wsTabUuid` (`sessions.setTabValue`) and `wsWindowUuid` (`sessions.setWindowValue`).
   - Writes tab creation/URL/title/workspace changes and closures to local IndexedDB immediately without debounce (never synced via Firefox Sync; skips incognito windows and guard tabs).
   - Preserves tabs with `removeInfo.isWindowClosing === true` as `window_closed` (note: in Firefox 162.0.1 testing, closing the last visible tab can emit `isWindowClosing: true` for closing tabs, so `isWindowClosing` alone cannot distinguish user window close from last-tab closure).
   - On startup, reconciles live `wsTabUuid` / `wsWindowUuid` against `browser.sessions.getRecentlyClosed()`, skips any tabs/URLs already restored, and offers a non-intrusive Sidebar restore banner instead of auto-creating duplicates.
3. **Optional Maximum Protection (evaluated & removed after v1.23 QA):**
   - Initially prototyped an optional pinned guard tab setting (`pinnedGuardTabEnabled`), then removed it before shipping `1.23` after manual QA on Firefox `162.0.1` confirmed `successorTabId` chaining + the IndexedDB session journal handled middle-click and rapid `Ctrl+W` closures without extra pinned-tab clutter.
   - `about:config → browser.tabs.closeWindowWithLastTab = false` remains available as a browser-level user preference.

## 5. Known WebExtensions Limitations

- WebExtensions cannot guarantee zero data loss if the browser process terminates abruptly before IndexedDB writes commit or event delivery completes.
- `successorTabId` links involving hidden tabs rely on current Firefox `Tabbrowser` internals (`#blurTab` before `#isLastTabInWindow`) and can be overwritten by other tab-management extensions (e.g., Tree Style Tab, Sidebery).
