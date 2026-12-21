
function getDefaultWorkspaces() {
    return [
        { id: 'ws_default', name: getMessage("defaultWsMain") || 'Main', icon: 'img:icons/main-64.png' },
        { id: 'ws_study', name: getMessage("defaultWsStudy") || 'Study', icon: 'img:icons/study-64.png' },
        { id: 'ws_work', name: getMessage("defaultWsWork") || 'Work', icon: 'img:icons/work-64.png' },
        { id: 'ws_music', name: getMessage("defaultWsMusic") || 'Music', icon: 'img:icons/music-64.png' },
        { id: 'ws_cooking', name: getMessage("defaultWsCooking") || 'Cooking', icon: 'img:icons/cooking-64.png' }
    ];
}

let workspaces = [];
let activeWsId = 'ws_default';
let lastActiveWsId = 'ws_default';
let areActionsVisible = true;
let areLogsVisible = false;
let renderLogsCounter = 0;
let currentTheme = 'dark';

const listEl = document.getElementById('workspace-list');
const logsListEl = document.getElementById('logs-list');
const addBtn = document.getElementById('add-workspace');
const addForm = document.getElementById('add-form');
const newNameInput = document.getElementById('new-ws-name');
const newIconInput = document.getElementById('new-ws-icon');
const defaultNewWorkspaceIcon = newIconInput.value;
const newIconPreview = document.getElementById('new-ws-icon-preview');
function renderNewWorkspaceIcon() {
    const value = newIconInput.value || '📁';
    if (value.startsWith('img:')) {
        const image = document.createElement('img');
        image.src = value.slice(4);
        image.alt = '';
        newIconPreview.replaceChildren(image);
    } else {
        newIconPreview.textContent = value;
    }
}
renderNewWorkspaceIcon();

const saveNewBtn = document.getElementById('save-new-ws');
const toggleEmojiBtn = document.getElementById('toggle-emoji');
const emojiGrid = document.getElementById('emoji-grid');
const emojiPickerWrap = document.getElementById('emoji-picker-wrap');
const emojiSearchInput = document.getElementById('emoji-search');
const emojiPickerCloseBtn = document.getElementById('emoji-picker-close');
const emojiPickerConfirmBtn = document.getElementById('emoji-picker-confirm');
const toggleActionsBtn = document.getElementById('toggle-actions-btn');
const logsBtn = document.getElementById('logs-btn');
const themeBtn = document.getElementById('theme-btn');
const themePickerWrap = document.getElementById('theme-picker-wrap');
const themePickerCopyBtn = document.getElementById('theme-picker-copy');
const themePickerPasteBtn = document.getElementById('theme-picker-paste');
const themePickerCloseBtn = document.getElementById('theme-picker-close');
const themePickerWsBadge = document.getElementById('theme-picker-ws-badge');
const themePickerWsName = document.getElementById('theme-picker-ws-name');
const themeModeSwitch = document.getElementById('theme-mode-switch');
const themeUnifiedViewport = document.getElementById('theme-unified-viewport');
const themeUnifiedList = document.getElementById('theme-unified-list');
const themeListMoreBtn = document.getElementById('theme-list-more');
const themeCustomSlot = document.getElementById('theme-custom-slot');
const themePickerScroll = document.getElementById('theme-picker-scroll');
const sidebarRegionsModeSwitch = document.getElementById('sidebar-regions-mode-switch');
const sidebarRegionsPanel = document.getElementById('sidebar-regions-panel');
const sidebarRegionsDiagram = document.getElementById('sidebar-regions-diagram');
const sidebarRegionsChips = document.getElementById('sidebar-regions-chips');

let editingThemeWorkspaceId = null;
let themePickerMode = 'auto';
let customThemeColor = '#3b82f6';
let showAllThemes = false;
let copiedWorkspaceTheme = null;
let userBaseFirefoxTheme = null;
let workspaceThemeParts = typeof WorkspacesThemes !== 'undefined'
    ? { ...WorkspacesThemes.DEFAULT_THEME_PARTS }
    : { frame: true, tabs: true, toolbar: true, urlbar: true, sidebar: true, popup: true };
let lastOverlayThemeParts = typeof WorkspacesThemes !== 'undefined'
    ? { ...WorkspacesThemes.ACCENT_ONLY_THEME_PARTS }
    : { frame: false, tabs: true, toolbar: false, urlbar: true, sidebar: false, popup: false };
let devicePrefersDark = null;

function clearElement(el) {
    while (el.firstChild) {
        el.removeChild(el.firstChild);
    }
}

const workspaceIconPacks = document.getElementById('workspace-icon-packs');
const iconPackOrder = ['native', 'tabler', 'logos'];
let workspaceIconCatalog;
let activeIconPack = 'tabler';
const ICON_PAGE_SIZE = 72;
let iconPageSize = ICON_PAGE_SIZE;
let renderedIconCount = 0;
let moreIconsAvailable = false;
let loadingIcons = false;
let iconRenderRequest = 0;
let editingWorkspaceId = null;
let renamingWorkspaceId = null;
let renameDraftName = '';
let renameDraftIcon = null;
let isCommittingRename = false;

function getWorkspaceIconCatalog() {
    if (!workspaceIconCatalog) {
        workspaceIconCatalog = fetch(browser.runtime.getURL('workspace-icon-catalog.json'))
            .then(response => {
                if (!response.ok) throw new Error('Failed to load workspace icons');
                return response.json();
            })
            .catch(error => {
                workspaceIconCatalog = null;
                throw error;
            });
    }
    return workspaceIconCatalog;
}

function normalizeIconSearch(text) {
    return text.normalize('NFKC').toLowerCase().replaceAll('ё', 'е');
}

function matchingWorkspaceIcons(catalog, pack, query, limit) {
    const terms = normalizeIconSearch(query.trim()).split(/\s+/).filter(Boolean);
    const packs = pack === 'all' ? iconPackOrder : [pack];
    const matches = packs.map(id => catalog[id].filter(([value, keywords]) =>
        terms.every(term => normalizeIconSearch(keywords).includes(term) || value === term)));
    const icons = [];
    for (let i = 0; icons.length < limit; i++) {
        const found = matches.flatMap(items => items[i] ? [items[i]] : []);
        if (found.length === 0) break;
        icons.push(...found.slice(0, limit - icons.length));
    }
    return { icons, hasMore: matches.reduce((sum, items) => sum + items.length, 0) > limit };
}

function workspaceIconLabel(label, fallback) {
    if (typeof label === 'string') return label;
    const locale = (document.documentElement.lang || browser.i18n.getUILanguage()).replaceAll('_', '-');
    const cldr = { 'pt-BR': 'pt', 'zh-CN': 'zh', 'zh-TW': 'zh-Hant' };
    return label?.[cldr[locale] || locale] || label?.[locale.split('-')[0]] || label?.en || fallback;
}

async function chooseWorkspaceIcon(value) {
    const id = editingWorkspaceId;
    if (id !== null && renamingWorkspaceId === id) {
        renameDraftIcon = value;
        const row = document.querySelector(`.workspace-item[data-id="${CSS.escape(id)}"]`);
        const iconBtn = row ? row.querySelector('.change-workspace-icon') : null;
        if (iconBtn) renderWorkspaceListIcon(iconBtn, value);
        return;
    }
    closeEmojiPicker();
    if (id === null) {
        newIconInput.value = value;
        renderNewWorkspaceIcon();
        return;
    }
    const { workspaces: current = [] } = await browser.storage.local.get('workspaces');
    const target = current.find(workspace => workspace.id === id);
    if (!target || target.icon === value) return;
    await browser.storage.local.set({
        workspaces: current.map(workspace => workspace.id === id ? { ...workspace, icon: value } : workspace)
    });
}

async function renderEmojiGrid(query, resetScroll = true) {
    const request = ++iconRenderRequest;
    loadingIcons = true;
    let result;
    try {
        result = matchingWorkspaceIcons(await getWorkspaceIconCatalog(), activeIconPack, query, iconPageSize);
    } catch (error) {
        if (request !== iconRenderRequest || emojiPickerWrap.hidden) return;
        console.error(error);
        result = { icons: [], hasMore: false };
    }
    if (request !== iconRenderRequest || emojiPickerWrap.hidden) return;

    loadingIcons = false;
    const first = resetScroll ? 0 : renderedIconCount;
    const fragment = document.createDocumentFragment();
    for (const [value, , label] of result.icons.slice(first)) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'emoji-option';
        button.title = workspaceIconLabel(label, value);
        button.setAttribute('aria-label', button.title);
        if (value.startsWith('img:')) {
            const img = document.createElement('img');
            img.src = value.substring(4);
            img.alt = '';
            img.loading = 'lazy';
            button.append(img);
        } else {
            button.textContent = value;
        }
        button.onclick = () => chooseWorkspaceIcon(value).catch(console.error);
        fragment.append(button);
    }
    if (result.icons.length === 0) {
        const empty = document.createElement('div');
        empty.className = 'emoji-grid-empty';
        empty.textContent = getMessage('noEmojiFound') || 'No matching icons';
        fragment.append(empty);
    }
    if (resetScroll) {
        emojiGrid.replaceChildren(fragment);
        emojiGrid.scrollTop = 0;
    } else {
        emojiGrid.append(fragment);
    }
    renderedIconCount = result.icons.length;
    moreIconsAvailable = result.hasMore;
}

function updateWorkspaceIconPacks() {
    for (const button of workspaceIconPacks.querySelectorAll('[data-pack]')) {
        button.setAttribute('aria-pressed', String(button.dataset.pack === activeIconPack));
    }
}

function openEmojiPicker(workspaceId = null, options = {}) {
    closeThemePicker();
    const { focusSearch = true, showConfirm = false } = options;
    editingWorkspaceId = workspaceId;
    activeIconPack = 'tabler';
    iconPageSize = ICON_PAGE_SIZE;
    emojiSearchInput.value = '';
    emojiGrid.replaceChildren();
    renderedIconCount = 0;
    moreIconsAvailable = false;
    updateWorkspaceIconPacks();
    if (emojiPickerConfirmBtn) emojiPickerConfirmBtn.hidden = !showConfirm;
    emojiPickerWrap.hidden = false;
    toggleEmojiBtn.setAttribute('aria-expanded', 'true');
    if (focusSearch) {
        emojiSearchInput.focus({ preventScroll: true });
    }
    renderEmojiGrid('');
}

function closeEmojiPicker() {
    ++iconRenderRequest;
    editingWorkspaceId = null;
    if (emojiPickerConfirmBtn) emojiPickerConfirmBtn.hidden = true;
    emojiPickerWrap.hidden = true;
    toggleEmojiBtn.setAttribute('aria-expanded', 'false');
}

function prefersDarkScheme() {
    if (typeof devicePrefersDark === 'boolean') return devicePrefersDark;
    try {
        if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
            return window.matchMedia('(prefers-color-scheme: dark)').matches;
        }
    } catch (_) {}
    return true;
}

const SIDEBAR_SURFACE_VARS = [
    '--bg-color', '--header-bg', '--border-color', '--text-color',
    '--text-muted', '--text-dim', '--item-hover', '--input-bg',
    '--modal-bg', '--btn-hover', '--cancel-bg', '--cancel-hover',
    '--icon-filter'
];

