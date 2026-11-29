#!/usr/bin/env python3
"""Синтез нейросетевых MP3 для всех фиксированных фраз.

Голос по умолчанию: ru-RU-SvetlanaNeural (edge-tts), темп -5%.
ru-RU-DariyaNeural в текущем каталоге edge-tts недоступен (NoAudioReceived).

Примеры:
  python3 scripts/gen_audio.py
  python3 scripts/gen_audio.py --force
  python3 scripts/gen_audio.py --voice ru-RU-SvetlanaNeural --rate -5%

Требуется: pip install edge-tts, ffmpeg (опционально, для перекодирования).
"""
from __future__ import annotations

import argparse
import asyncio
import hashlib
import json
import shutil
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SCENARIOS = ROOT / "scenarios"
CONFIGS = ROOT / "configs"
AUDIO = ROOT / "audio"
MANIFEST = AUDIO / "manifest.json"
CACHE = AUDIO / ".cache.json"

DEFAULT_VOICE = "ru-RU-SvetlanaNeural"
DEFAULT_RATE = "-5%"
BITRATE = "48k"

COMMON = {
    "not_understood": "Не расслышала. Выберите кнопку или повторите, пожалуйста.",
    "lead_accepted": "Заявка принята. Мы свяжемся с вами.",
    "lead_prompt": "С вами свяжутся. Оставьте номер WhatsApp — откроется чат, останется только нажать Отправить.",
    "whatsapp_open": "Открываю WhatsApp. Осталось нажать Отправить.",
}


def sha(voice: str, rate: str, text: str) -> str:
    return hashlib.sha256(f"{voice}|{rate}|{text}".encode("utf-8")).hexdigest()[:16]


def collect_jobs(voice: str, rate: str) -> list[dict]:
    jobs: list[dict] = []
    for key, text in COMMON.items():
        rel = f"audio/common/{key}.mp3"
        jobs.append({
            "key": f"common/{key}",
            "text": text,
            "file": rel,
            "dest": ROOT / rel,
            "digest": sha(voice, rate, text),
        })

    paths = []
    if (ROOT / "config.json").exists():
        paths.append(ROOT / "config.json")
    if CONFIGS.exists():
        paths.extend(sorted(CONFIGS.glob("*.json")))
    if SCENARIOS.exists():
        paths.extend(sorted(SCENARIOS.glob("*.json")))

    for path in paths:
        data = json.loads(path.read_text(encoding="utf-8"))
        preset = data.get("id") or path.stem
        greeting = data.get("greeting") or {}
        gtext = (greeting.get("text") or "").strip()
        if gtext:
            rel = f"audio/{preset}/greeting.mp3"
            jobs.append({
                "key": f"{preset}/greeting",
                "text": gtext,
                "file": rel,
                "dest": ROOT / rel,
                "digest": sha(voice, rate, gtext),
                "scenario": str(path.relative_to(ROOT)),
                "field": "greeting",
            })
        lead = data.get("lead") or {}
        ltext = (lead.get("speak") or "").strip()
        if ltext:
            rel = f"audio/{preset}/lead.mp3"
            jobs.append({
                "key": f"{preset}/lead",
                "text": ltext,
                "file": rel,
                "dest": ROOT / rel,
                "digest": sha(voice, rate, ltext),
                "scenario": str(path.relative_to(ROOT)),
                "field": "lead",
            })
        for node_id, node in (data.get("nodes") or {}).items():
            text = (node.get("speak") or node.get("question") or node.get("title") or "").strip()
            if not text:
                continue
            rel = f"audio/{preset}/{node_id}.mp3"
            jobs.append({
                "key": f"{preset}/{node_id}",
                "text": text,
                "file": rel,
                "dest": ROOT / rel,
                "digest": sha(voice, rate, text),
                "scenario": str(path.relative_to(ROOT)),
                "node": node_id,
            })
        for pkg_id, pkg in (data.get("packages") or {}).items():
            text = (pkg.get("speak") or pkg.get("title") or "").strip()
            if not text:
                continue
            rel = f"audio/{preset}/{pkg_id}.mp3"
            jobs.append({
                "key": f"{preset}/{pkg_id}",
                "text": text,
                "file": rel,
                "dest": ROOT / rel,
                "digest": sha(voice, rate, text),
                "scenario": str(path.relative_to(ROOT)),
                "package": pkg_id,
            })
        scripts = data.get("scripts") or {}
        bridge = scripts.get("bridge") or {}
        btext = (bridge.get("speak") or "").strip()
        if btext:
            rel = f"audio/{preset}/script_bridge.mp3"
            jobs.append({
                "key": f"{preset}/script_bridge",
                "text": btext,
                "file": rel,
                "dest": ROOT / rel,
                "digest": sha(voice, rate, btext),
                "scenario": str(path.relative_to(ROOT)),
                "field": "script_bridge",
            })
        for item in scripts.get("items") or []:
            text = (item.get("speak") or item.get("answer") or "").strip()
            if not text or not item.get("id"):
                continue
            rel = f"audio/{preset}/script_{item['id']}.mp3"
            jobs.append({
                "key": f"{preset}/script_{item['id']}",
                "text": text,
                "file": rel,
                "dest": ROOT / rel,
                "digest": sha(voice, rate, text),
                "scenario": str(path.relative_to(ROOT)),
                "script": item["id"],
            })
    return jobs


