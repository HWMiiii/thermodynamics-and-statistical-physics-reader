import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {gunzipSync} from 'node:zlib';
import {privateDir, openSite, slot, sha, manifestFile, maxResource} from './site.mjs';

const [dir, appId] = process.argv.slice(2);
const site = openSite();
const read = name => fs.readFileSync(path.join(dir, name));
const index = read('catalog');
const pub = crypto.createPublicKey(fs.readFileSync(path.join(privateDir, 'content-signing.pk8')));
assert(crypto.verify('sha256', index, pub, read('signature')), 'Content signature mismatch');
const catalog = JSON.parse(index);
assert.equal(catalog.format, 1);
assert.equal(catalog.appId, appId);
assert.equal(catalog.revision, site.revision);
assert.equal(catalog.files.length, site.names.length);
const key = fs.readFileSync(path.join(privateDir, 'aes-256.bin'));
const nonces = new Set();
for (const [i, entry] of catalog.files.entries()) {
  const {p, n, s, h, c} = entry;
  assert.equal(p, site.names[i]);
  assert(!nonces.has(n), 'Duplicate nonce');
  nonces.add(n);
  const blob = read('b/' + slot(i));
  assert.equal(blob.length, c, p);
  const iv = Buffer.from(n, 'base64');
  assert.equal(iv.length, 12, p);
  const dec = crypto.createDecipheriv('aes-256-gcm', key, iv);
  dec.setAAD(Buffer.from([appId, site.revision, p, h].join('\n')));
  dec.setAuthTag(blob.subarray(-16));
  const compressed = Buffer.concat([dec.update(blob.subarray(0, -16)), dec.final()]);
  const raw = gunzipSync(compressed, {maxOutputLength: maxResource});
  assert.equal(raw.length, s, p);
  assert.equal(sha(raw), h, p);
  assert(raw.equals(site.verified(p)), 'Source differs from encrypted resource: ' + p);
}
console.log(JSON.stringify({
  catalogSha256: sha(index), contentManifestSha256: sha(site.verified(manifestFile)),
  revision: site.revision, checked: catalog.files.length,
  contentSignature: true, allDecryptedExact: true,
}));
