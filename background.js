
// State management
let currentWorkspaceId = 'ws_default';
let isAllTabsMode = false;
let tabWorkspaceMap = {};
let workspaceActiveTabMap = {};
let actionLogs = [];
const TAB_WORKSPACE_SESSION_KEY = 'workspaceId';
const tabSyncInstanceIds = new Map();
const pendingSyncInstanceWrites = new Map();

function persistSyncTabInstance(tabId, instanceId) {
    tabSyncInstanceIds.set(tabId, instanceId);
    if (typeof WorkspacesGroupSnapshot !== 'undefined') WorkspacesGroupSnapshot.invalidate(tabId);
    const write = browser.sessions.setTabValue(tabId, 'workspacesSyncTabId', instanceId);
    pendingSyncInstanceWrites.set(tabId, write);
    write.then(() => {
        if (pendingSyncInstanceWrites.get(tabId) === write) pendingSyncInstanceWrites.delete(tabId);
    }, () => {
        if (pendingSyncInstanceWrites.get(tabId) === write) pendingSyncInstanceWrites.delete(tabId);
    });
    return write;
}
let isInitializingState = true;
let isStateReadyForIcons = false;
let isRestoringData = false;
let pendingSessionRecoveryOffer = null;
const tabUuidMap = new Map();
const windowUuidMap = new Map();

function isBlankTabUrlLocal(url) {
    return !url ||
        url === 'about:newtab' ||
        url === 'about:home' ||
        url === 'about:blank' ||
        url === 'chrome://newtab/' ||
        url === 'edge://newtab/' ||
        url === 'chrome://startpage/' ||
        url === 'opera://startpage/';
}

const tabProtection = (typeof WorkspacesTabProtection !== 'undefined')
    ? WorkspacesTabProtection.createController(browser, {
        shouldSkip: () => isRestoringData || isSwitchingWorkspace,
        isAllTabsMode: () => isAllTabsMode,
        getTabWorkspaceMap: () => tabWorkspaceMap,
        resolveWorkspaceId: resolveExistingWorkspaceId
    })
    : null;

const sessionJournal = (typeof WorkspacesSessionJournal !== 'undefined')
    ? WorkspacesSessionJournal.create({
        isBlankUrl: isBlankTabUrlLocal
    })
    : null;

// Add entry to action log
function addLog(action, details, undoData = null) {
    const log = {
        id: Date.now().toString(36) + Math.random().toString(36).substr(2),
        timestamp: Date.now(),
        action: action,
        details: details,
        undoData: undoData
    };
    actionLogs.unshift(log);
    
    if (actionLogs.length > 50) actionLogs.pop();
    browser.storage.local.set({ actionLogs });
}

// Get default workspaces with localized names
const getLocalizedDefaults = () => [
    { id: 'ws_default', name: getMessage("defaultWsMain") || 'Main', icon: 'img:icons/main-64.png' },
    { id: 'ws_study', name: getMessage("defaultWsStudy") || 'Study', icon: 'img:icons/study-64.png' },
    { id: 'ws_work', name: getMessage("defaultWsWork") || 'Work', icon: 'img:icons/work-64.png' },
    { id: 'ws_music', name: getMessage("defaultWsMusic") || 'Music', icon: 'img:icons/music-64.png' },
    { id: 'ws_cooking', name: getMessage("defaultWsCooking") || 'Cooking', icon: 'img:icons/cooking-64.png' }
];

let workspaces = [];

function workspaceExists(workspaceId) {
    if (!workspaceId) return false;
    return workspaces.some(ws => ws.id === workspaceId);
}

function normalizeWorkspaceId(workspaceId) {
    if (!workspaceId) return null;
    if (workspaceExists(workspaceId)) return workspaceId;
    if (workspaces.length > 0) return workspaces[0].id;
    return 'ws_default';
}

async function setSessionWorkspace(tabId, workspaceId) {
    if (!browser.sessions || !browser.sessions.setTabValue || !workspaceId) return;
    try {
        await browser.sessions.setTabValue(tabId, TAB_WORKSPACE_SESSION_KEY, workspaceId);
    } catch (e) {
    }
}

async function getSessionWorkspace(tabId) {
    if (!browser.sessions || !browser.sessions.getTabValue) return null;
    try {
        const value = await browser.sessions.getTabValue(tabId, TAB_WORKSPACE_SESSION_KEY);
        return typeof value === 'string' ? value : null;
    } catch (e) {
        return null;
    }
}

async function clearSessionWorkspace(tabId) {
    if (!browser.sessions || !browser.sessions.removeTabValue) return;
    try {
        await browser.sessions.removeTabValue(tabId, TAB_WORKSPACE_SESSION_KEY);
    } catch (e) {
    }
}

async function clearSessionWorkspaceForTabs(tabIds) {
    if (!Array.isArray(tabIds) || tabIds.length === 0) return;
    await Promise.all(tabIds.map(tabId => clearSessionWorkspace(tabId)));
}

function resolveExistingWorkspaceId(workspaceId) {
    if (!workspaceId) return null;
    if (workspaceExists(workspaceId)) return workspaceId;
    return null;
}

function getFallbackWorkspaceId() {
    const lastActive = resolveExistingWorkspaceId(lastActiveWsId);
    if (lastActive) return lastActive;
    if (workspaces.length > 0) return workspaces[0].id;
    // Only invent Main if that workspace actually exists (or list is empty/uninitialized).
    if (workspaceExists('ws_default')) return 'ws_default';
    return workspaces.length === 0 ? 'ws_default' : workspaces[0].id;
}

const pendingExplicitTabQueue = [];
const explicitCreatedTabWorkspace = new Map();

function queueExplicitTabWorkspace(url, windowId, workspaceId) {
    const token = {
        url: typeof url === 'string' ? url : '',
        windowId: typeof windowId === 'number' ? windowId : null,
        workspaceId,
        expiresAt: Date.now() + 15000
    };
    pendingExplicitTabQueue.push(token);
    return token;
}

function cancelExplicitTabWorkspace(token) {
    const idx = pendingExplicitTabQueue.indexOf(token);
    if (idx !== -1) pendingExplicitTabQueue.splice(idx, 1);
}

function takeExplicitTabWorkspace(tab) {
    const now = Date.now();
    for (let i = pendingExplicitTabQueue.length - 1; i >= 0; i--) {
        if (pendingExplicitTabQueue[i].expiresAt < now) {
            pendingExplicitTabQueue.splice(i, 1);
        }
    }
    if (pendingExplicitTabQueue.length === 0 || !tab) return null;
    const candidateUrl = tab.pendingUrl || tab.url || '';
    const isBlankCandidate = !candidateUrl || isBlankTabUrlLocal(candidateUrl);
    const idx = pendingExplicitTabQueue.findIndex(entry =>
        (entry.windowId == null || tab.windowId == null || entry.windowId === tab.windowId)
        && (!entry.url || isBlankCandidate || entry.url === candidateUrl)
    );
    if (idx === -1) return null;
    const [matched] = pendingExplicitTabQueue.splice(idx, 1);
    return resolveExistingWorkspaceId(matched.workspaceId);
}

function resolveNewTabWorkspaceSync(tab) {
    if (tab && tab.id != null && explicitCreatedTabWorkspace.has(tab.id)) {
        const explicit = resolveExistingWorkspaceId(explicitCreatedTabWorkspace.get(tab.id));
        if (explicit) return explicit;
    }
    if (tab && tab.openerTabId != null) {
        const openerWs = resolveExistingWorkspaceId(tabWorkspaceMap[tab.openerTabId]);
        if (openerWs) return openerWs;
    }
    if (!isAllTabsMode) {
        const current = resolveExistingWorkspaceId(currentWorkspaceId);
        if (current) return current;
    }
    const lastActive = resolveExistingWorkspaceId(lastActiveWsId);
    if (lastActive) return lastActive;
    return getFallbackWorkspaceId();
}

async function resolveNewTabWorkspaceAsync(tab) {
    if (tab && tab.id != null && explicitCreatedTabWorkspace.has(tab.id)) {
        const explicit = resolveExistingWorkspaceId(explicitCreatedTabWorkspace.get(tab.id));
        if (explicit) return explicit;
    }
    let fresh = tab;
    try {
        fresh = await browser.tabs.get(tab.id);
    } catch (e) {
        fresh = tab;
    }

    // 1) Opener tab workspace (middle-click / Ctrl+click / "Open in new tab")
    const openerId = fresh && fresh.openerTabId != null ? fresh.openerTabId : (tab && tab.openerTabId);
    if (openerId != null) {
        const openerWs = resolveExistingWorkspaceId(tabWorkspaceMap[openerId]);
        if (openerWs) return openerWs;
        try {
            const openerSession = resolveExistingWorkspaceId(await getSessionWorkspace(openerId));
            if (openerSession) return openerSession;
        } catch (e) {}
    }

    // 2) Active tab in the same window (page the user was viewing)
    try {
        const windowId = fresh.windowId != null ? fresh.windowId : tab.windowId;
        const query = typeof windowId === 'number' ? { active: true, windowId } : { active: true, currentWindow: true };
        const [active] = await browser.tabs.query(query);
        if (active && active.id !== tab.id) {
            const activeWs = resolveExistingWorkspaceId(tabWorkspaceMap[active.id]);
            if (activeWs) return activeWs;
            const activeSession = resolveExistingWorkspaceId(await getSessionWorkspace(active.id));
            if (activeSession) return activeSession;
        }
    } catch (e) {}

    // 3) Current / last-active workspace from extension state
    if (!isAllTabsMode) {
        const current = resolveExistingWorkspaceId(currentWorkspaceId);
        if (current) return current;
    }
    const lastActive = resolveExistingWorkspaceId(lastActiveWsId);
    if (lastActive) return lastActive;

    return getFallbackWorkspaceId();
}

function assignTabToWorkspace(tabId, workspaceId, options = {}) {
    if (!tabId || !workspaceId) return;
    const previousWorkspaceId = tabWorkspaceMap[tabId];
    tabWorkspaceMap[tabId] = workspaceId;
    if (typeof sessionJournal !== 'undefined' && sessionJournal && !isRestoringData && !isInitializingState
        && typeof tabUuidMap !== 'undefined' && tabUuidMap.has(tabId)) {
        sessionJournal.upsertTab({
            tabUuid: tabUuidMap.get(tabId),
            windowUuid: typeof windowUuidMap !== 'undefined' ? (windowUuidMap.get(tabWindowMap[tabId]) || null) : null,
            browserTabId: tabId,
            workspaceId,
            url: tabUrlCache[tabId] || ''
        }).catch(() => {});
    }
    // 1.18: a tab entering/leaving a workspace changes that workspace's content.
    if (typeof bumpWorkspaceRev === 'function' && previousWorkspaceId !== workspaceId) {
        bumpWorkspaceRev(workspaceId);
        if (previousWorkspaceId) {
            const movedUrl = tabUrlCache[tabId];
            if (movedUrl && typeof recordTabTombstone === 'function') {
                // It is gone from the old workspace on purpose — record it so the peer
                // does not add it back there.
                recordTabTombstone(previousWorkspaceId, movedUrl, tabSyncInstanceIds.get(tabId));
            } else {
                bumpWorkspaceRev(previousWorkspaceId);
            }
        }
    }
    // During cold wake, provisional assigns must not write session yet — rebuild trusts session first
    // and would cement default Main before real state loads.
    if (options.persistSession !== false) {
        // Return the promise (instead of true fire-and-forget) so callers that care about
        // durability — e.g. right before a workspace switch or on suspend — can await it.
        const writes = [setSessionWorkspace(tabId, workspaceId)];
        if (previousWorkspaceId && previousWorkspaceId !== workspaceId
            && typeof WorkspacesGroupVisibility !== 'undefined') {
            writes.push(WorkspacesGroupVisibility.create(browser).reassignSavedMetadata(tabId, workspaceId));
        }
        return Promise.all(writes);
    }
}

function unassignTab(tabId) {
    if (!tabId) return;
    delete tabWorkspaceMap[tabId];
    pendingTabAssignments.delete(tabId);
    delete tabWindowMap[tabId];
    delete tabUrlCache[tabId];
    clearSessionWorkspace(tabId);
}

function rememberTabMeta(tab) {
    if (!tab || tab.id == null) return;
    if (typeof tab.windowId === 'number') tabWindowMap[tab.id] = tab.windowId;
    if (typeof tab.url === 'string' && tab.url) tabUrlCache[tab.id] = tab.url;
}

function getOtherTabIdsInWindow(windowId, excludeTabId) {
    if (typeof windowId !== 'number') return [];
    const ids = [];
    for (const idStr of Object.keys(tabWindowMap)) {
        const id = parseInt(idStr, 10);
        if (id === excludeTabId) continue;
        if (tabWindowMap[id] === windowId) ids.push(id);
    }
    return ids;
}

let pendingTabAssignments = new Set();
let lastActiveWsId = null;
// tabId → windowId / url kept in memory so the last-visible-tab race can react with ZERO
// awaits (no tabs.query before tabs.show / crash snapshot).
const tabWindowMap = {};
const tabUrlCache = {};
let resolveInitReady = null;
const initReadyPromise = new Promise((resolve) => {
    resolveInitReady = resolve;
});
const pendingStoragePatches = [];
const pendingInitActions = [];

function applyStorageSnapshot(res, options = {}) {
    if (!res || typeof res !== 'object') return;

    if ('currentWorkspaceId' in res) currentWorkspaceId = res.currentWorkspaceId;
    if (res.tabWorkspaceMap && !options.preserveTabMaps) tabWorkspaceMap = res.tabWorkspaceMap;
    if (res.workspaceActiveTabMap && !options.preserveTabMaps) workspaceActiveTabMap = res.workspaceActiveTabMap;
    if ('isAllTabsMode' in res) isAllTabsMode = !!res.isAllTabsMode;
    if (res.actionLogs) actionLogs = res.actionLogs;
    if (res.lastActiveWsId) lastActiveWsId = res.lastActiveWsId;
    if ('toolbarIconMode' in res && typeof normalizeToolbarIconMode === 'function') {
        toolbarIconMode = normalizeToolbarIconMode(res.toolbarIconMode);
    }
    if ('workspaceThemeParts' in res && typeof WorkspacesThemes !== 'undefined') {
        workspaceThemeParts = res.workspaceThemeParts;
    }
    if ('userBaseFirefoxTheme' in res) {
        userBaseFirefoxTheme = (res.userBaseFirefoxTheme && typeof res.userBaseFirefoxTheme === 'object')
            ? res.userBaseFirefoxTheme
            : null;
    }
    if ('lastAppliedWorkspacesTheme' in res) {
        lastAppliedThemeSnapshot = (res.lastAppliedWorkspacesTheme && typeof res.lastAppliedWorkspacesTheme === 'object')
            ? res.lastAppliedWorkspacesTheme
            : null;
    }
    if (typeof res.devicePrefersDark === 'boolean') {
        devicePrefersDark = res.devicePrefersDark;
        hasStoredDeviceScheme = true;
    }

    if ('workspaces' in res) {
        if (Array.isArray(res.workspaces) && res.workspaces.length > 0) {
            workspaces = res.workspaces;
        } else if (Array.isArray(res.workspaces) && res.workspaces.length === 0) {
            // Explicit empty list (e.g. delete-all) — do NOT resurrect defaults.
            workspaces = [];
        }
    }
}

function normalizeLoadedWorkspaceSelection() {
    if (currentWorkspaceId) {
        currentWorkspaceId = normalizeWorkspaceId(currentWorkspaceId);
        if (!lastActiveWsId) lastActiveWsId = currentWorkspaceId;
    } else if (!isAllTabsMode) {
        currentWorkspaceId = resolveExistingWorkspaceId(lastActiveWsId)
            || (workspaces[0] ? workspaces[0].id : null)
            || getFallbackWorkspaceId();
        if (currentWorkspaceId && !lastActiveWsId) lastActiveWsId = currentWorkspaceId;
    } else if (!lastActiveWsId && workspaces.length > 0) {
        lastActiveWsId = workspaces[0].id;
    }
}

async function flushPendingInitActions() {
    while (pendingInitActions.length > 0) {
        const action = pendingInitActions.shift();
        try {
            await action();
        } catch (e) {}
    }
}

async function runWhenReady(action) {
    if (!isInitializingState) {
        return action();
    }
    return new Promise((resolve, reject) => {
        pendingInitActions.push(async () => {
            try {
                resolve(await action());
            } catch (e) {
                reject(e);
            }
        });
    });
}

async function enforceNoCloseOnLastTabSetting() {
    // Unsupported by Firefox WebExtensions API (protected via tabProtection successorTabId chains).
}

async function clearNoCloseOnLastTabSetting() {
    // Unsupported by Firefox WebExtensions API
}

async function ensureWindowUuid(win) {
    if (!win || win.id == null || win.incognito) return null;
    if (windowUuidMap.has(win.id)) return windowUuidMap.get(win.id);
    let winUuid = null;
    if (browser.sessions?.getWindowValue) {
        try {
            const val = await browser.sessions.getWindowValue(win.id, WorkspacesSessionJournal.WINDOW_UUID_KEY);
            if (typeof val === 'string' && val) winUuid = val;
        } catch (_) {}
    }
    if (!winUuid) {
        winUuid = crypto.randomUUID();
        if (browser.sessions?.setWindowValue) {
            browser.sessions.setWindowValue(win.id, WorkspacesSessionJournal.WINDOW_UUID_KEY, winUuid).catch(() => {});
        }
    }
    windowUuidMap.set(win.id, winUuid);
    return winUuid;
}

async function ensureTabUuid(tab) {
    if (!tab || tab.id == null || tab.incognito) return null;
    if (tabUuidMap.has(tab.id)) return tabUuidMap.get(tab.id);
    let tabUuid = null;
    if (browser.sessions?.getTabValue && typeof WorkspacesSessionJournal !== 'undefined') {
        try {
            const val = await browser.sessions.getTabValue(tab.id, WorkspacesSessionJournal.TAB_UUID_KEY);
            if (typeof val === 'string' && val) tabUuid = val;
        } catch (_) {}
    }
    if (!tabUuid) {
        tabUuid = crypto.randomUUID();
        if (browser.sessions?.setTabValue && typeof WorkspacesSessionJournal !== 'undefined') {
            browser.sessions.setTabValue(tab.id, WorkspacesSessionJournal.TAB_UUID_KEY, tabUuid).catch(() => {});
        }
    }
    tabUuidMap.set(tab.id, tabUuid);
    return tabUuid;
}

async function reconcileJournalOnStartup() {
    if (!sessionJournal) return;
    try {
        const windows = await browser.windows.getAll({ windowTypes: ['normal'], populate: true });
        const liveWindowUuids = new Set();
        const liveTabUuids = new Set();
        const liveTabs = [];

        for (const win of windows) {
            if (win.incognito) continue;
            const winUuid = await ensureWindowUuid(win);
            if (!winUuid) continue;
            liveWindowUuids.add(winUuid);
            await sessionJournal.upsertWindow({
                windowUuid: winUuid,
                browserWindowId: win.id,
                activeWorkspaceId: currentWorkspaceId || null,
                state: 'open'
            });

            for (const tab of win.tabs || []) {
                if (tab.incognito) continue;
                liveTabs.push(tab);
                const tabUuid = await ensureTabUuid(tab);
                if (!tabUuid) continue;
                liveTabUuids.add(tabUuid);
                await sessionJournal.upsertTab({
                    tabUuid,
                    windowUuid: winUuid,
                    browserTabId: tab.id,
                    workspaceId: tabWorkspaceMap[tab.id] || null,
                    url: tab.pendingUrl || tab.url || '',
                    title: tab.title || '',
                    pinned: !!tab.pinned,
                    index: tab.index
                });
            }
        }

        let recentlyClosed = [];
        if (browser.sessions?.getRecentlyClosed) {
            try {
                recentlyClosed = await browser.sessions.getRecentlyClosed({ maxResults: 25 });
            } catch (_) {}
        }

        pendingSessionRecoveryOffer = await sessionJournal.reconcileStartup({
            liveWindowUuids,
            liveTabUuids,
            liveTabs,
            recentlyClosed,
            workspaces
        });

        if (pendingSessionRecoveryOffer) {
            browser.runtime.sendMessage({
                action: 'SESSION_RECOVERY_UPDATED',
                offer: pendingSessionRecoveryOffer
            }).catch(() => {});
        }
    } catch (e) {
        console.warn('Session journal reconcile failed:', e);
    }
}

async function restoreSessionRecoveryOffer(targetWorkspaceId = null) {
    const offer = pendingSessionRecoveryOffer;
    if (!offer || !sessionJournal) return { success: false, restored: 0 };

    if (!targetWorkspaceId && offer.sessionId && browser.sessions?.restore) {
        try {
            const restoredSession = await browser.sessions.restore(offer.sessionId);
            if (restoredSession && restoredSession.window) {
                await rebuildTabWorkspaceMapFromOpenTabs();
                for (const tab of restoredSession.window.tabs || []) {
                    await ensureTabUuid(tab);
                }
                if (typeof restoredSession.window.id === 'number' && currentWorkspaceId && !isAllTabsMode) {
                    await repairWorkspaceVisibility(currentWorkspaceId, { allowActivate: false, windowId: restoredSession.window.id });
                    if (tabProtection) await tabProtection.syncWindow(restoredSession.window.id);
                }
                await sessionJournal.dismissWindows(offer.windowUuids);
                pendingSessionRecoveryOffer = null;
                browser.runtime.sendMessage({ action: 'SESSION_RECOVERY_UPDATED', offer: null }).catch(() => {});
                return { success: true, restored: offer.totalTabs, usedNativeSession: true };
            }
        } catch (_) {}
    }

    const groupsToRestore = targetWorkspaceId
        ? (offer.groups || []).filter(g => g.workspaceId === targetWorkspaceId)
        : (offer.groups || []);
    if (groupsToRestore.length === 0) {
        return { success: false, restored: 0 };
    }

    let targetWinId;
    try {
        const currentWin = await browser.windows.getLastFocused({ windowTypes: ['normal'] }).catch(() => null)
            || await browser.windows.getCurrent();
        targetWinId = currentWin?.id;
    } catch (_) {}

    let restoredCount = 0;
    const winUuid = typeof targetWinId === 'number'
        ? (windowUuidMap.get(targetWinId) || await ensureWindowUuid({ id: targetWinId, incognito: false }))
        : null;
    for (const group of groupsToRestore) {
        for (const row of group.tabs || []) {
            if (!row.url || isBlankTabUrlLocal(row.url)) continue;
            const explicitToken = queueExplicitTabWorkspace(row.url, targetWinId, group.workspaceId);
            try {
                const created = await browser.tabs.create({
                    ...(typeof targetWinId === 'number' ? { windowId: targetWinId } : {}),
                    url: row.url,
                    pinned: !!row.pinned,
                    active: false
                });
                const tabUuid = row.tabUuid || crypto.randomUUID();
                tabUuidMap.set(created.id, tabUuid);
                if (browser.sessions?.setTabValue && typeof WorkspacesSessionJournal !== 'undefined') {
                    browser.sessions.setTabValue(created.id, WorkspacesSessionJournal.TAB_UUID_KEY, tabUuid).catch(() => {});
                }
                await assignTabToWorkspace(created.id, group.workspaceId);
                rememberTabMeta(created);
                if (winUuid) {
                    await sessionJournal.upsertTab({
                        tabUuid,
                        windowUuid: winUuid,
                        browserTabId: created.id,
                        workspaceId: group.workspaceId,
                        url: row.url,
                        title: row.title || '',
                        pinned: !!row.pinned,
                        index: created.index
                    });
                }
                restoredCount++;
            } catch (_) {
                cancelExplicitTabWorkspace(explicitToken);
            }
        }
    }

    await saveState({ force: true });
    if (typeof targetWinId === 'number' && !isAllTabsMode && currentWorkspaceId) {
        await repairWorkspaceVisibility(currentWorkspaceId, { allowActivate: false, windowId: targetWinId });
        if (tabProtection) await tabProtection.syncWindow(targetWinId);
    }

    if (targetWorkspaceId) {
        const remainingGroups = (offer.groups || []).filter(g => g.workspaceId !== targetWorkspaceId);
        if (remainingGroups.length === 0) {
            await sessionJournal.dismissWindows(offer.windowUuids);
            pendingSessionRecoveryOffer = null;
        } else {
            const totalTabs = remainingGroups.reduce((sum, g) => sum + (Array.isArray(g.tabs) ? g.tabs.length : 0), 0);
            pendingSessionRecoveryOffer = {
                ...offer,
                sessionId: null,
                totalTabs,
                workspaceCount: remainingGroups.length,
                groups: remainingGroups
            };
        }
    } else {
        await sessionJournal.dismissWindows(offer.windowUuids);
        pendingSessionRecoveryOffer = null;
    }

    browser.runtime.sendMessage({
        action: 'SESSION_RECOVERY_UPDATED',
        offer: pendingSessionRecoveryOffer
    }).catch(() => {});
    return { success: true, restored: restoredCount, offer: pendingSessionRecoveryOffer };
}

async function rebuildTabWorkspaceMapFromOpenTabs() {
    const tabs = await browser.tabs.query({});
    const rebuiltMap = {};
    const preferredFallback = resolveExistingWorkspaceId(currentWorkspaceId)
        || resolveExistingWorkspaceId(lastActiveWsId)
        || (workspaces.length > 0 ? workspaces[0].id : null);

    // Track how many restored tabs we could actually re-identify vs. how many were unknown
    // ("orphans"). A handful of orphans among otherwise-recognized tabs is normal (e.g. a tab
    // whose session value never got written). But if EVERY tab is an orphan, that is not a
    // couple of stray tabs — it means tab/session tracking data was lost wholesale (private
    // browsing, "never remember history", a forced/unclean shutdown, a fresh profile, etc.).
    let consideredCount = 0;
    let resolvedCount = 0;

    for (const tab of tabs) {
        rememberTabMeta(tab);
        if (browser.sessions && browser.sessions.getTabValue) {
            try {
                const identity = await browser.sessions.getTabValue(tab.id, 'syncIdentity');
                if (identity && identity.url && (!identity.actualUrl || identity.actualUrl === tab.url || tab.status === 'loading')) {
                    tabIntendedUrl[tab.id] = identity.url;
                    if (identity.settled) settledSyncTabs.add(tab.id);
                }
                const instanceId = await browser.sessions.getTabValue(tab.id, 'workspacesSyncTabId');
                if (typeof instanceId === 'string') tabSyncInstanceIds.set(tab.id, instanceId);
            } catch (e) { /* sessions unavailable */ }
        }

        // Tabs mid-assignment: keep memory only; do not trust session (may be provisional Main).
        if (pendingTabAssignments.has(tab.id)) {
            const pendingWs = resolveExistingWorkspaceId(tabWorkspaceMap[tab.id]);
            if (pendingWs) rebuiltMap[tab.id] = pendingWs;
            continue;
        }

        consideredCount++;

        const sessionWorkspaceId = resolveExistingWorkspaceId(await getSessionWorkspace(tab.id));
        if (sessionWorkspaceId) {
            rebuiltMap[tab.id] = sessionWorkspaceId;
            setSessionWorkspace(tab.id, sessionWorkspaceId);
            resolvedCount++;
            continue;
        }

        const legacyWorkspaceId = resolveExistingWorkspaceId(tabWorkspaceMap[tab.id]);
        if (legacyWorkspaceId) {
            rebuiltMap[tab.id] = legacyWorkspaceId;
            setSessionWorkspace(tab.id, legacyWorkspaceId);
            resolvedCount++;
            continue;
        }

        if (preferredFallback) {
            rebuiltMap[tab.id] = preferredFallback;
            setSessionWorkspace(tab.id, preferredFallback);
        }
    }

    tabWorkspaceMap = rebuiltMap;

    // Rebuild active-tab memory carefully:
    // NEVER reset every workspace to "first tab in query order" — that made switching back
    // to a workspace jump to its leftmost tab ~every time the background woke and rebuilt.
    // Preserve remembered IDs that still point at open tabs in the same workspace; let the
    // currently active tab win for its workspace; only fill gaps for workspaces with no memory.
    const openTabIds = new Set(tabs.map(t => t.id));
    const rebuiltActiveMap = {};

    for (const [wsId, rawId] of Object.entries(workspaceActiveTabMap || {})) {
        const tabId = typeof rawId === 'number' ? rawId : parseInt(rawId, 10);
        if (!Number.isFinite(tabId)) continue;
        if (!openTabIds.has(tabId)) continue;
        if (tabWorkspaceMap[tabId] !== wsId) continue;
        rebuiltActiveMap[wsId] = tabId;
    }

    for (const tab of tabs) {
        if (!tab.active) continue;
        const wsId = tabWorkspaceMap[tab.id];
        if (wsId) rebuiltActiveMap[wsId] = tab.id;
    }

    // Gap-fill: prefer most recently accessed tab in that workspace (not leftmost).
    const bestByWs = {};
    for (const tab of tabs) {
        const wsId = tabWorkspaceMap[tab.id];
        if (!wsId || rebuiltActiveMap[wsId]) continue;
        const prev = bestByWs[wsId];
        if (!prev || (tab.lastAccessed || 0) > (prev.lastAccessed || 0)) {
            bestByWs[wsId] = tab;
        }
    }
    for (const [wsId, tab] of Object.entries(bestByWs)) {
        rebuiltActiveMap[wsId] = tab.id;
    }

    workspaceActiveTabMap = rebuiltActiveMap;

    // Safety net: never silently funnel every single restored tab into one workspace when we
    // have zero real evidence of where any of them belong — that is exactly what produced
    // reports like "I woke up and ALL my tabs were in workspace 4, which I never even opened".
    // Fail safe into All Tabs mode instead: nothing gets hidden/hidden-away, the user sees
    // everything they had, and can re-sort tabs into workspaces manually when data is missing.
    if (consideredCount > 1 && resolvedCount === 0 && workspaces.length > 1) {
        isAllTabsMode = true;
        if (currentWorkspaceId) lastActiveWsId = currentWorkspaceId;
        currentWorkspaceId = null;
        addLog(
            'SAFE_MODE_ALL_TABS',
            `Workspace assignment for ${consideredCount} restored tab(s) could not be recovered (browser/session data was lost) — switched to All Tabs so nothing appears hidden or moved.`,
            null
        );
    }
}

const STATE_KEYS = ['currentWorkspaceId', 'tabWorkspaceMap', 'workspaces', 'workspaceActiveTabMap', 'isAllTabsMode', 'actionLogs', 'lastActiveWsId', 'toolbarIconMode', 'workspaceThemeParts', 'userBaseFirefoxTheme', 'lastAppliedWorkspacesTheme', 'devicePrefersDark'];

