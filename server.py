"""Maarif Öğrenci Koçu — 9–12. Sınıf MEB Türkiye Yüzyılı Maarif Modeli
iPad (iOS) + iPhone (iOS) + PC Tam Uyumlu Kişisel Çalışma & Yapay Zeka Eğitim Sunucusu.
"""
from __future__ import annotations

import base64
import html as html_lib
import json
import os
import re
import socket
import ssl
import threading
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta
from pathlib import Path
from typing import Any

from flask import Flask, jsonify, request, send_from_directory

BASE_DIR = Path(__file__).resolve().parent
DATA_DIR = BASE_DIR / "data"
WEB_DIR = BASE_DIR / "web"
DATA_DIR.mkdir(parents=True, exist_ok=True)
WEB_DIR.mkdir(parents=True, exist_ok=True)

MEB_PATH = DATA_DIR / "meb_maarif_9_12.json"
BANK_PATH = DATA_DIR / "study_bank_9.json"
STATE_PATH = DATA_DIR / "student_state.json"
AI_CFG_PATH = DATA_DIR / "ai_config.json"

_LOCK = threading.RLock()


def _read_json(path: Path, default: Any) -> Any:
    try:
        if path.exists():
            return json.loads(path.read_text(encoding="utf-8"))
    except Exception:
        pass
    return default


def _write_json_atomic(path: Path, payload: Any) -> None:
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
    os.replace(tmp, path)


def _get_local_ip() -> str:
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.connect(("8.8.8.8", 80))
        ip = s.getsockname()[0]
        s.close()
        return ip
    except Exception:
        return "127.0.0.1"


def _default_student_state() -> dict[str, Any]:
    bank = _read_json(BANK_PATH, {})
    return {
        "profile": {
            "studentName": "Nisa",
            "grade": "9. Sınıf",
            "schoolType": "Anadolu Lisesi",
            "goal": "90+ Yazılı Ortalaması & Güçlü YKS Temeli",
            "level": "orta",
            "dailyGoalMinutes": 90,
            "theme": "modern",
        },
        "weeklySchedule": bank.get("defaultWeeklySchedule") or {},
        "planConfig": {
            "status": "active",  # active | paused
            "goal": "90+ Yazılı Ortalaması",
            "level": "orta",  # baslangic | orta | ileri
            "focusSubjects": [
                "Matematik Dersi",
                "Fizik Dersi",
                "Kimya Dersi",
                "Türk Dili Ve Edebiyatı Dersi",
                "Biyoloji Dersi",
            ],
            "focusUnits": [],
            "availability": {
                "Pazartesi": {"enabled": True, "start": "17:00", "end": "19:30"},
                "Salı": {"enabled": True, "start": "17:00", "end": "19:30"},
                "Çarşamba": {"enabled": True, "start": "17:00", "end": "19:30"},
                "Perşembe": {"enabled": True, "start": "17:00", "end": "19:30"},
                "Cuma": {"enabled": True, "start": "17:00", "end": "19:00"},
                "Cumartesi": {"enabled": True, "start": "10:30", "end": "14:00"},
                "Pazar": {"enabled": True, "start": "11:00", "end": "13:30"},
            },
            "generatedPlan": [],
            "generatedAt": "",
        },
        "progress": {
            "outcomes": {},  # key -> { prep: bool, taught: bool, reinforced: bool }
            "activeUnitBySubject": {},  # dersAdi -> unitIndex
            "dailyPrepDone": {},  # YYYY-MM-DD|dersAdi -> true
            "dailyReinforceDone": {},  # YYYY-MM-DD|dersAdi -> true
        },
        "pomodoro": {
            "sessions": [],  # [{ date, subject, minutes, mode, ts }]
            "totalMinutes": 0,
        },
        "gamification": {
            "xp": 120,
            "streakDays": 1,
            "lastActiveDate": datetime.now().strftime("%Y-%m-%d"),
            "badges": ["hosgeldin"],
        },
        "flashcards": {
            "mastery": {},  # cardKey -> "known" | "review"
        },
        "wrongQuestions": [],  # [{ id, date, subject, theme, note, solution, imageData, resolved }]
        "examHistory": [],  # [{ id, date, subject, score, total, correct, wrong, weakThemes, aiAnalysis }]
        "upcomingExams": [],  # [{ id, subject, dateIso, themes, targetScore }]
        "grades": [],  # [{ id, subject, term, exam1, exam2, perf }]
        "aiHistory": [],  # [{ id, ts, subject, question, hasImage, answer, provider }]
        "messages": [],  # [{ id, from: "veli"|"nisa", text, subject, ts, seenByNisa, seenByVeli }]
        "updatedAt": datetime.now().isoformat(),
    }


