import test from 'node:test';
import assert from 'node:assert/strict';
import sessionJournalModule from '../session-journal.js';

const { create, createMemoryBackend, buildRecoveryOffer } = sessionJournalModule;

test('journal writes window closure cleanly with isWindowClosing=true without wiping tabs', async () => {
    let clock = 1000;
    const backend = createMemoryBackend();
    const journal = create({
        backend,
        now: () => clock
    });

    await journal.upsertWindow({ windowUuid: 'win-1', browserWindowId: 10, activeWorkspaceId: 'ws_1', state: 'open' });
    await journal.upsertTab({ tabUuid: 'tab-1', windowUuid: 'win-1', browserTabId: 101, workspaceId: 'ws_1', url: 'https://example.com', title: 'Example', index: 0 });
    await journal.upsertTab({ tabUuid: 'tab-2', windowUuid: 'win-1', browserTabId: 102, workspaceId: 'ws_2', url: 'https://mozilla.org', title: 'Mozilla', index: 1 });

    clock = 2000;
    await journal.recordTabClosed({ tabUuid: 'tab-1', windowUuid: 'win-1', isWindowClosing: true });
    await journal.recordWindowClosed('win-1');

    const storedTabs = await backend.getAllTabs();
    assert.equal(storedTabs.length, 2);

    const offer = await journal.reconcileStartup({
        liveWindowUuids: new Set(['win-live']),
        liveTabUuids: new Set(['live-other']),
        liveTabs: [{ url: 'about:newtab' }],
        recentlyClosed: [{
            window: {
                sessionId: 'sess-win-1',
                tabs: [{ url: 'https://example.com' }, { url: 'https://mozilla.org' }]
            }
        }],
        workspaces: [{ id: 'ws_1' }, { id: 'ws_2' }]
    });

    assert.ok(offer);
    assert.deepEqual(offer.windowUuids, ['win-1']);
    assert.equal(offer.totalTabs, 2);
    assert.equal(offer.workspaceCount, 2);
    assert.equal(offer.sessionId, 'sess-win-1');
});

test('startup reconciliation skips live tabUUIDs, manually closed tabs, and already-open URLs (zero duplicates)', async () => {
    let clock = 5000;
    const backend = createMemoryBackend();
    const journal = create({ backend, now: () => clock });

    await journal.upsertWindow({ windowUuid: 'win-closed', browserWindowId: 1, activeWorkspaceId: 'ws_1', state: 'open' });
    await journal.upsertTab({ tabUuid: 't-closed', windowUuid: 'win-closed', workspaceId: 'ws_1', url: 'https://closed-on-purpose.example' });
    await journal.upsertTab({ tabUuid: 't-already-live-uuid', windowUuid: 'win-closed', workspaceId: 'ws_1', url: 'https://uuid-alive.example' });
    await journal.upsertTab({ tabUuid: 't-already-live-url', windowUuid: 'win-closed', workspaceId: 'ws_1', url: 'https://url-alive.example' });

    await journal.recordTabClosed({ tabUuid: 't-closed', windowUuid: 'win-closed', isWindowClosing: false });
    await journal.recordWindowClosed('win-closed');

    // Only UUID or URL matching live tabs remain -> must produce null (no duplicate restore banner).
    const offer = await journal.reconcileStartup({
        liveWindowUuids: new Set(['win-2']),
        liveTabUuids: new Set(['t-already-live-uuid']),
        liveTabs: [{ url: 'https://url-alive.example' }],
        recentlyClosed: [],
        workspaces: [{ id: 'ws_1' }]
    });

    assert.equal(offer, null);
});

test('dismissWindows permanently hides offered closed window from future startup banners', async () => {
    const backend = createMemoryBackend();
    const journal = create({ backend, now: () => 10000 });

    await journal.upsertWindow({ windowUuid: 'win-x', state: 'open' });
    await journal.upsertTab({ tabUuid: 't-x', windowUuid: 'win-x', workspaceId: 'ws_1', url: 'https://lost-tab.example' });
    await journal.recordWindowClosed('win-x');

    const beforeDismiss = await journal.reconcileStartup({
        liveWindowUuids: new Set(),
        liveTabUuids: new Set(),
        liveTabs: [],
        workspaces: [{ id: 'ws_1' }]
    });
    assert.equal(beforeDismiss?.totalTabs, 1);

    await journal.dismissWindows(['win-x']);

    const afterDismiss = await journal.reconcileStartup({
        liveWindowUuids: new Set(),
        liveTabUuids: new Set(),
        liveTabs: [],
        workspaces: [{ id: 'ws_1' }]
    });
    assert.equal(afterDismiss, null);
});

test('buildRecoveryOffer ignores incognito and blank tabs', () => {
    const offer = buildRecoveryOffer({
        storedWindows: [
            { windowUuid: 'incog', incognito: true, updatedAt: 1000 },
            { windowUuid: 'blanks', incognito: false, updatedAt: 1000 }
        ],
        storedTabs: [
            { tabUuid: 't1', windowUuid: 'incog', workspaceId: 'ws_1', url: 'https://secret.example', state: 'open' },
            { tabUuid: 't2', windowUuid: 'blanks', workspaceId: 'ws_1', url: 'about:newtab', state: 'open' }
        ],
        workspaces: [{ id: 'ws_1' }],
        now: 2000
    });
    assert.equal(offer, null);
});