// Initialize state on startup
browser.storage.local.get(STATE_KEYS).then(async (res) => {
    try {
        if (window.initI18n) await window.initI18n();

        if (!('workspaces' in res) || res.workspaces == null) {
            workspaces = getLocalizedDefaults();
            await browser.storage.local.set({ workspaces });
            applyStorageSnapshot(res);
            // keep the defaults we just wrote (applyStorageSnapshot ignores missing workspaces key)
        } else {
            applyStorageSnapshot(res);
        }

        normalizeLoadedWorkspaceSelection();
        await rebuildTabWorkspaceMapFromOpenTabs();
        await enforceNoCloseOnLastTabSetting();

        // Strictly rely on Firefox native session restore (as in stable commit 8479da3).
        // Remove any remnant crash recovery snapshots so they never cause duplicates or orphan tabs.
        browser.storage.local.remove('crashRecoverySnapshot').catch(() => {});

        // Merge any storage writes that happened while we were loading (sidebar switch, etc.),
        // but preserve the newly rebuilt tabWorkspaceMap and workspaceActiveTabMap.
        while (pendingStoragePatches.length > 0) {
            applyStorageSnapshot(pendingStoragePatches.shift(), { preserveTabMaps: true });
        }
        const fresh = await browser.storage.local.get(STATE_KEYS);
        applyStorageSnapshot(fresh, { preserveTabMaps: true });
        normalizeLoadedWorkspaceSelection();

        await saveState({ force: true });
        isStateReadyForIcons = true;
        updateContextMenus();
        await captureBaseFirefoxThemeIfNeeded();
        await applyActiveWorkspaceTheme();
        await updateToolbarActionAppearance();
        await updateSyncActionBadge();

        // Soft visibility repair across all normal browser windows — never force-activate on wake (focus steal).
        if (!isAllTabsMode && currentWorkspaceId) {
            try {
                const windows = await browser.windows.getAll({ windowTypes: ['normal'] });
                for (const win of windows) {
                    await repairWorkspaceVisibility(currentWorkspaceId, { allowActivate: false, windowId: win.id });
                }
            } catch (e) {
                await repairWorkspaceVisibility(currentWorkspaceId, { allowActivate: false });
            }
        }
        await reconcileJournalOnStartup();
    } finally {
        isStateReadyForIcons = true;
        isInitializingState = false;
        if (resolveInitReady) resolveInitReady();
        await flushPendingInitActions();
        if (tabProtection) {
            tabProtection.syncAllWindows().catch(() => {});
        }
    }
});

// Keyboard command handler
browser.commands.onCommand.addListener(async (command) => {
    if (command.startsWith("switch_workspace_")) {
        await initReadyPromise;
        const index = parseInt(command.replace("switch_workspace_", ""), 10) - 1;
        
        const res = await browser.storage.local.get('workspaces');
        const currentWorkspaces = (res.workspaces && res.workspaces.length > 0)
            ? res.workspaces
            : workspaces;
        
        if (index >= 0 && index < currentWorkspaces.length) {
            const targetWs = currentWorkspaces[index];
            await switchWorkspace(targetWs.id);
        }
    } else if (command.startsWith("move_to_workspace_")) {
        await initReadyPromise;
        const index = parseInt(command.replace("move_to_workspace_", ""), 10) - 1;

        const res = await browser.storage.local.get(['workspaces', 'moveTabsFollowTarget']);
        const currentWorkspaces = (res.workspaces && res.workspaces.length > 0)
            ? res.workspaces
            : workspaces;

        if (index >= 0 && index < currentWorkspaces.length) {
            const targetWs = currentWorkspaces[index];
            const activeTabs = await browser.tabs.query({ active: true, lastFocusedWindow: true });
            const activeTab = activeTabs[0];
            if (activeTab) {
                await moveTabsToWorkspaceByHotkey(activeTab, targetWs.id, res.moveTabsFollowTarget === true);
            }
        }
    }
});

// Save current state to local storage
function saveState(options = {}) {
    // Cold wake: listeners can fire before storage is loaded. Default memory is Main —
    // persisting that would overwrite the real current workspace and steal focus.
    if (isInitializingState && !options.force) {
        return Promise.resolve();
    }
    const payload = { currentWorkspaceId, tabWorkspaceMap, workspaceActiveTabMap, isAllTabsMode };
    if (lastActiveWsId) payload.lastActiveWsId = lastActiveWsId;
    return browser.storage.local.set(payload);
}

// Track tab activation to update active tab map and synchronize successor-activated workspaces
browser.tabs.onActivated.addListener(async (activeInfo) => {
    if (isInitializingState || isRestoringData || isSwitchingWorkspace || workspacePinChanges) return;

    const tabId = activeInfo.tabId;
    const mapped = resolveExistingWorkspaceId(tabWorkspaceMap[tabId]);
    const wasProtectedTarget = tabProtection ? tabProtection.consumeManagedTarget(tabId) : false;

    if (!isAllTabsMode && currentWorkspaceId && mapped && mapped !== currentWorkspaceId) {
        if (wasProtectedTarget) {
            workspaceActiveTabMap[mapped] = tabId;
            await switchWorkspace(mapped, true, { windowId: activeInfo.windowId });
            return;
        }
        try {
            const tab = await browser.tabs.get(tabId);
            if (tab && !tab.hidden) {
                workspaceActiveTabMap[mapped] = tabId;
                await switchWorkspace(mapped, true, { windowId: activeInfo.windowId });
                return;
            }
        } catch (_) {}
        return;
    }
    const wsId = mapped || resolveExistingWorkspaceId(currentWorkspaceId);
    if (!wsId) return;

    workspaceActiveTabMap[wsId] = tabId;
    saveState();
    if (!isAllTabsMode && tabProtection && typeof activeInfo.windowId === 'number') {
        tabProtection.syncWindow(activeInfo.windowId).catch(() => {});
    }
});

let isSwitchingWorkspace = false;
let pendingWorkspaceSwitch = null;

const WORKSPACE_PIN_KEY = 'workspacesParkedPin';
let workspacePinChanges = 0;

async function readWorkspacePins(tabs) {
    const { sharedPinnedTabs, sharedTabGroups } = await browser.storage.local.get(['sharedPinnedTabs', 'sharedTabGroups']);
    const saved = new Map();
    if (browser.sessions?.getTabValue) {
        await Promise.all(tabs.map(async tab => {
            const entry = await browser.sessions.getTabValue(tab.id, WORKSPACE_PIN_KEY).catch(() => null);
            if (entry && Number.isFinite(entry.order)) saved.set(tab.id, entry);
        }));
    }
    const groups = new Map();
    if (sharedTabGroups === true && typeof WorkspacesGroupVisibility !== 'undefined') {
        const visibility = WorkspacesGroupVisibility.create(browser);
        await Promise.all(tabs.map(async tab => {
            const owner = tabWorkspaceMap[tab.id];
            if (!owner) return;
            if (tab.groupId >= 0) {
                groups.set(tab.id, owner);
            } else {
                const meta = await visibility.getSavedMetadata(tab.id);
                if (meta?.workspaceId === owner) groups.set(tab.id, owner);
            }
        }));
    }
    return { shared: sharedPinnedTabs === true, saved, groups };
}

async function prepareWorkspacePinsForHide(tabs, ids, pins) {
    const pinned = new Map(tabs.filter(tab => tab.pinned).map(tab => [tab.id, tab]));
    if (pins.shared) return ids.filter(id => !pinned.has(id) && !pins.saved.has(id));

    const safe = new Set(ids);
    ++workspacePinChanges;
    try {
        for (const id of ids) {
            const tab = pinned.get(id);
            if (!tab) continue;
            try {
                const live = await browser.tabs.get(id);
                if (live.active) {
                    safe.delete(id);
                    continue;
                }
                if (!live.pinned) continue;
                if (!pins.saved.has(id)) {
                    const entry = { workspaceId: tabWorkspaceMap[id], order: tab.index };
                    await browser.sessions.setTabValue(id, WORKSPACE_PIN_KEY, entry);
                    pins.saved.set(id, entry);
                }
                await browser.tabs.update(id, { pinned: false });
            } catch (error) {
                console.warn('Could not park a pinned workspace tab', error);
                safe.delete(id);
            }
        }
    } finally {
        --workspacePinChanges;
    }
    return ids.filter(id => safe.has(id));
}

async function restoreWorkspacePins(tabs, pins, workspaceId) {
    const ordered = tabs.filter(tab => pins.saved.has(tab.id)
        && (pins.shared || workspaceId == null || tabWorkspaceMap[tab.id] === workspaceId))
        .sort((a, b) => pins.saved.get(a.id).order - pins.saved.get(b.id).order || a.index - b.index);
    ++workspacePinChanges;
    try {
        for (const tab of ordered) {
            try {
                await browser.tabs.show(tab.id);
                await browser.tabs.update(tab.id, { pinned: true });
                const { order } = pins.saved.get(tab.id);
                if (!pins.shared && workspaceId != null) {
                    const pinned = await browser.tabs.query({ windowId: tab.windowId, pinned: true });
                    const index = order === Number.MAX_SAFE_INTEGER ? pinned.length - 1 : Math.min(order, pinned.length - 1);
                    if (index >= 0) await browser.tabs.move(tab.id, { index });
                }
                await browser.sessions.removeTabValue(tab.id, WORKSPACE_PIN_KEY);
            } catch (error) {
                console.warn('Could not restore a pinned workspace tab', error);
            }
        }
    } finally {
        --workspacePinChanges;
    }
}


async function restoreSharedWorkspaceGroups(visibility, groups, workspaceId) {
    if (!visibility || groups.size === 0) return;
    const byOwner = new Map();
    for (const [id, owner] of groups) {
        if (owner === workspaceId) continue;
        if (!byOwner.has(owner)) byOwner.set(owner, []);
        byOwner.get(owner).push(id);
    }
    for (const [owner, ids] of byOwner) {
        try {
            const live = (await Promise.all(ids.map(id => browser.tabs.get(id).catch(() => null)))).filter(Boolean);
            const hidden = live.filter(tab => tab.hidden).map(tab => tab.id);
            if (hidden.length) await browser.tabs.show(hidden);
            if (live.some(tab => tab.groupId == null || tab.groupId < 0)) {
                await visibility.restoreVisible(live.map(tab => tab.id), owner);
            }
        } catch (error) {
            console.warn('Could not show a shared workspace group', error);
        }
    }
}

// Repair show/hide after background wake without forcing a different active tab.
async function repairWorkspaceVisibility(workspaceId, options = {}) {
    if (!workspaceId || isAllTabsMode) return;

    const allowActivate = options.allowActivate === true;
    const windowId = options.windowId;
    const tabQuery = typeof windowId === 'number' ? { windowId } : { currentWindow: true };

    const tabs = await browser.tabs.query(tabQuery);
    const pins = await readWorkspacePins(tabs);
    const toShow = [];
    const toHide = [];

    for (const tab of tabs) {
        if (pins.groups.has(tab.id) && tabWorkspaceMap[tab.id] !== workspaceId) continue;
        if (pins.shared && (tab.pinned || pins.saved.has(tab.id)) && tabWorkspaceMap[tab.id] !== workspaceId) continue;
        let ws = tabWorkspaceMap[tab.id];
        if (!ws) {
            // Do not auto-claim orphans on wake — that migrates lost tabs into the wrong space.
            toHide.push(tab.id);
            continue;
        }

        if (ws === workspaceId) {
            toShow.push(tab.id);
        } else {
            toHide.push(tab.id);
        }
    }

    if (toShow.length > 0) {
        try { await browser.tabs.show(toShow); } catch (e) {}
    }

    const groupVisibility = typeof WorkspacesGroupVisibility !== 'undefined'
        ? WorkspacesGroupVisibility.create(browser)
        : null;
    if (allowActivate) {
        const activeQuery = typeof windowId === 'number'
            ? { active: true, windowId }
            : { active: true, currentWindow: true };
        const [active] = await browser.tabs.query(activeQuery);
        const activeBelongsHere = active && tabWorkspaceMap[active.id] === workspaceId;

        if (!activeBelongsHere) {
            let tabToActivate = pickBestWorkspaceTabId(
                tabs.filter(t => toShow.includes(t.id)),
                workspaceId,
                [workspaceActiveTabMap[workspaceId]], pins.saved
            );
            if (tabToActivate) {
                try {
                    await browser.tabs.update(tabToActivate, { active: true });
                    workspaceActiveTabMap[workspaceId] = tabToActivate;
                } catch (e) {}
            }
        }
    }

    if (toHide.length > 0) {
        const activeQuery = typeof windowId === 'number'
            ? { active: true, windowId }
            : { active: true, currentWindow: true };
        const [stillActive] = await browser.tabs.query(activeQuery);
        let hideList = await prepareWorkspacePinsForHide(tabs, toHide, pins);
        if (stillActive && hideList.includes(stillActive.id)) {
            hideList = hideList.filter(id => id !== stillActive.id);
        }
        if (hideList.length > 0 && groupVisibility) {
            const membersByGroup = new Map();
            for (const tab of tabs) {
                if (tab.groupId == null || tab.groupId < 0) continue;
                if (!membersByGroup.has(tab.groupId)) membersByGroup.set(tab.groupId, []);
                membersByGroup.get(tab.groupId).push(tab.id);
            }
            const prepared = await groupVisibility.prepareForHide(hideList, id => tabWorkspaceMap[id]);
            const unsafeGroupIds = new Set([...prepared.skipped, ...prepared.errors].map(item => item.groupId));
            if (unsafeGroupIds.size) {
                const unsafeTabs = new Set([...unsafeGroupIds].flatMap(id => membersByGroup.get(id) || []));
                hideList = hideList.filter(id => !unsafeTabs.has(id));
            }
        }
        if (hideList.length > 0) {
            try { await browser.tabs.hide(hideList); } catch (e) {}
        }
    }

    if (groupVisibility && toShow.length > 0) {
        try { await groupVisibility.restoreVisible(toShow, workspaceId); } catch (e) {}
    }

    await restoreSharedWorkspaceGroups(groupVisibility, pins.groups, workspaceId);
    await restoreWorkspacePins(tabs, pins, workspaceId);

    saveState({ force: !isInitializingState });
    if (tabProtection && !isInitializingState) {
        await tabProtection.syncWindow(windowId);
    }
}

function normalizeTabId(rawId) {
    if (typeof rawId === 'number' && Number.isFinite(rawId)) return rawId;
    const n = parseInt(rawId, 10);
    return Number.isFinite(n) ? n : null;
}

function pickBestWorkspaceTabId(tabs, workspaceId, preferredIds, parkedPins = new Map()) {
    const preferred = Array.isArray(preferredIds) ? preferredIds : [preferredIds];
    for (const raw of preferred) {
        const id = normalizeTabId(raw);
        if (id == null) continue;
        const tab = tabs.find(t => t.id === id);
        if (tab && tabWorkspaceMap[id] === workspaceId) return id;
    }

    const ordinary = tabs.filter(tab => tabWorkspaceMap[tab.id] === workspaceId && !tab.pinned && !parkedPins.has(tab.id));
    if (ordinary.length) tabs = ordinary;
    let bestId = null;
    let bestAccessed = -1;
    for (const tab of tabs) {
        if (tabWorkspaceMap[tab.id] !== workspaceId) continue;
        const accessed = tab.lastAccessed || 0;
        if (accessed >= bestAccessed) {
            bestAccessed = accessed;
            bestId = tab.id;
        }
    }
    return bestId;
}

// Switch active workspace
async function switchWorkspace(workspaceId, preserveActiveTab = false, options = {}) {
    if (isSwitchingWorkspace) {
        pendingWorkspaceSwitch = { workspaceId, preserveActiveTab, options };
        return;
    }
    isSwitchingWorkspace = true;

    const windowId = (options && typeof options.windowId === 'number') ? options.windowId : undefined;
    const tabQuery = typeof windowId === 'number' ? { windowId } : { currentWindow: true };
    const activeQuery = typeof windowId === 'number'
        ? { active: true, windowId }
        : { active: true, currentWindow: true };
    const groupVisibility = typeof WorkspacesGroupVisibility !== 'undefined'
        ? WorkspacesGroupVisibility.create(browser)
        : null;

    try {
    if (currentWorkspaceId) {
        const [currentTab] = await browser.tabs.query(activeQuery);
        if (currentTab) {
            const mapped = resolveExistingWorkspaceId(tabWorkspaceMap[currentTab.id]);
            // Only remember this tab for the workspace we are leaving if it actually belongs there.
            // (A keepVisible group tab / race must not overwrite the real last-active memory.)
            if (mapped === currentWorkspaceId) {
                workspaceActiveTabMap[currentWorkspaceId] = currentTab.id;
            }
        }
    }
    
    await saveState();

    currentWorkspaceId = workspaceId;
    isAllTabsMode = false;
    if (workspaceId) lastActiveWsId = workspaceId;
    await saveState();
    
    const tabs = await browser.tabs.query(tabQuery);
    const pins = await readWorkspacePins(tabs);
    
    const toShow = [];
    const toHide = [];
    let hasWorkspaceTabs = false;
    
    if (!currentWorkspaceId) {
        if (tabs.length > 0) {
            await browser.tabs.show(tabs.map(t => t.id));
        }
        return;
    }
    
    for (const tab of tabs) {
        if (pins.groups.has(tab.id) && tabWorkspaceMap[tab.id] !== workspaceId) continue;
        if (pins.shared && (tab.pinned || pins.saved.has(tab.id)) && tabWorkspaceMap[tab.id] !== workspaceId) continue;
        let ws = tabWorkspaceMap[tab.id];

        if (!ws) {
            if (pendingTabAssignments.has(tab.id)) {
                // Race with onCreated — do not claim into previous/Main; hide until assignment finishes.
                toHide.push(tab.id);
                continue;
            }
            // Unassigned tabs (orphans not in map) must be hidden regardless of visibility.
            // Never adopt visible orphans into current workspace: they may belong to another workspace
            // temporarily revealed via SHOW_ALL_TABS. onCreated and repairVisibility properly assign tabs.
            toHide.push(tab.id);
            continue;
        }

        if (ws === currentWorkspaceId) {
            hasWorkspaceTabs = true;
        }
        
        if (ws === currentWorkspaceId) {
            toShow.push(tab.id);
        } else {
            toHide.push(tab.id);
        }
    }
    
    if (!hasWorkspaceTabs) {
        const createOpts = typeof windowId === 'number'
            ? { windowId, active: true }
            : { active: true };
        const newTab = await browser.tabs.create(createOpts);
        toShow.push(newTab.id);
        pendingTabAssignments.add(newTab.id);
        assignTabToWorkspace(newTab.id, currentWorkspaceId);
        pendingTabAssignments.delete(newTab.id);
        rememberTabMeta(newTab);
        workspaceActiveTabMap[currentWorkspaceId] = newTab.id;
    }
    
    saveState();
    
    if (toShow.length > 0) {
        try { await browser.tabs.show(toShow); } catch(e) {}

        let tabToActivate = null;
        const [activeNow] = await browser.tabs.query(activeQuery);
        const activeBelongsHere = activeNow && tabWorkspaceMap[activeNow.id] === workspaceId && toShow.includes(activeNow.id);

        if (!preserveActiveTab || !activeBelongsHere) {
            const remembered = normalizeTabId(workspaceActiveTabMap[workspaceId]);
            tabToActivate = pickBestWorkspaceTabId(
                tabs.filter(t => toShow.includes(t.id)),
                workspaceId,
                [remembered], pins.saved
            );

            if (tabToActivate && toShow.includes(tabToActivate) && tabWorkspaceMap[tabToActivate] === workspaceId) {
                try {
                    await browser.tabs.update(tabToActivate, { active: true });
                    workspaceActiveTabMap[workspaceId] = tabToActivate;
                } catch(e) {}
            }
        } else if (activeNow) {
            workspaceActiveTabMap[workspaceId] = activeNow.id;
        }
    }

    if (toHide.length > 0) {
        const [activeTab] = await browser.tabs.query(activeQuery);
        if (activeTab && toHide.includes(activeTab.id)) {
            const fallback = pickBestWorkspaceTabId(
                tabs.filter(t => toShow.includes(t.id)),
                workspaceId,
                [workspaceActiveTabMap[workspaceId]], pins.saved
            );
            if (fallback) {
                try { await browser.tabs.update(fallback, { active: true }); } catch(e) {}
            }
        }

        const [stillActive] = await browser.tabs.query(activeQuery);
        if (stillActive && toHide.includes(stillActive.id)) {
            const idx = toHide.indexOf(stillActive.id);
            if (idx > -1) toHide.splice(idx, 1);
        }
        
        let hideList = await prepareWorkspacePinsForHide(tabs, toHide, pins);
        if (groupVisibility && hideList.length > 0) {
            const membersByGroup = new Map();
            for (const tab of tabs) {
                if (tab.groupId == null || tab.groupId < 0) continue;
                if (!membersByGroup.has(tab.groupId)) membersByGroup.set(tab.groupId, []);
                membersByGroup.get(tab.groupId).push(tab.id);
            }
            const prepared = await groupVisibility.prepareForHide(hideList, id => tabWorkspaceMap[id]);
            const unsafeGroupIds = new Set([...prepared.skipped, ...prepared.errors].map(item => item.groupId));
            if (unsafeGroupIds.size) {
                const unsafeTabs = new Set([...unsafeGroupIds].flatMap(id => membersByGroup.get(id) || []));
                hideList = hideList.filter(id => !unsafeTabs.has(id));
            }
        }
        if (hideList.length > 0) {
            const [activeBeforeHide] = await browser.tabs.query(activeQuery);
            if (activeBeforeHide && hideList.includes(activeBeforeHide.id)) {
                hideList = hideList.filter(id => id !== activeBeforeHide.id);
            }
            if (hideList.length > 0) {
                try { await browser.tabs.hide(hideList); } catch(e) {}
            }
        }
    }
    if (groupVisibility && toShow.length > 0) {
        try { await groupVisibility.restoreVisible(toShow, workspaceId); } catch(e) {}
    }
    await restoreSharedWorkspaceGroups(groupVisibility, pins.groups, workspaceId);
    await restoreWorkspacePins(tabs, pins, workspaceId);
    await saveState();
    if (typeof applyActiveWorkspaceTheme === 'function') {
        await applyActiveWorkspaceTheme(windowId);
    }
    if (typeof updateToolbarActionAppearance === 'function') {
        await updateToolbarActionAppearance();
    }
    if (typeof updateSyncActionBadge === 'function') {
        await updateSyncActionBadge();
    }
    } finally {
        isSwitchingWorkspace = false;
        if (pendingWorkspaceSwitch) {
            const next = pendingWorkspaceSwitch;
            pendingWorkspaceSwitch = null;
            switchWorkspace(next.workspaceId, next.preserveActiveTab, next.options || {});
        } else if (typeof tabProtection !== 'undefined' && tabProtection && !isAllTabsMode && !isInitializingState) {
            tabProtection.syncWindow(windowId).catch(() => {});
        }
    }
}

// Move specified tabs to the end of the list
async function moveTabsToEnd(tabIds) {
    if (!tabIds || tabIds.length === 0) return;
    try {
        await browser.tabs.move(tabIds, { index: -1 });
    } catch (e) {
    }
}

let contextMenuQueue = Promise.resolve();
let lastContextMenuSignature = null;
let lastHighlightedTabCount = 1;
const menuIconDataUrlCache = new Map();

function createMenuItemSafe(menuAPI, opts) {
    return new Promise((resolve) => {
        const payload = { ...opts };
        let settled = false;
        const finish = (ok) => {
            if (!settled) {
                settled = true;
                resolve(ok);
            }
        };
        const onCreated = () => {
            const err = browser.runtime.lastError;
            if (!err) {
                finish(true);
                return;
            }
            if (payload.icons) {
                const withoutIcons = { ...payload };
                delete withoutIcons.icons;
                try {
                    const retryRet = menuAPI.create(withoutIcons, () => finish(!browser.runtime.lastError));
                    if (retryRet && typeof retryRet.then === 'function') {
                        retryRet.then(() => finish(true), () => finish(false));
                    }
                } catch (_) {
                    finish(false);
                }
            } else {
                finish(false);
            }
        };
        try {
            const ret = menuAPI.create(payload, onCreated);
            if (ret && typeof ret.then === 'function') {
                ret.then(() => finish(true), () => finish(false));
            }
        } catch (_) {
            if (payload.icons) {
                const withoutIcons = { ...payload };
                delete withoutIcons.icons;
                try {
                    const retryRet = menuAPI.create(withoutIcons, () => finish(!browser.runtime.lastError));
                    if (retryRet && typeof retryRet.then === 'function') {
                        retryRet.then(() => finish(true), () => finish(false));
                    }
                } catch (_) {
                    finish(false);
                }
            } else {
                finish(false);
            }
        }
    });
}

async function resolveWorkspaceMenuIcons(ws, inkColor, supportsItemIcons) {
    if (!supportsItemIcons || !ws?.icon || !ws.icon.startsWith('img:')) return null;
    if (typeof renderWorkspaceMenuIcons === 'function') {
        try {
            return await renderWorkspaceMenuIcons(ws.icon, inkColor);
        } catch (_) {}
    }
    return { "16": ws.icon.substring(4) };
}

// Update context menu items
function updateContextMenus(force = false) {
    const run = contextMenuQueue.then(async () => {
        const menuAPI = browser.menus || browser.contextMenus;
        if (!menuAPI) return;

        // Firefox's `menus` API supports per-item icons (`icons: { "16": ..., "32": ... }`).
        // Tint monochrome PNGs and Tabler SVGs to match the active popup ink color so dark
        // themes keep full contrast, while leaving Chrome contextMenus (no icons option)
        // and full-color brand logos untouched.
        const supportsItemIcons = menuAPI === browser.menus;
        const inkColor = (supportsItemIcons && typeof resolveContextMenuInkColor === 'function')
            ? await resolveContextMenuInkColor().catch(() => '#fbfbfe')
            : '#fbfbfe';
        const list = Array.isArray(workspaces) ? workspaces : [];
        const moveTabLabel = getMessage("moveTab") || 'Move tab to Workspace';
        const moveTabsSample = getMessage("moveTabs", ["2"]) || 'Move 2 Tabs to Workspace';
        const moveGroupLabel = getMessage("moveTabGroup") || 'Move tab group to Workspace';
        const openLinkLabel = getMessage("openLinkInWorkspace") || 'Open link in Workspace';
        const signature = [
            supportsItemIcons ? inkColor : 'no-icons',
            moveTabLabel,
            moveTabsSample,
            moveGroupLabel,
            openLinkLabel,
            ...list.map(ws => `${ws.id}|${ws.name}|${ws.icon || ''}`)
        ].join('\n');

        if (!force && signature === lastContextMenuSignature) return;

        const resolvedIcons = await Promise.all(
            list.map(ws => resolveWorkspaceMenuIcons(ws, inkColor, supportsItemIcons))
        );

        let highlightedCount = lastHighlightedTabCount;
        try {
            const highlighted = await browser.tabs.query({ currentWindow: true, highlighted: true });
            if (Array.isArray(highlighted) && highlighted.length > 0) {
                highlightedCount = highlighted.length;
                lastHighlightedTabCount = highlightedCount;
            }
        } catch (_) {}

        try {
            if (typeof menuAPI.removeAll === 'function') {
                await new Promise((resolve) => {
                    let settled = false;
                    const done = () => {
                        if (!settled) {
                            settled = true;
                            resolve();
                        }
                    };
                    try {
                        const ret = menuAPI.removeAll(done);
                        if (ret && typeof ret.then === 'function') ret.then(done, done);
                    } catch (_) {
                        done();
                    }
                });
            }
        } catch (_) {}

        const parentId = "move-to-workspace";
        const groupParentId = "move-group-to-workspace";
        const openLinkParentId = "open-link-in-workspace";

        const groupOk = await createMenuItemSafe(menuAPI, {
            id: groupParentId,
            title: moveGroupLabel,
            contexts: ["tab"],
            visible: false
        });
        if (groupOk) {
            for (let i = 0; i < list.length; i++) {
                const ws = list[i];
                const title = ws.icon && !ws.icon.startsWith('img:') ? `${ws.icon} ${ws.name}` : ws.name;
                const opts = { id: `move-group-to-${ws.id}`, parentId: groupParentId, contexts: ["tab"], title };
                if (resolvedIcons[i]) opts.icons = resolvedIcons[i];
                await createMenuItemSafe(menuAPI, opts);
            }
        }

        const moveTitle = highlightedCount > 1
            ? getMessage("moveTabs", [highlightedCount.toString()])
            : moveTabLabel;
        const parentOk = await createMenuItemSafe(menuAPI, {
            id: parentId,
            title: moveTitle,
            contexts: ["tab"]
        });
        if (parentOk) {
            for (let i = 0; i < list.length; i++) {
                const ws = list[i];
                const createOpts = {
                    id: `move-to-${ws.id}`,
                    parentId,
                    contexts: ["tab"],
                    title: (!ws.icon?.startsWith('img:') && ws.icon) ? `${ws.icon} ${ws.name}` : ws.name
                };
                if (resolvedIcons[i]) createOpts.icons = resolvedIcons[i];
                await createMenuItemSafe(menuAPI, createOpts);
            }
        }

        const openLinkOk = await createMenuItemSafe(menuAPI, {
            id: openLinkParentId,
            title: openLinkLabel,
            contexts: ["link"]
        });
        if (openLinkOk) {
            for (let i = 0; i < list.length; i++) {
                const ws = list[i];
                const createOpts = {
                    id: `open-link-in-${ws.id}`,
                    parentId: openLinkParentId,
                    contexts: ["link"],
                    title: (!ws.icon?.startsWith('img:') && ws.icon) ? `${ws.icon} ${ws.name}` : ws.name
                };
                if (resolvedIcons[i]) createOpts.icons = resolvedIcons[i];
                await createMenuItemSafe(menuAPI, createOpts);
            }
        }

        lastContextMenuSignature = signature;
    });
    contextMenuQueue = run.catch(() => {});
    return run;
}

// Context menu click listener
const menuAPI = browser.menus || browser.contextMenus;
if (menuAPI && menuAPI.onClicked) {
    menuAPI.onClicked.addListener((info, tab) => {
        if (typeof info.menuItemId === 'string' && info.menuItemId.startsWith('open-link-in-') && info.menuItemId !== 'open-link-in-workspace') {
            const targetWsId = info.menuItemId.slice('open-link-in-'.length);
            runWhenReady(() => openLinkInWorkspace(info, tab, targetWsId)).catch(console.error);
            return;
        }
        if (typeof info.menuItemId === 'string' && info.menuItemId.startsWith('move-group-to-') && info.menuItemId !== 'move-group-to-workspace') {
            runWhenReady(() => moveTabGroupToWorkspace(tab, info.menuItemId.slice('move-group-to-'.length))).catch(console.error);
            return;
        }
        if (typeof info.menuItemId === 'string' && info.menuItemId.startsWith("move-to-")) {
            const targetWsId = info.menuItemId.replace("move-to-", "");
            if (targetWsId !== "workspace") {
                moveTabsToWorkspace(info, tab, targetWsId);
            }
        }
    });
}

