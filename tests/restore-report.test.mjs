import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';
const source = readFileSync(new URL('../background.js', import.meta.url), 'utf8');
const start = source.indexOf('let recoveryReportQueue =');
const end = source.indexOf('// Restore/import pipeline.', start);
assert.ok(start >= 0 && end > start);
let data = {};
const sandbox = {
    Promise, Set, isRestoringData: false,
    workspaces: [{ id: 'ws', name: 'Work' }], tabWorkspaceMap: { 3: 'ws' },
    browser: {
        storage: { local: { async get() { return structuredClone(data); }, async set(value) { Object.assign(data, structuredClone(value)); } } },
        runtime: { getURL(path) { return `moz-extension://test/${path}`; } },
        tabs: { async query() { return [{ id: 3, url: 'moz-extension://test/restore-unavailable.html' }]; } },
        sessions: { async getTabValue() { return 'file:///C:/Documents/test.pdf'; } }
    }
};
vm.createContext(sandbox);
vm.runInContext(source.slice(start, end), sandbox);
let report = await sandbox.readRecoveryReport();
assert.equal(report.items.length, 1);
assert.equal(report.items[0].url, 'file:///C:/Documents/test.pdf');
assert.equal(report.items[0].workspace, 'Work');
assert.equal(report.unread, true);
await Promise.all([
    sandbox.updateRecoveryReport(async r => { r.unread = false; }),
    sandbox.updateRecoveryReport(async r => { r.items.push({ url: 'file:///second.pdf' }); r.unread = true; })
]);
report = await sandbox.readRecoveryReport();
assert.equal(report.items.length, 2, 'updates are serialized without losing addresses');
assert.equal(report.unread, true, 'a newer import restores notification');
await sandbox.updateRecoveryReport(async r => { r.unread = false; });
report = await sandbox.readRecoveryReport();
assert.equal(report.items.length, 2, 'reviewing preserves addresses');
assert.equal(report.unread, false);
console.log('recovery report migration, serialization and review passed');