def transcode_if_needed(src: Path, dest: Path) -> None:
    """Keep files small: mono 24 kHz 48 kbps MP3. edge-tts already often matches this."""
    if not shutil.which("ffmpeg"):
        src.replace(dest)
        return
    probe = subprocess.run(
        ["ffprobe", "-v", "error", "-select_streams", "a:0",
         "-show_entries", "stream=channels,sample_rate,bit_rate",
         "-of", "json", str(src)],
        capture_output=True, text=True,
    )
    need = True
    if probe.returncode == 0:
        try:
            streams = json.loads(probe.stdout).get("streams") or []
            st = streams[0] if streams else {}
            br = int(st.get("bit_rate") or 0)
            ch = int(st.get("channels") or 0)
            sr = int(st.get("sample_rate") or 0)
            if ch == 1 and sr <= 24000 and 0 < br <= 56000:
                need = False
        except Exception:
            need = True
    if not need:
        src.replace(dest)
        return
    tmp = dest.with_suffix(".ff.mp3")
    r = subprocess.run(
        ["ffmpeg", "-y", "-i", str(src), "-ac", "1", "-ar", "24000",
         "-b:a", BITRATE, "-vn", str(tmp)],
        capture_output=True, text=True,
    )
    src.unlink(missing_ok=True)
    if r.returncode != 0:
        raise RuntimeError(r.stderr[-400:] or "ffmpeg failed")
    tmp.replace(dest)


async def synth_one(job: dict, voice: str, rate: str, sem: asyncio.Semaphore, retries: int = 4) -> None:
    import edge_tts

    dest: Path = job["dest"]
    tmp = dest.with_suffix(".tmp.mp3")
    last_err: Exception | None = None
    for attempt in range(1, retries + 1):
        async with sem:
            try:
                dest.parent.mkdir(parents=True, exist_ok=True)
                communicate = edge_tts.Communicate(job["text"], voice, rate=rate)
                await communicate.save(str(tmp))
                if tmp.stat().st_size < 400:
                    raise RuntimeError("empty or tiny audio file")
                transcode_if_needed(tmp, dest)
                print(f"  OK  {job['key']}  ({dest.stat().st_size} b)")
                return
            except Exception as e:
                last_err = e
                tmp.unlink(missing_ok=True)
                print(f"  TRY {job['key']} attempt {attempt}: {type(e).__name__}: {e}")
                await asyncio.sleep(1.2 * attempt)
    raise RuntimeError(f"failed {job['key']}: {last_err}")


def patch_scenarios(jobs: list[dict]) -> None:
    by_file: dict[str, list[dict]] = {}
    for job in jobs:
        if not job.get("scenario"):
            continue
        by_file.setdefault(job["scenario"], []).append(job)
    for rel, items in by_file.items():
        path = ROOT / rel
        data = json.loads(path.read_text(encoding="utf-8"))
        for job in items:
            if job.get("field") == "greeting":
                data.setdefault("greeting", {})["audio"] = job["file"]
            elif job.get("field") == "lead":
                data.setdefault("lead", {})["audio"] = job["file"]
            elif job.get("package"):
                data["packages"][job["package"]]["audio"] = job["file"]
            elif job.get("field") == "script_bridge":
                data.setdefault("scripts", {}).setdefault("bridge", {})["audio"] = job["file"]
            elif job.get("script"):
                for item in (data.get("scripts") or {}).get("items") or []:
                    if item.get("id") == job["script"]:
                        item["audio"] = job["file"]
                        break
            elif job.get("node"):
                data["nodes"][job["node"]]["audio"] = job["file"]
        path.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        print(f"updated {rel}")


