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
assert.equal(tabsOnly.properties.content_color_scheme, 'system', 'content_color_scheme stays system so websites keep OS scheme');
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
assert.equal(frameOnlyLightOnDark.properties.content_color_scheme, 'system', 'partial light frame keeps content_color_scheme=system');

const toolbarOnlyLightOnDark = T.buildFirefoxTheme(
    { id: 'fx_sun', mode: 'light' },
    { frame: false, tabs: false, toolbar: true, urlbar: false, sidebar: false, popup: false },
    null,
    true
);
assert.equal(toolbarOnlyLightOnDark.colors.frame, '#1c1b22', 'unchecked frame stays #1c1b22 when only toolbar is light');
assert.equal(toolbarOnlyLightOnDark.colors.sidebar, '#1c1b22', 'unchecked sidebar stays #1c1b22 when only toolbar is light');
assert.equal(toolbarOnlyLightOnDark.properties.color_scheme, 'dark', 'partial light toolbar preserves dark color_scheme');
assert.equal(toolbarOnlyLightOnDark.properties.content_color_scheme, 'system', 'partial light toolbar keeps content_color_scheme=system');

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
assert.equal(withFrame.colors.tab_selected, staticBase.colors.toolbar, 'unspecified tab color inherits the original toolbar before applying the overlay');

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
assert.equal(diagDefaultDark.onSet.frame.bg, diagDefaultDark.offSet.frame.bg, 'no workspace theme shows the actual dark base');

const diagDefaultLight = T.getRegionDiagramPalettes(null, null, false);
assert.equal(diagDefaultLight.offSet.frame.bg, '#f0f0f4', 'native light frame fallback when baseTheme is null');
assert.equal(diagDefaultLight.onSet.frame.bg, diagDefaultLight.offSet.frame.bg, 'no workspace theme shows the actual light base');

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

// 8. Color format parsing (hsl, hsla, space-separated rgb, named gray) + partial region & reset regressions
assert.deepEqual(T.parseAnyColorToRgb('hsla(240, 1%, 20%, 1)'), { r: 50, g: 50, b: 52 });
assert.deepEqual(T.parseAnyColorToRgb('rgb(42 28 18 / 1)'), { r: 42, g: 28, b: 18 });
assert.deepEqual(T.parseAnyColorToRgb('gray'), { r: 128, g: 128, b: 128 });
assert.equal(T.parseAnyColorToRgb('transparent'), null);
assert.equal(T.parseAnyColorToRgb('rgba(0, 0, 0, 0)'), null);

// Firefox Dark / gray hsla base theme on a Light OS (prefersDark=false) must stay dark
const firefoxGrayHsla = {
    colors: {
        frame: 'hsl(240, 5%, 14%)',
        toolbar: 'hsla(240, 1%, 20%, 1)',
        toolbar_text: 'rgb(251, 251, 254)',
        toolbar_field: 'rgb(28, 27, 34)',
        toolbar_field_text: '#fbfbfe'
    }
};
assert.equal(T.detectThemeIsDark(firefoxGrayHsla, false), true, 'hsla dark/gray theme detected as dark even on light OS');

// Reproduces the exact screenshot bug: fx_glow with urlbar=false on a gray theme missing toolbar_field_focus
const glowWithoutUrlbar = T.buildFirefoxTheme(
    { id: 'fx_glow', mode: 'dark' },
    { frame: true, tabs: true, toolbar: true, urlbar: false, sidebar: true, popup: true },
    firefoxGrayHsla,
    false
);
assert.equal(glowWithoutUrlbar.colors.toolbar_field, 'rgb(28, 27, 34)', 'unchecked urlbar preserves base toolbar_field');
assert.equal(glowWithoutUrlbar.colors.toolbar_field_focus, 'rgb(28, 27, 34)', 'unchecked urlbar inherits dark toolbar_field for focus popup instead of white #ffffff');
assert.equal(glowWithoutUrlbar.properties.color_scheme, 'dark', 'partial theme preserves dark color_scheme on gray/dark base');
assert.ok(contrast('#fbfbfe', '#1c1b22') >= 4.5);

