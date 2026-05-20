'use strict';

// Phase 3 example: upload the list of variables published on an Omron PLC.
//
// Usage:
//   node examples/list-tags.js [plc-ip]

const { OmronEipClient } = require('..');

async function main() {
  const host = process.argv[2] || '192.168.250.1';
  const client = new OmronEipClient({ host });

  console.log(`Connecting to ${host}:44818 ...`);
  await client.connect();

  console.log('Uploading the tag list from the PLC ...');
  const tags = await client.listTags();

  console.log(`\n${tags.length} user variable(s):\n`);
  for (const tag of tags) {
    console.log(`  ${tag.name}`);
  }

  client.close();
}

main().catch((err) => {
  console.error(`ERROR: ${err.message}`);
  process.exitCode = 1;
});
