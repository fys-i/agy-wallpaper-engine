"""Build the public source and runtime ZIPs from an explicit list of reviewed files."""
from __future__ import annotations

import argparse
import hashlib
import io
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import tempfile
import unicodedata
import urllib.parse
import zipfile

ROOT = Path(__file__).resolve().parents[1]
NAME = "agy-wallpaper-engine"
START = "assets/agy-start.webp"
BASE = "assets/agy-start-base.webp"
FIXED_TIME = (1980, 1, 1, 0, 0, 0)
SHARED = frozenset("""
README.md PRIVACY.md CHANGELOG.md LICENSE plugin.json package.json
assets/agy-start-base.webp assets/logo.svg assets/seaside.webp
lib/desktop.mjs lib/library.mjs lib/media.mjs lib/native-frame.mjs
lib/options.mjs lib/poster.mjs lib/service.mjs lib/ui-source.mjs
sidecars/wallpaper/main.mjs sidecars/wallpaper/sidecar.json
themes/agy-start-dark.json themes/agy-start-light.json
ui/engine.js ui/icons.js ui/integration.js ui/mount.js
ui/panel.css ui/panel.js ui/scene.js ui/wallpaper.css
vendor/NOTICE.md vendor/webwallgl/LICENSE vendor/webwallgl/webwallgl.agy.js
""".split())
SOURCE = SHARED | frozenset("""
.gitattributes .gitignore tests/library.test.mjs tools/package.py
tools/prepare-renderer.mjs vendor/webwallgl/webwallgl.global.min.js
""".split())

# Only the reviewed artwork and original upstream notice may pass. Updating
# these hashes requires an intentional review of the new assets and license.
PINNED = {
    BASE: "ae6096434c54c988a79d0164af1d484968cd8663f449dc270dc253920cdde02c",
    "assets/seaside.webp": "7d3e2e133c12844d19203f182e2f8de623ea872386b4aab84b2bfd3d5b442f20",
    "assets/logo.svg": "b7af8bc6978b44e1b8b6ec4363a5c52ee008be64746e7de3483dccab170b178f",
    "vendor/webwallgl/LICENSE": "e533bc5f64ddd3e2f740cc18c4e9fc5224d1531d6554551435982730cbf00d07",
    "vendor/webwallgl/webwallgl.global.min.js": "9b963ef6d0bc8e53d6335c9f651cd4194d415bc50ddc64a22b62b320851284bf",
}
REVIEW = [
    ("email", r"[\w.%+-]{1,120}@[\w.-]{1,120}\.[a-z]{2,32}\b"),
    ("profile path", r"(?:\b[a-z]:[\\/]+(?:users|documents and settings)[\\/]+|/(?:home|users)/)[^/\\\s]+"),
    ("file address", r"\bfile:/{3,}\S"),
    ("remote credentials", r"(?:https?|ssh)://[^/\s@]+@"),
    ("key material", r"-{3,}BEGIN [A-Z0-9 ]*PRIVATE KEY"),
    ("credential", r"\b(?:gh[pousr]_|github_pat_|sk-(?:proj-)?|glpat-|xox[baprs]-|AKIA)[a-z0-9_-]{14,}"),
    ("stored access", r"\b(?:access_token|refresh_token|api_key|client_secret|password)\s*[:=]\s*['\"][^\s'\"]{8,}"),
    ("personal data URI", r"data:(?:image|video|audio)/[^;,]+;base64,[a-z0-9+/]{100,}"),
    ("source map", r"\bsourceMappingURL\s*="),
]
RULES = [(tag, re.compile(pattern, re.IGNORECASE)) for tag, pattern in REVIEW]


def require(ok, message):
    if not ok:
        raise ValueError(message)


def digest(data):
    return hashlib.sha256(data).hexdigest()


