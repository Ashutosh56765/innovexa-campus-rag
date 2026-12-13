import fs from 'node:fs';
import { registerHooks } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { transformWithOxc } from '../../client/node_modules/vite/dist/node/index.js';

const CLIENT_NODE_MODULES = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../client/node_modules'
);

let hooksRegistered = false;

/**
 * Registers Node ESM resolution and JSX transformation hooks using the repository's
 * installed Vite OXC compiler so React `.jsx` components can be imported and
 * rendered via `react-dom/server` in automated Node tests without extra packages.
 */
export function registerFrontendTestHooks() {
  if (hooksRegistered) {
    return;
  }
  hooksRegistered = true;

  registerHooks({
    resolve(specifier, context, nextResolve) {
      if (specifier === 'react' || specifier === 'react-dom/server' || specifier === 'react/jsx-runtime') {
        const sub =
          specifier === 'react'
            ? 'react/index.js'
            : specifier === 'react/jsx-runtime'
              ? 'react/jsx-runtime.js'
              : 'react-dom/server.node.js';
        return {
          shortCircuit: true,
          url: pathToFileURL(path.join(CLIENT_NODE_MODULES, sub)).href,
        };
      }

      if (specifier.startsWith('./') || specifier.startsWith('../')) {
        if (specifier.endsWith('.css')) {
          const cssUrl = new URL(specifier, context.parentURL);
          return { shortCircuit: true, url: cssUrl.href };
        }
        try {
          return nextResolve(specifier, context);
        } catch (err) {
          if (err.code === 'ERR_MODULE_NOT_FOUND') {
            for (const ext of ['.js', '.jsx']) {
              if (!specifier.endsWith(ext)) {
                const candidateUrl = new URL(`${specifier}${ext}`, context.parentURL);
                if (fs.existsSync(fileURLToPath(candidateUrl))) {
                  return nextResolve(`${specifier}${ext}`, context);
                }
              }
            }
          }
          throw err;
        }
      }

      return nextResolve(specifier, context);
    },

    load(url, context, nextLoad) {
      if (url.endsWith('.css')) {
        return {
          format: 'module',
          shortCircuit: true,
          source: 'export default {};',
        };
      }

      if (url.endsWith('.jsx')) {
        const filePath = fileURLToPath(url);
        const rawSource = fs.readFileSync(filePath, 'utf8');
        const result = transformWithOxc(rawSource, filePath, {
          lang: 'jsx',
          jsx: {
            runtime: 'automatic',
          },
        });
        return {
          format: 'module',
          shortCircuit: true,
          source: result.code,
        };
      }

      return nextLoad(url, context);
    },
  });
}

export function ensureBrowserTestGlobals() {
  const sessionStore = new Map();
  globalThis.window = {
    sessionStorage: {
      getItem: (key) => (sessionStore.has(key) ? sessionStore.get(key) : null),
      setItem: (key, val) => sessionStore.set(key, String(val)),
      removeItem: (key) => sessionStore.delete(key),
      clear: () => sessionStore.clear(),
    },
  };
  return sessionStore;
}
