import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const bgSource = readFileSync(new URL('../background.js', import.meta.url), 'utf8');

function extractSlice(startMarker, endMarker) {
    const start = bgSource.indexOf(startMarker);
    const end = bgSource.indexOf(endMarker, start);
    assert.ok(start >= 0, `Start marker not found: ${startMarker}`);
    assert.ok(end > start, `End marker not found: ${endMarker}`);
    return bgSource.slice(start, end);
}

function createBackgroundHarness(overrides = {}) {
    let nextTabId = 200;
    const createdTabs = [];
    const hiddenTabIds = [];
    const assigned = [];
    const protectedWindows = [];
    const dismissedWindows = [];
    const upsertedTabs = [];
    const sentMessages = [];
    let saveCalls = 0;

    const tabsById = new Map([
        [1, { id: 1, windowId: 10, active: true, url: 'https://current.example' }]
    ]);

    const context = vm.createContext({
        Promise,
        Map,
        Set,
        Array,
        Object,
        Date,
        Number,
        String,
        Boolean,
        console,
        crypto: { randomUUID: () => `uuid-${++nextTabId}` },
        workspaces: [
            { id: 'ws_main', name: 'Main' },
            { id: 'ws_work', name: 'Work' },
            { id: 'ws_read', name: 'Reading' }
        ],
        currentWorkspaceId: 'ws_main',
        lastActiveWsId: 'ws_main',
        isAllTabsMode: false,
        tabWorkspaceMap: { 1: 'ws_main' },
        tabUrlCache: {},
        tabWindowMap: {},
        tabUuidMap: new Map(),
        windowUuidMap: new Map([[10, 'win-uuid-10']]),
        pendingSessionRecoveryOffer: null,
        WorkspacesSessionJournal: { TAB_UUID_KEY: 'wsTabUuid', WINDOW_UUID_KEY: 'wsWindowUuid' },
        isBlankTabUrlLocal: (u) => !u || u === 'about:blank' || u === 'about:newtab',
        workspaceExists: (id) => context.workspaces.some(w => w.id === id),
        resolveExistingWorkspaceId: (id) => (context.workspaces.some(w => w.id === id) ? id : null),
        getFallbackWorkspaceId: () => 'ws_main',
        getSessionWorkspace: async () => null,
        assignTabToWorkspace: async (tabId, wsId) => {
            context.tabWorkspaceMap[tabId] = wsId;
            assigned.push([tabId, wsId]);
        },
        rememberTabMeta: (tab) => {
            if (tab?.id != null) {
                context.tabWindowMap[tab.id] = tab.windowId;
                if (tab.url) context.tabUrlCache[tab.id] = tab.url;
            }
        },
        ensureTabUuid: async (tab) => {
            if (!context.tabUuidMap.has(tab.id)) context.tabUuidMap.set(tab.id, `tab-uuid-${tab.id}`);
            return context.tabUuidMap.get(tab.id);
        },
        ensureWindowUuid: async (win) => {
            if (!context.windowUuidMap.has(win.id)) context.windowUuidMap.set(win.id, `win-uuid-${win.id}`);
            return context.windowUuidMap.get(win.id);
        },
        saveState: async () => { saveCalls++; },
        repairWorkspaceVisibility: async () => {},
        rebuildTabWorkspaceMapFromOpenTabs: async () => {},
        tabProtection: {
            syncWindow: async (windowId) => { protectedWindows.push(windowId); }
        },
        sessionJournal: {
            upsertTab: async (rec) => { upsertedTabs.push(rec); },
            dismissWindows: async (uuids) => { dismissedWindows.push(...uuids); }
        },
        browser: {
            tabs: {
                create: async (opts) => {
                    const id = ++nextTabId;
                    const created = {
                        id,
                        windowId: opts.windowId ?? 10,
                        url: 'about:blank',
                        pendingUrl: opts.url,
                        title: '',
                        pinned: !!opts.pinned,
                        active: !!opts.active,
                        index: createdTabs.length + 1,
                        incognito: false
                    };
                    tabsById.set(id, created);
                    createdTabs.push({ opts, created });
                    // Simulate tabs.onCreated firing synchronously on tab creation.
                    const syncWs = vm.runInContext(`(() => {
                        const t = ${JSON.stringify(created)};
                        const explicit = takeExplicitTabWorkspace(t);
                        if (explicit) explicitCreatedTabWorkspace.set(t.id, explicit);
                        return resolveNewTabWorkspaceSync(t);
                    })()`, context);
                    await context.assignTabToWorkspace(created.id, syncWs);
                    return created;
                },
                get: async (id) => tabsById.get(id),
                query: async ({ active, windowId }) => {
                    if (active) return [tabsById.get(1)].filter(Boolean);
                    return [...tabsById.values()].filter(t => windowId == null || t.windowId === windowId);
                },
                hide: async (id) => { hiddenTabIds.push(id); }
            },
            windows: {
                getLastFocused: async () => ({ id: 10 }),
                getCurrent: async () => ({ id: 10 })
            },
            sessions: {
                setTabValue: async () => {},
                restore: overrides.sessionsRestore || null
            },
            runtime: {
                sendMessage: async (msg) => { sentMessages.push(msg); }
            }
        }
    });

    const explicitQueueSlice = extractSlice('const pendingExplicitTabQueue = [];', 'function assignTabToWorkspace(');
    const openLinkSlice = extractSlice('async function openLinkInWorkspace(', '// New tab creation listener');
    const recoverySlice = extractSlice('async function restoreSessionRecoveryOffer(', 'async function rebuildTabWorkspaceMapFromOpenTabs(');
    vm.runInContext(explicitQueueSlice + '\n' + openLinkSlice + '\n' + recoverySlice, context);

    return {
        context,
        createdTabs,
        hiddenTabIds,
        assigned,
        protectedWindows,
        dismissedWindows,
        upsertedTabs,
        sentMessages,
        getSaveCalls: () => saveCalls
    };
}

