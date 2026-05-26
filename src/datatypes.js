'use strict';

// Encoding and decoding of CIP data types.
//
//   Read Tag reply data:    type id (2) + value bytes.
//   Write Tag request data: type id (1) + add-info length (1) + elements (2) + value.
//
// Scalars and the Omron STRING type (0xD0) are supported. Structures (0xA0)
// and arrays are still out of scope.

const STRING_CODE = 0xd0;

const TYPE = {
  0xc1: { name: 'BOOL', size: 2, read: (b, o) => b.readUInt16LE(o) !== 0, write: (b, o, v) => b.writeUInt16LE(v ? 1 : 0, o) },
  0xc2: { name: 'SINT', size: 1, read: (b, o) => b.readInt8(o), write: (b, o, v) => b.writeInt8(v, o) },
  0xc3: { name: 'INT', size: 2, read: (b, o) => b.readInt16LE(o), write: (b, o, v) => b.writeInt16LE(v, o) },
  0xc4: { name: 'DINT', size: 4, read: (b, o) => b.readInt32LE(o), write: (b, o, v) => b.writeInt32LE(v, o) },
  0xc5: { name: 'LINT', size: 8, read: (b, o) => b.readBigInt64LE(o), write: (b, o, v) => b.writeBigInt64LE(BigInt(v), o) },
  0xc6: { name: 'USINT', size: 1, read: (b, o) => b.readUInt8(o), write: (b, o, v) => b.writeUInt8(v, o) },
  0xc7: { name: 'UINT', size: 2, read: (b, o) => b.readUInt16LE(o), write: (b, o, v) => b.writeUInt16LE(v, o) },
  0xc8: { name: 'UDINT', size: 4, read: (b, o) => b.readUInt32LE(o), write: (b, o, v) => b.writeUInt32LE(v, o) },
  0xc9: { name: 'ULINT', size: 8, read: (b, o) => b.readBigUInt64LE(o), write: (b, o, v) => b.writeBigUInt64LE(BigInt(v), o) },
  0xca: { name: 'REAL', size: 4, read: (b, o) => b.readFloatLE(o), write: (b, o, v) => b.writeFloatLE(v, o) },
  0xcb: { name: 'LREAL', size: 8, read: (b, o) => b.readDoubleLE(o), write: (b, o, v) => b.writeDoubleLE(v, o) },
};

const NAME_TO_CODE = {};
for (const code of Object.keys(TYPE)) {
  NAME_TO_CODE[TYPE[code].name] = Number(code);
}
NAME_TO_CODE.STRING = STRING_CODE;

// Resolve a CIP type code to a readable name.
function typeNameFromCode(code) {
  if (code === STRING_CODE) return 'STRING';
  return TYPE[code] ? TYPE[code].name : `0x${code.toString(16)}`;
}

// Resolve a type name (e.g. "INT", "STRING") to its CIP type code.
function typeCodeFromName(name) {
  const code = NAME_TO_CODE[String(name).toUpperCase()];
  if (code === undefined) {
    throw new Error(
      `Unknown data type "${name}". Known types: ${Object.keys(NAME_TO_CODE).join(', ')}`
    );
  }
  return code;
}

// Decode the data of a Read Tag reply for a scalar type.
function decodeScalar(replyData) {
  if (replyData.length < 2) {
    throw new Error('Read reply too short to contain a CIP type id');
  }
  const typeCode = replyData.readUInt8(0);
  const def = TYPE[typeCode];
  if (!def) {
    throw new Error(
      `Unsupported data type 0x${typeCode.toString(16)}. ` +
        'Supported: scalar types and STRING. ' +
        'Structures and arrays will be added in later phases.'
    );
  }
  if (replyData.length < 2 + def.size) {
    throw new Error(
      `Read reply too short: expected ${def.size} value byte(s) for ${def.name}, ` +
        `got ${replyData.length - 2}`
    );
  }
  return { typeCode, typeName: def.name, value: def.read(replyData, 2) };
}

