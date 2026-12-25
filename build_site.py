"""Build the shared static site from a trusted course. Requires Python 3.11+."""

import argparse
import base64
import hashlib
import json
import os
import re
import shutil
import subprocess
import tempfile
from pathlib import Path

from ui.templates import credit, h, illustration, shell

ROOT = Path(__file__).resolve().parent
CONVERTER = ROOT / "converter"
OUTPUT = ROOT / "site"
MANIFEST = "content-manifest.json"


def save(path, text):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(text.encode("utf-8"))


def compact(value):
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"))


def converted(name):
    return json.loads((CONVERTER / "build" / (name + ".json")).read_bytes())


def demo_html(text):
    # Only use self-contained, reviewed demos. The browser also enforces the
    # hashes of the inline scripts and renders the demo in a sandboxed iframe.
    scripts = re.findall(r"<script>(.*?)</script>", text, re.S)
    if not scripts or "<head>" not in text or re.search(
        r"<(?:iframe|form|object|embed|base|script\s)|\b(?:fetch|XMLHttpRequest|WebSocket|localStorage)\b",
        text, re.I
    ):
        raise ValueError("演示须含 <head> 和内联 <script>，请移除外部依赖")
    hashes = " ".join(
        "'sha256-" + base64.b64encode(hashlib.sha256(s.encode()).digest()).decode() + "'"
        for s in scripts
    )
    csp = (f"default-src 'none'; script-src {hashes}; style-src 'unsafe-inline'; "
           "img-src data:; base-uri 'none'; form-action 'none'; connect-src 'none'")
    return text.replace("<head>", f'<head><meta http-equiv="Content-Security-Policy" content="{csp}">', 1)


def attachments(source, section, site, files):
    result = []
    for name in section.get("attachments", []):
        parent = source / section["folder"] / "附件"
        path = parent / name
        if (not name or Path(name).name != name or any(c in name for c in "\\/:\r\n")
                or not path.resolve(strict=True).is_relative_to(source)
                or path.is_symlink() or parent.is_symlink()):
            raise ValueError(f"附件路径无效 {name}")
        ext = path.suffix.lower()
        if ext not in {".py", ".csv", ".json", ".html"}:
            raise ValueError(f"不支持的附件 {name}")
        text = path.read_text("utf-8-sig")
        is_demo = ext == ".html"
        index = 1 + sum(f["id"].startswith("d" if is_demo else "a") for f in files)
        key = ("d" if is_demo else "a") + f"{index:03}"
        rel = f"demos/{key}.html" if is_demo else f"materials/{key}.txt"
        save(site / rel, demo_html(text) if is_demo else text)
        item = dict(id=key, name=path.stem if is_demo else name, path=rel)
        files.append(item)
        result.append(item)
    return result


def render_section(site, name, sections, index, files):
    section = sections[index]
    page = section["id"]
    fragment = (CONVERTER / "build" / "fragments" / f"{page}.html").read_text("utf8")
    crumb = (f'<div class="crumb"><a href="../index.html#ch{section["chapter"]}">'
             '返回本章</a><a href="problems.html">章末题索引</a>')
    if "pdfPage" in section:
        pdf = int(section["pdfPage"])
        if pdf < 1:
            raise ValueError("pdfPage 从 1 开始")
        label = f'印刷 {h(section["printPage"])} · ' if "printPage" in section else ""
        crumb += f'<button data-pdf-page="{pdf}">{label}PDF {pdf}</button>'
    jumps = "".join(
        f'<a href="#unit{i}">{unit}</a>' for i, unit in enumerate(("讲解", "笔记", "习题"), 1)
        if f'id="unit{i}"' in fragment
    )
    for prefix, css, action, label in (
        ("d", "lab", "choose-lab", "演示"), ("a", "file-list", "files", "附件")
    ):
        items = [f for f in files if f["id"].startswith(prefix)]
        if not items:
            continue
        value = f'data-file="{items[0]["id"]}"' if len(items) == 1 else f'id="{action}"'
        jumps += f'<button {value}>{label}</button>'
        buttons = "".join(
            f'<button class="resource" data-file="{f["id"]}">{h(f["name"])}</button>'
            for f in items
        )
        block = f'<div class="{css}">{buttons}</div>'
        if prefix == "d":
            fragment = fragment.replace("</section>", block + "</section>", 1)
        else:
            fragment += block
    bar = (crumb + '</div><div class="read-tools"><button id="toc">页内目录</button>' + jumps
           + '<button id="back">← 上一处</button><button id="forward">下一处 →</button>'
           + f'<span>{credit}</span></div>')
    links = []
    for delta, rel, label in ((-1, "prev", "上一节"), (1, "next", "下一节")):
        if 0 <= index + delta < len(sections):
            s = sections[index + delta]
            links.append(f'<a rel="{rel}" href="../{s["href"]}"><small>{label}</small>'
                         f'§{h(s["number"])}　{h(s["title"])}</a>')
    after = ('<nav class="sequence">' + "".join(links) + '</nav><div class="endlinks">'
             '<button id="record">书签与笔记</button><a href="../index.html?catalog=1">全书目录</a></div>')
    save(site / section["href"], shell(name, page, section["title"],
         f'<article id="article">{fragment}</article>', True, bar, after))


