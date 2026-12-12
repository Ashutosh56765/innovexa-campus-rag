import { useContext } from 'react';
import { ThemeContext } from '../context/themeContextInstance';

/**
 * Accesses the centralized ThemeContext (`theme`, `isDark`, `setTheme`, `toggleTheme`).
 */
export function useTheme() {
  const context = useContext(ThemeContext);
  if (!context) {
    throw new Error('useTheme must be used inside a ThemeProvider.');
  }
  return context;
}
