import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const T = require('../workspace-themes.js');
const bgSource = readFileSync(new URL('../background.js', import.meta.url), 'utf8');

function extractSlice(startMarker, endMarker) {
    const start = bgSource.indexOf(startMarker);
    const end = bgSource.indexOf(endMarker, start);
    assert.ok(start >= 0, `Start marker not found: ${startMarker}`);
    assert.ok(end > start, `End marker not found: ${endMarker}`);
    return bgSource.slice(start, end);
}

test('getContextMenuInkColor resolves contrast for popup, partial themes, and OS fallback', () => {
    assert.equal(
        T.getContextMenuInkColor({ colors: { popup: '#18181b', popup_text: '#f8fafc' } }, false),
        '#f8fafc'
    );
    assert.equal(
        T.getContextMenuInkColor({ colors: { popup: '#ffffff', popup_text: '#111827' } }, true),
        '#111827'
    );
    assert.equal(
        T.getContextMenuInkColor({ colors: { popup: '#1c1b22' } }, false),
        '#fbfbfe'
    );
    assert.equal(
        T.getContextMenuInkColor({ colors: { popup: '#ffffff' } }, true),
        '#15141a'
    );
    assert.equal(
        T.getContextMenuInkColor({ colors: { toolbar: '#1f1e25' } }, false),
        '#fbfbfe'
    );
    assert.equal(
        T.getContextMenuInkColor({ colors: { frame: '#f9f9fb' } }, true),
        '#15141a'
    );
    assert.equal(T.getContextMenuInkColor({}, true), '#fbfbfe');
    assert.equal(T.getContextMenuInkColor(null, false), '#15141a');
});