function applyActiveSidebarThemeSurface() {
    if (!document.body) return;
    const clearSurface = () => {
        for (const prop of SIDEBAR_SURFACE_VARS) {
            document.body.style.removeProperty(prop);
        }
        document.body.style.removeProperty('color-scheme');
        document.body.classList.remove('ws-sidebar-dark', 'ws-sidebar-light');
    };
    if (typeof WorkspacesThemes === 'undefined') {
        clearSurface();
        return;
    }
    const ws = !isAllTabsMode && activeWsId ? workspaces.find(w => w.id === activeWsId) : null;
    const effectiveTheme = WorkspacesThemes.resolveEffectiveSidebarTheme(
        ws ? ws.theme : null,
        workspaceThemeParts
    );
    const surface = effectiveTheme ? WorkspacesThemes.getSidebarSurfaceColors(effectiveTheme, prefersDarkScheme()) : null;
    if (!surface) {
        clearSurface();
        return;
    }
    document.body.style.setProperty('--bg-color', surface.bg);
    document.body.style.setProperty('--header-bg', surface.header);
    document.body.style.setProperty('--border-color', surface.border);
    document.body.style.setProperty('--text-color', surface.text);
    document.body.style.setProperty('--text-muted', surface.muted);
    document.body.style.setProperty('--text-dim', surface.dim);
    document.body.style.setProperty('--item-hover', surface.itemHover);
    document.body.style.setProperty('--input-bg', surface.inputBg);
    document.body.style.setProperty('--modal-bg', surface.modalBg);
    document.body.style.setProperty('--btn-hover', surface.btnHover);
    document.body.style.setProperty('--cancel-bg', surface.cancelBg);
    document.body.style.setProperty('--cancel-hover', surface.cancelHover);
    document.body.style.setProperty('--icon-filter', surface.isDark ? 'brightness(0) invert(1)' : 'none');
    document.body.style.setProperty('color-scheme', surface.isDark ? 'dark' : 'light');
    document.body.classList.toggle('ws-sidebar-dark', surface.isDark);
    document.body.classList.toggle('ws-sidebar-light', !surface.isDark);
}

function renderWorkspaceIconInto(container, iconValue) {
    container.replaceChildren();
    if (iconValue && iconValue.startsWith('img:')) {
        const img = document.createElement('img');
        img.src = iconValue.substring(4);
        img.alt = '';
        img.onerror = () => { img.remove(); container.textContent = '📁'; };
        container.appendChild(img);
    } else {
        container.textContent = iconValue || '📁';
    }
}

function createMiniBrowserPreview(wsTheme, previewMode) {
    const prefersDark = prefersDarkScheme();
    const targetTheme = wsTheme
        ? { ...wsTheme, mode: previewMode || wsTheme.mode || 'auto' }
        : null;
    const p = WorkspacesThemes.getPreviewPalette(targetTheme, prefersDark);
    const frameBg = p.frameGlow && p.frameGlow !== p.frame
        ? `linear-gradient(125deg, ${p.frame} 38%, ${p.frameGlow} 100%)`
        : p.frame;
    const ink = p.isDark ? '#fbfbfe' : '#15141a';

    const frame = document.createElement('div');
    frame.className = 'theme-preview-browser';
    frame.style.background = frameBg;

    const tabs = document.createElement('div');
    tabs.className = 'theme-preview-tabs';

    const activeTab = document.createElement('div');
    activeTab.className = 'theme-preview-tab';
    activeTab.style.background = p.tabActive;
    activeTab.style.borderTopColor = p.accent;
    const activeBar = document.createElement('span');
    activeBar.className = 'theme-preview-tab-bar';
    activeBar.style.background = p.tabText;
    activeTab.appendChild(activeBar);

    const inactiveTab = document.createElement('div');
    inactiveTab.className = 'theme-preview-tab';
    inactiveTab.style.background = p.tabInactive;
    inactiveTab.style.opacity = '0.72';
    const inactiveBar = document.createElement('span');
    inactiveBar.className = 'theme-preview-tab-bar';
    inactiveBar.style.background = ink;
    inactiveBar.style.width = '68%';
    inactiveTab.appendChild(inactiveBar);

    tabs.append(activeTab, inactiveTab);

    const toolbar = document.createElement('div');
    toolbar.className = 'theme-preview-toolbar';
    toolbar.style.background = p.toolbar;

    const dot1 = document.createElement('span');
    dot1.className = 'theme-preview-dot';
    dot1.style.background = ink;
    const dot2 = document.createElement('span');
    dot2.className = 'theme-preview-dot';
    dot2.style.background = ink;

    const urlbar = document.createElement('div');
    urlbar.className = 'theme-preview-urlbar';
    urlbar.style.background = p.urlbar;
    const urlDot = document.createElement('span');
    urlDot.className = 'theme-preview-dot';
    urlDot.style.background = p.accent;
    urlDot.style.opacity = '0.95';
    const urlLine = document.createElement('span');
    urlLine.className = 'theme-preview-url-line';
    urlLine.style.background = ink;
    urlbar.append(urlDot, urlLine);

    const menu = document.createElement('span');
    menu.className = 'theme-preview-menu';
    for (let i = 0; i < 3; i++) {
        const line = document.createElement('span');
        line.style.background = ink;
        menu.appendChild(line);
    }

    toolbar.append(dot1, dot2, urlbar, menu);
    frame.append(tabs, toolbar);
    return frame;
}

async function saveWorkspaceThemeSelection(wsId, nextTheme) {
    const normalized = nextTheme && typeof WorkspacesThemes !== 'undefined'
        ? WorkspacesThemes.normalizeWorkspaceTheme(nextTheme)
        : null;
    const stored = await browser.storage.local.get('workspaces');
    const currentList = Array.isArray(stored.workspaces) && stored.workspaces.length ? stored.workspaces : workspaces;
    const updatedList = currentList.map(ws => {
        if (ws.id !== wsId) return ws;
        const copy = { ...ws };
        if (normalized) copy.theme = normalized;
        else delete copy.theme;
        return copy;
    });
    workspaces = updatedList;
    await browser.storage.local.set({ workspaces: updatedList });
    browser.runtime.sendMessage({ action: 'APPLY_WORKSPACE_THEME_NOW', workspaces: updatedList }).catch(() => {});
    render();
    renderThemePicker();
}

function createThemePresetCard(preset, activeTheme, wsId) {
    const isActive = !!activeTheme && activeTheme.id === preset.id;
    const card = document.createElement('div');
    card.className = 'theme-card' + (isActive ? ' is-active' : '');

    const preview = createMiniBrowserPreview({ id: preset.id, mode: themePickerMode }, themePickerMode);
    const footer = document.createElement('div');
    footer.className = 'theme-card-footer';

    const name = document.createElement('span');
    name.className = 'theme-card-name';
    name.textContent = getMessage(preset.nameKey) || preset.fallbackName;

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'theme-card-btn' + (isActive ? ' is-active' : '');
    btn.textContent = isActive
        ? (getMessage('themeDisableBtn') || 'Disable')
        : (getMessage('themeEnableBtn') || 'Enable');
    btn.onclick = () => {
        const next = isActive ? null : { id: preset.id, mode: themePickerMode };
        saveWorkspaceThemeSelection(wsId, next).catch(console.error);
    };

    footer.append(name, btn);
    card.append(preview, footer);
    return card;
}

function renderSidebarRegionsDiagram(previewTheme) {
    if (!sidebarRegionsDiagram || typeof WorkspacesThemes === 'undefined') return;
    sidebarRegionsDiagram.setAttribute('aria-label', getMessage('themeRegionsTitle') || 'Coloring regions');
    const { onSet, offSet } = WorkspacesThemes.getRegionDiagramPalettes(
        previewTheme,
        userBaseFirefoxTheme,
        prefersDarkScheme()
    );
    for (const zone of sidebarRegionsDiagram.querySelectorAll('[data-region-part]')) {
        const key = zone.dataset.regionPart;
        const on = workspaceThemeParts[key] !== false;
        zone.setAttribute('aria-pressed', String(on));
        zone.classList.toggle('is-off', !on);
        const palette = (on ? onSet : offSet)[key];
        zone.style.background = palette.bg;
        zone.style.color = palette.fg;
        if (key === 'tabs') {
            zone.style.borderTopColor = palette.top;
        }
    }
    const dot = sidebarRegionsDiagram.querySelector('.region-diag-url-dot');
    if (dot) dot.style.background = workspaceThemeParts.urlbar ? onSet.accent : offSet.accent;
    const sbHi = sidebarRegionsDiagram.querySelector('.region-diag-sb-pill.is-hi');
    if (sbHi) sbHi.style.background = workspaceThemeParts.sidebar ? onSet.accent : offSet.accent;
}

async function applyWorkspaceThemePartsUpdate(nextPartsInput) {
    if (typeof WorkspacesThemes === 'undefined') return;
    workspaceThemeParts = WorkspacesThemes.normalizeThemeParts(nextPartsInput);
    if (WorkspacesThemes.THEME_PART_KEYS.some(k => !workspaceThemeParts[k])) {
        lastOverlayThemeParts = { ...workspaceThemeParts };
    }
    renderThemePicker();
    applyActiveSidebarThemeSurface();
    await browser.storage.local.set({ workspaceThemeParts });
    browser.runtime.sendMessage({ action: 'APPLY_WORKSPACE_THEME_NOW', workspaceThemeParts }).catch(() => {});
}

async function toggleThemeRegionPart(partKey, enabled) {
    if (!partKey) return;
    await applyWorkspaceThemePartsUpdate({
        ...workspaceThemeParts,
        [partKey]: enabled
    });
}

