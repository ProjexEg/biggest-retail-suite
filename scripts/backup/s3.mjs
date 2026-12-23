// The smallest S3 client that Cloudflare R2 needs: put, head, read-range and list. SigV4, no dependencies.
//
// The backup job runs in a fresh GitHub runner every week, so every package it needs is a package that can break
// the one job that protects the company's data. node:crypto and fetch are already there; this file is the whole
// client. It speaks R2's S3 API, which is any S3 endpoint that signs the same way.
import { createHash, createHmac } from 'node:crypto';

const sha256 = (data) => createHash('sha256').update(data).digest('hex');
const hmac = (key, data) => createHmac('sha256', key).update(data).digest();

function encodedPath(key) {
  return '/' + key.split('/').map((part) => encodeURIComponent(part).replace(/[!'()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase())).join('/');
}

/** R2 settings, from the environment the workflow sets. */
export function r2FromEnv(env = process.env) {
  const endpoint = String(env.R2_ENDPOINT || '').replace(/\/+$/, '');
  const bucket = String(env.R2_BUCKET || '');
  const accessKeyId = String(env.R2_ACCESS_KEY_ID || '');
  const secretAccessKey = String(env.R2_SECRET_ACCESS_KEY || '');
  const missing = Object.entries({ R2_ENDPOINT: endpoint, R2_BUCKET: bucket, R2_ACCESS_KEY_ID: accessKeyId, R2_SECRET_ACCESS_KEY: secretAccessKey })
    .filter(([, value]) => !value).map(([name]) => name);
  if (missing.length) throw new Error(`R2 settings missing: ${missing.join(', ')}`);
  return { endpoint, bucket, accessKeyId, secretAccessKey, region: String(env.R2_REGION || 'auto') };
}

async function request(cfg, method, key, { body = null, query = '', headers = {}, range = null } = {}) {
  const url = new URL(`${cfg.endpoint}/${cfg.bucket}${key ? encodedPath(key) : ''}${query}`);
  const payloadHash = body ? sha256(body) : sha256('');
  const now = new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const dateStamp = amzDate.slice(0, 8);
  const canonicalHeaders = {
    host: url.host,
    'x-amz-content-sha256': payloadHash,
    'x-amz-date': amzDate,
    ...Object.fromEntries(Object.entries(headers).map(([name, value]) => [name.toLowerCase(), String(value).trim()])),
  };
  const sorted = Object.keys(canonicalHeaders).sort();
  const headerBlock = sorted.map((name) => `${name}:${canonicalHeaders[name]}\n`).join('');
  const signedHeaders = sorted.join(';');
  const canonicalQuery = [...url.searchParams.entries()]
    .map(([name, value]) => [encodeURIComponent(name), encodeURIComponent(value)])
    .sort(([a, av], [b, bv]) => (a === b ? (av < bv ? -1 : 1) : a < b ? -1 : 1))
    .map(([name, value]) => `${name}=${value}`).join('&');
  const canonicalRequest = [method, url.pathname, canonicalQuery, headerBlock, signedHeaders, payloadHash].join('\n');
  const scope = `${dateStamp}/${cfg.region}/s3/aws4_request`;
  const stringToSign = ['AWS4-HMAC-SHA256', amzDate, scope, sha256(canonicalRequest)].join('\n');
  const signingKey = hmac(hmac(hmac(hmac(`AWS4${cfg.secretAccessKey}`, dateStamp), cfg.region), 's3'), 'aws4_request');
  const signature = createHmac('sha256', signingKey).update(stringToSign).digest('hex');
  const authorization = `AWS4-HMAC-SHA256 Credential=${cfg.accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;
  return fetch(url, { method, headers: { ...canonicalHeaders, authorization, ...(range ? { range } : {}) }, body: body || undefined });
}

export async function putObject(cfg, key, body, contentType = 'application/octet-stream') {
  const response = await request(cfg, 'PUT', key, { body, headers: { 'content-type': contentType } });
  if (!response.ok) throw new Error(`PUT ${key}: ${response.status} ${(await response.text()).slice(0, 300)}`);
  return { key, bytes: body.length, etag: response.headers.get('etag') };
}

/** The object's size and etag, or null when it is not there. */
export async function headObject(cfg, key) {
  const response = await request(cfg, 'HEAD', key);
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`HEAD ${key}: ${response.status}`);
  return { key, bytes: Number(response.headers.get('content-length') || 0), etag: response.headers.get('etag'), lastModified: response.headers.get('last-modified') };
}

/** The first bytes of an object: enough to see it is what it claims without downloading it all. */
export async function readRange(cfg, key, bytes = 512) {
  const response = await request(cfg, 'GET', key, { range: `bytes=0-${bytes - 1}` });
  if (!response.ok) throw new Error(`GET ${key}: ${response.status}`);
  return Buffer.from(await response.arrayBuffer());
}

/** Everything under a prefix, newest name first (the names are dates). */
export async function listObjects(cfg, prefix) {
  const query = `?list-type=2&prefix=${encodeURIComponent(prefix)}&max-keys=1000`;
  const response = await request(cfg, 'GET', '', { query });
  if (!response.ok) throw new Error(`LIST ${prefix}: ${response.status} ${(await response.text()).slice(0, 300)}`);
  const xml = await response.text();
  const objects = [...xml.matchAll(/<Contents>([\s\S]*?)<\/Contents>/g)].map((match) => ({
    key: (match[1].match(/<Key>([\s\S]*?)<\/Key>/) || [])[1] || '',
    bytes: Number((match[1].match(/<Size>([\s\S]*?)<\/Size>/) || [])[1] || 0),
    lastModified: (match[1].match(/<LastModified>([\s\S]*?)<\/LastModified>/) || [])[1] || '',
  }));
  return objects.sort((a, b) => (a.key < b.key ? 1 : -1));
}
