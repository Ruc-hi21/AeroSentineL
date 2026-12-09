"""Where the models go wrong, from reports/<subset>/test_predictions.csv (written by training)."""

import pandas as pd

from src.config import DATASET, REPORTS_DIR, RISK_BANDS


def predictions_file(subset=DATASET):
    # Path to per-unit test predictions CSV generated during training evaluation
    return REPORTS_DIR / subset / "test_predictions.csv"


def load_test_predictions(subset=DATASET):
    """Test-set predictions with error columns, or None if training has not run for this subset."""
    path = predictions_file(subset)
    if not path.exists():
        return None
    df = pd.read_csv(path)
    df["error"] = df["predicted_rul"] - df["true_rul"]  # > 0 = model thinks engine has more life left
    df["abs_error"] = df["error"].abs()
    # Positive band_gap = predicted more severe than true; negative = under-predicted severity
    df["band_gap"] = df["predicted_band"].map(RISK_BANDS.index) - df["true_band"].map(RISK_BANDS.index)
    df["in_range"] = df["true_rul"].between(df["rul_low"], df["rul_high"])
    return df


def summary(df):
    """Aggregate counts of large RUL errors, severe risk misses, and interval coverage misses."""
    severe = ["HIGH_RISK", "FAILURE_LIKELY"]
    return {
        "over_estimates": int((df["error"] > 20).sum()),  # dangerous: predicts more life than real
        "under_estimates": int((df["error"] < -20).sum()),
        "wrong_band": int((df["band_gap"] != 0).sum()),
        "missed_severe": int((df["true_band"].isin(severe) & ~df["predicted_band"].isin(severe)).sum()),
        # Adjacent severe-band swaps between HIGH_RISK and FAILURE_LIKELY
        "high_vs_failure_confusion": int(
            ((df["true_band"] == "HIGH_RISK") & (df["predicted_band"] == "FAILURE_LIKELY")).sum()
            + ((df["true_band"] == "FAILURE_LIKELY") & (df["predicted_band"] == "HIGH_RISK")).sum()
        ),
        "outside_range": int((~df["in_range"]).sum()),
    }