def _parse_hhmm(s: str, fallback: int) -> int:
    m = re.match(r"^(\d{1,2}):(\d{2})$", str(s or "").strip())
    if not m:
        return fallback
    return int(m.group(1)) * 60 + int(m.group(2))


def _fmt_hhmm(mins: int) -> str:
    mins = max(0, min(23 * 60 + 59, int(mins)))
    return f"{mins // 60:02d}:{mins % 60:02d}"


def generate_personalized_plan(cfg: dict[str, Any], schedule: dict[str, list[str]]) -> list[dict[str, Any]]:
    days_order = ["Pazartesi", "Salı", "Çarşamba", "Perşembe", "Cuma", "Cumartesi", "Pazar"]
    next_day_map = {
        "Pazar": "Pazartesi",
        "Pazartesi": "Salı",
        "Salı": "Çarşamba",
        "Çarşamba": "Perşembe",
        "Perşembe": "Cuma",
    }
    level = str(cfg.get("level") or "orta").lower()
    focus_subjects = list(cfg.get("focusSubjects") or []) or [
        "Matematik Dersi",
        "Fizik Dersi",
        "Kimya Dersi",
        "Türk Dili Ve Edebiyatı Dersi",
    ]
    focus_units = list(cfg.get("focusUnits") or [])
    avail = cfg.get("availability") or {}

    block_len = 25 if level == "baslangic" else (35 if level == "ileri" else 30)
    break_len = 10
    plan_days: list[dict[str, Any]] = []
    focus_idx = 0

    for day in days_order:
        slot = avail.get(day) or {}
        if not slot.get("enabled", True):
            plan_days.append({"day": day, "enabled": False, "blocks": []})
            continue

        cur = _parse_hhmm(slot.get("start"), 17 * 60)
        end = _parse_hhmm(slot.get("end"), 19 * 60 + 30)
        if end <= cur + 20:
            end = cur + 90

        blocks: list[dict[str, Any]] = []
        today_lessons = list(schedule.get(day) or [])
        tomorrow_day = next_day_map.get(day, "")
        tomorrow_lessons = list(schedule.get(tomorrow_day) or []) if tomorrow_day else []

        # 1) Aynı gün işlenen derslerin pekiştirmesi (hafta içi)
        if today_lessons and cur + block_len <= end:
            sub = today_lessons[0]
            blocks.append({
                "id": f"{day}_r1",
                "start": _fmt_hhmm(cur),
                "end": _fmt_hhmm(cur + block_len),
                "type": "pekistirme",
                "typeLabel": "🌙 Ders Sonrası Pekiştirme",
                "subject": sub,
                "task": f"Bugün işlenen {sub.replace(' Dersi', '')} konusunu tekrar et + 10 pekiştirme sorusu çöz",
                "done": False,
            })
            cur += block_len + break_len

        # 2) Odak hedef ünite / yazılı antrenmanı bloğu
        while cur + block_len <= end and len(blocks) < 4:
            if tomorrow_lessons and cur + 20 + block_len > end:
                break
            sub = focus_subjects[focus_idx % len(focus_subjects)]
            focus_idx += 1
            unit_hint = ""
            if focus_units:
                u_pick = focus_units[(focus_idx - 1) % len(focus_units)]
                unit_hint = f" ({u_pick})"
            is_weekend = day in ("Cumartesi", "Pazar")
            blocks.append({
                "id": f"{day}_f{len(blocks)+1}",
                "start": _fmt_hhmm(cur),
                "end": _fmt_hhmm(cur + block_len),
                "type": "yazili" if is_weekend and len(blocks) == 1 else "odak",
                "typeLabel": "📝 Yazılı Antrenmanı" if is_weekend and len(blocks) == 1 else "🎯 Kişisel Hedef & Soru Çözümü",
                "subject": sub,
                "task": (
                    f"{sub.replace(' Dersi', '')}{unit_hint} — 1 adet ön yazılı provası + yanlış soru analizi"
                    if is_weekend and len(blocks) == 1
                    else f"{sub.replace(' Dersi', '')}{unit_hint} — özet not + beceri temelli test & flashcard"
                ),
                "done": False,
            })
            cur += block_len + break_len

        # 3) Ertesi günkü derslere 15-20 dk Ön Hazırlık
        if tomorrow_lessons and cur + 15 <= end:
            prep_list = ", ".join(s.replace(" Dersi", "") for s in tomorrow_lessons[:3])
            prep_dur = min(20, end - cur)
            blocks.append({
                "id": f"{day}_prep",
                "start": _fmt_hhmm(cur),
                "end": _fmt_hhmm(cur + prep_dur),
                "type": "on_hazirlik",
                "typeLabel": "🌅 Yarınki Derslere Ön Hazırlık",
                "subject": tomorrow_lessons[0],
                "task": f"Yarın ({tomorrow_day}): {prep_list} — temel kavramlara ve giriş özetine göz at",
                "done": False,
            })

        plan_days.append({"day": day, "enabled": True, "blocks": blocks})
    return plan_days