function renderThemePicker() {
    if (!themePickerWrap || themePickerWrap.hidden || typeof WorkspacesThemes === 'undefined') return;
    const ws = workspaces.find(w => w.id === editingThemeWorkspaceId);
    if (!ws) {
        closeThemePicker();
        return;
    }

    renderWorkspaceIconInto(themePickerWsBadge, ws.icon);
    themePickerWsName.textContent = ws.name || '';

    for (const btn of themeModeSwitch.querySelectorAll('.theme-mode-btn')) {
        btn.setAttribute('aria-checked', String(btn.dataset.mode === themePickerMode));
    }

    const activeTheme = WorkspacesThemes.normalizeWorkspaceTheme(ws.theme);

    if (themePickerCopyBtn) {
        const isSource = Boolean(
            copiedWorkspaceTheme
            && copiedWorkspaceTheme.sourceWsId === ws.id
            && WorkspacesThemes.themesEqual(copiedWorkspaceTheme.theme, activeTheme)
        );
        themePickerCopyBtn.disabled = !activeTheme;
        themePickerCopyBtn.classList.toggle('is-active', isSource);
        const label = isSource
            ? (getMessage('themeCopiedBtn') || 'Theme copied')
            : (getMessage('themeCopyBtn') || 'Copy theme');
        themePickerCopyBtn.title = label;
        themePickerCopyBtn.setAttribute('aria-label', label);
        const copyImg = themePickerCopyBtn.querySelector('img');
        if (copyImg) {
            copyImg.src = isSource
                ? 'icons/workspace-picker/tabler/copy-check.svg'
                : 'icons/workspace-picker/tabler/copy.svg';
        }
    }
    if (themePickerPasteBtn) {
        const copiedObj = copiedWorkspaceTheme ? WorkspacesThemes.normalizeWorkspaceTheme(copiedWorkspaceTheme.theme) : null;
        const canPaste = Boolean(
            copiedObj
            && (!activeTheme || !WorkspacesThemes.themesEqual(copiedObj, activeTheme) || copiedWorkspaceTheme.sourceWsId !== ws.id)
        );
        themePickerPasteBtn.disabled = !canPaste;
        themePickerPasteBtn.classList.toggle('is-paste-ready', canPaste);
    }

    // Unified Themes list: active preset pinned on top + subtle divider + remaining themes
    const allPresets = WorkspacesThemes.getPresets();
    const activePreset = activeTheme && activeTheme.id !== 'custom'
        ? (allPresets.find(p => p.id === activeTheme.id) || null)
        : null;
    const remainingPresets = activePreset
        ? allPresets.filter(p => p.id !== activePreset.id)
        : allPresets;
    const visibleRemaining = showAllThemes
        ? remainingPresets
        : remainingPresets.slice(0, activePreset ? 3 : 4);

    const unifiedFrag = document.createDocumentFragment();
    if (activePreset) {
        unifiedFrag.appendChild(createThemePresetCard(activePreset, activeTheme, ws.id));
        if (visibleRemaining.length > 0) {
            const divider = document.createElement('div');
            divider.className = 'theme-active-divider';
            divider.setAttribute('aria-hidden', 'true');
            unifiedFrag.appendChild(divider);
        }
    }
    for (const preset of visibleRemaining) {
        unifiedFrag.appendChild(createThemePresetCard(preset, activeTheme, ws.id));
    }
    themeUnifiedList.replaceChildren(unifiedFrag);
    if (themeUnifiedViewport) {
        themeUnifiedViewport.classList.toggle('is-collapsed', !showAllThemes);
    }
    if (themeListMoreBtn) {
        themeListMoreBtn.hidden = allPresets.length <= 4;
        themeListMoreBtn.setAttribute('aria-expanded', String(showAllThemes));
        const moreLabel = themeListMoreBtn.querySelector('span');
        if (moreLabel) {
            moreLabel.textContent = showAllThemes
                ? (getMessage('themeShowLess') || 'Show less')
                : (getMessage('themeShowMore') || 'Show more');
        }
        const chevron = themeListMoreBtn.querySelector('img');
        if (chevron) {
            chevron.src = showAllThemes
                ? 'icons/workspace-picker/tabler/chevron-up.svg'
                : 'icons/workspace-picker/tabler/chevron-down.svg';
        }
    }

    // Custom Color card
    const isCustomActive = !!activeTheme && activeTheme.id === 'custom';
    const previewColor = isCustomActive ? activeTheme.color : customThemeColor;
    const customCard = document.createElement('div');
    customCard.className = 'theme-card' + (isCustomActive ? ' is-active' : '');
    const customPreview = createMiniBrowserPreview({ id: 'custom', mode: themePickerMode, color: previewColor }, themePickerMode);
    const customFooter = document.createElement('div');
    customFooter.className = 'theme-card-footer';

    const customControls = document.createElement('div');
    customControls.className = 'theme-custom-controls';
    const colorInput = document.createElement('input');
    colorInput.type = 'color';
    colorInput.className = 'theme-custom-color-input';
    colorInput.value = previewColor;
    colorInput.setAttribute('aria-label', getMessage('themeCustomColor') || 'Custom color');
    const hexLabel = document.createElement('span');
    hexLabel.className = 'theme-custom-hex';
    hexLabel.textContent = previewColor.toUpperCase();

    colorInput.addEventListener('input', () => {
        customThemeColor = colorInput.value;
        hexLabel.textContent = customThemeColor.toUpperCase();
        const nextPreview = createMiniBrowserPreview({ id: 'custom', mode: themePickerMode, color: customThemeColor }, themePickerMode);
        customCard.firstElementChild.replaceWith(nextPreview);
        if (isCustomActive && sidebarRegionsDiagram) {
            renderSidebarRegionsDiagram({ id: 'custom', mode: themePickerMode, color: customThemeColor });
        }
    });
    colorInput.addEventListener('change', () => {
        customThemeColor = colorInput.value;
        saveWorkspaceThemeSelection(ws.id, { id: 'custom', mode: themePickerMode, color: customThemeColor }).catch(console.error);
    });

    customControls.append(colorInput, hexLabel);

    const customBtn = document.createElement('button');
    customBtn.type = 'button';
    customBtn.className = 'theme-card-btn' + (isCustomActive ? ' is-active' : '');
    customBtn.textContent = isCustomActive
        ? (getMessage('themeDisableBtn') || 'Disable')
        : (getMessage('themeEnableBtn') || 'Enable');
    customBtn.onclick = () => {
        const next = isCustomActive ? null : { id: 'custom', mode: themePickerMode, color: customThemeColor };
        saveWorkspaceThemeSelection(ws.id, next).catch(console.error);
    };

    customFooter.append(customControls, customBtn);
    customCard.append(customPreview, customFooter);
    themeCustomSlot.replaceChildren(customCard);

    if (sidebarRegionsModeSwitch || sidebarRegionsPanel || sidebarRegionsChips) {
        const allOn = WorkspacesThemes.THEME_PART_KEYS.every(k => workspaceThemeParts[k] !== false);
        if (!allOn) lastOverlayThemeParts = { ...workspaceThemeParts };
        if (sidebarRegionsModeSwitch) {
            for (const btn of sidebarRegionsModeSwitch.querySelectorAll('[data-regions-mode]')) {
                btn.setAttribute('aria-checked', String((btn.dataset.regionsMode === 'full') === allOn));
            }
        }
        if (sidebarRegionsPanel) {
            sidebarRegionsPanel.hidden = false;
        }
        if (sidebarRegionsChips) {
            for (const checkbox of sidebarRegionsChips.querySelectorAll('input[data-theme-part]')) {
                const key = checkbox.dataset.themePart;
                const checked = workspaceThemeParts[key] !== false;
                checkbox.checked = checked;
                const chip = checkbox.closest('.theme-region-chip');
                if (chip) chip.classList.toggle('is-checked', checked);
            }
        }
        const previewTheme = activeTheme
            ? { ...activeTheme, mode: themePickerMode }
            : { id: 'classic_blue', mode: themePickerMode };
        renderSidebarRegionsDiagram(previewTheme);
    }
}

function openThemePicker(workspaceId) {
    if (!themePickerWrap || typeof WorkspacesThemes === 'undefined') return;
    closeEmojiPicker();
    if (addForm.classList.contains('visible')) {
        addForm.classList.remove('visible');
        addBtn.style.display = 'block';
    }
    editingThemeWorkspaceId = workspaceId;
    showAllThemes = false;
    const ws = workspaces.find(w => w.id === workspaceId);
    const wsTheme = ws ? WorkspacesThemes.normalizeWorkspaceTheme(ws.theme) : null;
    themePickerMode = wsTheme ? wsTheme.mode : 'auto';
    if (wsTheme && wsTheme.id === 'custom' && wsTheme.color) {
        customThemeColor = wsTheme.color;
    }
    document.body.classList.add('theme-picker-open');
    themePickerWrap.hidden = false;
    renderThemePicker();
    const row = document.querySelector(`.workspace-item[data-id="${CSS.escape(workspaceId)}"]`);
    if (row) row.scrollIntoView({ block: 'nearest' });
}

function closeThemePicker() {
    if (!themePickerWrap) return;
    editingThemeWorkspaceId = null;
    themePickerWrap.hidden = true;
    document.body.classList.remove('theme-picker-open');
}

if (themePickerCopyBtn) {
    themePickerCopyBtn.onclick = async () => {
        if (typeof WorkspacesThemes === 'undefined') return;
        const ws = workspaces.find(w => w.id === editingThemeWorkspaceId);
        const norm = ws ? WorkspacesThemes.normalizeWorkspaceTheme(ws.theme) : null;
        if (!ws || !norm) return;
        copiedWorkspaceTheme = { sourceWsId: ws.id, theme: norm };
        renderThemePicker();
        await browser.storage.local.set({ copiedWorkspaceTheme }).catch(() => {});
    };
}
if (themePickerPasteBtn) {
    themePickerPasteBtn.onclick = () => {
        if (typeof WorkspacesThemes === 'undefined') return;
        const copiedObj = copiedWorkspaceTheme ? WorkspacesThemes.normalizeWorkspaceTheme(copiedWorkspaceTheme.theme) : null;
        if (!copiedObj || !editingThemeWorkspaceId) return;
        saveWorkspaceThemeSelection(editingThemeWorkspaceId, copiedObj).catch(console.error);
    };
}
if (themePickerCloseBtn) {
    themePickerCloseBtn.onclick = () => closeThemePicker();
}
if (themeModeSwitch) {
    themeModeSwitch.addEventListener('click', event => {
        const btn = event.target.closest('.theme-mode-btn');
        if (!btn) return;
        const mode = btn.dataset.mode;
        if (!mode || mode === themePickerMode) return;
        themePickerMode = mode;
        const ws = workspaces.find(w => w.id === editingThemeWorkspaceId);
        const currentThemeObj = ws && typeof WorkspacesThemes !== 'undefined'
            ? WorkspacesThemes.normalizeWorkspaceTheme(ws.theme)
            : null;
        if (ws && currentThemeObj) {
            saveWorkspaceThemeSelection(ws.id, { ...currentThemeObj, mode }).catch(console.error);
        } else {
            renderThemePicker();
        }
    });
}
if (themeListMoreBtn) {
    themeListMoreBtn.onclick = () => {
        showAllThemes = !showAllThemes;
        renderThemePicker();
    };
}
if (sidebarRegionsModeSwitch) {
    sidebarRegionsModeSwitch.addEventListener('click', async event => {
        const btn = event.target.closest('[data-regions-mode]');
        if (!btn || typeof WorkspacesThemes === 'undefined') return;
        const isFull = btn.dataset.regionsMode === 'full';
        if (!isFull && themePickerScroll) {
            themePickerScroll.scrollTop = 0;
        }
        await applyWorkspaceThemePartsUpdate(
            isFull ? WorkspacesThemes.DEFAULT_THEME_PARTS : lastOverlayThemeParts
        );
    });
}
if (sidebarRegionsDiagram) {
    sidebarRegionsDiagram.addEventListener('click', async event => {
        const zone = event.target.closest('[data-region-part]');
        if (!zone) return;
        const key = zone.dataset.regionPart;
        const nextVal = !(workspaceThemeParts[key] !== false);
        await toggleThemeRegionPart(key, nextVal);
    });
}
if (sidebarRegionsChips) {
    sidebarRegionsChips.addEventListener('change', async event => {
        const checkbox = event.target.closest('input[data-theme-part]');
        if (!checkbox) return;
        await toggleThemeRegionPart(checkbox.dataset.themePart, checkbox.checked);
    });
}
if (themePickerWrap) {
    themePickerWrap.addEventListener('keydown', event => {
        if (event.key !== 'Escape') return;
        event.stopPropagation();
        closeThemePicker();
    });
}

workspaceIconPacks.addEventListener('click', event => {
    const button = event.target.closest('[data-pack]');
    if (!button) return;
    activeIconPack = button.dataset.pack;
    iconPageSize = ICON_PAGE_SIZE;
    updateWorkspaceIconPacks();
    renderEmojiGrid(emojiSearchInput.value);
});
emojiSearchInput.addEventListener('input', () => {
    iconPageSize = ICON_PAGE_SIZE;
    renderEmojiGrid(emojiSearchInput.value);
});
emojiGrid.addEventListener('scroll', () => {
    if (emojiPickerWrap.hidden || loadingIcons || !moreIconsAvailable) return;
    if (emojiGrid.scrollHeight - emojiGrid.scrollTop - emojiGrid.clientHeight > 100) return;
    iconPageSize += ICON_PAGE_SIZE;
    renderEmojiGrid(emojiSearchInput.value, false);
}, { passive: true });
function renderWorkspaceListIcon(iconWrapper, iconValue) {
    iconWrapper.replaceChildren();
    if (iconValue && iconValue.startsWith('img:')) {
        const img = document.createElement('img');
        img.src = iconValue.substring(4);
        img.style.width = '20px';
        img.style.height = '20px';
        img.style.objectFit = 'contain';
        img.onerror = () => { img.remove(); iconWrapper.textContent = '📁'; };
        iconWrapper.appendChild(img);
    } else if (iconValue) {
        iconWrapper.textContent = iconValue;
    }
}

emojiPickerWrap.addEventListener('keydown', event => {
    if (event.key !== 'Escape') return;
    event.stopPropagation();
    if (renamingWorkspaceId) {
        cancelInlineRename();
        return;
    }
    closeEmojiPicker();
    if (addForm.classList.contains('visible')) toggleEmojiBtn.focus();
});
if (emojiPickerCloseBtn) {
    emojiPickerCloseBtn.onclick = () => {
        if (renamingWorkspaceId) cancelInlineRename();
        else closeEmojiPicker();
    };
}
if (emojiPickerConfirmBtn) {
    emojiPickerConfirmBtn.onclick = () => {
        commitInlineRename().catch(console.error);
    };
}

// Generate unique name for new workspace
function generateWorkspaceName() {
    const baseName = getMessage("workspaceDefaultName") || "Workspace";
    let counter = 1;
    let name = `${baseName} ${counter}`;
    while (workspaces.some(w => w.name === name)) {
        counter++;
        name = `${baseName} ${counter}`;
    }
    return name;
}

