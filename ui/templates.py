"""Common markup for home, chapters and reading pages."""

from html import escape
from math import exp

credit = "ChatGPT和憨味米共同制作"


def h(value):
    return escape(str(value), quote=True)


def shell(book, page, name, inner, sub=False, bar="", after=""):
    p = "../" if sub else ""
    return f"""<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light dark">
<title>{h(name)} · 热统阅读器</title>
<link rel="stylesheet" href="{p}assets/math.css"><link rel="stylesheet" href="{p}assets/reader.css">
<script defer src="{p}assets/catalog.js"></script><script defer src="{p}assets/reader.js"></script></head>
<body data-page="{h(page)}" data-root="{p}"><a class="skip" href="#reader">跳至正文</a>
<header class="mast"><div class="mast-inner"><a class="brand" href="{p}index.html"><span class="brand-mark" aria-hidden="true">Ω</span>热统阅读器</a>
<nav aria-label="阅读工具"><button id="global-search" title="全书搜索 (Ctrl+K)">全书搜索</button>
<button id="local-find" title="篇内查找 (Ctrl+F)">篇内查找</button><button id="journal">书签与笔记</button><button id="tools" aria-haspopup="dialog">阅读设置</button></nav></div></header>
<div class="print-table"><div class="print-group"><div class="print-row"><div class="print-cell"><main id="reader" tabindex="-1">{bar}{inner}{after}</main></div></div></div><div class="print-foot"><div class="print-row"><div class="print-cell">{credit}　·　《{h(book)}》自学课</div></div></div></div>
<footer class="credit">{credit} <span>·</span> <a href="{p}about.html">关于与使用说明</a></footer>
<div id="sheet" class="veil" hidden><section class="sheet" role="dialog" aria-modal="true" aria-labelledby="sheet-title"><header>
<h2 id="sheet-title"></h2><button class="dismiss" id="close-sheet" aria-label="关闭" title="关闭 (Esc)">关闭</button></header><div id="sheet-content"></div></section></div>
<div id="find-bar" hidden><label>篇内查找 <input type="search" id="find-text" autocomplete="off" placeholder="词语或式号"></label>
<span id="find-count" role="status"></span><button id="find-prev" aria-label="上一处匹配">上一处</button><button id="find-next" aria-label="下一处匹配">下一处</button><button id="find-close" aria-label="关闭篇内查找">关闭</button></div>
<div id="notice" role="status" hidden></div></body></html>"""


def illustration():
    lines=[]
    for i,c in enumerate(['#b85d32','#bd8a3b','#549589','#20746c','#124842']):
        t=0.62+i*.29
        points=' '.join(f'{x+12},{172-152*(x/65)**2*exp(-(x/65)**2/t)/t**1.5:.2f}' for x in range(0,286,2))
        lines.append(f'<polyline points="{points}" fill="none" stroke="{c}" stroke-width="2"/>')
    return f'<svg class="graph" viewBox="0 0 315 202" role="img" aria-label="不同温度下的麦克斯韦速率分布"><path d="M12 16V172H301" stroke="currentColor" fill="none" opacity=".55"/><g font-family="Georgia,serif" font-size="16" fill="currentColor" font-style="italic"><text x="20" y="32">f (v)</text><text x="294" y="191">v</text></g>{"".join(lines)}</svg>'