if (menuAPI?.onShown && menuAPI?.onHidden && menuAPI.refresh) {
    let menuGeneration = 0;
    menuAPI.onHidden.addListener(() => { menuGeneration++; });
    menuAPI.onShown.addListener(async (info, tab) => {
        const generation = ++menuGeneration;
        const visible = !!(info.contexts?.includes('tab') && tab && Number.isInteger(tab.groupId) && tab.groupId >= 0);
        try {
            await menuAPI.update('move-group-to-workspace', { visible });
            if (generation === menuGeneration) await menuAPI.refresh();
        } catch (_) { /* Menu may have closed or been rebuilt. */ }
    });
}

// Update context menu title based on selected tab count
function updateMenuTitle(tabCount) {
    const menuAPI = browser.menus || browser.contextMenus;
    if (!menuAPI) return;

    if (tabCount > 1) {
        menuAPI.update("move-to-workspace", {
            title: getMessage("moveTabs", [tabCount.toString()])
        }, () => browser.runtime.lastError); 
    } else {
        menuAPI.update("move-to-workspace", {
            title: getMessage("moveTab")
        }, () => browser.runtime.lastError);
    }
}

// Tab selection listener
browser.tabs.onHighlighted.addListener(async (highlightInfo) => {
    lastHighlightedTabCount = Array.isArray(highlightInfo?.tabIds) ? highlightInfo.tabIds.length : 1;
    updateMenuTitle(lastHighlightedTabCount);
});

// Extension installation listener
browser.runtime.onInstalled.addListener(async () => {
    enforceNoCloseOnLastTabSetting();
    updateContextMenus();
    await checkAutoBackupAlarms();
});

// Browser startup listener
browser.runtime.onStartup.addListener(async () => {
    enforceNoCloseOnLastTabSetting();
    updateContextMenus();
    await checkAutoBackupAlarms();
    const res = await browser.storage.local.get('backupOnStartup');
    if (res.backupOnStartup !== false) {
        createAutoBackup('startup');
    }
});

// Move tabs to specified workspace
async function moveTabGroupToWorkspace(tab, targetWsId) {
    if (!tab || !workspaceExists(targetWsId)) return false;
    const clicked = await browser.tabs.get(tab.id);
    if (!Number.isInteger(clicked.groupId) || clicked.groupId < 0) return false;
    const members = await browser.tabs.query({ groupId: clicked.groupId, windowId: clicked.windowId });
    if (!members.length) return false;
    const previous = members.map(member => ({ id: member.id, workspaceId: tabWorkspaceMap[member.id] || null }));
    if (previous.every(member => member.workspaceId === targetWsId)) return true;
    // Do not move tabs in the strip: Firefox can ungroup them when they move.
    for (const member of members) await assignTabToWorkspace(member.id, targetWsId);
    await saveState();
    const sourceIds = [...new Set(previous.map(member => member.workspaceId).filter(Boolean))];
    const sourceNames = sourceIds.map(id => workspaces.find(ws => ws.id === id)?.name || id).join(', ');
    const targetName = workspaces.find(ws => ws.id === targetWsId)?.name || targetWsId;
    addLog('MOVE_TABS', `i18n:logDetailsMoved:${members.length}:${sourceNames}:${targetName}`, {
        type: 'MOVE_GROUP', data: { members: previous, toWsId: targetWsId, windowId: clicked.windowId }
    });
    if (!isAllTabsMode && currentWorkspaceId) {
        await switchWorkspace(currentWorkspaceId, false, { windowId: clicked.windowId });
    }
    return true;
}

async function moveTabsToWorkspace(info, tab, targetWsId) {
    const highlightedTabsQuery = await browser.tabs.query({ highlighted: true, windowId: tab.windowId });
    const highlightedTabs = highlightedTabsQuery.filter(t => tabWorkspaceMap[t.id] === currentWorkspaceId || tabWorkspaceMap[t.id] === undefined);
    
    let tabsToMove = [];
    const isClickedTabHighlighted = highlightedTabs.some(t => t.id === tab.id);
    
    if (isClickedTabHighlighted && highlightedTabs.length > 1) {
        tabsToMove = highlightedTabs;
    } else {
        tabsToMove = [tab];
    }

    const pins = await readWorkspacePins(tabsToMove);
    for (const t of tabsToMove) {
        if (t.pinned || pins.saved.has(t.id)) {
            await browser.sessions.setTabValue(t.id, WORKSPACE_PIN_KEY, { workspaceId: targetWsId, order: Number.MAX_SAFE_INTEGER });
        }
        await assignTabToWorkspace(t.id, targetWsId);
    }
    await saveState();
    
    await moveTabsToEnd(tabsToMove.filter(t => !t.pinned && !pins.saved.has(t.id)).map(t => t.id));

    if (currentWorkspaceId && targetWsId !== currentWorkspaceId) {
        await switchWorkspace(currentWorkspaceId, false, { windowId: tab.windowId });
    } else {
        await restoreWorkspacePins(tabsToMove, await readWorkspacePins(tabsToMove), currentWorkspaceId);
    }
}

async function moveTabsToWorkspaceByHotkey(activeTab, targetWsId, followTarget) {
    if (!activeTab || !targetWsId || targetWsId === currentWorkspaceId) return;

    const highlightedTabsQuery = await browser.tabs.query({ highlighted: true, windowId: activeTab.windowId });
    const highlightedTabs = highlightedTabsQuery.filter(
        t => tabWorkspaceMap[t.id] === currentWorkspaceId || tabWorkspaceMap[t.id] === undefined
    );

    const isActiveHighlighted = highlightedTabs.some(t => t.id === activeTab.id);
    const tabsToMove = (isActiveHighlighted && highlightedTabs.length > 1)
        ? highlightedTabs
        : [activeTab];

    const pins = await readWorkspacePins(tabsToMove);
    for (const t of tabsToMove) {
        if (t.pinned || pins.saved.has(t.id)) {
            await browser.sessions.setTabValue(t.id, WORKSPACE_PIN_KEY, { workspaceId: targetWsId, order: Number.MAX_SAFE_INTEGER });
        }
        await assignTabToWorkspace(t.id, targetWsId);
    }
    if (followTarget) {
        workspaceActiveTabMap[targetWsId] = activeTab.id;
    }
    await saveState();

    await moveTabsToEnd(tabsToMove.filter(t => !t.pinned && !pins.saved.has(t.id)).map(t => t.id));

    if (followTarget) {
        await switchWorkspace(targetWsId, false, { windowId: activeTab.windowId });
        try {
            await browser.tabs.update(activeTab.id, { active: true });
        } catch (_) {}
    } else if (currentWorkspaceId && targetWsId !== currentWorkspaceId) {
        await switchWorkspace(currentWorkspaceId, false, { windowId: activeTab.windowId });
    } else {
        await restoreWorkspacePins(tabsToMove, await readWorkspacePins(tabsToMove), currentWorkspaceId);
    }
}

async function openLinkInWorkspace(info, tab, targetWsId) {
    const url = typeof info?.linkUrl === 'string' ? info.linkUrl.trim() : '';
    if (!url || !workspaceExists(targetWsId)) return false;

    let windowId = (tab && typeof tab.windowId === 'number') ? tab.windowId : undefined;
    if (windowId === undefined) {
        try {
            const lastFocused = await browser.windows.getLastFocused({ windowTypes: ['normal'] });
            if (lastFocused && typeof lastFocused.id === 'number') windowId = lastFocused.id;
        } catch (_) {}
    }

    const explicitToken = queueExplicitTabWorkspace(url, windowId, targetWsId);
    let created = null;
    try {
        created = await browser.tabs.create({
            ...(typeof windowId === 'number' ? { windowId } : {}),
            url,
            active: false
        });
    } catch (err) {
        cancelExplicitTabWorkspace(explicitToken);
        console.warn('Could not open link in workspace:', err);
        return false;
    }

    if (!created || created.id == null) return false;
    const resolvedUrl = (created.url && !isBlankTabUrlLocal(created.url)) ? created.url : (created.pendingUrl || url);
    if (tabWorkspaceMap[created.id] !== targetWsId) {
        await assignTabToWorkspace(created.id, targetWsId);
    }
    rememberTabMeta(created);
    if (resolvedUrl && !isBlankTabUrlLocal(resolvedUrl)) {
        tabUrlCache[created.id] = resolvedUrl;
    }
    if (typeof sessionJournal !== 'undefined' && sessionJournal && !created.incognito) {
        const tabUuid = await ensureTabUuid(created);
        const winUuid = typeof created.windowId === 'number'
            ? (windowUuidMap.get(created.windowId) || await ensureWindowUuid({ id: created.windowId, incognito: false }))
            : null;
        if (tabUuid) {
            await sessionJournal.upsertTab({
                tabUuid,
                windowUuid: winUuid,
                browserTabId: created.id,
                workspaceId: targetWsId,
                url: resolvedUrl,
                title: created.title || '',
                pinned: !!created.pinned,
                index: created.index
            }).catch(() => {});
        }
    }
    if (!isAllTabsMode && currentWorkspaceId && targetWsId !== currentWorkspaceId) {
        await browser.tabs.hide(created.id).catch(() => {});
    }
    if (!isAllTabsMode && typeof tabProtection !== 'undefined' && tabProtection && typeof created.windowId === 'number') {
        await tabProtection.syncWindow(created.windowId).catch(() => {});
    }
    await saveState();
    return true;
}

// New tab creation listener
browser.tabs.onCreated.addListener(async (tab) => {
    if (isRestoringData) return;

    rememberTabMeta(tab);

    const explicitWs = takeExplicitTabWorkspace(tab);
    if (explicitWs) {
        explicitCreatedTabWorkspace.set(tab.id, explicitWs);
    }

    // Provisional sync assignment before any await — prevents switchWorkspace races.
    // During init: memory only (no session) so rebuild cannot cement default Main.
    const provisionalWorkspaceId = resolveNewTabWorkspaceSync(tab);
    pendingTabAssignments.add(tab.id);
    assignTabToWorkspace(tab.id, provisionalWorkspaceId, { persistSession: !isInitializingState });

    let liveTabUuid = null;
    if (sessionJournal && !tab.incognito) {
        liveTabUuid = crypto.randomUUID();
        tabUuidMap.set(tab.id, liveTabUuid);
        const winUuid = windowUuidMap.get(tab.windowId) || null;
        sessionJournal.upsertTab({
            tabUuid: liveTabUuid,
            windowUuid: winUuid,
            browserTabId: tab.id,
            workspaceId: provisionalWorkspaceId,
            url: tab.pendingUrl || tab.url || '',
            title: tab.title || '',
            pinned: !!tab.pinned,
            index: tab.index
        }).catch(() => {});
    }

    try {
        // Background may wake cold: wait until storage/map are loaded before final assign.
        if (isInitializingState) {
            await initReadyPromise;
        }

        // Do NOT use this tab's session value here — for user-opened tabs it is empty or
        // races with our own setTabValue; stale/fallback session was pushing tabs into Main.
        const targetWorkspaceId = await resolveNewTabWorkspaceAsync(tab);

        if (targetWorkspaceId !== tabWorkspaceMap[tab.id]) {
            assignTabToWorkspace(tab.id, targetWorkspaceId);
        } else {
            // Ensure session is persisted after init barrier.
            assignTabToWorkspace(tab.id, targetWorkspaceId, { persistSession: true });
        }
        if (liveTabUuid && browser.sessions?.setTabValue && typeof WorkspacesSessionJournal !== 'undefined') {
            browser.sessions.setTabValue(tab.id, WorkspacesSessionJournal.TAB_UUID_KEY, liveTabUuid).catch(() => {});
        }
        if (sessionJournal && liveTabUuid && !tab.incognito) {
            let winUuid = windowUuidMap.get(tab.windowId) || null;
            if (!winUuid && typeof tab.windowId === 'number') {
                winUuid = await ensureWindowUuid({ id: tab.windowId, incognito: tab.incognito });
                if (winUuid) {
                    await sessionJournal.upsertWindow({
                        windowUuid: winUuid,
                        browserWindowId: tab.windowId,
                        activeWorkspaceId: currentWorkspaceId || null,
                        state: 'open'
                    });
                }
            }
            sessionJournal.upsertTab({
                tabUuid: liveTabUuid,
                windowUuid: winUuid,
                browserTabId: tab.id,
                workspaceId: targetWorkspaceId,
                url: tab.pendingUrl || tab.url || '',
                title: tab.title || '',
                pinned: !!tab.pinned,
                index: tab.index
            }).catch(() => {});
        }
        if (!tabSyncInstanceIds.has(tab.id) && browser.sessions?.setTabValue) {
            const instanceId = `tab:${crypto.randomUUID()}`;
            persistSyncTabInstance(tab.id, instanceId).catch(() => {});
        }
        noteSyncTabUrlAlive(targetWorkspaceId, syncApi() && syncApi().tabSyncIdentity(tab), tabSyncInstanceIds.get(tab.id));

        // Background middle-click must not become the remembered active tab for the workspace.
        let isActiveTab = !!tab.active;
        try {
            const fresh = await browser.tabs.get(tab.id);
            isActiveTab = !!fresh.active;
        } catch (e) {}
        if (targetWorkspaceId && isActiveTab) {
            workspaceActiveTabMap[targetWorkspaceId] = tab.id;
        }
        saveState();

        if (!isAllTabsMode && currentWorkspaceId) {
            try {
                if (targetWorkspaceId === currentWorkspaceId) {
                    await browser.tabs.show(tab.id);
                } else {
                    const windowId = tab.windowId;
                    const query = typeof windowId === 'number'
                        ? { active: true, windowId }
                        : { active: true, currentWindow: true };
                    const [active] = await browser.tabs.query(query);
                    if (!active || active.id !== tab.id) {
                        await browser.tabs.hide(tab.id);
                    }
                }
            } catch (e) {}
        }
        if (!isInitializingState && !isAllTabsMode && tabProtection && typeof tab.windowId === 'number') {
            tabProtection.syncWindow(tab.windowId).catch(() => {});
        }
    } finally {
        explicitCreatedTabWorkspace.delete(tab.id);
        pendingTabAssignments.delete(tab.id);
    }
});

// Keep URL/window cache fresh for journal & crash-recovery snapshots (no await needed on the hot path).
browser.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
    const internalGroupMembershipChange = typeof changeInfo.groupId === 'number'
        && typeof WorkspacesGroupVisibility !== 'undefined'
        && WorkspacesGroupVisibility.consumeInternalTabGroupChange(tabId, changeInfo.groupId);
    if (typeof changeInfo.groupId === 'number' && !isRestoringData && !syncApplyInProgress && !internalGroupMembershipChange) {
        const workspaceId = tabWorkspaceMap[tabId];
        if (workspaceId) {
            // A manual group/ungroup action supersedes any saved fragment from an earlier
            // workspace switch. Keep metadata only when our own regroup operation caused it.
            if (typeof WorkspacesGroupVisibility !== 'undefined') {
                WorkspacesGroupVisibility.create(browser).clearSavedMetadata(tabId);
            }
            bumpWorkspaceRev(workspaceId);
        }
    }
    const previousUrl = tabIntendedUrl[tabId] || tabUrlCache[tabId];
    const navigated = changeInfo.url && (!tabIntendedUrl[tabId] || settledSyncTabs.has(tabId));
    if (navigated && previousUrl && previousUrl !== changeInfo.url && !isRestoringData) {
        const wsId = tabWorkspaceMap[tabId];
        if (wsId) recordTabTombstone(wsId, previousUrl, tabSyncInstanceIds.get(tabId));
        delete tabIntendedUrl[tabId];
        settledSyncTabs.delete(tabId);
        if (browser.sessions && browser.sessions.removeTabValue) {
            browser.sessions.removeTabValue(tabId, 'syncIdentity').catch(() => {});
        }
        if (browser.sessions?.setTabValue) {
            const newInstanceId = `tab:${crypto.randomUUID()}`;
            persistSyncTabInstance(tabId, newInstanceId).catch(() => {});
        }
    }
    if (changeInfo.url || tab.url) {
        tabUrlCache[tabId] = changeInfo.url || tab.url;
    }
    // Keep the requested URL through redirects, including background wake/restart.
    // Only subsequent navigation changes its sync identity.
    if (tabIntendedUrl[tabId] && changeInfo.status === 'complete' && syncApi().isSyncableUrl(tab.url)) {
        settledSyncTabs.add(tabId);
        persistTabSyncIdentity(tabId, tab.url, true);
    }
    if (tab && typeof tab.windowId === 'number') {
        tabWindowMap[tabId] = tab.windowId;
    }
    if (typeof sessionJournal !== 'undefined' && sessionJournal && !tab?.incognito
        && typeof tabUuidMap !== 'undefined' && tabUuidMap.has(tabId)
        && (changeInfo.url || changeInfo.title !== undefined || changeInfo.pinned !== undefined)) {
        sessionJournal.upsertTab({
            tabUuid: tabUuidMap.get(tabId),
            windowUuid: typeof windowUuidMap !== 'undefined' ? (windowUuidMap.get(tab.windowId) || null) : null,
            browserTabId: tabId,
            workspaceId: tabWorkspaceMap[tabId] || null,
            url: changeInfo.url || tab.url || '',
            title: changeInfo.title ?? tab.title ?? '',
            pinned: tab.pinned,
            index: tab.index
        }).catch(() => {});
    }
    // Intentional open/navigate after a peer close: stamp birth > tombstone.
    if (!isRestoringData && navigated && typeof noteSyncTabUrlAlive === 'function') {
        const wsId = tabWorkspaceMap[tabId];
        if (wsId) noteSyncTabUrlAlive(wsId, changeInfo.url, tabSyncInstanceIds.get(tabId));
    }
});

if (browser.tabGroups?.onUpdated?.addListener) {
    browser.tabGroups.onUpdated.addListener(async (group) => {
        if (!group) return;
        const internalGroupUpdate = typeof WorkspacesGroupVisibility !== 'undefined'
            && WorkspacesGroupVisibility.consumeInternalGroupUpdate(group);
        if (internalGroupUpdate || isRestoringData || syncApplyInProgress) return;
        try {
            const query = typeof group.windowId === 'number' ? { windowId: group.windowId } : {};
            const tabs = await browser.tabs.query(query);
            const affectedWorkspaces = new Set(tabs
                .filter(tab => tab.groupId === group.id)
                .map(tab => tabWorkspaceMap[tab.id])
                .filter(Boolean));
            for (const workspaceId of affectedWorkspaces) bumpWorkspaceRev(workspaceId);
        } catch (error) {
            // A later tab/group event can retry; never fail an API event listener outward.
        }
    });
}

if (browser.tabs.onAttached) {
    browser.tabs.onAttached.addListener((tabId, attachInfo) => {
        if (attachInfo && typeof attachInfo.newWindowId === 'number') {
            tabWindowMap[tabId] = attachInfo.newWindowId;
            if (sessionJournal && tabUuidMap.has(tabId)) {
                sessionJournal.upsertTab({
                    tabUuid: tabUuidMap.get(tabId),
                    windowUuid: windowUuidMap.get(attachInfo.newWindowId) || null,
                    browserTabId: tabId,
                    workspaceId: tabWorkspaceMap[tabId] || null,
                    index: attachInfo.newPosition
                }).catch(() => {});
            }
            if (!isInitializingState && !isRestoringData && !isAllTabsMode && tabProtection) {
                tabProtection.syncWindow(attachInfo.newWindowId).catch(() => {});
            }
        }
    });
}

if (browser.tabs?.onMoved?.addListener) {
    browser.tabs.onMoved.addListener((tabId, moveInfo) => {
        if (isInitializingState || isRestoringData || isSwitchingWorkspace) return;
        if (tabProtection && !isAllTabsMode && typeof moveInfo?.windowId === 'number') {
            tabProtection.syncWindow(moveInfo.windowId).catch(() => {});
        }
    });
}

if (browser.tabs?.onDetached?.addListener) {
    browser.tabs.onDetached.addListener((tabId, detachInfo) => {
        if (tabProtection) tabProtection.forgetTab(tabId);
        if (!isInitializingState && !isRestoringData && !isAllTabsMode && tabProtection && typeof detachInfo?.oldWindowId === 'number') {
            tabProtection.syncWindow(detachInfo.oldWindowId).catch(() => {});
        }
    });
}

// Tab replaced listener (for suspended/discarded tabs)
if (browser.tabs.onReplaced) {
    browser.tabs.onReplaced.addListener(async (addedTabId, removedTabId) => {
        if (tabUuidMap.has(removedTabId)) {
            tabUuidMap.set(addedTabId, tabUuidMap.get(removedTabId));
            tabUuidMap.delete(removedTabId);
        }
        const ws = tabWorkspaceMap[removedTabId];
        if (ws) {
            assignTabToWorkspace(addedTabId, ws);
            unassignTab(removedTabId);
            
            if (workspaceActiveTabMap[ws] === removedTabId) {
                workspaceActiveTabMap[ws] = addedTabId;
            }
            saveState();
        }
    });
}

// Tab removal: unmap + keep the window alive if this was the last VISIBLE tab.
// Must stay a single listener so we can snapshot BEFORE clearing maps, then show hidden
// tabs with zero awaits (Firefox closes the window when zero visible tabs remain).
browser.tabs.onRemoved.addListener((tabId, removeInfo) => {
    if (isRestoringData) return;

    const windowId = (removeInfo && typeof removeInfo.windowId === 'number')
        ? removeInfo.windowId
        : tabWindowMap[tabId];

    const closedTabUuid = tabUuidMap.get(tabId);
    const closedWindowUuid = typeof windowId === 'number' ? windowUuidMap.get(windowId) : null;
    tabUuidMap.delete(tabId);
    if (tabProtection) tabProtection.forgetTab(tabId);

    const removedWorkspaceId = tabWorkspaceMap[tabId];
    const closedUrl = tabIntendedUrl[tabId] || tabUrlCache[tabId] || null;
    delete tabIntendedUrl[tabId];
    settledSyncTabs.delete(tabId);
    // 1.18: a real close is a fact that must travel to the other devices, otherwise a
    // union merge brings the tab back on the next exchange, forever.
    if (removedWorkspaceId && !(removeInfo && removeInfo.isWindowClosing) &&
        typeof recordTabTombstone === 'function') {
        recordTabTombstone(removedWorkspaceId, closedUrl, tabSyncInstanceIds.get(tabId));
    }
    tabSyncInstanceIds.delete(tabId);

    if (sessionJournal && closedTabUuid) {
        sessionJournal.recordTabClosed({
            tabUuid: closedTabUuid,
            windowUuid: closedWindowUuid,
            isWindowClosing: Boolean(removeInfo && removeInfo.isWindowClosing)
        }).catch(() => {});
    }

    // Collect siblings BEFORE unassign clears this tab's window mapping.
    const otherIds = getOtherTabIdsInWindow(windowId, tabId);

    unassignTab(tabId);
    if (removedWorkspaceId && workspaceActiveTabMap[removedWorkspaceId] === tabId) {
        delete workspaceActiveTabMap[removedWorkspaceId];
    }
    saveState();

    if (isInitializingState || isAllTabsMode) return;
    if (removeInfo && removeInfo.isWindowClosing) return;
    if (!currentWorkspaceId) return;

    // CRITICAL PATH — must not await anything before keeping at least one VISIBLE tab.
    // Hidden tabs (other workspaces) do NOT prevent Firefox from closing the window.
    // Showing already-present hidden tabs wins the race; tabs.create() often loses it.

    const currentWsOthersHere = otherIds.filter(id => tabWorkspaceMap[id] === currentWorkspaceId);

    if (currentWsOthersHere.length > 0) {
        browser.tabs.show(currentWsOthersHere).catch(() => {});
        if (tabProtection && typeof windowId === 'number') {
            tabProtection.syncWindow(windowId).catch(() => {});
        }
        return;
    }

    if (otherIds.length > 0) {
        browser.tabs.show(otherIds).catch(() => {});
        finishKeepWindowAlive(windowId, otherIds).catch(() => {});
        return;
    }

    // tabWindowMap may be incomplete (temp addon reload, missed events). Also ask the browser
    // which tabs still exist in this window and show them — do not await before create().
    if (typeof windowId === 'number') {
        browser.tabs.query({ windowId }).then((tabs) => {
            const ids = tabs
                .filter(t => t.id !== tabId)
                .map(t => t.id);
            if (ids.length === 0) return;
            browser.tabs.show(ids).catch(() => {});
            finishKeepWindowAlive(windowId, ids).catch(() => {});
        }).catch(() => {});
    }

    const targetWorkspaceId = normalizeWorkspaceId(currentWorkspaceId) || (workspaces[0] ? workspaces[0].id : 'ws_default');
    currentWorkspaceId = targetWorkspaceId;
    const createOpts = typeof windowId === 'number' ? { windowId, active: true } : { active: true };
    browser.tabs.create(createOpts).then((newTab) => {
        pendingTabAssignments.add(newTab.id);
        assignTabToWorkspace(newTab.id, targetWorkspaceId);
        pendingTabAssignments.delete(newTab.id);
        rememberTabMeta(newTab);
        workspaceActiveTabMap[targetWorkspaceId] = newTab.id;
        return saveState();
    }).catch(() => {});
});

async function finishKeepWindowAlive(windowId, otherIds) {
    // Pick a destination workspace that actually owns one of the surviving tabs.
    // Prefer the workspace of the currently active tab (e.g., revealed via successorTabId) first.
    let destination = null;
    if (typeof windowId === 'number') {
        try {
            const [activeTab] = await browser.tabs.query({ active: true, windowId });
            if (activeTab) {
                const activeWs = resolveExistingWorkspaceId(tabWorkspaceMap[activeTab.id]);
                if (activeWs && otherIds.includes(activeTab.id)) {
                    destination = activeWs;
                }
            }
        } catch (_) {}
    }

    if (!destination) {
        const candidates = [lastActiveWsId, currentWorkspaceId].concat(workspaces.map(w => w.id));
        for (const wsId of candidates) {
            if (!wsId) continue;
            if (otherIds.some(id => tabWorkspaceMap[id] === wsId)) {
                destination = wsId;
                break;
            }
        }
    }
    if (!destination) {
        destination = normalizeWorkspaceId(currentWorkspaceId) || (workspaces[0] ? workspaces[0].id : 'ws_default');
    }

    currentWorkspaceId = destination;
    isAllTabsMode = false;
    lastActiveWsId = destination;
    await saveState();

    try {
        await switchWorkspace(destination, true, typeof windowId === 'number' ? { windowId } : {});
    } catch (e) {
        try {
            await repairWorkspaceVisibility(destination, { allowActivate: true, windowId });
        } catch (e2) {}
    }
}

// Storage change listener
browser.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    if (changes.workspaces) {
        workspaces = changes.workspaces.newValue || [];
        updateContextMenus();
    }
    if (changes.ui_language && typeof window !== 'undefined' && typeof window.initI18n === 'function') {
        window.initI18n().then(() => updateContextMenus()).catch(() => {});
    }

    if (isInitializingState) {
        const patch = {};
        if (changes.currentWorkspaceId) patch.currentWorkspaceId = changes.currentWorkspaceId.newValue;
        if (changes.isAllTabsMode) patch.isAllTabsMode = changes.isAllTabsMode.newValue;
        if (changes.lastActiveWsId) patch.lastActiveWsId = changes.lastActiveWsId.newValue;
        if (changes.workspaces) patch.workspaces = changes.workspaces.newValue;
        if (Object.keys(patch).length > 0) pendingStoragePatches.push(patch);
        return;
    }

    // Sidebar writes these before SWITCH_WORKSPACE — keep memory in sync for new-tab assignment.
    if (changes.currentWorkspaceId && !isSwitchingWorkspace) {
        currentWorkspaceId = changes.currentWorkspaceId.newValue;
    }
    if (changes.isAllTabsMode) {
        isAllTabsMode = !!changes.isAllTabsMode.newValue;
    }
    if (changes.lastActiveWsId && changes.lastActiveWsId.newValue) {
        lastActiveWsId = changes.lastActiveWsId.newValue;
    }
    if (changes.toolbarIconMode) {
        toolbarIconMode = normalizeToolbarIconMode(changes.toolbarIconMode.newValue);
    }
    if (changes.workspaceThemeParts && typeof WorkspacesThemes !== 'undefined') {
        workspaceThemeParts = changes.workspaceThemeParts.newValue;
    }
    if (changes.workspaces || changes.workspaceThemeParts || changes.currentWorkspaceId || changes.isAllTabsMode) {
        applyActiveWorkspaceTheme().catch(() => {});
    }
    if (changes.workspaces || changes.toolbarIconMode || changes.currentWorkspaceId || changes.isAllTabsMode || changes.workspaceThemeParts) {
        updateToolbarActionAppearance().catch(() => {});
        updateSyncActionBadge().catch(() => {});
    }
});

// Serialize report updates so viewing and importing cannot overwrite one another.
let recoveryReportQueue = Promise.resolve();
function updateRecoveryReport(operation) {
    const run = recoveryReportQueue.then(async () => {
        const stored = await browser.storage.local.get('restoreRecoveryReport');
        const report = stored.restoreRecoveryReport || { items: [], unread: false, scannedLegacy: false };
        await operation(report);
        await browser.storage.local.set({ restoreRecoveryReport: report });
        return report;
    });
    recoveryReportQueue = run.catch(() => {});
    return run;
}
async function readRecoveryReport() {
    return updateRecoveryReport(async report => {
        if (report.scannedLegacy || isRestoringData) return;
        const page = browser.runtime.getURL('restore-unavailable.html');
        const tabs = await browser.tabs.query({});
        const known = new Set(report.items.map(item => item.tabId));
        for (const tab of tabs) {
            if (tab.url !== page || known.has(tab.id)) continue;
            const url = await browser.sessions.getTabValue(tab.id, 'workspacesRestoreUrl');
            if (typeof url !== 'string' || !url) continue;
            const wsId = tabWorkspaceMap[tab.id];
            const ws = workspaces.find(item => item.id === wsId);
            report.items.push({ url, workspace: ws?.name || '', workspaceIcon: ws?.icon || '', workspaceId: wsId || null, tabId: tab.id });
            report.unread = true;
        }
        report.scannedLegacy = true;
    });
}