toggleEmojiBtn.onclick = () => {
    if (emojiPickerWrap.hidden) openEmojiPicker();
    else closeEmojiPicker();
};

function closeNewWorkspaceForm() {
    addForm.classList.remove('visible');
    addBtn.style.display = 'block';
    closeEmojiPicker();
}

document.getElementById('cancel-new-workspace').onclick = () => {
    closeNewWorkspaceForm();
    addBtn.focus();
};
addForm.addEventListener('keydown', event => {
    if (event.key !== 'Escape') return;
    event.stopPropagation();
    closeNewWorkspaceForm();
    addBtn.focus();
});

addBtn.onclick = () => {
    closeThemePicker();
    addForm.classList.toggle('visible');
    if (addForm.classList.contains('visible')) {
        addBtn.style.display = 'none';
        newNameInput.value = generateWorkspaceName();
        newIconInput.value = defaultNewWorkspaceIcon;
        renderNewWorkspaceIcon();
        newNameInput.focus();
        newNameInput.select();
    } else {
        addBtn.style.display = 'block';
        closeEmojiPicker();
    }
};

if (toggleActionsBtn) {
    toggleActionsBtn.onclick = () => {
        if (areActionsVisible === true || areActionsVisible === 'actions') {
            areActionsVisible = 'counts';
        } else if (areActionsVisible === 'counts') {
            areActionsVisible = 'hidden';
        } else {
            areActionsVisible = 'actions';
        }
        updateActionsVisibility();
        browser.storage.local.set({ areActionsVisible });
    };
}

if (logsBtn) {
    logsBtn.onclick = () => {
        areLogsVisible = !areLogsVisible;
        logsBtn.classList.toggle('active', areLogsVisible);
        const emptyStateContainer = document.getElementById('empty-state-container');
        
        if (areLogsVisible) {
            listEl.style.display = 'none';
            if (emptyStateContainer) {
                emptyStateContainer.style.display = 'none';
            }
            if (allTabsSection) {
                allTabsSection.style.display = 'none';
            }
            logsListEl.style.display = 'flex';
            addBtn.style.display = 'none';
            renderLogs();
        } else {
            logsListEl.style.display = 'none';
            addBtn.style.display = 'block';
            
            if (workspaces.length === 0) {
                listEl.style.display = 'none';
                if (emptyStateContainer) {
                    emptyStateContainer.style.display = 'flex';
                }
                if (allTabsSection) {
                    allTabsSection.style.display = 'none';
                }
            } else {
                listEl.style.display = 'flex';
                listEl.style.flexDirection = 'column';
                if (allTabsSection) {
                    allTabsSection.style.display = 'block';
                }
            }
        }
    };
}

if (themeBtn) {
    themeBtn.onclick = () => {
        currentTheme = currentTheme === 'dark' ? 'light' : 'dark';
        applyTheme();
        browser.storage.local.set({ theme: currentTheme });
    };
}

// Update visibility of action buttons and tab counts in workspace list
function updateActionsVisibility() {
    listEl.classList.remove('show-actions', 'show-counts');
    const imgEl = toggleActionsBtn.querySelector('img');
    if (areActionsVisible === true || areActionsVisible === 'actions') {
        listEl.classList.add('show-actions');
        if (imgEl) imgEl.src = browser.runtime.getURL('icons/eye-open-64.png');
        toggleActionsBtn.style.opacity = '1';
        toggleActionsBtn.title = getMessage("showTabCounts") || "Show Tab Counts";
    } else if (areActionsVisible === 'counts') {
        listEl.classList.add('show-counts');
        if (imgEl) imgEl.src = browser.runtime.getURL('icons/tab-counts-64.svg');
        toggleActionsBtn.style.opacity = '1';
        toggleActionsBtn.title = getMessage("hideActions") || "Hide Controls";
        updateTabCounts();
    } else {
        if (imgEl) imgEl.src = browser.runtime.getURL('icons/eye-closed-64.png');
        toggleActionsBtn.style.opacity = '0.7'; 
        toggleActionsBtn.title = getMessage("showActions") || "Show Controls";
    }
}

// Compute and display open tab counts per workspace
function isBlankTabUrl(url) {
    return !url ||
        url === 'about:newtab' ||
        url === 'about:home' ||
        url === 'about:blank' ||
        url === 'chrome://newtab/' ||
        url === 'edge://newtab/' ||
        url === 'chrome://startpage/' ||
        url === 'opera://startpage/';
}

function applyTabCountBadge(countBadge, count) {
    if (!countBadge) return;
    const n = Number(count) || 0;
    if (n <= 0) {
        countBadge.textContent = '';
        countBadge.classList.add('is-empty');
    } else {
        countBadge.textContent = String(n);
        countBadge.classList.remove('is-empty');
    }
}

let tabCountGeneration = 0;
let lastTabCounts = {};

async function updateTabCounts() {
    if (areActionsVisible !== 'counts') return;
    const generation = ++tabCountGeneration;
    try {
        const storageData = await browser.storage.local.get('tabWorkspaceMap');
        const tabWorkspaceMap = storageData.tabWorkspaceMap || {};
        const tabs = await browser.tabs.query({});
        const counts = {};
        workspaces.forEach(ws => { counts[ws.id] = 0; });
        
        for (const tab of tabs) {
            const effectiveUrl = tab.pendingUrl || tab.url || '';
            if (isBlankTabUrl(effectiveUrl)) continue;
            let wsId = tabWorkspaceMap[tab.id];
            if (!wsId && browser.sessions && browser.sessions.getTabValue) {
                try {
                    wsId = await browser.sessions.getTabValue(tab.id, 'workspaceId');
                } catch (e) {}
            }
            if (wsId && counts[wsId] !== undefined) {
                counts[wsId]++;
            } else if (tab.active && activeWsId && counts[activeWsId] !== undefined) {
                counts[activeWsId] = (counts[activeWsId] || 0) + 1;
            }
        }
        
        if (generation !== tabCountGeneration) return;
        lastTabCounts = counts;
        document.querySelectorAll('.workspace-item').forEach(item => {
            const wsId = item.dataset.id;
            if (wsId && counts[wsId] !== undefined) {
                const countBadge = item.querySelector('.ws-tab-count');
                if (countBadge) {
                    applyTabCountBadge(countBadge, counts[wsId]);
                }
            }
        });
    } catch (err) {
        console.error('Failed to update tab counts:', err);
    }
}

// Apply current theme (light/dark)
function applyTheme() {
    const themeIcon = themeBtn.querySelector('img');
    if (currentTheme === 'light') {
        document.body.classList.add('light-theme');
        themeBtn.title = getMessage("switchToDarkTheme") || "Switch to Dark Theme";
        themeIcon.src = browser.runtime.getURL('icons/light-64.png');
    } else {
        document.body.classList.remove('light-theme');
        themeBtn.title = getMessage("switchToLightTheme") || "Switch to Light Theme";
        themeIcon.src = browser.runtime.getURL('icons/dark-64.png');
    }
    applyActiveSidebarThemeSurface();
}

const modalOverlay = document.getElementById('move-modal');
const modalList = document.getElementById('move-target-list');
const modalClose = document.getElementById('modal-close');

const allTabsItem = document.getElementById('all-tabs-item');
const allTabsSection = document.getElementById('all-tabs-section');
let isAllTabsMode = false;

window.onclick = (e) => {
    const path = e.composedPath();
    if (path.includes(emojiPickerWrap) || path.some(node => node?.classList?.contains("change-workspace-icon"))) return;
    if (themePickerWrap && (path.includes(themePickerWrap) || path.some(node => node?.classList?.contains("ws-theme-btn")))) return;
    if (e.target.classList.contains('modal-overlay')) {
        e.target.classList.remove('visible');
        if (e.target.id === 'delete-modal') {
             workspaceToDeleteId = null;
        }
    }
    if (!path.includes(addForm) && !path.includes(addBtn)) {
        if (addForm.classList.contains('visible')) {
            closeNewWorkspaceForm();
        } else if (!emojiPickerWrap.hidden) {
            closeEmojiPicker();
        } else if (themePickerWrap && !themePickerWrap.hidden) {
            closeThemePicker();
        }
    }
};

const deleteModalOverlay = document.getElementById('delete-modal');
const deleteMessage = document.getElementById('delete-message');
const deleteCancelBtn = document.getElementById('delete-cancel');
const deleteConfirmBtn = document.getElementById('delete-confirm');
const showMoveOptionsBtn = document.getElementById('show-move-options-btn');
const confirmMoveDeleteBtn = document.getElementById('confirm-move-delete-btn');
const cancelMoveDeleteBtn = document.getElementById('cancel-move-delete-btn');
const deleteMoveTargetSelect = document.getElementById('delete-move-target');
const moveTargetContainer = document.getElementById('move-target-container');
const initialDeleteButtons = document.getElementById('initial-delete-buttons');
let workspaceToDeleteId = null;

// Localize page by replacing text of elements with data-i18n attribute
function localizePage() {
    const elements = document.querySelectorAll('[data-i18n]');
    elements.forEach(el => {
        const key = el.getAttribute('data-i18n');
        el.textContent = getMessage(key);
    });

    const placeholders = document.querySelectorAll('[data-i18n-placeholder]');
    placeholders.forEach(el => {
        const key = el.getAttribute('data-i18n-placeholder');
        el.placeholder = getMessage(key);
    });
    
    const titles = document.querySelectorAll('[data-i18n-title]');
    titles.forEach(el => {
        const key = el.getAttribute('data-i18n-title');
        el.title = getMessage(key);
    });
    
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, null, false);
    let node;
    while(node = walker.nextNode()) {
        const val = node.nodeValue;
        if (val && val.includes('__MSG_')) {
            node.nodeValue = val.replace(/__MSG_(\w+)__/g, (m, key) => getMessage(key));
        }
    }
}

function renderRecoveryIndicator(report) {
    const button = document.getElementById('settings-btn');
    button.classList.toggle('has-recovery', !!report?.unread);
    button.setAttribute('aria-label', report?.unread ? getMessage('recoveryIndicator') : getMessage('settingsTitle'));
}

// Initialize app, load settings and data
async function init() {
    if (window.initI18n) await window.initI18n();
    localizePage();
    browser.runtime.sendMessage({ action: 'GET_RECOVERY_REPORT' }).then(renderRecoveryIndicator).catch(() => {});
    
    const res = await browser.storage.local.get(['workspaces', 'currentWorkspaceId', 'areActionsVisible', 'theme', 'isAllTabsMode', 'tourComplete', 'onboardingComplete', 'lastActiveWsId', 'workspaceThemeParts', 'copiedWorkspaceTheme', 'devicePrefersDark', 'userBaseFirefoxTheme']);
    workspaces = res.workspaces || getDefaultWorkspaces();
    copiedWorkspaceTheme = res.copiedWorkspaceTheme && typeof res.copiedWorkspaceTheme === 'object'
        ? res.copiedWorkspaceTheme
        : null;
    userBaseFirefoxTheme = res.userBaseFirefoxTheme && typeof res.userBaseFirefoxTheme === 'object'
        ? res.userBaseFirefoxTheme
        : null;
    if (typeof res.devicePrefersDark === 'boolean') {
        devicePrefersDark = res.devicePrefersDark;
    }
    if (typeof WorkspacesThemes !== 'undefined') {
        workspaceThemeParts = WorkspacesThemes.normalizeThemeParts(res.workspaceThemeParts);
        if (WorkspacesThemes.THEME_PART_KEYS.some(k => !workspaceThemeParts[k])) {
            lastOverlayThemeParts = { ...workspaceThemeParts };
        }
    }

    isAllTabsMode = !!res.isAllTabsMode;
    lastActiveWsId = res.lastActiveWsId
        || (!isAllTabsMode && res.currentWorkspaceId)
        || (workspaces[0] ? workspaces[0].id : 'ws_default');

    if (isAllTabsMode) {
        activeWsId = null;
    } else {
        activeWsId = res.currentWorkspaceId || lastActiveWsId || 'ws_default';
    }
    
    if (!res.onboardingComplete) {
        const onboardingContainer = document.getElementById('onboarding-container');
        if (onboardingContainer) {
            onboardingContainer.style.display = 'block';
            
            const skipBtn = document.getElementById('onboarding-skip-btn');
            const exportBtn = document.getElementById('onboarding-export-btn');
            
            if (skipBtn) {
                skipBtn.onclick = async () => {
                    await browser.storage.local.set({ onboardingComplete: true });
                    onboardingContainer.style.display = 'none';
                };
            }
            
            if (exportBtn) {
                exportBtn.onclick = async () => {
                    await performExport();
                    await browser.storage.local.set({ onboardingComplete: true });
                    onboardingContainer.style.display = 'none';
                };
            }
        }
    }

    if (!res.tourComplete) {
        initTour();
    }

    areActionsVisible = res.areActionsVisible !== undefined ? res.areActionsVisible : 'actions';
    if (areActionsVisible === true) areActionsVisible = 'actions';
    if (areActionsVisible === false) areActionsVisible = 'hidden';
    
    // isAllTabsMode already restored above from storage
    
    if (res.theme) {
        currentTheme = res.theme;
    } else {
        if (window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches) {
            currentTheme = 'light';
        } else {
            currentTheme = 'dark';
        }
        browser.storage.local.set({ theme: currentTheme });
    }
    
    applyTheme();
    updateActionsVisibility();
    render();
}

