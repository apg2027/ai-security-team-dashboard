'use client';

import { useEffect } from 'react';
import { useTheme } from 'next-themes';

// Dashboard theme variable -> the variable this app's design tokens are built from (globals.css).
const HOST_TOKENS: ReadonlyArray<readonly [string, string]> = [
  ['--background', '--host-background'],
  ['--foreground', '--host-foreground'],
  ['--hud', '--host-hud'],
  ['--hud-dim', '--host-dim'],
  ['--hud-amber', '--host-gold'],
];

/** Follows the dashboard this app is embedded in, so its theme presets and light/dark mode apply here too. */
export function HostThemeSync() {
  const { setTheme } = useTheme();

  useEffect(() => {
    let host: HTMLElement;
    try {
      if (window.parent === window) return;
      host = window.parent.document.documentElement;
    } catch {
      return; // not embedded by the dashboard's origin: keep the built-in defaults
    }
    const apply = () => {
      const styles = window.parent.getComputedStyle(host);
      const root = document.documentElement;
      HOST_TOKENS.forEach(([from, to]) => {
        const value = styles.getPropertyValue(from).trim();
        if (value) root.style.setProperty(to, value);
      });
      setTheme(host.dataset.resolvedMode === 'light' ? 'light' : 'dark');
    };
    apply();
    const observer = new MutationObserver(apply);
    observer.observe(host, {
      attributes: true,
      attributeFilter: ['style', 'data-mode', 'data-resolved-mode', 'data-theme-preset'],
    });
    return () => observer.disconnect();
  }, [setTheme]);

  return null;
}