// Restore/import pipeline. Extracted from the RESTORE_DATA message handler (1.14) so the
// Firefox Sync apply path reuses the exact same, already hardened restore flow
// (safety tab, chunked close, explicit windowId, visibility repair) instead of
// reimplementing hide/show races.
async function restoreData(data, mode = 'REPLACE') {
    if (!data || !Array.isArray(data.workspaces)) {
        return { success: false, error: 'Invalid backup: missing workspaces' };
    }
    const { workspaces: newWorkspaces } = data;
    const normalized = typeof WorkspacesGroupSnapshot !== 'undefined'
        ? WorkspacesGroupSnapshot.normalizeImport(data)
        : { tabs: data.tabs || {}, groups: [] };
    const tabsData = normalized.tabs;
    const groupMetadata = new Map(normalized.groups.map(group => [`${group.workspaceId}\n${group.id}`, group]));
    const previous = {
        workspaces, currentWorkspaceId, lastActiveWsId, isAllTabsMode, isRestoringData,
        tabWorkspaceMap: { ...tabWorkspaceMap }, workspaceActiveTabMap: { ...workspaceActiveTabMap },
        tabWindowMap: { ...tabWindowMap }, tabUrlCache: { ...tabUrlCache },
        syncWsRevs: typeof syncWsRevs !== 'undefined' ? { ...syncWsRevs } : null,
        tabIntendedUrl: typeof tabIntendedUrl !== 'undefined' ? { ...tabIntendedUrl } : null,
        settledSyncTabs: typeof settledSyncTabs !== 'undefined' ? new Set(settledSyncTabs) : null
    };
    let targetWindowId;
    let safetyTab;
    let oldTabIds = [];
    let oldTabWorkspaceSessions = {};
    const createdTabIds = [];
    const newActiveTabs = {};
    let totalTabs = 0;
    let restoredTabs = 0;
    let manualTabs = 0;
    const recoveryItems = [];
    const recoveryBatchId = `${Date.now()}-${Math.random().toString(36).slice(2)}`;

    try {
        const targetWindow = await browser.windows.getCurrent();
        targetWindowId = targetWindow.id;
        // Suppress normal tab listeners for all operation-owned tabs, including the safety tab.
        isRestoringData = true;
        safetyTab = await browser.tabs.create({ windowId: targetWindowId, url: 'about:blank', active: true });
        createdTabIds.push(safetyTab.id);
        await new Promise(r => setTimeout(r, 500));

        if (mode === 'REPLACE') {
            const winTabs = await browser.tabs.query({ windowId: targetWindowId });
            oldTabIds = winTabs.map(t => t.id).filter(id => !createdTabIds.includes(id));
            const oldSessionValues = await Promise.all(oldTabIds.map(id => getSessionWorkspace(id)));
            oldTabIds.forEach((id, index) => { oldTabWorkspaceSessions[id] = oldSessionValues[index]; });
            tabWorkspaceMap = {};
            workspaceActiveTabMap = {};
        } else {
            oldTabIds = Object.keys(tabWorkspaceMap).map(id => parseInt(id, 10));
            workspaceActiveTabMap = {};
        }
        workspaces = newWorkspaces;

        if (mode !== 'NO_TABS') {
            for (const ws of workspaces) {
                if (Array.isArray(tabsData[ws.id])) totalTabs += tabsData[ws.id].length;
            }
            for (const ws of workspaces) {
                const tabsList = tabsData[ws.id];
                if (!Array.isArray(tabsList)) continue;
                const groupMap = new Map();
                let lastTabId = null;
                for (const tabInfo of tabsList) {
                    const url = typeof tabInfo === 'string' ? tabInfo : tabInfo?.url;
                    if (typeof url !== 'string' || !url) throw new Error('Invalid tab URL in backup');
                    const groupRef = typeof tabInfo === 'object' && tabInfo ? tabInfo.groupRef : null;
                    // Firefox opens its new-tab page only when the URL is omitted.
                    const createProperties = { windowId: targetWindowId, active: false };
                    if (url !== 'about:newtab') createProperties.url = url;
                    let newTab;
                    try {
                        newTab = await browser.tabs.create(createProperties);
                        createdTabIds.push(newTab.id);
                    } catch (error) {
                        if (!/illegal url|invalid url|not allowed|access denied|not permitted|unsupported url/i.test(String(error?.message || error))) throw error;
                        // Preserve the address and its original workspace/group without
                        // creating an extra tab. Backup/export includes pending items.
                        const group = groupRef ? groupMetadata.get(`${ws.id}\n${groupRef}`) : null;
                        if (groupRef && !group) throw new Error(`Missing group metadata for ${groupRef}`);
                        recoveryItems.push({ url, workspace: ws.name || '', workspaceIcon: ws.icon || '', workspaceId: ws.id,
                            pending: true, group: group ? { ...group } : null, groupKey: group ? `${recoveryBatchId}:${groupRef}` : null });
                        manualTabs++;
                    }
                    if (newTab) {
                        if (syncApplyInProgress) {
                            tabIntendedUrl[newTab.id] = url;
                            await persistTabSyncIdentity(newTab.id, newTab.url, newTab.status === 'complete');
                            if (newTab.status === 'complete') settledSyncTabs.add(newTab.id);
                        }
                        await assignTabToWorkspace(newTab.id, ws.id);
                        rememberTabMeta(newTab);
                        lastTabId = newTab.id;
                        if (groupRef) {
                            if (!groupMap.has(groupRef)) groupMap.set(groupRef, []);
                            groupMap.get(groupRef).push(newTab.id);
                        }
                    }
                    restoredTabs++;
                    const progress = totalTabs > 0 ? Math.round((restoredTabs / totalTabs) * 99) : 99;
                    browser.runtime.sendMessage({ action: 'RESTORE_PROGRESS', progress, restored: restoredTabs, total: totalTabs }).catch(() => {});
                    if (restoredTabs % 3 === 0) await new Promise(r => setTimeout(r, 30));
                }
                if (lastTabId) newActiveTabs[ws.id] = lastTabId;
                for (const [groupRef, tabIds] of groupMap) {
                    const group = groupMetadata.get(`${ws.id}\n${groupRef}`);
                    if (!group) throw new Error(`Missing group metadata for ${groupRef}`);
                    if (!browser.tabs.group || !browser.tabGroups?.update) throw new Error('Native tab groups are unavailable');
                    const groupId = await browser.tabs.group({ tabIds, createProperties: { windowId: targetWindowId } });
                    await browser.tabGroups.update(groupId, { title: group.title, color: group.color, collapsed: group.collapsed });
                }
            }
        }
        if (recoveryItems.length || mode === 'REPLACE') {
            await updateRecoveryReport(async report => {
                // A replace starts a new session, but retains older addresses for review.
                if (mode === 'REPLACE') report.items = report.items.map(item => ({ ...item, pending: false }));
                report.items.push(...recoveryItems);
                if (recoveryItems.length) report.unread = true;
            });
        }
    } catch (error) {
        let rollbackFailed = false;
        for (let i = createdTabIds.length - 1; i >= 0; i--) {
            const id = createdTabIds[i];
            try { await browser.tabs.remove(id); } catch (_) { rollbackFailed = true; }
            unassignTab(id);
            await clearSessionWorkspace(id);
            if (browser.sessions?.removeTabValue) {
                for (const key of ['syncIdentity', 'workspacesSyncTabId', 'workspacesGroupSyncRef', 'workspacesNativeGroup', 'workspacesRestoreUrl']) {
                    try { await browser.sessions.removeTabValue(id, key); } catch (_) { }
                }
            }
            delete tabWindowMap[id];
            delete tabUrlCache[id];
            if (typeof tabIntendedUrl !== 'undefined') delete tabIntendedUrl[id];
            if (typeof settledSyncTabs !== 'undefined') settledSyncTabs.delete(id);
        }
        tabWorkspaceMap = previous.tabWorkspaceMap;
        workspaceActiveTabMap = previous.workspaceActiveTabMap;
        Object.assign(tabWindowMap, previous.tabWindowMap);
        Object.assign(tabUrlCache, previous.tabUrlCache);
        workspaces = previous.workspaces;
        currentWorkspaceId = previous.currentWorkspaceId;
        lastActiveWsId = previous.lastActiveWsId;
        isAllTabsMode = previous.isAllTabsMode;
        isRestoringData = previous.isRestoringData;
        if (previous.syncWsRevs) syncWsRevs = previous.syncWsRevs;
        if (previous.tabIntendedUrl) Object.assign(tabIntendedUrl, previous.tabIntendedUrl);
        if (previous.settledSyncTabs) {
            settledSyncTabs.clear();
            for (const id of previous.settledSyncTabs) settledSyncTabs.add(id);
        }
        return { success: false, error: 'RESTORE_FAILED', message: error?.message || String(error), rollbackIncomplete: rollbackFailed };
    }

    // Stage completed without a tab or group failure. Existing tabs may now be reassigned or closed.
    if (mode !== 'REPLACE') {
        const newDefaultId = newWorkspaces[0]?.id || 'ws_default';
        for (const id of oldTabIds) await assignTabToWorkspace(id, newDefaultId);
    }
    workspaceActiveTabMap = mode === 'REPLACE' ? newActiveTabs : { ...newActiveTabs };
    const keepSafetyTab = mode === 'REPLACE' && createdTabIds.length === 1;
    if (keepSafetyTab) {
        await assignTabToWorkspace(safetyTab.id, workspaces[0]?.id || 'ws_default');
    }
    if (mode === 'REPLACE' && oldTabIds.length > 0) {
        for (let i = 0; i < oldTabIds.length; i += 5) {
            try {
                await browser.tabs.remove(oldTabIds.slice(i, i + 5));
                await new Promise(r => setTimeout(r, 50));
            } catch (e) {
                console.error('Failed to remove old tab chunk:', e);
            }
        }
        const remaining = new Set((await browser.tabs.query({})).map(tab => tab.id));
        const unremovedOldIds = oldTabIds.filter(id => remaining.has(id));
        if (unremovedOldIds.length > 0) {
            // Some originals may already be gone. Keep all restored tabs and every
            // surviving original; duplicates are safer than deleting either copy.
            const fallbackWorkspace = workspaces[0]?.id || 'ws_default';
            for (const id of unremovedOldIds) {
                const originalWorkspace = previous.tabWorkspaceMap[id];
                const destination = workspaces.some(ws => ws.id === originalWorkspace) ? originalWorkspace : fallbackWorkspace;
                await assignTabToWorkspace(id, destination);
            }
            currentWorkspaceId = fallbackWorkspace;
            lastActiveWsId = fallbackWorkspace;
            isAllTabsMode = true;
            isRestoringData = previous.isRestoringData;
            await saveState({ force: true });
            await browser.storage.local.set({ workspaces, currentWorkspaceId, isAllTabsMode, lastActiveWsId });
            if (!keepSafetyTab || unremovedOldIds.length > 0) {
                try { await browser.tabs.remove(safetyTab.id); } catch (_) {}
            }
            return { success: false, error: 'RESTORE_PARTIAL', message: 'Some previous tabs could not be closed; restored and remaining tabs were preserved' };
        }
    }

    if (workspaces.length > 0) currentWorkspaceId = workspaces[0].id;
    else { workspaces = getLocalizedDefaults(); currentWorkspaceId = 'ws_default'; }
    lastActiveWsId = currentWorkspaceId;
    isAllTabsMode = false;
    await saveState();
    await browser.storage.local.set({ workspaces, currentWorkspaceId, isAllTabsMode: false, lastActiveWsId });
    updateContextMenus();
    isRestoringData = false;
    await switchWorkspace(currentWorkspaceId, true, { windowId: targetWindowId });
    await repairWorkspaceVisibility(currentWorkspaceId, { allowActivate: true, windowId: targetWindowId });
    await new Promise(r => setTimeout(r, 300));
    if (!keepSafetyTab) {
        try { await browser.tabs.remove(safetyTab.id); } catch (e) { }
    }
    if (mode !== 'NO_TABS') {
        browser.runtime.sendMessage({ action: 'RESTORE_PROGRESS', progress: 100, restored: totalTabs, total: totalTabs }).catch(() => {});
    }
    return { success: true, manualTabs };
}

// Message handler
browser.runtime.onMessage.addListener(async (message) => {
    // Firefox Sync actions are handled by the sync controller at the bottom of this file.
    if (message && typeof message.action === 'string' && message.action.startsWith('SYNC_')) {
        return handleSyncMessage(message);
    }
    if (message.action === 'GET_RECOVERY_REPORT') {
        await initReadyPromise;
        return readRecoveryReport();
    } else if (message.action === 'ACK_RECOVERY_REPORT') {
        return updateRecoveryReport(async report => { report.unread = false; });
    } else if (message.action === 'GET_GROUP_BACKUP_SNAPSHOT') {
        await initReadyPromise;
        return createGroupBackupSnapshot();
    } else if (message.action === 'SWITCH_WORKSPACE') {
        return runWhenReady(async () => {
            await switchWorkspace(message.workspaceId);
            return { currentWorkspaceId };
        });
    } else if (message.action === 'WORKSPACE_PIN_MODE_CHANGED') {
        return runWhenReady(async () => {
            if (!currentWorkspaceId) return;
            const windows = await browser.windows.getAll({ windowTypes: ['normal'] });
            for (const window of windows) {
                await repairWorkspaceVisibility(currentWorkspaceId, { allowActivate: true, windowId: window.id });
            }
        });
    } else if (message.action === 'GET_SESSION_RECOVERY') {
        await initReadyPromise;
        return { offer: pendingSessionRecoveryOffer };
    } else if (message.action === 'RESTORE_SESSION_RECOVERY') {
        return runWhenReady(async () => restoreSessionRecoveryOffer(message.workspaceId || null));
    } else if (message.action === 'DISMISS_SESSION_RECOVERY') {
        return runWhenReady(async () => {
            if (pendingSessionRecoveryOffer && sessionJournal) {
                await sessionJournal.dismissWindows(pendingSessionRecoveryOffer.windowUuids);
            }
            pendingSessionRecoveryOffer = null;
            browser.runtime.sendMessage({ action: 'SESSION_RECOVERY_UPDATED', offer: null }).catch(() => {});
            return { success: true };
        });
    } else if (message.action === 'GET_CURRENT_WORKSPACE') {
        await initReadyPromise;
        return { currentWorkspaceId };
    } else if (message.action === 'GET_WORKSPACE_URLS') {
        const { wsId } = message;
        const urls = [];

        const allTabs = await browser.tabs.query({});
        for (let tab of allTabs) {
            if (tabWorkspaceMap[tab.id] === wsId) {
                urls.push(tab.url);
            }
        }
        return { urls };
    } else if (message.action === 'RESTORE_DATA') {
        return restoreData(message.data, message.mode || 'REPLACE');
    } else if (message.action === 'MOVE_ALL_TABS') {
        const { fromWsId, toWsId } = message;
        
        const allTabIds = Object.keys(tabWorkspaceMap);
        let movedCount = 0;
        const movedTabIds = [];
        
        const isEmptyTab = async (tabId) => {
            try {
                const tab = await browser.tabs.get(parseInt(tabId));
                const url = tab.url || "";
                return !url || 
                       url === 'about:newtab' || 
                       url === 'about:home' || 
                       url === 'about:blank' || 
                       url === 'chrome://newtab/' || 
                       url === 'edge://newtab/' || 
                       url === 'chrome://startpage/' || 
                       url === 'opera://startpage/'; 
            } catch (e) {
                return false;
            }
        };

        const tabsToClose = [];

        for (let id of allTabIds) {
            if (tabWorkspaceMap[id] === fromWsId) {
                if (await isEmptyTab(id)) {
                    tabsToClose.push(parseInt(id));
                } else {
                    assignTabToWorkspace(parseInt(id), toWsId);
                    movedTabIds.push(id);
                    movedCount++;
                }
            }
        }
        
        if (tabsToClose.length > 0) {
            const tabs = await browser.tabs.query({ currentWindow: true });
            const visibleTabs = tabs.filter(t => !tabsToClose.includes(t.id) && !t.hidden);
            if (visibleTabs.length === 0) {
                const newTab = await browser.tabs.create({ active: true });
                assignTabToWorkspace(newTab.id, currentWorkspaceId);
                workspaceActiveTabMap[currentWorkspaceId] = newTab.id;
            }
            await browser.tabs.remove(tabsToClose);
        }
        
        if (movedCount > 0) {
            saveState();
            await switchWorkspace(currentWorkspaceId);
            
            const fromWs = workspaces.find(w => w.id === fromWsId);
            const toWs = workspaces.find(w => w.id === toWsId);
            const fromName = fromWs ? fromWs.name : 'Unknown';
            const toName = toWs ? toWs.name : 'Unknown';
            
            addLog('MOVE_TABS', `i18n:logDetailsMoved:${movedCount}:${fromName}:${toName}`, {
                type: 'MOVE_TABS',
                data: { tabIds: movedTabIds, fromWsId: fromWsId, toWsId: toWsId }
            });
        }
        return { movedCount };
        
    } else if (message.action === 'DELETE_WORKSPACE_TABS') {
        const { wsId } = message;
        const allTabIds = Object.keys(tabWorkspaceMap);
        const tabsToRemove = [];
        
        for (let id of allTabIds) {
            if (tabWorkspaceMap[id] === wsId) {
                tabsToRemove.push(parseInt(id));
            }
        }
        
        if (tabsToRemove.length > 0) {
            const tabs = await browser.tabs.query({ currentWindow: true });
            // Only count tabs that will remain and are actually visible.
            // If all remaining tabs are hidden, Firefox will close the window!
            const visibleTabs = tabs.filter(t => !tabsToRemove.includes(t.id) && !t.hidden);
            
            if (visibleTabs.length === 0) {
                const targetWorkspaceId = normalizeWorkspaceId(currentWorkspaceId) || (workspaces[0] ? workspaces[0].id : 'ws_default');
                const newTab = await browser.tabs.create({ active: true });
                assignTabToWorkspace(newTab.id, targetWorkspaceId);
                workspaceActiveTabMap[targetWorkspaceId] = newTab.id;
                await saveState();
            }
            
            try {
                await browser.tabs.remove(tabsToRemove);
            } catch (e) {}
        }
    } else if (message.action === 'UNMAP_WORKSPACE_TABS') {
        const { wsId } = message;
        const allTabIds = Object.keys(tabWorkspaceMap);
        
        for (let id of allTabIds) {
            if (tabWorkspaceMap[id] === wsId) {
                unassignTab(parseInt(id));
            }
        }
        saveState();
        return { success: true };
    } else if (message.action === 'RESET_DATA') {
        const allTabs = await browser.tabs.query({});
        
        const isEmptyTab = (tab) => {
             const url = tab.url || "";
             return !url || 
                    url === 'about:newtab' || 
                    url === 'about:home' || 
                    url === 'about:blank' || 
                    url === 'chrome://newtab/' || 
                    url === 'edge://newtab/' || 
                    url === 'chrome://startpage/' || 
                    url === 'opera://startpage/'; 
        };

        const tabsToShow = [];
        const tabsToClose = [];

        for (let tab of allTabs) {
            if (isEmptyTab(tab)) {
                tabsToClose.push(tab.id);
            } else {
                tabsToShow.push(tab.id);
            }
        }

        if (tabsToShow.length === 0) {
            await browser.tabs.create({ active: true });
        } else {
            await browser.tabs.show(tabsToShow);
        }
        
        if (tabsToClose.length > 0) {
            await browser.tabs.remove(tabsToClose);
        }
        
        tabWorkspaceMap = {};
        workspaces = getLocalizedDefaults();
        currentWorkspaceId = 'ws_default';
        workspaceActiveTabMap = {};
        await clearSessionWorkspaceForTabs(tabsToShow);
        
        await browser.storage.local.clear();
        
        updateContextMenus();
        
        await browser.storage.local.set({ 
            workspaces: workspaces,
            currentWorkspaceId: 'ws_default'
        });
        
        return { success: true };
    } else if (message.action === 'DELETE_ALL_WORKSPACES') {
        const undoState = {
            workspaces: JSON.parse(JSON.stringify(workspaces)),
            tabWorkspaceMap: { ...tabWorkspaceMap },
            workspaceActiveTabMap: { ...workspaceActiveTabMap },
            currentWorkspaceId: currentWorkspaceId
        };

        const allTabs = await browser.tabs.query({});
        
        const isEmptyTab = (tab) => {
             const url = tab.url || "";
             return !url || 
                    url === 'about:newtab' || 
                    url === 'about:home' || 
                    url === 'about:blank' || 
                    url === 'chrome://newtab/' || 
                    url === 'edge://newtab/' || 
                    url === 'chrome://startpage/' || 
                    url === 'opera://startpage/'; 
        };

        const tabsToShow = [];
        const tabsToClose = [];

        for (let tab of allTabs) {
            if (isEmptyTab(tab)) {
                tabsToClose.push(tab.id);
            } else {
                tabsToShow.push(tab.id);
            }
        }

        if (tabsToShow.length > 0) {
            await browser.tabs.show(tabsToShow);
        }
        
        if (tabsToClose.length > 0) {
            await browser.tabs.remove(tabsToClose);
        }
        
        if (message.closeTabs) {
            try {
                // User requested to close ALL tabs and wipe the slate clean
                const targetWindowId = message.windowId || (await browser.windows.getCurrent()).id;
                const finalTabs = await browser.tabs.query({ windowId: targetWindowId });
                
                // We must leave at least one tab open so the window doesn't crash
                await browser.tabs.create({ windowId: targetWindowId, active: true });
                
                // Now remove all old tabs safely in chunks
                const finalTabIds = finalTabs.map(t => t.id);
                const chunkSize = 5;
                for (let i = 0; i < finalTabIds.length; i += chunkSize) {
                    const chunk = finalTabIds.slice(i, i + chunkSize);
                    try {
                        await browser.tabs.remove(chunk);
                        await new Promise(r => setTimeout(r, 50));
                    } catch (e) {
                        console.error("Failed to remove all tabs during reset:", e);
                    }
                }
            } catch (e) {
                console.error("Critical error in closeTabs block:", e);
            }
        }
        
        tabWorkspaceMap = {};
        workspaces = []; 
        currentWorkspaceId = null; 
        workspaceActiveTabMap = {};
        isAllTabsMode = true; 
        await clearSessionWorkspaceForTabs(tabsToShow);
        
        await browser.storage.local.set({ 
            workspaces: [],
            currentWorkspaceId: null,
            tabWorkspaceMap: {},
            workspaceActiveTabMap: {},
            isAllTabsMode: true
        });
        
        updateContextMenus();
        await applyActiveWorkspaceTheme();
        await updateToolbarActionAppearance();
        await updateSyncActionBadge();

        addLog('RESET_WORKSPACES', 'i18n:logDetailsReset', {
            type: 'RESET_WORKSPACES',
            data: undoState
        });
        
        return { success: true };
    } else if (message.action === 'SHOW_ALL_TABS') {
        return runWhenReady(async () => {
            isAllTabsMode = true;
            if (currentWorkspaceId) lastActiveWsId = currentWorkspaceId;
            currentWorkspaceId = null;
            await saveState();

            const allTabs = await browser.tabs.query({ currentWindow: true });
            const tabsToShow = [];
            const tabsToHide = [];
            let hasShownNewTab = false;
            let shownNewTabId = null;
            
            const isNewTab = (tab) => {
                 const url = tab.url || "";
                 if (url === "about:newtab" || url === "about:home" || url === "about:blank") return true;
                 if (url.startsWith("moz-extension://") && url.endsWith("/options.html")) return false; 
                 return false;
            };
            
            for (let tab of allTabs) {
                const looksLikeNewTab = isNewTab(tab) || 
                                        (tab.title === "New Tab" && tab.url === "about:newtab") ||
                                        (tab.title === "Новая вкладка" && tab.url === "about:newtab");

                if (looksLikeNewTab) {
                    if (tab.active) {
                        if (shownNewTabId != null) {
                            tabsToShow.splice(tabsToShow.indexOf(shownNewTabId), 1);
                            tabsToHide.push(shownNewTabId);
                        }
                        tabsToShow.push(tab.id);
                        shownNewTabId = tab.id;
                        hasShownNewTab = true;
                        continue;
                    }
                    if (!hasShownNewTab) {
                        tabsToShow.push(tab.id);
                        shownNewTabId = tab.id;
                        hasShownNewTab = true;
                    } else {
                        tabsToHide.push(tab.id);
                    }
                } else {
                    tabsToShow.push(tab.id);
                }
            }

            const groupVisibility = typeof WorkspacesGroupVisibility !== 'undefined'
                ? WorkspacesGroupVisibility.create(browser)
                : null;
            if (groupVisibility && tabsToHide.length > 0) {
                const membersByGroup = new Map();
                for (const tab of allTabs) {
                    if (tab.groupId == null || tab.groupId < 0) continue;
                    if (!membersByGroup.has(tab.groupId)) membersByGroup.set(tab.groupId, []);
                    membersByGroup.get(tab.groupId).push(tab.id);
                }
                const prepared = await groupVisibility.prepareForHide(tabsToHide, id => tabWorkspaceMap[id]);
                const unsafeGroupIds = new Set([...prepared.skipped, ...prepared.errors].map(item => item.groupId));
                if (unsafeGroupIds.size) {
                    const unsafeTabs = new Set([...unsafeGroupIds].flatMap(id => membersByGroup.get(id) || []));
                    for (let i = tabsToHide.length - 1; i >= 0; i--) {
                        if (unsafeTabs.has(tabsToHide[i])) {
                            tabsToShow.push(tabsToHide[i]);
                            tabsToHide.splice(i, 1);
                        }
                    }
                }
            }

            const [activeAllTabs] = await browser.tabs.query({ active: true, currentWindow: true });
            if (activeAllTabs && tabsToHide.includes(activeAllTabs.id)) {
                tabsToHide.splice(tabsToHide.indexOf(activeAllTabs.id), 1);
                if (!tabsToShow.includes(activeAllTabs.id)) tabsToShow.push(activeAllTabs.id);
            }
            
            if (tabsToShow.length > 0) {
                await browser.tabs.show(tabsToShow);
            }
            if (groupVisibility) {
                const visibleByWorkspace = new Map();
                for (const tabId of tabsToShow) {
                    const workspaceId = tabWorkspaceMap[tabId];
                    if (!workspaceId) continue;
                    if (!visibleByWorkspace.has(workspaceId)) visibleByWorkspace.set(workspaceId, []);
                    visibleByWorkspace.get(workspaceId).push(tabId);
                }
                for (const [workspaceId, tabIds] of visibleByWorkspace) {
                    try { await groupVisibility.restoreVisible(tabIds, workspaceId); } catch (e) {}
                }
            }
            if (tabsToHide.length > 0) {
                try { await browser.tabs.hide(tabsToHide); } catch (e) {}
            }
            
            await restoreWorkspacePins(allTabs, await readWorkspacePins(allTabs), null);
            if (typeof applyActiveWorkspaceTheme === 'function') {
                await applyActiveWorkspaceTheme();
            }
            if (typeof updateToolbarActionAppearance === 'function') {
                await updateToolbarActionAppearance();
            }
            if (typeof updateSyncActionBadge === 'function') {
                await updateSyncActionBadge();
            }
            if (tabProtection) {
                await tabProtection.syncAllWindows();
            }
            return { success: true, shownCount: tabsToShow.length };
        });
    } else if (message.action === 'GET_LOGS') {
        return { logs: actionLogs };
    } else if (message.action === 'CLEAR_LOGS') {
        actionLogs = [];
        await browser.storage.local.set({ actionLogs });
        return { success: true };
    } else if (message.action === 'UNDO_ACTION') {
        const { logId } = message;
        try {
            const logIndex = actionLogs.findIndex(l => l.id === logId);
        if (logIndex === -1) return { success: false, error: "Log not found" };
        
        const log = actionLogs[logIndex];
        if (!log.undoData) return { success: false, error: "Not undoable" };
        
        const isRedo = log.isUndone;
        const { type, data } = log.undoData;
        
        if (isRedo) {
            if (type === 'DELETE_WORKSPACE') {
                workspaces = workspaces.filter(w => w.id !== data.workspace.id);
                await browser.storage.local.set({ workspaces });
                if (currentWorkspaceId === data.workspace.id) {
                    await switchWorkspace('ws_default');
                }
            } else if (type === 'CREATE_WORKSPACE') {
                workspaces.push({ id: data.id, name: data.name, icon: data.icon || '📁' });
                await browser.storage.local.set({ workspaces });
            } else if (type === 'RENAME_WORKSPACE') {
                const ws = workspaces.find(w => w.id === data.id);
                if (ws) {
                    ws.name = data.newName;
                    await browser.storage.local.set({ workspaces });
                }
            } else if (type === 'MOVE_TABS') {
                const { tabIds, toWsId } = data;
                for (let id of tabIds) {
                    assignTabToWorkspace(parseInt(id), toWsId);
                }
                saveState();
                await switchWorkspace(currentWorkspaceId);
            } else if (type === 'MOVE_GROUP') {
                if (workspaceExists(data.toWsId)) {
                    const openTabs = new Set((await browser.tabs.query({})).map(tab => tab.id));
                    for (const member of data.members || []) if (openTabs.has(member.id)) await assignTabToWorkspace(member.id, data.toWsId);
                    await saveState();
                    if (!isAllTabsMode && currentWorkspaceId) await switchWorkspace(currentWorkspaceId, false, { windowId: data.windowId });
                }
            } else if (type === 'RESET_WORKSPACES') {
                tabWorkspaceMap = {};
                workspaces = [];
                currentWorkspaceId = null;
                workspaceActiveTabMap = {};
                isAllTabsMode = true;
                const allTabs = await browser.tabs.query({});
                await clearSessionWorkspaceForTabs(allTabs.map(t => t.id));
                
                await browser.storage.local.set({ 
                    workspaces: [],
                    currentWorkspaceId: null,
                    tabWorkspaceMap: {},
                    workspaceActiveTabMap: {},
                    isAllTabsMode: true
                });
                updateContextMenus();
                
                if (allTabs.length > 0) {
                    await browser.tabs.show(allTabs.map(t => t.id));
                }
            }
            
            log.isUndone = false;
        } else {
            if (type === 'DELETE_WORKSPACE') {
                workspaces.push(data.workspace);
                await browser.storage.local.set({ workspaces });
                
                if (data.tabs && data.tabs.length > 0) {
                    for (const url of data.tabs) {
                        try {
                            const newTab = await browser.tabs.create({ url: url, active: false });
                            assignTabToWorkspace(newTab.id, data.workspace.id);
                            if (currentWorkspaceId && currentWorkspaceId !== data.workspace.id) {
                                await browser.tabs.hide(newTab.id);
                            }
                        } catch (e) { }
                    }
                    saveState();
                }
            } else if (type === 'CREATE_WORKSPACE') {
                workspaces = workspaces.filter(w => w.id !== data.id);
                await browser.storage.local.set({ workspaces });
                if (currentWorkspaceId === data.id) {
                    await switchWorkspace('ws_default');
                }
            } else if (type === 'RENAME_WORKSPACE') {
                const ws = workspaces.find(w => w.id === data.id);
                if (ws) {
                    ws.name = data.oldName;
                    await browser.storage.local.set({ workspaces });
                }
            } else if (type === 'MOVE_TABS') {
                const { tabIds, fromWsId } = data;
                for (let id of tabIds) {
                    assignTabToWorkspace(parseInt(id), fromWsId);
                }
                saveState();
                await switchWorkspace(currentWorkspaceId);
            } else if (type === 'MOVE_GROUP') {
                const openTabs = new Set((await browser.tabs.query({})).map(tab => tab.id));
                for (const member of data.members || []) {
                    if (!openTabs.has(member.id)) continue;
                    if (workspaceExists(member.workspaceId)) await assignTabToWorkspace(member.id, member.workspaceId);
                    else if (member.workspaceId === null) {
                        unassignTab(member.id);
                        await clearSessionWorkspace(member.id);
                    }
                }
                await saveState();
                if (!isAllTabsMode && currentWorkspaceId) await switchWorkspace(currentWorkspaceId, false, { windowId: data.windowId });
            } else if (type === 'RESET_WORKSPACES') {
                workspaces = data.workspaces;
                tabWorkspaceMap = data.tabWorkspaceMap;
                workspaceActiveTabMap = data.workspaceActiveTabMap;
                currentWorkspaceId = data.currentWorkspaceId;
                isAllTabsMode = false;
                
                await browser.storage.local.set({ 
                    workspaces,
                    tabWorkspaceMap,
                    workspaceActiveTabMap,
                    currentWorkspaceId,
                    isAllTabsMode: false
                });
                updateContextMenus();
                
                if (currentWorkspaceId) {
                    try {
                        await switchWorkspace(currentWorkspaceId);
                    } catch (e) {
                        console.error("switchWorkspace failed in UNDO:", e);
                    }
                }
            }
            
            log.isUndone = true;
        }
        
            await browser.storage.local.set({ actionLogs });
            if (typeof applyActiveWorkspaceTheme === 'function') {
                await applyActiveWorkspaceTheme().catch(() => {});
            }
            if (typeof updateToolbarActionAppearance === 'function') {
                await updateToolbarActionAppearance().catch(() => {});
            }
            if (typeof updateSyncActionBadge === 'function') {
                await updateSyncActionBadge().catch(() => {});
            }
            return { success: true, isRedo: isRedo };
        } catch (e) {
            console.error('UNDO_ACTION failed:', e);
            return { success: false, error: e.message };
        }
        
    } else if (message.action === 'LOG_ACTION') {
        addLog(message.logAction, message.details, message.undoData);
        return { success: true };
    }
});

