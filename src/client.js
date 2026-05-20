'use strict';

const net = require('net');
const eip = require('./eip');
const cip = require('./cip');
const {
  decode,
  decodeArray,
  encodeValue,
  typeCodeFromName,
  typeNameFromCode,
} = require('./datatypes');

const DEFAULT_TIMEOUT = 8000;

class OmronEipError extends Error {
  constructor(message) {
    super(message);
    this.name = 'OmronEipError';
  }
}

// Client for an Omron NJ/NX PLC over EtherNet/IP.
//
// Vertical-slice scope: open a session and read scalar tags by name. Writes,
// strings, structures, arrays and automatic tag discovery come in later phases.
class OmronEipClient {
  constructor(options) {
    const opts = options || {};
    if (!opts.host) {
      throw new OmronEipError('host is required');
    }
    this.host = opts.host;
    this.port = opts.port || eip.EIP_PORT;
    this.timeout = opts.timeout || DEFAULT_TIMEOUT;

    this.socket = null;
    this.sessionHandle = 0;
    this.connected = false;

    this._rxBuffer = Buffer.alloc(0);
    this._pending = []; // FIFO of { resolve, reject, timer } — requests are sequential
    this._context = 0n;
  }

  // Open the TCP connection and register an EtherNet/IP session.
  connect() {
    return new Promise((resolve, reject) => {
      let settled = false;
      const fail = (err) => {
        if (settled) return;
        settled = true;
        const e = err instanceof OmronEipError ? err : new OmronEipError(err.message);
        if (this.socket) this.socket.destroy();
        reject(e);
      };

      this.socket = net.createConnection({ host: this.host, port: this.port });
      this.socket.setNoDelay(true);

      const connectTimer = setTimeout(
        () =>
          fail(
            new OmronEipError(
              `Connection to ${this.host}:${this.port} timed out after ${this.timeout} ms`
            )
          ),
        this.timeout
      );

      this.socket.on('data', (chunk) => this._onData(chunk));
      this.socket.on('error', (err) => {
        if (!settled) {
          fail(new OmronEipError(`Connection to ${this.host}:${this.port} failed: ${err.message}`));
        } else {
          this._failAll(err);
        }
      });
      this.socket.on('close', () => {
        this.connected = false;
        this._failAll(new OmronEipError('Connection closed'));
      });

      this.socket.once('connect', async () => {
        clearTimeout(connectTimer);
        try {
          await this._registerSession();
          this.connected = true;
          settled = true;
          resolve();
        } catch (err) {
          fail(err);
        }
      });
    });
  }

  async _registerSession() {
    const reply = await this._send(eip.Command.REGISTER_SESSION, eip.registerSessionData());
    if (reply.status !== 0) {
      throw new OmronEipError(
        `RegisterSession rejected, encapsulation status 0x${reply.status.toString(16)}`
      );
    }
    this.sessionHandle = reply.sessionHandle;
    if (!this.sessionHandle) {
      throw new OmronEipError('RegisterSession returned a null session handle');
    }
    return this.sessionHandle;
  }

  // Send a Read Tag request for a name and return the parsed CIP reply.
  async _readRaw(name) {
    const path = cip.buildTagPath(name);
    const numElements = Buffer.alloc(2);
    numElements.writeUInt16LE(1, 0);
    const cipRequest = cip.buildCipRequest(cip.Service.READ_TAG, path, numElements);
    const payload = eip.buildSendRRData(cipRequest, Math.ceil(this.timeout / 1000));
    const reply = await this._send(eip.Command.SEND_RR_DATA, payload);
    if (reply.status !== 0) {
      throw new OmronEipError(
        `SendRRData rejected, encapsulation status 0x${reply.status.toString(16)}`
      );
    }
    return cip.parseCipReply(eip.extractCipReply(reply.data));
  }

  // Read a scalar or string tag by name. Returns { name, typeCode, typeName, value }.
  async readTag(name) {
    if (!this.connected) {
      throw new OmronEipError('Not connected — call connect() first');
    }
    const cipReply = await this._readRaw(name);
    if (cipReply.generalStatus !== 0) {
      throw new OmronEipError(
        `Read of "${name}" failed: ${cip.describeStatus(cipReply.generalStatus, cipReply.extStatus)}`
      );
    }
    const decoded = decode(cipReply.data);
    return { name, typeCode: decoded.typeCode, typeName: decoded.typeName, value: decoded.value };
  }

  // Read a whole array by its base name in a single request. `count` trims
  // trailing padding and is recommended for BOOL arrays (which are bit-packed).
  // Returns { name, typeName, count, values }. Individual elements can also be
  // read or written directly via readTag/writeTag with a "name[index]" path.
  async readArray(name, count) {
    if (!this.connected) {
      throw new OmronEipError('Not connected — call connect() first');
    }
    const cipReply = await this._readRaw(name);
    if (cipReply.generalStatus !== 0) {
      throw new OmronEipError(
        `Array read of "${name}" failed: ${cip.describeStatus(cipReply.generalStatus, cipReply.extStatus)}`
      );
    }
    const decoded = decodeArray(cipReply.data, count);
    return { name, typeName: decoded.typeName, count: decoded.count, values: decoded.values };
  }