// Start feature tour
function initTour() {
    const overlay = document.getElementById('tour-overlay');
    const titleEl = document.getElementById('tour-title');
    const textEl = document.getElementById('tour-text');
    const imgEl = document.getElementById('tour-image');
    const dotsEl = document.getElementById('tour-dots');
    const nextBtn = document.getElementById('tour-next-btn');
    const skipBtn = document.getElementById('tour-skip-btn');
    
    if (!overlay) return;
    
    let currentStep = 0;
    const steps = [
        {
            title: getMessage("tourStep1Title"),
            text: getMessage("tourStep1Text"),
            icon: 'icons/main-64.png'
        },
        {
            title: getMessage("tourStep2Title"),
            text: getMessage("tourStep2Text"),
            icon: 'icons/work-64.png'
        },
        {
            title: getMessage("tourStep3Title"),
            text: getMessage("tourStep3Text"),
            icon: 'icons/settings-64.png'
        }
    ];
    
    const showStep = (index) => {
        const step = steps[index];
        titleEl.textContent = step.title;
        textEl.textContent = step.text;
        imgEl.src = step.icon;
        
    clearElement(dotsEl);
        steps.forEach((_, i) => {
            const dot = document.createElement('div');
            dot.className = 'tour-dot' + (i === index ? ' active' : '');
            dot.onclick = () => {
                currentStep = i;
                showStep(currentStep);
            };
            dotsEl.appendChild(dot);
        });
        
        if (index === steps.length - 1) {
            nextBtn.textContent = getMessage("tourFinish");
            skipBtn.style.display = 'none';
        } else {
            nextBtn.textContent = getMessage("tourNext");
            skipBtn.style.display = 'block';
        }
    };
    
    const closeTour = async () => {
        overlay.classList.remove('visible');
        await browser.storage.local.set({ tourComplete: true });
    };
    
    nextBtn.onclick = () => {
        if (currentStep < steps.length - 1) {
            currentStep++;
            showStep(currentStep);
        } else {
            closeTour();
        }
    };
    
    skipBtn.onclick = () => {
        closeTour();
    };
    
    showStep(0);
    overlay.classList.add('visible');
}

// Perform data export (similar to options.js)
async function performExport() {
    try {
        const exportData = await browser.runtime.sendMessage({ action: 'GET_GROUP_BACKUP_SNAPSHOT' });
        if (!exportData || !Array.isArray(exportData.workspaces) ||
            !exportData.tabs || typeof exportData.tabs !== 'object' || Array.isArray(exportData.tabs) ||
            !Array.isArray(exportData.groups)) {
            throw new Error('Background returned an invalid group backup snapshot');
        }
        exportData.timestamp = exportData.timestamp || Date.now();

        const blob = new Blob([JSON.stringify(exportData, null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);

        const a = document.createElement('a');
        a.href = url;
        const date = new Date();
        const dateStr = date.toISOString().slice(0, 10);
        const timeStr = date.getHours().toString().padStart(2, '0') + '-' + date.getMinutes().toString().padStart(2, '0');
        a.download = `workspaces-backup-${dateStr}-${timeStr}.json`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);

        showToast(getMessage("exportSuccess"));
    } catch (e) {
        showToast("Export failed: " + e.message);
    }
}

const resetBtn = document.getElementById('reset-btn');
const resetModal = document.getElementById('reset-modal');
const resetConfirmBtn = document.getElementById('reset-confirm-btn');
const resetCancelBtn = document.getElementById('reset-cancel-btn');

if (resetBtn) {
    resetBtn.onclick = () => {
        resetModal.classList.add('visible');
    };
}

if (resetCancelBtn) {
    resetCancelBtn.onclick = () => {
        resetModal.classList.remove('visible');
    };
}

if (resetConfirmBtn) {
    resetConfirmBtn.onclick = async () => {
        const currentWin = await browser.windows.getCurrent();
        await browser.runtime.sendMessage({ action: 'DELETE_ALL_WORKSPACES', closeTabs: false, windowId: currentWin.id });
        workspaces = [];
        activeWsId = null;
        resetModal.classList.remove('visible');
        render();
    };
}

const resetCloseTabsBtn = document.getElementById('reset-close-tabs-btn');
if (resetCloseTabsBtn) {
    resetCloseTabsBtn.onclick = async () => {
        const currentWin = await browser.windows.getCurrent();
        await browser.runtime.sendMessage({ action: 'DELETE_ALL_WORKSPACES', closeTabs: true, windowId: currentWin.id });
        workspaces = [];
        activeWsId = null;
        resetModal.classList.remove('visible');
        render();
    };
}

const createDefaultsBtn = document.getElementById('create-defaults-btn');
if (createDefaultsBtn) {
    createDefaultsBtn.onclick = async () => {
        const [currentTab] = await browser.tabs.query({ active: true, currentWindow: true });
        const initialActiveTabId = currentTab ? currentTab.id : null;

        workspaces = getDefaultWorkspaces();
        activeWsId = 'ws_default';
        
        await browser.storage.local.set({ workspaces, currentWorkspaceId: activeWsId });
        
        if (initialActiveTabId) {
             const tabWorkspaceMap = {};
             tabWorkspaceMap[initialActiveTabId] = activeWsId;
             const workspaceActiveTabMap = {};
             workspaceActiveTabMap[activeWsId] = initialActiveTabId;
             
             await browser.storage.local.set({ tabWorkspaceMap, workspaceActiveTabMap });
        }
        
        await browser.runtime.sendMessage({ action: 'SWITCH_WORKSPACE', workspaceId: activeWsId, preserveActiveTab: true });
        render();
    };
}

// Render main workspace list interface
function render() {
    applyActiveSidebarThemeSurface();
    clearElement(listEl);
    
    const emptyStateContainer = document.getElementById('empty-state-container');
    
    if (!areLogsVisible) {
        if (workspaces.length === 0) {
            if (emptyStateContainer) {
                emptyStateContainer.style.display = 'flex';
                emptyStateContainer.style.flex = '1';
                listEl.style.display = 'none';
            }
            
            if (allTabsSection) {
                allTabsSection.style.display = 'none';
            }
        } else {
            if (emptyStateContainer) {
                emptyStateContainer.style.display = 'none';
                listEl.style.display = 'block';
            }
            
            if (allTabsSection) {
                allTabsSection.style.display = 'block';
            }
        }
    } else {
        if (emptyStateContainer) emptyStateContainer.style.display = 'none';
        listEl.style.display = 'none';
        if (allTabsSection) allTabsSection.style.display = 'none';
    }

    if (addBtn) {
        addBtn.style.display = areLogsVisible ? 'none' : 'block';
    }
    
    if (logsBtn) {
        logsBtn.classList.toggle('active', areLogsVisible);
    }
    
    if (allTabsItem) {
        if (isAllTabsMode) {
            allTabsItem.classList.add('active');
        } else {
            allTabsItem.classList.remove('active');
        }
    }
    
    workspaces.forEach((ws, index) => {
        const item = document.createElement('div');
        item.className = 'workspace-item';
        item.draggable = true;
        item.dataset.id = ws.id;
        item.dataset.index = index;
        
        if (ws.id === activeWsId) {
            item.classList.add('active');
            const accent = typeof WorkspacesThemes !== 'undefined'
                ? WorkspacesThemes.getAccentColor(ws.theme, prefersDarkScheme())
                : null;
            if (accent) {
                const surfaceDark = document.body.classList.contains('ws-sidebar-dark')
                    || (!document.body.classList.contains('ws-sidebar-light') && currentTheme !== 'light');
                item.style.setProperty('--ws-theme-accent', accent);
                item.style.setProperty('--ws-theme-active-bg', `color-mix(in oklab, ${accent} ${surfaceDark ? 24 : 18}%, transparent)`);
            } else {
                item.style.removeProperty('--ws-theme-accent');
                item.style.removeProperty('--ws-theme-active-bg');
            }
        }
        
        item.addEventListener('dragstart', handleDragStart);
        item.addEventListener('dragover', handleDragOver);
        item.addEventListener('dragleave', handleDragLeave);
        item.addEventListener('drop', handleDrop);
        item.addEventListener('dragend', handleDragEnd);
        
        const content = document.createElement('div');
        content.style.display = 'flex';
        content.style.minWidth = '0';
        content.style.alignItems = 'center';
        content.style.flex = '1';
        content.style.pointerEvents = 'none'; 
        
        const iconWrapper = document.createElement('button');
        iconWrapper.type = 'button';
        iconWrapper.className = 'ws-icon change-workspace-icon';
        iconWrapper.title = getMessage('selectEmoji') || 'Choose icon';
        iconWrapper.onclick = event => {
            event.stopPropagation();
            if (!emojiPickerWrap.hidden && editingWorkspaceId === ws.id && !renamingWorkspaceId) closeEmojiPicker();
            else openEmojiPicker(ws.id, { focusSearch: true, showConfirm: renamingWorkspaceId === ws.id });
        };
        const displayIcon = (renamingWorkspaceId === ws.id && renameDraftIcon) ? renameDraftIcon : ws.icon;
        renderWorkspaceListIcon(iconWrapper, displayIcon);
        
        const nameWrapper = document.createElement('div');
        nameWrapper.className = 'ws-name';
        nameWrapper.textContent = ws.name;
        if (renamingWorkspaceId === ws.id) {
            mountInlineRenameInput(item, nameWrapper, ws);
        }
        
        content.appendChild(iconWrapper);
        content.appendChild(nameWrapper);
        
        const actions = document.createElement('div');
        actions.className = 'ws-actions';
        
        const renameBtn = document.createElement('button');
        renameBtn.className = 'ws-action-btn';
        const renameIconUrl = browser.runtime.getURL('icons/pen-64.png');
        const renameImg = document.createElement('img');
        renameImg.src = renameIconUrl;
        renameImg.alt = 'Rename';
        renameImg.style.width = '16px';
        renameImg.style.height = '16px';
        renameBtn.appendChild(renameImg);
        renameBtn.title = getMessage("renameWs") || "Rename";
        renameBtn.onmousedown = (e) => {
            e.stopPropagation();
            e.preventDefault();
        };
        renameBtn.onclick = (e) => {
            e.stopPropagation();
            if (renamingWorkspaceId === ws.id) {
                commitInlineRename().catch(console.error);
            } else {
                startInlineRename(ws.id).catch(console.error);
            }
        };
        renameImg.onerror = function() { this.replaceWith(document.createTextNode('✏️')); };

        const copyBtn = document.createElement('button');
        copyBtn.className = 'ws-action-btn';
        const copyIconUrl = browser.runtime.getURL('icons/copy-64.png');
        const copyImg = document.createElement('img');
        copyImg.src = copyIconUrl;
        copyImg.alt = 'Copy';
        copyImg.style.width = '16px';
        copyImg.style.height = '16px';
        copyBtn.appendChild(copyImg);
        copyBtn.title = getMessage("copyUrls");
        copyBtn.onclick = (e) => {
            e.stopPropagation();
            copyWorkspaceUrls(ws.id);
        };
        copyImg.onerror = function() { this.replaceWith(document.createTextNode('📋')); };

        const moveBtn = document.createElement('button');
        moveBtn.className = 'ws-action-btn';
        const moveIconUrl = browser.runtime.getURL('icons/arrow-64.png');
        const moveImg = document.createElement('img');
        moveImg.src = moveIconUrl;
        moveImg.alt = 'Move';
        moveImg.style.width = '16px';
        moveImg.style.height = '16px';
        moveBtn.appendChild(moveImg);
        moveBtn.title = getMessage("moveAll");
        moveBtn.onclick = (e) => {
            e.stopPropagation();
            showMoveMenu(ws.id);
        };
        moveImg.onerror = function() { this.replaceWith(document.createTextNode('➡')); };
        
        const delBtn = document.createElement('button');
        delBtn.className = 'ws-action-btn';
        const deleteIconUrl = browser.runtime.getURL('icons/trash-64.png');
        const deleteImg = document.createElement('img');
        deleteImg.src = deleteIconUrl;
        deleteImg.alt = 'Delete';
        deleteImg.style.width = '16px';
        deleteImg.style.height = '16px';
        delBtn.appendChild(deleteImg);
        delBtn.title = getMessage("deleteWs");
        delBtn.onclick = async (e) => {
            e.stopPropagation();
            
            if (workspaces.length === 1) {
                await deleteWorkspace(ws.id);
                return;
            }

            const isEmpty = await checkWorkspaceEmpty(ws.id);
            if (isEmpty) {
                await deleteWorkspace(ws.id);
            } else {
                showDeleteModal(ws);
            }
        };
        deleteImg.onerror = function() { this.replaceWith(document.createTextNode('🗑')); };
        
        const themeActionBtn = document.createElement('button');
        themeActionBtn.type = 'button';
        themeActionBtn.className = 'ws-action-btn ws-theme-btn';
        const paletteUrl = browser.runtime.getURL('icons/workspace-picker/tabler/palette.svg');
        const paletteImg = document.createElement('img');
        paletteImg.src = paletteUrl;
        paletteImg.alt = 'Theme';
        paletteImg.style.width = '16px';
        paletteImg.style.height = '16px';
        themeActionBtn.appendChild(paletteImg);
        themeActionBtn.title = getMessage('workspaceThemeBtn') || 'Workspace theme';
        const wsAccent = typeof WorkspacesThemes !== 'undefined'
            ? WorkspacesThemes.getAccentColor(ws.theme, prefersDarkScheme())
            : null;
        if (wsAccent) {
            const dot = document.createElement('span');
            dot.className = 'ws-theme-dot';
            dot.style.background = wsAccent;
            themeActionBtn.appendChild(dot);
        }
        themeActionBtn.onclick = (e) => {
            e.stopPropagation();
            if (themePickerWrap && !themePickerWrap.hidden && editingThemeWorkspaceId === ws.id) {
                closeThemePicker();
            } else {
                openThemePicker(ws.id);
            }
        };

        actions.appendChild(renameBtn);
        actions.appendChild(copyBtn);
        actions.appendChild(moveBtn);
        actions.appendChild(themeActionBtn);
        if (workspaces.length > 0) {
            actions.appendChild(delBtn);
        }
        
        const countBadge = document.createElement('span');
        countBadge.className = 'ws-tab-count';
        if (lastTabCounts[ws.id] === undefined) {
            countBadge.classList.add('is-empty');
        } else {
            applyTabCountBadge(countBadge, lastTabCounts[ws.id]);
        }
        
        item.appendChild(content);
        item.appendChild(countBadge);
        item.appendChild(actions);
        
        item.onclick = async () => {
            if (renamingWorkspaceId === ws.id) return;
            if (renamingWorkspaceId) await commitInlineRename();
            activateWorkspace(ws.id);
        };
        
        listEl.appendChild(item);
    });
    if (areActionsVisible === 'counts') {
        updateTabCounts();
    }
}

function mountInlineRenameInput(wsItem, nameEl, ws) {
    wsItem.setAttribute('draggable', 'false');
    const input = document.createElement('input');
    input.type = 'text';
    input.value = renameDraftName !== undefined ? renameDraftName : ws.name;
    input.className = 'inline-rename-input';
    input.onclick = (e) => e.stopPropagation();
    input.onmousedown = (e) => e.stopPropagation();
    input.oninput = () => {
        renameDraftName = input.value;
    };
    input.onkeydown = (e) => {
        if (e.key === 'Enter') {
            e.preventDefault();
            e.stopPropagation();
            commitInlineRename().catch(console.error);
        } else if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            cancelInlineRename();
        }
    };
    clearElement(nameEl);
    nameEl.appendChild(input);
    return input;
}