test('monochrome menu icons tint for dark/light themes, brand logos stay intact, and multi-tab count survives rebuild', async () => {
    const fillColors = [];
    const createdItems = [];
    let currentTheme = { colors: { popup: '#2b2a33', popup_text: '#fbfbfe' } };
    let highlightedTabs = [{ id: 1 }, { id: 2 }, { id: 3 }, { id: 4 }, { id: 5 }, { id: 6 }, { id: 7 }, { id: 8 }];

    class FakeImage {
        set src(value) {
            this.naturalWidth = 64;
            this.naturalHeight = 64;
            this._src = value;
            queueMicrotask(() => { if (typeof this.onload === 'function') this.onload(); });
        }
    }

    const fakeDocument = {
        createElement(tag) {
            assert.equal(tag, 'canvas');
            const canvas = {
                width: 64,
                height: 64,
                _lastFillStyle: null,
                getContext() {
                    return {
                        globalCompositeOperation: 'source-over',
                        set fillStyle(v) {
                            this._fs = v;
                            canvas._lastFillStyle = v;
                        },
                        get fillStyle() { return this._fs; },
                        drawImage() {},
                        fillRect() {
                            if (this.globalCompositeOperation === 'source-in') {
                                fillColors.push(this._fs);
                            }
                        },
                        getImageData() {
                            const data = new Uint8ClampedArray(canvas.width * canvas.height * 4);
                            data[3] = 255;
                            return { data };
                        }
                    };
                },
                toDataURL(mime) {
                    assert.equal(mime, 'image/png');
                    const colorTag = Buffer.from(String(canvas._lastFillStyle || '')).toString('base64');
                    return `data:image/png;base64,${colorTag}_${canvas.width}`;
                }
            };
            return canvas;
        }
    };

    const messages = {
        moveTab: 'Move tab to Workspace',
        moveTabs: 'Move $COUNT$ Tabs to Workspace',
        moveTabGroup: 'Move tab group to workspace',
        openLinkInWorkspace: 'Open link in Workspace'
    };

    const context = vm.createContext({
        Promise,
        Math,
        Map,
        Set,
        Blob,
        URL: { createObjectURL: () => 'blob:mock', revokeObjectURL() {} },
        Image: FakeImage,
        document: fakeDocument,
        WorkspacesThemes: T,
        fetch: async () => ({ ok: true, text: async () => '<svg viewBox="0 0 24 24"><path stroke="currentColor"/></svg>' }),
        getMessage(key, params) {
            let text = messages[key] || key;
            if (params && params[0]) text = text.replace('$COUNT$', String(params[0]));
            return text;
        },
        workspaces: [
            { id: 'ws_main', name: 'Main', icon: 'img:icons/main-64.png' },
            { id: 'ws_work', name: 'Work', icon: 'img:icons/work-64.png' },
            { id: 'ws_ai', name: 'AI', icon: 'img:icons/workspace-picker/tabler/cpu.svg' },
            { id: 'ws_ff', name: 'Firefox', icon: 'img:icons/workspace-picker/logos/firefox.svg' },
            { id: 'ws_game', name: 'Games', icon: '🎮' }
        ],
        lastAppliedThemeSnapshot: null,
        prefersDarkScheme: () => true,
        browser: {
            runtime: { getURL: (rel) => `moz-extension://test/${rel}`, lastError: null },
            theme: { getCurrent: async () => currentTheme },
            tabs: { query: async () => highlightedTabs },
            menus: {
                async removeAll() { createdItems.length = 0; },
                create(opts, cb) {
                    createdItems.push(structuredClone(opts));
                    if (cb) queueMicrotask(cb);
                }
            }
        }
    });

    const menuSlice = extractSlice('let contextMenuQueue = Promise.resolve();', '// Context menu click listener');
    const iconSlice = extractSlice('function isMonochromeWorkspaceIcon(relPath)', 'async function getDynamicSidebarIconImageData');
    vm.runInContext(iconSlice + '\n' + menuSlice, context);

    assert.equal(context.isMonochromeWorkspaceIcon('icons/main-64.png'), true);
    assert.equal(context.isMonochromeWorkspaceIcon('icons/workspace-picker/tabler/cpu.svg'), true);
    assert.equal(context.isMonochromeWorkspaceIcon('icons/workspace-picker/logos/firefox.svg'), false);

    await context.updateContextMenus(true);

    const parent = createdItems.find(i => i.id === 'move-to-workspace');
    assert.equal(parent?.title, 'Move 8 Tabs to Workspace');

    const openLinkParent = createdItems.find(i => i.id === 'open-link-in-workspace');
    assert.equal(openLinkParent?.title, 'Open link in Workspace');
    assert.deepEqual([...(openLinkParent?.contexts || [])], ['link']);

    const mainItem = createdItems.find(i => i.id === 'move-to-ws_main');
    const mainGroupItem = createdItems.find(i => i.id === 'move-group-to-ws_main');
    const openLinkMain = createdItems.find(i => i.id === 'open-link-in-ws_main');
    const openLinkGame = createdItems.find(i => i.id === 'open-link-in-ws_game');
    const aiItem = createdItems.find(i => i.id === 'move-to-ws_ai');
    const ffItem = createdItems.find(i => i.id === 'move-to-ws_ff');
    const gameItem = createdItems.find(i => i.id === 'move-to-ws_game');

    assert.ok(mainItem?.icons?.['16']?.startsWith('data:image/png;base64,'));
    assert.ok(mainItem?.icons?.['32']?.startsWith('data:image/png;base64,'));
    assert.equal(mainGroupItem?.icons?.['16'], mainItem?.icons?.['16']);
    assert.equal(openLinkMain?.icons?.['16'], mainItem?.icons?.['16']);
    assert.deepEqual([...(openLinkMain?.contexts || [])], ['link']);
    assert.equal(openLinkGame?.title, '🎮 Games');
    assert.equal(openLinkGame?.icons, undefined);
    assert.ok(aiItem?.icons?.['16']?.startsWith('data:image/png;base64,'));
    assert.deepEqual({ ...ffItem?.icons }, { '16': 'icons/workspace-picker/logos/firefox.svg' });
    assert.equal(gameItem?.title, '🎮 Games');
    assert.equal(gameItem?.icons, undefined);
    assert.ok(fillColors.includes('#fbfbfe'), 'expected dark-theme light ink tint');

    // Switch to light popup theme -> monochrome menu icons automatically re-tint dark
    fillColors.length = 0;
    currentTheme = { colors: { popup: '#ffffff', popup_text: '#15141a' } };
    highlightedTabs = [{ id: 1 }];
    await context.updateContextMenus();

    assert.ok(fillColors.includes('#15141a'), 'expected light-theme dark ink tint');
    const updatedParent = createdItems.find(i => i.id === 'move-to-workspace');
    assert.equal(updatedParent?.title, 'Move tab to Workspace');
    assert.notEqual(
        createdItems.find(i => i.id === 'move-to-ws_main')?.icons?.['16'],
        mainItem.icons['16']
    );
});
