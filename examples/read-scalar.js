'use strict';

// Vertical-slice test: connect to an Omron NJ/NX PLC, register an EtherNet/IP
// session, and read one scalar tag.
//
// Usage:
//   node examples/read-scalar.js [plc-ip] [tag-name]
//
// Examples:
//   node examples/read-scalar.js 192.168.250.1 PV_Temper_ETC1
//   node examples/read-scalar.js 192.168.250.1 Marcia_ON

const { OmronEipClient } = require('..');

async function main() {
  const host = process.argv[2] || '192.168.250.1';
  const tag = process.argv[3] || 'PV_Temper_ETC1';

  const client = new OmronEipClient({ host, timeout: 8000 });

  console.log(`[1/3] Connecting to ${host}:44818 ...`);
  await client.connect();
  console.log(`      Session registered (handle 0x${client.sessionHandle.toString(16)})`);

  console.log(`[2/3] Reading tag "${tag}" ...`);
  const result = await client.readTag(tag);
  console.log(`      ${result.name} = ${result.value}  [${result.typeName}]`);

  console.log('[3/3] Closing connection ...');
  client.close();
  console.log('Done.');
}

main().catch((err) => {
  console.error(`ERROR: ${err.message}`);
  process.exitCode = 1;
});