def checked_source(name):
    path = ROOT / name
    require(path.is_file() and not path.is_symlink() and path.resolve() == path,
            f"Missing or redirected release file: {name}")
    require(path.stat().st_size <= 4 * 1024 * 1024, f"Unexpected size: {name}")
    raw = path.read_bytes()
    if not name.endswith(".webp"):
        raw = raw.decode("utf-8").replace("\r\n", "\n").encode("utf-8")
    if name in PINNED:
        require(digest(raw) == PINNED[name], f"Review fixed asset: {name}")
        return raw
    text = urllib.parse.unquote(unicodedata.normalize("NFKC", raw.decode("utf-8")))
    require("\0" not in text, f"Unexpected binary file: {name}")
    for tag, rule in RULES:
        require(not rule.search(text), f"Review {tag} in {name}")
    return raw


def collect():
    files = {name: checked_source(name) for name in sorted(SOURCE)}
    rows = files[".gitignore"].decode().splitlines()
    declared = {r[2:] for r in rows if r.startswith("!/") and not r.endswith("/")}
    require("*" in rows and declared == SOURCE, "Review the repository allowlist")
    config, plugin = (json.loads(files[n]) for n in ("package.json", "plugin.json"))
    version = plugin["version"]
    require(plugin["name"] == config["name"] == NAME and config["version"] == version and
            re.fullmatch(r"\d+\.\d+\.\d+", version), "Manifest mismatch")
    for mode in ("dark", "light"):
        theme = json.loads(files[f"themes/agy-start-{mode}.json"])
        require(theme["mode"] == mode and theme["id"] == "agy-start-" + mode, "Wrong preset")
        require(set(theme["wallpapers"]) == {"home", "chat"} and
                all(w["src"] == START and 0 < w["opacity"] <= 1 for w in theme["wallpapers"].values()),
                "Preset must use the packaged neutral image")
    node = shutil.which("node")
    require(node, "Node.js 22.13+ is required")
    subprocess.run([node, "tools/prepare-renderer.mjs", "--check-renderer"], cwd=ROOT, check=True)
    runtime = {name: files[name] for name in SHARED}
    config.pop("scripts", None)
    runtime["package.json"] = (json.dumps(config, indent=2) + "\n").encode()
    # Never read the user's mutable startup frame, even if it exists here.
    runtime[START] = files[BASE]
    return version, files, runtime


def archive(files):
    payload = io.BytesIO()
    with zipfile.ZipFile(payload, "w", allowZip64=False) as z:
        for name in sorted(files):
            info = zipfile.ZipInfo(NAME + "/" + name, FIXED_TIME)
            info.create_system = 3
            info.external_attr = 0o100644 << 16
            z.writestr(info, files[name], compress_type=zipfile.ZIP_DEFLATED, compresslevel=9)
    with zipfile.ZipFile(payload) as z:
        require(not z.comment and not z.testzip() and
                z.namelist() == [NAME + "/" + n for n in sorted(files)], "Archive verification failed")
        for entry in z.infolist():
            require(not entry.extra and not entry.comment and entry.date_time == FIXED_TIME and
                    z.read(entry) == files[entry.filename.split("/", 1)[1]], "Entry mismatch")
    return payload.getvalue()


def write_file(path, data):
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as temp:
        temp.write(data)
    try:
        os.replace(temp.name, path)
    finally:
        Path(temp.name).unlink(missing_ok=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true", help="validate in memory without writing archives")
    args = parser.parse_args()
    version, files, runtime = collect()
    prefix = f"{NAME}-{version}"
    packages = {
        prefix + ".zip": archive(runtime),
        prefix + "-source.zip": archive(files),
    }
    sums = "".join(f"{digest(b)}  {name}\n" for name, b in packages.items())
    if not args.check:
        folder = ROOT / "dist"
        folder.mkdir(exist_ok=True)
        require(folder.resolve() == folder and not folder.is_symlink(), "Redirected output directory")
        for name, data in packages.items():
            write_file(folder / name, data)
        write_file(folder / "SHA256SUMS.txt", sums.encode("ascii"))
    print(f"Verified {len(files)} source files and {len(runtime)} runtime files.")
    print(sums, end="")


if __name__ == "__main__":
    main()
