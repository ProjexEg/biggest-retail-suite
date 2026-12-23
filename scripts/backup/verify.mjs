#!/usr/bin/env node
// Is there a backup, and is it a real one? Runs daily against R2 and says no loudly when the answer is no.
//
// "A file exists" is not the question. A zero-byte object, a truncated upload and a dump of the wrong database all
// leave a file behind. So this checks four things and fails on any of them: the newest dump is inside the age limit,
// its size clears the floor, its first bytes are the pg_dump custom-format magic, and the manifest written beside it
// describes exactly that many bytes.
import { headObject, listObjects, r2FromEnv, readRange } from './s3.mjs';

const PREFIX = (process.env.BACKUP_PREFIX || 'backups/biggest').replace(/\/+$/, '');
const MAX_AGE_HOURS = Number(process.env.MAX_AGE_HOURS || 200); // weekly job + a day of slack
const MIN_BYTES = Number(process.env.MIN_BYTES || 1_000_000);
const MAGIC = 'PGDMP';

async function main() {
  const cfg = r2FromEnv();
  const objects = await listObjects(cfg, `${PREFIX}/`);
  const dumps = objects.filter((object) => object.key.endsWith('.dump'));
  const problems = [];
  if (!dumps.length) {
    console.log(`[verify] no dump under s3://${cfg.bucket}/${PREFIX}/`);
    process.exit(1);
  }
  const newest = dumps[0];
  const date = newest.key.split('/').pop().replace(/\.dump$/, '');
  const ageHours = (Date.now() - new Date(newest.lastModified).getTime()) / 3_600_000;
  if (ageHours > MAX_AGE_HOURS) problems.push(`newest dump ${newest.key} is ${ageHours.toFixed(1)}h old (limit ${MAX_AGE_HOURS}h)`);
  if (newest.bytes < MIN_BYTES) problems.push(`newest dump is only ${newest.bytes} bytes (floor ${MIN_BYTES})`);
  const head = await headObject(cfg, `${PREFIX}/${date}.json`);
  if (!head) {
    problems.push(`manifest ${date}.json is missing`);
  } else {
    const manifest = JSON.parse((await readRange(cfg, `${PREFIX}/${date}.json`, 65_536)).toString('utf8'));
    if (manifest.bytes !== newest.bytes) problems.push(`manifest says ${manifest.bytes} bytes, the object is ${newest.bytes}`);
    if (!manifest.counts || typeof manifest.counts.sales !== 'number') problems.push('manifest carries no table counts');
  }
  const magic = (await readRange(cfg, newest.key, MAGIC.length)).toString('latin1');
  if (magic !== MAGIC) problems.push(`first bytes are ${JSON.stringify(magic)}, not ${MAGIC}: not a pg_dump custom-format file`);
  console.log(`[verify] newest dump ${newest.key} · ${newest.bytes} bytes · ${ageHours.toFixed(1)}h old`);
  if (problems.length) {
    for (const problem of problems) console.log(`[verify] PROBLEM: ${problem}`);
    process.exit(1);
  }
  console.log('[verify] ok');
}

main().catch((error) => { console.error(`[verify] FAILED: ${error.message}`); process.exit(1); });
