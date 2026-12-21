import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const T = require('../workspace-themes.js');

const syncCtx = vm.createContext({ console, TextEncoder, TextDecoder, URL, Uint8Array, btoa, atob });
syncCtx.window = syncCtx;
vm.runInContext(readFileSync(new URL('../sync.js', import.meta.url), 'utf8'), syncCtx);
const S = syncCtx.WorkspacesSync;

function checkPaletteContrast(colors, label) {
    const pairs = [
        ['tab_text', 'tab_selected'],
        ['tab_background_text', 'frame'],
        ['toolbar_text', 'toolbar'],
        ['toolbar_field_text', 'toolbar_field'],
        ['toolbar_field_text_focus', 'toolbar_field_focus'],
        ['sidebar_text', 'sidebar'],
        ['popup_text', 'popup'],
        ['popup_highlight_text', 'popup_highlight']
    ];
    for (const [fgKey, bgKey] of pairs) {
        const fg = colors[fgKey];
        const bg = colors[bgKey];
        const ratio = contrast(fg, bg);
        assert.ok(ratio >= 4.5, `${label}: ${fgKey} (${fg}) on ${bgKey} (${bg}) contrast ${ratio.toFixed(2)} < 4.5`);
    }
}

function lum(hex) {
    const c = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255)
        .map(v => (v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)));
    return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}
