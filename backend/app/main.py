import json
import time
from pathlib import Path
from typing import Optional
import httpx
from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

from .rule_engine import MBGRuleEngine, DISCLAIMER_TR, DISCLAIMER_EN
from .ocr_pipeline import TurkishOCRPipeline
from .conformal_ml import ConformalMLFallback

BASE_DIR = Path(__file__).resolve().parents[2]
DATA_DIR = BASE_DIR / "data"
CLIENT_DIR = BASE_DIR / "client"

app = FastAPI(
    title="NutriCompass API — Group-12",
    description="Hybrid Evidence-Graded & Uncertainty-Aware Packaged Food Risk Evaluator for Türkiye",
    version="1.0.0",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

# Load local curated TR product DB, MBG Rule Engine, OCR Pipeline, and Split Conformal ML Fallback
with open(DATA_DIR / "local_tr_products.json", "r", encoding="utf-8") as f:
    LOCAL_TR_DB = json.load(f)

rule_engine = MBGRuleEngine()
conformal_ml = ConformalMLFallback(alpha=0.10)
ocr_pipeline: TurkishOCRPipeline = TurkishOCRPipeline()

def get_ocr() -> TurkishOCRPipeline:
    return ocr_pipeline

class BarcodeRequest(BaseModel):
    ean: str
    lang: str = "tr"

class TextAnalyzeRequest(BaseModel):
    ingredients_text: str
    product_name: str = "Manuel / Etiket Metni"
    category: str = "snacks"
    simulate_missing_db: bool = False

@app.get("/api/v1/health")
def health_check():
    return {
        "status": "ok",
        "additives_loaded": len(rule_engine.additives),
        "local_tr_products": len(LOCAL_TR_DB),
        "conformal_q_hat": conformal_ml.q_hat,
        "conformal_empirical_coverage": conformal_ml.empirical_coverage,
    }

@app.get("/api/v1/demo-products")
def list_demo_products():
    return [
        {"ean": k, "product_name": v["product_name"], "brand": v["brand"], "category": v["category"]}
        for k, v in LOCAL_TR_DB.items()
    ]

@app.get("/api/v1/additive/{code}")
def get_additive_details(code: str):
    item = rule_engine.get_additive(code)
    if not item:
        raise HTTPException(status_code=404, detail=f"Additive '{code}' not found in MBG Toxicology KB.")
    return item

@app.post("/api/v1/scan/barcode")
async def scan_barcode(req: BarcodeRequest):
    t0 = time.perf_counter()
    ean = "".join(ch for ch in req.ean if ch.isdigit())
    if len(ean) not in (8, 12, 13, 14):
        raise HTTPException(status_code=400, detail="Geçersiz barkod formatı (EAN-8 veya EAN-13 bekleniyor).")

    # 1. Query local indexed TR database first (< 20 ms)
    if ean in LOCAL_TR_DB:
        prod = LOCAL_TR_DB[ean]
        ev = rule_engine.evaluate(prod["ingredients_tr"])
        latency_ms = round((time.perf_counter() - t0) * 1000.0, 1)
        return {
            "status": "confirmed",
            "status_tr": "ONAYLI (Yerel Türk Veritabanı)",
            "ean": ean,
            "product_name": prod["product_name"],
            "brand": prod["brand"],
            "category": prod["category"],
            "source": prod["source"],
            "ingredients_text": prod["ingredients_tr"],
            "latency_ms": latency_ms,
            **ev,
        }

    # 2. Live fallback to Open Food Facts Turkey / World API
    try:
        async with httpx.AsyncClient(timeout=3.5) as client:
            resp = await client.get(f"https://tr.openfoodfacts.org/api/v2/product/{ean}.json")
            if resp.status_code == 200:
                payload = resp.json()
                if payload.get("status") == 1 and payload.get("product"):
                    p = payload["product"]
                    ing = p.get("ingredients_text_tr") or p.get("ingredients_text") or ""
                    name = p.get("product_name_tr") or p.get("product_name") or f"Ürün ({ean})"
                    brand = p.get("brands") or "Bilinmeyen Marka"
                    if ing.strip():
                        ev = rule_engine.evaluate(ing)
                        latency_ms = round((time.perf_counter() - t0) * 1000.0, 1)
                        return {
                            "status": "confirmed",
                            "status_tr": "ONAYLI (Open Food Facts Canlı API)",
                            "ean": ean,
                            "product_name": name,
                            "brand": brand,
                            "category": "other",
                            "source": "Open Food Facts Live API (tr.openfoodfacts.org)",
                            "ingredients_text": ing,
                            "latency_ms": latency_ms,
                            **ev,
                        }
    except Exception:
        pass

    # 3. Product missing from database -> explicit fallback instruction (REQ-4)
    latency_ms = round((time.perf_counter() - t0) * 1000.0, 1)
    return {
        "status": "missing",
        "status_tr": "VERİTABANINDA BULUNAMADI",
        "ean": ean,
        "message_tr": "Bu barkod yerel veritabanında ve Open Food Facts'te bulunamadı. Lütfen ürünün içindekiler etiketinin fotoğrafını çekerek OCR + Belirsizlik Paylı ML analizini başlatın.",
        "latency_ms": latency_ms,
        "disclaimer_tr": DISCLAIMER_TR,
        "disclaimer_en": DISCLAIMER_EN,
    }

@app.post("/api/v1/scan/label")
async def scan_label(
    file: UploadFile = File(...),
    category: str = Form("snacks"),
    product_name: str = Form("Veritabanında Olmayan Ürün (OCR)"),
):
    t0 = time.perf_counter()
    image_bytes = await file.read()
    if not image_bytes:
        raise HTTPException(status_code=400, detail="Boş fotoğraf yüklendi.")

    try:
        ocr = get_ocr()
        raw_text, avg_conf, quality, ocr_ms = ocr.extract_text_from_bytes(image_bytes)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    finally:
        # Guarantee zero-PII RAM-only purge (REQ-8)
        del image_bytes

    matched_additives, matched_tokens = rule_engine.extract_additives(raw_text)
    ml_pred = conformal_ml.predict_with_uncertainty(category, matched_additives, avg_conf, len(raw_text))
    latency_ms = round((time.perf_counter() - t0) * 1000.0, 1)

    return {
        "status": "estimated",
        "status_tr": "TAHMİNİ (OCR + Conformal ML)",
        "product_name": product_name,
        "category": category,
        "extracted_text": raw_text,
        "ocr_confidence": avg_conf,
        "image_quality": quality,
        "ocr_ms": ocr_ms,
        "latency_ms": latency_ms,
        "additive_count": len(matched_additives),
        "additives": matched_additives,
        "matched_tokens": matched_tokens,
        "disclaimer_tr": DISCLAIMER_TR,
        "disclaimer_en": DISCLAIMER_EN,
        **ml_pred,
    }

@app.post("/api/v1/analyze/text")
def analyze_text(req: TextAnalyzeRequest):
    """Direct Turkish ingredient text evaluation (useful for live demo & automated benchmarks)."""
    t0 = time.perf_counter()
    if req.simulate_missing_db:
        matched_additives, matched_tokens = rule_engine.extract_additives(req.ingredients_text)
        ml_pred = conformal_ml.predict_with_uncertainty(req.category, matched_additives, 0.92, len(req.ingredients_text))
        return {
            "status": "estimated",
            "status_tr": "TAHMİNİ (Conformal ML Fallback)",
            "product_name": req.product_name,
            "category": req.category,
            "ingredients_text": req.ingredients_text,
            "additive_count": len(matched_additives),
            "additives": matched_additives,
            "matched_tokens": matched_tokens,
            "latency_ms": round((time.perf_counter() - t0) * 1000.0, 1),
            "disclaimer_tr": DISCLAIMER_TR,
            "disclaimer_en": DISCLAIMER_EN,
            **ml_pred,
        }
    ev = rule_engine.evaluate(req.ingredients_text)
    return {
        "status": "confirmed",
        "status_tr": "ONAYLI (Deterministik MBG Kural Motoru)",
        "product_name": req.product_name,
        "category": req.category,
        "ingredients_text": req.ingredients_text,
        "latency_ms": round((time.perf_counter() - t0) * 1000.0, 1),
        **ev,
    }

# Serve Mobile-Friendly Web UI
if CLIENT_DIR.exists():
    app.mount("/static", StaticFiles(directory=str(CLIENT_DIR)), name="static")

@app.get("/")
def serve_ui():
    index_path = CLIENT_DIR / "index.html"
    if index_path.exists():
        return FileResponse(str(index_path))
    return {"message": "NutriCompass API is running. Visit /docs for Swagger UI."}
