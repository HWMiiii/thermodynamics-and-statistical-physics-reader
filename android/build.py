"""Build, sign and verify a local Android release without Gradle or downloads."""

import json
import os
from pathlib import Path
import secrets
import sys
import tempfile
import zipfile

sys.dont_write_bytecode = True
from android_tools import (
    ALIAS, APP_ID, BUILD, KEYSTORE, MANIFEST, MIN_API, OUTPUT, PASSWORD, PRIVATE,
    ROOT, VERSION, Tools, key_environment, need, run, verify,
)


def prepare_signer(tools):
    PRIVATE.mkdir(exist_ok=True, mode=0o700)
    need(KEYSTORE.exists() == PASSWORD.exists(),
         "Incomplete APK signing pair. Restore android/private/ from your backup.")
    if KEYSTORE.exists():
        return
    password = secrets.token_urlsafe(40)
    with PASSWORD.open("x", encoding="ascii") as file:
        file.write(password)
    PASSWORD.chmod(0o600)
    run(tools.keytool, "-genkeypair", "-alias", ALIAS, "-keystore", KEYSTORE,
        "-storetype", "PKCS12", "-keyalg", "RSA", "-keysize", "3072",
        "-sigalg", "SHA256withRSA", "-validity", "15000",
        "-dname", "CN=Thermo Open Local Build",
        "-storepass:env", "THERMO_BUILD_PASS", "-keypass:env", "THERMO_BUILD_PASS",
        env={**os.environ, "THERMO_BUILD_PASS": password})


def compile_app(tools, tmp):
    classes = tmp / "classes"
    dex = tmp / "dex"
    classes.mkdir()
    dex.mkdir()
    jar = tmp / "classes.jar"
    class_path = os.pathsep.join(map(str, (tools.platform, tools.stubs)))
    run(tools.javac, "-encoding", "UTF-8", "-source", "8", "-target", "8",
        "-bootclasspath", class_path, "-d", classes, ROOT / "Reader.java",
        ROOT / "Store.java", BUILD / "Keys.java")
    with zipfile.ZipFile(jar, "w") as archive:
        for source in sorted(classes.rglob("*.class")):
            archive.write(source, source.relative_to(classes).as_posix())
    run(tools.java, "-cp", tools.d8, "com.android.tools.r8.D8", "--min-api", MIN_API,
        "--lib", tools.platform, "--output", dex, jar)
    run(tools.aapt2, "compile", "--dir", "res", "-o", (tmp / "res.zip").relative_to(ROOT), cwd=ROOT)
    run(tools.aapt2, "link", "-I", tools.platform, "--manifest", MANIFEST, "-o",
        tmp / "manifest.apk", tmp / "res.zip")


def assemble(tools, tmp):
    assets = BUILD / "assets"
    catalog = json.loads((assets / "catalog").read_bytes())
    unsigned = tmp / "unsigned.apk"
    aligned = tmp / "aligned.apk"
    signed = tmp / OUTPUT.name
    with zipfile.ZipFile(tmp / "manifest.apk") as manifest, zipfile.ZipFile(unsigned, "w", allowZip64=False) as out:
        for info in manifest.infolist():
            out.writestr(info, manifest.read(info))
        out.write(tmp / "dex" / "classes.dex", "classes.dex", compress_type=zipfile.ZIP_DEFLATED)
        for name in ["catalog", "signature"]:
            out.write(assets / name, "assets/" + name, compress_type=zipfile.ZIP_DEFLATED)
        for i in range(len(catalog["files"])):
            name = f"b/{i:05d}"
            out.write(assets / name, "assets/" + name)
    run(tools.align, "-f", "-p", "4", unsigned, aligned)
    run(*tools.signer, "sign", "--ks", KEYSTORE, "--ks-key-alias", ALIAS,
        "--ks-pass", "env:THERMO_BUILD_PASS", "--key-pass", "env:THERMO_BUILD_PASS",
        "--v1-signing-enabled", "false", "--v2-signing-enabled", "true",
        "--v3-signing-enabled", "true", "--v4-signing-enabled", "false",
        "--out", signed, aligned, env=key_environment())
    return signed


def main():
    tools = Tools()
    BUILD.mkdir(exist_ok=True)
    run(tools.node, ROOT / "pack.mjs", APP_ID, VERSION)
    prepare_signer(tools)
    with tempfile.TemporaryDirectory(dir=BUILD) as tmp:
        compile_app(tools, Path(tmp))
        apk = assemble(tools, Path(tmp))
        verify(tools, apk)
        OUTPUT.parent.mkdir(exist_ok=True)
        os.replace(apk, OUTPUT)
    print("Verified APK: dist/" + OUTPUT.name)


if __name__ == "__main__":
    main()
