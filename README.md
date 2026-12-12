# NutriCompass — Group-12 (Interdisciplinary Design Project)

A **Software-only** hybrid decision-support platform that evaluates packaged foods in Türkiye within seconds via barcode scanning or OCR-based ingredient photography.

## Architecture
- **Client UI (`client/index.html`)**: Mobile-friendly PWA with live camera barcode scanning (`html5-qrcode`), Turkish ingredient OCR upload, and WCAG 2.1 AA `'Confirmed'` vs. `'Estimated (± uncertainty)'` result cards with clickable DOI citations.
- **Localized TR Product DB (`data/local_tr_products.json` + Open Food Facts Live API)**: Instant barcode lookup on curated Turkish SKUs with automatic live fallback to `tr.openfoodfacts.org`.
- **MBG Toxicology Rule Engine (`backend/app/rule_engine.py`, `data/mbg_additives_kb.json`)**: Deterministic risk scoring ($R_{\text{det}} = \min(100, \sum w_i s_i c_i)$) anchored to EFSA, IARC, and Turkish Food Codex (TGK) Evidence Tiers 1–3.
- **CV Pre-Processing & Turkish OCR (`backend/app/ocr_pipeline.py`)**: RAM-only OpenCV CLAHE illumination normalization + PP-OCRv4 Mobile ONNX (`rapidocr-onnxruntime`) + RapidFuzz Levenshtein normalizer ($\tau \ge 0.82$). Zero bytes of photos are stored on disk (KVKK compliant).
- **Split Conformal ML Fallback (`backend/app/conformal_ml.py`)**: Gradient-boosted regressor wrapped in distribution-free Split Conformal Prediction ($\alpha = 0.10$, 90% coverage guarantee) for uncataloged products.

## Quick Start
```bash
pip install -r backend/requirements.txt
uvicorn backend.app.main:app --host 0.0.0.0 --port 8000
```
Open `http://localhost:8000` in your browser (or `/docs` for Swagger API).

## Run Verification Tests
```bash
pytest tests/test_api.py -v
```
