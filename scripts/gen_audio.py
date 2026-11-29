#!/usr/bin/env python3
"""Синтез нейросетевых MP3 для всех фиксированных фраз сценариев.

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
AUDIO = ROOT / "audio"
MANIFEST = AUDIO / "manifest.json"
CACHE = AUDIO / ".cache.json"

DEFAULT_VOICE = "ru-RU-SvetlanaNeural"
DEFAULT_RATE = "-5%"
BITRATE = "48k"

COMMON = {
    "not_understood": "Не расслышала. Выберите кнопку или повторите, пожалуйста.",
    "lead_accepted": "Заявка принята. Мы свяжемся с вами.",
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

    for path in sorted(SCENARIOS.glob("*.json")):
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


async def synth_one(job: dict, voice: str, rate: str, sem: asyncio.Semaphore, retries: int = 3) -> None:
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
                await asyncio.sleep(0.8 * attempt)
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
    parser.add_argument("--concurrency", type=int, default=3)
    args = parser.parse_args()

    try:
        import edge_tts  # noqa: F401
    except ImportError:
        print("Установите edge-tts:  pip install edge-tts", file=sys.stderr)
        return 1

    jobs = collect_jobs(args.voice, args.rate)
    cache = {} if args.force else load_cache()
    todo = []
    skipped = 0
    for job in jobs:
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
            return 1

    for job in jobs:
        cache[job["key"]] = job["digest"]
    # drop stale cache keys
    valid = {j["key"] for j in jobs}
    cache = {k: v for k, v in cache.items() if k in valid}
    save_cache(cache)
    patch_scenarios(jobs)
    write_manifest(jobs, args.voice, args.rate)
    return 0


if __name__ == "__main__":
    sys.exit(asyncio.run(main()))
