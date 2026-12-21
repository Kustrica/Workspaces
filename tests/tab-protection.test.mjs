import test from 'node:test';
import assert from 'node:assert/strict';
import tabProtection from '../tab-protection.js';

const { buildProtectionPlan, createController } = tabProtection;

test('buildProtectionPlan chains visible tabs before the most recently accessed hidden tab', () => {
    const tabs = [
        { id: 1, index: 0, hidden: false, active: false, successorTabId: -1, lastAccessed: 100 },
        { id: 2, index: 1, hidden: false, active: true, successorTabId: -1, lastAccessed: 500 },
        { id: 3, index: 2, hidden: false, active: false, successorTabId: -1, lastAccessed: 200 },
        { id: 10, index: 3, hidden: true, active: false, successorTabId: -1, lastAccessed: 400 },
        { id: 11, index: 4, hidden: true, active: false, successorTabId: -1, lastAccessed: 900 },
        { id: 99, index: 5, hidden: true, active: false, successorTabId: -1, lastAccessed: 9999 } // orphan (unmapped)
    ];
    const tabWorkspaceMap = {
        1: 'ws_1', 2: 'ws_1', 3: 'ws_1',
        10: 'ws_2', 11: 'ws_2'
    };
    const plan = buildProtectionPlan(tabs, {
        isAllTabsMode: false,
        tabWorkspaceMap,
        resolveWorkspaceId: id => (id ? id : null),
        managedSuccessors: new Map()
    });

    assert.equal(plan.mode, 'protect');
    assert.equal(plan.fallbackTabId, 11);
    // Visible chain starting at active(2) -> right(3) -> left(1) -> hidden most-recent(11) -> hidden(10)
    assert.deepEqual(plan.chainIds, [2, 3, 1, 11, 10]);
    assert.equal(plan.lastVisibleTabId, 1);
    assert.ok(plan.updates.some(u => u.tabId === 1 && u.successorTabId === 11));
});

test('buildProtectionPlan preserves external visible successor links', () => {
    const tabs = [
        { id: 1, index: 0, hidden: false, active: false, successorTabId: -1, lastAccessed: 100 },
        { id: 2, index: 1, hidden: false, active: false, successorTabId: -1, lastAccessed: 200 },
        { id: 3, index: 2, hidden: false, active: true, successorTabId: 1, lastAccessed: 500 }, // e.g. TST/opener parent = 1
        { id: 10, index: 3, hidden: true, active: false, successorTabId: -1, lastAccessed: 300 }
    ];
    const plan = buildProtectionPlan(tabs, {
        isAllTabsMode: false,
        tabWorkspaceMap: { 1: 'ws_1', 2: 'ws_1', 3: 'ws_1', 10: 'ws_2' },
        resolveWorkspaceId: id => id,
        managedSuccessors: new Map()
    });

    // Follows external successor 3 -> 1, then remaining visible 2 -> hidden 10
    assert.deepEqual(plan.chainIds, [3, 1, 2, 10]);
});

test('buildProtectionPlan releases only Workspaces-managed successors in All Tabs mode', () => {
    const tabs = [
        { id: 1, index: 0, hidden: false, active: true, successorTabId: 10 }, // managed by Workspaces
        { id: 2, index: 1, hidden: false, active: false, successorTabId: 3 },  // managed by external TST/Sidebery
        { id: 3, index: 2, hidden: false, active: false, successorTabId: -1 }
    ];
    const managed = new Map([[1, 10], [2, 999]]);
    const plan = buildProtectionPlan(tabs, {
        isAllTabsMode: true,
        tabWorkspaceMap: { 1: 'ws_1', 2: 'ws_1', 3: 'ws_2' },
        resolveWorkspaceId: id => id,
        managedSuccessors: managed
    });

    assert.equal(plan.mode, 'release');
    assert.deepEqual(plan.releaseIds, [1]);
});

test('createController falls back to tabs.update when moveInSuccession does not persist hidden target', async () => {
    const tabsState = new Map([
        [1, { id: 1, index: 0, hidden: false, active: true, successorTabId: -1, windowId: 1, lastAccessed: 100 }],
        [2, { id: 2, index: 1, hidden: true, active: false, successorTabId: -1, windowId: 1, lastAccessed: 200 }]
    ]);
    const updates = [];
    const fakeBrowser = {
        tabs: {
            TAB_ID_NONE: -1,
            async query() { return Array.from(tabsState.values()); },
            async get(id) { return { ...tabsState.get(id) }; },
            async moveInSuccession() {
                // Intentionally leave tab 1 successorTabId = -1 (simulating dropped hidden successor).
            },
            async update(id, props) {
                updates.push({ id, ...props });
                const prev = tabsState.get(id);
                if (prev) tabsState.set(id, { ...prev, ...props });
            }
        }
    };

    const controller = createController(fakeBrowser, {
        shouldSkip: () => false,
        isAllTabsMode: () => false,
        getTabWorkspaceMap: () => ({ 1: 'ws_1', 2: 'ws_2' }),
        resolveWorkspaceId: id => id
    });

    await controller.syncWindow(1);
    assert.equal(updates.length, 1);
    assert.deepEqual(updates[0], { id: 1, successorTabId: 2 });
    assert.equal(tabsState.get(1).successorTabId, 2);
    assert.equal(controller.wasManagedTarget(2), true);
});
