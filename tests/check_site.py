"""Inexpensive integration checks for a generated course. Python 3.11+, no server."""

import hashlib
import json
import re
import unittest
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import unquote, urlsplit

SITE = Path(__file__).resolve().parents[1] / "site"


class Page(HTMLParser):
    def __init__(self, path):
        super().__init__()
        self.ids, self.links = set(), []
        self.feed(path.read_text("utf8"))
        self.close()

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if "id" in attrs:
            key = attrs["id"]
            if key in self.ids:
                raise ValueError(f"Duplicate HTML id {key}")
            self.ids.add(key)
        for attr in ("href", "src"):
            if attr in attrs:
                self.links.append(attrs[attr])


class CheckCourse(unittest.TestCase):
    def test_inventory(self):
        manifest = SITE / "content-manifest.json"
        resources = json.loads(manifest.read_bytes())["resources"]
        files = {f.relative_to(SITE).as_posix() for f in SITE.rglob("*") if f.is_file() and f != manifest}
        self.assertCountEqual(files, [row["path"] for row in resources])
        for row in resources:
            key = row["path"]
            with self.subTest(path=key):
                file = SITE / key
                self.assertNotIn(file.suffix.lower(), {".pdf", ".pem", ".key", ".jks", ".md"})
                self.assertEqual(file.stat().st_size, row["bytes"])
                with file.open("rb") as stream:
                    self.assertNotIn(b"%PDF-", stream.read(1024))
                    stream.seek(0)
                    self.assertEqual(hashlib.file_digest(stream, "sha256").hexdigest(), row["sha256"])

    def test_navigation(self):
        pages = {path: Page(path) for path in SITE.rglob("*.html")}
        self.assertIn(SITE / "index.html", pages)
        for source, page in pages.items():
            for link in page.links:
                parsed = urlsplit(link)
                with self.subTest(source=source.name, link=link):
                    self.assertFalse(parsed.scheme or parsed.netloc)
                    target = (source.parent / unquote(parsed.path)).resolve() if parsed.path else source
                    self.assertTrue(target.is_relative_to(SITE) and target.is_file())
                    if target in pages and parsed.fragment and not parsed.fragment.startswith("page-"):
                        self.assertIn(unquote(parsed.fragment), pages[target].ids)

    def test_catalog_and_search(self):
        raw = (SITE / "assets/catalog.js").read_text("utf8")
        data = {k: json.loads(v) for k, v in re.findall(r"^window\.THERMO_(\w+)=(.*);$", raw, re.M)}
        pages = {c["id"]: Page(SITE / c["href"]) for c in data["CATALOG"]}
        for item in data["FILES"]:
            self.assertTrue((SITE / item["path"]).is_file())
        for group in data["QUESTIONS"].values():
            for question in group:
                self.assertIn(question["anchor"], pages[question["page"]].ids)
        search = json.loads((SITE / "assets/search.json").read_bytes())
        self.assertTrue(search)
        for page, anchor, *_ in search + data["EQUATIONS"]:
            self.assertIn(anchor, pages[page].ids)


if __name__ == "__main__":
    unittest.main(verbosity=2)
