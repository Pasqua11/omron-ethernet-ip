'use strict';

// Convert an Omron Sysmac Studio variable export into a FUXA-importable
// device JSON.
//
// Usage:
//   node tools/sysmac-to-fuxa.js <input.txt> [output.json] [plc-ip:port]
//
// Then in FUXA: Devices view -> menu -> Import -> pick the generated .json.
// A device "Omron_NX" (type OmronEthernetIP) appears with every tag ready.

const fs = require('fs');
const { parseSysmacTags } = require('../src/sysmac');

// FUXA tag type per normalized Omron type. Display only — the driver
// auto-discovers the real CIP type on each read/write.
const FUXA_TYPE = {
  BOOL: 'Bool',
  SINT: 'Int',
  INT: 'Int',
  UINT: 'Int',
  WORD: 'Int',
  DINT: 'DInt',
  UDINT: 'DInt',
  DWORD: 'DInt',
  LINT: 'DInt',
  REAL: 'Real',
  LREAL: 'Real',
  STRING: 'String',
};

// Read a text file, handling UTF-16 LE / UTF-8 BOM (common in Windows exports).
function readText(file) {
  const buf = fs.readFileSync(file);
  if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) {
    return buf.toString('utf16le');
  }
  if (buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) {
    return buf.slice(3).toString('utf8');
  }
  return buf.toString('utf8');
}

function main() {
  const input = process.argv[2];
  const output = process.argv[3] || 'omron-device.json';
  const address = process.argv[4] || '192.168.250.1:44818';

  if (!input) {
    console.error('Usage: node tools/sysmac-to-fuxa.js <input.txt> [output.json] [plc-ip:port]');
    process.exitCode = 1;
    return;
  }

  const tags = parseSysmacTags(readText(input));

  const tagMap = {};
  tags.forEach((tag, i) => {
    const id = 't_omron_' + String(i + 1).padStart(4, '0');
    tagMap[id] = {
      id,
      name: tag.name,
      address: tag.name,
      type: FUXA_TYPE[tag.type] || 'Int',
      daq: { enabled: false, changed: true, interval: 60, restored: false },
    };
  });

  const device = {
    id: 'd_omron_nx',
    name: 'Omron_NX',
    enabled: true,
    type: 'OmronEthernetIP',
    polling: 1000,
    property: { address },
    tags: tagMap,
  };

  fs.writeFileSync(output, JSON.stringify([device], null, 2));

  const byType = {};
  for (const t of tags) {
    byType[t.type] = (byType[t.type] || 0) + 1;
  }
  console.log(`Generato: ${output}`);
  console.log(`  dispositivo: ${device.name}  (${device.type} @ ${address})`);
  console.log(`  tag totali: ${tags.length}`);
  console.log('  per tipo: ' + Object.entries(byType).map(([k, v]) => `${k}=${v}`).join('  '));
}

main();
