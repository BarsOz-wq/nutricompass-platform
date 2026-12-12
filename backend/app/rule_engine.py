import json
import re
from pathlib import Path
from typing import Dict, List, Tuple
from rapidfuzz import fuzz

DATA_DIR = Path(__file__).resolve().parents[2] / "data"
KB_PATH = DATA_DIR / "mbg_additives_kb.json"

DISCLAIMER_TR = "Bilgilendirme amaçlıdır; tıbbi tavsiye, klinik tanı veya alerjen garantisi değildir."
DISCLAIMER_EN = "For informational purposes only; does not constitute medical advice, diagnosis, or an allergen-free guarantee."

def fold_turkish(text: str) -> str:
    """Normalize Turkish characters and common OCR confusions (e.g., E25O -> E250)."""
    t = text.lower().strip()
    replacements = {
        "ğ": "g", "ü": "u", "ş": "s", "ı": "i", "ö": "o", "ç": "c",
        "İ": "i", "Ğ": "g", "Ü": "u", "Ş": "s", "Ö": "o", "Ç": "c"
    }
    for k, v in replacements.items():
        t = t.replace(k, v)
    # Fix common OCR confusion inside E-codes: e.g. e25o -> e250, e17l -> e171
    t = re.sub(r"\be\s*([0-9]{2,3})([oO])\b", r"e\g<1>0", t)
    t = re.sub(r"\be\s*([0-9])([oO])([0-9])\b", r"e\g<1>0\g<3>", t)
    t = re.sub(r"\be\s*([0-9]{2,3})([lI])\b", r"e\g<1>1", t)
    return t

class MBGRuleEngine:
    def __init__(self, kb_path: Path = KB_PATH):
        with open(kb_path, "r", encoding="utf-8") as f:
            self.additives: List[Dict] = json.load(f)
        self.by_code: Dict[str, Dict] = {a["code"].upper(): a for a in self.additives}
        # Precompute folded synonym lookup for RapidFuzz
        self.synonym_map: List[Tuple[str, str]] = []
        for a in self.additives:
            code = a["code"].upper()
            for syn in a["synonyms_tr"]:
                self.synonym_map.append((fold_turkish(syn), code))
            self.synonym_map.append((fold_turkish(a["name_tr"]), code))
            self.synonym_map.append((fold_turkish(a["name_en"]), code))

    def extract_additives(self, raw_ingredients: str, threshold: float = 0.82) -> Tuple[List[Dict], List[Dict]]:
        """
        Parse Turkish/English ingredient declarations and fuzzy-match against TGK/MBG lexicon.
        Returns (matched_additives_full, matched_tokens_debug).
        """
        if not raw_ingredients or not raw_ingredients.strip():
            return [], []

        folded_full = fold_turkish(raw_ingredients)
        found_codes: Dict[str, float] = {}

        # 1. Direct E-code regex extraction (e.g. e250, e 150d, e471)
        for m in re.finditer(r"\be\s*([1-9][0-9]{2}[a-z]?)\b", folded_full):
            candidate_code = f"E{m.group(1)}".upper()
            # Match case-insensitively against KB (e.g. E150D -> E150d)
            for kb_code in self.by_code:
                if kb_code.upper() == candidate_code:
                    found_codes[kb_code] = 1.0

        # 2. Split by commas, parentheses, semicolons, colons, newlines for RapidFuzz matching
        tokens = [t.strip() for t in re.split(r"[,;()\[\]:/\n]+", folded_full) if len(t.strip()) >= 3]
        for tok in tokens:
            for syn_folded, code in self.synonym_map:
                if len(syn_folded) < 4:
                    continue
                # Fast exact substring match for multi-word chemical names
                if syn_folded in tok:
                    found_codes[code] = max(found_codes.get(code, 0.0), 0.98)
                    continue
                # Normalized Levenshtein similarity via RapidFuzz (Eq. 2)
                sim = fuzz.ratio(tok, syn_folded) / 100.0
                if sim >= threshold:
                    found_codes[code] = max(found_codes.get(code, 0.0), round(sim, 3))

        matched_additives = []
        matched_tokens = []
        for code, conf in sorted(found_codes.items(), key=lambda kv: -self.by_code[kv[0]]["severity"]):
            entry = dict(self.by_code[code])
            entry["match_confidence"] = round(conf, 3)
            matched_additives.append(entry)
            matched_tokens.append({"code": code, "name_tr": entry["name_tr"], "confidence": round(conf, 3)})

        return matched_additives, matched_tokens

    def evaluate(self, raw_ingredients: str) -> Dict:
        """
        Deterministic MBG Rule Engine (Equation 1):
            R_det = min(100, sum_{i in A} w_i * s_i * c_i)
        """
        matched_additives, matched_tokens = self.extract_additives(raw_ingredients)
        raw_sum = 0.0
        for a in matched_additives:
            raw_sum += a["class_weight"] * a["severity"] * a["confidence_weight"]
        risk_score = round(min(100.0, raw_sum), 1)

        if risk_score <= 33.0:
            risk_class = "Low"
            risk_class_tr = "Düşük Risk"
        elif risk_score <= 66.0:
            risk_class = "Moderate"
            risk_class_tr = "Orta Risk"
        else:
            risk_class = "High"
            risk_class_tr = "Yüksek Risk"

        return {
            "risk_score": risk_score,
            "risk_class": risk_class,
            "risk_class_tr": risk_class_tr,
            "additive_count": len(matched_additives),
            "additives": matched_additives,
            "matched_tokens": matched_tokens,
            "disclaimer_tr": DISCLAIMER_TR,
            "disclaimer_en": DISCLAIMER_EN,
        }

    def get_additive(self, code: str) -> Dict | None:
        code_u = code.strip().upper()
        for k, v in self.by_code.items():
            if k.upper() == code_u:
                return v
        return None