test('openLinkInWorkspace opens link in background in target workspace without switching workspaces', async () => {
    const h = createBackgroundHarness();
    const ok = await h.context.openLinkInWorkspace(
        { linkUrl: 'https://mozilla.org/docs' },
        { id: 1, windowId: 10 },
        'ws_work'
    );

    assert.equal(ok, true);
    assert.equal(h.context.currentWorkspaceId, 'ws_main', 'current workspace must remain unchanged');
    assert.equal(h.createdTabs.length, 1);
    assert.equal(h.createdTabs[0].opts.active, false);
    assert.equal(h.createdTabs[0].opts.url, 'https://mozilla.org/docs');

    const createdId = h.createdTabs[0].created.id;
    assert.equal(h.context.tabWorkspaceMap[createdId], 'ws_work');
    assert.equal(h.context.tabUrlCache[createdId], 'https://mozilla.org/docs');
    assert.deepEqual(h.assigned, [[createdId, 'ws_work']], 'explicit queue prevents temporary assignment to currentWorkspaceId');
    assert.deepEqual(h.hiddenTabIds, [createdId], 'tab opened in another workspace must be hidden');
    assert.ok(h.protectedWindows.includes(10));
    assert.equal(h.upsertedTabs.at(-1)?.url, 'https://mozilla.org/docs');
    assert.ok(h.getSaveCalls() >= 1);
});

test('openLinkInWorkspace keeps tab visible when targeting current workspace or in all-tabs mode', async () => {
    const h = createBackgroundHarness();
    await h.context.openLinkInWorkspace({ linkUrl: 'https://same.example' }, { id: 1, windowId: 10 }, 'ws_main');
    assert.equal(h.hiddenTabIds.length, 0, 'tab in current workspace stays visible in background');

    h.context.isAllTabsMode = true;
    await h.context.openLinkInWorkspace({ linkUrl: 'https://alltabs.example' }, { id: 1, windowId: 10 }, 'ws_work');
    assert.equal(h.hiddenTabIds.length, 0, 'tab in all-tabs mode stays visible');
});

test('restoreSessionRecoveryOffer supports per-workspace partial restore and full restore', async () => {
    const h = createBackgroundHarness();
    h.context.pendingSessionRecoveryOffer = {
        windowUuids: ['old-win-1'],
        sessionId: 'sess-old-1',
        totalTabs: 3,
        workspaceCount: 2,
        closedAt: 1700000000000,
        groups: [
            {
                workspaceId: 'ws_work',
                tabs: [
                    { tabUuid: 'tu-1', url: 'https://work1.example', title: 'Work 1', pinned: false },
                    { tabUuid: 'tu-2', url: 'https://work2.example', title: 'Work 2', pinned: true }
                ]
            },
            {
                workspaceId: 'ws_read',
                tabs: [
                    { tabUuid: 'tu-3', url: 'https://read1.example', title: 'Read 1', pinned: false }
                ]
            }
        ]
    };

    const partial = await h.context.restoreSessionRecoveryOffer('ws_work');
    assert.equal(partial.success, true);
    assert.equal(partial.restored, 2);
    assert.equal(h.dismissedWindows.length, 0, 'partial restore must not dismiss remaining groups');
    assert.equal(h.context.pendingSessionRecoveryOffer.totalTabs, 1);
    assert.equal(h.context.pendingSessionRecoveryOffer.workspaceCount, 1);
    assert.equal(h.context.pendingSessionRecoveryOffer.sessionId, null);
    assert.equal(h.context.pendingSessionRecoveryOffer.groups[0].workspaceId, 'ws_read');
    assert.equal(h.sentMessages.at(-1).offer.totalTabs, 1);

    const rest = await h.context.restoreSessionRecoveryOffer();
    assert.equal(rest.success, true);
    assert.equal(rest.restored, 1);
    assert.deepEqual(h.dismissedWindows, ['old-win-1']);
    assert.equal(h.context.pendingSessionRecoveryOffer, null);
    assert.equal(h.sentMessages.at(-1).offer, null);
});
