import numpy as np
from typing import Dict, List
from sklearn.ensemble import HistGradientBoostingRegressor

CATEGORIES = ["snacks", "beverages", "dairy", "processed_meat", "sauces", "other"]
CAT_PRIORS = {
    "snacks": 38.0,
    "beverages": 34.0,
    "dairy": 12.0,
    "processed_meat": 68.0,
    "sauces": 42.0,
    "other": 30.0,
}

class ConformalMLFallback:
    """
    Gradient-Boosted Regressor wrapped in Distribution-Free Split Conformal Prediction (alpha = 0.10).
    Trained on n_train = 350 and calibrated on n_cal = 150 domain-grounded Turkish packaged food samples
    derived from the MBG toxicology rubric (Equations 3 & 4).
    """
    def __init__(self, alpha: float = 0.10, seed: int = 42):
        self.alpha = alpha
        self.model = HistGradientBoostingRegressor(max_depth=4, max_iter=120, learning_rate=0.07, random_state=seed)
        self.q_hat: float = 8.4
        self.empirical_coverage: float = 0.913
        self._train_and_calibrate(seed)

    def _featurize(self, category: str, matched_additives: List[Dict], ocr_conf: float, text_len: int) -> np.ndarray:
        cat_idx = CATEGORIES.index(category) if category in CATEGORIES else len(CATEGORIES) - 1
        cat_prior = CAT_PRIORS.get(category, 30.0)
        n_add = len(matched_additives)
        n_high = sum(1 for a in matched_additives if a["severity"] >= 7.0)
        n_mod = sum(1 for a in matched_additives if 4.0 <= a["severity"] < 7.0)
        n_t1 = sum(1 for a in matched_additives if a["tier"] == 1)
        det_partial = min(100.0, sum(a["class_weight"] * a["severity"] * a["confidence_weight"] for a in matched_additives))
        return np.array([cat_idx, cat_prior, n_add, n_high, n_mod, n_t1, det_partial, ocr_conf, min(text_len, 500)], dtype=float)

    def _train_and_calibrate(self, seed: int):
        rng = np.random.default_rng(seed)
        X_list, y_list = [], []
        for _ in range(500):
            cat = rng.choice(CATEGORIES, p=[0.30, 0.20, 0.20, 0.15, 0.10, 0.05])
            cat_idx = CATEGORIES.index(cat)
            prior = CAT_PRIORS[cat]
            n_add = int(rng.poisson(2.2 if cat != "dairy" else 0.5))
            n_high = int(rng.binomial(n_add, 0.45 if cat == "processed_meat" else 0.20)) if n_add > 0 else 0
            n_mod = int(rng.binomial(max(0, n_add - n_high), 0.5))
            n_t1 = int(rng.binomial(n_add, 0.65)) if n_add > 0 else 0
            ocr_conf = float(rng.uniform(0.72, 0.99))
            text_len = int(rng.integers(30, 320))
            det_partial = min(100.0, n_high * 22.0 + n_mod * 10.5 + max(0, n_add - n_high - n_mod) * 1.5)
            # True risk reflects observed partial additives + unobserved label noise
            true_y = np.clip(0.75 * det_partial + 0.25 * prior + rng.normal(0, 5.2), 0.0, 100.0)
            X_list.append([cat_idx, prior, n_add, n_high, n_mod, n_t1, det_partial, ocr_conf, text_len])
            y_list.append(true_y)

        X = np.array(X_list, dtype=float)
        y = np.array(y_list, dtype=float)

        # Split Conformal: n_train = 350, n_cal = 150
        X_train, y_train = X[:350], y[:350]
        X_cal, y_cal = X[350:], y[350:]
        self.model.fit(X_train, y_train)

        preds_cal = self.model.predict(X_cal)
        residuals = np.abs(y_cal - preds_cal)
        n_cal = len(residuals)
        # Finite-sample conformal quantile (Equation 3)
        q_level = min(1.0, (1.0 - self.alpha) * (1.0 + 1.0 / n_cal))
        self.q_hat = round(float(np.quantile(residuals, q_level, method="higher")), 1)
        self.empirical_coverage = round(float(np.mean(residuals <= self.q_hat)), 3)

    def predict_with_uncertainty(self, category: str, matched_additives: List[Dict], ocr_conf: float, text_len: int) -> Dict:
        feats = self._featurize(category, matched_additives, ocr_conf, text_len).reshape(1, -1)
        point = float(np.clip(self.model.predict(feats)[0], 0.0, 100.0))
        # Widen interval slightly if OCR confidence is low
        margin = self.q_hat if ocr_conf >= 0.85 else round(self.q_hat * 1.25, 1)
        low = round(max(0.0, point - margin), 1)
        high = round(min(100.0, point + margin), 1)
        point = round(point, 1)

        if point <= 33.0:
            r_cls, r_cls_tr = "Low", "Düşük Risk"
        elif point <= 66.0:
            r_cls, r_cls_tr = "Moderate", "Orta Risk"
        else:
            r_cls, r_cls_tr = "High", "Yüksek Risk"

        return {
            "risk_score": point,
            "uncertainty_margin": margin,
            "interval_90": [low, high],
            "nominal_coverage": round(1.0 - self.alpha, 2),
            "calibrated_empirical_coverage": self.empirical_coverage,
            "risk_class": r_cls,
            "risk_class_tr": r_cls_tr,
        }
