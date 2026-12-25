import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {gzipSync} from 'node:zlib';
import {build, privateDir, openSite, slot, sha, maxResource} from './site.mjs';

const [appId, version] = process.argv.slice(2);
if (!appId || !/^[a-z]\w*(\.[a-z]\w*)+$/.test(appId)
    || !version || !/^[A-Za-z0-9.+_-]+$/.test(version)) {
  throw new Error('Run python android/build.py with a valid AndroidManifest.xml');
}
const site = openSite();
const {revision} = site;
const output = path.join(build, 'assets');
fs.mkdirSync(path.join(output, 'b'), {recursive: true});
fs.mkdirSync(privateDir, {recursive: true, mode: 0o700});

const keyFile = path.join(privateDir, 'aes-256.bin');
const signerFile = path.join(privateDir, 'content-signing.pk8');
const exclusive = {flag: 'wx', mode: 0o600};
if (fs.existsSync(keyFile) !== fs.existsSync(signerFile))
  throw new Error('Incomplete content keys in android/private/. Restore the pair.');
if (!fs.existsSync(keyFile)) {
  const {privateKey} = crypto.generateKeyPairSync('rsa', {modulusLength: 3072});
  fs.writeFileSync(signerFile, privateKey.export({format: 'pem', type: 'pkcs8'}), exclusive);
  fs.writeFileSync(keyFile, crypto.randomBytes(32), exclusive);
}
const key = fs.readFileSync(keyFile);
if (key.length !== 32) throw new Error('Invalid AES key length');
const signing = crypto.createPrivateKey(fs.readFileSync(signerFile));
const pub = crypto.createPublicKey(signing);
fs.writeFileSync(path.join(build, 'content-public.pem'), pub.export({format: 'pem', type: 'spki'}));
const values = {
  APP_ID: appId,
  VERSION: version,
  REV: revision,
  KEY: key.toString('base64'),
  PUB: pub.export({format: 'der', type: 'spki'}).toString('base64'),
};
const lines = ['package ' + appId + ';', 'final class Keys {'];
for (const [k, v] of Object.entries(values))
  lines.push('    static final String ' + k + ' = ' + JSON.stringify(v) + ';');
lines.push('}', '');
fs.writeFileSync(path.join(build, 'Keys.java'), lines.join('\n'), {mode: 0o600});

const files = [];
for (const name of site.names) {
  const raw = site.verified(name);
  const hash = sha(raw);
  const nonce = crypto.randomBytes(12);
  const enc = crypto.createCipheriv('aes-256-gcm', key, nonce);
  enc.setAAD(Buffer.from([appId, revision, name, hash].join('\n')));
  const compressed = gzipSync(raw, {level: 6});
  const blob = Buffer.concat([enc.update(compressed), enc.final(), enc.getAuthTag()]);
  if (blob.length > maxResource) throw new Error('Encrypted resource too large: ' + name);
  fs.writeFileSync(path.join(output, 'b', slot(files.length)), blob);
  files.push({p: name, n: nonce.toString('base64'), s: raw.length, h: hash, c: blob.length});
}
const catalog = Buffer.from(JSON.stringify({format: 1, appId, revision, files}));
if (catalog.length > 16 * 1024 * 1024) throw new Error('Catalog exceeds Android memory guard');
fs.writeFileSync(path.join(output, 'catalog'), catalog);
fs.writeFileSync(path.join(output, 'signature'), crypto.sign('sha256', catalog, signing));
console.log('Packed ' + files.length + ' entries, revision ' + revision);