def _call_gemini_vision(api_key: str, prompt: str, image_b64: str = "", mime_type: str = "image/jpeg") -> str:
    url = f"https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key={api_key}"
    parts: list[dict[str, Any]] = [{"text": prompt}]
    if image_b64:
        parts.append({"inline_data": {"mime_type": mime_type, "data": image_b64}})
    body = json.dumps({"contents": [{"parts": parts}]}).encode("utf-8")
    req = urllib.request.Request(url, data=body, headers={"Content-Type": "application/json"}, method="POST")
    ctx = ssl.create_default_context()
    with urllib.request.urlopen(req, timeout=35, context=ctx) as r:
        data = json.loads(r.read().decode("utf-8"))
    cands = data.get("candidates") or []
    if cands:
        p = (cands[0].get("content") or {}).get("parts") or []
        return "\n".join(str(x.get("text") or "") for x in p if x.get("text")).strip()
    return ""


def _call_openai_vision(api_key: str, prompt: str, image_b64: str = "", mime_type: str = "image/jpeg") -> str:
    url = "https://api.openai.com/v1/chat/completions"
    content: list[dict[str, Any]] = [{"type": "text", "text": prompt}]
    if image_b64:
        content.append({"type": "image_url", "image_url": {"url": f"data:{mime_type};base64,{image_b64}"}})
    body = json.dumps({
        "model": "gpt-4o-mini",
        "messages": [{"role": "user", "content": content}],
        "max_tokens": 1100,
    }).encode("utf-8")
    req = urllib.request.Request(
        url,
        data=body,
        headers={"Content-Type": "application/json", "Authorization": f"Bearer {api_key}"},
        method="POST",
    )
    ctx = ssl.create_default_context()
    with urllib.request.urlopen(req, timeout=35, context=ctx) as r:
        data = json.loads(r.read().decode("utf-8"))
    choices = data.get("choices") or []
    if choices:
        return str((choices[0].get("message") or {}).get("content") or "").strip()
    return ""