if (browser.action && browser.action.onClicked && browser.sidebarAction) {
    browser.action.onClicked.addListener(() => {
        if (typeof browser.sidebarAction.open === 'function') {
            browser.sidebarAction.open().catch(() => {});
            return;
        }
        if (typeof browser.sidebarAction.toggle === 'function') {
            browser.sidebarAction.toggle().catch(() => {});
        }
    });
}

// Safety: Show all tabs when extension is suspended/disabled
browser.runtime.onSuspend.addListener(() => {
    saveState();
    clearNoCloseOnLastTabSetting();
    browser.tabs.query({}).then(tabs => {
        const ids = tabs.map(t => t.id);
        if (ids.length > 0) {
            browser.tabs.show(ids);
        }
    });
});

// --- Auto-Backup Implementation ---

// Frequency is stored as minutes. Older builds stored hours (1,3,6,8,12,24,72,168).
const LEGACY_BACKUP_HOUR_VALUES = new Set([1, 3, 6, 8, 12, 24, 72, 168]);
const DEFAULT_BACKUP_PERIOD_MINUTES = 60; // 1 hour
const VALID_BACKUP_PERIOD_MINUTES = new Set([5, 15, 30, 60, 180, 360, 480, 720, 1440, 4320, 10080]);

function resolveBackupPeriodMinutes(freqRaw, freqIsMinutes) {
    const n = parseInt(freqRaw, 10);
    if (!n || n <= 0) return 0;
    if (freqIsMinutes) return n;
    if (LEGACY_BACKUP_HOUR_VALUES.has(n)) return n * 60;
    // New minute options (5/15/30/60/…) saved before the flag existed.
    return n;
}

function normalizeBackupPeriodMinutes(freqRaw, freqIsMinutes) {
    const resolved = resolveBackupPeriodMinutes(freqRaw, freqIsMinutes);
    if (resolved > 0 && VALID_BACKUP_PERIOD_MINUTES.has(resolved)) return resolved;
    // Legacy hour value that wasn't flagged, or unknown — fall back to default 1 hour.
    if (!freqIsMinutes && LEGACY_BACKUP_HOUR_VALUES.has(parseInt(freqRaw, 10))) {
        return resolveBackupPeriodMinutes(freqRaw, false);
    }
    return DEFAULT_BACKUP_PERIOD_MINUTES;
}

async function createGroupBackupSnapshot() {
    const allTabs = await browser.tabs.query({});
    const recoveryPage = browser.runtime.getURL('restore-unavailable.html');
    const backupTabs = await Promise.all(allTabs.map(async tab => {
        if (tab.url !== recoveryPage) return tab;
        const originalUrl = await browser.sessions.getTabValue(tab.id, 'workspacesRestoreUrl');
        if (typeof originalUrl !== 'string' || !originalUrl) throw new Error('Missing saved restore URL');
        return { ...tab, url: originalUrl };
    }));
    const fallback = workspaces.find(ws => ws.id === 'ws_default')?.id || workspaces[0]?.id;
    const snapshot = await WorkspacesGroupSnapshot.create(browser).capture(backupTabs, id => tabWorkspaceMap[id] || fallback);
    for (const ws of workspaces) if (!snapshot.tabs[ws.id]) snapshot.tabs[ws.id] = [];
    const stored = await browser.storage.local.get('restoreRecoveryReport');
    const pending = stored.restoreRecoveryReport?.items || [];
    const groups = new Map();
    for (const item of pending) {
        if (!item.pending || !item.url) continue;
        const workspaceId = snapshot.tabs[item.workspaceId] ? item.workspaceId : fallback;
        if (!workspaceId) throw new Error('Cannot preserve restored address without a workspace');
        const row = { url: item.url };
        if (item.group) {
            const groupKey = `${workspaceId}\n${item.groupKey || item.group.id}`;
            if (!groups.has(groupKey)) {
                const id = `recovery-${groups.size}-${Date.now()}`;
                groups.set(groupKey, id);
                snapshot.groups.push({ ...item.group, id, workspaceId });
            }
            row.groupRef = groups.get(groupKey);
        }
        snapshot.tabs[workspaceId].push(row);
    }
    return { timestamp: Date.now(), formatVersion: 2, workspaces: structuredClone(workspaces), ...snapshot };
}

async function createAutoBackup(reason = 'scheduled') {
    await initReadyPromise;
    const res = await browser.storage.local.get(['autoBackupEnabled', 'autoBackupFrequency', 'autoBackups', 'autoBackupMax', 'autoBackupStorageMax']);
    if (res.autoBackupEnabled === false && reason === 'scheduled') return;
    if (!workspaces || workspaces.length === 0) return;
    
    // Generate backup data
    const backupData = await createGroupBackupSnapshot();
    backupData.reason = reason;
    
    let backups = res.autoBackups || [];
    backups.push(backupData);
    
    const maxBackups = res.autoBackupMax || 1000;
    if (backups.length > maxBackups) {
        backups = backups.slice(backups.length - maxBackups);
    }
    
    // Enforce Max Storage (MB) Limit
    const maxStorageMB = res.autoBackupStorageMax || 200;
    const maxStorageBytes = maxStorageMB * 1024 * 1024;
    
    let currentBytes = new Blob([JSON.stringify(backups)]).size;
    while (currentBytes > maxStorageBytes && backups.length > 1) {
        backups.shift(); // Remove the oldest backup
        currentBytes = new Blob([JSON.stringify(backups)]).size;
    }
    
    await browser.storage.local.set({ autoBackups: backups });
}

async function checkAutoBackupAlarms() {
    if (!browser.alarms) return;

    const res = await browser.storage.local.get(['autoBackupEnabled', 'autoBackupFrequency', 'autoBackupFreqIsMinutes']);
    const isEnabled = res.autoBackupEnabled !== false;

    let periodInMinutes;
    if (res.autoBackupEnabled === false || parseInt(res.autoBackupFrequency, 10) === 0) {
        periodInMinutes = 0;
    } else if (res.autoBackupFrequency === undefined || res.autoBackupFrequency === null || res.autoBackupFrequency === '') {
        periodInMinutes = DEFAULT_BACKUP_PERIOD_MINUTES;
    } else {
        periodInMinutes = normalizeBackupPeriodMinutes(res.autoBackupFrequency, !!res.autoBackupFreqIsMinutes);
    }

    // Persist a valid default so the options page always has a matching <option>.
    if (isEnabled && periodInMinutes > 0) {
        const needsWrite = !res.autoBackupFreqIsMinutes
            || res.autoBackupFrequency === undefined
            || res.autoBackupFrequency === null
            || res.autoBackupFrequency === ''
            || parseInt(res.autoBackupFrequency, 10) !== periodInMinutes;
        if (needsWrite) {
            await browser.storage.local.set({
                autoBackupEnabled: true,
                autoBackupFrequency: periodInMinutes,
                autoBackupFreqIsMinutes: true
            });
        }
    }

    const existingAlarm = await browser.alarms.get('autoBackupAlarm');

    if (!isEnabled || periodInMinutes <= 0) {
        await browser.alarms.clear('autoBackupAlarm');
        return;
    }

    if (!existingAlarm || existingAlarm.periodInMinutes !== periodInMinutes) {
        await browser.alarms.clear('autoBackupAlarm');
        await browser.alarms.create('autoBackupAlarm', {
            delayInMinutes: Math.max(1, periodInMinutes),
            periodInMinutes: Math.max(1, periodInMinutes)
        });
    }
}

if (browser.alarms) {
    browser.alarms.onAlarm.addListener((alarm) => {
        if (alarm.name === 'autoBackupAlarm') {
            createAutoBackup('scheduled');
        }
    });
}

// Ensure settings change updates the alarm
browser.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && (changes.autoBackupEnabled || changes.autoBackupFrequency)) {
        checkAutoBackupAlarms();
    }
    if (area === 'local' && changes.triggerManualBackup) {
        createAutoBackup('manual');
    }
});

checkAutoBackupAlarms();
setTimeout(checkAutoBackupAlarms, 2000);

let toolbarIconMode = 'workspace';
let workspaceThemeParts = typeof WorkspacesThemes !== 'undefined'
    ? { ...WorkspacesThemes.DEFAULT_THEME_PARTS }
    : { frame: true, tabs: true, toolbar: true, urlbar: true, sidebar: true, popup: true };
let userBaseFirefoxTheme = null;
let hasCapturedBaseTheme = false;
let lastAppliedThemeSnapshot = null;
let devicePrefersDark = true;
let hasStoredDeviceScheme = false;
const appliedThemeWindows = new Set();
let themeApplyQueue = Promise.resolve();
let actionIconQueue = Promise.resolve();
let lastActionIconKey = null;
let lastSidebarIconKey = null;

function normalizeToolbarIconMode(mode) {
    return mode === 'addon' ? 'addon' : 'workspace';
}

function readRawMediaPrefersDark() {
    try {
        if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
            return window.matchMedia('(prefers-color-scheme: dark)').matches;
        }
    } catch (_) {}
    return true;
}

function prefersDarkScheme() {
    return devicePrefersDark;
}

if (!hasStoredDeviceScheme) {
    devicePrefersDark = readRawMediaPrefersDark();
}

function normalizeThemeColorString(value) {
    const clean = String(value || '').trim().toLowerCase().replace(/\s+/g, '');
    return clean === 'transparent' ? 'rgba(0,0,0,0)' : clean;
}

function themeColorsEqual(a, b) {
    if (typeof WorkspacesThemes !== 'undefined' && typeof WorkspacesThemes.parseAnyColorToRgb === 'function') {
        const rgbA = WorkspacesThemes.parseAnyColorToRgb(a);
        const rgbB = WorkspacesThemes.parseAnyColorToRgb(b);
        if (rgbA && rgbB) {
            return rgbA.r === rgbB.r && rgbA.g === rgbB.g && rgbA.b === rgbB.b;
        }
    }
    return normalizeThemeColorString(a) === normalizeThemeColorString(b);
}

function themeObjectsMatch(incoming, expected) {
    if (!incoming && !expected) return true;
    if (!incoming || !expected) return false;
    try {
        const expColors = expected.colors || {};
        const incColors = incoming.colors || {};
        const expKeys = Object.keys(expColors);
        if (expKeys.length === 0) return Object.keys(incColors).length === 0;
        for (const k of expKeys) {
            if (!themeColorsEqual(expColors[k], incColors[k])) return false;
        }
        return true;
    } catch (_) {
        return false;
    }
}

// Firefox exposes the light manifest even while it paints the dark variant.
// Only read local files belonging to the theme identified by Firefox's image URLs.
let baseVariants = null;
let preparedBase = null;
const restoredVariantWindows = new Set();

// Proton 1.1 (proton-theme@mozilla.org) has no image URL to locate its
// manifest. Firefox exposes only theme, never dark_theme. Match the complete
// RGB(A) palette, including alpha, so other light themes stay untouched.
const protonColors = {
    frame: [[234, 234, 237], [28, 27, 34]],
    frame_inactive: [[240, 240, 244], [31, 30, 37]],
    toolbar: [[249, 249, 251], [43, 42, 51]],
    toolbar_text: [[21, 20, 26], [251, 251, 254]],
    icons: [[91, 91, 102], [251, 251, 254]],
    toolbar_top_separator: [[0, 0, 0, 0], [0, 0, 0, 0]],
    toolbar_bottom_separator: [[21, 20, 26, 0.1], [251, 251, 254, 0.1]],
    tab_selected: [[255, 255, 255], [106, 106, 120, 0.7]],
    tab_text: [[21, 20, 26], [255, 255, 255]],
    tab_background_text: [[21, 20, 26], [251, 251, 254]],
    tab_line: [[183, 182, 186], [49, 47, 51]],
    toolbar_field: [[0, 0, 0, 0.05], [0, 0, 0, 0.3]],
    toolbar_field_text: [[21, 20, 26], [251, 251, 254]],
    toolbar_field_border: [[0, 0, 0, 0], [0, 0, 0, 0]],
    toolbar_field_focus: [[255, 255, 255], [66, 65, 77]],
    popup: [[255, 255, 255], [66, 65, 77]],
    popup_text: [[21, 20, 26], [251, 251, 254]],
    popup_border: [[240, 240, 244], [82, 82, 94]],
    popup_highlight: [[224, 224, 230], [43, 42, 51]],
    popup_highlight_text: [[21, 20, 26], null],
    sidebar: [[255, 255, 255], [28, 27, 34]],
    sidebar_text: [[21, 20, 26], [249, 249, 250]],
    sidebar_border: [[21, 20, 26, 0.1], [251, 251, 254, 0.1]],
    ntp_background: [[249, 249, 251], [43, 42, 51]],
    ntp_card_background: [null, [66, 65, 77]],
    ntp_text: [[21, 20, 26], [251, 251, 254]]
};

function protonVariants(theme) {
    const colors = theme?.colors;
    if (!Array.isArray(colors?.frame) || theme.images) return null;
    const scheme = theme.properties?.color_scheme;
    if (scheme && scheme !== 'system') return null;
    if (Object.keys(colors).some(key => colors[key] != null && !Object.hasOwn(protonColors, key))) return null;
    // A resumed background page may see our restored dark variant.
    const entries = Object.entries(protonColors);
    const matches = index => entries.every(([key, pair]) => {
        const expected = pair[index];
        const value = colors[key];
        if (!expected) return value == null;
        return Array.isArray(value) && value.length === expected.length
            && expected.every((channel, i) => value[i] === channel);
    });
    if (!matches(0) && !(scheme === 'system' && matches(1))) return null;
    const variant = i => ({
        colors: Object.fromEntries(entries.filter(([, pair]) => pair[i]).map(([key, pair]) => [key, pair[i]])),
        properties: { color_scheme: 'system' }
    });
    return { light: variant(0), dark: variant(1) };
}

async function readThemeVariants(theme) {
    const images = theme?.images;
    const source = [images?.theme_frame, ...(images?.additional_backgrounds || [])]
        .find(value => typeof value === 'string' && value.startsWith('moz-extension://'));
    if (!source) return protonVariants(theme);
    try {
        const root = new URL('/', source);
        const response = await fetch(new URL('manifest.json', root), { redirect: 'error' });
        const manifest = await response.json();
        if (!manifest.theme || !manifest.dark_theme) return null;
        const localImage = image => {
            if (typeof image !== 'string') return image;
            const url = new URL(image, root);
            return url.href.startsWith(root.href) ? url.href : null;
        };
        for (const variant of [manifest.theme, manifest.dark_theme]) {
            variant.properties = { ...variant.properties, color_scheme: 'system' };
            const assets = variant.images;
            if (assets?.theme_frame) assets.theme_frame = localImage(assets.theme_frame);
            if (assets?.additional_backgrounds) {
                assets.additional_backgrounds = assets.additional_backgrounds.map(localImage);
            }
        }
        return { light: manifest.theme, dark: manifest.dark_theme };
    } catch (_) {
        return null;
    }
}

// theme.update rejects other extensions' URLs and SVG data. Decode locally
// once per base theme and keep the rasterized backgrounds out of storage.
async function prepareThemeImage(image) {
    if (typeof image !== 'string' || !image.startsWith('moz-extension://')) return image;
    let url;
    try {
        const response = await fetch(image, { redirect: 'error' });
        if (!response.ok) return null;
        url = URL.createObjectURL(await response.blob());
        const img = new Image();
        img.src = url;
        await img.decode();
        if (!img.naturalWidth || !img.naturalHeight || img.naturalWidth * img.naturalHeight > 16777216) return null;
        const canvas = document.createElement('canvas');
        canvas.width = img.naturalWidth;
        canvas.height = img.naturalHeight;
        canvas.getContext('2d').drawImage(img, 0, 0);
        return canvas.toDataURL('image/png');
    } catch (_) {
        return null;
    } finally {
        if (url) URL.revokeObjectURL(url);
    }
}

async function prepareFirefoxBase(base) {
    if (!base?.images) return base;
    const images = { ...base.images };
    if (images.theme_frame) images.theme_frame = await prepareThemeImage(images.theme_frame);
    if (images.additional_backgrounds) {
        images.additional_backgrounds = await Promise.all(images.additional_backgrounds.map(prepareThemeImage));
    }
    return { ...base, images };
}

async function rememberFirefoxBase(theme, dark) {
    preparedBase = null;
    userBaseFirefoxTheme = baseVariants
        ? (dark ? baseVariants.dark : baseVariants.light)
        : (WorkspacesThemes.isNonEmptyTheme(theme) ? theme : null);
    devicePrefersDark = baseVariants ? dark : WorkspacesThemes.detectThemeIsDark(userBaseFirefoxTheme, dark);
    hasStoredDeviceScheme = true;
    hasCapturedBaseTheme = true;
    await browser.storage.local.set({ devicePrefersDark, userBaseFirefoxTheme });
}

async function captureBaseFirefoxThemeIfNeeded() {
    if (hasCapturedBaseTheme || typeof WorkspacesThemes === 'undefined') return;
    if (!browser.theme?.getCurrent) {
        await rememberFirefoxBase(null, readRawMediaPrefersDark());
        return;
    }
    const current = await browser.theme.getCurrent();
    const overlay = lastAppliedThemeSnapshot && themeObjectsMatch(current, lastAppliedThemeSnapshot);
    if (lastAppliedThemeSnapshot && browser.windows?.getAll) {
        const windows = await browser.windows.getAll({ windowTypes: ['normal'] });
        for (const win of windows) {
            const live = await browser.theme.getCurrent(win.id).catch(() => null);
            if (live && themeObjectsMatch(live, lastAppliedThemeSnapshot)) appliedThemeWindows.add(win.id);
        }
        if (!appliedThemeWindows.size) {
            lastAppliedThemeSnapshot = null;
            await browser.storage.local.set({ lastAppliedWorkspacesTheme: null });
        }
    }
    // A suspended MV3 page can wake up with our overlay still on every window.
    // A restored theme can also contain local PNG copies of the original assets.
    const restored = userBaseFirefoxTheme?.images && current?.images
        && themeObjectsMatch(current, userBaseFirefoxTheme)
        && [current.images.theme_frame, ...(current.images.additional_backgrounds || [])]
            .some(url => typeof url === 'string' && url.startsWith('data:image/'));
    const source = overlay || restored ? userBaseFirefoxTheme : current;
    baseVariants = await readThemeVariants(source);
    // On upgrade Firefox drops the old window overrides and can leave Default
    // painted even after 1.26's Disable. Only the old cache lacks the scheme.
    const migrateProton = baseVariants && !source?.images && !userBaseFirefoxTheme?.properties?.color_scheme
        && protonVariants(userBaseFirefoxTheme);
    const forced = overlay && lastAppliedThemeSnapshot?.properties?.color_scheme !== 'system';
    await rememberFirefoxBase(source, forced && hasStoredDeviceScheme ? devicePrefersDark : readRawMediaPrefersDark());
    const restoredVariant = !overlay && baseVariants && (restored || current?.properties?.color_scheme === 'system');
    if ((migrateProton || restoredVariant) && browser.windows?.getAll) {
        for (const win of await browser.windows.getAll({ windowTypes: ['normal'] })) {
            if (migrateProton) appliedThemeWindows.add(win.id);
            else restoredVariantWindows.add(win.id);
        }
    }
}

function followsSystemScheme() {
    return !userBaseFirefoxTheme || !!baseVariants || userBaseFirefoxTheme.properties?.color_scheme === 'system';
}

async function applyWorkspaceThemeForWindow(windowId, ws) {
    if (!browser.theme?.update || typeof WorkspacesThemes === 'undefined') return;
    const theme = !isAllTabsMode && ws ? WorkspacesThemes.normalizeWorkspaceTheme(ws.theme) : null;
    const parts = WorkspacesThemes.partsForWorkspace(workspaceThemeParts, ws?.id);
    const overlay = theme && WorkspacesThemes.THEME_PART_KEYS.some(key => key !== 'sidebar' && parts[key]);
    if (!overlay && !appliedThemeWindows.has(windowId)) return;

    let base = userBaseFirefoxTheme;
    if (base?.images && (!overlay || !parts.frame)) {
        preparedBase ||= prepareFirefoxBase(base);
        base = await preparedBase;
    }
    const next = overlay
        ? WorkspacesThemes.buildFirefoxTheme(theme, parts, base, devicePrefersDark)
        : WorkspacesThemes.buildRestorableBaseTheme(base, devicePrefersDark);
    // Firefox reset paints Default even when getCurrent still reports the
    // installed theme (bug 1415267). Only use it for the actual default.
    if (next) {
        const full = overlay && WorkspacesThemes.THEME_PART_KEYS.every(key => parts[key]);
        if (followsSystemScheme() && (!full || theme.mode === 'auto')) {
            next.properties.color_scheme = 'system';
        }
        try {
            await browser.theme.update(windowId, next);
        } catch (error) {
            if (!next.images) throw error;
            // Older Firefox builds may reject newer background formats.
            delete next.images;
            for (const key of Object.keys(next.properties)) {
                if (key.startsWith('additional_backgrounds_')) delete next.properties[key];
            }
            await browser.theme.update(windowId, next);
        }
    } else {
        await browser.theme.reset(windowId);
    }

    if (overlay) {
        restoredVariantWindows.delete(windowId);
        appliedThemeWindows.add(windowId);
        lastAppliedThemeSnapshot = { colors: next.colors, properties: next.properties };
    } else {
        appliedThemeWindows.delete(windowId);
        if (baseVariants) restoredVariantWindows.add(windowId);
        if (!appliedThemeWindows.size) lastAppliedThemeSnapshot = null;
    }
    await browser.storage.local.set({ lastAppliedWorkspacesTheme: lastAppliedThemeSnapshot });
}

function applyActiveWorkspaceTheme(targetWindowId = null) {
    const run = themeApplyQueue.then(async () => {
        if (!browser.theme?.update || typeof WorkspacesThemes === 'undefined') return;
        await captureBaseFirefoxThemeIfNeeded();
        const ws = !isAllTabsMode && currentWorkspaceId && Array.isArray(workspaces)
            ? workspaces.find(w => w.id === currentWorkspaceId) || null
            : null;
        let windowIds = [];
        if (typeof targetWindowId === 'number') {
            windowIds = [targetWindowId];
        } else if (browser.windows?.getAll) {
            const windows = await browser.windows.getAll({ windowTypes: ['normal'] }).catch(() => []);
            windowIds = windows.map(w => w.id).filter(id => typeof id === 'number');
        }
        for (const winId of windowIds) {
            await applyWorkspaceThemeForWindow(winId, ws).catch(error => {
                console.warn('Could not apply workspace theme to window', winId, error);
            });
        }
        if (typeof updateContextMenus === 'function') {
            updateContextMenus().catch(() => {});
        }
    });
    themeApplyQueue = run.catch(() => {});
    return run;
}

function isMonochromeWorkspaceIcon(relPath) {
    if (!relPath) return false;
    if (relPath.startsWith('icons/workspace-picker/logos/')) return false;
    if (relPath === 'icons/main1-200.png' || relPath === 'icons/addon-128.png') return false;
    return true;
}

function measureOpaqueBounds(canvas) {
    const w = canvas.width;
    const h = canvas.height;
    const data = canvas.getContext('2d').getImageData(0, 0, w, h).data;
    let minX = w, minY = h, maxX = -1, maxY = -1;
    for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
            if (data[(y * w + x) * 4 + 3] > 16) {
                if (x < minX) minX = x;
                if (y < minY) minY = y;
                if (x > maxX) maxX = x;
                if (y > maxY) maxY = y;
            }
        }
    }
    if (maxX < minX || maxY < minY) return { x: 0, y: 0, w, h };
    return { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 };
}

function drawRecoveryDotOnCanvas(ctx, size) {
    ctx.beginPath();
    ctx.arc(size * 0.82, size * 0.18, size * 0.18, 0, Math.PI * 2);
    ctx.fillStyle = '#1c1b22';
    ctx.fill();
    ctx.beginPath();
    ctx.arc(size * 0.82, size * 0.18, size * 0.135, 0, Math.PI * 2);
    ctx.fillStyle = '#e84c50';
    ctx.fill();
}

function buildScaledIconCanvases(srcCanvas, sizes, inkColor, monochrome, options = {}) {
    const bounds = measureOpaqueBounds(srcCanvas);
    const canvases = {};
    for (const size of sizes) {
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = size;
        const ctx = canvas.getContext('2d');
        const pad = size * 0.05;
        const maxDim = size - pad * 2;
        const scale = Math.min(maxDim / bounds.w, maxDim / bounds.h);
        const drawW = bounds.w * scale;
        const drawH = bounds.h * scale;
        const dx = (size - drawW) / 2;
        const dy = (size - drawH) / 2;
        ctx.drawImage(srcCanvas, bounds.x, bounds.y, bounds.w, bounds.h, dx, dy, drawW, drawH);
        if (monochrome) {
            ctx.globalCompositeOperation = 'source-in';
            ctx.fillStyle = inkColor;
            ctx.fillRect(0, 0, size, size);
            ctx.globalCompositeOperation = 'source-over';
        }
        if (options.withRecoveryDot) {
            drawRecoveryDotOnCanvas(ctx, size);
        }
        canvases[size] = canvas;
    }
    return canvases;
}

function buildScaledToolbarImageSet(srcCanvas, sizes, inkColor, monochrome, options = {}) {
    const canvases = buildScaledIconCanvases(srcCanvas, sizes, inkColor, monochrome, options);
    const images = {};
    for (const size of sizes) {
        const canvas = canvases[size];
        images[size] = canvas.getContext('2d').getImageData(0, 0, size, size);
    }
    return images;
}

