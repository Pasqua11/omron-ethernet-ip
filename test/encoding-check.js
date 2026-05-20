'use strict';

// Offline wire-format checks. These verify the byte encoding of the protocol
// without a PLC. They do NOT prove interoperability with real hardware — that
// requires the live test in examples/read-scalar.js against an Omron PLC.

const assert = require('assert');
const eip = require('../src/eip');
const cip = require('../src/cip');
const {
  decodeScalar,
  encodeScalar,
  typeCodeFromName,
  decode,
  decodeArray,
  encodeString,
} = require('../src/datatypes');
const { parseSysmacTags } = require('../src/sysmac');

let passed = 0;
function check(label, actualHex, expectedHex) {
  assert.strictEqual(actualHex, expectedHex, `${label}\n  expected ${expectedHex}\n  actual   ${actualHex}`);
  console.log(`  ok  ${label}`);
  passed++;
}

// --- RegisterSession encapsulation message --------------------------------
{
  const msg = eip.buildEipMessage(
    eip.Command.REGISTER_SESSION,
    0,
    eip.registerSessionData(),
    Buffer.alloc(8)
  );
  // command 6500 | len 0400 | session 00000000 | status 00000000
  // | context 00*8 | options 00000000 | data 01000000
  check(
    'RegisterSession message',
    msg.toString('hex'),
    '6500' + '0400' + '00000000' + '00000000' + '0000000000000000' + '00000000' + '01000000'
  );
}

// --- CIP Read Tag request for a simple scalar name ------------------------
{
  const path = cip.buildTagPath('Test');
  const num = Buffer.alloc(2);
  num.writeUInt16LE(1, 0);
  const req = cip.buildCipRequest(cip.Service.READ_TAG, path, num);
  // service 4c | path size 03 words | 91 04 'Test' | elements 0100
  check('Read Tag request (scalar)', req.toString('hex'), '4c03' + '9104' + '54657374' + '0100');
}

// --- Symbol segment padding for an odd-length name ------------------------
{
  // 'Alarm' = 5 bytes -> 91 05 'Alarm' 00  (padded to even length)
  check('Symbol segment, odd name padded', cip.symbolSegment('Alarm').toString('hex'), '9105' + '416c61726d' + '00');
}

// --- Structure-member path: dotted name -> two symbol segments ------------
{
  const path = cip.buildTagPath('Ricetta_Edit.Tim');
  // 'Ricetta_Edit' (12 bytes, even) + 'Tim' (3 bytes, padded)
  check(
    'Structure member path',
    path.toString('hex'),
    '910c' + '526963657474615f45646974' + '9103' + '54696d' + '00'
  );
}

// --- Array element path: name + 32-bit element segment --------------------
{
  const path = cip.buildTagPath('Conveyor[3]');
  check(
    'Array element path',
    path.toString('hex'),
    '9108' + '436f6e7665796f72' + '2a00' + '03000000'
  );
}

// --- SendRRData wrapping --------------------------------------------------
{
  const cipMsg = Buffer.from('4c0391045465737401 00'.replace(/ /g, ''), 'hex');
  const payload = eip.buildSendRRData(cipMsg, 8);
  // interface 00000000 | timeout 0800 | item count 0200
  // | null item 0000 0000 | data item b200 <len> | cip message
  check(
    'SendRRData payload',
    payload.toString('hex'),
    '00000000' + '0800' + '0200' + '00000000' + 'b200' + '0a00' + '4c039104546573740100'
  );
}

// --- Scalar decoding ------------------------------------------------------
{
  // INT type id c300, value 1234 (0x04d2 little-endian)
  const r1 = decodeScalar(Buffer.from('c300d204', 'hex'));
  assert.strictEqual(r1.typeName, 'INT');
  assert.strictEqual(r1.value, 1234);
  console.log('  ok  decode INT');
  passed++;

  // REAL type id ca00, value 25.5 -> 0x41cc0000 little-endian
  const r2 = decodeScalar(Buffer.from('ca000000cc41', 'hex'));
  assert.strictEqual(r2.typeName, 'REAL');
  assert.strictEqual(r2.value, 25.5);
  console.log('  ok  decode REAL');
  passed++;

  // BOOL type id c100, value 01
  const r3 = decodeScalar(Buffer.from('c10001', 'hex'));
  assert.strictEqual(r3.typeName, 'BOOL');
  assert.strictEqual(r3.value, true);
  console.log('  ok  decode BOOL');
  passed++;
}

// --- Write Tag request ---------------------------------------------------
{
  const valueBytes = encodeScalar(0xc3, 1234); // INT 1234
  const data = cip.buildWriteTagData(0xc3, valueBytes);
  const req = cip.buildCipRequest(cip.Service.WRITE_TAG, cip.buildTagPath('Test'), data);
  // service 4d | path size 03 | 91 04 'Test' | type c3 00 | elements 0100 | value d204
  check(
    'Write Tag request (INT)',
    req.toString('hex'),
    '4d03' + '9104' + '54657374' + 'c300' + '0100' + 'd204'
  );
}