def _local_smart_solve_structured(subject: str, question: str, has_image: bool, bank: dict[str, Any]) -> dict[str, Any]:
    smeta = (bank.get("subjectsMeta") or {}).get(subject) or {}
    short = smeta.get("short") or subject.replace(" Dersi", "")
    formulas = smeta.get("formulas") or []
    tips = smeta.get("prepTips") or []
    ex_qs = smeta.get("examQuestions") or []
    q_clean = question.strip() or "(Fotoğrafla yüklenen soru)"

    # Pick most relevant example question from bank
    q_low = q_clean.lower()
    picked_ex = None
    for eq in ex_qs:
        blob = f"{eq.get('theme', '')} {eq.get('q', '')}".lower()
        if any(w in blob for w in q_low.split() if len(w) >= 4):
            picked_ex = eq
            break
    if not picked_ex and ex_qs:
        picked_ex = ex_qs[0]

    sol_lines = [
        f"1. Verilenleri Ayır: '{q_clean}' sorusundaki temel değerleri ve isteneni alt alta yaz.",
        f"2. Doğru Kuralı Uygula: {formulas[0] if formulas else 'Temel kavram ve birim ilişkilerini kur.'}",
        "3. İşlemi Adım Adım Tamamla: Ara adımları sadeleştirip sonucu birimiyle birlikte kontrol et.",
    ]
    if has_image:
        sol_lines.append("📸 Not: Fotoğraftaki yazıyı otomatik okuyup birebir çözmesi için 'Veli & iPad' sekmesinden ücretsiz Gemini API anahtarı ekleyebilirsin.")

    shortcuts = list(formulas[:3]) if formulas else [
        "Verilen – İstenen tablosu kurmak çözüm süresini yarıya indirir.",
        "Şıklardan eleme ve uç değer (0, 1) denemesi ile cevabı hızlıca doğrula.",
    ]
    tip_list = list(tips[:3]) if tips else [
        "İşaret (+/-) ve birim dönüşümlerini (m/s, km/s, cm/m) en sonda mutlaka kontrol et.",
        "Soru kökündeki 'değildir / olamaz / kesinlikle' ifadelerinin altını çiz.",
    ]
    example_text = ""
    if picked_ex:
        ans_txt = picked_ex.get("solution") or picked_ex.get("modelAnswer") or ""
        example_text = f"Örnek Soru ({picked_ex.get('theme', short)}):\n{picked_ex.get('q', '')}\n\nÇözüm:\n{ans_txt}"
    else:
        example_text = f"{short} dersinde benzer bir soruyu önce bilinenleri yazıp formülü yerine koyarak 3 adımda çözebilirsin."

    video_query = f"9. sınıf {short} {q_clean[:55] if question.strip() else 'maarif modeli soru çözümü'} konu anlatımı"
    visual_steps = [
        {"step": "1. Oku & Ayır", "desc": "Verilenler ve istenen netleştirilir"},
        {"step": "2. Kural / Formül", "desc": (formulas[0][:52] if formulas else "Uygun Maarif kuralı seçilir")},
        {"step": "3. Kısa Yol & Kontrol", "desc": "İşlem yapılır, birim/işaret doğrulanır"},
    ]
    full_text = (
        f"🎯 Adım Adım Çözüm:\n" + "\n".join(sol_lines) +
        f"\n\n⚡ Kısa Yollar:\n- " + "\n- ".join(shortcuts) +
        f"\n\n💡 İpuçları:\n- " + "\n- ".join(tip_list) +
        f"\n\n📝 Benzer Örnek:\n{example_text}"
    )
    return {
        "solution": "\n".join(sol_lines),
        "shortcuts": shortcuts,
        "tips": tip_list,
        "example": example_text,
        "videoQuery": video_query,
        "visualSteps": visual_steps,
        "answer": full_text,
    }


def _parse_ai_structured_response(raw_text: str, subject: str, question: str, bank: dict[str, Any]) -> dict[str, Any]:
    smeta = (bank.get("subjectsMeta") or {}).get(subject) or {}
    short = smeta.get("short") or subject.replace(" Dersi", "")
    # Try JSON extraction first
    m = re.search(r"\{.*\}", raw_text, re.S)
    if m:
        try:
            obj = json.loads(m.group(0))
            if isinstance(obj, dict) and obj.get("solution"):
                return {
                    "solution": str(obj.get("solution") or "").strip(),
                    "shortcuts": [str(x).strip() for x in (obj.get("shortcuts") or []) if str(x).strip()],
                    "tips": [str(x).strip() for x in (obj.get("tips") or []) if str(x).strip()],
                    "example": str(obj.get("example") or "").strip(),
                    "videoQuery": str(obj.get("videoQuery") or f"9. sınıf {short} {question[:45]} konu anlatımı").strip(),
                    "visualSteps": obj.get("visualSteps") or [
                        {"step": "1. İncele", "desc": "Verilenleri belirle"},
                        {"step": "2. Çöz", "desc": "Adım adım uygula"},
                        {"step": "3. Doğrula", "desc": "Kısa yolla kontrol et"},
                    ],
                    "answer": raw_text,
                }
        except Exception:
            pass
    # Fallback wrap plain AI text cleanly
    base = _local_smart_solve_structured(subject, question, False, bank)
    base["solution"] = raw_text.strip()
    base["answer"] = raw_text.strip()
    return base


app = Flask(__name__)


@app.route("/")
def index() -> Any:
    return send_from_directory(WEB_DIR, "index.html")


