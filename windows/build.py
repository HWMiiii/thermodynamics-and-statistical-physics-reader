"""Package a generated local site as a signed, encrypted WinForms application."""

import base64
import gzip
import hashlib
import json
import os
import shutil
import stat
import sys
import struct
import subprocess
import tempfile
import zipfile
from pathlib import Path

from cryptography.hazmat.primitives import hashes, hmac, padding, serialization
from cryptography.hazmat.primitives.asymmetric import padding as rsa_padding, rsa
from cryptography.hazmat.primitives.ciphers import Cipher, algorithms, modes

HERE = Path(__file__).resolve().parent
SOURCE = HERE.parent / "site"
BUILD = HERE / "build"
PRIVATE = HERE / "private"
DIST = HERE.parent / "dist"
VERSION = "1.0.1"
RUNTIME = "WebView2 Fixed Version 157.0.4341.60 x64"
RUNTIME_DIGEST = "7781098b52fde7247f0a31e31d2635de317018a3077906132a8c4aa60b2d994f"
RUNTIME_LICENSE = "WebView2-Runtime-Fixed-Version-License.html"
SDK_VERSION = "1.0.4314.35"
CREDIT = "ChatGPT和憨味米共同制作"
PRODUCT = "org.hwmstudy.thermo.open.win"
ARCHIVE = f"Thermo-Reader-{VERSION}-Windows-x64.zip"
MANIFEST = "content-manifest.json"
MAX_RESOURCE = 128 * 1024 * 1024


def encode(obj):
    return json.dumps(obj, ensure_ascii=False, separators=(",", ":")).encode("utf-8")


