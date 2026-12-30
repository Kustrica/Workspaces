import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');

test('sidebar no longer includes the closed-window recovery banner', () => {
    const sidebarHtml = read('sidebar.html');
    const sidebarJs = read('sidebar.js');

    assert.equal(sidebarHtml.includes('session-recovery-banner'), false);
    assert.equal(sidebarJs.includes('session-recovery-banner'), false);
    assert.equal(sidebarJs.includes('SESSION_RECOVERY_UPDATED'), false);
    assert.equal(sidebarJs.includes('GET_SESSION_RECOVERY'), false);
});

test('options contains closed-window recovery section and redesigned review banner with Telegram Direct', () => {
    const optionsHtml = read('options.html');
    const optionsJs = read('options.js');

    assert.ok(optionsHtml.includes('id="session-recovery-section"'));
    assert.ok(optionsHtml.includes('id="session-recovery-summary-text"'));
    assert.ok(optionsHtml.includes('id="session-recovery-summary-date"'));
    assert.ok(optionsHtml.includes('id="session-recovery-list"'));
    assert.ok(optionsHtml.includes('id="session-recovery-restore-all-btn"'));
    assert.ok(optionsHtml.includes('id="session-recovery-dismiss-btn"'));
    assert.ok(optionsJs.includes('renderSessionRecoverySection'));
    assert.ok(optionsJs.includes('SESSION_RECOVERY_UPDATED'));
    assert.ok(optionsHtml.includes('class="review-title"'));
    assert.ok(optionsHtml.includes('class="review-desc"'));

    assert.ok(optionsHtml.includes('id="review-banner"'));
    assert.ok(optionsHtml.includes('id="review-banner-amo-btn"'));
    assert.ok(optionsHtml.includes('id="review-banner-tg-btn"'));
    assert.ok(optionsHtml.includes('https://t.me/kustricadev?direct'));
    assert.ok(optionsHtml.includes('icons/workspace-picker/logos/firefox.svg'));
    assert.equal(optionsHtml.includes('t.me/Kustrica'), false, 'no personal Telegram DM links');
    assert.equal(optionsJs.includes('reviewBannerDismissed'), true);
    assert.ok(optionsJs.includes("reviewBanner.hidden = true"));
    assert.ok(optionsJs.includes('session-recovery-copy-tab'));
    assert.ok(optionsJs.includes('session-recovery-tab-main'));

    const amoAnchorStart = optionsHtml.indexOf('id="review-banner-amo-btn"');
    const amoAnchorEnd = optionsHtml.indexOf('</a>', amoAnchorStart);
    assert.ok(amoAnchorStart >= 0 && amoAnchorEnd > amoAnchorStart);
    const amoAnchorHtml = optionsHtml.slice(amoAnchorStart, amoAnchorEnd);
    assert.ok(amoAnchorHtml.includes('icons/workspace-picker/logos/firefox.svg'));
    assert.equal(amoAnchorHtml.includes('<svg'), false, 'AMO button should use Firefox icon without arrow');

    const licenseStart = optionsHtml.indexOf('<details class="icon-license-section">');
    const licenseEnd = optionsHtml.indexOf('</details>', licenseStart);
    assert.ok(licenseStart >= 0 && licenseEnd > licenseStart);
    const licenseHtml = optionsHtml.slice(licenseStart, licenseEnd);
    assert.equal((licenseHtml.match(/data-i18n="iconPickerLicenses"/g) || []).length, 1, 'no duplicate Icon licenses label inside details');
    assert.ok(licenseHtml.includes('>ICON-LICENSES.txt</a>'));
});

test('reviewBannerDismissed only triggers on AMO button click, keeping Telegram Direct standalone', () => {
    const optionsJs = read('options.js');
    const start = optionsJs.indexOf("const reviewBanner = document.getElementById('review-banner')");
    const end = optionsJs.indexOf("const visibilitySettings =", start);
    assert.ok(start >= 0 && end > start);
    const block = optionsJs.slice(start, end);

    assert.ok(block.includes('reviewAmoBtn'));
    assert.equal(block.includes('review-banner-tg-btn'), false, 'clicking Telegram Direct must not dismiss the banner');
});