async function loadWorkspaceIconSourceCanvas(iconValue, inkColor) {
    if (typeof iconValue !== 'string' || !iconValue.startsWith('img:')) return null;
    const rel = iconValue.slice(4);
    if (!rel || rel.includes('..') || !/^icons\/[\w./-]+\.(png|svg|webp|gif)$/i.test(rel)) {
        return null;
    }
    const monochrome = isMonochromeWorkspaceIcon(rel);
    let objectUrl = null;
    let imgSrc = browser.runtime.getURL(rel);
    if (/\.svg$/i.test(rel)) {
        try {
            const res = await fetch(imgSrc);
            if (res.ok) {
                let svgText = await res.text();
                svgText = svgText.replace(/<svg\b([^>]*)>/i, (match, attrs) => {
                    const cleaned = attrs.replace(/\s+(?:width|height)\s*=\s*(?:"[^"]*"|'[^']*')/gi, '');
                    const vbMatch = cleaned.match(/\bviewBox\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
                    let w = 128;
                    let h = 128;
                    if (vbMatch) {
                        const parts = (vbMatch[1] || vbMatch[2] || '').trim().split(/[\s,]+/).map(Number);
                        if (parts.length === 4 && parts[2] > 0 && parts[3] > 0) {
                            const scale = 128 / Math.max(parts[2], parts[3]);
                            w = Math.max(16, Math.round(parts[2] * scale));
                            h = Math.max(16, Math.round(parts[3] * scale));
                        }
                    }
                    const extraViewBox = vbMatch ? '' : ' viewBox="0 0 24 24"';
                    return `<svg${cleaned}${extraViewBox} width="${w}" height="${h}">`;
                });
                if (monochrome) {
                    svgText = svgText.replace(/currentColor/gi, inkColor);
                }
                objectUrl = URL.createObjectURL(new Blob([svgText], { type: 'image/svg+xml' }));
                imgSrc = objectUrl;
            }
        } catch (_) {}
    }
    try {
        const img = new Image();
        img.src = imgSrc;
        await new Promise((resolve, reject) => {
            img.onload = resolve;
            img.onerror = reject;
        });
        const srcSize = 128;
        const srcCanvas = document.createElement('canvas');
        srcCanvas.width = srcCanvas.height = srcSize;
        const srcCtx = srcCanvas.getContext('2d');
        const nw = img.naturalWidth || srcSize;
        const nh = img.naturalHeight || srcSize;
        const fit = Math.min(srcSize / nw, srcSize / nh);
        const dw = nw * fit;
        const dh = nh * fit;
        srcCtx.drawImage(img, (srcSize - dw) / 2, (srcSize - dh) / 2, dw, dh);
        return { srcCanvas, monochrome, rel };
    } finally {
        if (objectUrl) URL.revokeObjectURL(objectUrl);
    }
}

async function renderWorkspaceMenuIcons(iconValue, inkColor) {
    if (typeof iconValue !== 'string' || !iconValue.startsWith('img:')) return null;
    const rel = iconValue.slice(4);
    if (!rel || rel.includes('..') || !/^icons\/[\w./-]+\.(png|svg|webp|gif)$/i.test(rel)) {
        return null;
    }
    if (!isMonochromeWorkspaceIcon(rel)) {
        return { "16": rel };
    }
    if (typeof document === 'undefined') {
        return { "16": rel };
    }
    const cacheKey = `${rel}|${inkColor}`;
    if (menuIconDataUrlCache.has(cacheKey)) {
        return menuIconDataUrlCache.get(cacheKey);
    }
    try {
        const loaded = await loadWorkspaceIconSourceCanvas(iconValue, inkColor);
        if (!loaded) return { "16": rel };
        const canvases = buildScaledIconCanvases(loaded.srcCanvas, [16, 32], inkColor, loaded.monochrome);
        const result = {
            "16": canvases[16].toDataURL('image/png'),
            "32": canvases[32].toDataURL('image/png')
        };
        if (menuIconDataUrlCache.size >= 200) {
            menuIconDataUrlCache.clear();
        }
        menuIconDataUrlCache.set(cacheKey, result);
        return result;
    } catch (_) {
        return { "16": rel };
    }
}

async function renderWorkspaceToolbarImageData(iconValue, inkColor, options = {}) {
    const sizes = [16, 32, 64];
    if (typeof iconValue === 'string' && iconValue.startsWith('img:')) {
        const loaded = await loadWorkspaceIconSourceCanvas(iconValue, inkColor);
        if (!loaded) return null;
        return buildScaledToolbarImageSet(loaded.srcCanvas, sizes, inkColor, loaded.monochrome, options);
    }

    const glyph = typeof iconValue === 'string' && iconValue.trim() ? iconValue.trim() : '📁';
    const srcCanvas = document.createElement('canvas');
    srcCanvas.width = srcCanvas.height = 96;
    const srcCtx = srcCanvas.getContext('2d');
    srcCtx.textAlign = 'center';
    srcCtx.textBaseline = 'middle';
    srcCtx.font = '72px "Segoe UI Emoji", "Apple Color Emoji", "Noto Color Emoji", system-ui, sans-serif';
    srcCtx.fillStyle = inkColor;
    srcCtx.fillText(glyph, 48, 52);
    return buildScaledToolbarImageSet(srcCanvas, sizes, inkColor, false, options);
}

async function getCurrentThemeSnapshot() {
    let currentThemeObj = lastAppliedThemeSnapshot;
    if (browser.theme?.getCurrent) {
        try {
            const live = await browser.theme.getCurrent();
            if (live && typeof live === 'object') currentThemeObj = live;
        } catch (_) {}
    }
    return currentThemeObj;
}

async function resolveCurrentToolbarInkColor() {
    const currentThemeObj = await getCurrentThemeSnapshot();
    return typeof WorkspacesThemes !== 'undefined'
        ? WorkspacesThemes.getToolbarInkColor(currentThemeObj, prefersDarkScheme())
        : (prefersDarkScheme() ? '#fbfbfe' : '#15141a');
}

async function resolveContextMenuInkColor() {
    const currentThemeObj = await getCurrentThemeSnapshot();
    if (typeof WorkspacesThemes !== 'undefined' && typeof WorkspacesThemes.getContextMenuInkColor === 'function') {
        return WorkspacesThemes.getContextMenuInkColor(currentThemeObj, prefersDarkScheme());
    }
    return prefersDarkScheme() ? '#fbfbfe' : '#15141a';
}

async function getDynamicSidebarIconImageData(withRecoveryDot = false) {
    if (toolbarIconMode === 'addon' || isAllTabsMode || !currentWorkspaceId) {
        return null;
    }
    const ws = Array.isArray(workspaces)
        ? workspaces.find(w => w.id === currentWorkspaceId)
        : null;
    if (!ws || !ws.icon) return null;
    const inkColor = await resolveCurrentToolbarInkColor();
    try {
        return await renderWorkspaceToolbarImageData(ws.icon, inkColor, { withRecoveryDot });
    } catch (_) {
        return null;
    }
}

function updateToolbarActionAppearance() {
    const run = actionIconQueue.then(async () => {
        if (!isStateReadyForIcons) return;
        if (browser.sidebarAction?.setTitle) {
            browser.sidebarAction.setTitle({ title: getIdleActionTitle() }).catch(() => {});
        }
        if (typeof updateRecoverySidebarIcon === 'function') {
            updateRecoverySidebarIcon().catch(() => {});
        }
        if (!browser.action?.setIcon) return;
        const ws = (toolbarIconMode !== 'addon' && !isAllTabsMode && currentWorkspaceId && Array.isArray(workspaces))
            ? (workspaces.find(w => w.id === currentWorkspaceId) || null)
            : null;
        if (!ws || !ws.icon) {
            const defaultKey = 'default';
            if (lastActionIconKey === defaultKey) return;
            await browser.action.setIcon({ path: 'icons/main1-200.png' });
            lastActionIconKey = defaultKey;
            return;
        }
        const inkColor = await resolveCurrentToolbarInkColor();
        const dynamicKey = `ws|${ws.id}|${ws.icon}|${inkColor}`;
        if (lastActionIconKey === dynamicKey) return;
        try {
            const imageData = await renderWorkspaceToolbarImageData(ws.icon, inkColor);
            if (imageData) {
                await browser.action.setIcon({ imageData });
                lastActionIconKey = dynamicKey;
                return;
            }
        } catch (_) {}
        if (lastActionIconKey !== 'default') {
            await browser.action.setIcon({ path: 'icons/main1-200.png' });
            lastActionIconKey = 'default';
        }
    });
    actionIconQueue = run.catch(() => {});
    return run;
}

let globalThemeUpdateTimer = null;
if (typeof browser !== 'undefined' && browser.theme?.onUpdated) {
    browser.theme.onUpdated.addListener(({ windowId, theme }) => {
        // Our updates and resets are per-window. Only a global event changes
        // Firefox's installed theme. A switch emits an empty theme first.
        if (typeof windowId === 'number' || typeof WorkspacesThemes === 'undefined') return;
        clearTimeout(globalThemeUpdateTimer);
        globalThemeUpdateTimer = setTimeout(() => {
            globalThemeUpdateTimer = null;
            themeApplyQueue = themeApplyQueue.then(async () => {
                restoredVariantWindows.clear();
                baseVariants = await readThemeVariants(theme);
                await rememberFirefoxBase(theme, readRawMediaPrefersDark());
            }).catch(console.warn);
            applyActiveWorkspaceTheme().then(() => updateToolbarActionAppearance()).catch(console.warn);
        }, 150);
    });
}

if (typeof browser !== 'undefined' && browser.windows?.onCreated) {
    browser.windows.onCreated.addListener((win) => {
        if (!win || win.type !== 'normal' || typeof win.id !== 'number') return;
        runWhenReady(async () => {
            if (!win.incognito && sessionJournal) {
                const winUuid = await ensureWindowUuid(win);
                if (winUuid) {
                    await sessionJournal.upsertWindow({
                        windowUuid: winUuid,
                        browserWindowId: win.id,
                        activeWorkspaceId: currentWorkspaceId || null,
                        state: 'open'
                    });
                }
            }
            await applyActiveWorkspaceTheme(win.id);
            await updateToolbarActionAppearance();
            if (tabProtection && !isAllTabsMode) {
                await tabProtection.syncWindow(win.id);
            }
        }).catch(() => {});
    });
}
if (typeof browser !== 'undefined' && browser.windows?.onRemoved) {
    browser.windows.onRemoved.addListener((windowId) => {
        appliedThemeWindows.delete(windowId);
        restoredVariantWindows.delete(windowId);
        const winUuid = windowUuidMap.get(windowId);
        windowUuidMap.delete(windowId);
        if (sessionJournal && winUuid) {
            sessionJournal.recordWindowClosed(winUuid).catch(() => {});
        }
    });
}

try {
    if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
        const darkMedia = window.matchMedia('(prefers-color-scheme: dark)');
        const onSchemeChange = () => {
            if (isInitializingState || globalThemeUpdateTimer || !hasCapturedBaseTheme) return;
            // The background page follows Firefox chrome. Ignore changes from
            // explicitly forced workspace palettes, but track live system changes.
            if (lastAppliedThemeSnapshot && lastAppliedThemeSnapshot.properties?.color_scheme !== 'system') return;
            if (!followsSystemScheme() || devicePrefersDark === darkMedia.matches) return;
            themeApplyQueue = themeApplyQueue.then(async () => {
                for (const id of restoredVariantWindows) appliedThemeWindows.add(id);
                await rememberFirefoxBase(userBaseFirefoxTheme, darkMedia.matches);
            }).catch(console.warn);
            applyActiveWorkspaceTheme().then(() => updateToolbarActionAppearance()).catch(console.warn);
        };
        if (typeof darkMedia.addEventListener === 'function') {
            darkMedia.addEventListener('change', onSchemeChange);
        }
    }
} catch (_) {}

function getIdleActionTitle() {
    if (isAllTabsMode) {
        const allLabel = typeof getMessage === 'function' ? getMessage('allTabs') : '';
        return `Workspaces - ${allLabel || 'All Tabs'}`;
    }
    const activeWs = Array.isArray(workspaces)
        ? workspaces.find(w => w.id === currentWorkspaceId)
        : null;
    if (activeWs && activeWs.name) {
        return `Workspaces - ${activeWs.name}`;
    }
    return 'Workspaces';
}

// --- Firefox Sync (browser.storage.sync) — added in 1.14 -------------------------------
//
// Invariants respected here (see .project/context.md):
//   * Remote data is applied ONLY through restoreData(), the existing hardened restore path.
//   * A push never happens while initializing, while restoring, or while a conflict is
//     waiting for the user — so nothing is silently overwritten on either side.
//   * An empty local document never overwrites a non-empty remote one.
//   * No orphan adoption, no extra permissions: storage.sync is part of "storage".

const SYNC_LOCAL_KEYS = [
    'syncEnabled', 'syncDeviceId', 'syncLastSyncAt', 'syncLastPreparedAt', 'syncLastRemoteUpdateAt',
    'syncLastRemoteVersion', 'syncLastTransferStats', 'syncLastFingerprint', 'syncJoined', 'syncPrefs',
    'syncDeviceJoinedAt', 'syncDeviceReceivedAt',
    // 1.18: convergence bookkeeping
    'syncBaseFp', 'syncWsRevs', 'syncTombstones', 'syncWsShape', 'syncLocalChangedAt',
    // 1.19.5: per-URL birth times so a close tombstone is not cleared while the tab is still open
    'syncTabBorn', 'syncBaseDoc'
];
const SYNC_PREPARE_ALARM = 'syncPrepareSnapshot';
const LEGACY_SYNC_PULL_ALARM = 'syncPeriodicPull';
const SYNC_PREPARE_DEBOUNCE_MS = 5000;
const SYNC_DEV_PREFIX = 'sync_dev_';
const SYNC_LEAVE_PREFIX = 'sync_leave_';
const SYNC_LEAVE_FORCE_MS = 7 * 24 * 60 * 60 * 1000;

let syncEnabled = true;            // master toggle, default ON
let syncDeviceId = null;
let syncLastSyncAt = 0;
let syncLastPreparedAt = 0;
let syncLastRemoteUpdateAt = 0;
let syncLastRemoteVersion = null;
let syncDeviceJoinedAt = 0;
let syncDeviceReceivedAt = {};
let syncLastTransferStats = null;
let syncLastFingerprint = null;
let syncJoined = false;
// Fingerprint at the last successful exchange — the point both sides diverged from.
let syncBaseFp = null;
let syncBaseDoc = null;              // local-only common ancestor for multiset reconciliation
let syncWsRevs = {};                 // { wsId: { r, m } }
let syncTombstones = { w: {}, u: {} };
let syncWsShape = {};                // { wsId: { n, c, o } } — rename/reorder detection
// URL birth map: tombKey(wsId, url) → ms. Reopen stamps a newer value to beat a tombstone.
let syncTabBorn = {};
let syncLocalChangedAt = 0;
let syncPrefs = { theme: true, language: true, sidebar: true, uiSettings: true, actionLogs: true };
let syncLastError = null;
let syncLastMessage = null;
let recoveryAttentionUnread = false;
let recoveryAttentionRevision = 0;
let actionBadgeQueue = Promise.resolve();
let sidebarIconQueue = Promise.resolve();
let syncStatus = 'idle';           // idle | syncing | join | error | unavailable | waiting
let pendingSyncJoin = null;
let pendingSyncJoinDoc = null;
let syncBusy = false;
let syncApplyInProgress = false;
let syncInitialized = false;
let syncInitPromise = null;
let syncOperationTail = Promise.resolve();

function enqueueSyncOperation(operation) {
    const result = syncOperationTail.then(operation);
    syncOperationTail = result.catch(() => {});
    return result;
}
let syncDeviceLabel = null;

// --- 1.19 safety rails -----------------------------------------------------------------
// A remote document must never be applied silently when it means opening a pile of tabs.
// Duplicate opens are prevented by tabIntendedUrl identity + live planCreations guard —
// not by stopping sync after "same URL N times" (that only fires after flooding already
// started and confuses the user).
const SYNC_SNOOZE_MS = 10 * 60 * 1000;  // "Later" on first-join prompt keeps quiet for this long

// tabId → the URL the sync apply asked for. While a tab is still loading, tab.url is
// about:blank (and after a redirect it differs from what we requested), so without this the
// diff keeps seeing the URL as missing and creates it again on every single cycle — that is
// exactly how 165 tabs became 300+.
const tabIntendedUrl = {};
const settledSyncTabs = new Set();

function persistTabSyncIdentity(tabId, actualUrl, settled = false) {
    if (!browser.sessions || !browser.sessions.setTabValue) return Promise.resolve();
    return browser.sessions.setTabValue(tabId, 'syncIdentity', {
        url: tabIntendedUrl[tabId], actualUrl, settled
    }).catch(() => {});
}
let pendingSyncApply = null;            // { adds, removes, fp, summary }
let pendingSyncApplyDoc = null;
let syncApplySnoozeUntil = 0;

function broadcastSyncApplyProgress(phase, done, total, details = {}) {
    if (!total) return;
    const safeDone = Math.max(0, Math.min(total, done));
    const progress = Math.round((safeDone / total) * 100);
    browser.runtime.sendMessage({
        action: 'SYNC_APPLY_PROGRESS',
        phase,
        done: safeDone,
        total,
        progress,
        ...details
    }).catch(() => {});
}

/** Soft edge pulse + toast in sidebar/options when those pages are open. */
function broadcastSyncBreath(kind, details = {}) {
    if (kind !== 'changed' || details.working || !(details.added > 0 || details.removed > 0)) return;
    const payloadKind = kind === 'quiet' ? 'quiet' : 'changed';
    // Quiet pulses never toast; changed toasts only when the caller wants counts.
    const showToast = payloadKind === 'quiet' ? false : (details.showToast !== false);
    browser.storage.local.get('syncBreathTheme').then((res) => {
        browser.runtime.sendMessage({
            action: 'SYNC_ACTIVITY',
            kind: payloadKind,
            theme: (res && res.syncBreathTheme) || 'orange',
            added: details.added || 0,
            removed: details.removed || 0,
            working: !!details.working,
            showToast
        }).catch(() => {});
    }).catch(() => {
        browser.runtime.sendMessage({
            action: 'SYNC_ACTIVITY',
            kind: payloadKind,
            theme: 'orange',
            added: details.added || 0,
            removed: details.removed || 0,
            working: !!details.working,
            showToast
        }).catch(() => {});
    });
}

function syncApi() {
    return (typeof WorkspacesSync !== 'undefined') ? WorkspacesSync : null;
}

function syncTombstoneFingerprint(value) {
    return syncApi().tombstoneFingerprint(value);
}

function ensureSyncJoinedAt() {
    if (!syncDeviceJoinedAt) syncDeviceJoinedAt = Date.now();
}

function generateDeviceId() {
    try {
        if (globalThis.crypto && typeof globalThis.crypto.randomUUID === 'function') {
            return globalThis.crypto.randomUUID();
        }
    } catch (e) { /* fall through */ }
    return 'dev_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 10);
}

function getSyncState() {
    const api = syncApi();
    return {
        available: !!(api && api.isAvailable()),
        enabled: syncEnabled,
        joined: syncJoined,
        baseFp: syncBaseFp,
        pendingApply: pendingSyncApply,
        localChangedAt: syncLocalChangedAt,
        status: syncStatus,
        lastSyncAt: syncLastSyncAt || 0,
        lastPreparedAt: syncLastPreparedAt || 0,
        lastRemoteUpdateAt: syncLastRemoteUpdateAt || 0,
        lastTransferStats: syncLastTransferStats,
        lastError: syncLastError,
        lastMessage: syncLastMessage,
        deviceId: syncDeviceId,
        deviceLabel: syncDeviceLabel,
        prefs: { ...syncPrefs },
        join: pendingSyncJoin,
        // legacy alias so older options pages still open the join modal
        conflict: pendingSyncJoin
    };
}

function broadcastSyncState() {
    browser.runtime.sendMessage({ action: 'SYNC_STATE_CHANGED', state: getSyncState() }).catch(() => {});
}

function setSyncStatus(status, error = null, message = null) {
    syncStatus = status;
    syncLastError = error;
    if (message !== undefined) syncLastMessage = message;
    broadcastSyncState();
    updateSyncActionBadge().catch(() => {});
}

function updateSyncActionBadge() {
    const run = actionBadgeQueue.then(async () => {
        if (!browser.action?.setBadgeText) return;
        if (recoveryAttentionUnread) {
            await browser.action.setBadgeBackgroundColor({ color: '#e84c50' });
            await browser.action.setBadgeText({ text: '•' });
            await browser.action.setTitle({ title: getMessage('recoveryIndicator') || 'Workspaces' });
        } else if (pendingSyncJoin || pendingSyncApply) {
            await browser.action.setBadgeBackgroundColor({ color: '#ff9400' });
            await browser.action.setBadgeText({ text: '!' });
            await browser.action.setTitle({ title: getMessage('syncJoinTitle') || 'Sync join needed' });
        } else if (syncStatus === 'error') {
            await browser.action.setBadgeBackgroundColor({ color: '#ff5555' });
            await browser.action.setBadgeText({ text: '!' });
            await browser.action.setTitle({ title: 'Workspaces' });
        } else {
            await browser.action.setBadgeText({ text: '' });
            await browser.action.setTitle({ title: typeof getIdleActionTitle === 'function' ? getIdleActionTitle() : 'Workspaces' });
        }
    });
    actionBadgeQueue = run.catch(() => {});
    return run;
}

function updateRecoverySidebarIcon() {
    const run = sidebarIconQueue.then(async () => {
        if ((typeof isStateReadyForIcons !== 'undefined' && !isStateReadyForIcons) || !browser.sidebarAction?.setIcon) return;
        const hasDedupe = typeof lastSidebarIconKey !== 'undefined';
        if (typeof getDynamicSidebarIconImageData === 'function') {
            const ws = (toolbarIconMode !== 'addon' && !isAllTabsMode && currentWorkspaceId && Array.isArray(workspaces))
                ? (workspaces.find(w => w.id === currentWorkspaceId) || null)
                : null;
            if (ws && ws.icon) {
                const inkColor = await resolveCurrentToolbarInkColor();
                const dynamicKey = `ws|${ws.id}|${ws.icon}|${inkColor}|${recoveryAttentionUnread}`;
                if (hasDedupe && lastSidebarIconKey === dynamicKey) return;
                const dynamicImages = await renderWorkspaceToolbarImageData(ws.icon, inkColor, { withRecoveryDot: recoveryAttentionUnread }).catch(() => null);
                if (dynamicImages) {
                    await browser.sidebarAction.setIcon({ imageData: dynamicImages });
                    if (hasDedupe) lastSidebarIconKey = dynamicKey;
                    return;
                }
            }
        }
        const fallbackKey = `default|${recoveryAttentionUnread}`;
        if (hasDedupe && lastSidebarIconKey === fallbackKey) return;
        if (!recoveryAttentionUnread) {
            await browser.sidebarAction.setIcon({ path: 'icons/main1-200.png' });
            if (hasDedupe) lastSidebarIconKey = fallbackKey;
            return;
        }
        const icon = new Image();
        icon.src = browser.runtime.getURL('icons/main1-200.png');
        await new Promise((resolve, reject) => { icon.onload = resolve; icon.onerror = reject; });
        const images = {};
        for (const size of [16, 32, 64]) {
            const canvas = document.createElement('canvas');
            canvas.width = canvas.height = size;
            const ctx = canvas.getContext('2d');
            ctx.drawImage(icon, 0, 0, size, size);
            ctx.beginPath(); ctx.arc(size * .82, size * .18, size * .18, 0, Math.PI * 2);
            ctx.fillStyle = '#1c1b22'; ctx.fill();
            ctx.beginPath(); ctx.arc(size * .82, size * .18, size * .135, 0, Math.PI * 2);
            ctx.fillStyle = '#e84c50'; ctx.fill();
            images[size] = ctx.getImageData(0, 0, size, size);
        }
        await browser.sidebarAction.setIcon({ imageData: images });
        if (hasDedupe) lastSidebarIconKey = fallbackKey;
    });
    sidebarIconQueue = run.catch(() => {});
    return run;
}
function refreshRecoveryIndicators(unread) {
    recoveryAttentionUnread = !!unread;
    updateSyncActionBadge().catch(() => {});
    updateRecoverySidebarIcon().catch(() => {});
}
browser.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local' || !changes.restoreRecoveryReport) return;
    recoveryAttentionRevision++;
    if (typeof isStateReadyForIcons !== 'undefined' && !isStateReadyForIcons) return;
    refreshRecoveryIndicators(changes.restoreRecoveryReport.newValue?.unread);
});
const initialRecoveryRevision = recoveryAttentionRevision;
(typeof initReadyPromise !== 'undefined' ? initReadyPromise : Promise.resolve())
    .then(() => browser.storage.local.get('restoreRecoveryReport'))
    .then(result => {
        if (recoveryAttentionRevision === initialRecoveryRevision) refreshRecoveryIndicators(result.restoreRecoveryReport?.unread);
    }).catch(() => {});

async function persistSyncState() {
    await browser.storage.local.set({
        syncEnabled,
        syncDeviceId,
        syncLastSyncAt,
        syncLastPreparedAt,
        syncLastRemoteUpdateAt,
        syncLastRemoteVersion,
        syncDeviceJoinedAt,
        syncDeviceReceivedAt,
        syncLastTransferStats,
        syncLastFingerprint,
        syncJoined,
        syncBaseFp,
        syncBaseDoc,
        syncWsRevs,
        syncTombstones,
        syncWsShape,
        syncLocalChangedAt,
        syncTabBorn,
        syncPrefs
    });
}

async function resolveDeviceLabel() {
    try {
        const info = await browser.runtime.getPlatformInfo();
        const os = (info && info.os) || 'unknown';
        const pretty = ({ win: 'Windows', mac: 'macOS', linux: 'Linux', android: 'Android', cros: 'ChromeOS' })[os] || os;
        // Firefox exposes neither the Sync device name nor the account e-mail to extensions
        // (sessions.getDevices was never implemented — bugzilla 1308059), so two machines on
        // the same OS would otherwise be indistinguishable. A short stable suffix from the
        // device id fixes that without inventing a fake identity. Proper nouns only, so the
        // label needs no translation.
        const suffix = String(syncDeviceId || '').replace(/[^a-zA-Z0-9]/g, '').slice(-4).toUpperCase();
        return suffix ? `Firefox · ${pretty} · ${suffix}` : `Firefox · ${pretty}`;
    } catch (e) {
        return 'Firefox';
    }
}

async function writeOwnDeviceRosterEntry(extra = {}) {
    try {
        if (!browser.storage.sync) return;
        if (!syncDeviceLabel) syncDeviceLabel = await resolveDeviceLabel();
        const key = SYNC_DEV_PREFIX + syncDeviceId;
        if (!syncDeviceJoinedAt) {
            const saved = await browser.storage.sync.get(key);
            const previous = saved && saved[key];
            syncDeviceJoinedAt = Number(previous && previous.joinedAt) || 0;
            if (syncDeviceJoinedAt) await browser.storage.local.set({ syncDeviceJoinedAt });
        }
        const entry = {
            id: syncDeviceId,
            label: syncDeviceLabel,
            lastSeen: Date.now(),
            joined: syncJoined,
            joinedAt: syncDeviceJoinedAt,
            fp: syncLastFingerprint,
            xfp: syncBaseDoc ? syncTombstoneFingerprint(syncBaseDoc.x) : null,
            enabled: syncEnabled,
            ...extra
        };
        await browser.storage.sync.set({ [key]: entry });
    } catch (e) { /* roster is best-effort; never block sync */ }
}

async function readDeviceRoster() {
    try {
        if (!browser.storage.sync) return [];
        const all = await browser.storage.sync.get(null);
        const devices = [];
        const leaves = {};
        for (const [key, value] of Object.entries(all || {})) {
            if (key.startsWith(SYNC_LEAVE_PREFIX) && value) {
                leaves[key.slice(SYNC_LEAVE_PREFIX.length)] = value;
            }
        }
        for (const [key, value] of Object.entries(all || {})) {
            if (!key.startsWith(SYNC_DEV_PREFIX) || !value || !value.id) continue;
            const leave = leaves[value.id];
            let status = value.enabled === false ? 'left' : (value.joined ? 'synced' : 'pending_join');
            // A device that switched sync back on after leaving is active again, even if the
            // old leave record has not been cleared yet (older versions never cleared it).
            const rejoinedAfterLeave = leave && leave.state === 'acked' && value.enabled !== false &&
                (value.lastSeen || 0) > (leave.ackedAt || 0);
            if (leave && leave.state === 'pending') status = 'pending_leave';
            if (leave && leave.state === 'acked' && !rejoinedAfterLeave) status = 'left';
            devices.push({
                id: value.id,
                label: value.label || value.id,
                lastSeen: value.lastSeen || 0,
                joinedAt: value.joinedAt || 0,
                joined: !!value.joined,
                enabled: value.enabled !== false,
                xfp: value.xfp || null,
                lastReceivedAt: syncDeviceReceivedAt[value.id] || 0,
                status,
                isSelf: value.id === syncDeviceId,
                leaveRequestedAt: leave && leave.requestedAt
            });
        }
        devices.sort((a, b) => (b.lastSeen || 0) - (a.lastSeen || 0));
        return devices;
    } catch (e) {
        return [];
    }
}

async function processLeaveIntents() {
    try {
        if (!browser.storage.sync || !syncDeviceId) return;
        const key = SYNC_LEAVE_PREFIX + syncDeviceId;
        const res = await browser.storage.sync.get(key);
        const leave = res && res[key];
        if (!leave) return;
        // "Remove now" on another device while this one was offline: the record is already
        // acknowledged on our behalf. Turn sync off here too, but do not publish this stale copy.
        const removedWhileAway = leave.state === 'acked' && leave.forced && leave.by !== syncDeviceId && syncEnabled;
        if (leave.state !== 'pending' && !removedWhileAway) return;

        // Final push optional; then disable sync locally and ack.
        if (!removedWhileAway && syncJoined && syncEnabled) {
            try { await pushSyncNow({ reason: 'leave-final', force: true }); } catch (e) { /* continue */ }
        }
        syncEnabled = false;
        syncJoined = false;
        pendingSyncJoin = null;
        pendingSyncJoinDoc = null;
        await persistSyncState();
        await browser.storage.sync.set({
            [key]: { ...leave, state: 'acked', ackedAt: Date.now(), by: syncDeviceId }
        });
        if (removedWhileAway) {
            // The other device removed us from the list on purpose; stay off it.
            await browser.storage.sync.remove(SYNC_DEV_PREFIX + syncDeviceId);
        } else {
            await writeOwnDeviceRosterEntry({ enabled: false, joined: false });
        }
        setSyncStatus('idle', null, 'LEFT');
    } catch (e) { /* ignore */ }
}


// --- 1.18: local change tracking (revisions + tombstones) -----------------------------
//
// Why this exists: automatic convergence without dialogs needs to know WHAT changed and
// WHETHER a missing tab was deleted or simply never seen. Without it a union merge
// resurrects every closed tab forever, and a timestamp comparison (1.17) always favoured
// the local snapshot, so the two devices just overwrote each other.

let syncMetaPersistTimer = null;
let syncPrepareTimer = null;

function scheduleSyncSnapshotPreparation() {
    if (!syncEnabled || !syncJoined) return;
    if (syncPrepareTimer) clearTimeout(syncPrepareTimer);
    syncPrepareTimer = setTimeout(() => {
        syncPrepareTimer = null;
        runWhenReady(() => enqueueSyncOperation(() => pullSyncNow({ reason: 'local-change' }))).catch(() => {});
    }, SYNC_PREPARE_DEBOUNCE_MS);
}

async function areTombstonesAcknowledged(x) {
    const count = ((x && x.u) || []).length + ((x && x.w) || []).length + ((x && x.k) || []).length;
    if (!count) return false;
    const fingerprint = syncTombstoneFingerprint(x);
    const roster = await readDeviceRoster();
    const participants = roster.filter(device => device.joined && device.enabled &&
        device.status !== 'left' && device.status !== 'pending_join');
    return participants.length > 0 && participants.every(device => device.xfp === fingerprint);
}

async function scheduleTombstoneCompactionIfReady(doc) {
    if (!doc || !(await areTombstonesAcknowledged(doc.x))) return;
    runWhenReady(() => enqueueSyncOperation(() => pullSyncNow({ reason: 'tombstones-acknowledged' }))).catch(() => {});
}

function scheduleSyncMetaPersist() {
    if (syncMetaPersistTimer) return;
    syncMetaPersistTimer = setTimeout(() => {
        syncMetaPersistTimer = null;
        browser.storage.local.set({
            syncWsRevs,
            syncTombstones,
            syncWsShape,
            syncLocalChangedAt,
            syncTabBorn
        }).catch(() => {});
    }, 2000);
}

function syncTrackingAllowed() {
    // syncInitialized matters: before the controller has loaded syncWsShape from storage,
    // every existing workspace would look brand new and get a pointless revision bump.
    return syncInitialized && !isInitializingState && !isRestoringData && !syncApplyInProgress;
}

function bumpWorkspaceRev(workspaceId, when) {
    if (!workspaceId || !syncTrackingAllowed()) return;
    const current = syncWsRevs[workspaceId] || { r: 0, m: 0 };
    const stamp = when || Date.now();
    syncWsRevs[workspaceId] = { r: (Number(current.r) || 0) + 1, m: stamp };
    syncLocalChangedAt = stamp;
    scheduleSyncMetaPersist();
    scheduleSyncSnapshotPreparation();
}

