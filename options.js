
// Localize page by replacing text of elements with data-i18n attribute
function localizePage() {
    document.documentElement.dir = getMessage("@@bidi_dir");
    const elements = document.querySelectorAll('[data-i18n]');
    elements.forEach(el => {
        const key = el.getAttribute('data-i18n');
        el.textContent = getMessage(key) || key;
    });

    const titles = document.querySelectorAll('[data-i18n-title]');
    titles.forEach(el => {
        const key = el.getAttribute('data-i18n-title');
        el.title = getMessage(key) || key;
    });
}

// Determine string representation of shortcut from keyboard event
function getShortcutFromEvent(e) {
    if (['Control', 'Alt', 'Shift', 'Meta'].includes(e.key)) return null;

    const parts = [];
    if (e.ctrlKey) parts.push('Ctrl');
    if (e.altKey) parts.push('Alt');
    if (e.shiftKey) parts.push('Shift');
    if (e.metaKey) parts.push('Command');

    let key = '';

    if (e.code) {
        if (e.code.startsWith('Key')) {
            key = e.code.replace('Key', '');
        } else if (e.code.startsWith('Digit')) {
            key = e.code.replace('Digit', '');
        } else if (e.code === 'Space') {
            key = 'Space';
        } else if (e.code.startsWith('Arrow')) {
            key = e.code.replace('Arrow', '');
        } else if (['Comma', 'Period', 'Semicolon', 'Quote', 'BracketLeft', 'BracketRight', 'Backslash', 'Minus', 'Equal', 'Backquote', 'Slash'].includes(e.code)) {
            const codeMap = {
                'Comma': ',', 'Period': '.', 'Semicolon': ';', 'Quote': "'",
                'BracketLeft': '[', 'BracketRight': ']', 'Backslash': '\\',
                'Minus': '-', 'Equal': '=', 'Backquote': '`', 'Slash': '/'
            };
            key = codeMap[e.code] || e.key.toUpperCase();
        } else {
            if (e.code.startsWith('F') && e.code.length <= 3) {
                key = e.code;
            } else {
                key = e.key.toUpperCase();
            }
        }
    } else {
        key = e.key.toUpperCase();
    }

    if (key.length === 1) key = key.toUpperCase();
    parts.push(key);

    return parts.join('+');
}

function extractModifierPrefix(shortcut) {
    if (!shortcut) return '';
    const parts = shortcut.split('+').map(p => p.trim()).filter(Boolean);
    if (parts.length <= 1) return '';
    return parts.slice(0, -1).join('+');
}

function getMoveModifiersFromEvent(e) {
    const mods = [];
    if (e.ctrlKey) mods.push('Ctrl');
    if (e.altKey) mods.push('Alt');
    if (e.shiftKey) mods.push('Shift');
    if (e.metaKey) mods.push('Command');
    return mods;
}

// Load and display current shortcuts
async function loadShortcuts() {
    const commands = await browser.commands.getAll();

    const sidebarCmd = commands.find(c => c.name === "_execute_sidebar_action");
    if (sidebarCmd) {
        const input = document.getElementById('shortcut-input');
        input.value = sidebarCmd.shortcut || '';
        input.placeholder = sidebarCmd.shortcut ? 'Press keys...' : 'Not set';
    }

    const moveInput = document.getElementById('move-tabs-shortcut-input');
    if (moveInput) {
        const moveCmd = commands.find(c => c.name === 'move_to_workspace_1');
        const prefix = extractModifierPrefix(moveCmd?.shortcut || '');
        moveInput.value = prefix;
        moveInput.placeholder = prefix ? 'Press modifiers...' : 'Not set';
    }

    const list = document.getElementById('workspace-shortcuts-list');
    list.innerHTML = '';

    for (let i = 1; i <= 9; i++) {
        const cmdName = `switch_workspace_${i}`;
        const cmd = commands.find(c => c.name === cmdName);

        const row = document.createElement('div');
        row.style.display = 'flex';
        row.style.alignItems = 'center';
        row.style.gap = '10px';

        const label = document.createElement('span');
        label.style.minWidth = '200px';
        label.style.flexShrink = '0';
        label.style.fontSize = '14px';
        label.textContent = getMessage("shortcutOpenWorkspace", [String(i)]) || `Open workspace ${i}:`;

        const input = document.createElement('input');
        input.type = 'text';
        input.className = 'shortcut-input';
        input.readOnly = true;
        input.value = cmd ? cmd.shortcut : '';
        input.placeholder = 'Not set';
        input.style.flex = '1';
        input.style.padding = '8px';
        input.style.fontSize = '14px';

        let tempShortcut = null;
        let isRecording = false;

        input.addEventListener('keydown', (e) => {
            e.preventDefault();
            e.stopPropagation();
            
            const shortcut = getShortcutFromEvent(e);
            if (shortcut) {
                tempShortcut = shortcut;
                input.value = tempShortcut;
                isRecording = true;
            }
        });

        input.addEventListener('keyup', async (e) => {
            if (isRecording && tempShortcut) {
                isRecording = false;
                try {
                    await browser.commands.update({ name: cmdName, shortcut: tempShortcut });
                    showStatus(getMessage("shortcutUpdateSuccess"));
                } catch (err) {
                    showStatus(getMessage("shortcutUpdateError") + " " + err.message, 'error');
                }
            }
        });

        const resetBtn = document.createElement('button');
        resetBtn.className = 'btn';
        resetBtn.textContent = getMessage("resetDefault");
        resetBtn.style.padding = '8px 12px';
        resetBtn.style.justifyContent = 'center';
        resetBtn.style.minWidth = '80px';
        resetBtn.onclick = async () => {
            try {
                await browser.commands.reset(cmdName);
                showStatus("Reset successful");
                loadShortcuts();
            } catch (e) {
                showStatus("Error: " + e.message, 'error');
            }
        };

        row.appendChild(label);
        row.appendChild(input);
        row.appendChild(resetBtn);
        list.appendChild(row);
    }
}

const shortcutInput = document.getElementById('shortcut-input');
const resetShortcutBtn = document.getElementById('reset-shortcut-btn');
let selectedWorkspaces = new Set();
let areActionsVisible = true;
let currentLang = 'auto';
let isSidebarRecording = false;

shortcutInput.addEventListener('keydown', (e) => {
    e.preventDefault();
    e.stopPropagation();
    
    const shortcut = getShortcutFromEvent(e);
    if (shortcut) {
        recordedShortcut = shortcut;
        shortcutInput.value = recordedShortcut;
        isSidebarRecording = true;
    }
});

shortcutInput.addEventListener('keyup', async (e) => {
    if (isSidebarRecording && recordedShortcut) {
        isSidebarRecording = false;
        try {
            await browser.commands.update({
                name: "_execute_sidebar_action",
                shortcut: recordedShortcut
            });
            showStatus(getMessage("shortcutUpdateSuccess"), 'success');
        } catch (e) {
            showStatus(getMessage("shortcutUpdateError") + " (" + e.message + ")", 'error');
        }
    }
});

resetShortcutBtn.onclick = async () => {
    try {
        await browser.commands.reset("_execute_sidebar_action");
        showStatus("Reset successful");
        loadShortcuts();
    } catch (e) {
        showStatus("Error: " + e.message, 'error');
    }
};

