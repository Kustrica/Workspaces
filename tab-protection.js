(function (root) {
    'use strict';

    const DEFAULT_TAB_ID_NONE = -1;

    function orderVisibleTabsForClosure(visibleTabs, activeTab, managedSuccessors) {
        if (!Array.isArray(visibleTabs) || visibleTabs.length === 0) return [];
        const byId = new Map(visibleTabs.map(tab => [tab.id, tab]));
        const ordered = [];
        const visited = new Set();

        // Preserve any external or native visible succession chain first (e.g. closing child -> return to opener/parent),
        // ignoring links that Workspaces itself previously wrote.
        let cursor = activeTab && byId.has(activeTab.id) ? activeTab : visibleTabs[visibleTabs.length - 1];
        while (cursor && !visited.has(cursor.id)) {
            ordered.push(cursor);
            visited.add(cursor.id);
            const nextId = cursor.successorTabId;
            const managedTarget = managedSuccessors ? managedSuccessors.get(cursor.id) : undefined;
            if (typeof nextId === 'number' && nextId !== DEFAULT_TAB_ID_NONE && nextId !== managedTarget && byId.has(nextId)) {
                cursor = byId.get(nextId);
            } else {
                cursor = null;
            }
        }

        const anchorIndex = ordered[0].index;
        const rightTabs = visibleTabs
            .filter(tab => !visited.has(tab.id) && tab.index > anchorIndex)
            .sort((a, b) => a.index - b.index);
        const leftTabs = visibleTabs
            .filter(tab => !visited.has(tab.id) && tab.index < anchorIndex)
            .sort((a, b) => b.index - a.index);

        return [...ordered, ...rightTabs, ...leftTabs];
    }

    function buildProtectionPlan(tabs, options = {}) {
        const list = Array.isArray(tabs) ? tabs : [];
        const isAllTabsMode = options.isAllTabsMode === true;
        const tabWorkspaceMap = options.tabWorkspaceMap || {};
        const resolveWorkspaceId = typeof options.resolveWorkspaceId === 'function'
            ? options.resolveWorkspaceId
            : (wsId => wsId || null);
        const managedSuccessors = options.managedSuccessors instanceof Map
            ? options.managedSuccessors
            : new Map();
        const tabIdNone = typeof options.tabIdNone === 'number' ? options.tabIdNone : DEFAULT_TAB_ID_NONE;

        const visible = list
            .filter(tab => !tab.hidden)
            .sort((a, b) => (a.index || 0) - (b.index || 0));

        const hiddenOwned = list
            .filter(tab => tab.hidden && resolveWorkspaceId(tabWorkspaceMap[tab.id]))
            .sort((a, b) => (b.lastAccessed || 0) - (a.lastAccessed || 0) || (b.id || 0) - (a.id || 0));

        if (isAllTabsMode || hiddenOwned.length === 0 || visible.length === 0) {
            const releaseIds = [];
            for (const tab of list) {
                if (!managedSuccessors.has(tab.id)) continue;
                const managedTarget = managedSuccessors.get(tab.id);
                if (tab.successorTabId === managedTarget || typeof tab.successorTabId !== 'number') {
                    releaseIds.push(tab.id);
                }
            }
            return {
                mode: 'release',
                chainIds: [],
                updates: [],
                releaseIds,
                fallbackTabId: null
            };
        }

        const active = visible.find(tab => tab.active) || visible[visible.length - 1];
        const orderedVisible = orderVisibleTabsForClosure(visible, active, managedSuccessors);
        const chainTabs = [...orderedVisible, ...hiddenOwned];
        const chainIds = chainTabs.map(tab => tab.id);

        const updates = [];
        const updateTargetByTab = new Map();
        for (let i = 0; i < chainIds.length - 1; i++) {
            const tabId = chainIds[i];
            const successorTabId = chainIds[i + 1];
            updates.push({ tabId, successorTabId });
            updateTargetByTab.set(tabId, successorTabId);
        }

        const releaseIds = [];
        for (const tab of list) {
            if (updateTargetByTab.has(tab.id)) continue;
            if (!managedSuccessors.has(tab.id)) continue;
            if (tab.successorTabId === managedSuccessors.get(tab.id)) {
                releaseIds.push(tab.id);
            }
        }

        return {
            mode: 'protect',
            chainIds,
            updates,
            releaseIds,
            fallbackTabId: hiddenOwned[0].id,
            lastVisibleTabId: orderedVisible[orderedVisible.length - 1].id,
            hiddenTargetIds: hiddenOwned.map(tab => tab.id),
            tabIdNone
        };
    }

    function createController(browserApi, hooks = {}) {
        const managedSuccessors = new Map();
        const managedTargets = new Set();
        const windowQueues = new Map();
        const tabIdNone = typeof browserApi?.tabs?.TAB_ID_NONE === 'number'
            ? browserApi.tabs.TAB_ID_NONE
            : DEFAULT_TAB_ID_NONE;

        function enqueueWindow(windowId, work) {
            if (typeof windowId !== 'number' || !Number.isFinite(windowId)) {
                return Promise.resolve().then(work);
            }
            const prev = windowQueues.get(windowId) || Promise.resolve();
            const next = prev.catch(() => {}).then(work).finally(() => {
                if (windowQueues.get(windowId) === next) {
                    windowQueues.delete(windowId);
                }
            });
            windowQueues.set(windowId, next);
            return next;
        }

        async function applyProtectionUpdates(plan) {
            const { chainIds, updates, lastVisibleTabId, fallbackTabId } = plan;
            let linkedViaMoveInSuccession = false;

            // moveInSuccession performs one atomic update in Firefox when available,
            // then we verify that Firefox preserved the hidden successor on the last visible tab.
            if (typeof browserApi?.tabs?.moveInSuccession === 'function' && chainIds.length >= 2) {
                try {
                    await browserApi.tabs.moveInSuccession(chainIds);
                    if (typeof browserApi.tabs.get === 'function' && lastVisibleTabId != null) {
                        const tailTab = await browserApi.tabs.get(lastVisibleTabId);
                        linkedViaMoveInSuccession = Boolean(tailTab && tailTab.successorTabId === fallbackTabId);
                    } else {
                        linkedViaMoveInSuccession = true;
                    }
                } catch (_) {
                    linkedViaMoveInSuccession = false;
                }
            }

            if (!linkedViaMoveInSuccession) {
                for (const item of updates) {
                    try {
                        await browserApi.tabs.update(item.tabId, { successorTabId: item.successorTabId });
                    } catch (_) {
                        // Tab may already be closing; remaining links continue.
                    }
                }
            }

            managedTargets.clear();
            for (const item of updates) {
                managedSuccessors.set(item.tabId, item.successorTabId);
            }
            for (const targetId of (plan.hiddenTargetIds || [])) {
                managedTargets.add(targetId);
            }
        }

        async function syncWindowNow(windowId) {
            if (!browserApi?.tabs?.query) return null;
            if (typeof hooks.shouldSkip === 'function' && hooks.shouldSkip()) return null;

            let tabs;
            try {
                tabs = await browserApi.tabs.query(typeof windowId === 'number' ? { windowId } : { currentWindow: true });
            } catch (_) {
                return null;
            }
            if (!Array.isArray(tabs) || tabs.length === 0) return null;
            if (typeof hooks.shouldSkip === 'function' && hooks.shouldSkip()) return null;

            const plan = buildProtectionPlan(tabs, {
                isAllTabsMode: typeof hooks.isAllTabsMode === 'function' ? hooks.isAllTabsMode() : false,
                tabWorkspaceMap: typeof hooks.getTabWorkspaceMap === 'function' ? hooks.getTabWorkspaceMap() : {},
                resolveWorkspaceId: hooks.resolveWorkspaceId,
                managedSuccessors,
                tabIdNone
            });

            for (const tabId of plan.releaseIds) {
                try {
                    await browserApi.tabs.update(tabId, { successorTabId: tabIdNone });
                } catch (_) {}
                managedSuccessors.delete(tabId);
            }

            if (plan.mode === 'release') {
                const liveIds = new Set(tabs.map(t => t.id));
                for (const id of Array.from(managedSuccessors.keys())) {
                    if (!liveIds.has(id)) managedSuccessors.delete(id);
                }
                for (const id of Array.from(managedTargets)) {
                    if (!liveIds.has(id)) managedTargets.delete(id);
                }
                return plan;
            }

            await applyProtectionUpdates(plan);
            return plan;
        }

        function syncWindow(windowId) {
            return enqueueWindow(windowId, () => syncWindowNow(windowId));
        }

        async function syncAllWindows() {
            if (!browserApi?.windows?.getAll) {
                return syncWindow(undefined);
            }
            try {
                const windows = await browserApi.windows.getAll({ windowTypes: ['normal'] });
                await Promise.all(windows.map(win => syncWindow(win.id)));
            } catch (_) {
                await syncWindow(undefined);
            }
        }

        function forgetTab(tabId) {
            managedSuccessors.delete(tabId);
            managedTargets.delete(tabId);
            for (const [ownerId, targetId] of Array.from(managedSuccessors.entries())) {
                if (targetId === tabId) managedSuccessors.delete(ownerId);
            }
        }

        function wasManagedTarget(tabId) {
            return managedTargets.has(tabId);
        }

        function consumeManagedTarget(tabId) {
            const had = managedTargets.has(tabId);
            managedTargets.delete(tabId);
            return had;
        }

        function getManagedSuccessors() {
            return new Map(managedSuccessors);
        }

        return {
            syncWindow,
            syncAllWindows,
            forgetTab,
            wasManagedTarget,
            consumeManagedTarget,
            getManagedSuccessors
        };
    }

    const exported = {
        DEFAULT_TAB_ID_NONE,
        orderVisibleTabsForClosure,
        buildProtectionPlan,
        createController
    };

    if (typeof module !== 'undefined' && module.exports) {
        module.exports = exported;
    }
    if (root) {
        root.WorkspacesTabProtection = exported;
    }
})(typeof globalThis !== 'undefined' ? globalThis : self);
