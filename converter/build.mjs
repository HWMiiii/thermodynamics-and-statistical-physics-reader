import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {parseFragment, serialize} from 'parse5';
import {createConverter} from './markdown.mjs';
import {escapeHTML, pageMath} from './math.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const input = fs.realpathSync(path.resolve(process.argv[2] || path.join(here, '../example')));
const build = path.join(here, 'build');
const site = process.env.THERMO_SITE_DIR || path.join(here, '../site');
assert(path.isAbsolute(site), 'THERMO_SITE_DIR must be an absolute directory');
const assets = path.join(site, 'assets');
const units = ['讲解', '笔记', '习题'];
const md = [], pages = [], numbers = new Set(), titles = new Map();
const images = new Map(), imagePaths = new Map(), used = new Set();
const output = new Map();

function readFile(rel) {
  const source = fs.realpathSync(path.resolve(input, rel));
  const name = path.relative(input, source);
  assert(name && !path.isAbsolute(name) && !name.split(path.sep).includes('..'), 'Path outside book: ' + rel);
  return fs.readFileSync(source, 'utf8').replace(/^\uFEFF/, '');
}
function discover(folder) {
  // Build a resolver for local pictures. Only copy pictures actually referenced.
  for (const d of fs.readdirSync(path.join(input, folder), {withFileTypes:true}).sort((a,b) => a.name < b.name ? -1 : 1)) {
    const rel = path.posix.join(folder, d.name);
    if (d.isSymbolicLink() || d.name.startsWith('.')) continue;
    if (d.isDirectory()) { discover(rel); continue; }
    if (!d.isFile() || !/\.(png|jpe?g)$/i.test(d.name)) continue;
    const url = '../assets/images/i' + String(images.size+1).padStart(4,'0') + path.extname(rel).toLowerCase();
    images.set(rel,url);
    imagePaths.set(url,rel);
  }
}

const book = JSON.parse(readFile('book.json'));
for (const chapter of book.chapters) {
  assert(chapter.title && chapter.sections?.length, 'Empty chapter');
  for (const s of chapter.sections) {
    assert(typeof s.number === 'string' && s.number.trim() && !numbers.has(s.number), 'Invalid or duplicate number: ' + s.number);
    assert(typeof s.title === 'string' && s.title.trim(), 'Missing title: ' + s.number);
    assert(typeof s.folder === 'string' && !s.folder.includes('\\') &&
      s.folder.split('/').every(p => p && p!=='.' && p!=='..') && !path.isAbsolute(s.folder), 'Invalid book folder');
    numbers.add(s.number);
    const id = 's' + String(pages.length + 1).padStart(3, '0');
    const prefix = /^\d/.test(s.number) ? '§' : '附录 ';
    const title = s.title.startsWith(prefix+s.number) || s.title.startsWith(s.number+' ') ?
      s.title : prefix + s.number + '　' + s.title;
    titles.set(id,title);
    const notes = units.map((name,i) => {
      const file = s.folder + '/' + name + '.md';
      return {id:id+'u'+(i+1), page:id, unit:i+1, path:file, text:readFile(file)};
    });
    md.push(...notes);
    pages.push({...s, id, notes});
  }
}
assert(pages.length, 'No sections in book.json');
discover('');

function* elements(node) {
  for (const child of node.childNodes || []) {
    if (child.tagName) yield child;
    yield* elements(child);
  }
}
const attr = (n,k) => n.attrs.find(a => a.name === k)?.value;
function set(n,k,value) {
  const a=n.attrs.find(a => a.name === k);
  if (a) a.value=value;
  else n.attrs.push({name:k,value});
}
const blocks = new Set('h1 h2 h3 h4 h5 h6 p pre li tr summary dd dt figcaption'.split(' '));
const isBlock = n => n.tagName && (blocks.has(n.tagName) ||
  ['math-display','callout-title'].includes(attr(n,'class')));
function readable(node, own=false) {
  if (node.nodeName === '#text') return node.value;
  if (node.tagName === 'img') return attr(node,'alt') || '';
  if (node.tagName === 'br') return ' ';
  if (node.tagName && attr(node,'data-tex') !== undefined) return ' ' + attr(node,'data-tex') + ' ';
  return (node.childNodes || []).map(child => own && isBlock(child) ? '' : readable(child,own)).join('');
}

let math, formulas=0, solutions=0;
const convert = createConverter({notes:md, assetMap:images, renderMath:(...args) => math.render(...args)});
const anchors = new Map(), refs = [], problems = Object.create(null);
const aliases = [], search = [], ids = new Map(), notesById = new Map(md.map(n => [n.id,n]));

// First assign every heading and footnote an address in its combined page.
// Parsing all headings before rewriting links also handles forward references.
for (const page of pages) {
  math = pageMath(page.id);
  ids.set(page.id, new Set(['h0']));
  for (const note of page.notes) {
    const result = await convert(note);
    const issues = result.warnings.concat(result.missing);
    if (issues.length) {
      const first = issues[0];
      throw new Error(note.path + ' — ' + first.type + ' ' + (first.target || first.message || first.line || ''));
    }
    const dom = parseFragment(result.html), first=dom.childNodes.find(n => n.tagName);
    assert(first?.tagName==='h2' && attr(first,'id'), note.path+' must start with a second-level Markdown heading');
    note.dom=dom;
    note.formulas=result.mathCount;
    formulas+=result.mathCount;
    const map = new Map();
    anchors.set(note.id,map);
    let j=0;
    for (const n of elements(dom)) {
      const id = attr(n,'id');
      if (!id) continue;
      const target = n===first ? 'unit'+note.unit : 'u'+note.unit+'-h'+(++j);
      assert(!map.has(id),note.path+' duplicated id: '+id);
      map.set(id,target);
      set(n,'id',target);
      ids.get(page.id).add(target);
    }
  }
  const svg = math.sprite();
  if (svg) output.set(path.join(assets,'math',page.id+'.svg'),svg);
}

