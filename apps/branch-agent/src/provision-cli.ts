// Provisioning from a USB stick, with no internet and no window:
//   BIGGEST Local Server\...\electron --no-sandbox dist/provision-cli.js --export C:\temp\branch.json
//   node dist/provision-cli.js --import C:\temp\branch.json
import { exportBundle, importBundleFile } from './provision.js';
import { db } from './db.js';

const args = process.argv.slice(2);
const flag = args.findIndex((a) => a === '--export' || a === '--import');
if (flag === -1 || !args[flag + 1]) {
  console.error('usage: provision-cli.js --export <file> | --import <file>');
  process.exit(2);
}
const file = args[flag + 1];
try {
  if (args[flag] === '--export') {
    const result = exportBundle(file);
    console.log(`bundle written: ${result.file} ${JSON.stringify(result.counts)}`);
  } else {
    const result = importBundleFile(file);
    console.log(`bundle imported: ${JSON.stringify(result.counts)}`);
  }
  db.close();
} catch (error) {
  console.error(`provisioning failed: ${(error as Error).message}`);
  process.exit(1);
}