// Decode an Omron STRING Read Tag reply: type id (2) + length (2) + UTF-8 chars.
function decodeString(replyData) {
  if (replyData.length < 4) {
    throw new Error('String reply too short to contain a length prefix');
  }
  const length = replyData.readUInt16LE(2);
  if (replyData.length < 4 + length) {
    throw new Error(
      `String reply truncated: declared ${length} char(s), got ${replyData.length - 4}`
    );
  }
  return { typeCode: STRING_CODE, typeName: 'STRING', value: replyData.subarray(4, 4 + length).toString('utf8') };
}

// Decode a Read Tag reply (scalar or string).
function decode(replyData) {
  if (replyData.length < 1) {
    throw new Error('Empty Read Tag reply');
  }
  return replyData.readUInt8(0) === STRING_CODE ? decodeString(replyData) : decodeScalar(replyData);
}

// Decode a whole-array Read Tag reply. An Omron array read by its base name
// comes back as type id (2) + packed data: bit-packed for BOOL, fixed-size
// elements otherwise. `count` trims trailing padding (needed for BOOL arrays).
function decodeArray(replyData, count) {
  if (replyData.length < 2) {
    throw new Error('Array reply too short to contain a CIP type id');
  }
  const typeCode = replyData.readUInt8(0);
  const packed = replyData.subarray(2);

  if (typeCode === STRING_CODE) {
    throw new Error('String arrays are not supported — read elements individually');
  }

  if (typeCode === 0xc1) {
    const total = count != null ? count : packed.length * 8;
    if (packed.length * 8 < total) {
      throw new Error(`Array reply too short: need ${total} bit(s), got ${packed.length * 8}`);
    }
    const values = [];
    for (let i = 0; i < total; i++) {
      values.push(((packed[i >> 3] >> (i & 7)) & 1) === 1);
    }
    return { typeCode, typeName: 'BOOL', count: total, values };
  }

  const def = TYPE[typeCode];
  if (!def) {
    throw new Error(`Unsupported array element type 0x${typeCode.toString(16)}`);
  }
  const total = count != null ? count : Math.floor(packed.length / def.size);
  if (packed.length < total * def.size) {
    throw new Error(`Array reply too short: need ${total * def.size} byte(s), got ${packed.length}`);
  }
  const values = [];
  for (let i = 0; i < total; i++) {
    values.push(def.read(packed, i * def.size));
  }
  return { typeCode, typeName: def.name, count: total, values };
}

// Encode a scalar value into its CIP wire bytes. Out-of-range values are
// rejected by the underlying Buffer writer and surfaced as a clear error.
function encodeScalar(typeCode, value) {
  const def = TYPE[typeCode];
  if (!def) {
    throw new Error(`Unsupported type code 0x${typeCode.toString(16)} for writing`);
  }
  const buf = Buffer.alloc(def.size);
  try {
    def.write(buf, 0, value);
  } catch (err) {
    throw new Error(`value ${String(value)} is not valid for ${def.name}: ${err.message}`);
  }
  return buf;
}

// Encode an Omron STRING write value: length (2) + UTF-8 characters.
function encodeString(value) {
  const chars = Buffer.from(String(value), 'utf8');
  if (chars.length > 0xffff) {
    throw new Error('String value too long');
  }
  const buf = Buffer.alloc(2 + chars.length);
  buf.writeUInt16LE(chars.length, 0);
  chars.copy(buf, 2);
  return buf;
}

// Encode a value for a Write Tag request (scalar or string).
function encodeValue(typeCode, value) {
  return typeCode === STRING_CODE ? encodeString(value) : encodeScalar(typeCode, value);
}

module.exports = {
  TYPE,
  STRING_CODE,
  decode,
  decodeScalar,
  decodeString,
  decodeArray,
  encodeValue,
  encodeScalar,
  encodeString,
  typeCodeFromName,
  typeNameFromCode,
};
