# Member 5 Test Fixtures

All fixtures in `member5-testing-package/fixtures/` are **100% synthetic and generated in memory at test runtime**.

## Safety & Privacy Guarantees

- **No real credentials:** Zero `.env` files, real Gemini API keys, MongoDB Atlas URIs, real passwords, or production JWT secrets exist in this folder.
- **No real user or campus documents:** Synthetic PDFs, DOCX ZIP archives, and TXT buffers are constructed programmatically by `fixtureBuilder.js` using non-sensitive academic placeholder text (e.g., `"Campus attendance rule is 75 percent."`).
- **No persistent database writes:** Backend, integration, RAG, and security suites mock Mongoose model persistence and external Gemini/Atlas endpoints in memory unless an explicit opt-in test environment is configured.
- **Automatic temp cleanup:** Any multipart upload written to `server/uploads/` during an Express HTTP test is verified cleaned up after the request completes.

## Included Modules

- `fixtureBuilder.js` — Programmatic builders for valid PDF, DOCX, TXT, malformed/spoofed signatures, ZIP-bomb headers, 3072-dimensional normalized unit vectors, synthetic `User`/`Document`/`DocumentChunk` IDs, ephemeral HTTP server lifecycle helpers, and multipart `FormData` upload helpers.
- `jsxLoader.mjs` — Lightweight Node ESM loader using the repository's already-installed `vite` (`transformWithOxc`) and Node `registerHooks` so `.jsx` React components and extensionless relative imports under `client/src/` can be imported and rendered via `react-dom/server` without installing extra packages.