// Classic blue custom base theme + fx_sun tabs-only overlay
const classicBlueBase = {
    colors: {
        frame: '#1a2f4b',
        toolbar: '#243f63',
        toolbar_text: '#f5f8ff',
        toolbar_field: '#14263d',
        toolbar_field_text: '#f5f8ff'
    }
};
const sunTabsOnly = T.buildFirefoxTheme(
    { id: 'fx_sun', mode: 'auto' },
    { frame: false, tabs: true, toolbar: false, urlbar: false, sidebar: false, popup: false },
    classicBlueBase,
    false
);
assert.equal(sunTabsOnly.colors.frame, '#1a2f4b', 'tabs-only preserves custom blue frame');
assert.equal(sunTabsOnly.colors.toolbar, '#243f63', 'tabs-only preserves custom blue toolbar');
assert.equal(sunTabsOnly.colors.toolbar_field_focus, '#14263d', 'tabs-only inherits custom blue urlbar focus');
assert.equal(sunTabsOnly.colors.popup, '#243f63', 'tabs-only inherits custom blue popup from toolbar');

// Contrast safety pass fixes unreadable fg/bg if base has light bg with light text
const badContrastBase = {
    colors: {
        frame: '#e5e5ea',
        toolbar: '#f2f2f7',
        toolbar_text: '#15141a',
        toolbar_field: '#ffffff',
        toolbar_field_text: '#ffffff'
    }
};
const safeLightPartial = T.buildFirefoxTheme(
    { id: 'classic_blue', mode: 'light' },
    { frame: true, tabs: false, toolbar: false, urlbar: false, sidebar: false, popup: false },
    badContrastBase,
    false
);
assert.equal(safeLightPartial.colors.toolbar_field_text, '#15141a', 'contrast safety fixes white-on-white field text');

// Verify background.js themeObjectsMatch + browser.theme.reset on disable
const bgSource = readFileSync(new URL('../background.js', import.meta.url), 'utf8');
const startBg = bgSource.indexOf('function normalizeThemeColorString(');
const endBg = bgSource.indexOf('\nfunction applyActiveWorkspaceTheme(', startBg);
assert.ok(startBg >= 0 && endBg > startBg);

let currentBrowserTheme = structuredClone(firefoxGrayHsla);
const themeCalls = [];
const storageWrites = [];
const bgCtx = vm.createContext({
    Promise, Set, Map, Date, setTimeout,
    WorkspacesThemes: T,
    isAllTabsMode: false,
    currentWorkspaceId: 'ws_1',
    userBaseFirefoxTheme: null,
    hasCapturedBaseTheme: false,
    lastAppliedThemeSnapshot: null,
    devicePrefersDark: false,
    hasStoredDeviceScheme: false,
    themeApplyQueue: Promise.resolve(),
    appliedThemeWindows: new Set(),
    workspaceThemeParts: { frame: true, tabs: true, toolbar: true, urlbar: false, sidebar: true, popup: true },
    readRawMediaPrefersDark: () => false,
    prefersDarkScheme: () => bgCtx.devicePrefersDark,
    browser: {
        storage: { local: { async set(v) { storageWrites.push(v); } } },
        theme: {
            async getCurrent() { return structuredClone(currentBrowserTheme); },
            async update(winId, theme) {
                themeCalls.push(['update', winId, theme]);
                currentBrowserTheme = structuredClone(theme);
            },
            async reset(winId) {
                themeCalls.push(['reset', winId]);
                currentBrowserTheme = structuredClone(firefoxGrayHsla);
            }
        }
    }
});
vm.runInContext(bgSource.slice(startBg, endBg), bgCtx);

// Test RGB-aware match (#2a1c12 vs Firefox's normalized rgb(42, 28, 18))
assert.equal(
    bgCtx.themeObjectsMatch({ colors: { frame: 'rgb(42, 28, 18)' } }, { colors: { frame: '#2a1c12' } }),
    true,
    'themeObjectsMatch compares parsed RGB values'
);