async function commitInlineRename() {
    if (isCommittingRename || !renamingWorkspaceId) return;
    isCommittingRename = true;
    try {
        const wsId = renamingWorkspaceId;
        const ws = workspaces.find(w => w.id === wsId);
        const liveInput = document.querySelector(`.workspace-item[data-id="${CSS.escape(wsId)}"] .inline-rename-input`);
        const rawDraft = liveInput ? liveInput.value : renameDraftName;

        renamingWorkspaceId = null;
        renameDraftName = '';
        const chosenIcon = renameDraftIcon;
        renameDraftIcon = null;
        closeEmojiPicker();

        if (!ws) {
            render();
            return;
        }

        const oldName = ws.name;
        const nextName = (rawDraft || '').trim() || oldName;
        const nextIcon = chosenIcon || ws.icon;
        const nameChanged = nextName !== oldName;
        const iconChanged = nextIcon !== ws.icon;

        if (!nameChanged && !iconChanged) {
            render();
            return;
        }

        if (nameChanged) {
            await browser.runtime.sendMessage({
                action: 'LOG_ACTION',
                logAction: 'RENAME_WORKSPACE',
                details: `i18n:logDetailsRenamed:${oldName}:${nextName}`,
                undoData: {
                    type: 'RENAME_WORKSPACE',
                    data: { id: wsId, oldName, newName: nextName }
                }
            }).catch(() => {});
        }

        const updatedWorkspaces = workspaces.map(w =>
            w.id === wsId ? { ...w, name: nextName, icon: nextIcon } : w
        );
        workspaces = updatedWorkspaces;
        render();
        await browser.storage.local.set({ workspaces: updatedWorkspaces });
        browser.runtime.sendMessage({ action: 'APPLY_WORKSPACE_THEME_NOW', workspaces: updatedWorkspaces }).catch(() => {});
    } finally {
        isCommittingRename = false;
    }
}

function cancelInlineRename() {
    renamingWorkspaceId = null;
    renameDraftName = '';
    renameDraftIcon = null;
    closeEmojiPicker();
    render();
}

// Start inline workspace renaming mode
async function startInlineRename(wsId) {
    if (renamingWorkspaceId && renamingWorkspaceId !== wsId) {
        await commitInlineRename();
    }
    const ws = workspaces.find(w => w.id === wsId);
    if (!ws) return;
    if (addForm && addForm.classList.contains('visible')) {
        closeNewWorkspaceForm();
    }
    renamingWorkspaceId = wsId;
    renameDraftName = ws.name;
    renameDraftIcon = ws.icon;
    render();
    openEmojiPicker(wsId, { focusSearch: false, showConfirm: true });
    const row = document.querySelector(`.workspace-item[data-id="${CSS.escape(wsId)}"]`);
    if (row) row.scrollIntoView({ block: 'nearest' });
    const input = row ? row.querySelector('.inline-rename-input') : null;
    if (input) {
        input.focus();
        input.select();
    }
}

let dragSrcEl = null;

function handleDragStart(e) {
    dragSrcEl = this;
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', this.dataset.id); 
    
    setTimeout(() => this.classList.add('dragging'), 0);
}

function handleDragOver(e) {
    if (e.preventDefault) e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    this.classList.add('drag-over');
    return false;
}

function handleDragLeave(e) {
    this.classList.remove('drag-over');
}

function handleDrop(e) {
    if (e.stopPropagation) e.stopPropagation();
    
    this.classList.remove('drag-over');
    
    if (dragSrcEl !== this) {
        const srcIdx = parseInt(dragSrcEl.dataset.index);
        const destIdx = parseInt(this.dataset.index);
        
        const item = workspaces.splice(srcIdx, 1)[0];
        workspaces.splice(destIdx, 0, item);
        
        browser.storage.local.set({ workspaces });
        render();
    }
    return false;
}

function handleDragEnd(e) {
    this.classList.remove('dragging');
    document.querySelectorAll('.workspace-item').forEach(item => {
        item.classList.remove('drag-over');
        item.classList.remove('dragging');
    });
}

// Copy URLs of all tabs in specified workspace to clipboard
async function copyWorkspaceUrls(wsId) {
    const res = await browser.runtime.sendMessage({ action: 'GET_WORKSPACE_URLS', wsId });
    if (res && res.urls) {
        const text = res.urls.join('\n');
        navigator.clipboard.writeText(text).then(() => {
            showToast(getMessage("copied"));
        });
    }
}

// Check if workspace is empty
async function checkWorkspaceEmpty(wsId) {
    const res = await browser.runtime.sendMessage({ action: 'GET_WORKSPACE_URLS', wsId });
    if (!res || !res.urls || res.urls.length === 0) return true;

    return res.urls.every(url => isBlankTabUrl(url));
}

// Show menu to move tabs to another workspace
function showMoveMenu(fromWsId) {
    const targets = workspaces.filter(w => w.id !== fromWsId);
    if (targets.length === 0) {
        showToast(getMessage("noOtherWorkspaces"));
        return;
    }
    
    clearElement(modalList);
    targets.forEach(t => {
        const li = document.createElement('li');
        li.className = 'modal-item';
        
        const row = document.createElement('span');
        row.style.display = 'inline-flex';
        row.style.alignItems = 'center';
        row.style.gap = '8px';
        
        if (t.icon && t.icon.startsWith('img:')) {
            const img = document.createElement('img');
            img.src = t.icon.substring(4);
            img.className = 'move-menu-icon';
            img.onerror = () => { img.replaceWith(document.createTextNode('📁')); };
            row.appendChild(img);
        } else if (t.icon) {
            const iconText = document.createElement('span');
            iconText.textContent = t.icon;
            row.appendChild(iconText);
        }
        
        const nameText = document.createElement('span');
        nameText.textContent = t.name;
        row.appendChild(nameText);
        
        li.appendChild(row);
        li.onclick = () => {
            browser.runtime.sendMessage({ 
                action: 'MOVE_ALL_TABS', 
                fromWsId: fromWsId, 
                toWsId: t.id 
            }).then(async res => {
                showToast(getMessage("movedTabs", [res.movedCount.toString(), t.name]));
                
                modalOverlay.classList.remove('visible');
            });
        };
        modalList.appendChild(li);
    });
    
    modalOverlay.classList.add('visible');
}

