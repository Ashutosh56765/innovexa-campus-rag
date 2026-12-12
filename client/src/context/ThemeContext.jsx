import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  applyThemeToDocument,
  DARK_THEME,
  getSavedTheme,
  LIGHT_THEME,
  normalizeTheme,
  saveTheme,
} from '../utils/themeStorage';
import { ThemeContext } from './themeContextInstance';

/**
 * Centralized theme provider synchronizing React state, root `data-theme`,
 * and safe `localStorage` persistence.
 */
export function ThemeProvider({ children }) {
  const [theme, setThemeState] = useState(() => getSavedTheme());

  useEffect(() => {
    applyThemeToDocument(theme);
    saveTheme(theme);
  }, [theme]);

  const setTheme = useCallback((nextTheme) => {
    setThemeState(normalizeTheme(nextTheme));
  }, []);

  const toggleTheme = useCallback(() => {
    setThemeState((prev) => (prev === DARK_THEME ? LIGHT_THEME : DARK_THEME));
  }, []);

  const value = useMemo(
    () => ({
      theme,
      isDark: theme === DARK_THEME,
      setTheme,
      toggleTheme,
    }),
    [theme, setTheme, toggleTheme]
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}
