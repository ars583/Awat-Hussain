import { crc32WithExclusions } from '../utils/binaryCalibration';
import { MAX_ECU_BINARY_BYTES, computeSha256Hex } from '../utils/ecuBinaryStorage';
import { FileImportResult, FlashFormatType } from './types';

export const MIN_RAW_ECU_BINARY_BYTES = 32_768; // 32 KB minimum for flash dumps

export const ALLOWED_ECU_EXTENSIONS = new Set([
  'bin',
  'ori',
  'mod',
  'mpc',
  'fls',
  'rom',
  'hex',
  's19',
  'srec',
  'mot',
  'cuw',
  'dat',
  'ecu',
  'full',
  'cal',
  'tun',
  'bkp',
  'sw',
  'dim',
  'kess',
  'ktag',
  'sgo',
  'frf',
  'vbf',
  'ols',
  'bcf',
  'dtf',
]);

export function extractFileExtension(fileName: string): string {
  const base = fileName.trim().split(/[/\\]/).pop() ?? '';
  const dotIdx = base.lastIndexOf('.');
  if (dotIdx <= 0 || dotIdx === base.length - 1) return '';
  return base.slice(dotIdx + 1).toLowerCase();
}

export function validateFileExtension(fileName: string): {
  valid: boolean;
  extension: string;
  reason?: string;
} {
  const ext = extractFileExtension(fileName);
  if (!ext) {
    return {
      valid: false,
      extension: '',
      reason: 'Missing file extension — expected .bin, .ori, .mod, .mpc, .fls, .hex, .s19, or .srec.',
    };
  }
  if (!ALLOWED_ECU_EXTENSIONS.has(ext)) {
    return {
      valid: false,
      extension: ext,
      reason: `Unsupported file extension ".${ext}" — rejected to prevent non-ECU file processing.`,
    };
  }
  return { valid: true, extension: ext };
}

function decodeHexPayloadStrict(
  bytes: Uint8Array,
  format: 'intel_hex' | 'motorola_srec'
): { ok: boolean; decoded: Uint8Array; errors: string[] } {
  const errors: string[] = [];
  const text = new TextDecoder('latin1').decode(
    bytes.subarray(0, Math.min(bytes.length, 24 * 1024 * 1024))
  );
  const lines = text.split(/\r?\n/);
  const chunks: Array<{ addr: number; data: Uint8Array }> = [];
  let extUpperAddr = 0;
  let maxEnd = 0;
  let eofSeen = false;

  for (let lineIdx = 0; lineIdx < lines.length; lineIdx++) {
    const line = lines[lineIdx].trim();
    if (!line) continue;

    if (format === 'intel_hex') {
      if (!line.startsWith(':') || !/^:[0-9A-Fa-f]+$/.test(line) || line.length < 11) {
        errors.push(`Corrupted Intel HEX syntax on line ${lineIdx + 1}.`);
        break;
      }
      const byteCount = parseInt(line.slice(1, 3), 16);
      const expectedLen = 11 + byteCount * 2;
      if (line.length !== expectedLen) {
        errors.push(`Invalid Intel HEX byte count on line ${lineIdx + 1}.`);
        break;
      }
      let sum = 0;
      for (let p = 1; p < line.length; p += 2) {
        sum = (sum + parseInt(line.slice(p, p + 2), 16)) & 0xff;
      }
      if (sum !== 0) {
        errors.push(`Intel HEX record checksum failure on line ${lineIdx + 1}.`);
        break;
      }
      const addr16 = parseInt(line.slice(3, 7), 16);
      const recType = parseInt(line.slice(7, 9), 16);
      if (recType === 0x01) {
        eofSeen = true;
      } else if (recType === 0x04 && byteCount === 2) {
        extUpperAddr = (parseInt(line.slice(9, 13), 16) << 16) >>> 0;
      } else if (recType === 0x02 && byteCount === 2) {
        extUpperAddr = (parseInt(line.slice(9, 13), 16) << 4) >>> 0;
      } else if (recType === 0x00) {
        const data = new Uint8Array(byteCount);
        for (let i = 0; i < byteCount; i++) {
          data[i] = parseInt(line.slice(9 + i * 2, 11 + i * 2), 16) & 0xff;
        }
        const absAddr = (extUpperAddr + addr16) >>> 0;
        chunks.push({ addr: absAddr, data });
        if (absAddr + byteCount <= MAX_ECU_BINARY_BYTES) {
          maxEnd = Math.max(maxEnd, absAddr + byteCount);
        }
      }
    } else {
      if (!/^S[0-9][0-9A-Fa-f]+$/i.test(line) || line.length < 8) {
        errors.push(`Corrupted Motorola S-Record syntax on line ${lineIdx + 1}.`);
        break;
      }
      const type = line[1];
      const count = parseInt(line.slice(2, 4), 16);
      if (line.length !== 4 + count * 2 || count < 3) {
        errors.push(`Invalid S-Record byte length on line ${lineIdx + 1}.`);
        break;
      }
      let sum = count;
      for (let p = 4; p < line.length - 2; p += 2) {
        sum = (sum + parseInt(line.slice(p, p + 2), 16)) & 0xff;
      }
      const recChecksum = parseInt(line.slice(line.length - 2), 16);
      if (((sum + recChecksum) & 0xff) !== 0xff) {
        errors.push(`Motorola S-Record checksum failure on line ${lineIdx + 1}.`);
        break;
      }

      const addrChars = type === '1' ? 4 : type === '2' ? 6 : type === '3' ? 8 : 0;
      if (type === '7' || type === '8' || type === '9') {
        eofSeen = true;
        continue;
      }
      if (addrChars === 0) continue;

      const addrBytes = addrChars / 2;
      const dataLen = count - addrBytes - 1;
      if (dataLen < 0) {
        errors.push(`Malformed S-Record address field on line ${lineIdx + 1}.`);
        break;
      }
      const absAddr = parseInt(line.slice(4, 4 + addrChars), 16) >>> 0;
      const data = new Uint8Array(dataLen);
      const dataStart = 4 + addrChars;
      for (let i = 0; i < dataLen; i++) {
        data[i] = parseInt(line.slice(dataStart + i * 2, dataStart + i * 2 + 2), 16) & 0xff;
      }
      chunks.push({ addr: absAddr, data });
      if (absAddr + dataLen <= MAX_ECU_BINARY_BYTES) {
        maxEnd = Math.max(maxEnd, absAddr + dataLen);
      }
    }
  }

  if (chunks.length === 0 && errors.length === 0) {
    errors.push('No flash data records found inside text firmware container.');
  }
  if (errors.length > 0) {
    return { ok: false, decoded: new Uint8Array(0), errors };
  }

  if (!eofSeen) {
    // Allow missing EOF if data exists, but note warning at caller if needed
  }

  if (maxEnd > 0 && maxEnd <= 8 * 1024 * 1024) {
    const out = new Uint8Array(maxEnd);
    out.fill(0xff);
    for (const c of chunks) {
      if (c.addr + c.data.length <= out.length) {
        out.set(c.data, c.addr);
      }
    }
    return { ok: true, decoded: out, errors: [] };
  }

  let totalBytes = 0;
  for (const c of chunks) totalBytes += c.data.length;
  const packed = new Uint8Array(Math.min(MAX_ECU_BINARY_BYTES, totalBytes));
  let offset = 0;
  for (const c of chunks) {
    const take = Math.min(c.data.length, packed.length - offset);
    if (take <= 0) break;
    packed.set(c.data.subarray(0, take), offset);
    offset += take;
  }
  return { ok: true, decoded: packed, errors: [] };
}