@app.route("/veli")
def veli_index() -> Any:
    return send_from_directory(WEB_DIR, "veli.html")


@app.route("/manifest.webmanifest")
def manifest() -> Any:
    return send_from_directory(WEB_DIR, "manifest.webmanifest", mimetype="application/manifest+json")


@app.route("/sw.js")
def sw() -> Any:
    return send_from_directory(WEB_DIR, "sw.js", mimetype="application/javascript")


@app.route("/web/<path:filename>")
def web_assets(filename: str) -> Any:
    return send_from_directory(WEB_DIR, filename)


@app.route("/api/health", methods=["GET"])
def api_health() -> Any:
    return jsonify({"ok": True, "time": datetime.now().isoformat()})


SINIF_ID_MAP = {
    "9. Sınıf": 11,
    "10. Sınıf": 12,
    "11. Sınıf": 13,
    "12. Sınıf": 14,
}


def _clean_meb_html(s: str) -> str:
    s = re.sub(r"<script[^>]*>.*?</script>", " ", s, flags=re.S | re.I)
    s = re.sub(r"<style[^>]*>.*?</style>", " ", s, flags=re.S | re.I)
    s = re.sub(r"<br\s*/?>", "\n", s, flags=re.I)
    s = re.sub(r"</(?:p|li|tr|div|h\d)>", "\n", s, flags=re.I)
    s = re.sub(r"<[^>]+>", " ", s)
    s = html_lib.unescape(s)
    return "\n".join(ln for ln in (re.sub(r"\s+", " ", x).strip() for x in s.splitlines()) if ln)


def _fetch_meb_unit_detail(unit: dict[str, Any]) -> dict[str, Any]:
    url_part = str(unit.get("url") or "").strip()
    uid = unit.get("id")
    if not url_part or not uid:
        return {}
    full_url = f"https://tymm.meb.gov.tr/{url_part}/unite/{uid}"
    ctx = ssl.create_default_context()
    ctx.check_hostname = False
    ctx.verify_mode = ssl.CERT_NONE
    try:
        req = urllib.request.Request(full_url, headers={"User-Agent": "Mozilla/5.0"})
        with urllib.request.urlopen(req, timeout=16, context=ctx) as r:
            page = r.read().decode("utf-8", errors="ignore")
    except Exception:
        return {"sourceUrl": full_url}

    text = _clean_meb_html(page)
    lines = text.splitlines()
    summary = ""
    for idx, ln in enumerate(lines):
        if ln == "Yazdır" and idx + 1 < len(lines):
            cand = lines[idx + 1]
            if len(cand) >= 25 and not cand.startswith(("Ders Saati", "Alan Becerileri")):
                summary = cand[:420]
            break
    outcomes: list[str] = []
    for ln in lines:
        if re.match(r"^[A-ZÇĞİÖŞÜ]{2,5}\.\d{1,2}\.[\dA-Z\.]+\s+.{8,}", ln) and ln not in outcomes:
            outcomes.append(ln[:260])
    concepts: list[str] = []
    mc = re.search(r"Anahtar\s+Kavramlar\s*\n([^\n]{3,350})", text, re.I)
    if mc:
        concepts = [p.strip(" •-,;") for p in re.split(r"[,;•]", mc.group(1)) if 2 <= len(p.strip()) <= 50][:12]
    return {"sourceUrl": full_url, "summary": summary, "outcomes": outcomes[:15], "concepts": concepts}


