'use client';

import { useEffect, useState } from 'react';
import { Moon, Sun } from 'lucide-react';
import {
    applyPanelTheme,
    DEFAULT_PANEL_THEME,
    normalizePanelTheme,
    PANEL_THEME_CHANGE_EVENT,
    PANEL_THEME_STORAGE_KEY,
    PanelTheme,
    readStoredPanelTheme,
} from '@/lib/theme';

export function ThemeToggle() {
    const [theme, setTheme] = useState<PanelTheme>(DEFAULT_PANEL_THEME);
    const [mounted, setMounted] = useState(false);

    useEffect(() => {
        const initial = readStoredPanelTheme();
        setTheme(initial);
        applyPanelTheme(initial, false);
        setMounted(true);

        const handleStorage = (event: StorageEvent) => {
            if (event.key === PANEL_THEME_STORAGE_KEY) {
                const next = normalizePanelTheme(event.newValue);
                setTheme(next);
                applyPanelTheme(next, false);
            }
        };

        const handleThemeEvent = (event: Event) => {
            const customEvent = event as CustomEvent<PanelTheme>;
            setTheme(normalizePanelTheme(customEvent.detail));
        };

        window.addEventListener('storage', handleStorage);
        window.addEventListener(PANEL_THEME_CHANGE_EVENT, handleThemeEvent);
        return () => {
            window.removeEventListener('storage', handleStorage);
            window.removeEventListener(PANEL_THEME_CHANGE_EVENT, handleThemeEvent);
        };
    }, []);

    const selectTheme = (next: PanelTheme) => {
        setTheme(next);
        applyPanelTheme(next, true);
    };

    const activeTheme = mounted ? theme : DEFAULT_PANEL_THEME;

    return (
        <div
            role="group"
            aria-label="Panel color theme"
            style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 2,
                padding: 3,
                borderRadius: 'var(--radius-full)',
                background: 'var(--color-bg-tertiary)',
                border: '1px solid var(--color-border)',
            }}
        >
            <button
                type="button"
                onClick={() => selectTheme('dark')}
                aria-pressed={activeTheme === 'dark'}
                title="Switch to Dark theme"
                style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 5,
                    padding: '4px 10px',
                    borderRadius: 'var(--radius-full)',
                    border: 'none',
                    cursor: 'pointer',
                    fontSize: 12,
                    fontWeight: activeTheme === 'dark' ? 600 : 500,
                    background: activeTheme === 'dark' ? 'var(--color-bg-secondary)' : 'transparent',
                    color: activeTheme === 'dark' ? 'var(--color-text-primary)' : 'var(--color-text-muted)',
                    boxShadow: activeTheme === 'dark' ? 'var(--shadow-sm)' : 'none',
                    transition: 'all var(--transition-fast)',
                }}
            >
                <Moon size={13} />
                <span>Dark</span>
            </button>
            <button
                type="button"
                onClick={() => selectTheme('light')}
                aria-pressed={activeTheme === 'light'}
                title="Switch to Light theme"
                style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 5,
                    padding: '4px 10px',
                    borderRadius: 'var(--radius-full)',
                    border: 'none',
                    cursor: 'pointer',
                    fontSize: 12,
                    fontWeight: activeTheme === 'light' ? 600 : 500,
                    background: activeTheme === 'light' ? 'var(--color-bg-secondary)' : 'transparent',
                    color: activeTheme === 'light' ? 'var(--color-text-primary)' : 'var(--color-text-muted)',
                    boxShadow: activeTheme === 'light' ? 'var(--shadow-sm)' : 'none',
                    transition: 'all var(--transition-fast)',
                }}
            >
                <Sun size={13} />
                <span>Light</span>
            </button>
        </div>
    );
}
