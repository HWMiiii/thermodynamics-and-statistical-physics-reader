"""Tool discovery and package checks shared by the two command line entry points."""

import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import xml.etree.ElementTree as xml
import zipfile


ROOT = Path(__file__).resolve().parent
BUILD = ROOT / "build"
PRIVATE = ROOT / "private"
MANIFEST = ROOT / "AndroidManifest.xml"
KEYSTORE = PRIVATE / "android-release.p12"
PASSWORD = PRIVATE / "android-release.pass"
ALIAS = "thermo-open"
ANDROID = "{http://schemas.android.com/apk/res/android}"
app = xml.parse(MANIFEST).getroot()
APP_ID = app.attrib["package"]
VERSION = app.attrib[ANDROID + "versionName"]
MIN_API = app.find("uses-sdk").attrib[ANDROID + "minSdkVersion"]
if not VERSION or any(c not in "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ._+-" for c in VERSION):
    raise SystemExit("Use a filename-safe versionName in AndroidManifest.xml")
OUTPUT = ROOT.parent / "dist" / f"Thermo-Reader-{VERSION}-Android.apk"


def need(condition, message):
    if not condition:
        raise SystemExit(message)


def required(path):
    need(path.is_file(), f"Missing build tool or SDK file: {path}")
    return path


def run(*args, **kwargs):
    return subprocess.run([str(a) for a in args], check=True, **kwargs)


def capture(*args, **kwargs):
    return run(*args, stdout=subprocess.PIPE, **kwargs).stdout


def sha256(path):
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(block)
    return digest.hexdigest()


class Tools:
    def __init__(self):
        sdk = os.getenv("ANDROID_HOME") or os.getenv("ANDROID_SDK_ROOT")
        jdk = os.getenv("JAVA_HOME")
        need(sdk, "Set ANDROID_HOME to an Android SDK directory.")
        need(jdk, "Set JAVA_HOME to a JDK directory (not the bin subdirectory).")
        suffix = ".exe" if os.name == "nt" else ""
        java_bin = Path(jdk).expanduser().resolve() / "bin"
        sdk = Path(sdk).expanduser().resolve()
        platform = os.getenv("THERMO_PLATFORM", "android-35")
        build_tools = os.getenv("THERMO_BUILD_TOOLS", "35.0.0")
        tools = sdk / "build-tools" / build_tools
        self.java = required(java_bin / ("java" + suffix))
        self.javac = required(java_bin / ("javac" + suffix))
        self.keytool = required(java_bin / ("keytool" + suffix))
        self.platform = required(sdk / "platforms" / platform / "android.jar")
        self.stubs = required(tools / "core-lambda-stubs.jar")
        self.aapt2 = required(tools / ("aapt2" + suffix))
        self.aapt = required(tools / ("aapt" + suffix))
        self.align = required(tools / ("zipalign" + suffix))
        self.d8 = required(tools / "lib" / "d8.jar")
        self.signer = (self.java, "-jar", required(tools / "lib" / "apksigner.jar"))
        self.node = shutil.which("node")
        need(self.node, "Install Node.js and make node available on PATH.")


def key_environment():
    need(KEYSTORE.is_file() and PASSWORD.is_file(), "Missing local signing material in android/private/.")
    return {**os.environ, "THERMO_BUILD_PASS": PASSWORD.read_text(encoding="ascii").strip()}


def verify(tools, apk):
    """Verify the final archive, including the certificate identity, before release."""
    BUILD.mkdir(exist_ok=True)
    signer = capture(*tools.signer, "verify", "--verbose", "--print-certs", apk).decode("utf-8")
    for scheme in ("v2", "v3"):
        need(f"APK Signature Scheme {scheme}): true" in signer, f"Missing {scheme} signature.")
    cert = capture(tools.keytool, "-exportcert", "-keystore", KEYSTORE, "-alias", ALIAS,
                   "-storepass:env", "THERMO_BUILD_PASS", env=key_environment())
    fingerprint = hashlib.sha256(cert).hexdigest()
    need("certificate SHA-256 digest: " + fingerprint in signer, "Unexpected APK signing certificate.")
    run(tools.align, "-c", "-p", "4", apk)

    with tempfile.TemporaryDirectory(dir=BUILD) as tmp:
        tmp = Path(tmp)
        with zipfile.ZipFile(apk) as archive:
            need(archive.testzip() is None, "APK checksum error.")
            entries = archive.namelist()
            need(len(entries) == len(set(entries)), "Duplicate archive entries.")
            catalog = json.loads(archive.read("assets/catalog"))
            count = len(catalog["files"])
            expected = {"AndroidManifest.xml", "classes.dex", "resources.arsc",
                        "res/drawable/thermo.xml", "assets/catalog", "assets/signature"}
            expected.update(f"assets/b/{i:05d}" for i in range(count))
            need(set(entries) == expected, "Unexpected or missing APK members.")
            for name in entries:
                if name.startswith("assets/"):
                    archive.extract(name, tmp)
        data = json.loads(capture(tools.node, ROOT / "check-content.mjs", tmp / "assets", APP_ID))
        # Older Android tools on Windows are more reliable with a relative file name.
        shutil.copyfile(apk, tmp / "reader.apk")
        tree = capture(tools.aapt, "dump", "xmltree", "reader.apk", "AndroidManifest.xml", cwd=tmp)
        need(b"android:debuggable" not in tree and b"uses-permission" not in tree,
             "Unexpected permissions or debug setting.")
        need(APP_ID.encode() in tree and VERSION.encode() in tree, "Unexpected package name or version.")

    data.update(apk=OUTPUT.name, appId=APP_ID, version=VERSION, bytes=apk.stat().st_size,
                sha256=sha256(apk), members=len(entries), v2=True, v3=True,
                certificateSha256=fingerprint, debuggable=False)
    (BUILD / "verified-apk.json").write_text(json.dumps(data, indent=2) + "\n", encoding="utf-8")
    (BUILD / "signer.txt").write_text(signer, encoding="utf-8")
    print(json.dumps(data, indent=2))
