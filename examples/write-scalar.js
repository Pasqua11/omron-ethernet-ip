'use strict';

// Phase 2 example: write a scalar value to an Omron tag, then read it back.
//
// Usage:
//   node examples/write-scalar.js <plc-ip> <tag-name> <value> [type]
//
// The type is optional — when omitted, the tag is read first to discover it.
// Examples:
//   node examples/write-scalar.js 192.168.250.1 SET_Timer_V1 30
//   node examples/write-scalar.js 192.168.250.1 SET_Timer_V1 30 INT
//
// WARNING: this writes to a live PLC and changes the controller state.
// Only target a tag that is safe to modify on the running machine.

const { OmronEipClient } = require('..');

function parseValue(raw) {
  if (raw === 'true') return true;
  if (raw === 'false') return false;
  const n = Number(raw);
  return raw.trim() !== '' && !Number.isNaN(n) ? n : raw;
}

async function main() {
  const host = process.argv[2];
  const tag = process.argv[3];
  const rawValue = process.argv[4];
  const type = process.argv[5];

  if (!host || !tag || rawValue === undefined) {
    console.error('Usage: node examples/write-scalar.js <plc-ip> <tag-name> <value> [type]');
    process.exitCode = 1;
    return;
  }
  const value = parseValue(rawValue);

  const client = new OmronEipClient({ host });

  console.log(`[1/4] Connecting to ${host}:44818 ...`);
  await client.connect();

  console.log(`[2/4] Writing ${JSON.stringify(value)} to "${tag}"${type ? ` as ${type}` : ''} ...`);
  const w = await client.writeTag(tag, value, type);
  console.log(`      Write acknowledged (${w.typeName})`);

  console.log(`[3/4] Reading "${tag}" back ...`);
  const r = await client.readTag(tag);
  console.log(`      ${r.name} = ${r.value}  [${r.typeName}]`);

  console.log('[4/4] Closing connection ...');
  client.close();
  console.log('Done.');
}

main().catch((err) => {
  console.error(`ERROR: ${err.message}`);
  process.exitCode = 1;
});
