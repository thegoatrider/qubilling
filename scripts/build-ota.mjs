import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const rootDistDir = path.resolve(process.cwd(), 'dist');
const clientDistDir = path.join(rootDistDir, 'client');
const DIST_DIR = fs.existsSync(clientDistDir) ? clientDistDir : rootDistDir;
const OTA_DIR = path.join(DIST_DIR, 'ota');
const BUNDLE_PATH = path.join(OTA_DIR, 'bundle.zip');
const MANIFEST_PATH = path.join(OTA_DIR, 'manifest.json');
const VERSION_FILE = path.join(DIST_DIR, 'ota-version.txt');

const BASE_OTA_URL = (
  process.env.VITE_QUBILLING_PUBLIC_URL || 'https://qubilling.aadityapandey295.workers.dev'
).replace(/\/+$/, '');

// CRC32 table for standard ZIP generation (zero external dependencies)
const CRC_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let k = 0; k < 8; k++) {
    c = (c & 1) ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  CRC_TABLE[i] = c >>> 0;
}

function crc32(buf) {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc = CRC_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function collectFiles(dir, baseDir = dir) {
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    const rel = path.relative(baseDir, full).replace(/\\/g, '/');
    if (rel === 'ota' || rel.startsWith('ota/')) continue;
    if (entry.isDirectory()) {
      files.push(...collectFiles(full, baseDir));
    } else if (entry.isFile()) {
      files.push({ rel, full });
    }
  }
  return files;
}

function buildZip(files) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const { rel, full } of files) {
    const data = fs.readFileSync(full);
    const compressed = zlib.deflateRawSync(data);
    const nameBuf = Buffer.from(rel, 'utf8');
    const crc = crc32(data);

    // Local file header (30 bytes + filename)
    const local = Buffer.alloc(30 + nameBuf.length);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4); // version needed
    local.writeUInt16LE(0, 6); // flags
    local.writeUInt16LE(8, 8); // deflate
    local.writeUInt16LE(0, 10); // mod time
    local.writeUInt16LE(0, 12); // mod date
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    nameBuf.copy(local, 30);

    localParts.push(local, compressed);

    // Central directory header (46 bytes + filename)
    const central = Buffer.alloc(46 + nameBuf.length);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0, 8);
    central.writeUInt16LE(8, 10);
    central.writeUInt16LE(0, 12);
    central.writeUInt16LE(0, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(compressed.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);
    nameBuf.copy(central, 46);

    centralParts.push(central);
    offset += local.length + compressed.length;
  }

  const centralDir = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(files.length, 8);
  eocd.writeUInt16LE(files.length, 10);
  eocd.writeUInt32LE(centralDir.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralDir, eocd]);
}

if (!fs.existsSync(DIST_DIR)) {
  console.error('dist/ directory not found. Run vite build first.');
  process.exit(1);
}

const version = fs.existsSync(VERSION_FILE)
  ? fs.readFileSync(VERSION_FILE, 'utf8').trim()
  : `1.0.0-${Date.now()}`;

fs.mkdirSync(OTA_DIR, { recursive: true });
const files = collectFiles(DIST_DIR);
const zipBuffer = buildZip(files);
fs.writeFileSync(BUNDLE_PATH, zipBuffer);

const manifest = {
  version,
  url: `${BASE_OTA_URL}/ota/bundle.zip?v=${encodeURIComponent(version)}`,
  builtAt: new Date().toISOString(),
  sizeBytes: zipBuffer.length,
};
fs.writeFileSync(MANIFEST_PATH, JSON.stringify(manifest, null, 2));

console.log(
  `[OTA] Generated ${path.relative(process.cwd(), BUNDLE_PATH)} (${(
    zipBuffer.length / 1024
  ).toFixed(1)} KB) · version=${version}`
);
