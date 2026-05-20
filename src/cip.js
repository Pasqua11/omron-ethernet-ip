'use strict';

// CIP (Common Industrial Protocol) layer: request/reply framing, the symbolic
// request path used to address Omron variables by name, and status decoding.

const Service = {
  READ_TAG: 0x4c,
  WRITE_TAG: 0x4d,
  GET_INSTANCE_LIST: 0x5f, // Omron vendor-specific: enumerate variables
};

// Request path for the Omron tag-list service: class 0x6A, instance 0x0000.
const INSTANCE_LIST_CLASS_PATH = Buffer.from([0x20, 0x6a, 0x25, 0x00, 0x00, 0x00]);

// CIP general status codes (subset relevant to tag access).
// Sources: ODVA CIP specification and the Omron W506 manual.
const STATUS = {
  0x00: 'Success',
  0x02: 'Resource unavailable (PLC EtherNet/IP resources exhausted)',
  0x04: 'Path segment error (variable does not exist or is not published in the global variable table)',
  0x05: 'Path destination unknown',
  0x08: 'Service not supported',
  0x0c: 'Object state conflict',
  0x11: 'Reply data too large',
  0x13: 'Not enough data in the request',
  0x15: 'Too much data in the request',
  0x1f: 'Vendor specific error',
  0x20: 'Invalid parameter',
};

// Omron extended status codes (keyed by the raw bytes as hex), from the W506
// manual. Used to turn a failed reply into a human-readable reason.
const EXT_STATUS = {
  '1080': 'Downloading or starting up',
  '1180': 'Error in tag memory',
  '0180': 'Internal error',
  '0780': 'An inaccessible variable was specified',
  '0980': 'Segment type error',
  '0f80': 'Inconsistent data length in the request',
  '1780': 'Multiple elements specified for a variable that is not an array',
  '1880': 'Zero elements, or out-of-array-range, specified for an array',
  '2180': 'A value other than 0 or 2 was specified for the AddInfo area',
  '2280': 'The data type in the request does not match the variable',
  '2380': 'Illegal command format',
  '2480': 'Illegal command length',
  '2580': 'Illegal parameter',
  '2780': 'Parameter error',
  '2880': 'An out-of-range value was written to a subrange or enumeration variable',
  '02010321': 'Attempt to write a constant or a read-only variable',
  '02010421': 'Attempt to read an I/O variable that cannot be read',
};

// Build a CIP request: service (1) + path size in words (1) + path + data.
function buildCipRequest(service, path, data) {
  if (path.length % 2 !== 0) {
    throw new Error('CIP request path must be word-aligned (even byte length)');
  }
  const head = Buffer.alloc(2);
  head.writeUInt8(service, 0);
  head.writeUInt8(path.length / 2, 1);
  return Buffer.concat([head, path, data || Buffer.alloc(0)]);
}

// Write Tag request data: type code (1) + additional-info length (1, zero for
// elementary types) + number of elements (2) + value bytes.
function buildWriteTagData(typeCode, valueBytes, numElements) {
  const head = Buffer.alloc(4);
  head.writeUInt8(typeCode, 0);
  head.writeUInt8(0, 1); // additional info length
  head.writeUInt16LE(numElements || 1, 2);
  return Buffer.concat([head, valueBytes]);
}

// Get Instance List request data: start instance id (4) + instance count (4)
// + kind of variable (2: 2 = user-defined variables, 1 = system variables).
function buildInstanceListData(startInstance, count, userDefined) {
  const buf = Buffer.alloc(10);
  buf.writeUInt32LE(startInstance >>> 0, 0);
  buf.writeUInt32LE(count >>> 0, 4);
  buf.writeUInt16LE(userDefined ? 2 : 1, 8);
  return buf;
}