// Show toast notification
function showToast(message) {
    let toast = document.getElementById('toast');
    if (!toast) {
        toast = document.createElement('div');
        toast.id = 'toast';
        toast.style.position = 'fixed';
        toast.style.bottom = '140px'; 
        toast.style.left = '50%';
        toast.style.transform = 'translateX(-50%)';
        toast.style.background = 'var(--toast-bg)'; 
        toast.style.color = 'var(--toast-text)';
        toast.style.padding = '12px 24px'; 
        toast.style.borderRadius = '12px'; 
        toast.style.minWidth = '200px'; 
        toast.style.textAlign = 'center';
        toast.style.boxShadow = '0 4px 12px var(--toast-shadow)';
        toast.style.border = '1px solid var(--border-color)';
        toast.style.zIndex = '200';
        toast.style.opacity = '0';
        toast.style.transition = 'opacity 0.3s, transform 0.3s'; 
        toast.style.pointerEvents = 'none'; 
        document.body.appendChild(toast);
    }
    
    toast.textContent = message;
    toast.style.opacity = '1';
    toast.style.transform = 'translateX(-50%) translateY(0)';
    toast.style.pointerEvents = 'auto'; 
    
    setTimeout(() => {
        toast.style.opacity = '0';
        toast.style.transform = 'translateX(-50%) translateY(10px)';
        toast.style.pointerEvents = 'none'; 
        
        setTimeout(() => {
            if (toast && toast.parentNode) {
                toast.parentNode.removeChild(toast);
            }
        }, 300); 
    }, 2000);
}

modalClose.onclick = () => {
    modalOverlay.classList.remove('visible');
};

document.getElementById('settings-btn').onclick = () => {
    browser.runtime.openOptionsPage();
};

if (allTabsItem) {
    allTabsItem.onclick = () => {
        if (isAllTabsMode) {
            const targetId = lastActiveWsId
                || (workspaces[0] ? workspaces[0].id : 'ws_default');
            activateWorkspace(targetId);
        } else {
            activateAllTabs();
        }
    };
}

// Activate specified workspace
async function activateWorkspace(id) {
    if (!workspaces.some(w => w.id === id)) {
        id = workspaces.length > 0 ? workspaces[0].id : 'ws_default';
    }

    activeWsId = id;
    lastActiveWsId = id;
    isAllTabsMode = false;
    await browser.storage.local.set({ isAllTabsMode: false, currentWorkspaceId: id, lastActiveWsId: id });
    render(); 
    await browser.runtime.sendMessage({ action: 'SWITCH_WORKSPACE', workspaceId: id });
}

// Activate "All Tabs" mode
async function activateAllTabs() {
    if (activeWsId) {
        lastActiveWsId = activeWsId;
    }
    isAllTabsMode = true;
    activeWsId = null;
    await browser.storage.local.set({ isAllTabsMode: true, currentWorkspaceId: null, lastActiveWsId: lastActiveWsId });
    render();
    await browser.runtime.sendMessage({ action: 'SHOW_ALL_TABS' });
}

// Show workspace deletion modal
function showDeleteModal(ws) {
    workspaceToDeleteId = ws.id;
    const wsName = ws.name || "Workspace";
    
    moveTargetContainer.style.display = 'none';
    initialDeleteButtons.style.display = 'flex';
    
    const targets = workspaces.filter(w => w.id !== ws.id);
    
    if (targets.length > 0) {
        clearElement(deleteMoveTargetSelect);
        targets.forEach(t => {
            const opt = document.createElement('option');
            opt.value = t.id;
            opt.textContent = t.name;
            deleteMoveTargetSelect.appendChild(opt);
        });
        
        deleteMessage.textContent = getMessage("manageWsDesc", [wsName]);
        showMoveOptionsBtn.style.display = 'block';
    } else {
        deleteMessage.textContent = getMessage("manageWsDesc", [wsName]);
        showMoveOptionsBtn.style.display = 'none';
    }
    
    deleteModalOverlay.classList.add('visible');
}

document.getElementById('close-tabs-only-btn').onclick = async () => {
    if (workspaceToDeleteId) {
        await browser.runtime.sendMessage({ action: 'DELETE_WORKSPACE_TABS', wsId: workspaceToDeleteId });
        
        const ws = workspaces.find(w => w.id === workspaceToDeleteId);
        const wsName = ws ? ws.name : "Unknown";
        
        await browser.runtime.sendMessage({
            action: 'LOG_ACTION',
            logAction: 'MOVE_TABS', 
            details: `i18n:logDetailsMoved:All:${wsName}:Closed`,
            undoData: null 
        });

        showToast(getMessage("tabsClosed"));
        
        deleteModalOverlay.classList.remove('visible');
        workspaceToDeleteId = null;
    }
};

deleteCancelBtn.onclick = () => {
    deleteModalOverlay.classList.remove('visible');
    workspaceToDeleteId = null;
};

showMoveOptionsBtn.onclick = () => {
    initialDeleteButtons.style.display = 'none';
    moveTargetContainer.style.display = 'block';
};

cancelMoveDeleteBtn.onclick = () => {
    deleteModalOverlay.classList.remove('visible');
    workspaceToDeleteId = null;
};

deleteConfirmBtn.onclick = () => {
    if (workspaceToDeleteId) {
        deleteWorkspace(workspaceToDeleteId);
        deleteModalOverlay.classList.remove('visible');
        workspaceToDeleteId = null;
    }
};

confirmMoveDeleteBtn.onclick = async () => {
    if (workspaceToDeleteId && deleteMoveTargetSelect.value) {
        const targetId = deleteMoveTargetSelect.value;
        const targetWs = workspaces.find(w => w.id === targetId);
        
        const res = await browser.runtime.sendMessage({ 
            action: 'MOVE_ALL_TABS', 
            fromWsId: workspaceToDeleteId, 
            toWsId: targetId 
        });
        
        await deleteWorkspace(workspaceToDeleteId);
        
        showToast(getMessage("movedTabs", [res.movedCount.toString(), targetWs ? targetWs.name : ""]));
        
        deleteModalOverlay.classList.remove('visible');
        workspaceToDeleteId = null;
    }
};

// Delete workspace
async function deleteWorkspace(id) {
    const ws = workspaces.find(w => w.id === id);
    if (ws) {
        const urlRes = await browser.runtime.sendMessage({ action: 'GET_WORKSPACE_URLS', wsId: id });
        const tabsToRestore = urlRes ? urlRes.urls : [];

        await browser.runtime.sendMessage({
            action: 'LOG_ACTION',
            logAction: 'DELETE_WORKSPACE',
            details: `i18n:logDetailsDeleted:${ws.name}`,
            undoData: {
                type: 'DELETE_WORKSPACE',
                data: { 
                    workspace: ws,
                    tabs: tabsToRestore 
                }
            }
        });
    }

    if (workspaces.length === 1 && workspaces[0].id === id) {
        await browser.runtime.sendMessage({ action: 'UNMAP_WORKSPACE_TABS', wsId: id });
        await browser.runtime.sendMessage({ action: 'SHOW_ALL_TABS' });
    } else {
        await browser.runtime.sendMessage({ action: 'DELETE_WORKSPACE_TABS', wsId: id });
    }
    
    workspaces = workspaces.filter(w => w.id !== id);
    await browser.storage.local.set({ workspaces });
    
    if (workspaces.length === 0) {
        activeWsId = null;
        await browser.storage.local.set({ currentWorkspaceId: null });
        render();
    } else if (activeWsId === id) {
        activateWorkspace(workspaces[0].id);
    } else {
        render();
    }
}

saveNewBtn.onclick = async () => {
    const name = newNameInput.value;
    if (!name) return;
    
    const icon = newIconInput.value || 'img:icons/workspace-picker/tabler/folder.svg';
    
    const newWs = {
        id: 'ws_' + Date.now(),
        name: name,
        icon: icon
    };
    
    workspaces.push(newWs);
    await browser.storage.local.set({ workspaces });
    
    await browser.runtime.sendMessage({
        action: 'LOG_ACTION',
        logAction: 'CREATE_WORKSPACE',
        details: `i18n:logDetailsCreated:${name}`,
        undoData: {
            type: 'CREATE_WORKSPACE',
            data: { id: newWs.id, name, icon }
        }
    });
    
    newNameInput.value = '';
    closeNewWorkspaceForm();
    
    if (workspaces.length === 1) {
        await activateWorkspace(newWs.id);
    } else {
        render();
    }
};

const clearLogsModal = document.getElementById('clear-logs-modal');
const clearLogsConfirmBtn = document.getElementById('clear-logs-confirm-btn');
const clearLogsCancelBtn = document.getElementById('clear-logs-cancel-btn');

if (clearLogsCancelBtn) {
    clearLogsCancelBtn.onclick = () => {
        if (clearLogsModal) clearLogsModal.classList.remove('visible');
    };
}

if (clearLogsConfirmBtn) {
    clearLogsConfirmBtn.onclick = async () => {
        await browser.runtime.sendMessage({ action: 'CLEAR_LOGS' });
        await renderLogs();
        if (clearLogsModal) clearLogsModal.classList.remove('visible');
    };
}