  // Write a scalar value to a tag by name. When typeName is omitted the tag is
  // read first to discover its CIP type. Returns { name, typeCode, typeName, value }.
  async writeTag(name, value, typeName) {
    if (!this.connected) {
      throw new OmronEipError('Not connected — call connect() first');
    }

    let typeCode;
    if (typeName) {
      try {
        typeCode = typeCodeFromName(typeName);
      } catch (err) {
        throw new OmronEipError(err.message);
      }
    } else {
      typeCode = (await this.readTag(name)).typeCode;
    }

    let valueBytes;
    try {
      valueBytes = encodeValue(typeCode, value);
    } catch (err) {
      throw new OmronEipError(`Cannot write "${name}": ${err.message}`);
    }

    const path = cip.buildTagPath(name);
    const cipData = cip.buildWriteTagData(typeCode, valueBytes);
    const cipRequest = cip.buildCipRequest(cip.Service.WRITE_TAG, path, cipData);

    const payload = eip.buildSendRRData(cipRequest, Math.ceil(this.timeout / 1000));
    const reply = await this._send(eip.Command.SEND_RR_DATA, payload);
    if (reply.status !== 0) {
      throw new OmronEipError(
        `SendRRData rejected, encapsulation status 0x${reply.status.toString(16)}`
      );
    }

    const cipReply = cip.parseCipReply(eip.extractCipReply(reply.data));
    if (cipReply.generalStatus !== 0) {
      throw new OmronEipError(
        `Write of "${name}" failed: ${cip.describeStatus(cipReply.generalStatus, cipReply.extStatus)}`
      );
    }

    return { name, typeCode, typeName: typeNameFromCode(typeCode), value };
  }

  // List the variables published on the PLC. Returns an array of
  // { name, instanceId }. User-defined variables only, unless includeSystem
  // is set (system variables are the '_'-prefixed Omron internals).
  async listTags(options) {
    if (!this.connected) {
      throw new OmronEipError('Not connected — call connect() first');
    }
    const tags = await this._getInstanceList(true);
    if (options && options.includeSystem) {
      const system = await this._getInstanceList(false);
      return tags.concat(system);
    }
    return tags;
  }

  // Fetch one variable kind (user or system) in batches of 100.
  async _getInstanceList(userDefined) {
    const all = [];
    const seen = new Set();
    let start = 1;
    for (;;) {
      const data = cip.buildInstanceListData(start, 100, userDefined);
      const cipRequest = cip.buildCipRequest(
        cip.Service.GET_INSTANCE_LIST,
        cip.INSTANCE_LIST_CLASS_PATH,
        data
      );
      const payload = eip.buildSendRRData(cipRequest, Math.ceil(this.timeout / 1000));
      const reply = await this._send(eip.Command.SEND_RR_DATA, payload);
      if (reply.status !== 0) {
        throw new OmronEipError(
          `SendRRData rejected, encapsulation status 0x${reply.status.toString(16)}`
        );
      }

      const cipReply = cip.parseCipReply(eip.extractCipReply(reply.data));
      if (cipReply.generalStatus !== 0) {
        throw new OmronEipError(
          `Tag list request failed: ${cip.describeStatus(cipReply.generalStatus, cipReply.extStatus)}`
        );
      }

      const { instanceCount, more, entries } = cip.parseInstanceListReply(cipReply.data);
      // Omron batches can overlap at the boundary — drop names already seen.
      for (const entry of entries) {
        if (!seen.has(entry.name)) {
          seen.add(entry.name);
          all.push(entry);
        }
      }
      if (!more || instanceCount === 0) break;
      start += instanceCount;
    }
    return all;
  }

  // Close the session and the TCP connection.
  close() {
    if (this.socket && !this.socket.destroyed) {
      if (this.sessionHandle) {
        try {
          const msg = eip.buildEipMessage(
            eip.Command.UNREGISTER_SESSION,
            this.sessionHandle,
            Buffer.alloc(0),
            Buffer.alloc(8)
          );
          this.socket.write(msg); // UnregisterSession has no reply
        } catch (_) {
          // best effort
        }
      }
      this.socket.destroy();
    }
    this.connected = false;
    this.sessionHandle = 0;
  }

  // Send one encapsulation message and resolve with the parsed reply.
  _send(command, data) {
    return new Promise((resolve, reject) => {
      if (!this.socket || this.socket.destroyed) {
        reject(new OmronEipError('Socket is not open'));
        return;
      }
      this._context = (this._context + 1n) & 0xffffffffffffffffn;
      const ctx = Buffer.alloc(8);
      ctx.writeBigUInt64LE(this._context);

      const timer = setTimeout(() => {
        const idx = this._pending.findIndex((p) => p.timer === timer);
        if (idx !== -1) this._pending.splice(idx, 1);
        reject(new OmronEipError(`Request timed out after ${this.timeout} ms`));
      }, this.timeout);

      this._pending.push({ resolve, reject, timer });
      this.socket.write(eip.buildEipMessage(command, this.sessionHandle, data, ctx));
    });
  }

  // Reassemble length-framed encapsulation messages from the TCP byte stream.
  _onData(chunk) {
    this._rxBuffer = Buffer.concat([this._rxBuffer, chunk]);
    while (this._rxBuffer.length >= eip.EIP_HEADER_SIZE) {
      const total = eip.EIP_HEADER_SIZE + this._rxBuffer.readUInt16LE(2);
      if (this._rxBuffer.length < total) break;
      const raw = this._rxBuffer.subarray(0, total);
      this._rxBuffer = this._rxBuffer.subarray(total);

      const pending = this._pending.shift();
      if (pending) {
        clearTimeout(pending.timer);
        pending.resolve(eip.parseEipMessage(raw));
      }
    }
  }

  _failAll(err) {
    const e = err instanceof OmronEipError ? err : new OmronEipError(err.message);
    while (this._pending.length) {
      const p = this._pending.shift();
      clearTimeout(p.timer);
      p.reject(e);
    }
  }
}

module.exports = { OmronEipClient, OmronEipError };