function contrast(a, b) {
    const la = lum(a), lb = lum(b);
    return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

// 1. Presets catalog & contrast
const fx = T.getPresets('firefox');
const cl = T.getPresets('classic');
assert.equal(fx.length, 8, 'expected 8 Firefox themes');
assert.equal(cl.length, 10, 'expected 10 Classic themes');

for (const preset of T.PRESETS) {
    checkPaletteContrast(preset.dark.colors, `${preset.id} dark`);
    checkPaletteContrast(preset.light.colors, `${preset.id} light`);
}
console.log('ok all 18 presets pass >= 4.5:1 text contrast in dark and light');

// 2. Custom color palette contrast across extremes
for (const hex of ['#000000', '#ffffff', '#ff0000', '#ffff00', '#00ff88', '#3b82f6', '#7a1932']) {
    for (const isDark of [true, false]) {
        const built = T.buildCustomPalette(hex, isDark);
        checkPaletteContrast(built.colors, `custom ${hex} ${isDark ? 'dark' : 'light'}`);
    }
}
console.log('ok custom palette builder maintains >= 4.5:1 contrast across extremes');

// 3. Normalization & defaults
assert.equal(T.DEFAULT_TOOLBAR_ICON_MODE, 'workspace');
assert.deepEqual(T.DEFAULT_THEME_PARTS, { frame: true, tabs: true, toolbar: true, urlbar: true, sidebar: true, popup: true });
assert.equal(T.normalizeWorkspaceTheme(null), null);
assert.equal(T.normalizeWorkspaceTheme({ id: 'nonexistent' }), null);
assert.equal(T.normalizeWorkspaceTheme({ id: 'custom', color: 'bad' }), null);
assert.deepEqual(T.normalizeWorkspaceTheme({ id: 'custom', mode: 'bad', color: ' #3B82F6 ' }), {
    id: 'custom', mode: 'auto', color: '#3b82f6'
});
assert.deepEqual(T.normalizeThemeParts({ frame: false }), {
    frame: false, tabs: false, toolbar: true, urlbar: true, sidebar: true, popup: true
});
assert.deepEqual(T.normalizeThemeParts({ frame: true, tabs: false }), {
    frame: true, tabs: false, toolbar: true, urlbar: true, sidebar: true, popup: true
});
console.log('ok theme and parts normalization handles edge cases');

// 4. Selective parts + static base theme & native dark/light baseline preservation
const staticBase = {
    images: { theme_frame: 'bg.png' },
    colors: { frame: '#112233', toolbar: '#223344', icons: '#eeeeee' }
};
const partial = T.buildFirefoxTheme(
    { id: 'classic_blue', mode: 'dark' },
    { frame: false, tabs: false, toolbar: true, urlbar: false, sidebar: false, popup: false },
    staticBase,
    true
);
assert.equal(partial.images.theme_frame, 'bg.png', 'base frame image preserved when frame=false');
assert.equal(partial.colors.frame, '#112233', 'base frame color preserved when frame=false');
assert.notEqual(partial.colors.toolbar, '#223344', 'toolbar updated when toolbar=true');

const tabsOnly = T.buildFirefoxTheme(
    { id: 'fx_flame', mode: 'dark' },
    { frame: false, tabs: true, toolbar: false, urlbar: false, sidebar: false, popup: false },
    null,
    true
);
assert.equal(tabsOnly.colors.frame, '#1c1b22', 'unchecked frame stays native dark Proton #1c1b22');
assert.equal(tabsOnly.colors.toolbar, '#2b2a33', 'unchecked toolbar stays native dark Proton #2b2a33');
assert.equal(tabsOnly.colors.sidebar, '#1c1b22', 'unchecked sidebar stays native dark Proton #1c1b22');
assert.equal(tabsOnly.colors.popup, '#2b2a33', 'unchecked popup stays native dark Proton #2b2a33');
assert.equal(tabsOnly.properties.color_scheme, 'dark', 'partial theme preserves dark color_scheme on dark base');
assert.equal(tabsOnly.properties.content_color_scheme, 'dark', 'partial theme preserves dark content_color_scheme');
assert.notEqual(tabsOnly.colors.tab_selected, '#42414d', 'active tab updated independently when tabs=true');

const frameOnlyLightOnDark = T.buildFirefoxTheme(
    { id: 'fx_flame', mode: 'light' },
    { frame: true, tabs: false, toolbar: false, urlbar: false, sidebar: false, popup: false },
    null,
    true
);
assert.equal(frameOnlyLightOnDark.colors.sidebar, '#1c1b22', 'unchecked sidebar stays #1c1b22 when only frame is light');
assert.equal(frameOnlyLightOnDark.colors.toolbar, '#2b2a33', 'unchecked toolbar stays #2b2a33 when only frame is light');
assert.equal(frameOnlyLightOnDark.properties.color_scheme, 'dark', 'partial light frame preserves dark color_scheme');
assert.equal(frameOnlyLightOnDark.properties.content_color_scheme, 'dark', 'partial light frame preserves dark content_color_scheme');

const toolbarOnlyLightOnDark = T.buildFirefoxTheme(
    { id: 'fx_sun', mode: 'light' },
    { frame: false, tabs: false, toolbar: true, urlbar: false, sidebar: false, popup: false },
    null,
    true
);
assert.equal(toolbarOnlyLightOnDark.colors.frame, '#1c1b22', 'unchecked frame stays #1c1b22 when only toolbar is light');
assert.equal(toolbarOnlyLightOnDark.colors.sidebar, '#1c1b22', 'unchecked sidebar stays #1c1b22 when only toolbar is light');
assert.equal(toolbarOnlyLightOnDark.properties.color_scheme, 'dark', 'partial light toolbar preserves dark color_scheme');
assert.equal(toolbarOnlyLightOnDark.properties.content_color_scheme, 'dark', 'partial light toolbar preserves dark content_color_scheme');

const sidebarOnlyLightOnDarkBase = T.buildFirefoxTheme(
    { id: 'fx_sun', mode: 'light' },
    { frame: false, tabs: false, toolbar: false, urlbar: false, sidebar: true, popup: false },
    null,
    true
);
assert.equal(sidebarOnlyLightOnDarkBase.colors.frame, '#1c1b22', 'frame stays dark when only sidebar is colored');
assert.equal(sidebarOnlyLightOnDarkBase.colors.toolbar, '#2b2a33', 'toolbar stays dark when only sidebar is colored');
assert.equal(sidebarOnlyLightOnDarkBase.properties.color_scheme, 'dark', 'chrome color_scheme stays dark when only sidebar is light');
assert.equal(sidebarOnlyLightOnDarkBase.colors.sidebar, T.getPresetById('fx_sun').light.colors.sidebar, 'sidebar adopts Sun light background');

const lightBaseline = T.buildFirefoxTheme(
    { id: 'classic_blue', mode: 'dark' },
    { frame: false, tabs: false, toolbar: false, urlbar: false, sidebar: true, popup: false },
    null,
    false
);
assert.equal(lightBaseline.colors.frame, '#f0f0f4', 'unchecked frame stays native light Proton when device is light');
assert.equal(lightBaseline.colors.toolbar, '#f9f9fb', 'unchecked toolbar stays native light Proton when device is light');

const sidebarSurface = T.getSidebarSurfaceColors({ id: 'fx_sun', mode: 'light' }, true);
assert.ok(contrast(sidebarSurface.text, sidebarSurface.bg) >= 4.5, 'sidebar surface maintains >= 4.5:1 text contrast');

const withFrame = T.buildFirefoxTheme(
    { id: 'classic_blue', mode: 'dark' },
    { frame: true, tabs: false, toolbar: true, urlbar: false, sidebar: false, popup: false },
    staticBase,
    true
);
assert.equal(withFrame.images, undefined, 'base frame image stripped when frame=true');
assert.notEqual(withFrame.colors.frame, '#112233', 'frame updated when frame=true');
assert.equal(withFrame.colors.tab_selected, '#42414d', 'tabs stay default dark when tabs=false even if frame=true');

assert.equal(
    T.buildFirefoxTheme(
        { id: 'classic_blue', mode: 'dark' },
        { frame: false, tabs: false, toolbar: false, urlbar: false, sidebar: false, popup: false },
        staticBase,
        true
    ),
    null,
    'returns null when all regions disabled'
);
assert.equal(T.getToolbarInkColor({ colors: { icons: '#123456' } }, true), '#123456');
assert.equal(T.getToolbarInkColor({}, true), '#fbfbfe');
assert.equal(T.getToolbarInkColor({}, false), '#15141a');

assert.equal(
    T.resolveEffectiveSidebarTheme({ id: 'classic_blue', mode: 'dark' }, T.ACCENT_ONLY_THEME_PARTS),
    null,
    'sidebar stays unaffected when sidebar region is unchecked'
);
assert.deepEqual(
    T.resolveEffectiveSidebarTheme({ id: 'classic_blue', mode: 'dark' }, T.DEFAULT_THEME_PARTS),
    { id: 'classic_blue', mode: 'dark' },
    'sidebar uses active workspace theme when sidebar region is checked'
);
console.log('ok selective coloring preserves static base theme and ink calculation');

// 5. Sync roundtrip for workspace themes & appearance settings
assert.ok(S.SYNCED_SETTING_KEYS.includes('toolbarIconMode'));
assert.ok(S.SYNCED_SETTING_KEYS.includes('workspaceThemeParts'));
assert.ok(!S.SYNCED_SETTING_KEYS.includes('baseWorkspaceTheme'));

const wsA = [
    { id: 'ws_1', name: 'Work', icon: 'img:icons/work-64.png', theme: { id: 'classic_blue', mode: 'dark' } },
    { id: 'ws_2', name: 'Art', icon: '🎨', theme: { color: '#FF5500', id: 'custom', mode: 'light' } }
];
const wsB = [
    { id: 'ws_1', name: 'Work', icon: 'img:icons/work-64.png', theme: { id: 'fx_flame', mode: 'auto' } },
    { id: 'ws_2', name: 'Art', icon: '🎨' }
];
const docA = S.buildSyncDoc(wsA, { ws_1: [], ws_2: [] }, {
    theme: 'dark',
    toolbarIconMode: 'workspace',
    workspaceThemeParts: { frame: true, tabs: false, toolbar: true, urlbar: false, sidebar: true, popup: true }
}, 'devA', { revs: { ws_1: { r: 2, m: 200 }, ws_2: { r: 1, m: 100 } } });

const docA2 = S.buildSyncDoc([
    { id: 'ws_1', name: 'Work', icon: 'img:icons/work-64.png', theme: { mode: 'dark', id: 'classic_blue' } },
    { id: 'ws_2', name: 'Art', icon: '🎨', theme: { mode: 'light', color: '#ff5500', id: 'custom' } }
], { ws_1: [], ws_2: [] }, {}, 'devA');
assert.equal(S.dataFingerprint(docA), S.dataFingerprint(docA2), 'theme key order does not alter fingerprint');

const docB = S.buildSyncDoc(wsB, { ws_1: [], ws_2: [] }, {}, 'devB', { revs: { ws_1: { r: 5, m: 500 }, ws_2: { r: 1, m: 100 } } });
assert.notEqual(S.dataFingerprint(docA), S.dataFingerprint(docB), 'theme difference changes fingerprint');

const merged = S.mergeDocs(docA, docB);
assert.deepEqual(structuredClone(merged.ws.find(w => w.i === 'ws_1').th), { id: 'fx_flame', mode: 'auto' }, 'higher revision theme wins');

const diff = S.docDiff(docA, docB);
assert.equal(diff.changed, true);
assert.equal(diff.workspacesUpsert.find(u => u.id === 'ws_1').theme.id, 'fx_flame');
assert.equal(diff.workspacesUpsert.find(u => u.id === 'ws_2').theme, null);

const restored = S.docToRestoreData(docA);
assert.deepEqual(structuredClone(restored.workspaces[1].theme), { id: 'custom', mode: 'light', color: '#ff5500' });
console.log('ok sync roundtrip handles workspace themes and appearance settings');

// 6. Shared region diagram palette helper
const diagDefaultDark = T.getRegionDiagramPalettes(null, null, true);
assert.equal(diagDefaultDark.offSet.frame.bg, '#1c1b22', 'native dark frame fallback when baseTheme is null');
assert.equal(diagDefaultDark.onSet.frame.bg, T.getPresetById('classic_blue').dark.colors.frame, 'default onSet falls back to classic_blue dark');

const diagDefaultLight = T.getRegionDiagramPalettes(null, null, false);
assert.equal(diagDefaultLight.offSet.frame.bg, '#f0f0f4', 'native light frame fallback when baseTheme is null');
assert.equal(diagDefaultLight.onSet.frame.bg, T.getPresetById('classic_blue').light.colors.frame, 'default onSet falls back to classic_blue light');

const diagFlameWithBase = T.getRegionDiagramPalettes({ id: 'fx_flame', mode: 'dark' }, staticBase, true);
assert.equal(diagFlameWithBase.onSet.tabs.bg, T.getPresetById('fx_flame').dark.colors.tab_selected, 'preset tabs color reflected in onSet');
assert.equal(diagFlameWithBase.offSet.frame.bg, '#112233', 'custom baseTheme frame preserved in offSet');
assert.equal(diagFlameWithBase.offSet.toolbar.bg, '#223344', 'custom baseTheme toolbar preserved in offSet');
console.log('ok getRegionDiagramPalettes resolves onSet/offSet for default, preset, and custom base themes');

// 7. Restoring active Firefox theme & stripping foreign moz-extension:// images
const foreignBase = {
    colors: { frame: '#2a2a32', toolbar: '#383842', tab_background_text: '#ffffff' },
    images: {
        headerURL: 'moz-extension://abc/header.png',
        theme_frame: 'moz-extension://abc/frame.png',
        additional_backgrounds: ['moz-extension://abc/bg.svg', 'data:image/png;base64,AAAA']
    },
    properties: {
        additional_backgrounds_alignment: ['right top'],
        additional_backgrounds_tiling: ['no-repeat']
    }
};
const partialOnForeign = T.buildFirefoxTheme(
    { id: 'classic_blue', mode: 'dark' },
    { frame: false, tabs: true, toolbar: false, urlbar: false, sidebar: false, popup: false },
    foreignBase,
    true
);
assert.equal(partialOnForeign.images.headerURL, undefined, 'foreign headerURL stripped');
assert.equal(partialOnForeign.images.theme_frame, undefined, 'foreign theme_frame stripped');
assert.deepEqual(partialOnForeign.images.additional_backgrounds, ['data:image/png;base64,AAAA'], 'only data: images survive');

const foreignNoData = {
    colors: { frame: '#ffc999', toolbar: '#ffffff', accentcolor: '#000', textcolor: '#111' },
    images: { additional_backgrounds: ['moz-extension://abc/bg.svg'], headerURL: 'moz-extension://abc/h.png' },
    properties: { additional_backgrounds_alignment: ['left top'], additional_backgrounds_tiling: ['no-repeat'] }
};
const partialNoData = T.buildFirefoxTheme(
    { id: 'classic_blue', mode: 'dark' },
    { frame: false, tabs: true, toolbar: false, urlbar: false, sidebar: false, popup: false },
    foreignNoData,
    false
);
assert.equal(partialNoData.images, undefined, 'empty images object dropped cleanly');
assert.equal(partialNoData.properties.additional_backgrounds_alignment, undefined, 'dangling background alignment stripped without images');

assert.equal(T.buildRestorableBaseTheme(null, true), null, 'null baseTheme falls back to theme.reset');
assert.equal(T.buildRestorableBaseTheme({ colors: { frame: null } }, true), null, 'empty baseTheme falls back to theme.reset');
const restoredBase = T.buildRestorableBaseTheme(foreignNoData, true);
assert.equal(restoredBase.colors.frame, '#ffc999', 'restored base preserves active theme frame');
assert.equal(restoredBase.colors.accentcolor, undefined, 'deprecated accentcolor stripped');
assert.equal(restoredBase.images, undefined, 'foreign image URLs stripped from restored base');
assert.equal(restoredBase.properties.color_scheme, 'light', 'restored base preserves detected light scheme');
console.log('ok buildRestorableBaseTheme and partial overlays strip foreign images and preserve user theme');
