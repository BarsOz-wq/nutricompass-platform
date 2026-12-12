import io
import time
from typing import Dict, Tuple
import cv2
import numpy as np
from rapidocr_onnxruntime import RapidOCR

class TurkishOCRPipeline:
    """
    RAM-only Computer Vision Pre-Processing (OpenCV CLAHE) + PP-OCRv4 Mobile ONNX Runtime.
    Zero bytes of user photographs are written to disk (KVKK / REQ-8 compliant).
    """
    def __init__(self):
        self.ocr = RapidOCR(use_cls=False)
        # Warm up both det and rec ONNX Runtime sessions once at startup
        dummy = np.full((80, 220, 3), 255, dtype=np.uint8)
        cv2.putText(dummy, "E250", (20, 55), cv2.FONT_HERSHEY_SIMPLEX, 1.2, (0, 0, 0), 2)
        self.ocr(dummy)

    def assess_quality(self, img_bgr: np.ndarray) -> Dict:
        gray = cv2.cvtColor(img_bgr, cv2.COLOR_BGR2GRAY)
        lap_var = float(cv2.Laplacian(gray, cv2.CV_64F).var())
        clipped_pct = float(np.mean(gray >= 250) * 100.0)
        return {
            "blur_score": round(lap_var, 1),
            "glare_clipped_pct": round(clipped_pct, 2),
            "blur_warning": lap_var < 60.0,
            "glare_warning": clipped_pct > 18.0,
        }

    def preprocess(self, img_bgr: np.ndarray) -> np.ndarray:
        """Downscale to max 1080p and apply CLAHE luminance normalization to suppress specular glare."""
        h, w = img_bgr.shape[:2]
        max_dim = 1280
        if max(h, w) > max_dim:
            scale = max_dim / float(max(h, w))
            img_bgr = cv2.resize(img_bgr, (int(w * scale), int(h * scale)), interpolation=cv2.INTER_AREA)

        lab = cv2.cvtColor(img_bgr, cv2.COLOR_BGR2LAB)
        l_ch, a_ch, b_ch = cv2.split(lab)
        clahe = cv2.createCLAHE(clipLimit=2.2, tileGridSize=(8, 8))
        l_eq = clahe.apply(l_ch)
        merged = cv2.merge((l_eq, a_ch, b_ch))
        return cv2.cvtColor(merged, cv2.COLOR_LAB2BGR)

    def extract_text_from_bytes(self, image_bytes: bytes) -> Tuple[str, float, Dict, float]:
        """
        Decodes image purely in RAM, runs CLAHE + PP-OCRv4 ONNX, and immediately drops buffer.
        Returns (extracted_text, avg_confidence, quality_metrics, elapsed_ms).
        """
        t0 = time.perf_counter()
        arr = np.frombuffer(image_bytes, dtype=np.uint8)
        img_bgr = cv2.imdecode(arr, cv2.IMREAD_COLOR)
        if img_bgr is None:
            raise ValueError("Invalid image file; could not decode JPEG/PNG.")

        quality = self.assess_quality(img_bgr)
        enhanced = self.preprocess(img_bgr)
        result, _ = self.ocr(enhanced)

        lines = []
        confs = []
        if result:
            for item in result:
                # RapidOCR returns [box, text, score]
                text_str = str(item[1]).strip()
                score_val = float(item[2])
                if text_str:
                    lines.append(text_str)
                    confs.append(score_val)

        full_text = " ".join(lines)
        avg_conf = round(float(np.mean(confs)), 3) if confs else 0.0
        elapsed_ms = round((time.perf_counter() - t0) * 1000.0, 1)

        # Explicitly drop image arrays from RAM
        del arr, img_bgr, enhanced
        return full_text, avg_conf, quality, elapsed_ms
