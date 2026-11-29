#!/usr/bin/env python3
"""Озвучка голосового сайта нейроголосом (MP3).

Берёт все фразы из config.json (приветствие, вопросы, пакеты, ответы, служебные фразы),
озвучивает их голосом ru-RU-SvetlanaNeural через edge-tts и кладёт в папку audio/
вместе с audio/manifest.json. Сайт сам находит файлы: если фраза изменилась, а MP3 ещё нет,
сайт временно говорит голосом браузера.

Запуск (из папки сайта):
    pip install edge-tts
    python scripts/gen_audio.py              # озвучить новые и изменённые фразы
    python scripts/gen_audio.py --force      # переозвучить всё
    python scripts/gen_audio.py --voice ru-RU-DmitryNeural   # мужской голос
"""
from __future__ import annotations

import argparse
import asyncio
import json
import re
import sys
from pathlib import Path

DEFAULT_PHRASES = {
    "notUnderstood": "Не расслышала. Нажмите на микрофон или выберите кнопку.",
    "unknownQuestion": "Не совсем поняла вопрос. Выберите тему кнопкой или оставьте заявку в WhatsApp — ответим на звонке.",
    "qaIntro": "Задайте вопрос голосом или выберите тему.",
}
EMOJI = re.compile("[\U0001F000-\U0001FFFF\u2600-\u27BF\uFE0F\u200D]")


def strip_emoji(s: str) -> str:
    return EMOJI.sub("", s or "").strip()


def fnv1a(text: str) -> str:
    h = 0x811C9DC5
    for b in text.encode("utf-8"):
        h ^= b
        h = (h * 0x01000193) & 0xFFFFFFFF
    return f"{h:08x}"


def package_speech(p: dict) -> str:
    return (p.get("speak") or ("Вам подойдёт: " + strip_emoji(p.get("title", "")) + ". " + (p.get("description") or ""))).strip()


def spoken_texts(cfg: dict) -> list[str]:
    """Те же правила, что spokenTexts() в app.js."""
    out: list[str] = []

    def add(t):
        t = str(t or "").strip()
        if t and t not in out:
            out.append(t)

    phrases = dict(DEFAULT_PHRASES)
    for k, v in (cfg.get("phrases") or {}).items():
        if v:
            phrases[k] = v
    add(cfg.get("greeting"))
    for s in cfg.get("steps") or []:
        add(s.get("speak") or s.get("question"))
    for p in cfg.get("packages") or []:
        add(package_speech(p))
    add(cfg.get("leadText"))
    add(cfg.get("finalText"))
    scripts = cfg.get("scripts")
    if isinstance(scripts, dict):
        scripts = scripts.get("items") or []
    for f in (scripts or cfg.get("faq") or []):
        add(f.get("a"))
    add(phrases.get("notUnderstood"))
    add(phrases.get("unknownQuestion"))
    add(phrases.get("qaIntro"))
    return out


async def synth(text: str, dest: Path, voice: str, rate: str) -> None:
    """Сервис иногда не отдаёт звук для отдельных фраз — пробуем соседние скорости."""
    import edge_tts  # noqa: WPS433

    rates = [rate, "-4%", "-6%", "-3%", "-7%", "+0%"]
    last = None
    for r in rates:
        try:
            await edge_tts.Communicate(text, voice, rate=r).save(str(dest))
            if dest.stat().st_size > 1000:
                return
        except Exception as err:  # сеть / временный сбой
            last = err
        await asyncio.sleep(0.8)
    if dest.exists():
        dest.unlink()
    raise RuntimeError(f"не удалось озвучить: {text[:60]} ({last})")


async def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--root", default=str(Path(__file__).resolve().parents[1]), help="папка сайта (по умолчанию — рядом со scripts/)")
    ap.add_argument("--config", action="append", help="config.json (можно несколько); по умолчанию <root>/config.json")
    ap.add_argument("--texts", help="JSON-список готовых фраз вместо config.json")
    ap.add_argument("--voice", default="ru-RU-SvetlanaNeural")
    ap.add_argument("--rate", default="-5%")
    ap.add_argument("--force", action="store_true")
    a = ap.parse_args()

    try:
        import edge_tts  # noqa: F401
    except ImportError:
        print("Установите edge-tts:  pip install edge-tts", file=sys.stderr)
        return 1

    root = Path(a.root)
    audio = root / "audio"
    audio.mkdir(parents=True, exist_ok=True)
    texts: list[str] = []
    if a.texts:
        texts = json.loads(Path(a.texts).read_text(encoding="utf-8"))
    else:
        for c in a.config or [str(root / "config.json")]:
            for t in spoken_texts(json.loads(Path(c).read_text(encoding="utf-8"))):
                if t not in texts:
                    texts.append(t)

    man_path = audio / "manifest.json"
    manifest = json.loads(man_path.read_text(encoding="utf-8")) if man_path.exists() else {}
    done = 0
    for i, t in enumerate(texts, 1):
        h = fnv1a(t)
        rel = f"audio/{h}.mp3"
        dest = root / rel
        if not a.force and dest.exists() and manifest.get(h, {}).get("t") == t:
            continue
        print(f"[{i}/{len(texts)}] {t[:70]}")
        try:
            await synth(t, dest, a.voice, a.rate)
        except RuntimeError as err:
            print("  ⚠️", err, "— сайт скажет эту фразу голосом браузера", file=sys.stderr)
            continue
        manifest[h] = {"f": rel, "t": t}
        done += 1
        man_path.write_text(json.dumps(manifest, ensure_ascii=False, indent=1), encoding="utf-8")
    man_path.write_text(json.dumps(manifest, ensure_ascii=False, indent=1), encoding="utf-8")
    print(f"Готово: озвучено {done}, всего фраз {len(texts)}. Загрузите папку audio/ на хостинг вместе с сайтом.")
    return 0


if __name__ == "__main__":
    sys.exit(asyncio.run(main()))
