import io
import cv2
import numpy as np
from fastapi.testclient import TestClient
from backend.app.main import app

client = TestClient(app)

def test_health_and_conformal_calibration():
    r = client.get("/api/v1/health")
    assert r.status_code == 200
    d = r.json()
    assert d["status"] == "ok"
    assert d["additives_loaded"] >= 25
    assert d["conformal_empirical_coverage"] >= 0.88

def test_confirmed_barcode_lookup_high_risk():
    # Namet Sucuk (E250, E450, E621, E300)
    r = client.post("/api/v1/scan/barcode", json={"ean": "8690504012345"})
    assert r.status_code == 200
    d = r.json()
    assert d["status"] == "confirmed"
    assert d["risk_class"] in ("Moderate", "High")
    assert d["latency_ms"] < 1000.0
    codes = {a["code"] for a in d["additives"]}
    assert "E250" in codes
    assert all(a["doi"] for a in d["additives"])
    assert "tıbbi tavsiye" in d["disclaimer_tr"].lower()

def test_confirmed_barcode_lookup_low_risk():
    # Pınar Süzme Yoğurt (no risky additives)
    r = client.post("/api/v1/scan/barcode", json={"ean": "8690565001014"})
    assert r.status_code == 200
    d = r.json()
    assert d["status"] == "confirmed"
    assert d["risk_class"] == "Low"
    assert d["risk_score"] == 0.0

def test_ocr_fuzzy_matching_and_conformal_ml():
    # Simulate noisy OCR text with typos ('sodyum benz0at', 'E25O')
    r = client.post("/api/v1/analyze/text", json={
        "ingredients_text": "Dana eti, tuz, sodyum benz0at, E25O, monosodyum glutamat",
        "category": "processed_meat",
        "simulate_missing_db": True
    })
    assert r.status_code == 200
    d = r.json()
    assert d["status"] == "estimated"
    assert "uncertainty_margin" in d
    assert len(d["interval_90"]) == 2
    codes = {a["code"] for a in d["additives"]}
    assert "E250" in codes
    assert "E211" in codes

def test_scan_label_image_end_to_end():
    # Create a clean synthetic Turkish food label JPEG in RAM and upload to /api/v1/scan/label
    img = np.full((260, 720, 3), 255, dtype=np.uint8)
    cv2.putText(img, "ICINDEKILER: Su, seker, E150d,", (20, 90), cv2.FONT_HERSHEY_SIMPLEX, 0.9, (0, 0, 0), 2)
    cv2.putText(img, "E338 fosforik asit, E211 sodyum benzoat", (20, 160), cv2.FONT_HERSHEY_SIMPLEX, 0.9, (0, 0, 0), 2)
    ok, buf = cv2.imencode(".jpg", img)
    assert ok
    r = client.post(
        "/api/v1/scan/label",
        files={"file": ("label.jpg", io.BytesIO(buf.tobytes()), "image/jpeg")},
        data={"category": "beverages", "product_name": "Test Soda"}
    )
    assert r.status_code == 200
    d = r.json()
    assert d["status"] == "estimated"
    assert d["latency_ms"] < 10000.0
    assert "uncertainty_margin" in d
    assert len(d["additives"]) >= 2
    assert "tıbbi tavsiye" in d["disclaimer_tr"].lower()