def sync_grade_from_meb(grade_label: str) -> dict[str, Any]:
    """Fetch latest MEB TYMM subjects, themes, summaries, outcomes & concepts live from tymm.meb.gov.tr."""
    sid = SINIF_ID_MAP.get(grade_label, 11)
    ctx = ssl.create_default_context()
    ctx.check_hostname = False
    ctx.verify_mode = ssl.CERT_NONE

    def _get_json(path: str, params: dict[str, Any]) -> Any:
        url = f"https://tymm.meb.gov.tr{path}?{urllib.parse.urlencode(params)}"
        req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0", "X-Requested-With": "XMLHttpRequest"})
        with urllib.request.urlopen(req, timeout=18, context=ctx) as r:
            return json.loads(r.read().decode("utf-8"))

    dersler_raw = _get_json("/Ders/GetDerslerBySinif", {"sinifId": sid, "kademe": 3, "programListedOnly": "true"})
    dersler_out: list[dict[str, Any]] = []
    detail_tasks: list[dict[str, Any]] = []
    for d in dersler_raw:
        did = d.get("id")
        dname = str(d.get("dersAdi") or "").strip()
        if re.search(r"hazırlık|beden\s*eğitim|görsel\s*sanat|müzik", dname, re.I):
            continue
        uniteler_raw = _get_json("/Unite/GetUnitelerByDersId", {"dersId": did, "sinifId": sid})
        unit_objs = [
            {
                "id": u.get("id"),
                "title": str(u.get("title") or "").strip(),
                "url": str(u.get("url") or "").strip(),
                "duzeyId": u.get("duzeyId"),
                "summary": "",
                "outcomes": [],
                "concepts": [],
                "sourceUrl": f"https://tymm.meb.gov.tr/{u.get('url')}/unite/{u.get('id')}" if u.get("url") and u.get("id") else "",
            }
            for u in uniteler_raw
        ]
        low = dname.lower()
        is_core = (
            "hazırlık" not in low
            and "uygulamaları" not in low
            and "temel matematik" not in low
            and any(k in low for k in ("matematik", "türk dili", "fizik", "kimya", "biyoloji", "tarih", "coğrafya", "felsefe", "inkılap"))
        )
        if is_core:
            detail_tasks.extend(unit_objs)
        dersler_out.append({"dersId": did, "dersAdi": dname, "unitCount": len(unit_objs), "uniteler": unit_objs})

    if detail_tasks:
        with ThreadPoolExecutor(max_workers=10) as ex:
            dets = list(ex.map(_fetch_meb_unit_detail, detail_tasks))
        for uobj, det in zip(detail_tasks, dets):
            uobj.update(det)

    with _LOCK:
        meb = _read_json(MEB_PATH, {"source": "https://tymm.meb.gov.tr", "kademe": "Ortaöğretim (kademe=3)", "grades": {}})
        meb.setdefault("grades", {})[grade_label] = {
            "sinifId": sid,
            "syncedAt": datetime.now().isoformat(),
            "dersler": dersler_out,
        }
        _write_json_atomic(MEB_PATH, meb)
    return {
        "ok": True,
        "grade": grade_label,
        "subjectCount": len(dersler_out),
        "enrichedUnitCount": len(detail_tasks),
        "syncedAt": datetime.now().isoformat(),
        "meb": meb,
    }


@app.route("/api/curriculum", methods=["GET"])
def api_curriculum() -> Any:
    meb = _read_json(MEB_PATH, {})
    bank = _read_json(BANK_PATH, {})
    ip = _get_local_ip()
    port = request.host.split(":")[-1] if ":" in request.host else "18950"
    return jsonify({
        "ok": True,
        "meb": meb,
        "bank": bank,
        "networkUrl": f"http://{ip}:{port}",
    })


@app.route("/api/curriculum/sync-meb", methods=["POST"])
def api_curriculum_sync_meb() -> Any:
    body = request.get_json(silent=True) or {}
    grade = str(body.get("grade") or "9. Sınıf").strip()
    if grade not in SINIF_ID_MAP:
        return jsonify({"ok": False, "error": "Geçersiz sınıf seçimi"}), 400
    try:
        res = sync_grade_from_meb(grade)
        return jsonify(res)
    except Exception as exc:
        return jsonify({"ok": False, "error": f"MEB bağlantısı başarısız: {exc}"}), 502


@app.route("/api/state", methods=["GET"])
def api_get_state() -> Any:
    with _LOCK:
        st = _read_json(STATE_PATH, None)
        if not isinstance(st, dict):
            st = _default_student_state()
            st["planConfig"]["generatedPlan"] = generate_personalized_plan(
                st["planConfig"], st["weeklySchedule"]
            )
            st["planConfig"]["generatedAt"] = datetime.now().isoformat()
            _write_json_atomic(STATE_PATH, st)
        return jsonify({"ok": True, "state": st})