await bgCtx.captureBaseFirefoxThemeIfNeeded();
assert.equal(bgCtx.devicePrefersDark, true, 'captured hsla gray theme sets devicePrefersDark=true');
await bgCtx.applyWorkspaceThemeForWindow(1, { id: 'ws_1', theme: { id: 'fx_glow', mode: 'dark' } });
assert.equal(themeCalls.at(-1)[0], 'update');
assert.equal(currentBrowserTheme.colors.toolbar_field_focus, 'rgb(28, 27, 34)', 'applied partial theme keeps gray urlbar focus');

// Firefox reset would paint Default while getCurrent still reports gray (bug 1415267).
await bgCtx.applyWorkspaceThemeForWindow(1, { id: 'ws_1', theme: null });
assert.equal(themeCalls.at(-1)[0], 'update', 'disabling must repaint the installed theme');
assert.equal(themeCalls.at(-1)[1], 1);
assert.equal(currentBrowserTheme.colors.toolbar, 'hsla(240, 1%, 20%, 1)', 'original gray Firefox theme restored cleanly');

// Firefox returns the light RGB arrays even when Proton 1.1 paints its dark variant.
const protonLight = {
    frame: [234, 234, 237], frame_inactive: [240, 240, 244],
    toolbar: [249, 249, 251], toolbar_text: [21, 20, 26], icons: [91, 91, 102],
    toolbar_top_separator: [0, 0, 0, 0], toolbar_bottom_separator: [21, 20, 26, 0.1],
    tab_selected: [255, 255, 255], tab_text: [21, 20, 26],
    tab_background_text: [21, 20, 26], tab_line: [183, 182, 186],
    toolbar_field: [0, 0, 0, 0.05], toolbar_field_text: [21, 20, 26],
    toolbar_field_border: [0, 0, 0, 0], toolbar_field_focus: [255, 255, 255],
    popup: [255, 255, 255], popup_text: [21, 20, 26], popup_border: [240, 240, 244],
    popup_highlight: [224, 224, 230], popup_highlight_text: [21, 20, 26],
    sidebar: [255, 255, 255], sidebar_text: [21, 20, 26], sidebar_border: [21, 20, 26, 0.1],
    ntp_background: [249, 249, 251], ntp_text: [21, 20, 26]
};
assert.equal(await bgCtx.readThemeVariants({ colors: { ...protonLight, toolbar_field: [0, 0, 0, 0.2] } }), null);
assert.equal(await bgCtx.readThemeVariants({ colors: protonLight, properties: { color_scheme: 'light' } }), null);
const red = { id: 'classic_red', mode: 'auto' };
bgCtx.workspaceThemeParts = { ...T.ACCENT_ONLY_THEME_PARTS, urlbar: false };
for (const dark of [true, false]) {
    currentBrowserTheme = { colors: { ...protonLight, accentcolor: null }, images: null, properties: null };
    bgCtx.hasCapturedBaseTheme = false;
    bgCtx.readRawMediaPrefersDark = () => dark;
    await bgCtx.captureBaseFirefoxThemeIfNeeded();
    assert.equal(bgCtx.devicePrefersDark, dark);
    const diagram = T.getRegionDiagramPalettes(red, bgCtx.userBaseFirefoxTheme, dark);
    assert.equal(diagram.offSet.frame.bg, dark ? 'rgba(28, 27, 34, 1)' : 'rgba(234, 234, 237, 1)');
    assert.equal(diagram.offSet.urlbar.bg, dark ? 'rgba(0, 0, 0, 0.3)' : 'rgba(0, 0, 0, 0.05)');
    await bgCtx.applyWorkspaceThemeForWindow(1, { id: 'ws_1', theme: red });
    assert.deepEqual(currentBrowserTheme.colors.toolbar, dark ? [43, 42, 51] : protonLight.toolbar);
    assert.equal(currentBrowserTheme.colors.tab_selected, T.getPresetById(red.id)[dark ? 'dark' : 'light'].colors.tab_selected);
    await bgCtx.applyWorkspaceThemeForWindow(1, { id: 'ws_1', theme: null });
    assert.deepEqual(currentBrowserTheme.colors.tab_selected, dark ? [106, 106, 120, 0.7] : protonLight.tab_selected);
    assert.equal(currentBrowserTheme.properties.color_scheme, 'system');
    assert.ok(await bgCtx.readThemeVariants(currentBrowserTheme), 'restored palette recognized on background wake');
}
// An update removes old overrides. With no active workspace theme Firefox can
// still show Default even while getCurrent reports the original light colors.
bgCtx.browser.windows = { async getAll() { return [{ id: 1 }, { id: 2 }]; } };
bgCtx.readRawMediaPrefersDark = () => true;
bgCtx.userBaseFirefoxTheme = { colors: protonLight };
currentBrowserTheme = structuredClone(bgCtx.userBaseFirefoxTheme);
bgCtx.hasCapturedBaseTheme = false;
await bgCtx.captureBaseFirefoxThemeIfNeeded();
for (const id of [1, 2]) {
    await bgCtx.applyWorkspaceThemeForWindow(id, null);
    assert.equal(themeCalls.at(-1)[1], id);
    assert.deepEqual(currentBrowserTheme.colors.frame, [28, 27, 34]);
}
bgCtx.hasCapturedBaseTheme = false;
await bgCtx.captureBaseFirefoxThemeIfNeeded();
assert.equal(bgCtx.appliedThemeWindows.size, 0, 'migration is not repeated on wake');
console.log('ok Proton Device mode, RGB(A) diagram, active tab, restore and upgrade from 1.26');

