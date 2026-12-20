#!/usr/bin/env python3
"""把介绍下载页与发布文件上传到腾讯云 COS（dl.davenger.cloud/projennial）。

链路（沿用 AntiMusic 的 COS 分发经验）：
  1. 本机列出待上传清单：[{local, key}, ...]
  2. gh workflow run cos_presign.yml（Haobot/AntiMusic）—— 只有 GitHub Actions
     上的 Secrets 能拿 COS 凭据，为每个对象签发 7200 秒预签名 PUT URL；
     Content-Type / Cache-Control 会被签进 URL，直传时必须原样带上。
  3. gh run download 取回 cos-presign.json。
  4. 本机 curl 直传（国内网络），随后对公有域名 HEAD 校验类型 / 字节数，
     再全量 GET 回读 SHA-256 比对（--no-full-verify 可跳过）。
  5. 打印公网 URL。

为什么不让 Actions 直传：海外 runner → 上海 COS 的跨境上行很慢且会断流
（见 AntiMusic scripts/publish_cos.py 与 VoiceStickPlus Doc/Ref/cos-distribution.md）。
本仓库没有 COS Secrets；签名复用同一个 bucket 的 AntiMusic cos_presign.yml，
可用环境变量 PROJENNIAL_COS_PRESIGN_REPO 覆盖。

用法（仓库根目录）：
  python3 tools/publish_download_page.py --site-only            # 只同步页面与 assets
  python3 tools/publish_download_page.py --assets-dir <目录>    # 页面 + v<版本> 安装包
  python3 tools/publish_download_page.py --plan-only ...        # 只看清单
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import subprocess
import sys
import tempfile
import time
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SITE_DIR = ROOT / "site"

COS_DOMAIN = "https://dl.davenger.cloud"
COS_PREFIX = "projennial"
PRESIGN_REPO = os.environ.get("PROJENNIAL_COS_PRESIGN_REPO", "Haobot/AntiMusic")
PRESIGN_WORKFLOW = "cos_presign.yml"
PRESIGN_ARTIFACT = "cos-presign"
PROXY_VARS = ("HTTPS_PROXY", "HTTP_PROXY", "https_proxy", "http_proxy", "ALL_PROXY", "all_proxy")
UPLOAD_TIMEOUT = "900"


def fail(msg: str) -> None:
    print("ERROR: " + msg, file=sys.stderr)
    raise SystemExit(1)


def load_version() -> str:
    return json.loads((ROOT / "package.json").read_text(encoding="utf-8"))["version"]


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


def asset_names(version: str) -> list[str]:
    """v<version> 下应一起发布的文件（页面「全部文件」表必须与之对应）。"""
    return [
        "Projennial-Setup-{v}.exe".format(v=version),
        "Projennial-{v}-arm64.dmg".format(v=version),
        "Projennial-{v}-arm64.zip".format(v=version),
        "Projennial-{v}-x64.dmg".format(v=version),
        "Projennial-{v}-x64.zip".format(v=version),
        "dsh-projennial-{v}.tgz".format(v=version),
        "Projennial-{v}-source.zip".format(v=version),
    ]


def verify_checksum_manifest(assets_dir: Path) -> None:
    sums = assets_dir / "SHA256SUMS.txt"
    if not sums.is_file():
        fail("missing SHA256SUMS.txt in assets dir: %s" % assets_dir)
    for line in sums.read_text(encoding="utf-8").splitlines():
        if not line.strip():
            continue
        parts = line.split(None, 1)
        if len(parts) != 2:
            fail("bad SHA256SUMS line: %r" % line)
        want, name = parts[0], parts[1].strip()
        f = assets_dir / name
        if not f.is_file():
            fail("SHA256SUMS mentions missing file: %s" % name)
        got = sha256_file(f)
        if got != want:
            fail("SHA-256 mismatch for %s: manifest %s, actual %s" % (name, want, got))


def plan_site() -> list[dict]:
    if not (SITE_DIR / "index.html").is_file():
        fail("missing site/index.html")
    out = []
    for p in sorted(SITE_DIR.rglob("*")):
        if not p.is_file():
            continue
        rel = p.relative_to(SITE_DIR).as_posix()
        if rel == "README.md" or any(part.startswith(".") for part in rel.split("/")):
            continue
        out.append({"local": str(p.resolve()), "key": f"{COS_PREFIX}/{rel}"})
    return out


def plan_release(assets_dir: Path, version: str) -> list[dict]:
    names = asset_names(version)
    missing = [n for n in names if not (assets_dir / n).is_file()]
    if missing:
        fail("assets dir %s missing: %s" % (assets_dir, ", ".join(missing)))
    verify_checksum_manifest(assets_dir)
    out = []
    for name in names:
        out.append({"local": str((assets_dir / name).resolve()), "key": f"{COS_PREFIX}/v{version}/{name}"})
        sha = assets_dir / (name + ".sha256")
        if not sha.is_file():
            fail("missing per-file checksum: %s.sha256" % name)
        out.append({"local": str(sha.resolve()), "key": f"{COS_PREFIX}/v{version}/{name}.sha256"})
    sums = assets_dir / "SHA256SUMS.txt"
    out.append({"local": str(sums.resolve()), "key": f"{COS_PREFIX}/v{version}/SHA256SUMS.txt"})
    return out


def strip_proxy_for_direct() -> dict:
    env = dict(os.environ)
    for k in PROXY_VARS:
        env.pop(k, None)
    return env


def gh(args: list[str], *, check: bool = True) -> subprocess.CompletedProcess:
    proc = subprocess.run(["gh", *args], capture_output=True, text=True)
    if check and proc.returncode != 0:
        fail("gh %s failed:\n%s\n%s" % (" ".join(args[:4]), proc.stdout[-2000:], proc.stderr[-2000:]))
    return proc


def wait_for_run(t0: str, timeout: int = 480) -> int:
    deadline = time.time() + timeout
    run_id = None
    while time.time() < deadline and run_id is None:
        proc = gh(["run", "list", "--repo", PRESIGN_REPO, "--workflow", PRESIGN_WORKFLOW,
                   "--limit", "20", "--json", "databaseId,status,conclusion,createdAt"])
        try:
            rows = json.loads(proc.stdout or "[]")
        except json.JSONDecodeError:
            rows = []
        for row in rows:
            if row.get("createdAt", "") >= t0:
                run_id = int(row["databaseId"])
                break
        if run_id is None:
            time.sleep(3)
    if run_id is None:
        fail("timeout: presign workflow run never appeared (t0=%s)" % t0)

    while time.time() < deadline:
        proc = gh(["run", "view", str(run_id), "--repo", PRESIGN_REPO, "--json", "status,conclusion"])
        info = json.loads(proc.stdout)
        if info.get("status") == "completed":
            if info.get("conclusion") != "success":
                gh(["run", "view", str(run_id), "--repo", PRESIGN_REPO, "--log-failed"], check=False)
                fail("presign run %s concluded %s" % (run_id, info.get("conclusion")))
            print("✓ presign workflow run %s succeeded" % run_id)
            return run_id
        time.sleep(4)
    fail("timeout: presign run %s did not finish" % run_id)
    return -1


def dispatch_presign(plan: list[dict]) -> list[dict]:
    manifest = json.dumps(plan, ensure_ascii=False, separators=(",", ":"))
    t0 = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    proc = gh(["workflow", "run", PRESIGN_WORKFLOW, "--repo", PRESIGN_REPO,
               "-f", "manifest=" + manifest], check=False)
    if proc.returncode != 0:
        # 刚 push workflow 时 GitHub 的可见性偶有滞后，退避重试一次
        print("dispatch retry: " + proc.stderr.strip()[:200], file=sys.stderr)
        time.sleep(8)
        proc = gh(["workflow", "run", PRESIGN_WORKFLOW, "--repo", PRESIGN_REPO,
                   "-f", "manifest=" + manifest])
    run_id = wait_for_run(t0)
    with tempfile.TemporaryDirectory(prefix="projennial-cos-presign-") as td:
        gh(["run", "download", str(run_id), "--repo", PRESIGN_REPO,
            "--name", PRESIGN_ARTIFACT, "--dir", td])
        path = Path(td) / "cos-presign.json"
        if not path.is_file():
            fail("cos-presign.json missing in artifact, got: %s" % list(Path(td).rglob("*")))
        objects = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(objects, list) or len(objects) != len(plan):
        fail("presign artifact count mismatch: %s vs %s" % (len(objects), len(plan)))
    return objects


def put_one(obj: dict, env: dict) -> None:
    local = Path(obj["local"])
    if not local.is_file():
        fail("local file disappeared: %s" % local)
    args = ["curl", "-fsS", "--max-time", UPLOAD_TIMEOUT, "-X", "PUT", "-T", str(local)]
    if obj.get("content_type"):
        args += ["-H", "Content-Type: " + obj["content_type"]]
    if obj.get("cache_control"):
        args += ["-H", "Cache-Control: " + obj["cache_control"]]
    args += [obj["url"]]
    for attempt in range(1, 4):
        proc = subprocess.run(args, capture_output=True, text=True, env=env)
        if proc.returncode == 0:
            print("↑ %s" % obj["key"])
            return
        print("PUT attempt %d/3 failed for %s: %s" % (attempt, obj["key"], proc.stderr.strip()[:200]), file=sys.stderr)
        if attempt < 3:
            time.sleep(4 * attempt)
    fail("PUT exhausted retries: %s" % obj["key"])


def head_one(obj: dict, env: dict) -> None:
    url = f"{COS_DOMAIN}/{obj['key']}"
    proc = subprocess.run(["curl", "-fsSI", "--max-time", "60", url], capture_output=True, text=True, env=env)
    if proc.returncode != 0:
        fail("HEAD failed: %s: %s" % (url, proc.stderr.strip()[:200]))
    head = proc.stdout.lower()
    expect_ct = (obj.get("content_type") or "").lower().split(";")[0]
    if expect_ct and expect_ct not in head:
        fail("content-type mismatch %s: expected %s, got:\n%s" % (obj["key"], expect_ct, proc.stdout))
    want_len = Path(obj["local"]).stat().st_size
    got_len = None
    for line in head.splitlines():
        if line.startswith("content-length:"):
            got_len = int(line.split(":", 1)[1].strip())
            break
    if got_len != want_len:
        fail("content-length mismatch %s: local %s, COS %s" % (obj["key"], want_len, got_len))
    print("✓ HEAD %s (%s bytes)" % (obj["key"], got_len))


def get_sha(url: str, env: dict) -> str:
    with tempfile.NamedTemporaryFile(prefix="projennial-cos-get-", suffix=".part", delete=False) as f:
        tmp = f.name
    try:
        proc = subprocess.run(["curl", "-fsS", "--max-time", UPLOAD_TIMEOUT, "-o", tmp, url],
                              capture_output=True, text=True, env=env)
        if proc.returncode != 0:
            fail("GET failed: %s: %s" % (url, proc.stderr.strip()[:200]))
        return sha256_file(Path(tmp))
    finally:
        try:
            os.unlink(tmp)
        except OSError:
            pass


def main() -> None:
    ap = argparse.ArgumentParser(description="Publish the Projennial download page + release files to Tencent COS.")
    ap.add_argument("--site-only", action="store_true", help="只发布 site/ 页面与 assets")
    ap.add_argument("--assets-dir", type=Path, help="存放 v<version> 安装包、tgz、source zip 与 SHA256SUMS.txt 的目录")
    ap.add_argument("--version", default=None, help="版本号（默认读 package.json）")
    ap.add_argument("--plan-only", action="store_true", help="只打印计划，不触发 workflow、不上传")
    ap.add_argument("--no-full-verify", action="store_true", help="跳过上传后的全量 GET + SHA-256 回读")
    ap.add_argument("--skip-verify", action="store_true", help="跳过全部上传后校验（不推荐）")
    args = ap.parse_args()

    version = args.version or load_version()
    plan = plan_site()
    if not args.site_only:
        if not args.assets_dir:
            fail("--assets-dir is required unless --site-only")
        plan += plan_release(args.assets_dir.resolve(), version)

    print("plan: %d objects (prefix %s/, version %s)" % (len(plan), COS_PREFIX, version))
    for o in plan:
        size = Path(o["local"]).stat().st_size
        print("  %-72s %10d  ← %s" % (o["key"], size, o["local"]))
    if args.plan_only:
        return

    objects = dispatch_presign(plan)
    env = strip_proxy_for_direct()

    for obj in objects:
        put_one(obj, env)
    if args.skip_verify:
        print("skip verify (--skip-verify)")
    else:
        for obj in objects:
            head_one(obj, env)
        if not args.no_full_verify:
            for obj in objects:
                url = f"{COS_DOMAIN}/{obj['key']}"
                got = get_sha(url, env)
                want = sha256_file(Path(obj["local"]))
                if got != want:
                    fail("round-trip SHA-256 mismatch: %s\n  local  %s\n  COS    %s" % (obj["key"], want, got))
            print("✓ round-trip SHA-256 OK for all %d objects" % len(objects))

    print("\npublished:")
    for o in objects:
        print("  %s/%s" % (COS_DOMAIN, o["key"]))


if __name__ == "__main__":
    main()