def write_manifest(jobs: list[dict], voice: str, rate: str) -> None:
    AUDIO.mkdir(parents=True, exist_ok=True)
    files = {}
    total = 0
    for job in jobs:
        size = job["dest"].stat().st_size if job["dest"].exists() else 0
        total += size
        files[job["key"]] = {
            "text": job["text"],
            "file": job["file"],
            "bytes": size,
            "hash": job["digest"],
        }
    manifest = {
        "voice": voice,
        "rate": rate,
        "note": "Предзаписанная нейроозвучка. ru-RU-DariyaNeural в каталоге edge-tts сейчас недоступен.",
        "totalBytes": total,
        "files": files,
    }
    MANIFEST.write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"manifest: {len(files)} files, {total} bytes")


def load_cache() -> dict:
    if CACHE.exists():
        try:
            return json.loads(CACHE.read_text(encoding="utf-8"))
        except json.JSONDecodeError:
            return {}
    return {}


def save_cache(cache: dict) -> None:
    CACHE.write_text(json.dumps(cache, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


async def main() -> int:
    parser = argparse.ArgumentParser(description="Сгенерировать MP3 озвучки сценариев")
    parser.add_argument("--voice", default=DEFAULT_VOICE)
    parser.add_argument("--rate", default=DEFAULT_RATE)
    parser.add_argument("--force", action="store_true", help="перегенерировать все файлы")
    parser.add_argument("--only", default="", help="генерировать только ключи с этим префиксом, например sales или common")
    parser.add_argument("--concurrency", type=int, default=2)
    args = parser.parse_args()

    try:
        import edge_tts  # noqa: F401
    except ImportError:
        print("Установите edge-tts:  pip install edge-tts", file=sys.stderr)
        return 1

    jobs = collect_jobs(args.voice, args.rate)
    if args.only:
        jobs = [j for j in jobs if j["key"].startswith(args.only)]
    cache = load_cache()
    todo = []
    skipped = 0
    for job in jobs:
        if args.force:
            cache.pop(job["key"], None)
        if (
            not args.force
            and job["dest"].exists()
            and job["dest"].stat().st_size > 400
            and cache.get(job["key"]) == job["digest"]
        ):
            skipped += 1
            continue
        todo.append(job)

    print(f"phrases={len(jobs)} generate={len(todo)} skip={skipped} voice={args.voice} rate={args.rate}")
    sem = asyncio.Semaphore(max(1, args.concurrency))
    if todo:
        results = await asyncio.gather(*[synth_one(j, args.voice, args.rate, sem) for j in todo], return_exceptions=True)
        failed = [e for e in results if isinstance(e, Exception)]
        if failed:
            for e in failed:
                print(f"ERROR: {e}", file=sys.stderr)

    succeeded = set()
    if todo:
        for job, res in zip(todo, results):
            if not isinstance(res, Exception) and job["dest"].exists() and job["dest"].stat().st_size > 400:
                succeeded.add(job["key"])
                cache[job["key"]] = job["digest"]
    for job in jobs:
        if job["key"] in succeeded:
            continue
        if job["key"] not in cache and job["dest"].exists() and job["dest"].stat().st_size > 400:
            # unchanged file we skipped: keep existing digest already in cache
            cache[job["key"]] = job["digest"]
    # keep cache entries for other presets even when --only is used
    full_keys = {j["key"] for j in collect_jobs(args.voice, args.rate)}
    cache = {k: v for k, v in cache.items() if k in full_keys}
    save_cache(cache)
    done = [j for j in collect_jobs(args.voice, args.rate) if j["dest"].exists() and j["dest"].stat().st_size > 400]
    patch_scenarios(done)
    write_manifest(collect_jobs(args.voice, args.rate), args.voice, args.rate)
    missing = [j["key"] for j in jobs if not j["dest"].exists() or j["dest"].stat().st_size < 400]
    if missing:
        print("missing:", ", ".join(missing), file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(asyncio.run(main()))
