"""Exploratory profile of an uploaded table, computed before any model sees it.

Shape, missing values, duplicates, per-column statistics with a small histogram, outliers and
the most strongly related column pairs. The console shows it on the Ingest page.
"""

import numpy as np
import pandas as pd

HIST_BINS = 16  # number of equal-width bins for per-column mini-histograms
MAX_CORR_COLUMNS = 30  # cap columns in correlation matrix to keep payload and UI fast
OUTLIER_Z = 4.0  # z-score magnitude threshold to flag extreme outlier cells


def profile(df):
    # Coerce every column to numeric to separate numeric data from pure text columns
    num = df.apply(pd.to_numeric, errors="coerce")
    # Columns that contain non-null entries but zero parseable numbers are treated as text
    text_cols = [c for c in df.columns if num[c].isna().all() and df[c].notna().any()]
    columns = []
    for c in df.columns:
        s = num[c]
        valid = s.dropna()
        entry = {"name": str(c), "kind": "text" if c in text_cols else "numeric",
                 "missing": int(df[c].isna().sum()), "unique": int(df[c].nunique())}
        if len(valid):
            # Guard single-element columns where sample std is undefined (NaN)
            std = float(valid.std()) if len(valid) > 1 else 0.0
            counts, edges = np.histogram(valid, bins=HIST_BINS)
            # Fall back to unit scale when std == 0 so z remains 0 instead of NaN
            z = (valid - valid.mean()) / (std or 1.0)
            entry.update({
                "min": float(valid.min()), "max": float(valid.max()), "mean": float(valid.mean()), "std": std,
                # Scale-aware near-zero variance check to detect constant columns despite float noise
                "median": float(valid.median()), "constant": std < 1e-9 * (abs(float(valid.mean())) + 1e-9),
                # non_numeric counts values that became NaN only after numeric coercion
                "outliers": int((z.abs() > OUTLIER_Z).sum()), "non_numeric": int(s.isna().sum() - df[c].isna().sum()),
                "hist": counts.tolist(), "edges": [float(edges[0]), float(edges[-1])],
            })
        columns.append(entry)

    # Compute Pearson correlations only across non-constant numeric columns
    numeric = [e["name"] for e in columns if e["kind"] == "numeric" and not e.get("constant", True)]
    corr_pairs, corr = [], None
    if len(numeric) > 1:
        cols = numeric[:MAX_CORR_COLUMNS]
        corr = num[[c for c in df.columns if str(c) in cols]].corr()
        corr.index = corr.columns = cols
        # Extract strict upper triangle (k=1) so self-pairs and duplicate symmetric pairs are excluded
        upper = corr.where(np.triu(np.ones(corr.shape, dtype=bool), k=1)).stack()
        top = upper.abs().sort_values(ascending=False).head(6)
        corr_pairs = [{"a": a, "b": b, "r": round(float(upper[(a, b)]), 3)} for a, b in top.index]
    return {
        "rows": int(len(df)), "columns": int(df.shape[1]),
        "numeric_columns": int(sum(e["kind"] == "numeric" for e in columns)),
        "missing_cells": int(df.isna().sum().sum()),
        "duplicate_rows": int(df.duplicated().sum()),
        "constant_columns": [e["name"] for e in columns if e.get("constant")],
        "outlier_cells": int(sum(e.get("outliers", 0) for e in columns)),
        "column_stats": columns,
        "top_correlations": corr_pairs,
        "correlation": corr.round(3).to_dict() if corr is not None else None,
    }
