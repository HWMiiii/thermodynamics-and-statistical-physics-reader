import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
const MarkdownIt=require('markdown-it');
const footnote=require('markdown-it-footnote');
const YAML=require('yaml');
import path from 'node:path';

const PSTART = '\uE000';
const PEND = '\uE001';
const PLACEHOLDER = /\uE000([MWA])(\d+)\uE001/g;
const htmlEscape = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const normalizePath = value => path.posix.normalize(String(value).replaceAll('\\', '/').replace(/^\.?\//, '')).normalize('NFC');
const pathKey = value => normalizePath(value).replace(/\.md$/i, '').toLocaleLowerCase('en-US');
const fragmentKey = value => String(value).normalize('NFC').replace(/\\([|_*\x60])/g, '$1').replace(/\s+/g, ' ').trim();
const stripFormatting = value => String(value).replace(/!\[\[([^\]]+)\]\]/g, '$1').replace(/\[\[([^\]|]*)(?:\\?\|([^\]]*))?\]\]/g, (_, target, alias) => alias || target).replace(/[*_\x60]/g, '').replace(/\$/g, '').replace(/\\([|])/g, '$1').trim();
const codeFence = line => line.match(/^[ \t]{0,3}(?:>[ \t]*)*([~\x60]{3,})(.*)$/);
const unescapeURI = value => { try { return decodeURIComponent(value); } catch { return value; } };
const isEscaped = (source, index) => { let n = 0; while (index > 0 && source[--index] === '\\') n++; return n % 2 === 1; };