function detectFormat(bytes: Uint8Array, ext: string): FlashFormatType {
  if (bytes.length >= 11) {
    const headLen = Math.min(256, bytes.length);
    let hasZero = false;
    let head = '';
    for (let i = 0; i < headLen; i++) {
      if (bytes[i] === 0) {
        hasZero = true;
        break;
      }
      head += String.fromCharCode(bytes[i]);
    }
    if (!hasZero) {
      const trimmed = head.trimStart();
      if (/^:[0-9A-Fa-f]{8,}/.test(trimmed)) return 'intel_hex';
      if (/^S[0-9][0-9A-Fa-f]{6,}/i.test(trimmed)) return 'motorola_srec';
    }
  }
  if (ext === 'hex') return 'intel_hex';
  if (ext === 's19' || ext === 'srec' || ext === 'mot') return 'motorola_srec';
  return 'raw_binary';
}

function checkBinaryIntegrityHealth(bytes: Uint8Array): {
  corruptReasons: string[];
  warnings: string[];
} {
  const corruptReasons: string[] = [];
  const warnings: string[] = [];

  if (bytes.byteLength === 0) {
    corruptReasons.push('Binary file is empty (0 bytes).');
    return { corruptReasons, warnings };
  }
  if (bytes.byteLength < MIN_RAW_ECU_BINARY_BYTES) {
    corruptReasons.push(
      `File truncated or undersized (${bytes.byteLength.toLocaleString()} bytes < minimum ${MIN_RAW_ECU_BINARY_BYTES.toLocaleString()} bytes).`
    );
    return { corruptReasons, warnings };
  }
  if (bytes.byteLength > MAX_ECU_BINARY_BYTES) {
    corruptReasons.push(
      `File exceeds maximum 16 MB ECU flash limit (${bytes.byteLength.toLocaleString()} bytes).`
    );
    return { corruptReasons, warnings };
  }

  // Uniformity & printable-text-spoof sampling across the full buffer
  const sampleCount = Math.min(bytes.length, 32_768);
  const step = Math.max(1, Math.floor(bytes.length / sampleCount));
  let ffCount = 0;
  let zeroCount = 0;
  let printableAscii = 0;
  const freq = new Uint32Array(256);
  let totalSampled = 0;

  for (let i = 0; i < bytes.length && totalSampled < sampleCount; i += step) {
    const b = bytes[i];
    freq[b]++;
    if (b === 0xff) ffCount++;
    if (b === 0x00) zeroCount++;
    if ((b >= 0x20 && b <= 0x7e) || b === 0x09 || b === 0x0a || b === 0x0d) {
      printableAscii++;
    }
    totalSampled++;
  }

  let maxBucket = 0;
  let uniqueValues = 0;
  for (let v = 0; v < 256; v++) {
    if (freq[v] > 0) uniqueValues++;
    if (freq[v] > maxBucket) maxBucket = freq[v];
  }

  if (ffCount / totalSampled >= 0.996) {
    corruptReasons.push(
      'Flash image is blank / erased (99.6%+ 0xFF) — corrupted or failed ECU read.'
    );
  } else if (zeroCount / totalSampled >= 0.996) {
    corruptReasons.push(
      'Flash image is zero-filled (99.6%+ 0x00) — dead bus or incomplete bootloader read.'
    );
  } else if (maxBucket / totalSampled >= 0.996 || uniqueValues <= 2) {
    corruptReasons.push(
      'Flash image has near-zero entropy (uniform single-pattern fill) — invalid ECU read.'
    );
  } else if (printableAscii / totalSampled >= 0.93 && uniqueValues < 95) {
    corruptReasons.push(
      'Payload is plain text / non-binary data rather than compiled ECU machine code & maps.'
    );
  }

  if (bytes.byteLength % 1024 !== 0) {
    warnings.push(
      `Non-1KB-aligned binary size (${bytes.byteLength.toLocaleString()} bytes) — verify full flash read.`
    );
  }

  return { corruptReasons, warnings };
}

