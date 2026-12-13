'use strict';

const http = require('node:http');
const zlib = require('node:zlib');
const crypto = require('node:crypto');

const TEST_IDS = Object.freeze({
  studentA: '65f1a2b3c4d5e6f7a8b9c101',
  studentB: '65f1a2b3c4d5e6f7a8b9c102',
  staffUser: '65f1a2b3c4d5e6f7a8b9c103',
  adminUser: '65f1a2b3c4d5e6f7a8b9c104',
  docOfficial1: '65f1a2b3c4d5e6f7a8b9d201',
  docPersonalA1: '65f1a2b3c4d5e6f7a8b9d202',
  docPersonalB1: '65f1a2b3c4d5e6f7a8b9d203',
  missingDocId: '65f1a2b3c4d5e6f7a8b9d999',
});

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    c ^= buf[i];
    for (let j = 0; j < 8; j += 1) {
      c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0);
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

/**
 * Builds a minimal valid single-page PDF buffer extractable by pdfjs-dist.
 */
function buildPdfFixture(text = 'Campus attendance rule is 75 percent.') {
  const safeText = String(text).replace(/[()\\]/g, ' ');
  const streamBody = `BT /F1 12 Tf 72 720 Td (${safeText}) Tj ET`;
  const objects = [
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
    '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n',
    '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>\nendobj\n',
    `4 0 obj\n<< /Length ${Buffer.byteLength(streamBody, 'ascii')} >>\nstream\n${streamBody}\nendstream\nendobj\n`,
    '5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n',
  ];

  let pdf = '%PDF-1.4\n';
  const offsets = [0];
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(pdf, 'ascii'));
    pdf += obj;
  }
  const xrefOffset = Buffer.byteLength(pdf, 'ascii');
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i < offsets.length; i += 1) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return Buffer.from(pdf, 'ascii');
}

/**
 * Builds a minimal valid DOCX (ZIP) archive extractable by mammoth.
 */
function buildDocxFixture(
  heading = 'Academic Handbook Policy',
  bodyText = 'Library access is open until 10 PM on weekdays.'
) {
  const esc = (str) =>
    String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');

  const files = [
    [
      '[Content_Types].xml',
      '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
    ],
    [
      '_rels/.rels',
      '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
    ],
    [
      'word/document.xml',
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>${esc(heading)}</w:t></w:r></w:p><w:p><w:r><w:t>${esc(bodyText)}</w:t></w:r></w:p></w:body></w:document>`,
    ],
  ];

  const locals = [];
  const cds = [];
  let offset = 0;

  for (const [name, content] of files) {
    const nameBuf = Buffer.from(name, 'utf8');
    const dataBuf = Buffer.from(content, 'utf8');
    const compBuf = zlib.deflateRawSync(dataBuf);
    const crc = crc32(dataBuf);

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(compBuf.length, 18);
    local.writeUInt32LE(dataBuf.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    locals.push(local, nameBuf, compBuf);

    const cd = Buffer.alloc(46);
    cd.writeUInt32LE(0x02014b50, 0);
    cd.writeUInt16LE(20, 4);
    cd.writeUInt16LE(20, 6);
    cd.writeUInt16LE(8, 10);
    cd.writeUInt32LE(crc, 16);
    cd.writeUInt32LE(compBuf.length, 20);
    cd.writeUInt32LE(dataBuf.length, 24);
    cd.writeUInt16LE(nameBuf.length, 28);
    cd.writeUInt32LE(offset, 42);
    cds.push(cd, nameBuf);

    offset += local.length + nameBuf.length + compBuf.length;
  }

  const cdBuf = Buffer.concat(cds);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(files.length, 8);
  eocd.writeUInt16LE(files.length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);

  return Buffer.concat([...locals, cdBuf, eocd]);
}

function buildTxtFixture(text = 'Semester registration closes on Friday at 5 PM.') {
  return Buffer.from(String(text), 'utf8');
}

function buildUnitVector(seed = 1, dimensions = 3072) {
  const vec = new Array(dimensions).fill(0);
  vec[seed % dimensions] = 0.8;
  vec[(seed + 7) % dimensions] = 0.6;
  return vec;
}

function ensureTestEnv() {
  process.env.NODE_ENV = 'test';
  if (!process.env.JWT_SECRET || process.env.JWT_SECRET.trim().length < 32) {
    process.env.JWT_SECRET = 'member5_isolated_test_jwt_secret_key_32chars';
  }
  if (!process.env.GEMINI_EMBEDDING_MODEL) {
    process.env.GEMINI_EMBEDDING_MODEL = 'gemini-embedding-001';
  }
  if (!process.env.GEMINI_GENERATION_MODEL) {
    process.env.GEMINI_GENERATION_MODEL = 'gemini-3.5-flash-lite';
  }
  if (!process.env.MONGODB_VECTOR_INDEX_NAME) {
    process.env.MONGODB_VECTOR_INDEX_NAME = 'campus_document_chunks_vector_index';
  }
}

async function startHttpServer(app) {
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  return {
    server,
    baseUrl: `http://127.0.0.1:${address.port}`,
    async close() {
      await new Promise((resolve) => server.close(resolve));
    },
  };
}

async function sendJsonRequest(baseUrl, path, { method = 'GET', token, body, headers = {} } = {}) {
  const reqHeaders = { ...headers };
  if (token) {
    reqHeaders.Authorization = `Bearer ${token}`;
  }
  if (body !== undefined && !reqHeaders['Content-Type']) {
    reqHeaders['Content-Type'] = 'application/json';
  }

  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers: reqHeaders,
    body:
      body === undefined
        ? undefined
        : typeof body === 'string'
          ? body
          : JSON.stringify(body),
  });

  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }

  return { status: res.status, headers: res.headers, json, text };
}

async function sendMultipartRequest(
  baseUrl,
  path,
  { token, files = [], fieldName = 'files', fields = {}, headers = {} } = {}
) {
  const formData = new FormData();
  for (const [k, v] of Object.entries(fields)) {
    if (v !== undefined) {
      formData.append(k, String(v));
    }
  }
  for (const item of files) {
    const blob = new Blob([item.buffer], { type: item.mimeType });
    formData.append(item.fieldName || fieldName, blob, item.filename);
  }

  const reqHeaders = { ...headers };
  if (token) {
    reqHeaders.Authorization = `Bearer ${token}`;
  }

  const res = await fetch(`${baseUrl}${path}`, {
    method: 'POST',
    headers: reqHeaders,
    body: formData,
  });

  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }

  return { status: res.status, headers: res.headers, json, text };
}

function deterministicObjectId(label) {
  return crypto.createHash('sha256').update(String(label)).digest('hex').slice(0, 24);
}

module.exports = {
  TEST_IDS,
  buildPdfFixture,
  buildDocxFixture,
  buildTxtFixture,
  buildUnitVector,
  ensureTestEnv,
  startHttpServer,
  sendJsonRequest,
  sendMultipartRequest,
  deterministicObjectId,
};