// Verify global theme.onUpdated two-event sequence ({} followed by <BlueStaticTheme>) & sidebar-only no-op
const fullThemeSliceStart = bgSource.indexOf('let globalThemeUpdateTimer = null;');
const fullThemeSliceEnd = bgSource.indexOf("\nif (typeof browser !== 'undefined' && browser.windows?.onCreated)", fullThemeSliceStart);
assert.ok(fullThemeSliceStart >= 0 && fullThemeSliceEnd > fullThemeSliceStart);
let onUpdatedCb = null;
const blueStaticTheme = {
    colors: {
        frame: '#14305c',
        toolbar: '#1d4480',
        toolbar_text: '#ffffff',
        toolbar_field: '#10284c',
        toolbar_field_text: '#ffffff'
    },
    properties: {
        zap_gradient: 'linear-gradient(90deg, #000, #fff)',
        additional_backgrounds_size: ['auto']
    }
};
const listenerCtx = vm.createContext({
    Promise, Set, Map, Date, setTimeout, clearTimeout, console,
    WorkspacesThemes: T,
    isAllTabsMode: false,
    currentWorkspaceId: 'ws_1',
    workspaces: [{ id: 'ws_1', name: 'Work', theme: { id: 'fx_flame', mode: 'dark' } }],
    userBaseFirefoxTheme: null,
    hasCapturedBaseTheme: false,
    lastAppliedThemeSnapshot: null,
    devicePrefersDark: false,
    hasStoredDeviceScheme: false,
    themeApplyQueue: Promise.resolve(),
    appliedThemeWindows: new Set(),
    workspaceThemeParts: { frame: false, tabs: false, toolbar: false, urlbar: false, sidebar: true, popup: false },
    readRawMediaPrefersDark: () => false,
    prefersDarkScheme: () => listenerCtx.devicePrefersDark,
    applyActiveWorkspaceTheme: async () => {},
    updateToolbarActionAppearance: async () => {},
    updateContextMenus: async () => {},
    browser: {
        storage: { local: { async set() {} } },
        theme: { onUpdated: { addListener(fn) { onUpdatedCb = fn; } } }
    }
});
vm.runInContext(bgSource.slice(startBg, endBg), listenerCtx);
vm.runInContext(bgSource.slice(fullThemeSliceStart, fullThemeSliceEnd), listenerCtx);
assert.equal(typeof onUpdatedCb, 'function');

// Simulate Firefox emitting {} for outgoing theme, then 20ms later emitting <BlueStaticTheme>
onUpdatedCb({ theme: {} });
await new Promise(r => setTimeout(r, 20));
onUpdatedCb({ theme: blueStaticTheme });
await new Promise(r => setTimeout(r, 200));
assert.equal(listenerCtx.userBaseFirefoxTheme?.colors?.frame, '#14305c', 'global onUpdated settles on the new Blue static theme');
assert.equal(listenerCtx.devicePrefersDark, true, 'Blue dark theme updates devicePrefersDark=true');