function recordTabTombstone(workspaceId, url, instanceId) {
    const api = syncApi();
    if (!api || !workspaceId || !url || !api.isSyncableUrl(url)) return;
    if (!syncTrackingAllowed()) return;
    if (!syncTombstones || !syncTombstones.u) syncTombstones = api.emptyTombstones();
    if (instanceId && api.recordInstanceTombstone) {
        api.recordInstanceTombstone(syncTombstones, workspaceId, url, instanceId);
        bumpWorkspaceRev(workspaceId);
        return;
    }
    const key = api.tombKey(workspaceId, url);
    const prev = syncTombstones.u[key];
    const prevN = (prev && typeof prev === 'object') ? (Number(prev.n) || 0)
        : (prev ? 1 : 0);
    const previousClose = typeof prev === 'object' ? Number(prev.t) || 0 : Number(prev) || 0;
    const stamp = Math.max(Date.now(), previousClose + 1, (Number(syncTabBorn[key]) || 0) + 1);
    syncTombstones.u[key] = { t: stamp, n: prevN + 1 };
    if (syncTabBorn[key]) delete syncTabBorn[key];
    bumpWorkspaceRev(workspaceId);
}

/** User opened/navigated to a URL: reopen clears one close-count for that URL. */
function noteSyncTabUrlAlive(workspaceId, url, instanceId) {
    const api = syncApi();
    if (!api || !workspaceId || !url || !api.isSyncableUrl(url)) return;
    if (!syncTrackingAllowed()) return;
    const key = api.tombKey(workspaceId, url);
    const instanceKey = instanceId && api.instanceTombKey ? api.instanceTombKey(workspaceId, url, instanceId) : null;
    if (instanceKey && syncTombstones.k?.[instanceKey]) {
        const closedAt = syncTombstones.k[instanceKey];
        delete syncTombstones.k[instanceKey];
        syncTabBorn[key] = Math.max(Date.now(), Number(closedAt) + 1);
        scheduleSyncMetaPersist();
        scheduleSyncSnapshotPreparation();
        return;
    }
    const tomb = syncTombstones.u && syncTombstones.u[key];
    // A reopen follows the close we have observed, even if device clocks differ.
    const closeTime = typeof tomb === 'object' ? Number(tomb.t) || 0 : Number(tomb) || 0;
    const now = Math.max(Date.now(), closeTime + 1);
    if (tomb) {
        const n = (typeof tomb === 'object') ? (Number(tomb.n) || 0) : 1;
        if (n <= 1) delete syncTombstones.u[key];
        else syncTombstones.u[key] = { t: (tomb.t || now), n: n - 1 };
        syncTabBorn[key] = now;
        scheduleSyncMetaPersist();
        scheduleSyncSnapshotPreparation();
        return;
    }
    if (!syncTabBorn[key]) {
        syncTabBorn[key] = now;
        scheduleSyncMetaPersist();
    }
    scheduleSyncSnapshotPreparation();
}

function adoptSyncTabBornFromDoc(doc) {
    const api = syncApi();
    if (!api || !doc || !doc.t) return;
    for (const [wsId, list] of Object.entries(doc.t)) {
        for (const entry of list || []) {
            const url = typeof entry === 'string' ? entry : entry && entry.u;
            const born = (entry && typeof entry === 'object') ? Number(entry.a) || 0 : 0;
            if (!url || !born) continue;
            const key = api.tombKey(wsId, url);
            const prev = Number(syncTabBorn[key]) || 0;
            if (born > prev) syncTabBorn[key] = born;
        }
    }
}

function recordWorkspaceTombstone(workspaceId) {
    const api = syncApi();
    if (!api || !workspaceId || !syncTrackingAllowed()) return;
    if (!syncTombstones || !syncTombstones.w) syncTombstones = api.emptyTombstones();
    syncTombstones.w[workspaceId] = Date.now();
    delete syncWsRevs[workspaceId];
    syncLocalChangedAt = Date.now();
    scheduleSyncMetaPersist();
    scheduleSyncSnapshotPreparation();
}

function reconcileWorkspaceShape(list) {
    const api = syncApi();
    if (!api) return;
    const next = {};
    (list || []).forEach((ws, index) => {
        if (!ws || !ws.id) return;
        next[ws.id] = {
            n: ws.name || '',
            c: ws.icon || '',
            o: index,
            th: typeof api.themeSignature === 'function' ? api.themeSignature(ws.theme) : ''
        };
    });

    if (syncTrackingAllowed()) {
        for (const [id, shape] of Object.entries(next)) {
            const before = syncWsShape[id];
            if (!before) {
                // Newly created here — or re-created after a deletion: drop the tombstone.
                if (syncTombstones.w && syncTombstones.w[id]) delete syncTombstones.w[id];
                bumpWorkspaceRev(id);
            } else if (before.n !== shape.n || before.c !== shape.c || before.o !== shape.o || (before.th || '') !== (shape.th || '')) {
                bumpWorkspaceRev(id);
            }
        }
        for (const id of Object.keys(syncWsShape)) {
            if (!next[id]) recordWorkspaceTombstone(id);
        }
    }

    syncWsShape = next;
    scheduleSyncMetaPersist();
}

function initSyncController() {
    if (!syncInitPromise) syncInitPromise = initSyncControllerInternal();
    return syncInitPromise;
}

async function initSyncControllerInternal() {
    if (syncInitialized) return;

    if (browser.storage.local.remove) {
        await browser.storage.local.remove('syncPrepareFrequencyMinutes').catch(() => {});
    }
    const res = await browser.storage.local.get(SYNC_LOCAL_KEYS);
    syncEnabled = res.syncEnabled !== false;                 // default true
    syncDeviceId = res.syncDeviceId || generateDeviceId();
    syncBaseFp = res.syncBaseFp || null;
    syncBaseDoc = res.syncBaseDoc || null;
    syncWsRevs = res.syncWsRevs || {};
    syncWsShape = res.syncWsShape || {};
    syncLocalChangedAt = res.syncLocalChangedAt || 0;
    syncTabBorn = (res.syncTabBorn && typeof res.syncTabBorn === 'object') ? res.syncTabBorn : {};
    {
        const api = syncApi();
        syncTombstones = api ? api.gcTombstones(res.syncTombstones || api.emptyTombstones())
                             : (res.syncTombstones || { w: {}, u: {} });
    }
    syncLastSyncAt = res.syncLastSyncAt || 0;
    // The legacy timestamp mixed incoming updates with local writes, so it cannot
    // establish when a payload was actually prepared.
    syncLastPreparedAt = res.syncLastPreparedAt || 0;
    syncLastRemoteUpdateAt = res.syncLastRemoteUpdateAt || 0;
    syncLastRemoteVersion = res.syncLastRemoteVersion || null;
    syncDeviceJoinedAt = Number(res.syncDeviceJoinedAt) || 0;
    syncDeviceReceivedAt = (res.syncDeviceReceivedAt && typeof res.syncDeviceReceivedAt === 'object') ? res.syncDeviceReceivedAt : {};
    const hasPreparedTimestamp = Number(res.syncLastPreparedAt) > 0;
    syncLastTransferStats = hasPreparedTimestamp ? (res.syncLastTransferStats || null) : null;
    syncLastFingerprint = res.syncLastFingerprint || null;
    // Migration 1.14 → 1.17: prior successful sync means already in the circle.
    if (typeof res.syncJoined === 'boolean') {
        syncJoined = res.syncJoined;
    } else {
        syncJoined = !!(res.syncLastFingerprint);
    }
    if (res.syncPrefs && typeof res.syncPrefs === 'object') {
        syncPrefs = { ...syncPrefs, ...res.syncPrefs };
        // Migrate 1.17 combined sidebarUi → split sidebar + uiSettings
        if (res.syncPrefs.sidebarUi !== undefined) {
            if (res.syncPrefs.sidebar === undefined) syncPrefs.sidebar = !!res.syncPrefs.sidebarUi;
            if (res.syncPrefs.uiSettings === undefined) syncPrefs.uiSettings = !!res.syncPrefs.sidebarUi;
            delete syncPrefs.sidebarUi;
        }
    }
    syncDeviceLabel = await resolveDeviceLabel();

    if (!res.syncDeviceId || res.syncEnabled === undefined || res.syncJoined === undefined ||
        res.syncLastPreparedAt === undefined) {
        await persistSyncState();
    }

    syncInitialized = true;
    const api = syncApi();
    if (!api || !api.isAvailable()) {
        setSyncStatus('unavailable');
        return;
    }

    await ensureSyncAlarm();
    // Handle a pending leave/removal first, and only announce this device while sync is on:
    // a device that left (or was removed from the list) must not reappear on every startup.
    await processLeaveIntents();
    if (syncEnabled) await writeOwnDeviceRosterEntry();
    if (syncEnabled) {
        enqueueSyncOperation(() => pullSyncNow({ reason: 'startup' })).catch(() => {});
    }
}

async function ensureSyncAlarm() {
    if (!browser.alarms) return;
    try {
        await browser.alarms.clear(LEGACY_SYNC_PULL_ALARM);
        await browser.alarms.clear(SYNC_PREPARE_ALARM);
    } catch (e) { /* Remove legacy polling when alarms are available. */ }
}

// Collect the local document from LIVE state (never from a stale storage snapshot).
async function collectLocalSyncDoc() {
    await initReadyPromise;
    if (typeof pendingSyncInstanceWrites !== 'undefined' && pendingSyncInstanceWrites.size) {
        await Promise.all(pendingSyncInstanceWrites.values());
    }
    const api = syncApi();
    if (!api) return null;

    const settings = await browser.storage.local.get(api.SYNCED_SETTING_KEYS);
    // Same collection shape as export/import / createAutoBackup.
    const tabsByWorkspace = {};
    for (const ws of workspaces) tabsByWorkspace[ws.id] = [];

    const allTabs = await browser.tabs.query({});
    const groupSnapshot = (typeof WorkspacesGroupSnapshot !== 'undefined' && browser.tabGroups && browser.sessions?.setTabValue)
        ? await WorkspacesGroupSnapshot.create(browser).capture(allTabs, id => tabWorkspaceMap[id], { stableIds: true })
        : { groups: [], tabs: {} };
    const groupedRows = new Map(Object.values(groupSnapshot.tabs).flat().map(row => [row.liveTabId, row]));
    for (const [tabId, row] of groupedRows) if (row.instanceId) tabSyncInstanceIds.set(tabId, row.instanceId);
    for (const tab of allTabs) {
        const wsId = tabWorkspaceMap[tab.id];
        if (wsId && tabsByWorkspace[wsId]) {
            const identity = api.tabSyncIdentity(tab, tabIntendedUrl[tab.id]);
            if (!identity || !api.isSyncableUrl(identity)) continue;
            tabsByWorkspace[wsId].push({
                url: identity,
                groupRef: groupedRows.get(tab.id)?.groupRef,
                instanceId: groupedRows.get(tab.id)?.instanceId,
                a: syncTabBorn[api.tombKey(wsId, identity)] || 0
            });
        }
    }

    // First run after the 1.18 upgrade: adopt the current shape without pretending
    // everything just changed.
    if (Object.keys(syncWsShape).length === 0 && workspaces.length > 0) {
        syncWsShape = {};
        workspaces.forEach((ws, index) => {
            syncWsShape[ws.id] = {
                n: ws.name || '',
                c: ws.icon || '',
                o: index,
                th: typeof api.themeSignature === 'function' ? api.themeSignature(ws.theme) : ''
            };
        });
        scheduleSyncMetaPersist();
    }

    const usedGroupRefs = new Set(Object.values(tabsByWorkspace).flat().map(row => row.groupRef).filter(Boolean));
    const doc = api.buildSyncDoc(workspaces, tabsByWorkspace, settings, syncDeviceId, {
        revs: syncWsRevs,
        tombstones: syncTombstones,
        groups: groupSnapshot.groups.filter(group => usedGroupRefs.has(group.id))
    });
    if (syncBaseDoc && syncBaseDoc.g) doc.g = syncBaseDoc.g;
    return doc;
}

// Settings coming from another device. ui_language is applied too (the user asked for
// settings to travel), but nothing here can resurrect tab ids or workspaces.
async function applySyncedSettings(settings) {
    const api = syncApi();
    if (!api || !settings) return;
    const patch = {};
    const current = await browser.storage.local.get(api.SYNCED_SETTING_KEYS);
    for (const key of api.SYNCED_SETTING_KEYS) {
        if (settings[key] === undefined) continue;
        if ((key === 'theme' || key === 'toolbarIconMode' || key === 'workspaceThemeParts') && !syncPrefs.theme) continue;
        // Language is handled below: only a newer explicit choice may replace this device's.
        if (key === 'ui_language' || key === 'ui_language_set_at') continue;
        if (key === 'areActionsVisible' && !syncPrefs.sidebar) continue;
        if (key.startsWith('autoBackup') || key === 'backupOnStartup') {
            if (!syncPrefs.uiSettings) continue;
        }
        if (JSON.stringify(current[key]) !== JSON.stringify(settings[key])) patch[key] = settings[key];
    }
    const remoteChoiceAt = Number(settings.ui_language_set_at) || 0;
    const validLanguage = typeof settings.ui_language === 'string' &&
        /^(auto|[a-z]{2}(_[A-Z]{2})?)$/.test(settings.ui_language);
    if (syncPrefs.language && validLanguage && remoteChoiceAt > (Number(current.ui_language_set_at) || 0)) {
        if (current.ui_language !== settings.ui_language) patch.ui_language = settings.ui_language;
        patch.ui_language_set_at = remoteChoiceAt;
    }
    if (Object.keys(patch).length > 0) {
        await browser.storage.local.set(patch);
        if ('toolbarIconMode' in patch && typeof normalizeToolbarIconMode === 'function') {
            toolbarIconMode = normalizeToolbarIconMode(patch.toolbarIconMode);
        }
        if ('workspaceThemeParts' in patch && typeof WorkspacesThemes !== 'undefined') {
            workspaceThemeParts = patch.workspaceThemeParts;
        }
        if ('workspaceThemeParts' in patch && typeof applyActiveWorkspaceTheme === 'function') {
            applyActiveWorkspaceTheme().catch(() => {});
        }
        if (('toolbarIconMode' in patch || 'workspaceThemeParts' in patch) && typeof updateToolbarActionAppearance === 'function') {
            updateToolbarActionAppearance().catch(() => {});
        }
    }
}

async function pushSyncNow(options = {}) {
    const api = syncApi();
    if (!api || !api.isAvailable()) return { success: false, error: 'UNAVAILABLE' };
    if (!syncEnabled && !options.force) return { success: false, error: 'DISABLED' };
    if (syncBusy) return { success: false, error: 'BUSY' };

    // Non-members may only seed when the account is empty (options.allowSeed).
    if (!syncJoined && !options.allowSeed && !options.force) {
        return { success: false, error: 'NOT_JOINED' };
    }

    const wasJoined = syncJoined;
    syncBusy = true;
    setSyncStatus('syncing', null, 'WAITING_FIREFOX');
    try {
        const doc = await collectLocalSyncDoc();
        if (!doc) throw new Error('No local document');
        if (options.tombstones) {
            const previousX = doc.x;
            doc.x = api.tombstonesToDoc(options.tombstones);
            if ((previousX.w.length || previousX.u.length || (previousX.k || []).length)
                && !doc.x.w.length && !doc.x.u.length && !(doc.x.k || []).length) {
                doc.g = { fp: syncTombstoneFingerprint(previousX), ts: Math.max(Date.now(), (doc.g && doc.g.ts || 0) + 1) };
            }
        }

        if (api.isEmptyDoc(doc) && !options.allowEmpty && !(syncJoined && syncBaseDoc)) {
            const remote = await api.readSyncDoc();
            if (remote && remote.doc && !api.isEmptyDoc(remote.doc)) {
                setSyncStatus('idle');
                return { success: false, error: 'LOCAL_EMPTY' };
            }
        }

        // If seeding, refuse to overwrite a remote that appeared meanwhile.
        if (options.allowSeed || !syncJoined) {
            const remote = await api.readSyncDoc();
            if (remote && remote.doc && !api.isEmptyDoc(remote.doc)) {
                setSyncStatus('idle');
                return { success: false, error: 'REMOTE_EXISTS' };
            }
        }

        const meta = await api.writeSyncDoc(doc);
        // Commit compaction only after the complete replacement was written.
        if (options.tombstones) syncTombstones = options.tombstones;
        syncLastFingerprint = api.dataFingerprint(doc);
        syncBaseFp = syncLastFingerprint; // Local ancestor; delivery to peers is not confirmed.
        syncBaseDoc = doc;
        syncLastSyncAt = Date.now();
        syncLastPreparedAt = syncLastSyncAt;
        syncLastTransferStats = {
            at: syncLastSyncAt,
            rawBytes: meta.rawBytes || new TextEncoder().encode(JSON.stringify(doc)).length,
            packedBytes: meta.packedBytes || meta.len || 0
        };
        if (!wasJoined) ensureSyncJoinedAt();
        syncJoined = true;
        await persistSyncState();
        await writeOwnDeviceRosterEntry();
        await scheduleTombstoneCompactionIfReady(doc);
        setSyncStatus('idle', null, 'WAITING_FIREFOX');
        return {
            success: true,
            summary: api.summarize(doc),
            lastSyncAt: syncLastSyncAt,
            message: 'WAITING_FIREFOX'
        };
    } catch (e) {
        const code = e && e.code ? e.code : 'WRITE_FAILED';
        setSyncStatus('error', code);
        return { success: false, error: code, message: e && e.message };
    } finally {
        syncBusy = false;
    }
}

function raiseJoinPrompt(localDoc, remoteDoc, remoteMeta) {
    const api = syncApi();
    pendingSyncJoinDoc = remoteDoc;
    pendingSyncJoin = {
        local: api.summarize(localDoc),
        remote: api.summarize(remoteDoc),
        remoteTs: (remoteMeta && remoteMeta.ts) || remoteDoc.ts || 0,
        remoteDev: (remoteMeta && remoteMeta.dev) || remoteDoc.dev || null
    };
    setSyncStatus('join');
    browser.runtime.sendMessage({
        action: 'SYNC_JOIN',
        join: pendingSyncJoin,
        conflict: pendingSyncJoin // legacy alias for options page
    }).catch(() => {});
    return { success: true, action: 'JOIN', join: pendingSyncJoin, conflict: pendingSyncJoin };
}

async function pullSyncNow(options = {}) {
    const api = syncApi();
    if (!api || !api.isAvailable()) return { success: false, error: 'UNAVAILABLE' };
    if (!syncEnabled && !options.force) return { success: false, error: 'DISABLED' };
    if (syncBusy) return { success: false, error: 'BUSY' };

    await processLeaveIntents();

    // An apply is waiting for the user's answer: keep showing it instead of re-diffing
    // hundreds of tabs on every cycle.
    if (pendingSyncApply && !options.confirmed && !options.force) {
        setSyncStatus('apply-prompt');
        return { success: false, error: 'APPLY_PENDING', pendingApply: pendingSyncApply };
    }

    // Pending join on THIS device: keep surfacing it; do not freeze other logic forever.
    if (pendingSyncJoin && !options.force && !options.resolution) {
        setSyncStatus('join');
        return { success: false, error: 'JOIN_PENDING', join: pendingSyncJoin, conflict: pendingSyncJoin };
    }

    syncBusy = true;
    setSyncStatus('syncing');
    try {
        const remote = await api.readSyncDoc();
        const remoteDoc = remote && remote.doc;
        const remoteMeta = (remote && remote.meta) || null;
        const localDoc = await collectLocalSyncDoc();
        const localFp = api.dataFingerprint(localDoc);

        // Account empty → this device may seed (first writer into an empty account).
        if (!remoteDoc) {
            syncBusy = false;
            if (localDoc && !api.isEmptyDoc(localDoc)) {
                return await pushSyncNow({ reason: 'seed', allowSeed: true });
            }
            setSyncStatus('idle');
            return { success: true, action: 'NOOP_EMPTY_BOTH' };
        }

        const remoteFp = api.dataFingerprint(remoteDoc);

        const remoteVersion = remoteMeta && remoteMeta.dev
            ? JSON.stringify([remoteMeta.dev, remoteMeta.ts || remoteDoc.ts || 0, remoteFp])
            : null;
        if (remoteMeta && remoteMeta.dev && remoteMeta.dev !== syncDeviceId &&
            remoteVersion !== syncLastRemoteVersion) {
            syncLastRemoteUpdateAt = Date.now();
            syncLastRemoteVersion = remoteVersion;
            syncDeviceReceivedAt[remoteMeta.dev] = syncLastRemoteUpdateAt;
            await persistSyncState();
            broadcastSyncState();
        }

        // Reading the same local storage copy is not another successful transfer.
        if (syncJoined && syncBaseFp === remoteFp && remoteFp === localFp &&
            JSON.stringify(syncBaseDoc) === JSON.stringify(remoteDoc) &&
            JSON.stringify(localDoc.x || { w: [], u: [] }) === JSON.stringify(remoteDoc.x || { w: [], u: [] }) &&
            JSON.stringify(localDoc.s || {}) === JSON.stringify(remoteDoc.s || {})) {
            if (await areTombstonesAcknowledged(remoteDoc.x)) {
                syncBusy = false;
                return await pushSyncNow({ reason: 'tombstone-compaction', tombstones: api.emptyTombstones() });
            }
            setSyncStatus('idle', null, syncLastMessage);
            return { success: true, action: 'IN_SYNC' };
        }

        // Identical data
        if (remoteFp === localFp) {
            // URL/workspace fingerprints intentionally exclude deletion history. Still
            // converge and expire that history when the live tabs are already identical,
            // otherwise old close records can occupy quota forever without another tab edit.
            let mergedTombstones = api.gcTombstones(api.mergeDocTombstones(localDoc, remoteDoc, syncBaseDoc));
            const currentX = api.tombstonesToDoc(mergedTombstones);
            if (await areTombstonesAcknowledged(currentX)) mergedTombstones = api.emptyTombstones();
            const compactTombstones = api.tombstonesToDoc(mergedTombstones);
            if (JSON.stringify(compactTombstones) !== JSON.stringify(remoteDoc.x || { w: [], u: [] })) {
                syncBusy = false;
                return await pushSyncNow({ reason: 'tombstone-maintenance', tombstones: mergedTombstones });
            }
            syncTombstones = mergedTombstones;
            if (localDoc.g && (!remoteDoc.g || localDoc.g.ts > remoteDoc.g.ts)) {
                syncBusy = false;
                return await pushSyncNow({ reason: 'compaction-receipt', tombstones: mergedTombstones });
            }

            const settings = { ...(remoteDoc.s || {}) };
            if (syncBaseDoc) {
                for (const [key, value] of Object.entries(localDoc.s || {})) {
                    if (JSON.stringify(value) !== JSON.stringify((syncBaseDoc.s || {})[key])) settings[key] = value;
                }
            }
            await applySyncedSettings(settings);
            if (JSON.stringify(settings) !== JSON.stringify(remoteDoc.s || {})) {
                syncBusy = false;
                return await pushSyncNow({ reason: 'local-settings' });
            }
            syncLastFingerprint = remoteFp;
            syncBaseFp = remoteFp;
            syncBaseDoc = remoteDoc;
            syncLastSyncAt = Date.now();
            if (!syncJoined) {
                ensureSyncJoinedAt();
                syncJoined = true;
            }
            await persistSyncState();
            await writeOwnDeviceRosterEntry();
            await scheduleTombstoneCompactionIfReady(remoteDoc);
            setSyncStatus('idle');
            // An unchanged document must never trigger a breathing pulse.
            return { success: true, action: 'IN_SYNC' };
        }

        const localEmpty = api.isEmptyDoc(localDoc) || api.isPristineDefaultDoc(localDoc);
        const remoteEmpty = api.isEmptyDoc(remoteDoc);

        // --- Not yet a member of the sync circle ---
        if (!syncJoined) {
            if (remoteEmpty && !localEmpty) {
                syncBusy = false;
                return await pushSyncNow({ reason: 'seed', allowSeed: true });
            }
            if (!remoteEmpty) {
                // One-time join on THIS device only. Never push over the account copy.
                if (localEmpty) {
                    // Fresh / pristine device adopting the account copy — always ask once
                    // (Sync now / Later / Turn off). Day-to-day member sync never uses this
                    // dialog; that was the user's complaint about the old ">15 tabs" gate.
                    syncBusy = false;
                    return await applySyncedDocIncremental(remoteDoc, 'join-adopt', {
                        requireConsent: true
                    });
                }
                // Local has real data + remote exists → ask once (Replace or Merge).
                return raiseJoinPrompt(localDoc, remoteDoc, remoteMeta);
            }
            setSyncStatus('idle');
            return { success: true, action: 'NOOP' };
        }

        // --- Established member: silent automatic convergence, no dialogs ever ---------
        //
        // 1.17 compared remoteDoc.ts with localDoc.ts. localDoc.ts is Date.now() at collect
        // time, so "local is newer" was always true and every device overwrote the account
        // with itself — data never crossed. The comparison is now against syncBaseFp, the
        // last locally published/applied fingerprint, with explicit close reconciliation.

        const decision = api.decideSync({
            hasRemote: true,
            joined: true,
            localEmpty,
            remoteEmpty,
            localFp,
            remoteFp,
            baseFp: syncBaseFp
        });

        // Even a fast-forward must reconcile explicit operations: a published local
        // base is not proof that the peer received it before publishing its own copy.

        // Only we moved → publish.
        if (decision === 'PUSH') {
            syncBusy = false;
            return await pushSyncNow({ reason: 'local-ahead' });
        }

        // Both moved (or we have no common ancestor yet, e.g. right after the 1.17 upgrade)
        // → real merge: revisions decide renames, tombstones decide deletions, tab lists are
        // unioned. Then publish the result so the peer converges on the same document.
        const merged = api.mergeDocs(localDoc, remoteDoc,
            syncBaseDoc && api.dataFingerprint(syncBaseDoc) === syncBaseFp ? syncBaseDoc : null);
        syncBusy = false;
        const applied = await applySyncedDocIncremental(merged, 'merge');
        if (!applied.success) return applied;
        // The apply may be waiting for the user's confirmation. Publishing the local document
        // now would overwrite the account and delete the peer's tabs from it.
        if (applied.action === 'APPLY_PROMPT') {
            pendingSyncApplyDoc = merged;
            return applied;
        }
        const pushed = await pushSyncNow({ reason: 'merge-push' });
        return {
            success: pushed.success,
            action: 'MERGED',
            applied,
            pushed,
            summary: api.summarize(merged)
        };
    } catch (e) {
        const code = e && e.code ? e.code : 'READ_FAILED';
        if (code === 'INCOMPLETE') {
            // Per-key conflicts may temporarily mix slot contents. Only the author
            // named by the winning meta may repair it from its durable snapshot.
            if (e.meta && e.meta.dev === syncDeviceId && syncBaseDoc &&
                api.dataFingerprint(syncBaseDoc, true) === e.meta.fp) {
                const candidate = await api.pack(syncBaseDoc, e.meta.gen);
                if (candidate.meta.digest === e.meta.digest) {
                    const repaired = await api.writeSyncDoc(syncBaseDoc);
                    syncLastFingerprint = api.dataFingerprint(syncBaseDoc);
                    setSyncStatus('idle', null, 'WAITING_FIREFOX');
                    return { success: true, action: 'REPAIRED', message: 'WAITING_FIREFOX' };
                }
            }
            setSyncStatus('waiting', null, 'WAITING_FIREFOX');
            return { success: false, error: 'INCOMPLETE' };
        }
        setSyncStatus('error', code);
        return { success: false, error: code, message: e && e.message };
    } finally {
        syncBusy = false;
    }
}

// Join resolutions: 'REMOTE' (replace) | 'MERGE'. 'LOCAL' kept for legacy but only marks
// joined after pushing when account was empty — members must not overwrite via LOCAL join.
async function resolveSyncConflict(resolution, remoteDocInput = null, localDocInput = null) {
    const api = syncApi();
    if (!api) return { success: false, error: 'UNAVAILABLE' };

    const remoteDoc = remoteDocInput || pendingSyncJoinDoc;
    if (!remoteDoc && resolution !== 'LOCAL') {
        return { success: false, error: 'NO_REMOTE_DOC' };
    }

    pendingSyncJoin = null;
    pendingSyncJoinDoc = null;
    await updateSyncActionBadge();

    if (resolution === 'LOCAL') {
        // Joining device keeping local only: push after join mark (overwrites account).
        // Allowed only as explicit "use this device as the new source" during join.
        syncJoined = true;
        await persistSyncState();
        const pushed = await pushSyncNow({ reason: 'join-local', force: true });
        await writeOwnDeviceRosterEntry();
        return pushed;
    }

    if (resolution === 'REMOTE') {
        const applied = await applySyncedDoc(remoteDoc, 'REPLACE', 'join-remote');
        if (applied.success) {
            syncJoined = true;
            await persistSyncState();
            await writeOwnDeviceRosterEntry();
            await pushSyncNow({ reason: 'join-remote-ack', force: true });
        }
        return applied;
    }

    if (resolution === 'MERGE') {
        const localDoc = localDocInput || await collectLocalSyncDoc();
        const merged = api.mergeDocs(localDoc, remoteDoc);
        // Prefer icon from the side with more tabs when names collide (mergeDocs handles name).
        const applied = await applySyncedDoc(merged, 'MERGE', 'join-merge');
        if (!applied.success) return applied;
        syncJoined = true;
        await persistSyncState();
        await writeOwnDeviceRosterEntry();
        return await pushSyncNow({ reason: 'join-merge-push', force: true });
    }

    return { success: false, error: 'UNKNOWN_RESOLUTION' };
}

