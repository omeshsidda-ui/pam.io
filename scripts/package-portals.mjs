import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

function readFlagValue(argv, index, flag) {
  const value = argv[index + 1];
  if (value === undefined || value === "" || value.startsWith("--")) {
    throw new Error(`Missing value for ${flag}`);
  }
  return value;
}

function parseArgs(argv) {
  let outDir = "";
  let distDir = path.resolve("dist");
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--out") {
      outDir = readFlagValue(argv, i, "--out");
      i++;
    } else if (arg.startsWith("--out=")) {
      outDir = arg.slice("--out=".length);
      if (!outDir || outDir.startsWith("--")) {
        throw new Error("Missing value for --out=");
      }
    } else if (arg === "--dist") {
      distDir = path.resolve(readFlagValue(argv, i, "--dist"));
      i++;
    } else if (arg.startsWith("--dist=")) {
      const val = arg.slice("--dist=".length);
      if (!val || val.startsWith("--")) {
        throw new Error("Missing value for --dist=");
      }
      distDir = path.resolve(val);
    }
  }
  if (!outDir) {
    outDir = path.resolve("portal-artifacts");
  }
  return { outDir: path.resolve(outDir), distDir };
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc = CRC_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function collectFiles(rootDir, currentDir = rootDir, list = []) {
  const entries = fs.readdirSync(currentDir, { withFileTypes: true });
  entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  for (const entry of entries) {
    if (entry.name === ".DS_Store") continue;
    const absPath = path.join(currentDir, entry.name);
    if (entry.isDirectory()) {
      collectFiles(rootDir, absPath, list);
    } else if (entry.isFile()) {
      const relPath = path.relative(rootDir, absPath).split(path.sep).join("/");
      const data = fs.readFileSync(absPath);
      list.push({ relPath, data });
    }
  }
  return list;
}

