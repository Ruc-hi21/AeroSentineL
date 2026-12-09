"""Flatten an AnalysisResult into files people can download."""

import json

import pandas as pd


def _factor_names(factors):
    # Join SHAP factor sensor keys into a semicolon-separated string; return "" if explain stage failed/absent
    return "; ".join(f["sensor"] for f in factors) if isinstance(factors, list) else ""


def units_table(units):
    """One flat row per unit, ready for CSV/Excel."""
    table = units.copy()
    # Flatten nested list columns (SHAP factor dicts and review reason strings) for tabular export
    for col in ("rul_factors", "risk_factors"):
        if col in table:
            table[col] = table[col].apply(_factor_names)
    table["review_reasons"] = table["review_reasons"].apply("; ".join)
    return table


def result_json(result):
    """Full result summary (no raw sensor history) as a JSON string."""
    # Guard against failed jobs where units DataFrame was never populated
    units = result.units if result.units is not None else pd.DataFrame()
    payload = {
        "jobId": result.job_id,
        "status": result.status,
        "modelVersion": result.model_version,
        "component": getattr(result, "component", None),
        "subset": result.subset,
        # Strip raw feature fingerprint vector from routing metadata; normalize empty dict to None
        "routing": {k: v for k, v in (getattr(result, "routing", None) or {}).items() if k != "fingerprint"} or None,
        "profile": result.profile,
        "durationMs": result.duration_ms,
        "timingsMs": result.timings,
        "stages": result.stages,
        "validation": result.validation,
        "cleaning": result.cleaning,
        "error": result.error,
        # Round-trip via pandas to_json so numpy/NaN types serialize cleanly as JSON records
        "results": json.loads(units.to_json(orient="records")),
    }
    return json.dumps(payload, indent=2)
