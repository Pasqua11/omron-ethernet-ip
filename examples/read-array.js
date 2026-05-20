'use strict';

// Phase 5 example: read a whole array from an Omron PLC in a single request.
//
// Usage:
//   node examples/read-array.js <plc-ip> <array-name> [count]
//
// Example (the 60-element Allarme_Bit BOOL array):
//   node examples/read-array.js 192.168.250.1 Allarme_Bit 60

const { OmronEipClient } = require('..');

async function main() {
  const host = process.argv[2] || '192.168.250.1';
  const tag = process.argv[3] || 'Allarme_Bit';
  const count = process.argv[4] ? parseInt(process.argv[4], 10) : undefined;

  const client = new OmronEipClient({ host });
  console.log(`Connecting to ${host}:44818 ...`);
  await client.connect();

  console.log(`Reading array "${tag}"${count ? ` (${count} elements)` : ''} ...`);
  const r = await client.readArray(tag, count);
  console.log(`\n${r.name}  [${r.typeName} x ${r.count}]:`);
  console.log(`  ${r.values.join(', ')}`);

  client.close();
}

main().catch((err) => {
  console.error(`ERROR: ${err.message}`);
  process.exitCode = 1;
});