// Parse a Get Instance List reply.
// Layout: instance count (2) + "more" flag (1) + reserved (1) + entries.
// Each entry: 4-byte header + data length (2) + class id (2) + instance id (4)
// + name length (1) + UTF-8 name.
function parseInstanceListReply(replyData) {
  const instanceCount = replyData.readUInt16LE(0);
  const more = replyData.readUInt8(2) !== 0;
  const entries = [];
  let buf = replyData.subarray(4);
  for (let i = 0; i < instanceCount; i++) {
    const dataLength = buf.readUInt16LE(4);
    const entry = buf.subarray(4, 4 + dataLength + 2);
    const nameLength = entry.readUInt8(8);
    entries.push({
      name: entry.subarray(9, 9 + nameLength).toString('utf8'),
      instanceId: entry.readUInt32LE(4),
    });
    buf = buf.subarray(4 + dataLength + 2);
  }
  return { instanceCount, more, entries };
}

// Parse a CIP reply.
function parseCipReply(buf) {
  const replyService = buf.readUInt8(0);
  const generalStatus = buf.readUInt8(2);
  const extStatusWords = buf.readUInt8(3);
  const extStatus = buf.subarray(4, 4 + extStatusWords * 2);
  const data = buf.subarray(4 + extStatusWords * 2);
  return { replyService, generalStatus, extStatus, data };
}

// ANSI extended symbol segment for one name token: 0x91, length, name, pad.
function symbolSegment(name) {
  const nameBuf = Buffer.from(name, 'utf8');
  if (nameBuf.length > 255) {
    throw new Error(`Variable name too long: "${name}"`);
  }
  const odd = nameBuf.length % 2 !== 0;
  const seg = Buffer.alloc(2 + nameBuf.length + (odd ? 1 : 0));
  seg.writeUInt8(0x91, 0);
  seg.writeUInt8(nameBuf.length, 1);
  nameBuf.copy(seg, 2);
  return seg;
}

// 32-bit element (array index) logical segment.
function elementSegment(index) {
  const seg = Buffer.alloc(6);
  seg.writeUInt8(0x2a, 0); // 32-bit element id
  seg.writeUInt8(0x00, 1); // pad
  seg.writeUInt32LE(index >>> 0, 2);
  return seg;
}

// Build the request path for a variable name, supporting structure members and
// array indices, e.g. "Ricetta_Edit.Tim_ETC1_1_min" or "Conveyor[3]".
function buildTagPath(tagName) {
  const tokens = tagName.split(/[[\].]/).filter((t) => t.length > 0);
  if (tokens.length === 0) {
    throw new Error(`Invalid variable name: "${tagName}"`);
  }
  const segments = tokens.map((t) =>
    /^\d+$/.test(t) ? elementSegment(parseInt(t, 10)) : symbolSegment(t)
  );
  return Buffer.concat(segments);
}

function statusText(code) {
  return STATUS[code] || `Unknown CIP status 0x${code.toString(16).padStart(2, '0')}`;
}

function extendedStatusText(extStatus) {
  if (!extStatus || extStatus.length === 0) return '';
  return EXT_STATUS[extStatus.toString('hex')] || '';
}

// Build a human-readable description of a failed CIP reply.
function describeStatus(generalStatus, extStatus) {
  let msg = `${statusText(generalStatus)} (CIP status 0x${generalStatus
    .toString(16)
    .padStart(2, '0')}`;
  if (extStatus && extStatus.length) {
    msg += `, extended 0x${extStatus.toString('hex')}`;
    const ext = extendedStatusText(extStatus);
    if (ext) msg += ` — ${ext}`;
  }
  return `${msg})`;
}

module.exports = {
  Service,
  STATUS,
  EXT_STATUS,
  INSTANCE_LIST_CLASS_PATH,
  buildCipRequest,
  buildWriteTagData,
  buildInstanceListData,
  parseInstanceListReply,
  parseCipReply,
  symbolSegment,
  elementSegment,
  buildTagPath,
  statusText,
  extendedStatusText,
  describeStatus,
};
