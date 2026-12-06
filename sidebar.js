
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
const toggleActionsBtn = document.getElementById('toggle-actions-btn');
const logsBtn = document.getElementById('logs-btn');
const themeBtn = document.getElementById('theme-btn');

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

function openEmojiPicker(workspaceId = null) {
    editingWorkspaceId = workspaceId;
    activeIconPack = 'tabler';
    iconPageSize = ICON_PAGE_SIZE;
    emojiSearchInput.value = '';
    emojiGrid.replaceChildren();
    renderedIconCount = 0;
    moreIconsAvailable = false;
    updateWorkspaceIconPacks();
    emojiPickerWrap.hidden = false;
    toggleEmojiBtn.setAttribute('aria-expanded', 'true');
    emojiSearchInput.focus({ preventScroll: true });
    renderEmojiGrid('');
}

function closeEmojiPicker() {
    ++iconRenderRequest;
    editingWorkspaceId = null;
    emojiPickerWrap.hidden = true;
    toggleEmojiBtn.setAttribute('aria-expanded', 'false');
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
emojiPickerWrap.addEventListener('keydown', event => {
    if (event.key !== 'Escape') return;
    event.stopPropagation();
    closeEmojiPicker();
    if (addForm.classList.contains('visible')) toggleEmojiBtn.focus();
});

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
                    countBadge.textContent = counts[wsId];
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
}

const modalOverlay = document.getElementById('move-modal');
const modalList = document.getElementById('move-target-list');
const modalClose = document.getElementById('modal-close');

const allTabsItem = document.getElementById('all-tabs-item');
const allTabsSection = document.getElementById('all-tabs-section');
let isAllTabsMode = false;

window.onclick = (e) => {
    if (e.composedPath().includes(emojiPickerWrap) || e.composedPath().some(node => node?.classList?.contains("change-workspace-icon"))) return;
    if (e.target.classList.contains('modal-overlay')) {
        e.target.classList.remove('visible');
        if (e.target.id === 'delete-modal') {
             workspaceToDeleteId = null;
        }
    }
    if (!e.composedPath().includes(addForm) && !e.composedPath().includes(addBtn)) {
        if (addForm.classList.contains('visible')) {
            closeNewWorkspaceForm();
        } else if (!emojiPickerWrap.hidden) {
            closeEmojiPicker();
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
    document.documentElement.dir = getMessage("@@bidi_dir");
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
    
    const res = await browser.storage.local.get(['workspaces', 'currentWorkspaceId', 'areActionsVisible', 'theme', 'isAllTabsMode', 'tourComplete', 'onboardingComplete', 'lastActiveWsId']);
    workspaces = res.workspaces || getDefaultWorkspaces();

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
        
        if (ws.id === activeWsId) item.classList.add('active');
        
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
            if (!emojiPickerWrap.hidden && editingWorkspaceId === ws.id) closeEmojiPicker();
            else openEmojiPicker(ws.id);
        };
        if (ws.icon && ws.icon.startsWith('img:')) {
            const img = document.createElement('img');
            img.src = ws.icon.substring(4);
            img.style.width = '20px';
            img.style.height = '20px';
            img.style.objectFit = 'contain';
            // Missing/broken custom icon file (e.g. imported from another install) must not
            // render as a broken-image placeholder — fall back to a generic folder icon.
            img.onerror = () => { img.remove(); iconWrapper.textContent = '📁'; };
            iconWrapper.appendChild(img);
        } else if (ws.icon) {
            iconWrapper.textContent = ws.icon;
        }
        
        const nameWrapper = document.createElement('div');
        nameWrapper.className = 'ws-name';
        nameWrapper.textContent = ws.name;
        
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
        renameBtn.onclick = (e) => {
            e.stopPropagation();
            startInlineRename(ws.id);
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
        
        actions.appendChild(renameBtn);
        actions.appendChild(copyBtn);
        actions.appendChild(moveBtn);
        if (workspaces.length > 0) {
            actions.appendChild(delBtn);
        }
        
        const countBadge = document.createElement('span');
        countBadge.className = 'ws-tab-count';
        countBadge.textContent = lastTabCounts[ws.id] === undefined ? '…' : String(lastTabCounts[ws.id]);
        
        item.appendChild(content);
        item.appendChild(countBadge);
        item.appendChild(actions);
        
        item.onclick = (e) => {
             activateWorkspace(ws.id);
        };
        
        listEl.appendChild(item);
    });
    if (areActionsVisible === 'counts') {
        updateTabCounts();
    }
}

// Start inline workspace renaming mode
function startInlineRename(wsId) {
    const wsItem = document.querySelector(`.workspace-item[data-id="${wsId}"]`);
    if (!wsItem) return;

    const nameEl = wsItem.querySelector('.ws-name');
    if (!nameEl) return;

    wsItem.setAttribute('draggable', 'false');
    
    const currentName = nameEl.textContent;

    const input = document.createElement('input');
    input.type = 'text';
    input.value = currentName;
    input.className = 'inline-rename-input'; 

    input.onclick = (e) => e.stopPropagation();
    input.onmousedown = (e) => e.stopPropagation();

    clearElement(nameEl);
    nameEl.appendChild(input);
    input.focus();
    input.select();
    
    let isSaving = false;

    const save = async () => {
        if (isSaving) return;
        isSaving = true;
        
        const newName = input.value.trim();
        if (newName && newName !== "" && newName !== currentName) {
            const ws = workspaces.find(w => w.id === wsId);
            if (ws) {
                await browser.runtime.sendMessage({
                    action: 'LOG_ACTION',
                    logAction: 'RENAME_WORKSPACE',
                    details: `i18n:logDetailsRenamed:${currentName}:${newName}`,
                    undoData: {
                        type: 'RENAME_WORKSPACE',
                        data: { id: wsId, oldName: currentName, newName: newName }
                    }
                });

                ws.name = newName;
                await browser.storage.local.set({ workspaces });
            }
        } else {
            render();
        }
    };

    input.onblur = () => {
        save();
    };

    input.onkeydown = (e) => {
        if (e.key === 'Enter') {
            input.blur(); 
        } else if (e.key === 'Escape') {
            render();
        }
    };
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
    
    const isEffectivelyEmpty = res.urls.every(url => {
        return !url || 
               url === 'about:newtab' || 
               url === 'about:home' || 
               url === 'about:blank' || 
               url === 'chrome://newtab/' || 
               url === 'edge://newtab/' || 
               url === 'chrome://startpage/' || 
               url === 'opera://startpage/'; 
    });
    
    return isEffectivelyEmpty;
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

        if (changes.workspaces && JSON.stringify(changes.workspaces.newValue) !== JSON.stringify(workspaces)) {
            workspaces = changes.workspaces.newValue || [];
            render();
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

document.addEventListener('DOMContentLoaded', () => {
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