@app.route("/api/state", methods=["POST"])
def api_save_state() -> Any:
    body = request.get_json(silent=True) or {}
    new_state = body.get("state")
    if not isinstance(new_state, dict):
        return jsonify({"ok": False, "error": "Geçersiz veri"}), 400
    with _LOCK:
        # Preserve messages written concurrently from /veli so student state save never overwrites parent messages
        existing = _read_json(STATE_PATH, {})
        if isinstance(existing, dict) and existing.get("messages") and len(existing.get("messages") or []) >= len(new_state.get("messages") or []):
            new_state["messages"] = existing.get("messages")
        new_state["updatedAt"] = datetime.now().isoformat()
        _write_json_atomic(STATE_PATH, new_state)
        return jsonify({"ok": True, "updatedAt": new_state["updatedAt"]})


@app.route("/api/messages", methods=["GET"])
def api_get_messages() -> Any:
    with _LOCK:
        st = _read_json(STATE_PATH, None)
        if not isinstance(st, dict):
            st = _default_student_state()
        msgs = list(st.get("messages") or [])
        return jsonify({"ok": True, "messages": msgs[-50:]})


@app.route("/api/messages/send", methods=["POST"])
def api_send_message() -> Any:
    body = request.get_json(silent=True) or {}
    sender = "veli" if str(body.get("from") or "").strip().lower() == "veli" else "nisa"
    text = str(body.get("text") or "").strip()
    subject = str(body.get("subject") or "").strip()
    if not text:
        return jsonify({"ok": False, "error": "Mesaj boş olamaz"}), 400
    with _LOCK:
        st = _read_json(STATE_PATH, None)
        if not isinstance(st, dict):
            st = _default_student_state()
        msgs = list(st.get("messages") or [])
        msg_obj = {
            "id": f"m_{int(datetime.now().timestamp() * 1000)}",
            "from": sender,
            "text": text[:600],
            "subject": subject[:80],
            "ts": datetime.now().isoformat(),
            "seenByNisa": sender == "nisa",
            "seenByVeli": sender == "veli",
        }
        msgs.append(msg_obj)
        st["messages"] = msgs[-80:]
        st["updatedAt"] = datetime.now().isoformat()
        _write_json_atomic(STATE_PATH, st)
        return jsonify({"ok": True, "message": msg_obj, "messages": st["messages"][-50:]})


@app.route("/api/messages/seen", methods=["POST"])
def api_mark_messages_seen() -> Any:
    body = request.get_json(silent=True) or {}
    who = "veli" if str(body.get("who") or "").strip().lower() == "veli" else "nisa"
    with _LOCK:
        st = _read_json(STATE_PATH, None)
        if not isinstance(st, dict):
            return jsonify({"ok": True, "messages": []})
        msgs = list(st.get("messages") or [])
        for m in msgs:
            if who == "nisa":
                m["seenByNisa"] = True
            else:
                m["seenByVeli"] = True
        st["messages"] = msgs
        _write_json_atomic(STATE_PATH, st)
        return jsonify({"ok": True, "messages": msgs[-50:]})


@app.route("/api/plan/generate", methods=["POST"])
def api_plan_generate() -> Any:
    body = request.get_json(silent=True) or {}
    cfg = body.get("planConfig") or {}
    schedule = body.get("weeklySchedule") or {}
    plan = generate_personalized_plan(cfg, schedule)
    return jsonify({"ok": True, "generatedPlan": plan, "generatedAt": datetime.now().isoformat()})


@app.route("/api/ai/config", methods=["GET", "POST"])
def api_ai_config() -> Any:
    with _LOCK:
        cfg = _read_json(AI_CFG_PATH, {"provider": "gemini", "geminiKey": "", "openaiKey": ""})
        if request.method == "GET":
            return jsonify({
                "ok": True,
                "provider": cfg.get("provider") or "gemini",
                "hasGeminiKey": bool(str(cfg.get("geminiKey") or "").strip()),
                "hasOpenaiKey": bool(str(cfg.get("openaiKey") or "").strip()),
            })
        body = request.get_json(silent=True) or {}
        if "provider" in body:
            cfg["provider"] = str(body.get("provider") or "gemini").strip().lower()
        if "geminiKey" in body and str(body.get("geminiKey") or "").strip():
            cfg["geminiKey"] = str(body["geminiKey"]).strip()
        if "openaiKey" in body and str(body.get("openaiKey") or "").strip():
            cfg["openaiKey"] = str(body["openaiKey"]).strip()
        _write_json_atomic(AI_CFG_PATH, cfg)
        return jsonify({
            "ok": True,
            "provider": cfg["provider"],
            "hasGeminiKey": bool(cfg.get("geminiKey")),
            "hasOpenaiKey": bool(cfg.get("openaiKey")),
        })


