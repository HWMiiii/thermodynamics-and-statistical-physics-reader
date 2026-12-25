// Build a small, self-contained SVG sprite per page. Both native hosts resolve
// the fragment references locally. No typesetting library runs on the reader.
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { mathjax } = require('mathjax-full/js/mathjax.js');
const { TeX } = require('mathjax-full/js/input/tex.js');
const { SVG } = require('mathjax-full/js/output/svg.js');
const { liteAdaptor } = require('mathjax-full/js/adaptors/liteAdaptor.js');
const { RegisterHTMLHandler } = require('mathjax-full/js/handlers/html.js');
const { AllPackages } = require('mathjax-full/js/input/tex/AllPackages.js');

export function escapeHTML(s) {
  return String(s).replaceAll('&', '&amp;').replaceAll('"', '&quot;')
    .replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}
const adapter = liteAdaptor();
RegisterHTMLHandler(adapter);
const input = new TeX({
  packages: AllPackages.filter(s => !['noerrors', 'noundefined', 'html', 'require', 'autoload'].includes(s)),
  tags: 'none'
});
const output = new SVG({ fontCache: 'global', internalSpeechTitles: false });
const document = mathjax.document('', { InputJax: input, OutputJax: output });

export function pageMath(page) {
  const shapes = new Map();
  function render(tex, display, source) {
    const key = 'e' + createHash('sha256').update((display ? 'D' : 'I') + tex).digest('hex').slice(0, 20);
    if (!shapes.has(key)) {
      const where = source.path + ':' + source.line;
      let expr = tex.replace(/(\\(?:begin|end))\{align\*?\}/g, '$1{aligned}');
      const tags = Array.from(expr.matchAll(/\\tag(\*?)\{([^{}]*)\}/g));
      let label = '';
      if (tags.length === 1) {
        label = tags[0][1] ? tags[0][2] : '(' + tags[0][2] + ')';
        expr = expr.replace(tags[0][0], '');
      } else if (tags.length > 1) {
        expr = expr.replace(/\\tag(\*?)\{([^{}]*)\}/g, (_, star, tag) =>
          '&&\\text{' + (star ? tag : '(' + tag + ')') + '}');
      }
      input.reset();
      const rendered = adapter.outerHTML(document.convert(expr, {display, em:16, ex:8, containerWidth:688}));
      const result = rendered.match(/<svg\b([^>]*)>([\s\S]*)<\/svg>/);
      const error = rendered.match(/data-mjx-error="([^"]*)"/)?.[1];
      if (error || !result) throw new Error(where + ' — ' + (error || 'No SVG output'));
      const [, attrs, art] = result;
      const width = attrs.match(/\bwidth="([^"]+)"/)?.[1];
      const height = attrs.match(/\bheight="([^"]+)"/)?.[1];
      const view = attrs.match(/\bviewBox="([^"]+)"/)?.[1];
      const vertical = attrs.match(/vertical-align:\s*([^;"]+)/)?.[1] || '0ex';
      if (!width || !height || !view || /<(?:script|image|a|foreignObject)\b/i.test(art)) {
        throw new Error(where + ' — Unsupported SVG in formula');
      }
      shapes.set(key, {width, height, view, vertical, label, art});
    }
    const {width, height, view, vertical, label} = shapes.get(key);
    const uri = '../assets/math/' + page + '.svg#' + key;
    const tag = label ? '<span class="equation-tag">' + escapeHTML(label) + '</span>' : '';
    return '<span class="math-' + (display ? 'display' : 'inline') + '" data-tex="' + escapeHTML(tex) + '">' +
      '<svg aria-hidden="true" focusable="false" width="' + width + '" height="' + height +
      '" viewBox="' + view + '" style="vertical-align:' + vertical + '">' +
      '<use href="' + uri + '" xlink:href="' + uri + '"></use></svg>' + tag + '</span>';
  }

  function sprite() {
    if (!shapes.size) return '';
    const ids = new Set();
    for (const {art} of shapes.values()) {
      for (const m of art.matchAll(/xlink:href="#(MJX-[^"]+)"/g)) ids.add(m[1]);
    }
    const defs = Array.from(ids).sort().map(id => {
      const d = output.fontCache.cache.get(id);
      if (d == null) throw new Error('Unknown math glyph ' + id);
      return '<path id="' + id + '" d="' + d + '"/>';
    });
    const body = Array.from(shapes, ([id, shape]) => '<g id="' + id + '">' + shape.art + '</g>');
    return '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink">' +
      '<defs>' + defs.join('') + '</defs>' + body.join('') + '</svg>';
  }
  return {render, sprite};
}
