'use strict';

// Parse an Omron Sysmac Studio variable export (tab-separated text) into a
// flat tag list. The export has a header row containing at least NAME and
// DATATYPE columns. Array variables (e.g. BOOL[1..60]) are expanded into one
// entry per element, so the result is ready to use as individual tags.

// Normalize a Sysmac data type to a base type name, e.g. "STRING(256)" ->
// "STRING", "real" -> "REAL".
function normalizeType(dataType) {
  const t = String(dataType).trim().toUpperCase();
  if (/^STRING(\s*\(\s*\d+\s*\))?$/.test(t)) {
    return 'STRING';
  }
  return t;
}

// Parse an array data type "BASE[lo..hi]" into { base, lo, hi }, or null.
function parseArrayType(dataType) {
  const m = String(dataType)
    .trim()
    .match(/^(.+?)\s*\[\s*(\d+)\s*\.\.\s*(\d+)\s*\]$/);
  if (!m) {
    return null;
  }
  return { base: m[1].trim(), lo: parseInt(m[2], 10), hi: parseInt(m[3], 10) };
}

// Parse the export text. Returns an array of { name, type }.
function parseSysmacTags(text) {
  const lines = String(text).split(/\r?\n/);

  let nameCol = -1;
  let typeCol = -1;
  let headerIdx = -1;
  for (let i = 0; i < lines.length; i++) {
    const cols = lines[i].split('\t').map((c) => c.trim().toUpperCase());
    const n = cols.indexOf('NAME');
    const d = cols.indexOf('DATATYPE');
    if (n !== -1 && d !== -1) {
      headerIdx = i;
      nameCol = n;
      typeCol = d;
      break;
    }
  }
  if (headerIdx === -1) {
    throw new Error('Sysmac export: header row with NAME and DATATYPE columns not found');
  }

  const tags = [];
  for (let i = headerIdx + 1; i < lines.length; i++) {
    if (!lines[i].trim()) {
      continue;
    }
    const cols = lines[i].split('\t');
    const name = (cols[nameCol] || '').trim();
    const rawType = (cols[typeCol] || '').trim();
    if (!name || !rawType) {
      continue;
    }
    const arr = parseArrayType(rawType);
    if (arr) {
      const base = normalizeType(arr.base);
      for (let idx = arr.lo; idx <= arr.hi; idx++) {
        tags.push({ name: `${name}[${idx}]`, type: base });
      }
    } else {
      tags.push({ name, type: normalizeType(rawType) });
    }
  }
  return tags;
}

module.exports = { parseSysmacTags, normalizeType, parseArrayType };
