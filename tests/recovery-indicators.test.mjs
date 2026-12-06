import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';
const source = readFileSync(new URL('../background.js', import.meta.url), 'utf8');
const start = source.indexOf('function updateSyncActionBadge()');
const end = source.indexOf('async function persistSyncState()', start);
assert.ok(start >= 0 && end > start);
const calls = [];
let handler;
let resolveInitial;
const initial = new Promise(resolve => { resolveInitial = resolve; });
class FakeImage { set src(value) { queueMicrotask(() => this.onload()); } }
const context = vm.createContext({
    Promise, Math, Image: FakeImage,
    recoveryAttentionUnread: false, recoveryAttentionRevision: 0,
    actionBadgeQueue: Promise.resolve(), sidebarIconQueue: Promise.resolve(),
    pendingSyncJoin: null, pendingSyncApply: null, syncStatus: 'idle',
    getMessage(key) { return key; },
    document: { createElement() { return { getContext() { return { drawImage(){}, beginPath(){}, arc(){}, fill(){}, getImageData(){ return {}; } }; } }; } },
    browser: {
        action: { async setBadgeText(x){calls.push(['text',x.text]);}, async setBadgeBackgroundColor(x){calls.push(['color',x.color]);}, async setTitle(x){calls.push(['title',x.title]);} },
        sidebarAction: { async setIcon(x){calls.push(['sidebar',x.path || 'dot']);} },
        runtime: { getURL(x){return x;} },
        storage: { local: { get(){return initial;} }, onChanged: { addListener(fn){handler=fn;} } }
    }
});
vm.runInContext(source.slice(start, end), context);
handler({ restoreRecoveryReport: { newValue: { unread: true } } }, 'local');
resolveInitial({ restoreRecoveryReport: { unread: false } });
await new Promise(r=>setTimeout(r,10));
assert.ok(calls.some(([type,value])=>type==='text' && value==='•'), 'recovery is visible in toolbar');
assert.ok(calls.some(([type,value])=>type==='sidebar' && value==='dot'), 'recovery is visible in sidebar icon');
context.pendingSyncJoin = {};
handler({ restoreRecoveryReport: { newValue: { unread: false } } }, 'local');
await new Promise(r=>setTimeout(r,10));
assert.deepEqual(calls.filter(([type])=>type==='text').at(-1), ['text','!'], 'sync warning returns after recovery dismissal');
assert.deepEqual(calls.filter(([type])=>type==='sidebar').at(-1), ['sidebar','icons/main1-200.png']);
context.pendingSyncJoin = null;
await context.updateSyncActionBadge();
assert.deepEqual(calls.filter(([type])=>type==='text').at(-1), ['text','']);
console.log('recovery indicators and sync priority passed');