def digest(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def inventory(root):
    entries = {}
    for source in sorted(root.rglob("*")):
        if source.lstat().st_file_attributes & stat.FILE_ATTRIBUTE_REPARSE_POINT:
            raise ValueError(f"链接文件或目录不能打包 {source.name}")
        if not source.is_file():
            continue
        rel = source.relative_to(root).as_posix()
        if source.stat().st_size > MAX_RESOURCE and root == SOURCE:
            raise ValueError(f"单项资源超过 128 MiB {rel}")
        entries[rel] = {"path": rel, "bytes": source.stat().st_size, "sha256": digest(source)}
    return entries


def load_site():
    manifest = json.loads((SOURCE / MANIFEST).read_bytes())
    revision = manifest["revision"]
    if not isinstance(revision, str) or not revision.strip() or len(revision) > 256:
        raise ValueError("请提供有效的内容修订号")
    files = inventory(SOURCE)
    content = {k: v for k, v in files.items() if k != MANIFEST}
    listed = manifest["resources"]
    if len(listed) != len(content) or {row["path"]: row for row in listed} != content:
        raise ValueError("站点清单与文件不一致，请重新生成 site 目录")
    if "index.html" not in content:
        raise ValueError("缺少首页 index.html")
    for rel in files:
        if Path(rel).suffix.lower() in {".pem", ".key", ".md", ".pdf", ".p12", ".pfx", ".jks", ".env"}:
            raise ValueError(f"请从站点中移除私钥、Markdown 或教材文件 {rel}")
    return revision, files


def load_keys():
    secret, signer = PRIVATE / "content-keys.bin", PRIVATE / "content-release.pem"
    if secret.exists() != signer.exists():
        raise RuntimeError("私有材料不完整，请从备份恢复整套签名与内容密钥")
    if not signer.exists():
        key = rsa.generate_private_key(public_exponent=65537, key_size=3072)
        with signer.open("xb") as out:
            out.write(key.private_bytes(serialization.Encoding.PEM,
                                        serialization.PrivateFormat.PKCS8,
                                        serialization.NoEncryption()))
        with secret.open("xb") as out:
            out.write(os.urandom(64))
    key = serialization.load_pem_private_key(signer.read_bytes(), password=None)
    keys = secret.read_bytes()
    if not isinstance(key, rsa.RSAPrivateKey) or key.key_size != 3072 or len(keys) != 64:
        raise ValueError("密钥类型或长度不正确")
    return key, keys


def pack_resources(files, keys):
    path = BUILD / "book.hwm"
    with path.open("wb") as stream:
        stream.write(b"HWMBOOK2")
        for name, info in files.items():
            raw = (SOURCE / name).read_bytes()
            if b"%PDF-" in raw[:1024]:
                raise ValueError(f"检测到 PDF 文件头，禁止打包 {name}")
            if hashlib.sha256(raw).hexdigest() != info["sha256"]:
                raise RuntimeError(f"构建过程中资源发生变化 {name}")
            compressed = gzip.compress(raw, compresslevel=4, mtime=0)
            pad = padding.PKCS7(128).padder()
            iv = os.urandom(16)
            enc = Cipher(algorithms.AES(keys[:32]), modes.CBC(iv)).encryptor()
            data = iv + enc.update(pad.update(compressed) + pad.finalize()) + enc.finalize()
            mac = hmac.HMAC(keys[32:], hashes.SHA256())
            mac.update(b"THERMOOPEN2\0" + name.encode() + b"\0")
            mac.update(data)
            stream.write(hashlib.sha256(name.encode()).digest())
            stream.write(struct.pack("<I", len(data) + 32))
            stream.write(data)
            stream.write(mac.finalize())
        if stream.tell() > 1024**3:
            raise ValueError("加密容器超过 1 GiB，请缩小资源集")
    return path


def sign_metadata(payload, files, revision, key, keys):
    common = dict(format=2, appId=PRODUCT, appVersion=VERSION,
                  appEdition=f"THERMO-OPEN-WIN-{VERSION}", contentRevision=revision,
                  contentEdition="THERMO-OPEN", credit=CREDIT,
                  signature="RSA-3072-PKCS1-SHA256")
    manifest = files[MANIFEST]
    raw = encode(dict(**common, crypto="AES-256-CBC+HMAC-SHA256-ETM",
                      payloadBytes=payload.stat().st_size, payloadSha256=digest(payload),
                      manifestBytes=manifest["bytes"], manifestSha256=manifest["sha256"],
                      resourceCount=len(files)))
    (BUILD / MANIFEST).write_bytes(raw)
    (BUILD / "content-manifest.sig").write_bytes(key.sign(raw, rsa_padding.PKCS1v15(), hashes.SHA256()))
    mask = os.urandom(len(keys))
    numbers = key.public_key().public_numbers()

    def b64(value):
        return base64.b64encode(value).decode("ascii")

    # Splitting the embedded content key avoids a separate key file in dist.
    # Neither share provides a security boundary against local reverse engineering.
    literals = dict(AppVersion=VERSION, ContentRevision=revision, AppEdition=common["appEdition"],
                    ContentEdition=common["contentEdition"],
                    ContentSummary=f"离线学习资料 · {len(files)-1:,} 项资源指纹",
                    Mask=b64(mask), Masked=b64(bytes(a ^ b for a, b in zip(keys, mask))),
                    Modulus=b64(numbers.n.to_bytes(384, "big")), Exponent=b64(numbers.e.to_bytes(3, "big")))
    lines = ["internal static class BuildSecrets {"]
    lines += [f"internal const string {k}={json.dumps(v)};" for k, v in literals.items()]
    lines += [f"internal const int ExpectedFileCount={len(files)};", "}"]
    (PRIVATE / "GeneratedSecrets.cs").write_text("\n".join(lines), "utf-8")
    return common


def bundle_runtime(folder):
    # Accept only the reviewed, unmodified fixed-version distribution.
    # This also prevents accidentally bundling browser profiles and local files.
    if not os.environ.get("WEBVIEW2_FIXED") or not os.environ.get("WEBVIEW2_FIXED_LICENSE"):
        raise SystemExit("请配置 WEBVIEW2_FIXED 和 WEBVIEW2_FIXED_LICENSE，见 windows/README.md")
    source = Path(os.environ["WEBVIEW2_FIXED"]).resolve(strict=True)
    license_file = Path(os.environ["WEBVIEW2_FIXED_LICENSE"]).resolve(strict=True)
    if not (source / "msedgewebview2.exe").is_file() or folder.is_relative_to(source):
        raise ValueError("请指向独立解压的固定版 WebView2 x64 运行时目录")
    entries = inventory(source)
    hashes = sorted((path, item["sha256"]) for path, item in entries.items())
    if hashlib.sha256(encode(hashes)).hexdigest() != RUNTIME_DIGEST:
        raise ValueError(f"运行组件不完整或版本不符，需要 {RUNTIME}")
    if digest(license_file) != "0e432a64610ef1d6877ee1f508dd76f7465032f54491e0969c5bc722b1e5af19":
        raise ValueError("请使用与此版运行组件相配套的固定版许可文件")
    shutil.copyfile(license_file, folder / "licenses" / RUNTIME_LICENSE)
    dest = folder / "runtime"
    for path in entries:
        target = dest / path
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(source / path, target)
    if inventory(dest) != entries:
        raise RuntimeError("固定运行时复制校验失败")


def package(folder, sdk, common, key):
    subprocess.run(["powershell.exe", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File",
                    str(HERE / "build-app.ps1"), "-SdkRoot", str(sdk),
                    "-OutputDirectory", str(folder)], check=True)
    licenses = folder / "licenses"
    licenses.mkdir()
    for filename in ("LICENSE.txt", "NOTICE.txt"):
        shutil.copyfile(sdk / filename, licenses / ("WebView2-SDK-" + filename))
    shutil.copyfile(HERE.parent / "LICENSE", licenses / "Thermo-Reader-LICENSE.txt")
    for source in (SOURCE / "licenses").glob("*.txt"):
        dest = licenses / source.name
        if dest.exists():
            raise ValueError(f"许可文件重名 {dest.name}")
        shutil.copyfile(source, dest)
    (folder / "版本校验公钥.pem").write_bytes(key.public_key().public_bytes(
        serialization.Encoding.PEM, serialization.PublicFormat.SubjectPublicKeyInfo))
    shutil.copyfile(HERE / "使用说明.txt", folder / "使用说明.txt")
    bundle_runtime(folder)
    release = encode(dict(**common, runtime=RUNTIME,
                          files=list(inventory(folder).values())))
    (folder / "版本清单.json").write_bytes(release)
    (folder / "版本签名.sig").write_bytes(key.sign(release, rsa_padding.PKCS1v15(), hashes.SHA256()))
    for flag in ("--verify-release", "--verify-content"):
        subprocess.run([str(folder / "ThermoReader.exe"), flag], check=True)
    target = BUILD / ARCHIVE
    with zipfile.ZipFile(target, "w", zipfile.ZIP_DEFLATED, compresslevel=4) as archive:
        for name in inventory(folder):
            archive.write(folder / name, "ThermoReader/" + name)
    subprocess.run([sys.executable, str(HERE / "verify.py"), str(target),
                    "--public-key", str(folder / "版本校验公钥.pem")], check=True)
    os.replace(target, DIST / ARCHIVE)
    print(f"dist/{ARCHIVE}  SHA-256 {digest(DIST / ARCHIVE)}")


def main():
    if os.name != "nt":
        raise SystemExit("请使用 Windows x64 进行构建")
    cache = Path(os.getenv("NUGET_PACKAGES", Path.home() / ".nuget" / "packages"))
    sdk = Path(os.getenv("WEBVIEW2_SDK", cache / "microsoft.web.webview2" / SDK_VERSION)).resolve()
    if not (sdk / "lib/net462/Microsoft.Web.WebView2.Core.dll").is_file():
        raise SystemExit(f"请用 WEBVIEW2_SDK 指向已解压的 Microsoft.Web.WebView2 {SDK_VERSION} NuGet 包")
    for directory in (BUILD, PRIVATE, DIST):
        directory.mkdir(exist_ok=True)
    revision, files = load_site()
    key, keys = load_keys()
    payload = pack_resources(files, keys)
    common = sign_metadata(payload, files, revision, key, keys)
    with tempfile.TemporaryDirectory(prefix="release-", dir=BUILD) as staging:
        package(Path(staging), sdk, common, key)


if __name__ == "__main__":
    main()