export async function runFileImportEngine(params: {
  fileName: string;
  bytes: Uint8Array;
  knownHashes?: Set<string>;
}): Promise<FileImportResult> {
  const { fileName, bytes: rawBytes, knownHashes } = params;
  const cleanName = fileName.trim() || 'unnamed.bin';
  const extCheck = validateFileExtension(cleanName);

  const corruptionReasons: string[] = [];
  const warnings: string[] = [];

  if (!extCheck.valid && extCheck.reason) {
    corruptionReasons.push(extCheck.reason);
  }

  if (!(rawBytes instanceof Uint8Array)) {
    corruptionReasons.push('Unreadable binary buffer.');
    return {
      valid: false,
      status: 'FILE CORRUPTED',
      fileName: cleanName,
      extension: extCheck.extension,
      format: 'raw_binary',
      rawSizeBytes: 0,
      decodedSizeBytes: 0,
      decodedBytes: new Uint8Array(0),
      sha256Hex: '',
      crc32: 0,
      isDuplicateUpload: false,
      corruptionReasons,
      warnings,
    };
  }

  const sha256Hex = await computeSha256Hex(rawBytes);
  const crc32 = crc32WithExclusions(rawBytes);
  const isDuplicateUpload = Boolean(knownHashes?.has(sha256Hex));

  const format = detectFormat(rawBytes, extCheck.extension);
  let decodedBytes = rawBytes;

  if (format === 'intel_hex' || format === 'motorola_srec') {
    const firstByte = rawBytes[0];
    const looksText =
      firstByte === 0x3a || // ':'
      firstByte === 0x53 || // 'S'
      firstByte === 0x73 || // 's'
      firstByte === 0x20 ||
      firstByte === 0x0d ||
      firstByte === 0x0a;
    if (looksText) {
      const dec = decodeHexPayloadStrict(rawBytes, format);
      if (!dec.ok) {
        corruptionReasons.push(...dec.errors);
      } else {
        decodedBytes = dec.decoded;
      }
    } else if (extCheck.extension === 'hex' || extCheck.extension === 's19' || extCheck.extension === 'srec') {
      corruptionReasons.push(
        `File extension ".${extCheck.extension}" expects ASCII ${format === 'intel_hex' ? 'Intel HEX' : 'Motorola SREC'} records, but binary data was found.`
      );
    }
  }

  if (decodedBytes.byteLength > 0 || corruptionReasons.length === 0) {
    const health = checkBinaryIntegrityHealth(decodedBytes);
    corruptionReasons.push(...health.corruptReasons);
    warnings.push(...health.warnings);
  }

  if (isDuplicateUpload) {
    warnings.push(`Duplicate upload detected — identical SHA-256 (${sha256Hex.slice(0, 12)}...).`);
  }

  const valid = corruptionReasons.length === 0;
  return {
    valid,
    status: valid ? 'FILE VALID' : 'FILE CORRUPTED',
    fileName: cleanName,
    extension: extCheck.extension,
    format,
    rawSizeBytes: rawBytes.byteLength,
    decodedSizeBytes: decodedBytes.byteLength,
    decodedBytes,
    sha256Hex,
    crc32,
    isDuplicateUpload,
    corruptionReasons,
    warnings,
  };
}
