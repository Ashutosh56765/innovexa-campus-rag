export const THEME_STORAGE_KEY = 'innovexa_theme';
export const LIGHT_THEME = 'light';
export const DARK_THEME = 'dark';

/**
 * Normalizes any theme value to `'light'` or `'dark'`, defaulting to `'light'`.
 * @param {unknown} value
 * @returns {'light' | 'dark'}
 */
export function normalizeTheme(value) {
  return value === DARK_THEME ? DARK_THEME : LIGHT_THEME;
}

/**
 * Reads the persisted theme from localStorage safely, defaulting to `'light'`.
 * @returns {'light' | 'dark'}
 */
export function getSavedTheme() {
  try {
    if (typeof window === 'undefined' || !window.localStorage) {
      return LIGHT_THEME;
    }
    return normalizeTheme(window.localStorage.getItem(THEME_STORAGE_KEY));
  } catch {
    return LIGHT_THEME;
  }
}

/**
 * Persists the selected theme to localStorage without throwing if storage is blocked.
 * @param {'light' | 'dark'} theme
 */
export function saveTheme(theme) {
  const normalized = normalizeTheme(theme);
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(THEME_STORAGE_KEY, normalized);
    }
  } catch {
    // Ignore storage quota or privacy-mode access errors.
  }
}

/**
 * Applies `data-theme` and `colorScheme` to the root document element.
 * @param {'light' | 'dark'} theme
 */
export function applyThemeToDocument(theme) {
  const normalized = normalizeTheme(theme);
  if (typeof document !== 'undefined' && document.documentElement) {
    document.documentElement.setAttribute('data-theme', normalized);
    document.documentElement.style.colorScheme = normalized;
  }
}