function validateDist(distDir, files) {
  if (!files.some((f) => f.relPath === "index.html")) {
    throw new Error("dist/index.html is missing at root");
  }
  if (files.length > 1000) {
    throw new Error(`Too many files in dist (${files.length} > 1000)`);
  }
  const totalBytes = files.reduce((sum, f) => sum + f.data.length, 0);
  const maxBytes = 20 * 1024 * 1024;
  if (totalBytes > maxBytes) {
    throw new Error(
      `Total dist size ${(totalBytes / (1024 * 1024)).toFixed(2)} MB exceeds 20 MB limit`,
    );
  }

  for (const file of files) {
    if (file.relPath === "index.html") {
      const html = file.data.toString("utf8");
      const badAttr = html.match(
        /\b(?:src|href|content)\s*=\s*["']\/(?!\/)[^"']*["']/gi,
      );
      if (badAttr) {
        throw new Error(
          `Leading-slash URL found in dist/index.html: ${badAttr.join(", ")}`,
        );
      }
      const badCssUrl = html.match(/url\(\s*['"]?\/(?!\/)[^)]+\)/gi);
      if (badCssUrl) {
        throw new Error(
          `Leading-slash CSS url() found in dist/index.html: ${badCssUrl.join(", ")}`,
        );
      }
    } else if (file.relPath.endsWith(".css")) {
      const css = file.data.toString("utf8");
      const badUrl = css.match(/url\(\s*['"]?\/(?!\/)[^)]+\)/gi);
      if (badUrl) {
        throw new Error(
          `Leading-slash URL found in dist/${file.relPath}: ${badUrl.join(", ")}`,
        );
      }
    } else if (file.relPath.endsWith(".js")) {
      const js = file.data.toString("utf8");
      const badAssetRef = js.match(
        /[`'"]\/(?:assets\/|fonts\/|favicon\.png|social-preview\.png)[^`'"]*[`'"]/g,
      );
      if (badAssetRef) {
        throw new Error(
          `Leading-slash asset/font reference found in dist/${file.relPath}: ${badAssetRef.join(", ")}`,
        );
      }
    }
  }

  return totalBytes;
}

function buildZipBuffer(files) {
  // Deterministic DOS timestamp: 2026-01-01 00:00:00
  const dosTime = 0;
  const dosDate = ((2026 - 1980) << 9) | (1 << 5) | 1;
  const utf8Flag = 0x0800;

  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const file of files) {
    const nameBuf = Buffer.from(file.relPath, "utf8");
    const raw = file.data;
    const crc = crc32(raw);

    let method = 0;
    let payload = raw;
    if (raw.length > 0) {
      const deflated = zlib.deflateRawSync(raw, { level: 9 });
      if (deflated.length < raw.length) {
        method = 8;
        payload = deflated;
      }
    }

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0); // Local file header signature
    localHeader.writeUInt16LE(20, 4); // Version needed to extract (2.0)
    localHeader.writeUInt16LE(utf8Flag, 6); // General purpose bit flag
    localHeader.writeUInt16LE(method, 8); // Compression method
    localHeader.writeUInt16LE(dosTime, 10); // Last mod file time
    localHeader.writeUInt16LE(dosDate, 12); // Last mod file date
    localHeader.writeUInt32LE(crc, 14); // CRC-32
    localHeader.writeUInt32LE(payload.length, 18); // Compressed size
    localHeader.writeUInt32LE(raw.length, 22); // Uncompressed size
    localHeader.writeUInt16LE(nameBuf.length, 26); // File name length
    localHeader.writeUInt16LE(0, 28); // Extra field length

    localParts.push(localHeader, nameBuf, payload);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0); // Central file header signature
    centralHeader.writeUInt16LE((3 << 8) | 20, 4); // Version made by (Unix, 2.0)
    centralHeader.writeUInt16LE(20, 6); // Version needed to extract
    centralHeader.writeUInt16LE(utf8Flag, 8); // General purpose bit flag
    centralHeader.writeUInt16LE(method, 10); // Compression method
    centralHeader.writeUInt16LE(dosTime, 12); // Last mod file time
    centralHeader.writeUInt16LE(dosDate, 14); // Last mod file date
    centralHeader.writeUInt32LE(crc, 16); // CRC-32
    centralHeader.writeUInt32LE(payload.length, 20); // Compressed size
    centralHeader.writeUInt32LE(raw.length, 24); // Uncompressed size
    centralHeader.writeUInt16LE(nameBuf.length, 28); // File name length
    centralHeader.writeUInt16LE(0, 30); // Extra field length
    centralHeader.writeUInt16LE(0, 32); // File comment length
    centralHeader.writeUInt16LE(0, 34); // Disk number start
    centralHeader.writeUInt16LE(0, 36); // Internal file attributes
    centralHeader.writeUInt32LE((0o100644 << 16) >>> 0, 38); // External file attributes
    centralHeader.writeUInt32LE(offset, 42); // Relative offset of local header

    centralParts.push(centralHeader, nameBuf);

    offset += localHeader.length + nameBuf.length + payload.length;
  }

  const centralBuffer = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0); // End of central dir signature
  eocd.writeUInt16LE(0, 4); // Number of this disk
  eocd.writeUInt16LE(0, 6); // Disk where central directory starts
  eocd.writeUInt16LE(files.length, 8); // Number of central dir records on this disk
  eocd.writeUInt16LE(files.length, 10); // Total number of central dir records
  eocd.writeUInt32LE(centralBuffer.length, 12); // Size of central directory
  eocd.writeUInt32LE(offset, 16); // Offset of start of central directory
  eocd.writeUInt16LE(0, 20); // ZIP file comment length

  return Buffer.concat([...localParts, centralBuffer, eocd]);
}

function main() {
  const { outDir, distDir } = parseArgs(process.argv.slice(2));
  if (!fs.existsSync(distDir) || !fs.statSync(distDir).isDirectory()) {
    throw new Error(`dist directory not found: ${distDir}`);
  }
  const relOut = path.relative(distDir, outDir);
  if (relOut === "" || (!relOut.startsWith("..") && !path.isAbsolute(relOut))) {
    throw new Error(`--out directory (${outDir}) must not be inside dist (${distDir})`);
  }

  const files = collectFiles(distDir);
  const totalBytes = validateDist(distDir, files);
  const zipBuffer = buildZipBuffer(files);

  fs.mkdirSync(outDir, { recursive: true });
  const targets = ["dist-itch.zip", "dist-crazygames.zip"];
  for (const name of targets) {
    fs.writeFileSync(path.join(outDir, name), zipBuffer);
  }

  console.log(
    `Packaged ${files.length} files (${totalBytes} bytes raw, ${zipBuffer.length} bytes zip) -> ${targets.map((t) => path.join(outDir, t)).join(", ")}`,
  );
}

main();
