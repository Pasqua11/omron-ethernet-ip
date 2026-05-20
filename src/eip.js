'use strict';

// EtherNet/IP encapsulation layer.
//
// Builds and parses the encapsulation messages that carry CIP requests over
// TCP port 44818. The wire layout was cross-referenced with the ODVA
// EtherNet/IP specification, the Omron W506 manual, and the aphyt Python
// library (the proven Omron NJ/NX reference implementation).

const EIP_PORT = 44818;
const EIP_HEADER_SIZE = 24;

const Command = {
  REGISTER_SESSION: 0x0065,
  UNREGISTER_SESSION: 0x0066,
  SEND_RR_DATA: 0x006f,
};

// Common Packet Format item type ids
const ItemType = {
  NULL_ADDRESS: 0x0000,
  UNCONNECTED_DATA: 0x00b2,
};

// Build a full encapsulation message: 24-byte header + command data.
function buildEipMessage(command, sessionHandle, data, senderContext) {
  const header = Buffer.alloc(EIP_HEADER_SIZE);
  header.writeUInt16LE(command, 0);
  header.writeUInt16LE(data.length, 2);
  header.writeUInt32LE(sessionHandle >>> 0, 4);
  header.writeUInt32LE(0, 8); // status
  senderContext.copy(header, 12, 0, 8); // 8-byte sender context
  header.writeUInt32LE(0, 20); // options
  return Buffer.concat([header, data]);
}

// Parse an encapsulation message received from the PLC.
function parseEipMessage(buf) {
  const length = buf.readUInt16LE(2);
  return {
    command: buf.readUInt16LE(0),
    length,
    sessionHandle: buf.readUInt32LE(4),
    status: buf.readUInt32LE(8),
    senderContext: buf.subarray(12, 20),
    options: buf.readUInt32LE(20),
    data: buf.subarray(EIP_HEADER_SIZE, EIP_HEADER_SIZE + length),
  };
}

// RegisterSession command data: protocol version (1) + options flags (0).
function registerSessionData() {
  const d = Buffer.alloc(4);
  d.writeUInt16LE(1, 0);
  d.writeUInt16LE(0, 2);
  return d;
}

// Wrap a CIP message as SendRRData command data:
//   interface handle (4) + timeout (2) + Common Packet Format
//
// The CIP message is placed in an Unconnected Data item (0x00B2). We send the
// CIP request directly, without the CIP "Unconnected Send" service: Omron's
// built-in EtherNet/IP port has no backplane to route across and accepts the
// request as-is. This also avoids the >=5024 ms Unconnected Send timeout that
// Allen-Bradley-oriented libraries must work around on Omron controllers.
function buildSendRRData(cipMessage, timeoutSeconds) {
  const cpf = Buffer.alloc(2 + 4 + 4 + cipMessage.length);
  let o = 0;
  cpf.writeUInt16LE(2, o); o += 2; // item count
  cpf.writeUInt16LE(ItemType.NULL_ADDRESS, o); o += 2;
  cpf.writeUInt16LE(0, o); o += 2; // null address item length
  cpf.writeUInt16LE(ItemType.UNCONNECTED_DATA, o); o += 2;
  cpf.writeUInt16LE(cipMessage.length, o); o += 2;
  cipMessage.copy(cpf, o);

  const out = Buffer.alloc(6 + cpf.length);
  out.writeUInt32LE(0, 0); // interface handle
  out.writeUInt16LE(timeoutSeconds, 4);
  cpf.copy(out, 6);
  return out;
}

// Extract the CIP reply bytes from a SendRRData reply payload.
function extractCipReply(payload) {
  let o = 6; // skip interface handle (4) + timeout (2)
  const itemCount = payload.readUInt16LE(o); o += 2;
  for (let i = 0; i < itemCount; i++) {
    const type = payload.readUInt16LE(o); o += 2;
    const len = payload.readUInt16LE(o); o += 2;
    const data = payload.subarray(o, o + len); o += len;
    if (type === ItemType.UNCONNECTED_DATA) return data;
  }
  throw new Error('SendRRData reply contained no CIP data item');
}

module.exports = {
  EIP_PORT,
  EIP_HEADER_SIZE,
  Command,
  ItemType,
  buildEipMessage,
  parseEipMessage,
  registerSessionData,
  buildSendRRData,
  extractCipReply,
};
