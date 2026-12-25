// Only a complete, unambiguous local site can be packaged or compared.
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

export const root = path.dirname(fileURLToPath(import.meta.url));
export const build = path.join(root, 'build');
export const privateDir = path.join(root, 'private');
export const sha = data => createHash('sha256').update(data).digest('hex');
export const slot = i => String(i).padStart(5, '0');
export const manifestFile = 'content-manifest.json';
export const maxResource = 96 * 1024 * 1024;

function* listFiles(dir, prefix = '') {
  for (const entry of fs.readdirSync(dir, {withFileTypes: true})) {
    const name = prefix + entry.name;
    if (entry.isDirectory()) yield* listFiles(path.join(dir, entry.name), name + '/');
    else if (entry.isFile()) yield name;
    else throw new Error('Unsupported site entry (links are disallowed): ' + name);
  }
}

export function openSite() {
  const dir = path.resolve(root, '..', 'site');
  if (!fs.lstatSync(dir).isDirectory()) throw new Error('Expected a local site/ directory');
  const names = [...listFiles(dir)].sort();
  const physical = new Set(names);
  if (!physical.has(manifestFile) || !physical.has('index.html'))
    throw new Error('site/ must contain index.html and ' + manifestFile);
  const read = name => {
    if (!physical.has(name)) throw new Error('Unknown resource: ' + name);
    const file = path.join(dir, name);
    if (fs.statSync(file).size > maxResource) throw new Error('Oversized resource: ' + name);
    return fs.readFileSync(file);
  };
  const raw = read(manifestFile);
  const {revision, resources} = JSON.parse(raw);
  if (typeof revision !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._+-]*$/.test(revision))
    throw new Error('Revision must be a nonempty ASCII release identifier');
  if (!Array.isArray(resources)) throw new Error('Missing resources array');
  const expected = new Map([[manifestFile, {bytes: raw.length, sha256: sha(raw)}]]);
  for (const entry of resources) {
    const name = entry.path;
    if (!physical.has(name) || expected.has(name) || /[\\\x00-\x1f]/.test(name))
      throw new Error('Missing, duplicate or invalid resource: ' + name);
    if (/\.pdf$/i.test(name)) throw new Error('Select reference PDFs at runtime: ' + name);
    expected.set(name, entry);
  }
  for (const name of names)
    if (!expected.has(name)) throw new Error('Unlisted site file: ' + name);

  function verified(name) {
    const bytes = read(name);
    const entry = expected.get(name);
    if (entry.bytes !== bytes.length || entry.sha256 !== sha(bytes))
      throw new Error('Manifest size or hash mismatch: ' + name);
    if (bytes.subarray(0, 1024).includes('%PDF-'))
      throw new Error('Embedded PDF disallowed: ' + name);
    return bytes;
  }
  return {revision, names, verified};
}
