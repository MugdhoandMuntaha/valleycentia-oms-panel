export type PanelTheme = 'dark' | 'light';

export const PANEL_THEME_STORAGE_KEY = 'valleycentia_panel_theme';
export const PANEL_THEME_CHANGE_EVENT = 'valleycentia-panel-theme-change';
export const DEFAULT_PANEL_THEME: PanelTheme = 'dark';

export function normalizePanelTheme(value: unknown): PanelTheme {
    return value === 'light' ? 'light' : 'dark';
}

export function readStoredPanelTheme(): PanelTheme {
    if (typeof window === 'undefined') return DEFAULT_PANEL_THEME;
    try {
        const stored = window.localStorage.getItem(PANEL_THEME_STORAGE_KEY);
        if (stored === 'light' || stored === 'dark') {
            return stored;
        }
    } catch {
        // Storage unavailable (private mode or sandboxed frame)
    }
    const domTheme = document.documentElement?.dataset?.theme;
    return normalizePanelTheme(domTheme);
}

export function applyPanelTheme(theme: PanelTheme, persist = true): PanelTheme {
    const resolved = normalizePanelTheme(theme);
    if (typeof document !== 'undefined') {
        document.documentElement.dataset.theme = resolved;
        document.documentElement.style.colorScheme = resolved;
    }
    if (persist && typeof window !== 'undefined') {
        try {
            window.localStorage.setItem(PANEL_THEME_STORAGE_KEY, resolved);
        } catch {
            // Ignore storage quota / access errors
        }
        window.dispatchEvent(new CustomEvent<PanelTheme>(PANEL_THEME_CHANGE_EVENT, { detail: resolved }));
    }
    return resolved;
}

/**
 * Runs synchronously before paint in layout <head> to prevent theme flash on load.
 */
export const PANEL_THEME_INIT_SCRIPT = `(function(){try{var k='${PANEL_THEME_STORAGE_KEY}';var t=localStorage.getItem(k);var v=(t==='light'||t==='dark')?t:'${DEFAULT_PANEL_THEME}';document.documentElement.dataset.theme=v;document.documentElement.style.colorScheme=v;}catch(e){document.documentElement.dataset.theme='${DEFAULT_PANEL_THEME}';document.documentElement.style.colorScheme='${DEFAULT_PANEL_THEME}';}})();`;