const moveShortcutInput = document.getElementById('move-tabs-shortcut-input');
const resetMoveShortcutBtn = document.getElementById('reset-move-shortcut-btn');
let recordedMoveMods = null;
let isMoveRecording = false;

if (moveShortcutInput) {
    moveShortcutInput.addEventListener('keydown', (e) => {
        e.preventDefault();
        e.stopPropagation();

        const mods = getMoveModifiersFromEvent(e);
        if (mods.length > 0) {
            recordedMoveMods = mods;
            moveShortcutInput.value = mods.join('+');
            isMoveRecording = true;
        }
    });

    moveShortcutInput.addEventListener('keyup', async () => {
        if (!isMoveRecording || !recordedMoveMods) return;
        isMoveRecording = false;
        const mods = recordedMoveMods;
        recordedMoveMods = null;

        const hasPrimary = mods.some(m => m === 'Ctrl' || m === 'Alt' || m === 'Command');
        if (!hasPrimary || mods.length > 2) {
            showStatus(getMessage("shortcutUpdateError") + " (1-2 modifiers: Ctrl/Alt/Command + optional Shift/Alt)", 'error');
            loadShortcuts();
            return;
        }

        const prefix = mods.join('+');
        try {
            for (let i = 1; i <= 9; i++) {
                await browser.commands.update({
                    name: `move_to_workspace_${i}`,
                    shortcut: `${prefix}+${i}`
                });
            }
            showStatus(getMessage("shortcutUpdateSuccess"), 'success');
            loadShortcuts();
        } catch (err) {
            showStatus(getMessage("shortcutUpdateError") + " (" + err.message + ")", 'error');
            loadShortcuts();
        }
    });
}

if (resetMoveShortcutBtn) {
    resetMoveShortcutBtn.onclick = async () => {
        try {
            for (let i = 1; i <= 9; i++) {
                await browser.commands.reset(`move_to_workspace_${i}`);
            }
            showStatus("Reset successful", 'success');
            loadShortcuts();
        } catch (err) {
            showStatus("Error: " + err.message, 'error');
        }
    };
}

// Export data
document.getElementById('export-btn').onclick = async () => {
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

        showStatus(getMessage("exportSuccess"), 'success');
    } catch (e) {
        const msg = "Export failed: " + e.message;
        showStatus(msg, 'error');
        
        const statusEl = document.getElementById('status-msg');
        if (statusEl) {
             statusEl.style.cursor = 'pointer';
             statusEl.title = "Click to copy error";
             statusEl.onclick = () => {
                 navigator.clipboard.writeText(msg).then(() => {
                     const originalText = statusEl.textContent;
                     statusEl.textContent = "Copied to clipboard!";
                     setTimeout(() => statusEl.textContent = originalText, 1000);
                 });
             };
        }
    }
};

// Import data source selection
document.getElementById('import-btn').onclick = () => {
    const sourceModal = document.getElementById('import-source-modal');
    sourceModal.classList.add('visible');
    
    document.getElementById('import-source-file-btn').onclick = () => {
        sourceModal.classList.remove('visible');
        document.getElementById('import-file').click();
    };
    
    document.getElementById('import-source-memory-btn').onclick = () => {
        sourceModal.classList.remove('visible');
        showAutoBackupsModal();
    };
    
    document.getElementById('import-source-cancel-btn').onclick = () => {
        sourceModal.classList.remove('visible');
    };
    
    sourceModal.onclick = (e) => {
        if (e.target === sourceModal) sourceModal.classList.remove('visible');
    };
};

function handleImportData(data) {
    if (!data.workspaces) throw new Error("Invalid format: missing workspaces");

    showImportModal(async (mode) => {
        try {
            const result = await browser.runtime.sendMessage({
                action: 'RESTORE_DATA',
                data: data,
                mode: mode
            });
            if (!result || result.success !== true) {
                throw new Error(result?.message || result?.error || 'Restore failed');
            }
            showStatus(result.manualTabs ? getMessage("restoreManualWarning", [result.manualTabs]) : getMessage("importSuccess"), result.manualTabs ? 'error' : 'success');
        } catch (error) {
            const overlay = document.getElementById('restore-progress-overlay');
            if (overlay) overlay.style.display = 'none';
            showStatus(`Import failed: ${error.message || error}`, 'error');
        }
    });
}