// Render action log
async function renderLogs() {
    if (!logsListEl) return;
    const currentRender = ++renderLogsCounter;
    clearElement(logsListEl);
    
    const header = document.createElement('div');
    header.style.display = 'flex';
    header.style.justifyContent = 'space-between';
    header.style.alignItems = 'center';
    header.style.marginBottom = '10px';
    
    const title = document.createElement('strong');
    title.textContent = getMessage("logsTitle");
    header.appendChild(title);

    const clearBtn = document.createElement('button');
    clearBtn.id = 'clear-logs-btn';
    clearBtn.style.width = 'auto'; 
    clearBtn.style.margin = '0';
    const clearImg = document.createElement('img');
    clearImg.src = 'icons/trash-64.png';
    clearImg.style.width = '16px';
    clearImg.style.height = '16px';
    clearBtn.appendChild(clearImg);
    clearBtn.title = getMessage("clearLogs");
    clearBtn.onclick = (e) => {
        e.stopPropagation();
        if (clearLogsModal) clearLogsModal.classList.add('visible');
    };
    header.appendChild(clearBtn);
    logsListEl.appendChild(header);

    const res = await browser.runtime.sendMessage({ action: 'GET_LOGS' });
    if (currentRender !== renderLogsCounter) return;
    if (res && res.logs) {
        
        if (res.logs.length === 0) {
            const empty = document.createElement('div');
            empty.style.textAlign = 'center';
            empty.style.color = 'var(--text-dim)';
            empty.style.marginTop = '20px';
            empty.textContent = getMessage("noLogs");
            logsListEl.appendChild(empty);
            return;
        }

        res.logs.forEach(log => {
            const item = document.createElement('div');
            item.className = 'log-item';
            if (log.isUndone) item.classList.add('undone');
            
            const date = new Date(log.timestamp);
            const timeStr = date.toLocaleString([], { 
                year: 'numeric', 
                month: 'numeric', 
                day: 'numeric', 
                hour: '2-digit', 
                minute: '2-digit' 
            });
            
            let actionTitle = log.action;
            if (log.action === 'CREATE_WORKSPACE') actionTitle = getMessage("logCreated");
            if (log.action === 'DELETE_WORKSPACE') actionTitle = getMessage("logDeleted");
            if (log.action === 'RENAME_WORKSPACE') actionTitle = getMessage("logRenamed");
            if (log.action === 'MOVE_TABS') actionTitle = getMessage("logMoved");
            if (log.action === 'RESET_WORKSPACES') actionTitle = getMessage("resetWorkspaces") || "Reset";
            if (log.action === 'SAFE_MODE_ALL_TABS') actionTitle = getMessage("safeModeAllTabs") || "Safety fallback: All Tabs";
            if (log.action === 'CRASH_RECOVERY') actionTitle = getMessage("crashRecovery") || "Tabs restored after window close";
            if (log.action === 'SYNC_APPLIED') actionTitle = getMessage("logSyncApplied") || "Sync Applied";
            
            if (!actionTitle) actionTitle = log.action;

            let detailsText = log.details;
            if (detailsText && detailsText.startsWith('i18n:')) {
                const parts = detailsText.split(':');
                const key = parts[1];
                const params = parts.slice(2);
                detailsText = getMessage(key, params) || detailsText;
            }
            
            if (log.action === 'RESET_WORKSPACES') {
                 detailsText = ''; 
            }

            if (log.isUndone) {
                 actionTitle = `↩ ${actionTitle}`;
            }

            let iconHtml = ''; 
            let wsIdToFind = null;
            let wsObj = null;

            if (log.undoData && log.undoData.data) {
                if (log.undoData.type === 'CREATE_WORKSPACE') wsIdToFind = log.undoData.data.id;
                else if (log.undoData.type === 'DELETE_WORKSPACE') wsObj = log.undoData.data.workspace;
                else if (log.undoData.type === 'RENAME_WORKSPACE') wsIdToFind = log.undoData.data.id;
                else if (log.undoData.type === 'MOVE_TABS') wsIdToFind = log.undoData.data.toWsId;
            }

            if (!wsObj && wsIdToFind) {
                wsObj = workspaces.find(w => w.id === wsIdToFind);
            }

            const logTime = document.createElement('div');
            logTime.className = 'log-time';
            logTime.textContent = timeStr;
            
            const logRow = document.createElement('div');
            logRow.className = 'log-row';
            
            const logIcon = document.createElement('div');
            logIcon.className = 'log-icon';
            
            if (wsObj && wsObj.icon) {
                if (wsObj.icon.startsWith('img:')) {
                    const img = document.createElement('img');
                    img.src = wsObj.icon.substring(4);
                    img.style.width = '20px';
                    img.style.height = '20px';
                    img.style.objectFit = 'contain';
                    img.onerror = () => { img.remove(); logIcon.textContent = '📁'; };
                    logIcon.appendChild(img);
                } else {
                    logIcon.textContent = wsObj.icon;
                }
            }
            
            const logAction = document.createElement('div');
            logAction.className = 'log-action';
            
            const strong = document.createElement('strong');
            strong.textContent = actionTitle;
            logAction.appendChild(strong);
            
            if (detailsText) {
                logAction.appendChild(document.createTextNode(`: ${detailsText}`));
            }
            
            logRow.appendChild(logIcon);
            logRow.appendChild(logAction);
            item.appendChild(logTime);
            item.appendChild(logRow);
            
            item.onclick = (e) => {
                e.stopPropagation();
                
                document.querySelectorAll('.log-undo-overlay').forEach(el => el.remove());
                
                const overlay = document.createElement('div');
                overlay.className = 'log-undo-overlay';
                
                const msg = document.createElement('span');
                msg.textContent = log.isUndone ? getMessage("redoAction") : getMessage("undoAction");
                msg.style.fontSize = '12px';
                
                const btnGroup = document.createElement('div');
                btnGroup.style.display = 'flex';
                btnGroup.style.gap = '5px';
                
                const confirmBtn = document.createElement('button');
                confirmBtn.className = 'log-undo-btn confirm';
                confirmBtn.textContent = getMessage("yes");
                confirmBtn.onclick = async (ev) => {
                    ev.stopPropagation();
                    const undoRes = await browser.runtime.sendMessage({ action: 'UNDO_ACTION', logId: log.id });
                        if (undoRes.success) {
                            showToast(undoRes.isRedo ? getMessage("actionRedone") : getMessage("actionUndone"));
                            await renderLogs(); 
                            const state = await browser.storage.local.get('workspaces');
                            workspaces = state.workspaces || [];
                            render(); 
                        } else {
                            showToast(getMessage("undoFailed"));
                        }
                };
                
                const cancelBtn = document.createElement('button');
                cancelBtn.className = 'log-undo-btn';
                cancelBtn.textContent = getMessage("no");
                cancelBtn.onclick = (ev) => {
                    ev.stopPropagation();
                    overlay.remove();
                };
                
                btnGroup.appendChild(confirmBtn);
                btnGroup.appendChild(cancelBtn);
                
                overlay.appendChild(msg);
                overlay.appendChild(btnGroup);
                
                item.appendChild(overlay);
            };
            
            logsListEl.appendChild(item);
        });
    }
}

init();

browser.storage.onChanged.addListener((changes, area) => {
    if (area === 'local') {
        if (changes.restoreRecoveryReport) renderRecoveryIndicator(changes.restoreRecoveryReport.newValue);
        if ((changes.onboardingComplete && !changes.onboardingComplete.newValue) || 
            (changes.tourComplete && !changes.tourComplete.newValue) ||
            (changes.ui_language && changes.ui_language.newValue !== changes.ui_language.oldValue)) {
            window.location.reload();
            return;
        }

        if (changes.theme && changes.theme.newValue && changes.theme.newValue !== currentTheme) {
            currentTheme = changes.theme.newValue;
            applyTheme();
        }
        if (changes.devicePrefersDark && typeof changes.devicePrefersDark.newValue === 'boolean') {
            devicePrefersDark = changes.devicePrefersDark.newValue;
            render();
            if (themePickerWrap && !themePickerWrap.hidden) renderThemePicker();
        }
        if (changes.workspaceThemeParts && typeof WorkspacesThemes !== 'undefined') {
            workspaceThemeParts = WorkspacesThemes.normalizeThemeParts(changes.workspaceThemeParts.newValue);
            render();
            if (themePickerWrap && !themePickerWrap.hidden) renderThemePicker();
        }
        if (changes.copiedWorkspaceTheme) {
            copiedWorkspaceTheme = changes.copiedWorkspaceTheme.newValue && typeof changes.copiedWorkspaceTheme.newValue === 'object'
                ? changes.copiedWorkspaceTheme.newValue
                : null;
            if (themePickerWrap && !themePickerWrap.hidden) renderThemePicker();
        }
        if (changes.userBaseFirefoxTheme) {
            userBaseFirefoxTheme = changes.userBaseFirefoxTheme.newValue && typeof changes.userBaseFirefoxTheme.newValue === 'object'
                ? changes.userBaseFirefoxTheme.newValue
                : null;
            if (themePickerWrap && !themePickerWrap.hidden) renderThemePicker();
        }
        if (changes.workspaces && JSON.stringify(changes.workspaces.newValue) !== JSON.stringify(workspaces)) {
            workspaces = changes.workspaces.newValue || [];
            render();
            if (themePickerWrap && !themePickerWrap.hidden) renderThemePicker();
        }
        if (changes.tabWorkspaceMap) {
            updateTabCounts();
        }
        if (changes.isAllTabsMode) {
            isAllTabsMode = !!changes.isAllTabsMode.newValue;
        }
        if (changes.lastActiveWsId && changes.lastActiveWsId.newValue) {
            lastActiveWsId = changes.lastActiveWsId.newValue;
        }
        if (changes.currentWorkspaceId && changes.currentWorkspaceId.newValue !== activeWsId) {
            activeWsId = changes.currentWorkspaceId.newValue;
            if (activeWsId) {
                lastActiveWsId = activeWsId;
                isAllTabsMode = false;
            }
            render();
        } else if (changes.isAllTabsMode && changes.isAllTabsMode.newValue !== changes.isAllTabsMode.oldValue) {
            render();
        }
    }
});

if (typeof browser !== 'undefined' && browser.tabs && browser.tabs.onRemoved && browser.tabs.onCreated) {
    const triggerCountUpdate = () => {
        if (areActionsVisible === 'counts') {
            updateTabCounts();
        }
    };
    browser.tabs.onCreated.addListener(triggerCountUpdate);
    browser.tabs.onRemoved.addListener(triggerCountUpdate);
    if (browser.tabs.onUpdated) browser.tabs.onUpdated.addListener(triggerCountUpdate);
}

browser.runtime.onMessage.addListener((message) => {
    if ((message.action === 'SYNC_BREATH' || message.action === 'SYNC_ACTIVITY') && window.SyncBreath) {
        window.SyncBreath.playFromSyncMessage(message);
        return;
    }
    // Sync apply uses breath + toast from SYNC_ACTIVITY — no fullscreen dimmer.
    if (message.action === 'SYNC_APPLY_PROGRESS') {
        return;
    }
    if (message.action === 'SYNC_STATE_CHANGED' || message.action === 'SYNC_JOIN' ||
        message.action === 'SYNC_CONFLICT' || message.action === 'SYNC_APPLY_PROMPT') {
        const banner = document.getElementById('sync-join-banner');
        const textEl = document.getElementById('sync-banner-text');
        if (banner) {
            const state = message.state || {};
            const needApply = !!(message.pendingApply || state.pendingApply);
            const needJoin = !!(message.join || message.conflict ||
                state.status === 'join' || state.join || state.conflict);
            if (textEl) {
                textEl.textContent = needApply
                    ? (getMessage('syncBannerApply') || '')
                    : (getMessage('syncBannerJoin') || '');
            }
            banner.style.display = (needApply || needJoin) ? 'block' : 'none';
        }
        return;
    }
    if (message.action === 'SESSION_RECOVERY_UPDATED') {
        renderSessionRecoveryBanner(message.offer || null);
        return;
    }
    if (message.action === 'RESTORE_PROGRESS') {
        const overlay = document.getElementById('restore-progress-overlay');
        const textEl = document.getElementById('restore-progress-text');
        
        if (overlay && textEl) {
            const countText = message.total !== undefined ? ` (${message.restored}/${message.total})` : '';
            if (message.progress < 100) {
                overlay.style.display = 'flex';
                textEl.textContent = `${message.progress}%${countText}`;
            } else {
                textEl.textContent = `100%${countText}`;
                setTimeout(() => {
                    overlay.style.display = 'none';
                }, 500);
            }
        }
    }
});

function renderSessionRecoveryBanner(offer) {
    const banner = document.getElementById('session-recovery-banner');
    const textEl = document.getElementById('session-recovery-text');
    if (!banner || !textEl) return;
    if (!offer || !offer.totalTabs) {
        banner.style.display = 'none';
        return;
    }
    const tpl = getMessage('sessionRecoveryBanner', [
        String(offer.totalTabs),
        String(offer.workspaceCount || 1)
    ]);
    textEl.textContent = tpl || `Previous window closed with ${offer.totalTabs} tab(s) in ${offer.workspaceCount || 1} workspace(s).`;
    banner.style.display = 'block';
}

document.addEventListener('DOMContentLoaded', () => {
    const restoreBtn = document.getElementById('session-recovery-restore-btn');
    if (restoreBtn) {
        restoreBtn.addEventListener('click', async () => {
            restoreBtn.disabled = true;
            try {
                await browser.runtime.sendMessage({ action: 'RESTORE_SESSION_RECOVERY' });
                renderSessionRecoveryBanner(null);
                updateTabCounts();
            } finally {
                restoreBtn.disabled = false;
            }
        });
    }
    const dismissBtn = document.getElementById('session-recovery-dismiss-btn');
    if (dismissBtn) {
        dismissBtn.addEventListener('click', async () => {
            await browser.runtime.sendMessage({ action: 'DISMISS_SESSION_RECOVERY' }).catch(() => {});
            renderSessionRecoveryBanner(null);
        });
    }
    browser.runtime.sendMessage({ action: 'GET_SESSION_RECOVERY' }).then((res) => {
        renderSessionRecoveryBanner(res && res.offer ? res.offer : null);
    }).catch(() => {});
    const btn = document.getElementById('sync-banner-options-btn');
    if (btn) {
        btn.addEventListener('click', () => {
            if (browser.runtime.openOptionsPage) browser.runtime.openOptionsPage();
        });
    }
    browser.runtime.sendMessage({ action: 'SYNC_GET_STATE' }).then((res) => {
        const banner = document.getElementById('sync-join-banner');
        if (!banner || !res || !res.state) return;
        const needApply = !!res.state.pendingApply;
        const needJoin = !!(res.state.status === 'join' || res.state.join || res.state.conflict);
        const textEl = document.getElementById('sync-banner-text');
        if (textEl && (needApply || needJoin)) {
            textEl.textContent = needApply
                ? (getMessage('syncBannerApply') || '')
                : (getMessage('syncBannerJoin') || '');
        }
        if (needApply) {
            banner.style.display = 'block';
            return;
        }
        banner.style.display = needJoin ? 'block' : 'none';
    }).catch(() => {});

    if (window.SyncBreath) {
        window.SyncBreath.ensureRoot();
        window.SyncBreath.loadTheme();
    }
});
