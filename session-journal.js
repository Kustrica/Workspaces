(function (root) {
    'use strict';

    const DB_NAME = 'WorkspacesSessionJournal';
    const DB_VERSION = 1;
    const TAB_UUID_KEY = 'wsTabUuid';
    const WINDOW_UUID_KEY = 'wsWindowUuid';
    const DISMISSED_META_KEY = 'dismissedWindowUuids';
    const MAX_CLOSED_TABS = 250;
    const MAX_DISMISSED_WINDOWS = 100;
    const RECOVERY_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

    function defaultIsBlankUrl(url) {
        return !url ||
            url === 'about:newtab' ||
            url === 'about:home' ||
            url === 'about:blank' ||
            url === 'chrome://newtab/' ||
            url === 'edge://newtab/' ||
            url === 'chrome://startpage/' ||
            url === 'opera://startpage/';
    }

    function createMemoryBackend() {
        const windows = new Map();
        const tabs = new Map();
        const meta = new Map();

        return {
            async getAllWindows() {
                return Array.from(windows.values()).map(v => ({ ...v }));
            },
            async getAllTabs() {
                return Array.from(tabs.values()).map(v => ({ ...v }));
            },
            async getMeta(key) {
                return meta.has(key) ? structuredClone(meta.get(key)) : null;
            },
            async runWrite(fn) {
                const tx = {
                    getWindow: async (windowUuid) => (windows.has(windowUuid) ? { ...windows.get(windowUuid) } : null),
                    putWindow: async (record) => { windows.set(record.windowUuid, { ...record }); },
                    getTab: async (tabUuid) => (tabs.has(tabUuid) ? { ...tabs.get(tabUuid) } : null),
                    putTab: async (record) => { tabs.set(record.tabUuid, { ...record }); },
                    deleteTab: async (tabUuid) => { tabs.delete(tabUuid); },
                    getAllTabs: async () => Array.from(tabs.values()).map(v => ({ ...v })),
                    getTabsByWindow: async (windowUuid) => Array.from(tabs.values()).filter(t => t.windowUuid === windowUuid).map(v => ({ ...v })),
                    getMeta: async (key) => (meta.has(key) ? structuredClone(meta.get(key)) : null),
                    putMeta: async (record) => { meta.set(record.key, structuredClone(record)); }
                };
                return fn(tx);
            }
        };
    }

    function createIndexedDbBackend(idbFactory) {
        let dbPromise = null;

        function openDb() {
            if (dbPromise) return dbPromise;
            dbPromise = new Promise((resolve, reject) => {
                const request = idbFactory.open(DB_NAME, DB_VERSION);
                request.onupgradeneeded = () => {
                    const db = request.result;
                    if (!db.objectStoreNames.contains('windows')) {
                        db.createObjectStore('windows', { keyPath: 'windowUuid' });
                    }
                    if (!db.objectStoreNames.contains('tabs')) {
                        const tabStore = db.createObjectStore('tabs', { keyPath: 'tabUuid' });
                        tabStore.createIndex('byWindowUuid', 'windowUuid', { unique: false });
                    }
                    if (!db.objectStoreNames.contains('meta')) {
                        db.createObjectStore('meta', { keyPath: 'key' });
                    }
                };
                request.onsuccess = () => resolve(request.result);
                request.onerror = () => reject(request.error || new Error('IndexedDB open failed'));
            });
            return dbPromise;
        }

        function reqToPromise(req) {
            return new Promise((resolve, reject) => {
                req.onsuccess = () => resolve(req.result);
                req.onerror = () => reject(req.error || new Error('IndexedDB request failed'));
            });
        }

        return {
            async getAllWindows() {
                const db = await openDb();
                const tx = db.transaction(['windows'], 'readonly');
                return reqToPromise(tx.objectStore('windows').getAll());
            },
            async getAllTabs() {
                const db = await openDb();
                const tx = db.transaction(['tabs'], 'readonly');
                return reqToPromise(tx.objectStore('tabs').getAll());
            },
            async getMeta(key) {
                const db = await openDb();
                const tx = db.transaction(['meta'], 'readonly');
                return reqToPromise(tx.objectStore('meta').get(key));
            },
            async runWrite(fn) {
                const db = await openDb();
                const idbTx = db.transaction(['windows', 'tabs', 'meta'], 'readwrite');
                const winStore = idbTx.objectStore('windows');
                const tabStore = idbTx.objectStore('tabs');
                const metaStore = idbTx.objectStore('meta');

                const txWrapper = {
                    getWindow: (windowUuid) => reqToPromise(winStore.get(windowUuid)),
                    putWindow: (record) => reqToPromise(winStore.put(record)),
                    getTab: (tabUuid) => reqToPromise(tabStore.get(tabUuid)),
                    putTab: (record) => reqToPromise(tabStore.put(record)),
                    deleteTab: (tabUuid) => reqToPromise(tabStore.delete(tabUuid)),
                    getAllTabs: () => reqToPromise(tabStore.getAll()),
                    getTabsByWindow: (windowUuid) => {
                        const index = tabStore.index('byWindowUuid');
                        return reqToPromise(index.getAll(windowUuid));
                    },
                    getMeta: (key) => reqToPromise(metaStore.get(key)),
                    putMeta: (record) => reqToPromise(metaStore.put(record))
                };

                const result = await fn(txWrapper);
                await new Promise((resolve, reject) => {
                    idbTx.oncomplete = () => resolve();
                    idbTx.onabort = () => reject(idbTx.error || new Error('IndexedDB transaction aborted'));
                    idbTx.onerror = () => reject(idbTx.error || new Error('IndexedDB transaction error'));
                });
                return result;
            }
        };
    }

    function normalizeUrlForMatch(url) {
        if (typeof url !== 'string') return '';
        return url.trim();
    }

    function findMatchingClosedWindowSessionId(candidateTabs, recentlyClosed, liveTabUuids, isBlankUrl, isGuardUrl) {
        if (!Array.isArray(recentlyClosed) || !Array.isArray(candidateTabs) || candidateTabs.length === 0) {
            return null;
        }
        const wantedUrls = candidateTabs
            .map(t => normalizeUrlForMatch(t.url))
            .filter(u => u && !isBlankUrl(u) && !isGuardUrl(u));
        if (wantedUrls.length === 0) return null;
        const wantedSet = new Set(wantedUrls);

        const matches = [];
        for (const entry of recentlyClosed) {
            const win = entry && entry.window;
            if (!win || !win.sessionId || !Array.isArray(win.tabs)) continue;
            const winUrls = win.tabs
                .map(t => normalizeUrlForMatch(t.url))
                .filter(u => u && !isBlankUrl(u) && !isGuardUrl(u));
            if (winUrls.length === 0) continue;
            const winSet = new Set(winUrls);
            let overlap = 0;
            for (const url of wantedSet) {
                if (winSet.has(url)) overlap++;
            }
            if (overlap === wantedSet.size && winUrls.length >= wantedSet.size) {
                matches.push(win.sessionId);
            }
        }
        return matches.length === 1 ? matches[0] : null;
    }

    function buildRecoveryOffer(params = {}) {
        const storedWindows = Array.isArray(params.storedWindows) ? params.storedWindows : [];
        const storedTabs = Array.isArray(params.storedTabs) ? params.storedTabs : [];
        const dismissedIds = new Set(Array.isArray(params.dismissedIds) ? params.dismissedIds : []);
        const liveWindowUuids = new Set(params.liveWindowUuids || []);
        const liveTabUuids = new Set(params.liveTabUuids || []);
        const liveTabs = Array.isArray(params.liveTabs) ? params.liveTabs : [];
        const recentlyClosed = Array.isArray(params.recentlyClosed) ? params.recentlyClosed : [];
        const workspaces = Array.isArray(params.workspaces) ? params.workspaces : [];
        const isBlankUrl = typeof params.isBlankUrl === 'function' ? params.isBlankUrl : defaultIsBlankUrl;
        const isGuardUrl = typeof params.isGuardUrl === 'function' ? params.isGuardUrl : (() => false);
        const now = typeof params.now === 'number' ? params.now : Date.now();

        const validWorkspaceIds = new Set(workspaces.map(ws => ws.id));
        const fallbackWorkspaceId = (workspaces[0] && workspaces[0].id) || 'ws_default';

        const liveUrlSet = new Set(
            liveTabs
                .map(t => normalizeUrlForMatch(t.url))
                .filter(u => u && !isBlankUrl(u) && !isGuardUrl(u))
        );

        const tabsByWindow = new Map();
        for (const tab of storedTabs) {
            if (!tab || !tab.windowUuid) continue;
            if (!tabsByWindow.has(tab.windowUuid)) tabsByWindow.set(tab.windowUuid, []);
            tabsByWindow.get(tab.windowUuid).push(tab);
        }

        const candidateWindows = [];
        for (const win of storedWindows) {
            if (!win || !win.windowUuid) continue;
            if (win.incognito) continue;
            if (liveWindowUuids.has(win.windowUuid)) continue;
            if (dismissedIds.has(win.windowUuid)) continue;
            const refTime = win.closedAt || win.updatedAt || win.createdAt || 0;
            if (now - refTime > RECOVERY_MAX_AGE_MS) continue;

            const rawTabs = (tabsByWindow.get(win.windowUuid) || [])
                .filter(t => (t.state === 'open' || t.state === 'window_closed'))
                .filter(t => !liveTabUuids.has(t.tabUuid))
                .filter(t => t.url && !isBlankUrl(t.url) && !isGuardUrl(t.url))
                .sort((a, b) => (a.index || 0) - (b.index || 0) || (a.updatedAt || 0) - (b.updatedAt || 0));

            if (rawTabs.length === 0) continue;

            // Duplicate safeguard: if Firefox restored tabs without wsTabUuid (e.g. session migration),
            // never propose duplicating tabs whose URLs are all already open live.
            const hasUnrestoredUrl = rawTabs.some(t => !liveUrlSet.has(normalizeUrlForMatch(t.url)));
            if (!hasUnrestoredUrl) continue;

            candidateWindows.push({
                windowUuid: win.windowUuid,
                closedAt: refTime,
                tabs: rawTabs,
                sessionId: findMatchingClosedWindowSessionId(rawTabs, recentlyClosed, liveTabUuids, isBlankUrl, isGuardUrl)
            });
        }

        if (candidateWindows.length === 0) return null;

        candidateWindows.sort((a, b) => (b.closedAt || 0) - (a.closedAt || 0));
        const groupedByWs = new Map();
        const windowUuids = [];
        let totalTabs = 0;

        for (const win of candidateWindows) {
            windowUuids.push(win.windowUuid);
            for (const tab of win.tabs) {
                const wsId = validWorkspaceIds.has(tab.workspaceId) ? tab.workspaceId : fallbackWorkspaceId;
                if (!groupedByWs.has(wsId)) groupedByWs.set(wsId, []);
                groupedByWs.get(wsId).push({
                    tabUuid: tab.tabUuid,
                    windowUuid: tab.windowUuid,
                    url: tab.url,
                    title: tab.title || tab.url,
                    pinned: !!tab.pinned,
                    index: tab.index || 0,
                    workspaceId: wsId
                });
                totalTabs++;
            }
        }

        if (totalTabs === 0) return null;

        const singleSessionId = candidateWindows.length === 1 ? candidateWindows[0].sessionId : null;
        return {
            windowUuids,
            totalTabs,
            workspaceCount: groupedByWs.size,
            sessionId: singleSessionId || null,
            closedAt: candidateWindows[0].closedAt,
            groups: Array.from(groupedByWs.entries()).map(([workspaceId, tabs]) => ({
                workspaceId,
                tabs
            }))
        };
    }

    function create(options = {}) {
        const backend = options.backend
            || (typeof indexedDB !== 'undefined' ? createIndexedDbBackend(indexedDB) : createMemoryBackend());
        const isBlankUrl = typeof options.isBlankUrl === 'function' ? options.isBlankUrl : defaultIsBlankUrl;
        const isGuardUrl = typeof options.isGuardUrl === 'function' ? options.isGuardUrl : (() => false);
        const nowFn = typeof options.now === 'function' ? options.now : () => Date.now();

        let writeQueue = Promise.resolve();
        function serializeWrite(fn) {
            const next = writeQueue.catch(() => {}).then(() => backend.runWrite(fn));
            writeQueue = next;
            return next;
        }

        async function pruneClosedTabs(tx) {
            const all = await tx.getAllTabs();
            const closed = all
                .filter(t => t.state === 'closed')
                .sort((a, b) => (a.closedAt || a.updatedAt || 0) - (b.closedAt || b.updatedAt || 0));
            const excess = closed.length - MAX_CLOSED_TABS;
            for (let i = 0; i < excess; i++) {
                await tx.deleteTab(closed[i].tabUuid);
            }
        }

        function upsertWindow(data) {
            if (!data || !data.windowUuid || data.incognito) return Promise.resolve();
            return serializeWrite(async (tx) => {
                const now = nowFn();
                const existing = await tx.getWindow(data.windowUuid);
                await tx.putWindow({
                    windowUuid: data.windowUuid,
                    browserWindowId: data.browserWindowId ?? existing?.browserWindowId ?? null,
                    activeWorkspaceId: data.activeWorkspaceId ?? existing?.activeWorkspaceId ?? null,
                    state: data.state || existing?.state || 'open',
                    incognito: false,
                    createdAt: existing?.createdAt || now,
                    updatedAt: now,
                    closedAt: data.state === 'closed' ? (data.closedAt || now) : null
                });
            });
        }

        function upsertTab(data) {
            if (!data || !data.tabUuid || data.incognito) return Promise.resolve();
            if (data.url && isGuardUrl(data.url)) return Promise.resolve();
            return serializeWrite(async (tx) => {
                const now = nowFn();
                const existing = await tx.getTab(data.tabUuid);
                const nextUrl = data.url || existing?.url || '';
                if (nextUrl && isGuardUrl(nextUrl)) return;
                await tx.putTab({
                    tabUuid: data.tabUuid,
                    windowUuid: data.windowUuid || existing?.windowUuid || null,
                    browserTabId: data.browserTabId ?? existing?.browserTabId ?? null,
                    workspaceId: data.workspaceId ?? existing?.workspaceId ?? null,
                    url: nextUrl,
                    title: data.title ?? existing?.title ?? '',
                    pinned: data.pinned !== undefined ? !!data.pinned : !!existing?.pinned,
                    index: typeof data.index === 'number' ? data.index : (existing?.index ?? 0),
                    state: data.state || 'open',
                    incognito: false,
                    createdAt: existing?.createdAt || now,
                    updatedAt: now,
                    closedAt: null
                });
            });
        }

        function recordTabClosed(data) {
            if (!data || !data.tabUuid) return Promise.resolve();
            return serializeWrite(async (tx) => {
                const now = nowFn();
                const existing = await tx.getTab(data.tabUuid);
                const windowUuid = data.windowUuid || existing?.windowUuid || null;
                if (data.isWindowClosing) {
                    if (existing) {
                        await tx.putTab({
                            ...existing,
                            state: 'window_closed',
                            updatedAt: now
                        });
                    }
                    if (windowUuid) {
                        const existingWin = await tx.getWindow(windowUuid);
                        if (existingWin) {
                            await tx.putWindow({
                                ...existingWin,
                                state: 'closed',
                                updatedAt: now,
                                closedAt: now
                            });
                        }
                    }
                    return;
                }
                if (existing) {
                    await tx.putTab({
                        ...existing,
                        state: 'closed',
                        updatedAt: now,
                        closedAt: now
                    });
                    await pruneClosedTabs(tx);
                }
            });
        }

        function recordWindowClosed(windowUuid) {
            if (!windowUuid) return Promise.resolve();
            return serializeWrite(async (tx) => {
                const now = nowFn();
                const existingWin = await tx.getWindow(windowUuid);
                if (existingWin) {
                    await tx.putWindow({
                        ...existingWin,
                        state: 'closed',
                        updatedAt: now,
                        closedAt: now
                    });
                }
                const winTabs = await tx.getTabsByWindow(windowUuid);
                for (const tab of winTabs) {
                    if (tab.state === 'open') {
                        await tx.putTab({
                            ...tab,
                            state: 'window_closed',
                            updatedAt: now
                        });
                    }
                }
            });
        }

        function dismissWindows(windowUuids) {
            const list = Array.isArray(windowUuids) ? windowUuids.filter(Boolean) : [];
            if (list.length === 0) return Promise.resolve();
            return serializeWrite(async (tx) => {
                const metaRec = await tx.getMeta(DISMISSED_META_KEY);
                const existingIds = Array.isArray(metaRec?.ids) ? metaRec.ids : [];
                const merged = Array.from(new Set([...existingIds, ...list]));
                const capped = merged.slice(-MAX_DISMISSED_WINDOWS);
                await tx.putMeta({ key: DISMISSED_META_KEY, ids: capped });

                const now = nowFn();
                for (const winUuid of list) {
                    const existingWin = await tx.getWindow(winUuid);
                    if (existingWin) {
                        await tx.putWindow({
                            ...existingWin,
                            state: 'dismissed',
                            updatedAt: now
                        });
                    }
                    const winTabs = await tx.getTabsByWindow(winUuid);
                    for (const tab of winTabs) {
                        await tx.putTab({
                            ...tab,
                            state: 'dismissed',
                            updatedAt: now
                        });
                    }
                }
            });
        }

        async function reconcileStartup(params = {}) {
            await writeQueue.catch(() => {});
            const [storedWindows, storedTabs, metaRec] = await Promise.all([
                backend.getAllWindows(),
                backend.getAllTabs(),
                backend.getMeta(DISMISSED_META_KEY)
            ]);
            return buildRecoveryOffer({
                storedWindows,
                storedTabs,
                dismissedIds: metaRec?.ids || [],
                liveWindowUuids: params.liveWindowUuids,
                liveTabUuids: params.liveTabUuids,
                liveTabs: params.liveTabs,
                recentlyClosed: params.recentlyClosed,
                workspaces: params.workspaces,
                isBlankUrl,
                isGuardUrl,
                now: nowFn()
            });
        }

        return {
            upsertWindow,
            upsertTab,
            recordTabClosed,
            recordWindowClosed,
            dismissWindows,
            reconcileStartup,
            flush: () => writeQueue.catch(() => {})
        };
    }

    const exported = {
        DB_NAME,
        DB_VERSION,
        TAB_UUID_KEY,
        WINDOW_UUID_KEY,
        createMemoryBackend,
        buildRecoveryOffer,
        create
    };

    if (typeof module !== 'undefined' && module.exports) {
        module.exports = exported;
    }
    if (root) {
        root.WorkspacesSessionJournal = exported;
    }
})(typeof globalThis !== 'undefined' ? globalThis : self);
