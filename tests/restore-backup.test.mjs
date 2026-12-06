import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';

const source = readFileSync(new URL('../background.js', import.meta.url), 'utf8');
const start = source.indexOf('async function createGroupBackupSnapshot()');
const end = source.indexOf('\nasync function createAutoBackup', start);
assert.ok(start >= 0 && end > start);
const tabs = [
    { id: 1, url: 'moz-extension://test/restore-unavailable.html' },
    { id: 2, url: 'http://localhost:3000/' }
];
let savedUrl = 'file:///C:/Documents/test%20file.pdf';
const context = vm.createContext({
    Date, Promise, structuredClone,
    workspaces: [{ id: 'work' }], tabWorkspaceMap: { 1: 'work', 2: 'work' },
    browser: {
        tabs: { async query() { return tabs; } },
        runtime: { getURL(path) { return `moz-extension://test/${path}`; } },
        sessions: { async getTabValue() { return savedUrl; } },
        storage: { local: { async get() { return { restoreRecoveryReport: { items: [
            { pending: true, workspaceId: 'work', url: 'file:///pending.pdf', group: { id: 'g1', title: 'Docs', color: 'blue' } },
            { pending: true, workspaceId: 'work', url: 'file:///pending2.pdf', group: { id: 'g1', title: 'Docs', color: 'blue' } }
        ] } }; } } }
    },
    WorkspacesGroupSnapshot: { create() { return { async capture(input) { return { tabs: { work: input.map(tab => ({ url: tab.url })) }, groups: [] }; } }; } }
});
vm.runInContext(source.slice(start, end), context);
const backup = await context.createGroupBackupSnapshot();
assert.equal(backup.tabs.work[0].url, savedUrl, 'future backups retain the original local file URL');
assert.equal(backup.tabs.work[1].url, 'http://localhost:3000/');
assert.equal(backup.tabs.work[2].url, 'file:///pending.pdf');
assert.equal(backup.tabs.work[2].groupRef, backup.tabs.work[3].groupRef);
assert.equal(backup.groups[0].title, 'Docs');
savedUrl = null;
await assert.rejects(() => context.createGroupBackupSnapshot(), /Missing saved restore URL/, 'missing recovery data never silently overwrites the original URL');
console.log('restore backup preservation passed');