function rewriteLink(n, note) {
  const uri = attr(n,'href');
  if (imagePaths.has(uri)) { used.add(uri); return; }
  if (uri.startsWith('../source-reference.html#page-')) {
    const p=uri.slice('../source-reference.html#page-'.length);
    assert(/^[1-9]\d*$/.test(p),note.path+' invalid PDF page');
    set(n,'data-pdf-page',p);
    return;
  }
  const m = uri.match(/^(?:\.\/([a-zA-Z0-9_-]+)\.html)?(?:#(.*))?$/);
  assert(m, note.path+' external or unsupported link: '+uri);
  const dest = notesById.get(m[1] || note.id);
  assert(dest,note.path+' unknown note: '+uri);
  const target = m[2] ? anchors.get(dest.id).get(decodeURIComponent(m[2])) : 'unit'+dest.unit;
  assert(target,note.path+' unresolved anchor: '+uri);
  set(n,'href',dest.page+'.html#'+target);
  refs.push([dest.page,target]);
}

for (const page of pages) {
  let seq=0;
  const title=titles.get(page.id), seenAliases=new Set();
  let html='<h1 id="h0">'+escapeHTML(title)+'</h1>\n';
  search.push([page.id,'h0',title]);
  for (const note of page.notes) {
    let count=0;
    for (const node of elements(note.dom)) {
      if (node.tagName==='a') rewriteLink(node,note);
      if (node.tagName==='img') {
        const src=attr(node,'src');
        assert(imagePaths.has(src), note.path+' invalid image: '+src);
        used.add(src);
      }
      if (node.tagName==='details' && attr(node,'data-callout')==='success' && attr(node,'open')===undefined) solutions++;
      if (attr(node,'data-tex')!==undefined) count++;
      if (node.tagName === 'li' && /^\[ \]\s/.test(node.childNodes[0]?.value || '')) {
        node.childNodes[0].value = node.childNodes[0].value.slice(3);
        const check = parseFragment('<input type="checkbox">').childNodes[0];
        check.parentNode=node;
        node.childNodes.unshift(check);
      }
      if (!isBlock(node)) continue;
      const body=readable(node,true).replace(/\s+/g,' ').trim();
      if (!body) continue;
      let id=attr(node,'id');
      if (!id) {
        id='p'+(++seq);
        set(node,'id',id);
        ids.get(page.id).add(id);
      }
      search.push([page.id,id,body]);
      if (note.unit===3 && /^h[3-6]$/.test(node.tagName)) {
        const heading=readable(node).trim();
        const q=heading.match(/(?:章末题|原书题)\s*(\d+\.\d+)(?![\d.])/);
        if (q) (problems[q[1]] ??= []).push({page:page.id,anchor:id,title:heading,number:page.number});
      }
      const pattern = /\\tag\*?\{([A-Za-z0-9.′']+)\}|式\s*[（(](\d+\.\d+\.\d+[a-zA-Z′']?)[）)]/g;
      for (const m of body.matchAll(pattern)) {
        let ref=m[1] || m[2];
        if (!ref.includes('.')) ref=page.number+'.'+ref;
        if (!ref.startsWith(page.number+'.') || seenAliases.has(ref)) continue;
        aliases.push([page.id,id,ref,'式 ('+(m[1] || m[2])+')']);
        seenAliases.add(ref);
      }
    }
    assert.equal(count,note.formulas,note.path+' missing math');
    html+='<section class="source-unit" data-source="'+note.id+'">\n'+serialize(note.dom)+'</section>\n';
  }
  output.set(path.join(build,'fragments',page.id+'.html'),html);
}
for (const [page,id] of [...refs,...search,...aliases]) {
  assert(ids.get(page)?.has(id),page+'#'+id+' has no target');
}
for (const url of used) {
  const value=fs.readFileSync(path.join(input,imagePaths.get(url)));
  const valid=url.endsWith('.png') ? value.subarray(0,8).toString('hex')==='89504e470d0a1a0a' :
    value[0]===255 && value[1]===216 && value[2]===255;
  assert(valid,'Invalid image: '+imagePaths.get(url));
  output.set(path.join(assets,'images',path.posix.basename(url)),value);
}
const report={sections:pages.length,units:md.length,formulas,images:used.size,solutions,
  problemNumbers:Object.keys(problems).length,internalLinks:refs.length,searchRows:search.length,equationAliases:aliases.length};
for (const [key,data] of Object.entries({problems,search,'equation-aliases':aliases,report})) {
  output.set(path.join(build,key+'.json'),JSON.stringify(data));
}
output.set(path.join(assets,'search.json'),JSON.stringify(search));
output.set(path.join(assets,'math.css'),fs.readFileSync(path.join(here,'math.css')));

for (const [dest,data] of output) {
  fs.mkdirSync(path.dirname(dest),{recursive:true});
  fs.writeFileSync(dest,data);
}
console.log(JSON.stringify(report));
