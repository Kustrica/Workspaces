// workspace-themes.js — shared dynamic Firefox theme catalog & color math
// Loaded in background, sidebar, and options pages (and importable in Node tests).
(function (global) {
    'use strict';

    const DEFAULT_TOOLBAR_ICON_MODE = 'workspace';
    const DEFAULT_THEME_PARTS = Object.freeze({
        frame: true,
        tabs: true,
        toolbar: true,
        urlbar: true,
        sidebar: true,
        popup: true
    });
    const ACCENT_ONLY_THEME_PARTS = Object.freeze({
        frame: false,
        tabs: true,
        toolbar: false,
        urlbar: true,
        sidebar: false,
        popup: false
    });
    const THEME_PART_KEYS = Object.freeze(['frame', 'tabs', 'toolbar', 'urlbar', 'sidebar', 'popup']);
    const THEME_MODES = Object.freeze(['light', 'dark', 'auto']);

    // Region -> Firefox ThemeColor keys owned by that region
    const REGION_COLOR_KEYS = Object.freeze({
        frame: [
            'frame',
            'frame_inactive',
            'tab_background_text',
            'tab_background_separator'
        ],
        tabs: [
            'tab_selected',
            'tab_text',
            'tab_line',
            'tab_loading'
        ],
        toolbar: [
            'toolbar',
            'toolbar_text',
            'bookmark_text',
            'icons',
            'icons_attention',
            'toolbar_top_separator',
            'toolbar_bottom_separator',
            'toolbar_vertical_separator',
            'button_background_hover',
            'button_background_active'
        ],
        urlbar: [
            'toolbar_field',
            'toolbar_field_text',
            'toolbar_field_border',
            'toolbar_field_focus',
            'toolbar_field_text_focus',
            'toolbar_field_border_focus',
            'toolbar_field_highlight',
            'toolbar_field_highlight_text'
        ],
        sidebar: [
            'sidebar',
            'sidebar_text',
            'sidebar_border',
            'sidebar_highlight',
            'sidebar_highlight_text'
        ],
        popup: [
            'popup',
            'popup_text',
            'popup_border',
            'popup_highlight',
            'popup_highlight_text'
        ]
    });

    // Native Firefox Proton chrome baselines so partial-region updates keep unchecked areas crisp
    const NATIVE_FIREFOX_DARK_COLORS = Object.freeze({
        frame: '#1c1b22',
        frame_inactive: '#1c1b22',
        tab_background_text: '#fbfbfe',
        tab_background_separator: '#42414d',
        tab_selected: '#42414d',
        tab_text: '#fbfbfe',
        tab_line: 'transparent',
        tab_loading: '#0a84ff',
        toolbar: '#2b2a33',
        toolbar_text: '#fbfbfe',
        bookmark_text: '#fbfbfe',
        icons: '#fbfbfe',
        icons_attention: '#00ddff',
        toolbar_top_separator: '#1c1b22',
        toolbar_bottom_separator: '#3a3942',
        toolbar_vertical_separator: '#4a4957',
        button_background_hover: 'rgba(255,255,255,0.11)',
        button_background_active: 'rgba(255,255,255,0.17)',
        toolbar_field: '#1c1b22',
        toolbar_field_text: '#fbfbfe',
        toolbar_field_border: '#42414d',
        toolbar_field_focus: '#1c1b22',
        toolbar_field_text_focus: '#fbfbfe',
        toolbar_field_border_focus: '#00ddff',
        toolbar_field_highlight: '#0060df',
        toolbar_field_highlight_text: '#ffffff',
        sidebar: '#1c1b22',
        sidebar_text: '#fbfbfe',
        sidebar_border: '#3a3942',
        sidebar_highlight: '#0060df',
        sidebar_highlight_text: '#ffffff',
        popup: '#2b2a33',
        popup_text: '#fbfbfe',
        popup_border: '#42414d',
        popup_highlight: '#42414d',
        popup_highlight_text: '#fbfbfe'
    });

    const NATIVE_FIREFOX_LIGHT_COLORS = Object.freeze({
        frame: '#f0f0f4',
        frame_inactive: '#f0f0f4',
        tab_background_text: '#15141a',
        tab_background_separator: '#cfcfd8',
        tab_selected: '#ffffff',
        tab_text: '#15141a',
        tab_line: 'transparent',
        tab_loading: '#0060df',
        toolbar: '#f9f9fb',
        toolbar_text: '#15141a',
        bookmark_text: '#15141a',
        icons: '#5b5b66',
        icons_attention: '#0060df',
        toolbar_top_separator: '#e0e0e6',
        toolbar_bottom_separator: '#e0e0e6',
        toolbar_vertical_separator: '#d7d7db',
        button_background_hover: 'rgba(0,0,0,0.08)',
        button_background_active: 'rgba(0,0,0,0.13)',
        toolbar_field: '#f0f0f4',
        toolbar_field_text: '#15141a',
        toolbar_field_border: 'transparent',
        toolbar_field_focus: '#ffffff',
        toolbar_field_text_focus: '#15141a',
        toolbar_field_border_focus: '#0060df',
        toolbar_field_highlight: '#0060df',
        toolbar_field_highlight_text: '#ffffff',
        sidebar: '#ffffff',
        sidebar_text: '#15141a',
        sidebar_border: '#e0e0e6',
        sidebar_highlight: '#0060df',
        sidebar_highlight_text: '#ffffff',
        popup: '#ffffff',
        popup_text: '#15141a',
        popup_border: '#d7d7db',
        popup_highlight: '#e0e0e6',
        popup_highlight_text: '#15141a'
    });

    // --------------------------------------------------------- Color helpers

    function normalizeHex(input) {
        if (typeof input !== 'string') return null;
        const m = input.trim().match(/^#([0-9a-f]{6})$/i);
        return m ? '#' + m[1].toLowerCase() : null;
    }

    function hexToRgb(hex) {
        const clean = normalizeHex(hex);
        if (!clean) return null;
        return {
            r: parseInt(clean.slice(1, 3), 16),
            g: parseInt(clean.slice(3, 5), 16),
            b: parseInt(clean.slice(5, 7), 16)
        };
    }

    function rgbToHex(r, g, b) {
        const clamp = v => Math.max(0, Math.min(255, Math.round(v)));
        return '#' + [clamp(r), clamp(g), clamp(b)].map(v => v.toString(16).padStart(2, '0')).join('');
    }

    function mixHex(hexA, hexB, weightB) {
        const a = hexToRgb(hexA);
        const b = hexToRgb(hexB);
        if (!a || !b) return normalizeHex(hexA) || normalizeHex(hexB) || '#000000';
        const w = Math.max(0, Math.min(1, Number(weightB) || 0));
        return rgbToHex(
            a.r + (b.r - a.r) * w,
            a.g + (b.g - a.g) * w,
            a.b + (b.b - a.b) * w
        );
    }

    const ALLOWED_THEME_COLOR_KEYS = new Set([
        ...Object.values(REGION_COLOR_KEYS).flat(),
        'ntp_background',
        'ntp_card_background',
        'ntp_text'
    ]);

    const NAMED_COLORS = Object.freeze({
        black: '#000000',
        white: '#ffffff',
        gray: '#808080',
        grey: '#808080',
        darkgray: '#a9a9a9',
        darkgrey: '#a9a9a9',
        dimgray: '#696969',
        dimgrey: '#696969',
        lightgray: '#d3d3d3',
        lightgrey: '#d3d3d3',
        silver: '#c0c0c0',
        navy: '#000080'
    });

    function parseColorAlpha(rawAlpha) {
        if (rawAlpha === undefined || rawAlpha === null || rawAlpha === '') return 1;
        const s = String(rawAlpha).trim();
        if (s.endsWith('%')) {
            const pct = parseFloat(s.slice(0, -1));
            return Number.isFinite(pct) ? Math.max(0, Math.min(1, pct / 100)) : 1;
        }
        const n = parseFloat(s);
        return Number.isFinite(n) ? Math.max(0, Math.min(1, n)) : 1;
    }

    function parseRgbChannel(raw) {
        const s = String(raw).trim();
        if (s.endsWith('%')) {
            const pct = parseFloat(s.slice(0, -1));
            return Number.isFinite(pct) ? Math.max(0, Math.min(255, Math.round(pct * 2.55))) : null;
        }
        const n = parseFloat(s);
        return Number.isFinite(n) ? Math.max(0, Math.min(255, Math.round(n))) : null;
    }

    function parseHueDegrees(raw) {
        const s = String(raw).trim().toLowerCase();
        if (s.endsWith('turn')) return (parseFloat(s.slice(0, -4)) || 0) * 360;
        if (s.endsWith('rad')) return (parseFloat(s.slice(0, -3)) || 0) * (180 / Math.PI);
        if (s.endsWith('grad')) return (parseFloat(s.slice(0, -4)) || 0) * 0.9;
        if (s.endsWith('deg')) return parseFloat(s.slice(0, -3)) || 0;
        return parseFloat(s) || 0;
    }

    function parseAnyColorWithAlpha(value) {
        if (Array.isArray(value) && value.length >= 3) {
            const r = Math.max(0, Math.min(255, Math.round(Number(value[0]))));
            const g = Math.max(0, Math.min(255, Math.round(Number(value[1]))));
            const b = Math.max(0, Math.min(255, Math.round(Number(value[2]))));
            if ([r, g, b].every(Number.isFinite)) {
                let a = 1;
                if (value.length >= 4 && value[3] !== undefined && value[3] !== null) {
                    const rawA = Number(value[3]);
                    if (Number.isFinite(rawA)) a = Math.max(0, Math.min(1, rawA > 1 ? rawA / 255 : rawA));
                }
                return { r, g, b, a };
            }
            return null;
        }
        if (typeof value !== 'string') return null;
        const trimmed = value.trim().toLowerCase();
        if (!trimmed || trimmed === 'transparent' || trimmed === 'none') return null;
        if (NAMED_COLORS[trimmed]) {
            const rgb = hexToRgb(NAMED_COLORS[trimmed]);
            return rgb ? { ...rgb, a: 1 } : null;
        }

        const hex = normalizeHex(trimmed);
        if (hex) {
            const rgb = hexToRgb(hex);
            return rgb ? { ...rgb, a: 1 } : null;
        }

        const hex8 = trimmed.match(/^#([0-9a-f]{8})$/i);
        if (hex8) {
            const alpha = parseInt(hex8[1].slice(6, 8), 16) / 255;
            const rgb = hexToRgb('#' + hex8[1].slice(0, 6));
            return rgb ? { ...rgb, a: alpha } : null;
        }

        const short = trimmed.match(/^#([0-9a-f]{3,4})$/i);
        if (short) {
            const s = short[1];
            const alpha = s.length === 4 ? (parseInt(s[3] + s[3], 16) / 255) : 1;
            const rgb = hexToRgb('#' + s[0] + s[0] + s[1] + s[1] + s[2] + s[2]);
            return rgb ? { ...rgb, a: alpha } : null;
        }

        const rgbMatch = trimmed.match(/^rgba?\(\s*([^)]+)\)$/);
        if (rgbMatch) {
            const inner = rgbMatch[1].trim();
            let channels = null;
            let alpha = 1;
            if (inner.includes(',')) {
                const parts = inner.split(',').map(p => p.trim());
                if (parts.length >= 3) {
                    channels = parts.slice(0, 3);
                    if (parts[3] !== undefined) alpha = parseColorAlpha(parts[3]);
                }
            } else {
                const [left, right] = inner.split('/').map(p => p.trim());
                const parts = left.split(/\s+/).filter(Boolean);
                if (parts.length >= 3) {
                    channels = parts.slice(0, 3);
                    if (right !== undefined) alpha = parseColorAlpha(right);
                }
            }
            if (channels) {
                const r = parseRgbChannel(channels[0]);
                const g = parseRgbChannel(channels[1]);
                const b = parseRgbChannel(channels[2]);
                if (r !== null && g !== null && b !== null) return { r, g, b, a: alpha };
            }
            return null;
        }

        const hslMatch = trimmed.match(/^hsla?\(\s*([^)]+)\)$/);
        if (hslMatch) {
            const inner = hslMatch[1].trim();
            let parts = null;
            let alpha = 1;
            if (inner.includes(',')) {
                const split = inner.split(',').map(p => p.trim());
                if (split.length >= 3) {
                    parts = split.slice(0, 3);
                    if (split[3] !== undefined) alpha = parseColorAlpha(split[3]);
                }
            } else {
                const [left, right] = inner.split('/').map(p => p.trim());
                const split = left.split(/\s+/).filter(Boolean);
                if (split.length >= 3) {
                    parts = split.slice(0, 3);
                    if (right !== undefined) alpha = parseColorAlpha(right);
                }
            }
            if (parts) {
                const h = parseHueDegrees(parts[0]);
                const s = parseFloat(parts[1]);
                const l = parseFloat(parts[2]);
                if (Number.isFinite(h) && Number.isFinite(s) && Number.isFinite(l)) {
                    const rgb = hexToRgb(hslToHex(h, s, l));
                    return rgb ? { ...rgb, a: alpha } : null;
                }
            }
            return null;
        }

        return null;
    }

    function parseAnyColorToRgb(value) {
        const parsed = parseAnyColorWithAlpha(value);
        if (!parsed || parsed.a <= 0) return null;
        return { r: parsed.r, g: parsed.g, b: parsed.b };
    }

    function relativeLuminance(rgb) {
        if (!rgb) return 0;
        const toLinear = c => {
            const s = c / 255;
            return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
        };
        return 0.2126 * toLinear(rgb.r) + 0.7152 * toLinear(rgb.g) + 0.0722 * toLinear(rgb.b);
    }

    function contrastRatio(hexA, hexB) {
        const lumA = relativeLuminance(parseAnyColorToRgb(hexA));
        const lumB = relativeLuminance(parseAnyColorToRgb(hexB));
        const bright = Math.max(lumA, lumB);
        const dark = Math.min(lumA, lumB);
        return (bright + 0.05) / (dark + 0.05);
    }

    function pickReadableText(bgColor, lightCandidate = '#fbfbfe', darkCandidate = '#15141a') {
        const parsed = parseAnyColorToRgb(bgColor);
        const bg = parsed ? rgbToHex(parsed.r, parsed.g, parsed.b) : (normalizeHex(bgColor) || '#1c1b22');
        return contrastRatio(bg, lightCandidate) >= contrastRatio(bg, darkCandidate)
            ? lightCandidate
            : darkCandidate;
    }

    function hexToHsl(hex) {
        const rgb = hexToRgb(hex);
        if (!rgb) return { h: 210, s: 50, l: 50 };
        const r = rgb.r / 255;
        const g = rgb.g / 255;
        const b = rgb.b / 255;
        const max = Math.max(r, g, b);
        const min = Math.min(r, g, b);
        let h = 0;
        let s = 0;
        const l = (max + min) / 2;
        if (max !== min) {
            const d = max - min;
            s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
            switch (max) {
                case r: h = ((g - b) / d + (g < b ? 6 : 0)); break;
                case g: h = ((b - r) / d + 2); break;
                case b: h = ((r - g) / d + 4); break;
            }
            h /= 6;
        }
        return { h: Math.round(h * 360), s: Math.round(s * 100), l: Math.round(l * 100) };
    }

    function hslToHex(h, s, l) {
        const hh = ((h % 360) + 360) % 360;
        const ss = Math.max(0, Math.min(100, s)) / 100;
        const ll = Math.max(0, Math.min(100, l)) / 100;
        const c = (1 - Math.abs(2 * ll - 1)) * ss;
        const x = c * (1 - Math.abs(((hh / 60) % 2) - 1));
        const m = ll - c / 2;
        let r = 0, g = 0, b = 0;
        if (hh < 60) { r = c; g = x; }
        else if (hh < 120) { r = x; g = c; }
        else if (hh < 180) { g = c; b = x; }
        else if (hh < 240) { g = x; b = c; }
        else if (hh < 300) { r = x; b = c; }
        else { r = c; b = x; }
        return rgbToHex((r + m) * 255, (g + m) * 255, (b + m) * 255);
    }

    function ensureContrastBg(bgHex, preferLightText = null) {
        let bg = normalizeHex(bgHex) || '#3b82f6';
        const white = '#ffffff';
        const ink = '#15141a';
        const cWhite = contrastRatio(bg, white);
        const cInk = contrastRatio(bg, ink);
        if (Math.max(cWhite, cInk) >= 4.6) {
            return { bg, fg: cWhite >= cInk ? white : ink };
        }
        const hsl = hexToHsl(bg);
        const goDarker = preferLightText !== null ? preferLightText : (cWhite >= cInk);
        for (let step = 1; step <= 20; step++) {
            const candidateL = goDarker
                ? Math.max(8, hsl.l - step * 3)
                : Math.min(92, hsl.l + step * 3);
            const candidate = hslToHex(hsl.h, hsl.s, candidateL);
            const fg = goDarker ? white : ink;
            if (contrastRatio(candidate, fg) >= 4.6) {
                return { bg: candidate, fg };
            }
        }
        return goDarker ? { bg: '#1e1d26', fg: white } : { bg: '#f0f0f5', fg: ink };
    }

    // Derive full harmonious Firefox palette from a single base/accent color
    function buildCustomPalette(rawColor, isDark, frameSecondaryHex = null) {
        const base = normalizeHex(rawColor) || '#3b82f6';
        const hsl = hexToHsl(base);
        const neutralSat = Math.min(hsl.s, isDark ? 36 : 30);
        const accentSat = hsl.s < 8 ? 0 : Math.max(hsl.s, isDark ? 68 : 65);

        const accent = accentSat === 0
            ? (isDark ? '#b4b4c0' : '#4a4a55')
            : hslToHex(hsl.h, accentSat, isDark ? 64 : 46);

        let frame, frameInactive, toolbar, tabSelected, urlbar, urlbarFocus, sidebar, popup;
        if (isDark) {
            frame = hslToHex(hsl.h, Math.min(hsl.s, 48), Math.max(12, Math.min(24, Math.round(hsl.l * 0.38))));
            frameInactive = mixHex(frame, '#000000', 0.14);
            toolbar = hslToHex(hsl.h, Math.min(neutralSat, 32), 20);
            tabSelected = mixHex(toolbar, accent, 0.16);
            urlbar = hslToHex(hsl.h, Math.min(neutralSat, 28), 13);
            urlbarFocus = hslToHex(hsl.h, Math.min(neutralSat, 30), 15);
            sidebar = hslToHex(hsl.h, Math.min(neutralSat, 26), 15);
            popup = hslToHex(hsl.h, Math.min(neutralSat, 26), 18);
        } else {
            frame = hslToHex(hsl.h, Math.min(hsl.s, 42), 86);
            frameInactive = mixHex(frame, '#ffffff', 0.25);
            toolbar = hslToHex(hsl.h, Math.min(neutralSat, 22), 97);
            tabSelected = mixHex('#ffffff', accent, 0.16);
            urlbar = hslToHex(hsl.h, Math.min(neutralSat, 24), 92);
            urlbarFocus = '#ffffff';
            sidebar = hslToHex(hsl.h, Math.min(neutralSat, 18), 96);
            popup = '#ffffff';
        }

        const frameText = pickReadableText(frame);
        const tabText = pickReadableText(tabSelected);
        const toolbarText = pickReadableText(toolbar);
        const urlbarText = pickReadableText(urlbar);
        const urlbarFocusText = pickReadableText(urlbarFocus);
        const sidebarText = pickReadableText(sidebar);
        const popupText = pickReadableText(popup);
        const highlightPair = ensureContrastBg(accent, !isDark);
        const highlightBg = highlightPair.bg;
        const highlightText = highlightPair.fg;

        const colors = {
            frame,
            frame_inactive: frameInactive,
            tab_background_text: frameText,
            tab_selected: tabSelected,
            tab_text: tabText,
            tab_line: accent,
            tab_loading: accent,
            tab_background_separator: isDark ? mixHex(frame, '#ffffff', 0.18) : mixHex(frame, '#000000', 0.18),

            toolbar,
            toolbar_text: toolbarText,
            bookmark_text: toolbarText,
            icons: toolbarText,
            icons_attention: accent,
            toolbar_top_separator: isDark ? mixHex(toolbar, '#ffffff', 0.12) : mixHex(toolbar, '#000000', 0.12),
            toolbar_bottom_separator: isDark ? mixHex(toolbar, '#000000', 0.35) : mixHex(toolbar, '#000000', 0.14),
            toolbar_vertical_separator: isDark ? mixHex(toolbar, '#ffffff', 0.14) : mixHex(toolbar, '#000000', 0.12),
            button_background_hover: isDark ? mixHex(toolbar, '#ffffff', 0.12) : mixHex(toolbar, '#000000', 0.08),
            button_background_active: isDark ? mixHex(toolbar, '#ffffff', 0.2) : mixHex(toolbar, '#000000', 0.14),

            toolbar_field: urlbar,
            toolbar_field_text: urlbarText,
            toolbar_field_border: isDark ? mixHex(urlbar, '#ffffff', 0.14) : mixHex(urlbar, '#000000', 0.14),
            toolbar_field_focus: urlbarFocus,
            toolbar_field_text_focus: urlbarFocusText,
            toolbar_field_border_focus: accent,
            toolbar_field_highlight: highlightBg,
            toolbar_field_highlight_text: highlightText,

            sidebar,
            sidebar_text: sidebarText,
            sidebar_border: isDark ? mixHex(sidebar, '#ffffff', 0.12) : mixHex(sidebar, '#000000', 0.12),
            sidebar_highlight: highlightBg,
            sidebar_highlight_text: highlightText,

            popup,
            popup_text: popupText,
            popup_border: isDark ? mixHex(popup, '#ffffff', 0.16) : mixHex(popup, '#000000', 0.14),
            popup_highlight: highlightBg,
            popup_highlight_text: highlightText
        };

        return {
            accent,
            frameGlow: normalizeHex(frameSecondaryHex) || mixHex(frame, accent, isDark ? 0.28 : 0.22),
            colors
        };
    }

    function createPreset(spec) {
        const darkBuilt = buildCustomPalette(spec.darkBase, true, spec.darkGlow);
        const lightBuilt = buildCustomPalette(spec.lightBase, false, spec.lightGlow);

        // Apply handcrafted overrides per preset so classic & Firefox themes stay faithful
        if (spec.darkOverrides) Object.assign(darkBuilt.colors, spec.darkOverrides);
        if (spec.lightOverrides) Object.assign(lightBuilt.colors, spec.lightOverrides);
        if (spec.darkAccent) {
            darkBuilt.accent = spec.darkAccent;
            darkBuilt.colors.tab_line = spec.darkAccent;
            darkBuilt.colors.tab_loading = spec.darkAccent;
            darkBuilt.colors.icons_attention = spec.darkAccent;
            darkBuilt.colors.toolbar_field_border_focus = spec.darkAccent;
        }
        if (spec.lightAccent) {
            lightBuilt.accent = spec.lightAccent;
            if (!spec.lightOverrides?.tab_selected) {
                lightBuilt.colors.tab_selected = mixHex('#ffffff', spec.lightAccent, 0.16);
            }
            lightBuilt.colors.tab_line = spec.lightAccent;
            lightBuilt.colors.tab_loading = spec.lightAccent;
            lightBuilt.colors.icons_attention = spec.lightAccent;
            lightBuilt.colors.toolbar_field_border_focus = spec.lightAccent;
        }

        return {
            id: spec.id,
            group: spec.group,
            nameKey: spec.nameKey,
            fallbackName: spec.fallbackName,
            dark: darkBuilt,
            light: lightBuilt
        };
    }

    // --------------------------------------------------------- Presets catalog

    const PRESETS = Object.freeze([
        // Firefox Themes (inspired by Firefox Colorways & screenshot)
        createPreset({
            id: 'fx_sun',
            group: 'firefox',
            nameKey: 'themePresetSun',
            fallbackName: 'Sun',
            darkBase: '#5c3818',
            darkGlow: '#7a4414',
            darkAccent: '#ffb247',
            darkOverrides: { frame: '#2a1c12', toolbar: '#241a15', tab_selected: '#3a2a1e', toolbar_field: '#18120e', sidebar: '#1d1612', popup: '#261e19' },
            lightBase: '#f7b96b',
            lightGlow: '#fde3b4',
            lightAccent: '#c45b00',
            lightOverrides: { frame: '#f9e3c6', toolbar: '#fff8ee', toolbar_field: '#f4e6d2', sidebar: '#fdf5ea' }
        }),
        createPreset({
            id: 'fx_spark',
            group: 'firefox',
            nameKey: 'themePresetSpark',
            fallbackName: 'Spark',
            darkBase: '#7c2818',
            darkGlow: '#a6361c',
            darkAccent: '#ff6f42',
            darkOverrides: { frame: '#2e1612', toolbar: '#261715', tab_selected: '#3d221c', toolbar_field: '#1a100e', sidebar: '#1e1312', popup: '#291a17' },
            lightBase: '#f28b6b',
            lightGlow: '#fbd3c5',
            lightAccent: '#c73a16',
            lightOverrides: { frame: '#fad8ce', toolbar: '#fff7f5', toolbar_field: '#f4e0da', sidebar: '#fdf3f0' }
        }),
        createPreset({
            id: 'fx_flame',
            group: 'firefox',
            nameKey: 'themePresetFlame',
            fallbackName: 'Flame',
            darkBase: '#7a1932',
            darkGlow: '#a41f40',
            darkAccent: '#ff5277',
            darkOverrides: { frame: '#2d131d', toolbar: '#25151c', tab_selected: '#3e1e2b', toolbar_field: '#180e13', sidebar: '#1d1116', popup: '#28171e' },
            lightBase: '#ee7490',
            lightGlow: '#fbd0db',
            lightAccent: '#be1c47',
            lightOverrides: { frame: '#f8d2dc', toolbar: '#fff6f8', toolbar_field: '#f2dce3', sidebar: '#fdf2f5' }
        }),
        createPreset({
            id: 'fx_glow',
            group: 'firefox',
            nameKey: 'themePresetGlow',
            fallbackName: 'Glow',
            darkBase: '#63206f',
            darkGlow: '#8b2b96',
            darkAccent: '#e26bff',
            darkOverrides: { frame: '#27142e', toolbar: '#211626', tab_selected: '#382041', toolbar_field: '#160f1a', sidebar: '#1b1220', popup: '#24182b' },
            lightBase: '#d47fe6',
            lightGlow: '#f2cff9',
            lightAccent: '#9425ac',
            lightOverrides: { frame: '#efd4f6', toolbar: '#fcf7fe', toolbar_field: '#ebdcf0', sidebar: '#faf2fc' }
        }),
        createPreset({
            id: 'fx_lavender',
            group: 'firefox',
            nameKey: 'themePresetLavender',
            fallbackName: 'Lavender',
            darkBase: '#4c3282',
            darkGlow: '#6946b0',
            darkAccent: '#a98bff',
            darkOverrides: { frame: '#1f1833', toolbar: '#1d192b', tab_selected: '#31284a', toolbar_field: '#14111e', sidebar: '#181424', popup: '#211c32' },
            lightBase: '#b79cf5',
            lightGlow: '#e1d7fc',
            lightAccent: '#6842c2',
            lightOverrides: { frame: '#e3dbfa', toolbar: '#faf8ff', toolbar_field: '#e8e2f6', sidebar: '#f6f3fd' }
        }),
        createPreset({
            id: 'fx_ocean',
            group: 'firefox',
            nameKey: 'themePresetOcean',
            fallbackName: 'Ocean',
            darkBase: '#125478',
            darkGlow: '#1b76a8',
            darkAccent: '#3cc7ff',
            darkOverrides: { frame: '#102230', toolbar: '#132430', tab_selected: '#1b374a', toolbar_field: '#0c1821', sidebar: '#101d28', popup: '#162938' },
            lightBase: '#6cc0eb',
            lightGlow: '#cbe9fa',
            lightAccent: '#006ca8',
            lightOverrides: { frame: '#cfe9f8', toolbar: '#f5fbff', toolbar_field: '#deeff8', sidebar: '#eff7fc' }
        }),
        createPreset({
            id: 'fx_emerald',
            group: 'firefox',
            nameKey: 'themePresetEmerald',
            fallbackName: 'Emerald',
            darkBase: '#155c43',
            darkGlow: '#1d825e',
            darkAccent: '#34e0a1',
            darkOverrides: { frame: '#10261e', toolbar: '#13261f', tab_selected: '#1b3c30', toolbar_field: '#0c1a15', sidebar: '#0f1f19', popup: '#152b23' },
            lightBase: '#6cd9af',
            lightGlow: '#c9f3e3',
            lightAccent: '#0f7b55',
            lightOverrides: { frame: '#cef0e2', toolbar: '#f5fcf9', toolbar_field: '#ddf1e9', sidebar: '#eff9f5' }
        }),
        createPreset({
            id: 'fx_midnight',
            group: 'firefox',
            nameKey: 'themePresetMidnight',
            fallbackName: 'Midnight',
            darkBase: '#203266',
            darkGlow: '#2c478f',
            darkAccent: '#6b9cff',
            darkOverrides: { frame: '#0f1426', toolbar: '#13182b', tab_selected: '#1e2744', toolbar_field: '#0a0e1b', sidebar: '#0e1222', popup: '#161c32' },
            lightBase: '#89a7eb',
            lightGlow: '#d1defa',
            lightAccent: '#2b55b8',
            lightOverrides: { frame: '#d4dff8', toolbar: '#f6f8fe', toolbar_field: '#e0e7f7', sidebar: '#f0f4fc' }
        }),

        // Classic Themes (inspired by Firefox Classic Themes)
        createPreset({
            id: 'classic_gray',
            group: 'classic',
            nameKey: 'themePresetGray',
            fallbackName: 'Gray',
            darkBase: '#50505a',
            darkGlow: '#5e5e68',
            darkAccent: '#9f9fad',
            darkOverrides: { frame: '#1c1b22', toolbar: '#2b2a33', tab_selected: '#42414d', toolbar_field: '#1c1b22', sidebar: '#1c1b22', popup: '#2b2a33' },
            lightBase: '#8e8e98',
            lightGlow: '#d8d8e0',
            lightAccent: '#52525e',
            lightOverrides: { frame: '#e0e0e6', toolbar: '#f9f9fb', toolbar_field: '#f0f0f4', sidebar: '#f4f4f7' }
        }),
        createPreset({
            id: 'classic_blue',
            group: 'classic',
            nameKey: 'themePresetBlue',
            fallbackName: 'Blue',
            darkBase: '#1b4f9c',
            darkGlow: '#2363c2',
            darkAccent: '#4ca6ff',
            darkOverrides: { frame: '#0d2247', toolbar: '#142d59', tab_selected: '#1c407d', toolbar_field: '#0b1a36', sidebar: '#102447', popup: '#163161' },
            lightBase: '#4c8fe6',
            lightGlow: '#cfe2fc',
            lightAccent: '#0056c2',
            lightOverrides: { frame: '#cde1fa', toolbar: '#f4f8ff', toolbar_field: '#dfebfb', sidebar: '#edf4fe' }
        }),
        createPreset({
            id: 'classic_teal',
            group: 'classic',
            nameKey: 'themePresetTeal',
            fallbackName: 'Teal',
            darkBase: '#125e6b',
            darkGlow: '#177c8c',
            darkAccent: '#2cd4e0',
            darkOverrides: { frame: '#0b2b33', toolbar: '#113740', tab_selected: '#174e59', toolbar_field: '#082026', sidebar: '#0d2a32', popup: '#133d47' },
            lightBase: '#4bc4d1',
            lightGlow: '#c9f0f4',
            lightAccent: '#007a87',
            lightOverrides: { frame: '#c9eef2', toolbar: '#f2fcfd', toolbar_field: '#dcf2f5', sidebar: '#ebf8fa' }
        }),
        createPreset({
            id: 'classic_purple',
            group: 'classic',
            nameKey: 'themePresetPurple',
            fallbackName: 'Purple',
            darkBase: '#5b2b9e',
            darkGlow: '#7338c4',
            darkAccent: '#b07aff',
            darkOverrides: { frame: '#23133d', toolbar: '#2c194d', tab_selected: '#3f246e', toolbar_field: '#190e2b', sidebar: '#1f1236', popup: '#2e1a52' },
            lightBase: '#9d6ee3',
            lightGlow: '#e3d4fa',
            lightAccent: '#692ec2',
            lightOverrides: { frame: '#e3d5fa', toolbar: '#faf7ff', toolbar_field: '#ebe2f9', sidebar: '#f4effd' }
        }),
        createPreset({
            id: 'classic_green',
            group: 'classic',
            nameKey: 'themePresetGreen',
            fallbackName: 'Green',
            darkBase: '#1f6e34',
            darkGlow: '#298c44',
            darkAccent: '#4ade80',
            darkOverrides: { frame: '#0e2915', toolbar: '#15361d', tab_selected: '#1f4f2b', toolbar_field: '#0a1f10', sidebar: '#102916', popup: '#173b20' },
            lightBase: '#5ec97b',
            lightGlow: '#cef2d8',
            lightAccent: '#167a32',
            lightOverrides: { frame: '#cff0d8', toolbar: '#f4fcf6', toolbar_field: '#dff2e4', sidebar: '#edf9f0' }
        }),
        createPreset({
            id: 'classic_red',
            group: 'classic',
            nameKey: 'themePresetRed',
            fallbackName: 'Red',
            darkBase: '#8f2424',
            darkGlow: '#b53030',
            darkAccent: '#ff6b6b',
            darkOverrides: { frame: '#331214', toolbar: '#3d1719', tab_selected: '#592225', toolbar_field: '#240c0d', sidebar: '#2b1012', popup: '#42191c' },
            lightBase: '#e36b6b',
            lightGlow: '#fad2d2',
            lightAccent: '#bd2626',
            lightOverrides: { frame: '#f9d4d4', toolbar: '#fff6f6', toolbar_field: '#f4e0e0', sidebar: '#fdf0f0' }
        }),
        createPreset({
            id: 'classic_orange',
            group: 'classic',
            nameKey: 'themePresetOrange',
            fallbackName: 'Orange',
            darkBase: '#994b12',
            darkGlow: '#bf6019',
            darkAccent: '#ff9400',
            darkOverrides: { frame: '#331b0b', toolbar: '#3d220f', tab_selected: '#593216', toolbar_field: '#241307', sidebar: '#2b1709', popup: '#422510' },
            lightBase: '#f09446',
            lightGlow: '#fce1c7',
            lightAccent: '#c25700',
            lightOverrides: { frame: '#fbe0c7', toolbar: '#fff9f2', toolbar_field: '#f5e7d7', sidebar: '#fdf4ea' }
        }),
        createPreset({
            id: 'classic_pink',
            group: 'classic',
            nameKey: 'themePresetPink',
            fallbackName: 'Pink',
            darkBase: '#8f2964',
            darkGlow: '#b53680',
            darkAccent: '#ff70c1',
            darkOverrides: { frame: '#331225', toolbar: '#3d172e', tab_selected: '#592243', toolbar_field: '#240c1b', sidebar: '#2b1021', popup: '#421932' },
            lightBase: '#eb75b9',
            lightGlow: '#fbd4ea',
            lightAccent: '#b82578',
            lightOverrides: { frame: '#fad4ea', toolbar: '#fff6fb', toolbar_field: '#f4e0ec', sidebar: '#fdf0f7' }
        }),
        createPreset({
            id: 'classic_amber',
            group: 'classic',
            nameKey: 'themePresetAmber',
            fallbackName: 'Amber',
            darkBase: '#856012',
            darkGlow: '#ab7b18',
            darkAccent: '#f5b82e',
            darkOverrides: { frame: '#2e220a', toolbar: '#382a0e', tab_selected: '#523d14', toolbar_field: '#211806', sidebar: '#261d09', popup: '#3d2e10' },
            lightBase: '#e8bc4d',
            lightGlow: '#faf0c7',
            lightAccent: '#996800',
            lightOverrides: { frame: '#faefc9', toolbar: '#fffdf4', toolbar_field: '#f4ecd5', sidebar: '#fdf9eb' }
        }),
        createPreset({
            id: 'classic_indigo',
            group: 'classic',
            nameKey: 'themePresetIndigo',
            fallbackName: 'Indigo',
            darkBase: '#313a94',
            darkGlow: '#414ec2',
            darkAccent: '#8291ff',
            darkOverrides: { frame: '#131738', toolbar: '#191f47', tab_selected: '#262f6b', toolbar_field: '#0e1129', sidebar: '#121633', popup: '#1d2452' },
            lightBase: '#7884e6',
            lightGlow: '#d7dbfa',
            lightAccent: '#3946b8',
            lightOverrides: { frame: '#d8dcf9', toolbar: '#f7f8ff', toolbar_field: '#e4e7f7', sidebar: '#f1f3fe' }
        })
    ].sort((a, b) => {
        const order = [
            'classic_blue',
            'fx_flame',
            'fx_emerald',
            'fx_sun',
            'fx_lavender',
            'classic_teal',
            'fx_spark',
            'fx_ocean',
            'fx_glow',
            'fx_midnight',
            'classic_green',
            'classic_purple',
            'classic_red',
            'classic_orange',
            'classic_pink',
            'classic_amber',
            'classic_indigo',
            'classic_gray'
        ];
        return order.indexOf(a.id) - order.indexOf(b.id);
    }));

    const PRESET_MAP = new Map(PRESETS.map(p => [p.id, p]));

    function getPresets(group = null) {
        if (!group) return PRESETS.slice();
        return PRESETS.filter(p => p.group === group);
    }

    function getPresetById(id) {
        return PRESET_MAP.get(id) || null;
    }

    // ------------------------------------------------- Normalization & Build

    function normalizeWorkspaceTheme(raw) {
        if (!raw || typeof raw !== 'object') return null;
        const id = typeof raw.id === 'string' ? raw.id.trim() : '';
        if (!id) return null;
        const mode = THEME_MODES.includes(raw.mode) ? raw.mode : 'auto';
        if (id === 'custom') {
            const color = normalizeHex(raw.color);
            if (!color) return null;
            return { id: 'custom', mode, color };
        }
        if (!PRESET_MAP.has(id)) return null;
        return { id, mode };
    }

    function normalizeThemeParts(raw) {
        const out = { ...DEFAULT_THEME_PARTS };
        if (!raw || typeof raw !== 'object') return out;
        for (const key of THEME_PART_KEYS) {
            if (key in raw) out[key] = raw[key] !== false;
        }
        if (!('tabs' in raw) && ('frame' in raw)) {
            out.tabs = raw.frame !== false;
        }
        return out;
    }

    // The six top-level flags are the existing shared preference. Keep them
    // as defaults for workspaces whose regions have never been edited.
    function partsForWorkspace(settings, id, selectedOnly = false) {
        const entry = settings?.byWorkspace?.[id];
        const parts = normalizeThemeParts(entry || settings);
        if (selectedOnly && THEME_PART_KEYS.every(key => parts[key])) {
            return normalizeThemeParts(entry?.previous || ACCENT_ONLY_THEME_PARTS);
        }
        return parts;
    }

    function updateWorkspaceParts(settings, id, input, workspaces) {
        const parts = normalizeThemeParts(input);
        if (THEME_PART_KEYS.every(key => parts[key])) {
            parts.previous = partsForWorkspace(settings, id, true);
        }
        const byWorkspace = Object.fromEntries(workspaces
            .filter(ws => ws.id !== id && Object.hasOwn(settings?.byWorkspace || {}, ws.id))
            .map(ws => [ws.id, settings.byWorkspace[ws.id]]));
        return { ...normalizeThemeParts(settings), byWorkspace: { ...byWorkspace, [id]: parts } };
    }

    function resolveModeIsDark(mode, prefersDark = true) {
        if (mode === 'dark') return true;
        if (mode === 'light') return false;
        return prefersDark !== false;
    }

    function resolveThemeBundle(wsTheme, prefersDark = true) {
        const norm = normalizeWorkspaceTheme(wsTheme);
        if (!norm) return null;
        const isDark = resolveModeIsDark(norm.mode, prefersDark);
        if (norm.id === 'custom') {
            return {
                id: 'custom',
                mode: norm.mode,
                isDark,
                palette: buildCustomPalette(norm.color, isDark)
            };
        }
        const preset = PRESET_MAP.get(norm.id);
        if (!preset) return null;
        return {
            id: preset.id,
            mode: norm.mode,
            isDark,
            palette: isDark ? preset.dark : preset.light
        };
    }

    function getAccentColor(wsTheme, prefersDark = true) {
        const bundle = resolveThemeBundle(wsTheme, prefersDark);
        return bundle ? bundle.palette.accent : null;
    }

    function getPreviewPalette(wsTheme, prefersDark = true) {
        const bundle = resolveThemeBundle(wsTheme, prefersDark);
        if (!bundle) {
            const fallbackDark = prefersDark !== false;
            return fallbackDark
                ? {
                    frame: '#1c1b22',
                    frameGlow: '#2b2a33',
                    tabActive: '#42414d',
                    tabInactive: '#2b2a33',
                    tabText: '#fbfbfe',
                    toolbar: '#2b2a33',
                    urlbar: '#1c1b22',
                    accent: '#9f9fad',
                    isDark: true
                }
                : {
                    frame: '#e0e0e6',
                    frameGlow: '#f0f0f4',
                    tabActive: '#ffffff',
                    tabInactive: '#ebebf0',
                    tabText: '#15141a',
                    toolbar: '#f9f9fb',
                    urlbar: '#f0f0f4',
                    accent: '#52525e',
                    isDark: false
                };
        }
        const c = bundle.palette.colors;
        return {
            frame: c.frame,
            frameGlow: bundle.palette.frameGlow,
            tabActive: c.tab_selected,
            tabInactive: mixHex(c.frame, c.toolbar, 0.35),
            tabText: c.tab_text,
            toolbar: c.toolbar,
            urlbar: c.toolbar_field,
            accent: bundle.palette.accent,
            isDark: bundle.isDark
        };
    }

    function isSafeInlineThemeImage(val) {
        if (typeof val !== 'string') return false;
        const trimmed = val.trim();
        if (!trimmed) return false;
        return trimmed.startsWith('data:') || !/^[a-z][a-z0-9+.-]*:/i.test(trimmed);
    }

    function cloneThemeBase(baseTheme) {
        if (!baseTheme || typeof baseTheme !== 'object') return {};
        const clone = {};
        if (baseTheme.colors && typeof baseTheme.colors === 'object') {
            const cleanColors = {};
            for (const [k, v] of Object.entries(baseTheme.colors)) {
                if (!ALLOWED_THEME_COLOR_KEYS.has(k)) continue;
                if (v !== null && v !== undefined && v !== '') {
                    cleanColors[k] = Array.isArray(v) ? v.slice() : v;
                }
            }
            if (Object.keys(cleanColors).length > 0) clone.colors = cleanColors;
        }
        if (baseTheme.images && typeof baseTheme.images === 'object') {
            const cleanImages = {};
            for (const [k, v] of Object.entries(baseTheme.images)) {
                // theme.getCurrent() returns foreign moz-extension:// URLs (e.g. headerURL,
                // theme_frame, additional_backgrounds) which theme.update() rejects as invalid.
                if (k === 'headerURL' || v === null || v === undefined) continue;
                if (Array.isArray(v)) {
                    const safeArr = v.filter(image => isSafeInlineThemeImage(image)
                        || typeof image?.['linear-gradient'] === 'string');
                    if (safeArr.length > 0) cleanImages[k] = safeArr;
                } else if (isSafeInlineThemeImage(v)) {
                    cleanImages[k] = v;
                }
            }
            if (Object.keys(cleanImages).length > 0) clone.images = cleanImages;
        }
        if (baseTheme.properties && typeof baseTheme.properties === 'object') {
            const cleanProps = {};
            const hasAdditionalBgs = Array.isArray(clone.images?.additional_backgrounds)
                && clone.images.additional_backgrounds.length > 0;
            const allowedPropKeys = hasAdditionalBgs
                ? ['color_scheme', 'content_color_scheme', 'additional_backgrounds_alignment', 'additional_backgrounds_tiling', 'additional_backgrounds_size']
                : ['color_scheme', 'content_color_scheme'];
            for (const k of allowedPropKeys) {
                const v = baseTheme.properties[k];
                if (v !== null && v !== undefined) {
                    cleanProps[k] = Array.isArray(v) ? v.slice() : v;
                }
            }
            if (Object.keys(cleanProps).length > 0) clone.properties = cleanProps;
        }
        return clone;
    }

    function buildRestorableBaseTheme(baseTheme, prefersDark = true) {
        if (!isNonEmptyTheme(baseTheme)) return null;
        const clone = cloneThemeBase(baseTheme);
        if (!isNonEmptyTheme(clone)) return null;
        const baseIsDark = detectThemeIsDark(baseTheme, prefersDark);
        const scheme = baseIsDark ? 'dark' : 'light';
        clone.properties = {
            ...(clone.properties || {}),
            color_scheme: clone.properties?.color_scheme || scheme,
            content_color_scheme: clone.properties?.content_color_scheme || 'system'
        };
        return clone;
    }

    function isNonEmptyTheme(themeObj) {
        if (!themeObj || typeof themeObj !== 'object') return false;
        const hasColors = themeObj.colors && Object.values(themeObj.colors).some(v => v !== null && v !== undefined && v !== '');
        const hasImages = themeObj.images && Object.values(themeObj.images).some(v => v !== null && v !== undefined);
        const hasProps = themeObj.properties && Object.values(themeObj.properties).some(v => v !== null && v !== undefined);
        return Boolean(hasColors || hasImages || hasProps);
    }

    function detectThemeIsDark(themeObj, fallbackDark = true) {
        const scheme = themeObj?.properties?.color_scheme;
        if (scheme === 'light') return false;
        if (scheme === 'dark') return true;
        if (scheme === 'system') return fallbackDark !== false;
        const colors = themeObj && themeObj.colors;
        if (colors && typeof colors === 'object') {
            for (const key of ['toolbar', 'frame', 'sidebar', 'toolbar_field', 'popup']) {
                const sample = parseAnyColorWithAlpha(colors[key]);
                if (sample && sample.a >= 0.6) return relativeLuminance(sample) < 0.35;
            }
            for (const key of ['toolbar_text', 'tab_background_text', 'toolbar_field_text', 'sidebar_text', 'popup_text']) {
                const sample = parseAnyColorWithAlpha(colors[key]);
                if (sample && sample.a >= 0.5) return relativeLuminance(sample) > 0.5;
            }
        }
        return fallbackDark !== false;
    }

    function compositeOver(fg, bg) {
        const a = Math.max(0, Math.min(1, fg.a));
        return {
            r: Math.round(fg.r * a + bg.r * (1 - a)),
            g: Math.round(fg.g * a + bg.g * (1 - a)),
            b: Math.round(fg.b * a + bg.b * (1 - a))
        };
    }

    function buildFirefoxTheme(wsTheme, partsInput, baseTheme = null, prefersDark = true) {
        const activeWsTheme = normalizeWorkspaceTheme(wsTheme);
        const parts = normalizeThemeParts(partsInput);
        const anyEnabled = THEME_PART_KEYS.some(key => parts[key]);

        if (!activeWsTheme || !anyEnabled) return null;

        const hasBase = isNonEmptyTheme(baseTheme);
        const baseIsDark = hasBase
            ? detectThemeIsDark(baseTheme, prefersDark)
            : (prefersDark !== false);
        const bundle = resolveThemeBundle(activeWsTheme, baseIsDark);
        const allEnabled = THEME_PART_KEYS.every(key => parts[key]);

        if (allEnabled && bundle) {
            const scheme = bundle.isDark ? 'dark' : 'light';
            return {
                colors: {
                    ...bundle.palette.colors,
                    ntp_background: bundle.isDark ? '#1c1b22' : '#f9f9fb',
                    ntp_text: bundle.isDark ? '#fbfbfe' : '#15141a'
                },
                properties: {
                    color_scheme: scheme,
                    content_color_scheme: 'system'
                }
            };
        }

        const baseline = baseIsDark ? NATIVE_FIREFOX_DARK_COLORS : NATIVE_FIREFOX_LIGHT_COLORS;
        const result = hasBase ? cloneThemeBase(baseTheme) : {};
        const baseColors = (result.colors && typeof result.colors === 'object') ? { ...result.colors } : {};
        const inheritedBase = { ...baseColors };
        if (hasBase) {
            if (!inheritedBase.frame_inactive && baseColors.frame) inheritedBase.frame_inactive = baseColors.frame;
            if (!inheritedBase.tab_selected && baseColors.toolbar) inheritedBase.tab_selected = baseColors.toolbar;
            if (!inheritedBase.tab_text && (baseColors.toolbar_text || baseColors.tab_background_text)) {
                inheritedBase.tab_text = baseColors.toolbar_text || baseColors.tab_background_text;
            }
            if (!inheritedBase.bookmark_text && baseColors.toolbar_text) inheritedBase.bookmark_text = baseColors.toolbar_text;
            if (!inheritedBase.icons && baseColors.toolbar_text) inheritedBase.icons = baseColors.toolbar_text;
            if (!inheritedBase.toolbar_field_focus && baseColors.toolbar_field) inheritedBase.toolbar_field_focus = baseColors.toolbar_field;
            if (!inheritedBase.toolbar_field_text_focus && baseColors.toolbar_field_text) inheritedBase.toolbar_field_text_focus = baseColors.toolbar_field_text;
            if (!inheritedBase.toolbar_field_border_focus && baseColors.toolbar_field_border) inheritedBase.toolbar_field_border_focus = baseColors.toolbar_field_border;
            if (!inheritedBase.popup && (baseColors.toolbar || baseColors.frame)) inheritedBase.popup = baseColors.toolbar || baseColors.frame;
            if (!inheritedBase.popup_text && (baseColors.toolbar_text || baseColors.tab_background_text)) {
                inheritedBase.popup_text = baseColors.toolbar_text || baseColors.tab_background_text;
            }
        }
        result.colors = { ...baseline, ...inheritedBase };

        if (bundle) {
            const sourceColors = bundle.palette.colors;
            for (const key of THEME_PART_KEYS) {
                if (!parts[key]) continue;
                for (const colorKey of REGION_COLOR_KEYS[key]) {
                    if (sourceColors[colorKey] !== undefined) {
                        result.colors[colorKey] = sourceColors[colorKey];
                    }
                }
            }
        }

        // Guarantee readable foreground/background contrast even when mixing partial or translucent base themes.
        const fallbackBackdrop = baseIsDark ? { r: 28, g: 27, b: 34 } : { r: 249, g: 249, b: 251 };
        const frameOpaque = parseAnyColorWithAlpha(result.colors.frame);
        const toolbarOpaque = parseAnyColorWithAlpha(result.colors.toolbar);
        const surfaceBackdrop = (toolbarOpaque && toolbarOpaque.a >= 0.8)
            ? toolbarOpaque
            : ((frameOpaque && frameOpaque.a >= 0.8) ? frameOpaque : fallbackBackdrop);

        const contrastPairs = [
            ['toolbar_field_text', 'toolbar_field'],
            ['toolbar_field_text_focus', 'toolbar_field_focus'],
            ['popup_text', 'popup'],
            ['toolbar_text', 'toolbar'],
            ['bookmark_text', 'toolbar'],
            ['icons', 'toolbar'],
            ['tab_text', 'tab_selected'],
            ['tab_background_text', 'frame'],
            ['sidebar_text', 'sidebar']
        ];
        for (const [fgKey, bgKey] of contrastPairs) {
            const bgAlpha = parseAnyColorWithAlpha(result.colors[bgKey]);
            const fgAlpha = parseAnyColorWithAlpha(result.colors[fgKey]);
            if (!bgAlpha || bgAlpha.a <= 0 || !fgAlpha || fgAlpha.a <= 0) continue;
            const bgRgb = bgAlpha.a < 1 ? compositeOver(bgAlpha, surfaceBackdrop) : bgAlpha;
            const fgRgb = fgAlpha.a < 1 ? compositeOver(fgAlpha, bgRgb) : fgAlpha;
            const bgHex = rgbToHex(bgRgb.r, bgRgb.g, bgRgb.b);
            const fgHex = rgbToHex(fgRgb.r, fgRgb.g, fgRgb.b);
            if (contrastRatio(fgHex, bgHex) < 3.5) {
                result.colors[fgKey] = pickReadableText(bgHex);
            }
        }

        // Keep browser chrome scheme synced with base theme while leaving web content at 'system' (ATBC pattern).
        const effectiveScheme = baseIsDark ? 'dark' : 'light';
        result.properties = {
            ...(result.properties || {}),
            color_scheme: effectiveScheme,
            content_color_scheme: 'system'
        };

        // Strip base frame image assets whenever frame is explicitly overridden by workspace theme.
        if (parts.frame && result.images) {
            delete result.images.theme_frame;
            delete result.images.additional_backgrounds;
            if (Object.keys(result.images).length === 0) delete result.images;
            if (result.properties) {
                delete result.properties.additional_backgrounds_alignment;
                delete result.properties.additional_backgrounds_tiling;
                delete result.properties.additional_backgrounds_size;
            }
        }

        return result;
    }

    function resolveEffectiveSidebarTheme(wsTheme, partsInput) {
        const activeWsTheme = normalizeWorkspaceTheme(wsTheme);
        const parts = normalizeThemeParts(partsInput);
        if (activeWsTheme && parts.sidebar !== false) {
            return activeWsTheme;
        }
        return null;
    }

    function previewColor(value) {
        if (!Array.isArray(value)) return value;
        const rgba = parseAnyColorWithAlpha(value);
        if (!rgba) return null;
        return `rgba(${rgba.r}, ${rgba.g}, ${rgba.b}, ${rgba.a})`;
    }

    function getRegionDiagramPalettes(activeTheme, baseTheme, prefersDark = true) {
        const dark = prefersDark !== false;
        const normActive = normalizeWorkspaceTheme(activeTheme);
        const p = getPreviewPalette(normActive, dark);
        const built = buildFirefoxTheme(normActive, DEFAULT_THEME_PARTS, null, dark);
        const c = (built && built.colors) || {};
        const fgDefault = p.isDark ? '#fbfbfe' : '#15141a';
        const onSet = {
            accent: p.accent,
            frame: { bg: p.frame, fg: fgDefault },
            tabs: { bg: p.tabActive, fg: p.tabText, top: p.accent },
            toolbar: { bg: p.toolbar, fg: c.toolbar_text || fgDefault },
            urlbar: { bg: p.urlbar, fg: c.toolbar_field_text || fgDefault },
            sidebar: { bg: c.sidebar || (p.isDark ? '#1e1d26' : '#ffffff'), fg: c.sidebar_text || fgDefault },
            popup: { bg: c.popup || (p.isDark ? '#2b2a33' : '#ffffff'), fg: c.popup_text || fgDefault }
        };

        const colors = Object.fromEntries(Object.entries(baseTheme?.colors || {})
            .map(([key, value]) => [key, previewColor(value)]));
        const hasUserTheme = isNonEmptyTheme(baseTheme);
        const baseDark = hasUserTheme ? detectThemeIsDark(baseTheme, dark) : dark;
        const nativeSet = baseDark
            ? {
                accent: '#6a6978',
                frame: { bg: '#1c1b22', fg: '#d6d5e0' },
                tabs: { bg: '#42414d', fg: '#fbfbfe', top: '#6a6978' },
                toolbar: { bg: '#2b2a33', fg: '#d6d5e0' },
                urlbar: { bg: '#1c1b22', fg: '#d6d5e0' },
                sidebar: { bg: '#1c1b22', fg: '#d6d5e0' },
                popup: { bg: '#2b2a33', fg: '#d6d5e0' }
            }
            : {
                accent: '#7a7988',
                frame: { bg: '#f0f0f4', fg: '#15141a' },
                tabs: { bg: '#ffffff', fg: '#15141a', top: '#8f8e9c' },
                toolbar: { bg: '#f9f9fb', fg: '#15141a' },
                urlbar: { bg: '#f0f0f4', fg: '#15141a' },
                sidebar: { bg: '#ffffff', fg: '#15141a' },
                popup: { bg: '#ffffff', fg: '#15141a' }
            };
        const offSet = hasUserTheme
            ? {
                accent: colors.tab_line || colors.icons_attention || nativeSet.accent,
                frame: { bg: colors.frame || nativeSet.frame.bg, fg: colors.tab_background_text || nativeSet.frame.fg },
                tabs: { bg: colors.tab_selected || colors.toolbar || nativeSet.tabs.bg, fg: colors.tab_text || colors.toolbar_text || colors.tab_background_text || nativeSet.tabs.fg, top: colors.tab_line || nativeSet.tabs.top },
                toolbar: { bg: colors.toolbar || nativeSet.toolbar.bg, fg: colors.toolbar_text || nativeSet.toolbar.fg },
                urlbar: { bg: colors.toolbar_field || nativeSet.urlbar.bg, fg: colors.toolbar_field_text || nativeSet.urlbar.fg },
                sidebar: { bg: colors.sidebar || nativeSet.sidebar.bg, fg: colors.sidebar_text || nativeSet.sidebar.fg },
                popup: { bg: colors.popup || colors.toolbar || colors.frame || nativeSet.popup.bg, fg: colors.popup_text || colors.toolbar_text || colors.tab_background_text || nativeSet.popup.fg }
            }
            : nativeSet;

        return { onSet: normActive ? onSet : offSet, offSet };
    }

    function getSidebarSurfaceColors(wsTheme, prefersDark = true) {
        const bundle = resolveThemeBundle(wsTheme, prefersDark);
        if (!bundle) return null;
        const c = bundle.palette.colors;
        const isDark = bundle.isDark;
        const bg = c.sidebar;
        const text = pickReadableText(bg);
        const header = isDark
            ? mixHex(bg, c.toolbar, 0.55)
            : mixHex(bg, '#ffffff', 0.45);
        return {
            bg,
            header,
            border: c.sidebar_border || (isDark ? 'rgba(255, 255, 255, 0.12)' : '#e0e0e6'),
            text,
            muted: isDark ? '#cfd0dc' : '#444452',
            dim: isDark ? '#a8a9ba' : '#666674',
            itemHover: isDark ? 'rgba(255, 255, 255, 0.1)' : 'rgba(0, 0, 0, 0.07)',
            inputBg: isDark ? mixHex(bg, '#000000', 0.22) : '#ffffff',
            modalBg: header,
            btnHover: isDark ? 'rgba(255, 255, 255, 0.1)' : 'rgba(0, 0, 0, 0.06)',
            cancelBg: isDark ? mixHex(bg, '#ffffff', 0.12) : mixHex(bg, '#000000', 0.08),
            cancelHover: isDark ? mixHex(bg, '#ffffff', 0.19) : mixHex(bg, '#000000', 0.14),
            accent: bundle.palette.accent,
            isDark
        };
    }

    function getToolbarInkColor(themeObj, prefersDark = true) {
        const colors = themeObj && themeObj.colors;
        if (colors && typeof colors === 'object') {
            if (typeof colors.icons === 'string' && parseAnyColorToRgb(colors.icons)) {
                return colors.icons;
            }
            if (typeof colors.toolbar_text === 'string' && parseAnyColorToRgb(colors.toolbar_text)) {
                return colors.toolbar_text;
            }
            const bg = parseAnyColorToRgb(colors.toolbar || colors.frame);
            if (bg) {
                return relativeLuminance(bg) < 0.35 ? '#fbfbfe' : '#15141a';
            }
        }
        return prefersDark !== false ? '#fbfbfe' : '#15141a';
    }

    function getContextMenuInkColor(themeObj, prefersDark = true) {
        const colors = themeObj && themeObj.colors;
        if (colors && typeof colors === 'object') {
            if (typeof colors.popup_text === 'string' && parseAnyColorToRgb(colors.popup_text)) {
                return colors.popup_text;
            }
            const popupBg = parseAnyColorToRgb(colors.popup);
            if (popupBg) {
                return relativeLuminance(popupBg) < 0.35 ? '#fbfbfe' : '#15141a';
            }
            const fallbackBg = parseAnyColorToRgb(colors.toolbar || colors.frame);
            if (fallbackBg) {
                return relativeLuminance(fallbackBg) < 0.35 ? '#fbfbfe' : '#15141a';
            }
        }
        return prefersDark !== false ? '#fbfbfe' : '#15141a';
    }

    function getThemeDisplayName(wsTheme, getMessageFn) {
        const norm = normalizeWorkspaceTheme(wsTheme);
        if (!norm) {
            return (typeof getMessageFn === 'function' && getMessageFn('themeDefaultLabel')) || 'Default';
        }
        if (norm.id === 'custom') {
            const label = (typeof getMessageFn === 'function' && getMessageFn('themeCustomColor')) || 'Custom color';
            return `${label} (${norm.color.toUpperCase()})`;
        }
        const preset = PRESET_MAP.get(norm.id);
        if (!preset) return norm.id;
        return (typeof getMessageFn === 'function' && getMessageFn(preset.nameKey)) || preset.fallbackName;
    }

    function themesEqual(a, b) {
        const na = normalizeWorkspaceTheme(a);
        const nb = normalizeWorkspaceTheme(b);
        if (!na && !nb) return true;
        if (!na || !nb) return false;
        return na.id === nb.id && na.mode === nb.mode && (na.color || '') === (nb.color || '');
    }

    const api = {
        DEFAULT_TOOLBAR_ICON_MODE,
        DEFAULT_THEME_PARTS,
        ACCENT_ONLY_THEME_PARTS,
        THEME_PART_KEYS,
        THEME_MODES,
        REGION_COLOR_KEYS,
        PRESETS,
        normalizeHex,
        normalizeWorkspaceTheme,
        normalizeThemeParts,
        partsForWorkspace,
        updateWorkspaceParts,
        resolveModeIsDark,
        buildCustomPalette,
        getPresets,
        getPresetById,
        resolveThemeBundle,
        resolveEffectiveSidebarTheme,
        getAccentColor,
        getPreviewPalette,
        isNonEmptyTheme,
        parseAnyColorToRgb,
        detectThemeIsDark,
        buildRestorableBaseTheme,
        buildFirefoxTheme,
        getRegionDiagramPalettes,
        getSidebarSurfaceColors,
        getToolbarInkColor,
        getContextMenuInkColor,
        getThemeDisplayName,
        themesEqual
    };

    global.WorkspacesThemes = api;
    if (typeof module !== 'undefined' && module.exports) {
        module.exports = api;
    }
})(typeof globalThis !== 'undefined' ? globalThis : window);
