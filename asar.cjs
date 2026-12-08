'use strict';

const crypto = require('node:crypto');

function readArchive(archive) {
  if (archive.length < 16 || archive.readUInt32LE(0) !== 4) throw Error('Invalid ASAR file.');
  const headerSize = archive.readUInt32LE(4);
  const jsonSize = archive.readUInt32LE(12);
  const bodyStart = 8 + headerSize;
  if (bodyStart > archive.length || 16 + jsonSize > bodyStart ||
      archive.readUInt32LE(8) + 4 !== headerSize) throw Error('Invalid ASAR header.');
  const header = JSON.parse(archive.toString('utf8', 16, 16 + jsonSize));
  const body = archive.subarray(bodyStart);

  function readEntry(entry) {
    const offset = Number(entry.offset);
    const end = offset + entry.size;
    if (entry.unpacked || entry.link || !Number.isSafeInteger(offset) || offset < 0 ||
        !Number.isSafeInteger(entry.size) || entry.size < 0 || end > body.length) {
      throw Error('Invalid packed ASAR entry.');
    }
    return body.subarray(offset, end);
  }

  function readFile(name) {
    let entry = header;
    for (const part of name.split('/')) entry = entry?.files?.[part];
    if (!entry) throw Error('ASAR entry missing: ' + name);
    return readEntry(entry);
  }

  return { header, readEntry, readFile };
}

function integrity(bytes) {
  const sha256 = (buffer) => crypto.createHash('sha256').update(buffer).digest('hex');
  const blockSize = 4 * 1024 * 1024;
  const blocks = [];
  for (let start = 0; start < bytes.length; start += blockSize) {
    blocks.push(sha256(bytes.subarray(start, start + blockSize)));
  }
  if (!blocks.length) blocks.push(sha256(bytes));
  return { algorithm: 'SHA256', hash: sha256(bytes), blockSize, blocks };
}

function replacePackedFiles(input, replacements) {
  const { header, readEntry } = readArchive(input);
  const pending = new Map(Object.entries(replacements));
  const chunks = [];
  let offset = 0;

  function writeFile(entry, bytes, modified) {
    entry.offset = String(offset);
    entry.size = bytes.length;
    if (modified) entry.integrity = integrity(bytes);
    chunks.push(bytes);
    offset += bytes.length;
  }

  function collect(directory, prefix = '') {
    for (const [name, entry] of Object.entries(directory.files)) {
      const key = prefix + name;
      if (entry.files) collect(entry, key + '/');
      else if (entry.unpacked || entry.link) {
        if (pending.has(key)) throw Error('Cannot replace unpacked or linked file: ' + key);
      } else {
        const replacement = pending.get(key);
        writeFile(entry, replacement ?? readEntry(entry), replacement !== undefined);
        pending.delete(key);
      }
    }
  }

  collect(header);
  for (const [file, bytes] of pending) {
    const parts = file.split('/');
    const name = parts.pop();
    let directory = header;
    for (const part of parts) directory = directory?.files?.[part];
    if (!directory?.files || Object.hasOwn(directory.files, name)) throw Error('Cannot add ASAR entry: ' + file);
    const entry = {};
    writeFile(entry, bytes, true);
    directory.files[name] = entry;
  }

  const json = Buffer.from(JSON.stringify(header));
  const paddedSize = Math.ceil(json.length / 4) * 4;
  const serialized = Buffer.alloc(16 + paddedSize);
  serialized.writeUInt32LE(4, 0);
  serialized.writeUInt32LE(8 + paddedSize, 4);
  serialized.writeUInt32LE(4 + paddedSize, 8);
  serialized.writeUInt32LE(json.length, 12);
  json.copy(serialized, 16);
  return Buffer.concat([serialized, ...chunks]);
}

module.exports = { readArchive, replacePackedFiles };
