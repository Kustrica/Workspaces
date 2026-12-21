import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const source = readFileSync(new URL('../sidebar.js', import.meta.url), 'utf8');
const start = source.indexOf('function isBlankTabUrl(url)');
const end = source.indexOf('// Apply current theme (light/dark)', start);
assert.ok(start >= 0 && end > start, 'Expected tab count helpers in sidebar.js');

function createBadge(wsId) {
    const classes = new Set(['ws-tab-count']);
    return {
        wsId,
        textContent: '',
        classList: {
            add: (...names) => names.forEach(n => classes.add(n)),
            remove: (...names) => names.forEach(n => classes.delete(n)),
            contains: (name) => classes.has(name),
        },
    };
}

function createHarness({ workspaces = [], tabWorkspaceMap = {}, tabs = [] } = {}) {
    const badges = new Map(workspaces.map(ws => [ws.id, createBadge(ws.id)]));
    const items = workspaces.map(ws => ({
        dataset: { id: ws.id },
        querySelector: (selector) => (selector === '.ws-tab-count' ? badges.get(ws.id) || null : null),
    }));

    const context = vm.createContext({
        Number,
        String,
        Promise,
        console,
        areActionsVisible: 'counts',
        activeWsId: workspaces[0]?.id || null,
        workspaces,
        document: {
            querySelectorAll: (selector) => (selector === '.workspace-item' ? items : []),
        },
        browser: {
            storage: {
                local: {
                    async get() {
                        return { tabWorkspaceMap };
                    },
                },
            },
            tabs: {
                async query() {
                    return tabs;
                },
            },
        },
    });
    vm.runInContext(source.slice(start, end), context);
    return { context, badges };
}

test('isBlankTabUrl identifies blank and internal start pages', () => {
    const { context } = createHarness();
    for (const url of ['', null, undefined, 'about:newtab', 'about:home', 'about:blank', 'chrome://newtab/', 'edge://newtab/', 'chrome://startpage/', 'opera://startpage/']) {
        assert.equal(context.isBlankTabUrl(url), true, `Expected blank URL: ${url}`);
    }
    for (const url of ['https://example.com', 'moz-extension://id/options.html', 'about:config']) {
        assert.equal(context.isBlankTabUrl(url), false, `Expected non-blank URL: ${url}`);
    }
});

test('applyTabCountBadge hides badge for count <= 0 and displays positive counts', () => {
    const { context } = createHarness();
    const badge = createBadge('ws_1');

    context.applyTabCountBadge(badge, 3);
    assert.equal(badge.textContent, '3');
    assert.equal(badge.classList.contains('is-empty'), false);

    context.applyTabCountBadge(badge, 0);
    assert.equal(badge.textContent, '');
    assert.equal(badge.classList.contains('is-empty'), true);
});

test('updateTabCounts hides badges when a workspace has 0 tabs or only blank tabs, while counting loading and real tabs', async () => {
    const workspaces = [
        { id: 'ws_empty' },
        { id: 'ws_one_blank' },
        { id: 'ws_two_blanks' },
        { id: 'ws_mixed' },
        { id: 'ws_pending' },
    ];
    const tabWorkspaceMap = {
        1: 'ws_one_blank',
        2: 'ws_two_blanks',
        3: 'ws_two_blanks',
        4: 'ws_mixed',
        5: 'ws_mixed',
        6: 'ws_pending',
    };
    const tabs = [
        { id: 1, url: 'about:newtab' },
        { id: 2, url: 'about:home' },
        { id: 3, url: 'about:blank' },
        { id: 4, url: 'about:newtab' },
        { id: 5, url: 'https://developer.mozilla.org/' },
        { id: 6, url: 'about:blank', pendingUrl: 'https://example.com/' },
    ];
    const { context, badges } = createHarness({ workspaces, tabWorkspaceMap, tabs });
    await context.updateTabCounts();

    for (const emptyId of ['ws_empty', 'ws_one_blank', 'ws_two_blanks']) {
        const badge = badges.get(emptyId);
        assert.equal(badge.textContent, '', `${emptyId} badge text should be empty`);
        assert.equal(badge.classList.contains('is-empty'), true, `${emptyId} badge should have .is-empty`);
    }

    assert.equal(badges.get('ws_mixed').textContent, '1');
    assert.equal(badges.get('ws_mixed').classList.contains('is-empty'), false);

    assert.equal(badges.get('ws_pending').textContent, '1');
    assert.equal(badges.get('ws_pending').classList.contains('is-empty'), false);
});
