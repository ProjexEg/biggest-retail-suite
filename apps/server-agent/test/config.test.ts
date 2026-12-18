// The settings file holds the key every backup on this machine was written with.
//
// The hole: a settings file that could not be parsed was silently replaced with defaults, and a fresh backup key
// was generated and saved over it. Every encrypted backup on the disk then became unreadable, with nothing said.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadConfig, saveConfig, configFile, configDirectory, ConfigError } from '../src/config.js';

function freshDirectory(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'server-config-test-'));
  process.env.SERVER_CONFIG_DIR = dir;
  return dir;
}

test('a first start makes the secrets and keeps them owner-only', () => {
  const dir = freshDirectory();
  try {
    const config = loadConfig();
    assert.equal(config.backupEncryptionKey.length, 64);
    assert.equal(config.apiToken.length, 64);
    assert.equal(fs.existsSync(configFile()), true);
    assert.equal(fs.statSync(configFile()).mode & 0o777, 0o600, 'the file with the key is not world-readable');
    assert.equal(fs.statSync(configDirectory()).mode & 0o777, 0o700);

    const again = loadConfig();
    assert.equal(again.backupEncryptionKey, config.backupEncryptionKey, 'a second start keeps the same key');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('a settings file that does not parse stops the program instead of replacing the key', () => {
  const dir = freshDirectory();
  try {
    const original = loadConfig();
    fs.writeFileSync(configFile(), '{ "backupEncryptionKey": "half-written', { mode: 0o600 });
    assert.throws(() => loadConfig(), (error: unknown) => error instanceof ConfigError && error.code === 'CONFIG_CORRUPT');
    assert.equal(fs.readFileSync(configFile(), 'utf8'), '{ "backupEncryptionKey": "half-written', 'the damaged file is left for the person to recover');
    assert.ok(original.backupEncryptionKey);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('a settings file that lost its key asks for it instead of making a new one', () => {
  const dir = freshDirectory();
  try {
    const config = loadConfig();
    const stored = JSON.parse(fs.readFileSync(configFile(), 'utf8'));
    delete stored.backupEncryptionKey;
    fs.writeFileSync(configFile(), JSON.stringify(stored), { mode: 0o600 });

    assert.throws(() => loadConfig(), (error: unknown) => error instanceof ConfigError && error.code === 'BACKUP_KEY_MISSING');

    // The key can still be supplied from outside the file, and then the same file is repaired rather than replaced.
    process.env.BACKUP_ENCRYPTION_KEY = config.backupEncryptionKey;
    const recovered = loadConfig();
    assert.equal(recovered.backupEncryptionKey, config.backupEncryptionKey);
    assert.equal(JSON.parse(fs.readFileSync(configFile(), 'utf8')).backupEncryptionKey, config.backupEncryptionKey);
  } finally {
    delete process.env.BACKUP_ENCRYPTION_KEY;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a settings file with a key is read back unchanged', () => {
  const dir = freshDirectory();
  try {
    const config = loadConfig();
    config.timezone = 'Africa/Alexandria';
    saveConfig(config);
    const reloaded = loadConfig();
    assert.equal(reloaded.timezone, 'Africa/Alexandria');
    assert.equal(reloaded.backupEncryptionKey, config.backupEncryptionKey);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