function cleanSource(text) {
  return String(text ?? '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
}

function scanStructure(body) {
  const headings = [], blocks = [], counts = new Map();
  let fence = null;
  const lines = body.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i], fm = codeFence(line);
    if (fm) {
      if (!fence) fence = {char: fm[1][0], length: fm[1].length};
      else if (fm[1][0] === fence.char && fm[1].length >= fence.length && !fm[2].trim()) fence = null;
      continue;
    }
    if (fence) continue;
    const heading = line.match(/^ {0,3}(#{1,6})[ \t]+(.+?)(?:[ \t]+#+)?[ \t]*$/);
    if (heading) {
      const raw = heading[2].replace(/[ \t]+\^[\w-]+[ \t]*$/, '').trim();
      const base = fragmentKey(raw);
      const count = (counts.get(base) || 0) + 1;
      counts.set(base, count);
      headings.push({level: heading[1].length, raw, text: stripFormatting(raw), id: base + (count > 1 ? '--' + count : ''), line: i + 1});
    }
    const block = line.match(/(?:^|[ \t])\^([A-Za-z0-9_-]+)[ \t]*$/);
    if (block) blocks.push({id: block[1], anchor: 'block-' + block[1], line: i + 1});
  }
  return {headings, blocks};
}

/** Reads frontmatter without changing the original source. Paths are vault-relative. */
export function parseNote(text, sourcePath) {
  const original = String(text ?? ''), normalized = cleanSource(original);
  let body = normalized, meta = {}, frontmatter = '', warnings = [], bodyLine = 1;
  if (normalized.startsWith('---\n')) {
    const end = normalized.slice(4).search(/^(?:---|\.\.\.)[ \t]*$/m);
    if (end >= 0) {
      const closing = 4 + end;
      const after = normalized.indexOf('\n', closing);
      frontmatter = normalized.slice(4, closing);
      body = after < 0 ? '' : normalized.slice(after + 1);
      bodyLine = normalized.slice(0, after < 0 ? normalized.length : after + 1).split('\n').length;
      try {
        const parsed = YAML.parse(frontmatter);
        meta = parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {value: parsed};
      } catch (error) {
        warnings.push({type: 'invalid-frontmatter', path: sourcePath, message: error.message});
        meta = {_unparsed: frontmatter};
      }
    }
  }
  const structure = scanStructure(body);
  const first = structure.headings.find(h => h.level === 1);
  const title = String(meta.title || meta.标题 || first?.text || path.posix.basename(normalizePath(sourcePath), '.md'));
  return {path: normalizePath(sourcePath), text: original, body, meta, frontmatter, bodyLine, title, ...structure, warnings};
}

function prepareSource(body, context) {
  const records = [], math = [], warnings = [];
  let output = '', index = 0, fence = null, line = 1, lineStart = true;
  function add(type, record) {
    const item = {...record, type, recordIndex: records.length};
    records.push(item);
    if (type === 'M') math.push(item);
    return PSTART + type + item.recordIndex + PEND;
  }
  function findClose(source, from, delimiter, allowNewline) {
    for (let at = from; at < source.length; at++) {
      if (!allowNewline && source[at] === '\n' && /^\n(?:[ \t]*\n|[ \t]*(?:#{1,6}\s|>|\$\$))/.test(source.slice(at))) return -1;
      if (source.startsWith(delimiter, at) && !isEscaped(source, at)) {
        if (delimiter === '$' && source[at + 1] === '$') { at++; continue; }
        return at;
      }
    }
    return -1;
  }
  function inlineLabel(label, lineNumber) {
    const nested = prepareSource(label, context);
    warnings.push(...nested.warnings);
    return nested.source.replace(PLACEHOLDER, (_, type, id) => {
      const record = nested.records[Number(id)];
      return add(type, {...record, line: lineNumber});
    });
  }
  while (index < body.length) {
    if (lineStart) {
      const end = body.indexOf('\n', index);
      const finish = end < 0 ? body.length : end;
      const lineText = body.slice(index, finish), fm = codeFence(lineText);
      if (fm || fence) {
        if (fm) {
          if (!fence) fence = {char: fm[1][0], length: fm[1].length};
          else if (fm[1][0] === fence.char && fm[1].length >= fence.length && !fm[2].trim()) fence = null;
        }
        output += body.slice(index, end < 0 ? finish : finish + 1);
        index = end < 0 ? finish : finish + 1; line++; lineStart = true; continue;
      }
      lineStart = false;
    }
    const char = body[index];
    if (char === '\n') { output += char; index++; line++; lineStart = true; continue; }
    // Code spans remain Markdown and are skipped by every Obsidian/TeX scanner.
    if (char === '\x60' && !isEscaped(body, index)) {
      let length = 1; while (body[index + length] === '\x60') length++;
      const delimiter = '\x60'.repeat(length), end = body.indexOf(delimiter, index + length);
      if (end >= 0) {
        const raw = body.slice(index, end + length);
        output += raw; line += (raw.match(/\n/g) || []).length; index = end + length; continue;
      }
    }
    if (body.startsWith('%%', index) && !isEscaped(body, index)) {
      const end = body.indexOf('%%', index + 2);
      if (end >= 0) {
        const raw = body.slice(index, end + 2);
        output += raw.replace(/[^\n]/g, '');
        line += (raw.match(/\n/g) || []).length; index = end + 2; lineStart = raw.endsWith('\n'); continue;
      }
    }
    const embed = body.startsWith('![[', index), wiki = embed || body.startsWith('[[', index);
    if (wiki && !isEscaped(body, index)) {
      const start = index + (embed ? 3 : 2), end = body.indexOf(']]', start);
      if (end >= 0 && !body.slice(start, end).includes('\n')) {
        const raw = body.slice(start, end), split = raw.search(/\\?\|/);
        const target = (split < 0 ? raw : raw.slice(0, split)).trim();
        const aliasStart = split < 0 ? 0 : split + (raw[split] === '\\' ? 2 : 1);
        const alias = split < 0 ? null : raw.slice(aliasStart).replace(/\\\|/g, '|');
        let label = alias ?? target.replace(/^.*#\^?/, '').replace(/\.md$/i, '');
        label = inlineLabel(label, line);
        output += add('W', {target, alias, label, embed, raw: body.slice(index, end + 2), line});
        index = end + 2; continue;
      }
    }
    let open = null, close = null, display = false;
    if (char === '$' && !isEscaped(body, index)) {
      open = body[index + 1] === '$' ? '$$' : '$'; close = open; display = open === '$$';
    } else if (char === '\\' && !isEscaped(body, index) && ['(', '['].includes(body[index + 1])) {
      open = body.slice(index, index + 2); close = open === '\\(' ? '\\)' : '\\]'; display = open === '\\[';
    }
    if (open) {
      const end = findClose(body, index + open.length, close, display);
      if (end >= 0) {
        const rawTex = body.slice(index + open.length, end);
        const prefix = body.slice(body.lastIndexOf('\n', index - 1) + 1, index);
        const depth = (prefix.match(/>/g) || []).length;
        const tex = depth ? rawTex.split('\n').map((part, i) => i === 0 ? part : part.replace(new RegExp('^\\s*(?:>\\s*){1,' + depth + '}'), '')).join('\n').trim() : rawTex.trim();
        output += add('M', {tex, rawTex, display, delimiter: open, line, mathIndex: math.length});
        line += (body.slice(index, end + close.length).match(/\n/g) || []).length;
        index = end + close.length; continue;
      }
      warnings.push({type: 'unmatched-math-delimiter', path: context.path, line, delimiter: open});
    }
    if (char === '^' && (index === 0 || /\s/.test(body[index - 1])) && !isEscaped(body, index)) {
      const match = body.slice(index).match(/^\^([A-Za-z0-9_-]+)[ \t]*(?=\n|$)/);
      if (match) { output += add('A', {id: match[1], line}); index += match[0].length; continue; }
    }
    output += char; index++;
  }
  return {source: output, records, math, warnings};
}

function anchorHTML(ids) {
  return ids.map(id => '<span class="block-anchor" id="block-' + htmlEscape(id) + '" aria-hidden="true"></span>\n').join('');
}

/** Returns an async converter. It reads only the supplied notes and writes no files. */
export function createConverter({notes, assetMap = new Map(), renderMath}) {
  if (!Array.isArray(notes)) throw new TypeError('notes must be an array');
  if (typeof renderMath !== 'function') throw new TypeError('renderMath must be a function');
  const noteIndex = new Map(), baseIndex = new Map(), parsedIndex = new Map();
  const assets = assetMap instanceof Map ? assetMap : new Map(Object.entries(assetMap));
  const assetIndex = new Map(), assetBaseIndex = new Map();
  for (const [key, url] of assets) {
    assetIndex.set(normalizePath(key).toLowerCase(), url);
    const base = path.posix.basename(normalizePath(key)).toLowerCase();
    if (!assetBaseIndex.has(base)) assetBaseIndex.set(base, []);
    assetBaseIndex.get(base).push({path: key, url});
  }
  for (const note of notes) {
    if (!note.id || !/^[A-Za-z0-9_-]+$/.test(note.id)) throw new Error('Missing or unsafe note id: ' + note.path);
    const parsed = parseNote(note.text, note.path), key = pathKey(note.path);
    if (noteIndex.has(key)) throw new Error('Duplicate note path: ' + note.path);
    const item = {...parsed, ...note, body: parsed.body, headings: parsed.headings, blocks: parsed.blocks};
    parsedIndex.set(note.path, item); noteIndex.set(key, item);
    const base = path.posix.basename(key);
    if (!baseIndex.has(base)) baseIndex.set(base, []);
    baseIndex.get(base).push(item);
    item.anchorIndex = new Map();
    for (const heading of item.headings) {
      for (const variant of [heading.raw, heading.id, stripFormatting(heading.raw), heading.raw.replace(/\$/g, '')]) {
        const variantKey = fragmentKey(variant);
        if (!item.anchorIndex.has(variantKey)) item.anchorIndex.set(variantKey, heading.id);
      }
    }
    item.blockIndex = new Set(item.blocks.map(block => block.id));
  }
  function findNote(targetPath, current) {
    if (!targetPath) return {note: current};
    const normalized = normalizePath(unescapeURI(targetPath));
    const direct = noteIndex.get(pathKey(normalized));
    if (direct) return {note: direct};
    const sibling = noteIndex.get(pathKey(path.posix.join(path.posix.dirname(current.path), normalized)));
    if (sibling) return {note: sibling};
    const candidates = baseIndex.get(path.posix.basename(pathKey(normalized))) || [];
    if (candidates.length === 1) return {note: candidates[0]};
    return {reason: candidates.length ? 'ambiguous-note' : 'missing-note', candidates: candidates.map(n => n.path)};
  }
  function resolve(target, current) {
    const at = target.indexOf('#'), targetPath = at < 0 ? target : target.slice(0, at);
    const fragment = at < 0 ? '' : unescapeURI(target.slice(at + 1));
    const found = findNote(targetPath, current);
    if (!found.note) return {...found, target};
    let anchor = '';
    if (fragment) {
      if (fragment.startsWith('^')) {
        const id = fragment.slice(1);
        if (!found.note.blockIndex.has(id)) return {reason: 'missing-block', target, targetPath: found.note.path};
        anchor = 'block-' + id;
      } else {
        anchor = found.note.anchorIndex.get(fragmentKey(fragment));
        if (!anchor) return {reason: 'missing-heading', target, targetPath: found.note.path};
      }
    }
    return {target, targetPath: found.note.path, targetId: found.note.id, anchor, href: './' + found.note.id + '.html' + (anchor ? '#' + encodeURIComponent(anchor) : '')};
  }
  function resolveAsset(target, current) {
    const clean = unescapeURI(target.split('#')[0]);
    for (const candidate of [clean, path.posix.join(path.posix.dirname(current.path), clean)]) {
      const url = assetIndex.get(normalizePath(candidate).toLowerCase());
      if (url) return {url, path: normalizePath(candidate)};
    }
    const candidates = assetBaseIndex.get(path.posix.basename(normalizePath(clean)).toLowerCase()) || [];
    return candidates.length === 1 ? candidates[0] : {reason: candidates.length ? 'ambiguous-asset' : 'missing-asset'};
  }
  const md = new MarkdownIt({html: false, linkify: false, typographer: false, breaks: false}).use(footnote);
  // Chinese punctuation next to a CJK word can fail CommonMark's right-flanking
  // rule. Preserve the author's paired emphasis.
  md.inline.ruler.before('emphasis','cjk_strong',(state,silent)=>{
    const from=state.pos;
    if(!state.src.startsWith('**',from)||state.src[from+2]==='*')return false;
    const end=state.src.indexOf('**',from+2);
    if(end<=from+2||end+2>state.posMax)return false;
    const content=state.src.slice(from+2,end);
    const closing=/[\p{P}\p{S}]$/u.test(content)&&/[\p{L}\p{N}\uE000]/u.test(state.src[end+2]||' ');
    const opening=/[\p{P}\p{S}]/u.test(content[0])&&/[\p{L}\p{N}]/u.test(state.src[from-1]||' ');
    if((!closing&&!opening)||/^\s|\s$/.test(content))return false;
    if(!silent){
      const token=state.push('cjk_strong','strong',0);
      token.content=content;
    }
    state.pos=end+2;
    return true;
  });
  md.renderer.rules.cjk_strong=(tokens,index,options,env)=>'<strong>'+renderProtectedInline(tokens[index].content,env)+'</strong>';
  md.inline.ruler.at('text', (state, silent) => {
    const rest = state.src.slice(state.pos, state.posMax);
    const end = rest.search(/[\n!#$%&*+\-:<=>@[\\\]^_\x60{}~\uE000]/);
    if (end === 0) return false;
    const length = end < 0 ? rest.length : end;
    if (!length) return false;
    if (!silent) state.pending += rest.slice(0, length);
    state.pos += length; return true;
  });
  md.inline.ruler.before('text', 'obsidian_protected', (state, silent) => {
    if (state.src[state.pos] !== PSTART) return false;
    const match = state.src.slice(state.pos).match(/^\uE000([MWA])(\d+)\uE001/);
    if (!match) return false;
    if (!silent) {
      const token = state.push('obsidian_inline', '', 0);
      token.meta = {type: match[1], record: state.env.records[Number(match[2])]};
    }
    state.pos += match[0].length; return true;
  });
  md.block.ruler.before('paragraph', 'obsidian_protected_block', (state, startLine, endLine, silent) => {
    const start = state.bMarks[startLine] + state.tShift[startLine], end = state.eMarks[startLine];
    const match = state.src.slice(start, end).trim().match(/^\uE000([MA])(\d+)\uE001$/);
    if (!match) return false;
    const record = state.env.records[Number(match[2])];
    if (match[1] === 'M' && !record.display) return false;
    if (silent) return true;
    const token = state.push(match[1] === 'M' ? 'obsidian_math_block' : 'obsidian_anchor_block', '', 0);
    token.meta = {record}; token.map = [startLine, startLine + 1]; token.block = true;
    state.line = startLine + 1; return true;
  }, {alt: ['paragraph', 'blockquote', 'list']});
  md.core.ruler.after('block', 'obsidian_callouts', state => {
    const stack = [], remove = new Set();
    state.tokens.forEach((token, index) => {
      if (token.type === 'blockquote_open') {
        const inline = state.tokens[index + 2];
        let callout = null;
        if (state.tokens[index + 1]?.type === 'paragraph_open' && inline?.type === 'inline') {
          const match = inline.content.match(/^\[!([A-Za-z0-9_-]+)\]([+-]?)[ \t]*([^\n]*)(?:\n|$)/);
          if (match) {
            callout = {type: match[1].toLowerCase(), fold: match[2], title: match[3].trim() || match[1]};
            token.type = 'obsidian_callout_open'; token.meta = callout;
            inline.content = inline.content.slice(match[0].length);
            if (!inline.content) [index + 1, index + 2, index + 3].forEach(i => remove.add(i));
          }
        }
        stack.push(callout);
      } else if (token.type === 'blockquote_close') {
        const callout = stack.pop();
        if (callout) { token.type = 'obsidian_callout_close'; token.meta = callout; }
      }
    });
    state.tokens = state.tokens.filter((_, index) => !remove.has(index));
  });
  md.core.ruler.after('inline', 'obsidian_anchors', state => {
    const tokens = state.tokens, additions = new Map(), remove = new Set();
    let headingIndex = 0;
    const append = (index, ids) => { if (!additions.has(index)) additions.set(index, []); additions.get(index).push(...ids); };
    function blockStart(before) {
      let index = before;
      while (index >= 0 && (remove.has(index) || tokens[index].type === 'obsidian_anchor_block')) index--;
      if (index < 0) return before + 1;
      if (tokens[index].nesting === -1) {
        let depth = 1;
        for (let at = index - 1; at >= 0; at--) {
          depth += tokens[at].nesting === -1 ? 1 : tokens[at].nesting === 1 ? -1 : 0;
          if (depth === 0) return at;
        }
      }
      return index;
    }
    for (let i = 0; i < tokens.length; i++) {
      const token = tokens[i];
      if (token.type === 'heading_open') {
        const heading = state.env.note.headings[headingIndex++];
        if (heading) {
          token.attrSet('id', heading.id);
          state.env.renderedHeadings.push({...heading, protectedTitle: tokens[i + 1]?.content || heading.raw});
        }
      }
      if (token.type === 'obsidian_anchor_block') {
        append(blockStart(i - 1), [token.meta.record.id]); remove.add(i);
      }
      if (token.type === 'inline' && token.children) {
        const anchors = token.children.filter(t => t.type === 'obsidian_inline' && t.meta.type === 'A').map(t => t.meta.record.id);
        if (anchors.length) {
          token.children = token.children.filter(t => !(t.type === 'obsidian_inline' && t.meta.type === 'A'));
          append(tokens[i - 1]?.nesting === 1 ? i - 1 : i, anchors);
        }
      }
    }
    state.tokens = tokens.flatMap((token, index) => {
      const result = [];
      if (additions.has(index)) {
        const anchor = new state.Token('html_block', '', 0);
        anchor.content = anchorHTML(additions.get(index)); result.push(anchor);
      }
      if (!remove.has(index)) result.push(token);
      return result;
    });
  });
  md.renderer.rules.obsidian_math_block = (tokens, index) => tokens[index].meta.record.html + '\n';
  md.renderer.rules.obsidian_anchor_block = () => '';
  // Only the top-level Markdown parse may execute footnote_tail. MarkdownIt's
  // renderInline() also runs core rules and would append every existing footnote
  // again when given the document environment.
  function renderProtectedInline(value, env) {
    const inlineEnv = {...env};
    if (env.footnotes) {
      inlineEnv.footnotes = {
        ...env.footnotes,
        refs: {...env.footnotes.refs},
        list: env.footnotes.list?.map(item => ({...item}))
      };
    }
    const children = [];
    md.inline.parse(value, md, inlineEnv, children);
    return md.renderer.renderInline(children, md.options, inlineEnv);
  }
  md.renderer.rules.obsidian_callout_open = (tokens, index, options, env) => {
    const info = tokens[index].meta, title = renderProtectedInline(info.title, env);
    env.callouts.push({type: info.type, folded: Boolean(info.fold), open: info.fold === '+'});
    const attributes = ' class="callout callout-' + htmlEscape(info.type) + '" data-callout="' + htmlEscape(info.type) + '"';
    return info.fold ? '<details' + attributes + (info.fold === '+' ? ' open' : '') + '><summary class="callout-title">' + title + '</summary><div class="callout-content">\n' : '<aside' + attributes + '><div class="callout-title">' + title + '</div><div class="callout-content">\n';
  };
  md.renderer.rules.obsidian_callout_close = (tokens, index) => '</div></' + (tokens[index].meta.fold ? 'details' : 'aside') + '>\n';
  md.renderer.rules.obsidian_inline = (tokens, index, options, env) => {
    const {type, record} = tokens[index].meta;
    if (type === 'M') return record.html;
    if (type === 'A') return anchorHTML([record.id]);
    if (record.embed && findNote(record.target.split('#')[0],env.note).note) {
      const found=resolve(record.target,env.note);
      env.links.push({source:env.note.path,...found,type:'transcluded-note'});
      if(!found.href) env.missing.push({source:env.note.path,...found,type:'transcluded-note'});
      return found.href?'<a class="wiki-link" href="'+htmlEscape(found.href)+'">'+renderProtectedInline(record.label,env)+'</a>':'<span class="unresolved">'+htmlEscape(record.target)+'</span>';
    }
    const asset = record.embed || Boolean(resolveAsset(record.target,env.note).url) || /\.(?:png|jpe?g|gif|svg|webp|avif|pdf)$/i.test(record.target.split('#')[0]);
    if (asset) {
      const found = resolveAsset(record.target, env.note);
      const resolution = {source: env.note.path, target: record.target, line: record.line, ...found};
      if (!found.url) {
        env.missing.push({...resolution, type: 'asset'});
        return '<span class="unresolved asset-missing">' + htmlEscape(record.alias || record.target) + '</span>';
      }

      env.images.push(resolution);
      if (!record.embed) return '<a class="asset-link" href="' + htmlEscape(found.url) + '">' + renderProtectedInline(record.label, env) + '</a>';
      const dimensions = (record.alias || '').match(/^(\d+)(?:x(\d+))?$/);
      const alt = dimensions ? path.posix.basename(record.target) : record.alias || path.posix.basename(record.target);
      const size = dimensions ? ' width="' + dimensions[1] + '"' + (dimensions[2] ? ' height="' + dimensions[2] + '"' : '') : '';
      return '<img class="content-image" src="' + htmlEscape(found.url) + '" alt="' + htmlEscape(alt) + '"' + size + ' loading="lazy" decoding="async">';
    }
    const found = resolve(record.target, env.note);
    const resolution = {source: env.note.path, line: record.line, ...found};
    env.links.push(resolution);
    const label = renderProtectedInline(record.label, env);
    if (!found.href) {
      env.missing.push({...resolution, type: 'wikilink'});
      return '<span class="unresolved wiki-link" title="' + htmlEscape(found.reason + ': ' + record.target) + '">' + label + '</span>';
    }
    return '<a class="wiki-link" href="' + htmlEscape(found.href) + '">' + label + '</a>';
  };
  const originalLinkOpen = md.renderer.rules.link_open || ((tokens, index, options, env, renderer) => renderer.renderToken(tokens, index, options));
  md.renderer.rules.link_open = (tokens, index, options, env, renderer) => {
    const token = tokens[index], href = token.attrGet('href') || '';
    if (/^(?:https?:|mailto:|tel:)/i.test(href)) {
      token.attrSet('rel', 'noopener noreferrer');
      env.links.push({source: env.note.path, target: href, href, external: true});
    } else if (href && !/^(?:data:|#fn)/i.test(href)) {
      if(href.startsWith('../source-reference.html')) return originalLinkOpen(tokens,index,options,env,renderer);
      const asset=resolveAsset(href,env.note); if(asset.url){token.attrSet('href',asset.url);return originalLinkOpen(tokens,index,options,env,renderer);}
      const found = resolve(unescapeURI(href), env.note);
      env.links.push({source: env.note.path, ...found, type: 'markdown'});
      if (found.href) token.attrSet('href', found.href);
      else env.missing.push({source: env.note.path, ...found, type: 'markdown-link'});
    }
    return originalLinkOpen(tokens, index, options, env, renderer);
  };
  const originalImage = md.renderer.rules.image;
  md.renderer.rules.image = (tokens, index, options, env, renderer) => {
    const token = tokens[index], target = token.attrGet('src') || '';
    if (/^(?:https?:|data:)/i.test(target)) {
      env.missing.push({source: env.note.path, target, type: 'remote-image', reason: 'network-or-embedded-image-requires-review'});
    } else {
      const asset = resolveAsset(target, env.note);
      if (asset.url) { token.attrSet('src', asset.url); env.images.push({source: env.note.path, target, ...asset}); }
      else env.missing.push({source: env.note.path, target, type: 'asset', ...asset});
    }
    token.attrSet('class', 'content-image'); token.attrSet('loading', 'lazy');
    return originalImage(tokens, index, options, env, renderer);
  };
  function plainProtected(value, env, mathText = null) {
    return String(value).replace(PLACEHOLDER, (_, type, id) => {
      const rec = env.records[Number(id)];
      if (type === 'M') return mathText ?? rec.tex;
      if (type === 'A') return '';
      return plainProtected(rec.label, env, mathText);
    });
  }
  function tokenPlain(tokens, env, mathText = null) {
    return tokens.map(token => {
      if (token.type === 'inline') return tokenPlain(token.children || [], env, mathText);
      if (token.type === 'obsidian_inline') return plainProtected(PSTART + token.meta.type + token.meta.record.recordIndex + PEND, env, mathText);
      if (token.type === 'obsidian_math_block') return (mathText ?? token.meta.record.tex) + '\n';
      if (token.type === 'obsidian_callout_open') return plainProtected(token.meta.title, env, mathText) + '\n';
      if (['text', 'code_inline', 'code_block', 'fence'].includes(token.type)) return token.content;
      if (token.type === 'image') return token.content;
      if (token.type === 'softbreak' || token.type === 'hardbreak' || token.type.endsWith('_close')) return ' ';
      return '';
    }).join('');
  }
  return async function convert(note) {
    const current = noteIndex.get(pathKey(note.path));
    if (!current) throw new Error('Note is not present in converter index: ' + note.path);
    // Some source labels contain a separating space inside the opening
    // strong delimiter. Keep the separation outside that delimiter.
    const body=current.body.replace(/(^|[ \t])\*\* ([^*\s][^*\n]{0,120}?)\*\*/gm,'$1 **$2**');
    const prepared = prepareSource(body, current);
    const env = {note: current, records: prepared.records, renderedHeadings: [], callouts: [], links: [], images: [], missing: [], warnings: [...current.warnings, ...prepared.warnings]};
    for (let i = 0; i < prepared.math.length; i++) {
      const record = prepared.math[i];
      const context = {path: current.path, id: current.id, index: i, line: current.bodyLine + record.line - 1};
      const result = await renderMath(record.tex, record.display, context);
      record.html = typeof result === 'string' ? result : result?.html;
      if (typeof record.html !== 'string') throw new TypeError('renderMath must return HTML string at ' + current.path + ':' + context.line);
    }
    const tokens = md.parse(prepared.source, env);
    const html = md.renderer.render(tokens, md.options, env);
    const headings = env.renderedHeadings.map(({protectedTitle, ...heading}) => ({...heading, html: renderProtectedInline(protectedTitle, {...env, links: [], images: [], missing: [], callouts: []})}));
    const plainText = tokenPlain(tokens, env).replace(/[ \t]+/g, ' ').replace(/\n\s*\n/g, '\n').trim();
    const summaryText = tokenPlain(tokens, env, '〔公式〕').replace(/[ \t]+/g, ' ').replace(/\n\s*\n/g, '\n').trim();
    return {
      html, plainText, summaryText, headings, meta: current.meta,
      links: env.links, images: env.images, warnings: env.warnings, missing: env.missing,
      mathCount: prepared.math.length,
      math: prepared.math.map((rec, index) => ({index, display: rec.display, line: current.bodyLine + rec.line - 1, tex: rec.tex})),
      callouts: env.callouts,
      footnoteCount: tokens.filter(t => t.type === 'footnote_open').length,
      blocks: current.blocks,
      sourcePath: current.path, id: current.id
    };
  };
}
