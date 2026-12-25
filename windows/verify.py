"""Verify the signed Windows ZIP against a trusted, separately supplied public key."""
import argparse
import hashlib
import json
import zipfile
from pathlib import Path, PurePosixPath

from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import padding, rsa


def check(path, trusted_key):
    pub = serialization.load_pem_public_key(trusted_key.read_bytes())
    if not isinstance(pub, rsa.RSAPublicKey) or pub.key_size != 3072:
        raise ValueError("Expected RSA-3072 public key")
    base = "ThermoReader/"
    with zipfile.ZipFile(path) as pkg:
        raw = pkg.read(base + "版本清单.json")
        pub.verify(pkg.read(base + "版本签名.sig"), raw, padding.PKCS1v15(), hashes.SHA256())
        manifest = json.loads(raw)
        if manifest["appId"] != "org.hwmstudy.thermo.open.win" or manifest["format"] != 2:
            raise ValueError("Different product or package format")
        declared = {base + f["path"]: f for f in manifest["files"]}
        names = pkg.namelist()
        expected = set(declared) | {base + "版本清单.json", base + "版本签名.sig"}
        if set(names) != expected or len(set(x.casefold() for x in names)) != len(names):
            raise ValueError("Missing, duplicate or undeclared file")
        if base + "ThermoReader.exe" not in declared:
            raise ValueError("Missing executable")
        if manifest["appVersion"] == "1.0.1":
            for rel in ("runtime/msedgewebview2.exe", "runtime/msedge.dll", "runtime/icudtl.dat",
                        "runtime/resources.pak", "licenses/WebView2-Runtime-Fixed-Version-License.html"):
                if base + rel not in declared:
                    raise ValueError(f"Missing bundled component: {rel}")
        for name, entry in declared.items():
            parts = PurePosixPath(name).parts
            if "\\" in name or ":" in name or ".." in parts or "/".join(parts) != name:
                raise ValueError("Invalid relative path")
            if pkg.getinfo(name).file_size != entry["bytes"]:
                raise ValueError(f"Length mismatch in {name}")
            with pkg.open(name) as stream:
                if hashlib.file_digest(stream, "sha256").hexdigest() != entry["sha256"]:
                    raise ValueError(f"Hash mismatch in {name}")
        print("Release verified", manifest["appVersion"], manifest["contentRevision"], len(names), "files")


if __name__ == "__main__":
    args = argparse.ArgumentParser(description=__doc__)
    args.add_argument("archive", type=Path)
    args.add_argument("--public-key", type=Path, required=True)
    parsed = args.parse_args()
    check(parsed.archive, parsed.public_key)