def licenses(site, source):
    folder = site / "licenses"
    folder.mkdir()
    shutil.copyfile(ROOT / "LICENSE", folder / "MIT.txt")
    for dep in ("mathjax-full", "markdown-it", "markdown-it-footnote", "parse5", "yaml"):
        shutil.copyfile(CONVERTER / "node_modules" / dep / "LICENSE", folder / f"{dep}-LICENSE.txt")
    shutil.copyfile(CONVERTER / "MathJax-SVG-NOTICE.txt", folder / "MathJax-SVG-NOTICE.txt")
    if (source / "LICENSE.md").is_file():
        save(folder / "course.txt", (source / "LICENSE.md").read_text("utf-8-sig"))
    return "".join(f'<li><a href="licenses/{p.name}">{p.name}</a></li>' for p in sorted(folder.iterdir()))


def render(site, source, book):
    name = book.get("title", "热力学与统计物理")
    revision = book["revision"]
    if not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._+-]{0,127}", revision):
        raise ValueError("无效的 ASCII 内容修订号")
    chapters, sections, files, catalog = [], [], [], []
    for i, chapter in enumerate(book["chapters"], 1):
        links = []
        for raw in chapter["sections"]:
            page = f"s{len(sections)+1:03}"
            item = dict(id=page, title=raw["title"], number=raw["number"],
                        href=f"pages/{page}.html", chapter=i)
            links.append(f'<li><a data-id="{page}" href="{item["href"]}">§{h(raw["number"])}'
                         f'　{h(raw["title"])}</a></li>')
            catalog.append(item)
            sections.append({**raw, **item})
        chapters.append(f'<details class="chapter" id="ch{i}"><summary><span>{h(chapter["title"])}</span>'
                        f'<small>{len(links)} 节</small></summary><ul>{"".join(links)}</ul></details>')
    for i, section in enumerate(sections):
        items = attachments(source, section, site, files)
        render_section(site, name, sections, i, items)

    questions = converted("problems")
    rows = "".join(
        f'<li><a href="{q["page"]}.html#{h(q["anchor"])}">{h(q["title"])}</a></li>'
        for group in questions.values() for q in group
    )
    catalog.append(dict(id="problems", title="章末题索引", href="pages/problems.html"))
    save(site / "pages/problems.html", shell(name, "problems", "章末题索引",
         '<a href="../index.html?catalog=1">返回全书目录</a><article id="article"><h1>章末题索引</h1>'
         + ("<ol>" + rows + "</ol>" if rows else "<p>这份讲义未编入章末题。</p>") + "</article>", True))
    assets = site / "assets"
    for filename in ("reader.css", "reader.js"):
        shutil.copyfile(ROOT / "ui" / filename, assets / filename)
    data = dict(CATALOG=catalog, QUESTIONS=questions, EQUATIONS=converted("equation-aliases"), FILES=files)
    save(assets / "catalog.js", "".join(f"window.THERMO_{k}={compact(v)};\n" for k, v in data.items()))

    subtitle = h(book.get("subtitle", "物理自学讲义"))
    sample = source == (ROOT / "example").resolve()
    note = ("本示例课采用 CC BY-NC 4.0 许可。请保留署名，请勿冒名或打包售卖。" if sample else "")
    home = f"""<section class="cover"><div><p class="kicker">{subtitle}</p><h1>{h(name)}</h1>
<p class="cover-credit">{credit}</p><a id="resume" class="primary" href="{sections[0]['href']}">开始阅读　→</a>
</div>{illustration()}</section>
<nav class="shelf"><a href="pages/problems.html">章末题索引</a><a href="source-reference.html">我的教材 PDF</a><a href="about.html">版本与校验</a></nav>
<section class="book-tree"><div class="section-heading"><h2>全书目录</h2><span>{len(chapters)} 章 · {len(sections)} 节</span>
<button id="expand" aria-expanded="false">全部展开</button></div>{"".join(chapters)}</section>
<div class="colophon"><p>非官方学习讲义，教材由读者自备。{h(note)}</p></div>"""
    save(site / "index.html", shell(name, "home", "全书目录", home))
    ref = """<article class="info"><h1>我的教材 PDF</h1>
<p id="pdf-note">在应用中可选择自己持有的 PDF，文件保留在本机。配置页码的章节可从正文跳转，页码从文件第一页算起。示例课无需教材，也未预设页码。</p>
<div class="actions"><button class="primary" data-pdf-choose>选择或更换教材</button><button data-pdf-page="1">打开首页</button>
<button data-pdf-forget>忘记所选文件</button></div><button id="back">← 返回阅读</button></article>"""
    save(site / "source-reference.html", shell(name, "pdf", "我的教材 PDF", ref))
    reference = """<p>延伸阅读　《统计力学》第三版，R. K. Pathria、Paul D. Beale 著，方锦清、戴越译。
本示例课为独立编写的非官方学习材料，不包含该书 PDF、扫描图或配套解答。</p>""" if sample else ""
    about = f"""<article class="info"><p class="kicker">{subtitle}</p><h1>关于《{h(name)}》</h1>
<p>{credit}</p>{reference}<p>{h(note)}</p>
<h2>阅读与个人记录</h2><p>点公式查看 LaTeX，点插图放大。在「书签与笔记」记录想法、手动勾选掌握情况。
阅读位置、笔记和答题记录保存在本机，清除应用数据可能丢失。演示在本地运行，文本附件可单独另存。</p>
<h2>版本与校验</h2><p>程序 1.0.0<br>内容修订 {h(revision)}</p><button class="primary" data-native-verify>重新校验内容</button>
<p>应用会核验本地内容。客户端持有解密所需的信息，离线封装无法保证内容保密。Windows 程序未使用发布者证书签名。</p>
<h2>许可与致谢</h2><ul>{licenses(site, source)}</ul></article>"""
    save(site / "about.html", shell(name, "about", "关于与版本校验", about))