// --- Scalar encoding -----------------------------------------------------
{
  assert.strictEqual(encodeScalar(0xc3, 1234).toString('hex'), 'd204', 'encode INT');
  assert.strictEqual(encodeScalar(0xc4, -2).toString('hex'), 'feffffff', 'encode DINT');
  assert.strictEqual(encodeScalar(0xca, 25.5).toString('hex'), '0000cc41', 'encode REAL');
  assert.strictEqual(encodeScalar(0xc1, true).toString('hex'), '01', 'encode BOOL');
  assert.strictEqual(typeCodeFromName('int'), 0xc3, 'typeCodeFromName');
  assert.throws(() => encodeScalar(0xc3, 99999), /INT/, 'out-of-range value rejected');
  console.log('  ok  encode INT/DINT/REAL/BOOL + range check');
  passed++;
}

// --- Get Instance List request -------------------------------------------
{
  const data = cip.buildInstanceListData(1, 100, true);
  const req = cip.buildCipRequest(cip.Service.GET_INSTANCE_LIST, cip.INSTANCE_LIST_CLASS_PATH, data);
  // service 5f | path size 03 | 20 6a 25 00 00 00 | start 01000000 | count 64000000 | kind 0200
  check(
    'Get Instance List request',
    req.toString('hex'),
    '5f03' + '206a25000000' + '01000000' + '64000000' + '0200'
  );
}

// --- Get Instance List reply parsing -------------------------------------
{
  const reply = Buffer.from(
    '0100' + '00' + '00' + // instance count 1, more flag 0, reserved
      '00000000' + // entry header
      '0b00' + '6b00' + '01000000' + '04' + '54657374', // len, class, instance, namelen, "Test"
    'hex'
  );
  const parsed = cip.parseInstanceListReply(reply);
  assert.strictEqual(parsed.instanceCount, 1, 'instance count');
  assert.strictEqual(parsed.more, false, 'more flag');
  assert.strictEqual(parsed.entries[0].name, 'Test', 'entry name');
  assert.strictEqual(parsed.entries[0].instanceId, 1, 'entry instance id');
  console.log('  ok  parse Get Instance List reply');
  passed++;
}

// --- String decode / encode ----------------------------------------------
{
  const dec = decode(Buffer.from('d000' + '0500' + '48656c6c6f', 'hex')); // type, len 5, "Hello"
  assert.strictEqual(dec.typeName, 'STRING', 'string type');
  assert.strictEqual(dec.value, 'Hello', 'string value');
  assert.strictEqual(decode(Buffer.from('d0000000', 'hex')).value, '', 'empty string');
  assert.strictEqual(encodeString('Hi').toString('hex'), '02004869', 'encode string');
  console.log('  ok  decode/encode STRING');
  passed++;
}

// --- Write Tag request for a string --------------------------------------
{
  const data = cip.buildWriteTagData(0xd0, encodeString('Hi'));
  const req = cip.buildCipRequest(cip.Service.WRITE_TAG, cip.buildTagPath('Test'), data);
  // service 4d | path 03 9104 'Test' | type d0 00 | elements 0100 | length 0200 | "Hi"
  check(
    'Write Tag request (STRING)',
    req.toString('hex'),
    '4d03' + '9104' + '54657374' + 'd000' + '0100' + '0200' + '4869'
  );
}

// --- Array decoding ------------------------------------------------------
{
  // BOOL array: type c1 00, packed byte 0x05 (bits 0 and 2 set), count 4
  const boolArr = decodeArray(Buffer.from('c10005', 'hex'), 4);
  assert.deepStrictEqual(boolArr.values, [true, false, true, false], 'BOOL array');
  // INT array: type c3 00, values 1, 2, 3
  const intArr = decodeArray(Buffer.from('c300010002000300', 'hex'), 3);
  assert.deepStrictEqual(intArr.values, [1, 2, 3], 'INT array');
  console.log('  ok  decode BOOL/INT array');
  passed++;
}

// --- Sysmac export parsing -----------------------------------------------
{
  const sample = [
    'HOST\tNAME\tDATATYPE\tADDRESS\tCOMMENT\tTAGLINK\tRW\tPOU',
    '\tMarcia_ON\tBOOL\t\t\tTRUE\tRW\t',
    '\tPV_Temp\tINT\t\t\tTRUE\tRW\t',
    '\tAllarme_Bit\tBOOL[1..3]\t\t\tTRUE\tRW\t',
    '\tLotto\tSTRING(256)\t\t\tTRUE\tRW\t',
  ].join('\n');
  const tags = parseSysmacTags(sample);
  assert.strictEqual(tags.length, 6, 'sysmac tag count'); // 2 scalars + 3 array + 1 string
  assert.strictEqual(tags[0].name, 'Marcia_ON', 'first tag name');
  assert.deepStrictEqual(
    tags.filter((t) => t.name.startsWith('Allarme_Bit')).map((t) => t.name),
    ['Allarme_Bit[1]', 'Allarme_Bit[2]', 'Allarme_Bit[3]'],
    'array expansion'
  );
  assert.strictEqual(tags.find((t) => t.name === 'Lotto').type, 'STRING', 'string type normalized');
  console.log('  ok  parse Sysmac export');
  passed++;
}

console.log(`\n${passed} checks passed.`);