onUpdatedCb({ windowId: 1, theme: {} });
assert.equal(listenerCtx.userBaseFirefoxTheme.colors.frame, '#14305c', 'per-window reset never replaces the base');

const sun = { id: 'fx_sun', mode: 'auto' };
const uncolored = Object.fromEntries(T.THEME_PART_KEYS.map(key => [key, false]));
assert.notEqual(T.getPresetById('fx_sun').light.colors.tab_selected, '#ffffff');
assert.equal(T.detectThemeIsDark({ properties: { color_scheme: 'dark' }, colors: { frame: '#ffffff' } }), true);
for (const key of T.THEME_PART_KEYS) {
    const base = { colors: T.getPresetById('classic_blue').dark.colors };
    const actual = T.buildFirefoxTheme(sun, { ...uncolored, [key]: true }, base, true);
    for (const [region, keys] of Object.entries(T.REGION_COLOR_KEYS)) {
        const expected = region === key ? T.getPresetById('fx_sun').dark.colors : base.colors;
        for (const color of keys) assert.equal(actual.colors[color], expected[color], key + ' / ' + color);
    }
}
assert.equal(T.getRegionDiagramPalettes(null, blueStaticTheme, true).onSet.frame.bg, '#14305c');

// Verify cloneThemeBase strips invalid getCurrent() properties like zap_gradient & additional_backgrounds_size
const builtOnBlue = T.buildFirefoxTheme(
    { id: 'fx_flame', mode: 'dark' },
    { frame: false, tabs: false, toolbar: true, urlbar: false, sidebar: false, popup: false },
    blueStaticTheme,
    true
);
assert.equal(builtOnBlue.properties.zap_gradient, undefined, 'invalid zap_gradient stripped');
assert.equal(builtOnBlue.properties.additional_backgrounds_size, undefined, 'invalid additional_backgrounds_size stripped');
assert.equal(builtOnBlue.colors.frame, '#14305c', 'Blue static theme frame preserved');
assert.equal(builtOnBlue.colors.toolbar_field_focus, '#10284c', 'Blue static theme urlbar focus preserved');

// Verify sidebar-only returns null in background chrome application
listenerCtx.browser.windows = { getAll: async () => [{ id: 1 }] };
const sidebarOnlyThemeCalls = [];
listenerCtx.browser.theme.update = async (winId, theme) => { sidebarOnlyThemeCalls.push(['update', winId, theme]); };
listenerCtx.browser.theme.reset = async (winId) => { sidebarOnlyThemeCalls.push(['reset', winId]); };
listenerCtx.browser.theme.getCurrent = async () => blueStaticTheme;
await listenerCtx.applyWorkspaceThemeForWindow(1, { id: 'ws_1', theme: { id: 'fx_flame', mode: 'dark' } });
assert.equal(sidebarOnlyThemeCalls.length, 0, 'sidebar-only mode leaves static Blue theme untouched when no dynamic theme was active');

