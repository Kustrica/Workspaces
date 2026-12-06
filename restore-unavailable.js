(async () => {
    await window.initI18n();
    const text = (id, key) => { document.getElementById(id).textContent = getMessage(key); };
    text('title', 'restoreManualTitle');
    text('explanation', 'restoreManualExplanation');
    text('label', 'restoreManualAddress');
    text('select', 'restoreManualSelect');
    text('instruction', 'restoreManualInstruction');
    text('open-settings', 'syncOpenOptions');
    const field = document.getElementById('address');
    try {
        const tab = await browser.tabs.getCurrent();
        const url = await browser.sessions.getTabValue(tab.id, 'workspacesRestoreUrl');
        field.value = typeof url === 'string' && url ? url : getMessage('restoreManualMissing');
    } catch (_) {
        field.value = getMessage('restoreManualMissing');
    }
    document.getElementById('select').addEventListener('click', () => { field.focus(); field.select(); });
    document.getElementById('open-settings').addEventListener('click', () => browser.runtime.openOptionsPage());
})();