document.getElementById('import-file').onchange = (e) => {
    const file = e.target.files[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = async (ev) => {
        try {
            const data = JSON.parse(ev.target.result);
            handleImportData(data);
        } catch (err) {
            showStatus("Import failed: " + err.message, 'error');
        }
    };
    reader.readAsText(file);
    e.target.value = ''; // Reset input
};

// Formatting date cleanly
function formatBackupDate(timestamp) {
    const date = new Date(timestamp);
    const langCode = ((currentLang === 'auto' ? navigator.language : currentLang) || 'en').replace('_', '-');
    
    try {
        return new Intl.DateTimeFormat(langCode, {
            year: 'numeric',
            month: 'long',
            day: 'numeric',
            hour: '2-digit',
            minute: '2-digit'
        }).format(date);
    } catch (e) {
        return new Intl.DateTimeFormat('en', {
            year: 'numeric',
            month: 'long',
            day: 'numeric',
            hour: '2-digit',
            minute: '2-digit'
        }).format(date);
    }
}

async function showAutoBackupsModal() {
    const modal = document.getElementById('auto-backups-modal');
    const list = document.getElementById('auto-backups-modal-list');
    
    const res = await browser.storage.local.get('autoBackups');
    const backups = res.autoBackups || [];
    
    list.innerHTML = '';
    
    if (backups.length === 0) {
        list.innerHTML = `<div style="padding: 20px; text-align: center; color: #888;">No backups found</div>`;
    } else {
        // Reverse array to show newest first
        const sortedBackups = [...backups].reverse();
        
        sortedBackups.forEach((b, index) => {
            const item = document.createElement('div');
            item.style.padding = '10px 15px';
            item.style.borderBottom = '1px solid #333';
            item.style.display = 'flex';
            item.style.justifyContent = 'space-between';
            item.style.alignItems = 'center';
            item.style.cursor = 'pointer';
            
            const wsCount = b.workspaces ? b.workspaces.length : 0;
            let tabCount = 0;
            if (b.tabs) {
                Object.values(b.tabs).forEach(tabsArr => { tabCount += tabsArr.length; });
            }
            
            const wsLabel = getMessage("wsCount") || "Workspaces";
            const tabLabel = getMessage("tabsCount") || "Tabs";
            
            const title = document.createElement('div');
            const titleStrong = document.createElement('strong');
            titleStrong.textContent = formatBackupDate(b.timestamp);
            title.appendChild(titleStrong);
            title.appendChild(document.createElement('br'));
            const titleSpan = document.createElement('span');
            titleSpan.style.fontSize = '12px';
            titleSpan.style.color = '#888';
            titleSpan.textContent = `${wsLabel}: ${wsCount} | ${tabLabel}: ${tabCount}`;
            title.appendChild(titleSpan);
            
            item.appendChild(title);
            
            const btn = document.createElement('button');
            btn.className = 'btn btn-primary';
            btn.textContent = getMessage("restoreBtn") || "Restore";
            btn.style.padding = '5px 10px';
            btn.onclick = (e) => {
                e.stopPropagation();
                modal.classList.remove('visible');
                handleImportData(b);
            };
            
            item.appendChild(btn);
            list.appendChild(item);
        });
    }
    
    modal.classList.add('visible');
    
    document.getElementById('auto-backups-cancel-btn').onclick = () => {
        modal.classList.remove('visible');
    };
    
    modal.onclick = (e) => {
        if (e.target === modal) modal.classList.remove('visible');
    };
}


// Show import modal window
function showImportModal(onConfirm) {
    const modal = document.getElementById('import-modal');
    const noTabsBtn = document.getElementById('import-no-tabs-btn');
    const mergeBtn = document.getElementById('import-merge-btn');
    const replaceBtn = document.getElementById('import-replace-btn');
    const cancelBtn = document.getElementById('import-cancel-btn');

    modal.classList.add('visible');

    const close = () => {
        modal.classList.remove('visible');
        noTabsBtn.onclick = null;
        mergeBtn.onclick = null;
        replaceBtn.onclick = null;
        cancelBtn.onclick = null;
    };

    const handleConfirm = (mode) => {
        close();
        const warningModal = document.getElementById('import-warning-modal');
        const warningOkBtn = document.getElementById('import-warning-ok-btn');
        const warningCancelBtn = document.getElementById('import-warning-cancel-btn');
        
        warningModal.classList.add('visible');
        
        warningCancelBtn.onclick = () => {
            warningModal.classList.remove('visible');
        };
        
        warningOkBtn.onclick = () => {
            warningModal.classList.remove('visible');
            onConfirm(mode);
        };
        
        warningModal.onclick = (e) => {
            if (e.target === warningModal) warningModal.classList.remove('visible');
        };
    };

    noTabsBtn.onclick = () => {
        handleConfirm('NO_TABS');
    };

    mergeBtn.onclick = () => {
        handleConfirm('MERGE');
    };

    replaceBtn.onclick = () => {
        handleConfirm('REPLACE');
    };

    cancelBtn.onclick = () => {
        close();
    };
    
    modal.onclick = (e) => {
        if (e.target === modal) close();
    };
}

// Show confirmation modal window
function showConfirmModal(title, message, onConfirm) {
    const modal = document.getElementById('confirm-modal');
    const titleEl = document.getElementById('confirm-title');
    const msgEl = document.getElementById('confirm-message');
    const yesBtn = document.getElementById('confirm-yes-btn');
    const noBtn = document.getElementById('confirm-no-btn');

    titleEl.textContent = title;
    msgEl.textContent = message;
    
    yesBtn.textContent = getMessage("yes") || "Yes";
    noBtn.textContent = getMessage("no") || "No";

    modal.classList.add('visible');

    const close = () => {
        modal.classList.remove('visible');
        yesBtn.onclick = null;
        noBtn.onclick = null;
    };

    yesBtn.onclick = () => {
        close();
        onConfirm();
    };

    noBtn.onclick = () => {
        close();
    };
    
    modal.onclick = (e) => {
        if (e.target === modal) close();
    };
}

// Clear storage
document.getElementById('clear-storage-btn').onclick = () => {
    showConfirmModal(
        getMessage("dangerZone"), 
        getMessage("clearStorageConfirm"), 
        async () => {
            try {
                await browser.runtime.sendMessage({ action: 'RESET_DATA' });
                showStatus(getMessage("clearStorageSuccess"), 'success');
                setTimeout(() => location.reload(), 1500);
            } catch (e) {
                showStatus("Error: " + e.message, 'error');
            }
        }
    );
};

// Display status message
function showStatus(msg, type = 'success') {
    const el = document.getElementById('status-msg');
    el.textContent = msg;
    el.className = type;
    setTimeout(() => {
        el.className = '';
        el.textContent = '';
    }, 4000);
}

let recoveryPanelOpen = null;
let recoveryWorkspaces = [];
async function copyRecoveryAddresses(text) {
    try {
        await navigator.clipboard.writeText(text);
        showStatus(getMessage('copied'), 'success');
    } catch (_) {
        showStatus(getMessage('recoveryCopyFailed'), 'error');
    }
}
function renderRecoveryReport(report) {
    const section = document.getElementById('recovery-report');
    const list = document.getElementById('recovery-report-list');
    const items = Array.isArray(report?.items) ? report.items : [];
    if (recoveryPanelOpen === null || report?.unread) recoveryPanelOpen = !!report?.unread;
    section.hidden = !items.length || !recoveryPanelOpen;
    document.getElementById('recovery-open').hidden = !items.length;
    document.getElementById('recovery-acknowledge').setAttribute('aria-label', getMessage('recoveryClose'));
    list.replaceChildren();
    const groups = new Map();
    for (const item of items) {
        const name = item.workspace || getMessage('recoveryUnknownWorkspace');
        const key = item.workspaceId || name;
        if (!groups.has(key)) {
            const workspace = recoveryWorkspaces.find(ws => ws.id === item.workspaceId) || recoveryWorkspaces.find(ws => ws.name === name);
            groups.set(key, { name, icon: workspace?.icon || item.workspaceIcon || '', items: [] });
        }
        groups.get(key).items.push(item);
    }
    for (const group of groups.values()) {
        const wrapper = document.createElement('div');
        wrapper.className = 'recovery-group';
        const header = document.createElement('div');
        header.className = 'recovery-group-header';
        const icon = document.createElement('span');
        icon.className = 'recovery-workspace-icon';
        if (group.icon.startsWith('img:') && /^icons\/[\w./-]+\.(svg|png|webp|gif)$/i.test(group.icon.slice(4)) && !group.icon.includes('..')) {
            const img = document.createElement('img');
            img.src = group.icon.slice(4);
            img.alt = '';
            img.onerror = () => { icon.textContent = '📁'; };
            icon.appendChild(img);
        } else {
            icon.textContent = group.icon && !group.icon.startsWith('img:') ? group.icon : '📁';
        }
        const label = document.createElement('span');
        label.className = 'recovery-workspace';
        label.textContent = group.name;
        const copy = document.createElement('button');
        copy.type = 'button'; copy.className = 'recovery-copy-group';
        copy.title = getMessage('recoveryCopyWorkspace');
        copy.setAttribute('aria-label', `${getMessage('recoveryCopyWorkspace')}: ${group.name}`);
        const copyIcon = document.createElement('img');
        copyIcon.src = 'icons/copy-64.png'; copyIcon.alt = ''; copy.appendChild(copyIcon);
        copy.onclick = () => copyRecoveryAddresses(group.items.map(item => item.url).join('\n'));
        header.append(icon, label, copy); wrapper.appendChild(header);
        const addresses = document.createElement('div'); addresses.className = 'recovery-addresses';
        for (const item of group.items) {
            const address = document.createElement('button');
            address.type = 'button'; address.className = 'recovery-url';
            address.textContent = item.url;
            address.title = getMessage('recoveryCopyAddress');
            address.onclick = () => copyRecoveryAddresses(item.url);
            addresses.appendChild(address);
        }
        wrapper.appendChild(addresses);
        list.appendChild(wrapper);
    }
    const download = (grouped) => {
        const content = grouped
            ? [...groups.values()].map(group => `## ${group.name.replace(/[\r\n]+/g, ' ')}\n\n${group.items.map(item => item.url).join('\n')}\n`).join('\n')
            : items.map(item => item.url).join('\n') + '\n';
        const blob = new Blob([content], { type: 'text/markdown;charset=utf-8' });
        const objectUrl = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = objectUrl; link.download = 'workspaces-unopened-addresses.md'; link.click();
        setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
        document.getElementById('recovery-menu').open = false;
    };
    document.getElementById('recovery-download-flat').onclick = () => download(false);
    document.getElementById('recovery-download-grouped').onclick = () => download(true);
}

document.addEventListener('DOMContentLoaded', async () => {
    if (window.initI18n) await window.initI18n();
    const visibilitySettings = {
        'shared-pinned-tabs': 'sharedPinnedTabs',
        'shared-tab-groups': 'sharedTabGroups'
    };
    const visibility = await browser.storage.local.get([...Object.values(visibilitySettings), 'moveTabsFollowTarget']);
    for (const [id, key] of Object.entries(visibilitySettings)) {
        const checkbox = document.getElementById(id);
        checkbox.checked = visibility[key] === true;
        checkbox.onchange = async () => {
            await browser.storage.local.set({ [key]: checkbox.checked });
            await browser.runtime.sendMessage({ action: 'WORKSPACE_PIN_MODE_CHANGED' });
        };
    }
    const followCheckbox = document.getElementById('move-tabs-follow-target');
    if (followCheckbox) {
        followCheckbox.checked = visibility.moveTabsFollowTarget === true;
        followCheckbox.onchange = async () => {
            await browser.storage.local.set({ moveTabsFollowTarget: followCheckbox.checked });
        };
    }
    localizePage();
    recoveryWorkspaces = (await browser.storage.local.get('workspaces')).workspaces || [];
    renderRecoveryReport(await browser.runtime.sendMessage({ action: 'GET_RECOVERY_REPORT' }));
    document.getElementById('recovery-acknowledge').onclick = async () => {
        recoveryPanelOpen = false;
        renderRecoveryReport(await browser.runtime.sendMessage({ action: 'ACK_RECOVERY_REPORT' }));
    };
    document.getElementById('recovery-open').onclick = async () => {
        const report = await browser.runtime.sendMessage({ action: 'GET_RECOVERY_REPORT' });
        recoveryPanelOpen = true;
        renderRecoveryReport(report);
        document.getElementById('recovery-report').scrollIntoView({ behavior: 'smooth' });
    };
    browser.storage.onChanged.addListener((changes, area) => {
        if (area === 'local' && changes.workspaces) recoveryWorkspaces = changes.workspaces.newValue || [];
        if (area === 'local' && changes.restoreRecoveryReport) renderRecoveryReport(changes.restoreRecoveryReport.newValue);
    });
    loadShortcuts();
    
    // Init Auto Backup Settings and Language
    browser.storage.local.get(['ui_language', 'autoBackupEnabled', 'autoBackupFrequency', 'autoBackupFreqIsMinutes', 'backupOnStartup', 'autoBackups', 'autoBackupMax', 'autoBackupStorageMax']).then(res => {
        const freqSelect = document.getElementById('auto-backup-frequency');
        const startupCheck = document.getElementById('backup-on-startup');
        const maxInput = document.getElementById('auto-backup-max');
        const storageMaxInput = document.getElementById('auto-backup-storage-max');
        const clearBtn = document.getElementById('clear-all-backups-btn');
        let backups = res.autoBackups || [];

        const LEGACY_HOURS = new Set([1, 3, 6, 8, 12, 24, 72, 168]);
        const VALID_MINUTES = new Set([5, 15, 30, 60, 180, 360, 480, 720, 1440, 4320, 10080]);
        const DEFAULT_MINUTES = 60; // 1 hour

        function toMinutes(raw, isMinutes) {
            const n = parseInt(raw, 10);
            if (!n || n <= 0) return 0;
            if (isMinutes) return n;
            if (LEGACY_HOURS.has(n)) return n * 60;
            return n;
        }

        function applyFrequencyToSelect(minutes) {
            const value = String(minutes);
            let idx = Array.from(freqSelect.options).findIndex(o => o.value === value);
            if (idx < 0) {
                idx = Array.from(freqSelect.options).findIndex(o => o.value === String(DEFAULT_MINUTES));
            }
            if (idx < 0) idx = 1; // first non-"Disabled"
            freqSelect.selectedIndex = idx;
            // Also set .value for browsers that prefer it
            freqSelect.value = freqSelect.options[idx].value;
        }
        
        if (res.autoBackupEnabled === false || parseInt(res.autoBackupFrequency, 10) === 0) {
            applyFrequencyToSelect(0);
        } else {
            let minutes = toMinutes(
                (res.autoBackupFrequency === undefined || res.autoBackupFrequency === null || res.autoBackupFrequency === '')
                    ? DEFAULT_MINUTES
                    : res.autoBackupFrequency,
                !!res.autoBackupFreqIsMinutes
            );
            if (!VALID_MINUTES.has(minutes)) {
                minutes = DEFAULT_MINUTES;
            }
            applyFrequencyToSelect(minutes);
            // Normalize storage so alarm + UI stay in sync (fixes blank select / "Disabled" next backup).
            browser.storage.local.set({
                autoBackupEnabled: true,
                autoBackupFrequency: minutes,
                autoBackupFreqIsMinutes: true
            });
        }
        
        startupCheck.checked = res.backupOnStartup !== undefined ? !!res.backupOnStartup : true;
        maxInput.value = (res.autoBackupMax || 1000).toString();
        storageMaxInput.value = (res.autoBackupStorageMax || 200).toString();
        
        freqSelect.addEventListener('change', () => {
            const val = parseInt(freqSelect.value, 10);
            browser.storage.local.set({
                autoBackupEnabled: val !== 0,
                autoBackupFrequency: val,
                autoBackupFreqIsMinutes: true
            });
            
            // Re-render to update the Next Backup stats
            renderBackups(backups);
        });
        
        startupCheck.addEventListener('change', () => {
            browser.storage.local.set({ backupOnStartup: startupCheck.checked });
        });
        
        document.getElementById('auto-backup-max').addEventListener('input', (e) => {
            const val = parseInt(e.target.value);
            if (val > 10000) e.target.value = 10000;
            if (val < 1) e.target.value = 1;
            
            const statsCountEl = document.getElementById('stats-count');
            if (statsCountEl) {
                statsCountEl.textContent = `${backups.length} / ${e.target.value}`;
            }
        });

        maxInput.addEventListener('change', () => {
            let val = parseInt(maxInput.value);
            if (isNaN(val) || val < 1) val = 1;
            if (val > 10000) val = 10000;
            maxInput.value = val;
            browser.storage.local.set({ autoBackupMax: val });
        });
        
        storageMaxInput.addEventListener('input', (e) => {
            let val = parseInt(e.target.value);
            if (val > 5000) e.target.value = 5000;
            if (val < 1) e.target.value = 1;
            
            renderBackups(backups);
        });

        storageMaxInput.addEventListener('change', () => {
            let val = parseInt(storageMaxInput.value);
            if (isNaN(val) || val < 1) val = 1;
            if (val > 5000) val = 5000;
            storageMaxInput.value = val;
            browser.storage.local.set({ autoBackupStorageMax: val });
        });
        
        const createBtn = document.getElementById('create-backup-now-btn');
        if (createBtn) {
            createBtn.addEventListener('click', () => {
                browser.storage.local.set({ triggerManualBackup: Date.now() });
                showStatus(getMessage('creatingBackup') || "Creating backup...", 'success');
            });
        }
        
        const clearModal = document.getElementById('clear-backups-modal');
        const clearConfirm = document.getElementById('clear-backups-confirm-btn');
        const clearCancel = document.getElementById('clear-backups-cancel-btn');
        
        clearBtn.addEventListener('click', () => {
            clearModal.classList.add('visible');
        });
        
        clearCancel.addEventListener('click', () => {
            clearModal.classList.remove('visible');
        });
        
        clearConfirm.addEventListener('click', () => {
            browser.storage.local.set({ autoBackups: [] }).then(() => {
                renderBackups([]);
                clearModal.classList.remove('visible');
            });
        });
        
        browser.storage.onChanged.addListener((changes, area) => {
            if (area === 'local' && changes.autoBackups) {
                renderBackups(changes.autoBackups.newValue || []);
            }
        });
        // Language Switcher Logic
        const langSelect = document.getElementById('ui-language-select');
        if (res.ui_language) {
            currentLang = res.ui_language;
            langSelect.value = res.ui_language;
        }
        
        langSelect.addEventListener('change', () => {
            const newLang = langSelect.value;
            browser.storage.local.set({ ui_language: newLang, ui_language_set_at: Date.now() }).then(() => {
                showStatus(getMessage('statusSaved') || "Language updated. Reloading...", 'success');
                setTimeout(() => location.reload(), 800);
            });
        });
        
        const list = document.getElementById('auto-backup-list');
        
        function renderBackups(currentBackups) {
            const statsCountEl = document.getElementById('stats-count');
            const statsSizeEl = document.getElementById('stats-size');
            const maxVal = parseInt(document.getElementById('auto-backup-max').value) || 100;
            
            if (statsCountEl) {
                statsCountEl.textContent = `${currentBackups.length} / ${maxVal}`;
            }
            
            const statsOldestEl = document.getElementById('stats-oldest');
            const statsNextEl = document.getElementById('stats-next');
            const freqVal = parseInt(document.getElementById('auto-backup-frequency').value) || 0;
            
            if (statsOldestEl) {
                if (currentBackups.length > 0) {
                    const oldestTime = currentBackups[0].timestamp; // oldest is at index 0 because reverse is done later
                    statsOldestEl.textContent = formatBackupDate(oldestTime);
                } else {
                    statsOldestEl.textContent = getMessage('na') || 'N/A';
                }
            }
            
            if (statsNextEl) {
                if (freqVal === 0) {
                    statsNextEl.textContent = getMessage('disabled') || 'Disabled';
                } else {
                    const updateNextFromAlarm = async () => {
                        try {
                            if (browser.alarms && browser.alarms.get) {
                                const alarm = await browser.alarms.get('autoBackupAlarm');
                                if (alarm && alarm.scheduledTime) {
                                    statsNextEl.textContent = formatBackupDate(alarm.scheduledTime);
                                    return;
                                }
                            }
                        } catch (e) {}
                        if (currentBackups.length > 0) {
                            const newestTime = currentBackups[currentBackups.length - 1].timestamp;
                            // freqVal is minutes
                            const nextTimeMs = newestTime + (freqVal * 60 * 1000);
                            statsNextEl.textContent = formatBackupDate(nextTimeMs);
                        } else {
                            statsNextEl.textContent = getMessage('na') || 'N/A';
                        }
                    };
                    updateNextFromAlarm();
                }
            }
            
            let totalSizeBytes = 0;
            
            if (currentBackups.length === 0) {
                list.innerHTML = '';
                const emptyDiv = document.createElement('div');
                emptyDiv.style.padding = '15px';
                emptyDiv.style.color = '#888';
                emptyDiv.style.fontSize = '14px';
                emptyDiv.setAttribute('data-i18n', 'noBackupsFound');
                emptyDiv.textContent = getMessage('noBackupsFound') || "No backups found";
                list.appendChild(emptyDiv);
                if (statsSizeEl) {
                    const maxStorageMB = parseInt(document.getElementById('auto-backup-storage-max').value) || 200;
                    statsSizeEl.textContent = `0 / ${maxStorageMB} MB`;
                }
            } else {
                list.innerHTML = '';
                // Render all backups in reverse chronological order
                const sortedBackups = [...currentBackups].reverse();
                sortedBackups.forEach((b, idx) => {
                    const item = document.createElement('div');
                    item.style.padding = '10px 15px';
                    item.style.borderBottom = '1px solid #333';
                    item.style.display = 'flex';
                    item.style.justifyContent = 'space-between';
                    item.style.alignItems = 'center';
                    item.style.fontSize = '14px';
                    
                    const wsCount = b.workspaces ? b.workspaces.length : 0;
                    let tabCount = 0;
                    if (b.tabs) {
                        Object.values(b.tabs).forEach(tabsArr => { tabCount += tabsArr.length; });
                    }
                    
                    // Calculate size
                    const jsonStr = JSON.stringify(b);
                    const blobSize = new Blob([jsonStr]).size;
                    totalSizeBytes += blobSize;
                    const sizeKB = (blobSize / 1024).toFixed(1);
                    const sizeTxt = `${sizeKB} ${getMessage('backupSizeKB') || 'KB'}`;
                    
                    const wsText = getMessage('wsCount') || 'Workspaces';
                    const tabsText = getMessage('tabsCount') || 'Tabs';
                    
                    const infoDiv = document.createElement('div');
                    const titleStrong = document.createElement('strong');
                    titleStrong.textContent = formatBackupDate(b.timestamp);
                    infoDiv.appendChild(titleStrong);
                    infoDiv.appendChild(document.createElement('br'));
                    const titleSpan = document.createElement('span');
                    titleSpan.style.color = '#888';
                    titleSpan.style.fontSize = '12px';
                    titleSpan.textContent = `${wsText}: ${wsCount} | ${tabsText}: ${tabCount} | ${sizeTxt}`;
                    infoDiv.appendChild(titleSpan);
                    
                    const actionDiv = document.createElement('div');
                    actionDiv.style.display = 'flex';
                    actionDiv.style.gap = '8px';
                    
                    const downloadBtn = document.createElement('button');
                    downloadBtn.className = 'btn';
                    downloadBtn.style.padding = '4px 8px';
                    downloadBtn.style.fontSize = '12px';
                    downloadBtn.textContent = getMessage('downloadBackup') || 'Download';
                    downloadBtn.onclick = () => {
                        const blob = new Blob([jsonStr], { type: "application/json" });
                        const url = URL.createObjectURL(blob);
                        const a = document.createElement('a');
                        a.href = url;
                        const dateStr = new Date(b.timestamp).toISOString().replace(/[:.]/g, '-').slice(0, 19);
                        a.download = `workspaces-backup-${dateStr}.json`;
                        document.body.appendChild(a);
                        a.click();
                        document.body.removeChild(a);
                        URL.revokeObjectURL(url);
                    };
                    
                    const restoreBtn = document.createElement('button');
                    restoreBtn.className = 'btn btn-primary';
                    restoreBtn.style.padding = '4px 8px';
                    restoreBtn.style.fontSize = '12px';
                    restoreBtn.textContent = getMessage('restoreBtn') || 'Restore';
                    restoreBtn.onclick = () => {
                        browser.storage.local.set({ triggerManualBackup: Date.now() });
                        showStatus(getMessage('creatingBackup') || "Creating backup...", 'success');
                        setTimeout(() => handleImportData(b), 300);
                    };
                    
                    const deleteBtn = document.createElement('button');
                    deleteBtn.className = 'btn btn-danger';
                    deleteBtn.style.padding = '4px 8px';
                    deleteBtn.style.fontSize = '12px';
                    deleteBtn.textContent = getMessage('deleteBackup') || 'Delete';
                    deleteBtn.onclick = () => {
                        const realIdx = currentBackups.indexOf(b);
                        if (realIdx > -1) {
                            currentBackups.splice(realIdx, 1);
                            browser.storage.local.set({ autoBackups: currentBackups }).then(() => {
                                renderBackups(currentBackups);
                            });
                        }
                    };
                    
                    actionDiv.appendChild(restoreBtn);
                    actionDiv.appendChild(downloadBtn);
                    actionDiv.appendChild(deleteBtn);
                    
                    item.appendChild(infoDiv);
                    item.appendChild(actionDiv);
                    list.appendChild(item);
                });
                
                if (statsSizeEl) {
                    const maxStorageMB = parseInt(document.getElementById('auto-backup-storage-max').value) || 200;
                    const mbSize = (totalSizeBytes / 1024 / 1024).toFixed(2);
                    statsSizeEl.textContent = `${mbSize} / ${maxStorageMB} MB`;
                }
            }
        }
        
        renderBackups(backups);
    });
});

browser.runtime.onMessage.addListener((message) => {
    if ((message.action === 'SYNC_BREATH' || message.action === 'SYNC_ACTIVITY') && window.SyncBreath) {
        window.SyncBreath.playFromSyncMessage(message);
        return;
    }
    // Sync apply uses breath + toast from SYNC_ACTIVITY — not the fullscreen overlay.
    if (message.action === 'SYNC_APPLY_PROGRESS') {
        return;
    }
    if (message.action === 'SYNC_APPLY_PROMPT') {
        ensureSyncI18n().then(() => showSyncApplyPrompt(message.pendingApply));
        return;
    }
    if (message.action === 'SYNC_STATE_CHANGED') {
        ensureSyncI18n().then(() => renderSyncState(message.state));
        return;
    }
    if (message.action === 'SYNC_CONFLICT' || message.action === 'SYNC_JOIN') {
        showSyncConflictModal(message.join || message.conflict);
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

// --- Firefox Sync UI (1.17) -----------------------------------------------------------

const SYNC_ERROR_KEYS = {
    QUOTA: 'syncErrorQuota',
    NOT_SIGNED_IN: 'syncErrorNotSignedIn',
    UNAVAILABLE: 'syncErrorNotSignedIn',
    INCOMPLETE: 'syncErrorGeneric',
    READ_FAILED: 'syncErrorGeneric',
    WRITE_FAILED: 'syncErrorGeneric',
    APPLY_FAILED: 'syncErrorGeneric',
    NOT_JOINED: 'syncErrorGeneric',
    REMOTE_EXISTS: 'syncErrorGeneric'
};

let syncUiState = null;
// --- 1.18: i18n readiness + live sync cycle -------------------------------------------
//
// 1.17 bug: this block had its own DOMContentLoaded listener that rendered BEFORE
// `initI18n()` from the main listener resolved, so getMessage() fell back to
// browser.i18n (the browser locale, not the chosen UI language) and `currentLang` was
// still 'auto', which made dates come out in the browser's locale too.
let syncI18nReady = null;

function ensureSyncI18n() {
    if (!syncI18nReady) {
        syncI18nReady = (async () => {
            if (window.initI18n) {
                try { await window.initI18n(); } catch (e) { /* fall back to browser locale */ }
            }
            try {
                const res = await browser.storage.local.get('ui_language');
                if (res && res.ui_language) currentLang = res.ui_language;
            } catch (e) { /* keep 'auto' */ }
        })();
    }
    return syncI18nReady;
}

let syncPrefsBound = false;

function formatSyncTime(ts) {
    if (!ts) return getMessage('syncNever') || 'Never';
    const langCode = ((currentLang === 'auto' ? navigator.language : currentLang) || 'en').replace('_', '-');
    try {
        return new Intl.DateTimeFormat(langCode, {
            year: 'numeric', month: 'long', day: 'numeric',
            hour: '2-digit', minute: '2-digit'
        }).format(new Date(ts));
    } catch (e) {
        return new Date(ts).toLocaleString();
    }
}

function renderSyncState(state) {
    if (!state) return;
    syncUiState = state;

    const checkbox = document.getElementById('sync-enabled');
    const preparedEl = document.getElementById('sync-last-prepared');
    const rawSizeEl = document.getElementById('sync-raw-size');
    const packedSizeEl = document.getElementById('sync-packed-size');
    const ratioEl = document.getElementById('sync-compression');
    const statusEl = document.getElementById('sync-info-status');
    const errorEl = document.getElementById('sync-error-line');
    if (!checkbox) return;

    checkbox.checked = !!state.enabled;
    checkbox.disabled = !state.available;

    if (state.prefs) {
        const t = document.getElementById('sync-pref-theme');
        const l = document.getElementById('sync-pref-language');
        const s = document.getElementById('sync-pref-sidebar');
        const u = document.getElementById('sync-pref-ui');
        const g = document.getElementById('sync-pref-logs');
        if (t) t.checked = !!state.prefs.theme;
        if (l) l.checked = !!state.prefs.language;
        if (s) s.checked = !!(state.prefs.sidebar !== undefined ? state.prefs.sidebar : state.prefs.sidebarUi);
        if (u) u.checked = !!(state.prefs.uiSettings !== undefined ? state.prefs.uiSettings : state.prefs.sidebarUi);
        if (g) g.checked = state.prefs.actionLogs !== false;
    }

    let statusKey = state.enabled ? 'syncStatusOn' : 'syncStatusOff';
    let statusColor = state.enabled ? '#4caf50' : '#888';
    if (!state.available) {
        statusKey = 'syncFailed';
        statusColor = '#ff5555';
    } else if (state.status === 'syncing') {
        statusKey = 'syncStatusSyncing';
        statusColor = '#ccc';
    } else if (state.status === 'waiting') {
        statusKey = 'syncLiveReceived';
        statusColor = '#ccc';
    } else if (state.status === 'join' || state.join || state.conflict) {
        statusKey = 'syncJoinTitle';
        statusColor = '#ff9400';
    } else if (state.status === 'error') {
        statusKey = 'syncFailed';
        statusColor = '#ff5555';
    } else if (!state.enabled) {
        statusKey = 'syncStatusOff';
        statusColor = '#888';
    }

    if (statusEl) {
        statusEl.textContent = getMessage(statusKey) || statusKey;
        statusEl.style.color = statusColor;
    }
    if (preparedEl) preparedEl.textContent = formatSyncTime(state.lastPreparedAt);
    const stats = state.lastTransferStats;
    const formatBytes = (bytes) => `${(bytes / 1024).toFixed(1)} KB`;
    if (rawSizeEl) rawSizeEl.textContent = stats ? formatBytes(stats.rawBytes) : '—';
    if (packedSizeEl) packedSizeEl.textContent = stats ? formatBytes(stats.packedBytes) : '—';
    if (ratioEl) {
        const reduction = stats && stats.rawBytes > 0
            ? Math.round((1 - stats.packedBytes / stats.rawBytes) * 100)
            : null;
        ratioEl.textContent = reduction === null ? '—' : `${reduction}%`;
    }

    if (errorEl) {
        if (!state.available) {
            errorEl.textContent = getMessage('syncErrorNotSignedIn') || '';
            errorEl.style.display = 'block';
        } else if (state.lastError) {
            const key = SYNC_ERROR_KEYS[state.lastError] || 'syncErrorGeneric';
            errorEl.textContent = getMessage(key) || state.lastError;
            errorEl.style.display = 'block';
        } else {
            errorEl.style.display = 'none';
            errorEl.textContent = '';
        }
    }

    if (state.pendingApply) showSyncApplyPrompt(state.pendingApply);

    if (state.join || state.conflict) showSyncConflictModal(state.join || state.conflict);
    refreshSyncQuota();
    refreshSyncDevices();
}

async function refreshSyncQuota() {
    const el = document.getElementById('sync-quota');
    const recordsEl = document.getElementById('sync-storage-records');
    if (!el) return;
    try {
        const usage = await browser.runtime.sendMessage({ action: 'SYNC_GET_QUOTA' });
        if (!usage || !usage.total) {
            el.textContent = '—';
            return;
        }
        const used = (usage.used / 1024).toFixed(1);
        const total = Math.round(usage.total / 1024);
        el.textContent = getMessage('syncQuotaValue', [used, total]) || `${used} KB of ${total} KB`;
        if (recordsEl) {
            recordsEl.textContent = usage.documentValid
                ? (getMessage('syncStorageRecords', [usage.tabs, usage.workspaces,
                    (usage.urlTombstones || 0) + (usage.workspaceTombstones || 0)]) ||
                    `${usage.tabs} tabs · ${usage.workspaces} workspaces · ${(usage.urlTombstones || 0) + (usage.workspaceTombstones || 0)} deletion records`)
                : '—';
        }
    } catch (e) {
        el.textContent = '—';
        if (recordsEl) recordsEl.textContent = '';
    }
}

let syncDevicesSignature = null;

async function refreshSyncDevices() {
    const list = document.getElementById('sync-devices-list');
    if (!list) return;

    const renderEmpty = (text) => {
        const empty = document.createElement('div');
        empty.className = 'info-text';
        empty.style.padding = '12px';
        empty.textContent = text;
        list.replaceChildren(empty);
    };

    try {
        const res = await browser.runtime.sendMessage({ action: 'SYNC_GET_DEVICES' });
        const devices = (res && res.devices) || [];

        // lastSeen is deliberately rounded to the minute: a second-by-second timestamp would
        // invalidate the signature on every cycle and defeat the whole point.
        const signature = JSON.stringify(devices.map((d) => [
            d.id, d.label, d.status, d.isSelf, Math.floor((d.joinedAt || 0) / 60000),
            Math.floor((d.lastReceivedAt || 0) / 60000), Math.floor((d.lastSeen || 0) / 60000)
        ])) + '|' + (currentLang || '');
        if (signature === syncDevicesSignature) return;
        syncDevicesSignature = signature;

        if (!devices.length) {
            renderEmpty(getMessage('syncDevicesEmpty') || 'No devices yet.');
            return;
        }

        const rows = devices.map((d) => {
            const statusKey = ({
                synced: 'syncDeviceSynced',
                pending_leave: 'syncDevicePendingLeave',
                pending_join: 'syncDevicePendingJoin',
                left: 'syncDeviceLeft'
            })[d.status] || 'syncDeviceSynced';
            const statusColor = d.status === 'pending_leave' ? '#ff9400' : '#888';

            const row = document.createElement('div');
            row.className = 'sync-device-row';
            row.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:10px;padding:10px 12px;border-bottom:1px solid #333;';

            const info = document.createElement('div');
            info.style.minWidth = '0';

            const labelEl = document.createElement('div');
            labelEl.style.cssText = 'color:#ddd;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;';
            const label = String(d.label || '');
            labelEl.textContent = d.isSelf
                ? `${label} (${getMessage('syncThisDevice') || 'this device'})`
                : label;

            const meta = document.createElement('div');
            meta.style.fontSize = '12px';
            meta.style.color = statusColor;
            meta.style.marginTop = '2px';
            const details = [
                `${getMessage('syncDeviceAdded') || 'Added'} · ${d.joinedAt ? formatSyncTime(d.joinedAt) : '—'}`
            ];
            if (!d.isSelf) {
                details.push(`${getMessage('syncDeviceLastUpdate') || 'Last update received'} · ${d.lastReceivedAt ? formatSyncTime(d.lastReceivedAt) : '—'}`);
            }
            meta.textContent = `${getMessage(statusKey) || d.status}\n${details.join('\n')}`;
            meta.style.whiteSpace = 'pre-line';

            info.appendChild(labelEl);
            info.appendChild(meta);

            const actions = document.createElement('div');
            actions.className = 'sync-device-actions';

            // One clear action per row, depending on the device state:
            //   this device            -> Disconnect (turns sync off here, immediately)
            //   other, synced/joining  -> Disconnect (sync turns off there when it is next online)
            //   other, waiting         -> Remove now (stop waiting; for lost/unused devices)
            //   other, not syncing     -> Remove from list (tidy up; it re-registers if re-enabled)
            const addAction = (textKey, fallback, danger, confirmText, action) => {
                const btn = document.createElement('button');
                btn.type = 'button';
                btn.className = danger ? 'sync-device-btn danger' : 'sync-device-btn';
                btn.textContent = getMessage(textKey) || fallback;
                btn.addEventListener('click', () => {
                    showConfirmModal(btn.textContent, confirmText, async () => {
                        await browser.runtime.sendMessage({ action, deviceId: d.id });
                        syncDevicesSignature = null;
                        refreshSyncDevices();
                        requestSyncState();
                    });
                });
                actions.appendChild(btn);
            };

            if (d.isSelf) {
                if (d.status !== 'left') {
                    addAction('syncLeaveDevice', 'Disconnect', false,
                        getMessage('syncLeaveConfirmSelf') || '', 'SYNC_LEAVE_DEVICE');
                }
            } else if (d.status === 'pending_leave') {
                addAction('syncForceRemove', 'Remove now', true,
                    getMessage('syncForceRemoveConfirm', [label]) || '', 'SYNC_FORCE_REMOVE_DEVICE');
            } else if (d.status === 'left') {
                addAction('syncForgetDevice', 'Remove from list', false,
                    getMessage('syncForgetConfirm', [label]) || '', 'SYNC_FORGET_DEVICE');
            } else {
                addAction('syncLeaveDevice', 'Disconnect', false,
                    getMessage('syncLeaveConfirmOther', [label]) || '', 'SYNC_LEAVE_DEVICE');
            }

            row.appendChild(info);
            row.appendChild(actions);
            return row;
        });

        list.replaceChildren(...rows);
    } catch (e) {
        // Keep whatever is on screen: a transient message failure is not "no devices".
        if (!syncDevicesSignature) renderEmpty('—');
    }
}

async function requestSyncState() {
    await ensureSyncI18n();
    try {
        const res = await browser.runtime.sendMessage({ action: 'SYNC_GET_STATE' });
        if (res && res.state) renderSyncState(res.state);
    } catch (e) { /* background not ready yet */ }
}

function showSyncConflictModal(conflict) {
    const modal = document.getElementById('sync-conflict-modal');
    if (!modal || !conflict || modal.classList.contains('visible')) return;

    const localEl = document.getElementById('sync-conflict-local');
    const remoteEl = document.getElementById('sync-conflict-remote');
    if (localEl) {
        localEl.textContent = getMessage('syncLocalSummary', [conflict.local.workspaces, conflict.local.tabs]) ||
            `This device: ${conflict.local.workspaces} / ${conflict.local.tabs}`;
    }
    if (remoteEl) {
        remoteEl.textContent = getMessage('syncRemoteSummary', [conflict.remote.workspaces, conflict.remote.tabs]) ||
            `Synced copy: ${conflict.remote.workspaces} / ${conflict.remote.tabs}`;
    }

    modal.classList.add('visible');

    const close = () => modal.classList.remove('visible');

    const resolve = (resolution, destructive) => {
        const run = async () => {
            close();
            if (resolution !== 'LOCAL') {
                const overlay = document.getElementById('restore-progress-overlay');
                const title = document.getElementById('restore-progress-title');
                if (title) title.textContent = getMessage('syncApplying') || 'Applying synced data...';
                if (overlay) overlay.style.display = 'flex';
            }
            const res = await browser.runtime.sendMessage({ action: 'SYNC_RESOLVE_JOIN', resolution });
            const overlay = document.getElementById('restore-progress-overlay');
            if (overlay) overlay.style.display = 'none';
            if (res && res.success) {
                showStatus(getMessage('syncSuccess') || 'Sync complete', 'success');
            } else {
                const key = SYNC_ERROR_KEYS[res && res.error] || 'syncFailed';
                showStatus(getMessage(key) || 'Sync failed', 'error');
            }
            requestSyncState();
        };

        if (destructive) {
            showConfirmModal(
                getMessage('syncJoinTitle') || 'Join Firefox Sync',
                getMessage('syncApplyWarning') || '',
                run
            );
        } else {
            run();
        }
    };

    document.getElementById('sync-use-remote-btn').onclick = () => resolve('REMOTE', true);
    document.getElementById('sync-use-local-btn').onclick = () => resolve('LOCAL', true);
    document.getElementById('sync-merge-btn').onclick = () => resolve('MERGE', true);
    document.getElementById('sync-conflict-cancel-btn').onclick = () => {
        close();
        browser.runtime.sendMessage({ action: 'SYNC_DISMISS_JOIN' }).catch(() => {});
        requestSyncState();
    };
    modal.onclick = (e) => {
        if (e.target === modal) {
            close();
            browser.runtime.sendMessage({ action: 'SYNC_DISMISS_JOIN' }).catch(() => {});
        }
    };
}


// --- 1.19: apply prompt + progress ----------------------------------------------------
let syncApplyModalOpen = false;

function showSyncApplyPrompt(pending) {
    if (!pending) return;
    const modal = document.getElementById('sync-apply-modal');
    if (!modal || syncApplyModalOpen) return;
    syncApplyModalOpen = true;

    const counts = document.getElementById('sync-apply-counts');
    if (counts) {
        counts.textContent = getMessage('syncApplyCounts', [pending.adds, pending.removes]) ||
            `+${pending.adds} / -${pending.removes}`;
    }

    modal.classList.add('visible');
    const close = () => {
        modal.classList.remove('visible');
        syncApplyModalOpen = false;
    };

    document.getElementById('sync-apply-yes-btn').onclick = async () => {
        close();
        const res = await browser.runtime.sendMessage({ action: 'SYNC_CONFIRM_APPLY' });
        if (res && res.success) {
            showStatus(getMessage('syncToastPulled') || '', 'success');
        } else {
            showStatus(getMessage('syncFailed') || '', 'error');
        }
        requestSyncState();
    };
    document.getElementById('sync-apply-later-btn').onclick = async () => {
        close();
        await browser.runtime.sendMessage({ action: 'SYNC_SNOOZE_APPLY' });
        showStatus(getMessage('syncApplySnoozed') || '', 'success');
        requestSyncState();
    };
    document.getElementById('sync-apply-disable-btn').onclick = () => {
        close();
        showConfirmModal(
            getMessage('syncTitle') || 'Firefox Sync',
            getMessage('syncDisableConfirm') || '',
            async () => {
                const checkbox = document.getElementById('sync-enabled');
                if (checkbox) checkbox.checked = false;
                await browser.runtime.sendMessage({ action: 'SYNC_SET_ENABLED', enabled: false });
                showStatus(getMessage('syncDisabledToast') || '', 'success');
                requestSyncState();
            }
        );
    };
    modal.onclick = (e) => { if (e.target === modal) close(); };
}

function bindSyncPrefChecks() {
    if (syncPrefsBound) return;
    syncPrefsBound = true;
    const map = [
        ['sync-pref-theme', 'theme'],
        ['sync-pref-language', 'language'],
        ['sync-pref-sidebar', 'sidebar'],
        ['sync-pref-ui', 'uiSettings'],
        ['sync-pref-logs', 'actionLogs']
    ];
    for (const [id, key] of map) {
        const el = document.getElementById(id);
        if (!el) continue;
        el.addEventListener('change', async () => {
            const prefs = {
                theme: !!(document.getElementById('sync-pref-theme') && document.getElementById('sync-pref-theme').checked),
                language: !!(document.getElementById('sync-pref-language') && document.getElementById('sync-pref-language').checked),
                sidebar: !!(document.getElementById('sync-pref-sidebar') && document.getElementById('sync-pref-sidebar').checked),
                uiSettings: !!(document.getElementById('sync-pref-ui') && document.getElementById('sync-pref-ui').checked),
                actionLogs: !!(document.getElementById('sync-pref-logs') && document.getElementById('sync-pref-logs').checked)
            };
            await browser.runtime.sendMessage({ action: 'SYNC_SET_PREFS', prefs });
        });
    }
}

async function initSyncUi() {
    await ensureSyncI18n();
    const checkbox = document.getElementById('sync-enabled');
    if (!checkbox) return;

    bindSyncPrefChecks();

    checkbox.addEventListener('change', async () => {
        const enabled = checkbox.checked;

        const apply = async () => {
            const res = await browser.runtime.sendMessage({ action: 'SYNC_SET_ENABLED', enabled });
            showStatus(
                getMessage(enabled ? 'syncEnabledToast' : 'syncDisabledToast') || '',
                'success'
            );
            if (res && res.pull && (res.pull.join || res.pull.conflict)) {
                showSyncConflictModal(res.pull.join || res.pull.conflict);
            }
            requestSyncState();
        };

        if (!enabled) {
            checkbox.checked = true;
            showConfirmModal(
                getMessage('syncTitle') || 'Firefox Sync',
                getMessage('syncDisableConfirm') || '',
                () => {
                    checkbox.checked = false;
                    apply();
                }
            );
            return;
        }
        apply();
    });

    await requestSyncState();

    if (window.SyncBreath) {
        window.SyncBreath.ensureRoot();
        window.SyncBreath.loadTheme();
        window.SyncBreath.bindSwatches(document.getElementById('sync-breath-swatches'));
    }
}

document.addEventListener('DOMContentLoaded', () => { initSyncUi(); });