listenerCtx.workspaceThemeParts = { ...uncolored, tabs: true };
const ids = [{ id: 'home' }, { id: 'work' }];
const tabRegion = { ...uncolored, tabs: true };
const localRegions = T.updateWorkspaceParts(T.DEFAULT_THEME_PARTS, 'home', tabRegion, ids);
assert.deepEqual(T.partsForWorkspace(localRegions, 'work'), T.DEFAULT_THEME_PARTS);
const backToFull = T.updateWorkspaceParts(localRegions, 'home', T.DEFAULT_THEME_PARTS, ids);
assert.deepEqual(T.partsForWorkspace(backToFull, 'home', true), tabRegion);
assert.deepEqual(T.partsForWorkspace(backToFull, 'home'), T.DEFAULT_THEME_PARTS);
assert.deepEqual(T.partsForWorkspace(tabRegion, 'work'), tabRegion, 'existing global preference remains a fallback');
const themed = { theme: sun };
await listenerCtx.applyWorkspaceThemeForWindow(1, themed);
await listenerCtx.applyWorkspaceThemeForWindow(2, themed);
assert.equal(sidebarOnlyThemeCalls.at(-1)[2].colors.tab_selected, '#3a2a1e');
listenerCtx.workspaceThemeParts = uncolored;
await listenerCtx.applyWorkspaceThemeForWindow(1, themed);
assert.equal(sidebarOnlyThemeCalls.at(-1)[2].colors.frame, '#14305c');
assert.ok(listenerCtx.lastAppliedThemeSnapshot);
await listenerCtx.applyWorkspaceThemeForWindow(2, null);
assert.equal(sidebarOnlyThemeCalls.at(-1)[2].colors.toolbar, '#1d4480');
assert.equal(listenerCtx.lastAppliedThemeSnapshot, null);
listenerCtx.userBaseFirefoxTheme = null;
listenerCtx.workspaceThemeParts = T.DEFAULT_THEME_PARTS;
await listenerCtx.applyWorkspaceThemeForWindow(1, themed);
listenerCtx.isAllTabsMode = true;
await listenerCtx.applyWorkspaceThemeForWindow(1, themed);
assert.deepEqual(sidebarOnlyThemeCalls.at(-1), ['reset', 1], 'native default resets when entering All Tabs');

// Translucent glass Dark Blue AMO theme (toolbar rgba(255,255,255,0.1) + image + white text) on Light OS
const darkBlueGlassAmoTheme = {
    colors: {
        toolbar: 'rgba(255, 255, 255, 0.1)',
        toolbar_field: 'rgba(255, 255, 255, 0.15)',
        tab_background_text: '#ffffff',
        toolbar_text: '#ffffff',
        toolbar_field_text: '#ffffff',
        experimental_unknown_key: '#123456'
    },
    images: {
        theme_frame: 'moz-extension://x/blue.png'
    }
};
assert.equal(
    T.detectThemeIsDark(darkBlueGlassAmoTheme, false),
    true,
    'translucent white overlay + bright white text on image theme detected as dark even on light OS'
);
const redAutoOnDarkBlue = T.buildFirefoxTheme(
    { id: 'classic_red', mode: 'auto' },
    T.DEFAULT_THEME_PARTS,
    darkBlueGlassAmoTheme,
    false
);
assert.equal(redAutoOnDarkBlue.colors.frame, '#331214', 'auto Red on dark blue theme resolves to Dark Red frame, never light/white');
assert.equal(redAutoOnDarkBlue.colors.toolbar, '#3d1719', 'auto Red on dark blue theme resolves to Dark Red toolbar');
assert.equal(redAutoOnDarkBlue.colors.ntp_background, '#1c1b22', 'full dark theme sets dark ntp_background');
assert.equal(redAutoOnDarkBlue.properties.color_scheme, 'dark');
assert.equal(redAutoOnDarkBlue.properties.content_color_scheme, 'system');
assert.equal(redAutoOnDarkBlue.images, undefined, 'full mode builds clean theme without inherited base images');

// Partial mode on translucent glass Dark Blue preserves white text in translucent urlbar
const partialOnDarkBlueGlass = T.buildFirefoxTheme(
    { id: 'classic_red', mode: 'auto' },
    { frame: false, tabs: true, toolbar: false, urlbar: false, sidebar: false, popup: false },
    darkBlueGlassAmoTheme,
    false
);
assert.equal(partialOnDarkBlueGlass.colors.toolbar_field_text, '#ffffff', 'translucent urlbar composites over dark backdrop and preserves white text');
assert.equal(partialOnDarkBlueGlass.colors.experimental_unknown_key, undefined, 'non-standard color keys stripped');
assert.equal(partialOnDarkBlueGlass.properties.content_color_scheme, 'system');

// RGB array syntax support
assert.deepEqual(T.parseAnyColorToRgb([15, 30, 70]), { r: 15, g: 30, b: 70 });
assert.equal(T.detectThemeIsDark({ colors: { frame: [15, 30, 70], toolbar: [22, 42, 92] } }, false), true);

console.log('ok color parsing, partial inheritance, contrast safety, RGB matching, and theme.reset verified');