// Routine convergence applies only the difference. A full REPLACE would close and
// recreate every tab on every remote edit — unusable on a 160-tab profile.
//
// Reconcile native group membership only after the existing URL multiset apply has
// finished. Stable instance IDs disambiguate duplicate URLs; legacy rows fall back
// to their occurrence in the workspace.
async function applySyncedTabGroups(targetDoc) {
    if (!Array.isArray(targetDoc.gr) || !browser.tabGroups || !browser.tabs.group) return;
    const api = syncApi();
    const allTabs = await browser.tabs.query({});
    const savedIds = await Promise.all(allTabs.map(tab => browser.sessions.getTabValue(tab.id, 'workspacesSyncTabId')));
    const buckets = new Map();
    for (let i = 0; i < allTabs.length; i++) {
        const tab = allTabs[i];
        const wsId = tabWorkspaceMap[tab.id];
        const url = api.tabSyncIdentity(tab, tabIntendedUrl[tab.id]);
        if (!wsId || !url) continue;
        const key = api.identityKey(wsId, url);
        if (!buckets.has(key)) buckets.set(key, []);
        buckets.get(key).push({ tab, instanceId: savedIds[i], used: false });
    }
    const groups = new Map(targetDoc.gr.map(group => [String(group.i), group]));
    for (const ws of targetDoc.ws || []) {
        for (const row of targetDoc.t?.[ws.i] || []) {
            if (row && typeof row === 'object' && row.h) {
                const group = groups.get(String(row.h));
                if (!group || String(group.w) !== String(ws.i)) throw new Error('Invalid synchronized group reference');
            }
        }
    }
    const desiredRows = [];
    for (const ws of targetDoc.ws || []) {
        for (const row of targetDoc.t?.[ws.i] || []) {
            const url = api.urlOf(row);
            const items = buckets.get(api.identityKey(ws.i, url)) || [];
            const instanceId = typeof row === 'object' && row ? row.k : null;
            desiredRows.push({ ws, row, items, instanceId, match: null });
        }
    }
    for (const desiredRow of desiredRows) {
        const { items, instanceId } = desiredRow;
        const match = instanceId && items.find(item => !item.used && item.instanceId === instanceId);
        if (match) { match.used = true; desiredRow.match = match; }
    }
    const assignments = [];
    for (const desiredRow of desiredRows) {
            const { ws, row, items, instanceId } = desiredRow;
            const match = desiredRow.match || items.find(item => !item.used);
            if (!match) continue;
            match.used = true;
            const ref = typeof row === 'object' && row ? row.h : null;
            assignments.push({ tab: match.tab, existingInstanceId: match.instanceId, wsId: ws.i, instanceId, ref, group: ref && groups.get(String(ref)) });
    }
    const nativeGroups = new Map((await browser.tabGroups.query({})).map(group => [group.id, group]));
    const membersByNativeGroup = new Map();
    for (const tab of allTabs) {
        if (!(tab.groupId >= 0)) continue;
        if (!membersByNativeGroup.has(tab.groupId)) membersByNativeGroup.set(tab.groupId, []);
        membersByNativeGroup.get(tab.groupId).push(tab);
    }
    const desired = new Map();
    for (const item of assignments) {
        if (typeof WorkspacesGroupSnapshot !== 'undefined') WorkspacesGroupSnapshot.invalidate(item.tab.id);
        if (item.instanceId && item.instanceId !== item.existingInstanceId) {
            await persistSyncTabInstance(item.tab.id, item.instanceId);
        }
        if (item.instanceId) tabSyncInstanceIds.set(item.tab.id, item.instanceId);
        if (item.ref && item.group && String(item.group.w) === String(item.wsId)) {
            await browser.sessions.setTabValue(item.tab.id, 'workspacesGroupSyncRef', String(item.ref));
            if (item.tab.hidden && item.tab.groupId === -1) {
                const token = `${item.ref}:${item.wsId}`;
                await browser.sessions.setTabValue(item.tab.id, 'workspacesNativeGroup', {
                    version: 1, identity: token, originalIdentity: String(item.ref), operationToken: String(item.ref),
                    workspaceId: item.wsId, title: item.group.t || '', color: item.group.c || 'grey',
                    collapsed: !!item.group.x
                });
            } else {
                const key = `${item.tab.windowId}\n${item.wsId}\n${item.ref}`;
                if (!desired.has(key)) desired.set(key, { group: item.group, items: [] });
                desired.get(key).items.push(item);
            }
        } else if (!item.ref) {
            await browser.sessions.removeTabValue(item.tab.id, 'workspacesGroupSyncRef').catch(() => {});
            await browser.sessions.removeTabValue(item.tab.id, 'workspacesNativeGroup').catch(() => {});
            if (item.tab.groupId >= 0) {
                const groupMembers = membersByNativeGroup.get(item.tab.groupId) || [];
                if (groupMembers.some(tab => tab.splitViewId != null && tab.splitViewId !== -1)) throw new Error('Cannot change a tab group containing a split view');
                await browser.tabs.ungroup([item.tab.id]);
            }
        }
    }
    const usedNativeGroups = new Set();
    for (const { group, items } of desired.values()) {
        const ids = items.map(item => item.tab.id);
        const existing = items[0].tab.groupId;
        const desiredIds = new Set(ids);
        let groupId = existing >= 0 && !usedNativeGroups.has(existing) && items.every(item => item.tab.groupId === existing)
            && (membersByNativeGroup.get(existing) || []).every(tab => desiredIds.has(tab.id)) ? existing : null;
        if (groupId == null) {
            const sourceGroups = new Set(items.map(item => item.tab.groupId).filter(id => id >= 0));
            if ([...sourceGroups].some(id => (membersByNativeGroup.get(id) || []).some(tab => tab.splitViewId != null && tab.splitViewId !== -1))) throw new Error('Cannot change a tab group containing a split view');
            groupId = await browser.tabs.group({ tabIds: ids, createProperties: { windowId: items[0].tab.windowId } });
        }
        usedNativeGroups.add(groupId);
        const current = nativeGroups.get(groupId);
        if (!current || current.title !== (group.t || '') || current.color !== (group.c || 'grey') || !!current.collapsed !== !!group.x) {
            await browser.tabGroups.update(groupId, { title: group.t || '', color: group.c || 'grey', collapsed: !!group.x });
        }
    }
}

// 1.19 hardening after the field report ("tabs just kept opening, 165 → 300+, all of them
// in Main, with no indication"):
//   * the apply runs with isRestoringData set, so tabs.onCreated does NOT re-resolve the
//     workspace of the tabs we create (that was why everything landed in Main, and why the
//     next cycle still saw them missing from the target workspace and opened them AGAIN);
//   * a tab keeps its requested URL as identity while it loads (tabIntendedUrl);
//   * first join (requireConsent) asks once before opening the account session;
//     established members converge silently — no ">N tabs" nag on every pull;
//   * progress is broadcast so the sidebar and the options page can show it.
async function applySyncedDocIncremental(targetDoc, reason = 'remote', options = {}) {
    const api = syncApi();
    if (!api || !targetDoc) return { success: false, error: 'NO_DOC' };

    const joinedBeforeApply = syncJoined;
    const localDoc = await collectLocalSyncDoc();
    const diff = api.docDiff(localDoc, targetDoc);

    const finish = async () => {
        for (const ws of targetDoc.ws || []) {
            const rev = { r: Number(ws.r) || 0, m: Number(ws.m) || 0 };
            const mine = syncWsRevs[ws.i] || { r: 0, m: 0 };
            syncWsRevs[ws.i] = (rev.r >= (Number(mine.r) || 0)) ? rev : mine;
        }
        syncTombstones = api.gcTombstones(api.tombstonesFromDoc(targetDoc));
        adoptSyncTabBornFromDoc(targetDoc);
        syncBaseFp = api.dataFingerprint(targetDoc);
        syncBaseDoc = targetDoc;
        syncLastFingerprint = syncBaseFp;
        syncLastSyncAt = Date.now();
        if (!joinedBeforeApply) ensureSyncJoinedAt();
        syncJoined = true;
        pendingSyncApply = null;
        pendingSyncApplyDoc = null;
        await persistSyncState();
        await writeOwnDeviceRosterEntry();
        await scheduleTombstoneCompactionIfReady(targetDoc);
        setSyncStatus('idle');
    };

    if (!diff.changed) {
        await applySyncedSettings(targetDoc.s);
        await finish();
        broadcastSyncBreath('quiet', { added: 0, removed: 0, showToast: false });
        return { success: true, action: 'NO_CHANGES', reason };
    }

    // --- First join only: never open another device's session without asking ----------
    if (options.requireConsent && !options.confirmed) {
        if (Date.now() < syncApplySnoozeUntil) {
            return { success: false, error: 'SNOOZED', pendingApply: pendingSyncApply };
        }
        pendingSyncApplyDoc = targetDoc;
        pendingSyncApply = {
            adds: diff.tabsAdd.length,
            removes: diff.tabsRemove.length,
            workspaces: (targetDoc.ws || []).length,
            fp: api.dataFingerprint(targetDoc),
            reason,
            firstJoin: true
        };
        setSyncStatus('apply-prompt');
        await updateSyncActionBadge();
        if (typeof applyActiveWorkspaceTheme === 'function') {
            await applyActiveWorkspaceTheme().catch(() => {});
        }
        if (typeof updateToolbarActionAppearance === 'function') {
            await updateToolbarActionAppearance().catch(() => {});
        }
        browser.runtime.sendMessage({
            action: 'SYNC_APPLY_PROMPT',
            pendingApply: pendingSyncApply
        }).catch(() => {});
        return { success: true, action: 'APPLY_PROMPT', pendingApply: pendingSyncApply };
    }

    setSyncStatus('syncing');
    syncApplyInProgress = true;
    // tabs.onCreated / onRemoved / onActivated all bail out on this flag — exactly what the
    // import path relies on. Without it our own created tabs get re-assigned to the current
    // workspace by the new-tab resolver.
    const previousRestoringFlag = isRestoringData;
    isRestoringData = true;
    const wasAllTabsMode = isAllTabsMode;
    const totalSteps = diff.tabsAdd.length + diff.tabsRemove.length;
    let doneSteps = 0;
    let created = 0;
    let removed = 0;
    let failedCreates = 0;
    let creationTotal = 0;
    let closingTotal = 0;

    broadcastSyncBreath('changed', { working: true, showToast: true });

    try {
        await applySyncedSettings(targetDoc.s);

        const targetWindow = await browser.windows.getCurrent().catch(() => null);
        const targetWindowId = targetWindow ? targetWindow.id : undefined;

        // 1. Workspace list: upsert, delete, then reorder exactly as the target says.
        const order = new Map((targetDoc.ws || []).map((ws, index) => [ws.i, index]));
        const byId = new Map(workspaces.map((ws) => [ws.id, ws]));
        for (const up of diff.workspacesUpsert) {
            const existing = byId.get(up.id);
            if (existing) {
                existing.name = up.name;
                if (up.icon) existing.icon = up.icon;
                if ('theme' in up) {
                    if (up.theme) existing.theme = up.theme;
                    else delete existing.theme;
                }
            } else {
                const created = { id: up.id, name: up.name, icon: up.icon || 'img:icons/main-64.png' };
                if (up.theme) created.theme = up.theme;
                workspaces.push(created);
                byId.set(up.id, created);
            }
        }
        workspaces.sort((a, b) => {
            const ai = order.has(a.id) ? order.get(a.id) : Number.MAX_SAFE_INTEGER;
            const bi = order.has(b.id) ? order.get(b.id) : Number.MAX_SAFE_INTEGER;
            return ai - bi;
        });
        // Workspaces must exist before any tab is assigned to them.
        await browser.storage.local.set({ workspaces });

        // 2. Which open tabs must go — one remove row closes one matching URL (multiset).
        const closeQueue = []; // { wsId, url }
        for (const row of diff.tabsRemove) {
            if (!row.url) continue;
            closeQueue.push({ wsId: row.wsId, url: row.url, instanceId: row.instanceId });
            const bornKey = api.tombKey(row.wsId, row.url);
            if (syncTabBorn[bornKey]) delete syncTabBorn[bornKey];
        }
        const tabIdsToClose = [];
        if (closeQueue.length > 0) {
            const allTabs = await browser.tabs.query({});
            const needIds = closeQueue.some(row => row.instanceId) && browser.sessions?.getTabValue;
            const candidates = await Promise.all(allTabs.map(async (tab) => ({
                id: tab.id,
                wsId: tabWorkspaceMap[tab.id],
                url: api.tabSyncIdentity(tab, tabIntendedUrl[tab.id]),
                instanceId: needIds ? await browser.sessions.getTabValue(tab.id, 'workspacesSyncTabId') : null
            })));

            for (const need of closeQueue) {
                let idx = need.instanceId ? candidates.findIndex(t =>
                    t.wsId === need.wsId && t.url === need.url && t.instanceId === need.instanceId) : -1;
                if (idx < 0 && !need.instanceId) idx = candidates.findIndex(t => t.wsId === need.wsId && t.url === need.url);
                if (idx < 0) {
                    if (need.instanceId) throw new Error('Cannot identify the tab to close safely');
                    continue;
                }
                tabIdsToClose.push(candidates[idx].id);
                candidates.splice(idx, 1);
            }
        }
        closingTotal = tabIdsToClose.length;

        // 3. Create missing tabs — export-style: N rows with the same URL → N creates.
        const existingCounts = new Map();
        {
            const allTabs = await browser.tabs.query({});
            for (const tab of allTabs) {
                if (tabIdsToClose.includes(tab.id)) continue;
                const wsId = tabWorkspaceMap[tab.id];
                if (!wsId) continue;
                const identity = api.tabSyncIdentity(tab, tabIntendedUrl[tab.id]);
                if (!identity) continue;
                const key = api.identityKey(wsId, identity);
                existingCounts.set(key, (existingCounts.get(key) || 0) + 1);
            }
        }

        // planCreations expects the desired full multiset, not a delta that has
        // already subtracted local tabs. Re-diff the live state to cover new arrivals.
        const desiredAdds = [];
        for (const ws of targetDoc.ws || []) {
            for (const row of (targetDoc.t && targetDoc.t[ws.i]) || []) {
                desiredAdds.push({ wsId: ws.i, url: api.urlOf(row), groupId: typeof row === 'object' ? row.g : -1,
                    groupRef: typeof row === 'object' && row ? row.h : null,
                    instanceId: typeof row === 'object' && row ? row.k : null });
            }
        }
        const creationPlan = api.planCreations(desiredAdds, existingCounts);
        creationTotal = creationPlan.length;
        doneSteps = (diff.tabsAdd.length - creationTotal) + (diff.tabsRemove.length - closingTotal);

        const initialPhase = creationTotal > 0 ? 'creating' : 'closing';
        broadcastSyncApplyProgress(initialPhase, doneSteps, totalSteps, {
            phaseDone: 0,
            phaseTotal: creationTotal > 0 ? creationTotal : closingTotal
        });
        for (const add of creationPlan) {
            try {
                const tab = await browser.tabs.create({
                    windowId: targetWindowId,
                    url: add.url,
                    active: false
                });
                tabIntendedUrl[tab.id] = add.url;
                const settled = tab.status === 'complete' && api.isSyncableUrl(tab.url);
                await persistTabSyncIdentity(tab.id, tab.url, settled);
                if (settled) settledSyncTabs.add(tab.id);
                await assignTabToWorkspace(tab.id, add.wsId);
                if (add.instanceId) await persistSyncTabInstance(tab.id, add.instanceId);
                if (add.groupRef) await browser.sessions.setTabValue(tab.id, 'workspacesGroupSyncRef', add.groupRef);
                rememberTabMeta(tab);
                noteSyncTabUrlAlive(add.wsId, add.url);
                const key = api.identityKey(add.wsId, add.url);
                existingCounts.set(key, (existingCounts.get(key) || 0) + 1);
                created++;
            } catch (e) {
                failedCreates++;
            }
            doneSteps = (diff.tabsAdd.length - creationTotal) + (diff.tabsRemove.length - closingTotal) + created + removed;
            broadcastSyncApplyProgress('creating', doneSteps, totalSteps, {
                phaseDone: created,
                phaseTotal: creationTotal
            });
        }

        // 4. Close the departed tabs — never leaving the current workspace with nothing
        //    visible in this window (Firefox destroys a window with zero visible tabs).
        if (tabIdsToClose.length > 0) {
            const closing = new Set(tabIdsToClose);
            const liveTabs = await browser.tabs.query({});
            const affectedWindows = new Set(liveTabs.filter(tab => closing.has(tab.id)).map(tab => tab.windowId));
            const safetyWorkspace = resolveExistingWorkspaceId(currentWorkspaceId) || getFallbackWorkspaceId();
            for (const windowId of affectedWindows) {
                const visibleSurvivor = liveTabs.some(tab => tab.windowId === windowId && !closing.has(tab.id) && !tab.hidden);
                if (!visibleSurvivor) {
                    // Guarantee one visible survivor in EACH window before any close.
                    const keepAlive = await browser.tabs.create({ windowId, active: true });
                    if (safetyWorkspace) await assignTabToWorkspace(keepAlive.id, safetyWorkspace);
                    rememberTabMeta(keepAlive);
                }
            }
            const chunkSize = 5;
            let closedIds = 0;
            broadcastSyncApplyProgress('closing', doneSteps, totalSteps, {
                phaseDone: 0,
                phaseTotal: closingTotal
            });
            for (let i = 0; i < tabIdsToClose.length; i += chunkSize) {
                const chunk = tabIdsToClose.slice(i, i + chunkSize);
                try {
                    await browser.tabs.remove(chunk);
                    for (const id of chunk) {
                        unassignTab(id);
                        delete tabIntendedUrl[id];
                        settledSyncTabs.delete(id);
                    }
                    closedIds += chunk.length;
                    await new Promise((r) => setTimeout(r, 40));
                } catch (e) {
                    // A rejected batch can still have closed some tabs. Count only IDs
                    // that are actually gone; the remaining work must stay visible.
                    try {
                        const live = await browser.tabs.query({});
                        const liveIds = new Set(live.map((tab) => tab.id));
                        const actuallyClosed = chunk.filter((id) => !liveIds.has(id));
                        for (const id of actuallyClosed) {
                            unassignTab(id);
                            delete tabIntendedUrl[id];
                            settledSyncTabs.delete(id);
                        }
                        closedIds = tabIdsToClose.filter((id) => !liveIds.has(id)).length;
                    } catch (_) { /* leave the count unchanged when the live state is unknown */ }
                }
                removed = closedIds;
                doneSteps = (diff.tabsAdd.length - creationTotal) + (diff.tabsRemove.length - closingTotal) + created + removed;
                broadcastSyncApplyProgress('closing', doneSteps, totalSteps, {
                    phaseDone: removed,
                    phaseTotal: closingTotal
                });
            }
        }

        if (failedCreates || removed !== tabIdsToClose.length) throw new Error('Incomplete sync tab apply');
        await applySyncedTabGroups(targetDoc);
        if (diff.workspaceIdsRemove.length > 0) {
            const removeSet = new Set(diff.workspaceIdsRemove);
            const liveTabs = await browser.tabs.query({});
            if (liveTabs.some(tab => removeSet.has(tabWorkspaceMap[tab.id]))) {
                throw new Error('Cannot remove a workspace while its tabs remain open');
            }
            workspaces = workspaces.filter(ws => !removeSet.has(ws.id));
        }

        // 5. Persist and repair visibility across every normal window.
        currentWorkspaceId = resolveExistingWorkspaceId(currentWorkspaceId) || getFallbackWorkspaceId();
        lastActiveWsId = currentWorkspaceId;
        // A sync apply must never flip the view into All Tabs mode by itself.
        isAllTabsMode = wasAllTabsMode;
        await browser.storage.local.set({ workspaces, currentWorkspaceId, isAllTabsMode });
        await saveState({ force: true });
        updateContextMenus();

        broadcastSyncApplyProgress('arranging', doneSteps, totalSteps, {
            phaseDone: doneSteps,
            phaseTotal: totalSteps
        });

        if (!isAllTabsMode && currentWorkspaceId) {
            try {
                const windows = await browser.windows.getAll({ windowTypes: ['normal'] });
                for (const win of windows) {
                    await repairWorkspaceVisibility(currentWorkspaceId, { allowActivate: false, windowId: win.id });
                }
            } catch (e) {
                await repairWorkspaceVisibility(currentWorkspaceId, { allowActivate: false, windowId: targetWindowId });
            }
        }

        if (created > 0 || tabIdsToClose.length > 0 || diff.workspaceIdsRemove.length > 0) {
            const summary = api.summarize(targetDoc);
            addLog('SYNC_APPLIED', `i18n:logDetailsSyncApplied:${summary.workspaces}:${summary.tabs}`);
            await browser.storage.local.set({ actionLogs });
        }

        if (failedCreates || removed !== tabIdsToClose.length) throw new Error('Incomplete sync tab apply');
        await finish();
        broadcastSyncApplyProgress('done', doneSteps, totalSteps, {
            phaseDone: totalSteps,
            phaseTotal: totalSteps
        });
        await updateSyncActionBadge();
        if (typeof applyActiveWorkspaceTheme === 'function') {
            await applyActiveWorkspaceTheme().catch(() => {});
        }
        if (typeof updateToolbarActionAppearance === 'function') {
            await updateToolbarActionAppearance().catch(() => {});
        }
        const didChange = created > 0 || removed > 0;
        broadcastSyncBreath(didChange ? 'changed' : 'quiet', {
            added: created,
            removed,
            showToast: didChange
        });
        return {
            success: true,
            action: 'APPLIED_INCREMENTAL',
            reason,
            added: created,
            removed: tabIdsToClose.length,
            workspacesChanged: diff.workspacesUpsert.length + diff.workspaceIdsRemove.length
        };
    } catch (e) {
        setSyncStatus('error', 'APPLY_FAILED');
        broadcastSyncApplyProgress('error', doneSteps, totalSteps, {
            phaseDone: doneSteps,
            phaseTotal: totalSteps,
            failed: Math.max(0, totalSteps - doneSteps)
        });
        return { success: false, error: 'APPLY_FAILED', message: e && e.message };
    } finally {
        isRestoringData = previousRestoringFlag;
        syncApplyInProgress = false;
    }
}

async function applySyncedDoc(doc, mode = 'REPLACE', reason = 'remote') {
    // Join targets are already resolved (remote or merged). Reuse the incremental
    // multiset apply; restore/import MERGE would add the whole session twice.
    return applySyncedDocIncremental(doc, reason, { confirmed: true });
}

async function setSyncEnabled(enabled) {
    syncEnabled = !!enabled;
    await persistSyncState();
    await ensureSyncAlarm();

    if (!syncEnabled) {
        pendingSyncJoin = null;
        pendingSyncJoinDoc = null;
        pendingSyncApply = null;
        pendingSyncApplyDoc = null;
        syncApplySnoozeUntil = 0;
        await writeOwnDeviceRosterEntry({ enabled: false });
        setSyncStatus('idle');
        return { success: true, enabled: false };
    }

    setSyncStatus('idle');
    // Rejoining: turning sync back on here overrides an earlier leave or removal record.
    try {
        if (browser.storage.sync && syncDeviceId) await browser.storage.sync.remove(SYNC_LEAVE_PREFIX + syncDeviceId);
    } catch (e) { /* best-effort */ }
    await writeOwnDeviceRosterEntry({ enabled: true });
    const result = await pullSyncNow({ reason: 'enabled' });
    return { success: true, enabled: true, pull: result };
}

async function requestDeviceLeave(targetDeviceId, options = {}) {
    if (!targetDeviceId) return { success: false, error: 'NO_TARGET' };
    if (targetDeviceId === syncDeviceId) {
        // Leave self immediately.
        syncEnabled = false;
        syncJoined = false;
        pendingSyncJoin = null;
        pendingSyncJoinDoc = null;
        await persistSyncState();
        await ensureSyncAlarm();
        try {
            await browser.storage.sync.set({
                [SYNC_LEAVE_PREFIX + syncDeviceId]: {
                    state: 'acked',
                    requestedAt: Date.now(),
                    ackedAt: Date.now(),
                    by: syncDeviceId
                }
            });
        } catch (e) { /* ignore */ }
        await writeOwnDeviceRosterEntry({ enabled: false, joined: false });
        setSyncStatus('idle', null, 'LEFT');
        return { success: true, self: true };
    }

    try {
        await browser.storage.sync.set({
            [SYNC_LEAVE_PREFIX + targetDeviceId]: {
                state: 'pending',
                requestedAt: Date.now(),
                by: syncDeviceId
            }
        });
        return { success: true, pending: true };
    } catch (e) {
        return { success: false, error: 'LEAVE_WRITE_FAILED' };
    }
}

async function forceRemoveDevice(targetDeviceId) {
    try {
        const leaveKey = SYNC_LEAVE_PREFIX + targetDeviceId;
        const devKey = SYNC_DEV_PREFIX + targetDeviceId;
        await browser.storage.sync.set({
            [leaveKey]: {
                state: 'acked',
                requestedAt: Date.now(),
                ackedAt: Date.now(),
                by: syncDeviceId,
                forced: true
            }
        });
        await browser.storage.sync.remove(devKey);
        return { success: true };
    } catch (e) {
        return { success: false, error: 'FORCE_REMOVE_FAILED' };
    }
}

// Remove a device whose sync is already off from the roster list. Nothing is sent to it:
// if sync is switched on there again, it simply registers itself again.
async function forgetDevice(targetDeviceId) {
    if (!targetDeviceId || targetDeviceId === syncDeviceId) return { success: false, error: 'NO_TARGET' };
    try {
        await browser.storage.sync.remove(SYNC_DEV_PREFIX + targetDeviceId);
        return { success: true };
    } catch (e) {
        return { success: false, error: 'FORGET_FAILED' };
    }
}

// Sync-area changes from other devices (payload or leave intents / roster).
browser.storage.onChanged.addListener((changes, area) => {
    if (area !== 'sync') return;
    const api = syncApi();
    if (!api) return;

    const leaveKey = SYNC_LEAVE_PREFIX + syncDeviceId;
    if (Object.prototype.hasOwnProperty.call(changes, leaveKey)) {
        runWhenReady(() => enqueueSyncOperation(() => processLeaveIntents())).catch(() => {});
    }

    if (!syncEnabled) return;
    const peerAcknowledged = Object.entries(changes).some(([key, change]) => {
        if (!key.startsWith(SYNC_DEV_PREFIX) || key === SYNC_DEV_PREFIX + syncDeviceId) return false;
        const relevant = value => value ? [value.xfp, value.joined, value.enabled] : null;
        return JSON.stringify(relevant(change.oldValue)) !== JSON.stringify(relevant(change.newValue));
    });
    if (!peerAcknowledged && !Object.keys(changes).some(key => key === api.META_KEY || key.startsWith(api.CHUNK_PREFIX))) return;

    const meta = changes[api.META_KEY] && changes[api.META_KEY].newValue;
    if (changes[api.META_KEY] && !meta) return;
    if (!peerAcknowledged && meta && meta.dev && meta.dev === syncDeviceId && syncBaseDoc
        && meta.fp === api.dataFingerprint(syncBaseDoc, true)) return;
    setTimeout(() => {
        runWhenReady(() => enqueueSyncOperation(() => pullSyncNow({ reason: 'remote-change' }))).catch(() => {});
    }, 400);
});

// Local workspace-shape changes prepare a snapshot after the edit burst settles.
browser.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    if (changes.workspaces) {
        // Detects create / rename / re-icon / reorder / delete regardless of who wrote it.
        reconcileWorkspaceShape(changes.workspaces.newValue || []);
    }
});

browser.runtime.onInstalled.addListener(() => {
    initSyncController().catch(() => {});
});

browser.runtime.onStartup.addListener(() => {
    initSyncController().catch(() => {});
});

// Script load (event page wake) — safe because initSyncController only reads storage
// and, at most, schedules a pull; it never writes tab state.
initSyncController().catch(() => {});

function handleSyncMessage(message) {
    if (/^SYNC_(GET_|BREATH_PREVIEW)/.test(message.action)) return handleSyncMessageInternal(message);
    return enqueueSyncOperation(() => handleSyncMessageInternal(message));
}

async function handleSyncMessageInternal(message) {
    switch (message.action) {
        case 'SYNC_GET_STATE':
            await initSyncController();
            return { state: getSyncState() };
        case 'SYNC_SET_ENABLED':
            await initSyncController();
            return await setSyncEnabled(message.enabled);
        case 'SYNC_SET_PREFS':
            await initSyncController();
            if (message.prefs && typeof message.prefs === 'object') {
                syncPrefs = { ...syncPrefs, ...message.prefs };
                await persistSyncState();
            }
            return { success: true, prefs: syncPrefs };
        case 'SYNC_RESOLVE_CONFLICT':
        case 'SYNC_RESOLVE_JOIN':
            await initSyncController();
            return await resolveSyncConflict(message.resolution);
        case 'SYNC_GET_CONFLICT':
        case 'SYNC_GET_JOIN':
            return { conflict: pendingSyncJoin, join: pendingSyncJoin };
        case 'SYNC_DISMISS_CONFLICT':
        case 'SYNC_DISMISS_JOIN':
            pendingSyncJoin = null;
            pendingSyncJoinDoc = null;
            setSyncStatus(syncEnabled ? 'idle' : 'idle');
            await updateSyncActionBadge();
        if (typeof applyActiveWorkspaceTheme === 'function') {
            await applyActiveWorkspaceTheme().catch(() => {});
        }
        if (typeof updateToolbarActionAppearance === 'function') {
            await updateToolbarActionAppearance().catch(() => {});
        }
            return { success: true };
        case 'SYNC_GET_DEVICES':
            await initSyncController();
            return { devices: await readDeviceRoster() };
        case 'SYNC_LEAVE_DEVICE':
            await initSyncController();
            return await requestDeviceLeave(message.deviceId);
        case 'SYNC_FORCE_REMOVE_DEVICE':
            await initSyncController();
            return await forceRemoveDevice(message.deviceId);
        case 'SYNC_FORGET_DEVICE':
            await initSyncController();
            return await forgetDevice(message.deviceId);
        case 'SYNC_CLEAR_REMOTE': {
            const api = syncApi();
            if (!api) return { success: false, error: 'UNAVAILABLE' };
            try {
                await api.clearSyncDoc();
                syncLastFingerprint = null;
                syncJoined = false;
                await persistSyncState();
                setSyncStatus('idle');
                return { success: true };
            } catch (e) {
                return { success: false, error: 'CLEAR_FAILED', message: e && e.message };
            }
        }
        case 'SYNC_CONFIRM_APPLY': {
            await initSyncController();
            const doc = pendingSyncApplyDoc;
            if (!doc) return { success: false, error: 'NO_PENDING' };
            pendingSyncApply = null;
            syncApplySnoozeUntil = 0;
            const applied = await applySyncedDocIncremental(doc, 'user-confirmed', { confirmed: true });
            if (applied.success) {
                const pushed = await pushSyncNow({ reason: 'after-confirmed-apply' });
                return Object.assign({}, applied, { pushed });
            }
            return applied;
        }
        case 'SYNC_SNOOZE_APPLY': {
            syncApplySnoozeUntil = Date.now() + SYNC_SNOOZE_MS;
            setSyncStatus('idle');
            await updateSyncActionBadge();
        if (typeof applyActiveWorkspaceTheme === 'function') {
            await applyActiveWorkspaceTheme().catch(() => {});
        }
        if (typeof updateToolbarActionAppearance === 'function') {
            await updateToolbarActionAppearance().catch(() => {});
        }
            return { success: true, snoozedUntil: syncApplySnoozeUntil };
        }
        case 'SYNC_GET_PENDING_APPLY':
            return { pendingApply: pendingSyncApply };
        case 'SYNC_BREATH_PREVIEW': {
            const theme = message.theme || 'orange';
            browser.runtime.sendMessage({
                action: 'SYNC_ACTIVITY',
                kind: 'changed',
                theme,
                showToast: false,
                preview: true
            }).catch(() => {});
            return { success: true };
        }
        case 'SYNC_GET_QUOTA': {
            const api = syncApi();
            if (!api) return { used: 0, total: 0 };
            return await api.getQuotaUsage();
        }
        default:
            return { success: false, error: 'UNKNOWN_SYNC_ACTION' };
    }
}