@app.route("/api/ai/solve", methods=["POST"])
def api_ai_solve() -> Any:
    body = request.get_json(silent=True) or {}
    subject = str(body.get("subject") or "Matematik Dersi").strip()
    question = str(body.get("question") or "").strip()
    mode = str(body.get("mode") or "solve").strip()  # solve | exam_analysis
    image_data_url = str(body.get("imageData") or "").strip()

    image_b64 = ""
    mime_type = "image/jpeg"
    if image_data_url.startswith("data:") and "," in image_data_url:
        header, b64_part = image_data_url.split(",", 1)
        m = re.match(r"data:([^;]+);base64", header)
        if m:
            mime_type = m.group(1)
        image_b64 = b64_part.strip()

    prompt = (
        f"Sen 9. sınıf Anadolu Lisesi öğrencisi (Nisa) için MEB Türkiye Yüzyılı Maarif Modeli'ne hakim, sabırlı ve anlaşılır bir özel öğretmensin.\n"
        f"Ders: {subject}\n"
        f"{'Öğrenci bir yazılı provası tamamladı, sonuçlarını analiz edip eksik kazanımlarına göre çalışma tavsiyesi ver.' if mode == 'exam_analysis' else 'Aşağıdaki soruyu (ve varsa ekteki fotoğrafı) 9. sınıf öğrencisinin kolayca anlayacağı şekilde çöz.'}\n"
        f"SADECE geçerli bir JSON nesnesi döndür (başka metin ekleme), anahtarlar:\n"
        f'{{"solution": "Adım adım net Türkçe çözüm", "shortcuts": ["Kısa yol 1", "Kısa yol 2"], "tips": ["Sınav ipucu 1", "Dikkat edilecek tuzak"], "example": "Benzer 1 örnek soru ve kısa çözümü", "videoQuery": "YouTube arama sorgusu (9. sınıf ...)", "visualSteps": [{{"step": "1. Adım", "desc": "Kısa özet"}}, {{"step": "2. Adım", "desc": "Kısa özet"}}, {{"step": "3. Sonuç", "desc": "Kısa özet"}}]}}\n\n'
        f"Öğrencinin Sorusu: {question or 'Fotoğraftaki soruyu adım adım çöz.'}"
    )

    with _LOCK:
        cfg = _read_json(AI_CFG_PATH, {"provider": "gemini", "geminiKey": "", "openaiKey": ""})

    provider = str(cfg.get("provider") or "gemini").lower()
    g_key = str(cfg.get("geminiKey") or os.environ.get("GEMINI_API_KEY") or "").strip()
    o_key = str(cfg.get("openaiKey") or os.environ.get("OPENAI_API_KEY") or "").strip()
    bank = _read_json(BANK_PATH, {})

    raw_answer = ""
    used_provider = "Maarif Akıllı Koç"
    try:
        if provider == "openai" and o_key:
            raw_answer = _call_openai_vision(o_key, prompt, image_b64, mime_type)
            used_provider = "OpenAI GPT-4o-mini Vision"
        elif g_key:
            raw_answer = _call_gemini_vision(g_key, prompt, image_b64, mime_type)
            used_provider = "Google Gemini Vision"
        elif o_key:
            raw_answer = _call_openai_vision(o_key, prompt, image_b64, mime_type)
            used_provider = "OpenAI GPT-4o-mini Vision"
    except Exception as exc:
        raw_answer = ""
        used_provider = f"Yerel Koç (AI geçici hata: {str(exc)[:45]})"

    if raw_answer:
        structured = _parse_ai_structured_response(raw_answer, subject, question, bank)
    else:
        structured = _local_smart_solve_structured(subject, question, bool(image_b64), bank)

    return jsonify({"ok": True, "provider": used_provider, **structured})


if __name__ == "__main__":
    import argparse

    ap = argparse.ArgumentParser()
    ap.add_argument("--host", default="0.0.0.0")
    ap.add_argument("--port", type=int, default=int(os.environ.get("PORT", "18950")))
    args = ap.parse_args()
    print(f"Maarif Ogrenci Kocu baslatiliyor: http://{_get_local_ip()}:{args.port}")
    app.run(host=args.host, port=args.port, threaded=True, debug=False)