def manifest(site, revision):
    rows = []
    for path in sorted(site.rglob("*")):
        if not path.is_file():
            continue
        rel = path.relative_to(site).as_posix()
        with path.open("rb") as stream:
            if path.is_symlink() or b"%PDF-" in stream.read(1024) or path.suffix.lower() not in {
                ".html", ".txt", ".png", ".jpeg", ".jpg", ".webp", ".gif", ".json", ".js", ".css", ".svg"
            }:
                raise ValueError(f"不允许打包的资源 {rel}")
            stream.seek(0)
            sha = hashlib.file_digest(stream, "sha256").hexdigest()
        rows.append(dict(path=rel, bytes=path.stat().st_size, sha256=sha))
    save(site / MANIFEST, compact(dict(revision=revision, resources=rows)))
    print(f"{revision} · {len(rows)} resources · {sum(r['bytes'] for r in rows):,} bytes")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("course", nargs="?", type=Path, default=ROOT / "example")
    source = parser.parse_args().course.resolve(strict=True)
    book = json.loads((source / "book.json").read_bytes())
    if source.is_relative_to(OUTPUT) or OUTPUT.is_symlink() or OUTPUT.resolve() != OUTPUT:
        raise ValueError("请将输入与生成目录分开")
    # Stage separately. Replace a previous generated tree only when every file
    # still agrees with its manifest, so a stray personal file cannot be lost.
    with tempfile.TemporaryDirectory(prefix=".site-", dir=ROOT) as tmp:
        stage = Path(tmp) / "new"
        env = dict(os.environ, THERMO_SITE_DIR=str(stage))
        subprocess.run(["node", str(CONVERTER / "build.mjs"), str(source)], env=env, check=True)
        render(stage, source, book)
        manifest(stage, book["revision"])
        previous = Path(tmp) / "previous"
        if OUTPUT.exists():
            verify_previous()
            OUTPUT.rename(previous)
        try:
            stage.rename(OUTPUT)
        except OSError:
            if previous.exists():
                previous.rename(OUTPUT)
            raise


def verify_previous():
    old = OUTPUT / MANIFEST
    if not old.is_file():
        raise ValueError("site 缺少生成清单，请先移走该目录")
    entries = json.loads(old.read_bytes())["resources"]
    hashes = {row["path"]: row["sha256"] for row in entries}
    found = {}
    for path in OUTPUT.rglob("*"):
        if path.is_symlink() or path.resolve() != path:
            raise ValueError("site 中含链接，请先移走该目录")
        if path.is_file() and path != old:
            with path.open("rb") as stream:
                found[path.relative_to(OUTPUT).as_posix()] = hashlib.file_digest(stream, "sha256").hexdigest()
    if hashes != found:
        raise ValueError("site 中有额外文件或未保存的改动，请先移走该目录")


if __name__ == "__main__":
    main()
