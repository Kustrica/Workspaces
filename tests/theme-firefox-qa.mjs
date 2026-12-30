// Real Firefox QA for workspace theming across Dark, Alpenglow (static images/gradients), and Default themes.
// Usage: node tests/theme-firefox-qa.mjs [firefox executable]
import { mkdtemp, cp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve, join } from 'node:path';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import assert from 'node:assert/strict';

const root = resolve(import.meta.dirname, '..');
const firefox = process.argv[2] || 'C:/Program Files/Mozilla Firefox/firefox.exe';

const SCENARIOS = [
    { name: 'dark', activeThemeId: 'firefox-compact-dark@mozilla.org', expectDark: true },
    { name: 'alpenglow', activeThemeId: 'firefox-alpenglow@mozilla.org' },
    { name: 'default', activeThemeId: 'default-theme@mozilla.org', expectDark: null }
];

async function runScenario(scenario) {
    const temp = await mkdtemp(join(tmpdir(), `workspaces-theme-qa-${scenario.name}-`));
    const extension = join(temp, 'extension');
    let report = null;
    let resolveDone;
    const done = new Promise(r => { resolveDone = r; });

    const server = createServer((req, res) => {
        res.setHeader('Access-Control-Allow-Origin', '*');
        if (req.url === '/report') {
            let body = '';
            req.on('data', d => { body += d; });
            req.on('end', () => {
                report = JSON.parse(body);
                res.end('ok');
                resolveDone();
            });
        } else {
            res.end('ok');
        }
    });
    await new Promise(r => server.listen(0, '127.0.0.1', r));
    const base = `http://127.0.0.1:${server.address().port}`;

    let child;
    try {
        await cp(root, extension, {
            recursive: true,
            filter: source => {
                const rel = source.slice(root.length).replaceAll('\\', '/');
                if (rel === '/icons/workspace-picker') return false;
                return !/^\/(\.git|\.project|\.codebase-memory|handoff|answer|tests|tools|web-ext-artifacts)(\/|$)/.test(rel);
            }
        });

        const manifest = JSON.parse(await readFile(join(extension, 'manifest.json'), 'utf8'));
        manifest.background.scripts.push('qa-theme-bg.js');
        manifest.host_permissions = [base + '/*'];
        await writeFile(join(extension, 'manifest.json'), JSON.stringify(manifest));

        await writeFile(join(extension, 'qa-theme-bg.js'), `
(async () => {
    const post = async (data) => {
        await fetch(${JSON.stringify(base + '/report')}, { method: 'POST', body: JSON.stringify(data) });
    };
    try {
        await initReadyPromise;
        const wins = await browser.windows.getAll({ windowTypes: ['normal'] });
        const winId = wins[0].id;

        const baseThemeInitial = await browser.theme.getCurrent(winId);
        const capturedState = {
            userBaseFirefoxTheme,
            devicePrefersDark
        };

        // 1. Apply fx_flame with Full regions
        workspaces = [{ id: 'ws_qa', name: 'QA', theme: { id: 'fx_flame', mode: 'dark' } }];
        currentWorkspaceId = 'ws_qa';
        workspaceThemeParts = { ...WorkspacesThemes.DEFAULT_THEME_PARTS };
        await applyActiveWorkspaceTheme(winId);
        await new Promise(r => setTimeout(r, 200));
        const afterFull = await browser.theme.getCurrent(winId);

        // 2. Partial region: uncheck urlbar (urlbar: false)
        workspaceThemeParts = { frame: true, tabs: true, toolbar: true, urlbar: false, sidebar: true, popup: true };
        await applyActiveWorkspaceTheme(winId);
        await new Promise(r => setTimeout(r, 200));
        const afterNoUrlbar = await browser.theme.getCurrent(winId);

        // 3. Sidebar-only mode (all chrome regions unchecked) -> browser chrome must match original Firefox theme
        workspaceThemeParts = { frame: false, tabs: false, toolbar: false, urlbar: false, sidebar: true, popup: false };
        await applyActiveWorkspaceTheme(winId);
        await new Promise(r => setTimeout(r, 200));
        const afterSidebarOnly = await browser.theme.getCurrent(winId);

        // 4. Re-apply Full, then Disable workspace theme (ws.theme = null) -> restore the installed theme
        workspaceThemeParts = { ...WorkspacesThemes.DEFAULT_THEME_PARTS };
        await applyActiveWorkspaceTheme(winId);
        await new Promise(r => setTimeout(r, 200));
        workspaces = [{ id: 'ws_qa', name: 'QA' }];
        await applyActiveWorkspaceTheme(winId);
        await new Promise(r => setTimeout(r, 200));
        const afterDisable = await browser.theme.getCurrent(winId);

        await post({
            ok: true,
            scenario: ${JSON.stringify(scenario.name)},
            baseThemeInitial,
            capturedState,
            afterFullColors: afterFull?.colors || null,
            afterNoUrlbarColors: afterNoUrlbar?.colors || null,
            afterSidebarOnly,
            afterDisable
        });
    } catch (err) {
        await post({ ok: false, scenario: ${JSON.stringify(scenario.name)}, error: err.message + '\\n' + err.stack });
    }
})();
`);

        const command = `npx --yes web-ext run --source-dir '${extension.replaceAll("'", "''")}' --firefox '${firefox.replaceAll("'", "''")}' --no-reload --no-input --no-config-discovery --pref 'extensions.activeThemeID=${scenario.activeThemeId}' --args=-headless`;
        child = spawn('powershell.exe', ['-NoProfile', '-Command', command], {
            windowsHide: true,
            stdio: ['ignore', 'pipe', 'pipe']
        });
        let timeout;
        await Promise.race([
            done,
            new Promise((_, reject) => {
                timeout = setTimeout(() => reject(new Error(`Firefox theme QA timed out (${scenario.name})`)), 90000);
            })
        ]).finally(() => clearTimeout(timeout));

        assert.ok(report && report.ok, `Scenario ${scenario.name} failed: ${JSON.stringify(report)}`);

        // Verify Full Flame applied
        assert.ok(report.afterFullColors?.frame, `${scenario.name}: Full Flame must set frame`);
        assert.ok(report.afterFullColors?.toolbar, `${scenario.name}: Full Flame must set toolbar`);
        assert.ok(report.afterFullColors?.toolbar_field, `${scenario.name}: Full Flame must set urlbar`);

        // Verify partial urlbar=false never leaves white-on-white or crashes
        assert.ok(report.afterNoUrlbarColors?.frame, `${scenario.name}: Partial Flame must keep frame`);
        if (scenario.expectDark) {
            assert.equal(report.capturedState.devicePrefersDark, true, 'Firefox Dark must detect devicePrefersDark=true');
            assert.notEqual(
                String(report.afterNoUrlbarColors?.toolbar_field_focus || '').toLowerCase(),
                'rgb(255, 255, 255)',
                'Firefox Dark urlbar focus must not turn white'
            );
        }

        // Verify Sidebar-only and Disable both restore original Firefox theme
        if (scenario.name === 'alpenglow') {
            // getCurrent exposes the light manifest even on a dark OS. Reset
            // returns that same object while actually painting Firefox Default.
            const { userBaseFirefoxTheme: base, devicePrefersDark } = report.capturedState;
            const expectedFrame = devicePrefersDark ? '#291d4f' : '#ffc999';
            assert.equal(base.colors.frame.toLowerCase(), expectedFrame);
            for (const restored of [report.afterSidebarOnly, report.afterDisable]) {
                assert.equal(restored.colors.frame.toLowerCase(), expectedFrame);
                assert.ok(restored.images.additional_backgrounds[0].startsWith('data:image/png;'),
                    'Firefox must receive local background images, not the original extension URL returned by reset');
            }
            assert.equal(report.afterNoUrlbarColors?.toolbar_field, base.colors.toolbar_field);
        } else {
            assert.deepEqual(report.afterSidebarOnly?.colors, report.baseThemeInitial?.colors, `${scenario.name}: Sidebar-only must match initial colors`);
            assert.deepEqual(report.afterDisable?.colors, report.baseThemeInitial?.colors, `${scenario.name}: Disable must match initial colors`);
            assert.equal(
                report.afterDisable?.properties?.color_scheme,
                report.baseThemeInitial?.properties?.color_scheme,
                `${scenario.name}: Disable must restore initial color_scheme`
            );
        }

        console.log(`ok real Firefox theme QA passed: ${scenario.name}`);
    } finally {
        if (child) {
            await new Promise(r => {
                const killer = spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
                killer.on('exit', r);
            });
        }
        await new Promise(r => server.close(r));
        assert.ok(temp.startsWith(join(tmpdir(), 'workspaces-theme-qa-')));
        await rm(temp, { recursive: true, force: true });
    }
}

for (const scenario of SCENARIOS) {
    await runScenario(scenario);
}
console.log('All real Firefox theme QA scenarios passed!');
