"""Presentation-layer interpretation of pipeline output.

Turns the backend's per-unit results (risk band, RUL + 80% range, health score, review
reasons, SHAP factors) into what an operator asks first: condition state, confidence,
which sensors are drifting, and a suggested next action. Each unit row carries its
`component`, so limits, life units, part names and wording come from that component's spec.

Nothing here re-runs or changes a model. The action rules are frontend guidance derived
from the same thresholds the backend uses; they are not maintenance procedures.
"""

import numpy as np
import pandas as pd
from scipy.stats import norm

from src.components import channel, get, spec_of_channel
from src.config import RISK_BANDS
from src.explainability.sensor_names import SENSOR_INFO

STATE_ORDER = ["CRITICAL", "WARNING", "DEGRADING", "HEALTHY", "INSUFFICIENT"]
BAND_TO_STATE = {"FAILURE_LIKELY": "CRITICAL", "HIGH_RISK": "WARNING", "AT_RISK": "DEGRADING", "NORMAL": "HEALTHY"}
DRIFT_SMOOTHING = 5  # cycles, matches the 3D model
# Directed drift bands (sigma from the healthy baseline, + = degrading). Calibrated on FD001
# training engines: healthy ~0, RUL 30-60 ~1.5, last 15 cycles ~3-4.
DRIFT_LEVELS = [(3.2, "Critical"), (2.4, "Warning"), (1.6, "Elevated")]
BAND_P = [f"p_{b.lower()}" for b in RISK_BANDS]  # band probability columns from the pipeline
Z80 = 1.2816  # standard-normal quantile at each edge of the 80% RUL range
# Verdict on the chance of reaching end of life before the next check, worst first. Like the band
# limits, these cut-offs are a design choice, not a validated standard.
DEFER_LEVELS = [
    (0.5, "CRITICAL", "Do not wait", "More likely than not to reach end of life before the check."),
    (0.2, "WARNING", "Bring the check forward", "At least a one-in-five chance of reaching end of life first."),
    (0.05, "DEGRADING", "Can wait, watch it", "A small but real chance of reaching end of life first; re-assess at "
                                              "every upload."),
    (0.0, "HEALTHY", "Can wait", "Less than a one-in-twenty chance of reaching end of life before the check."),
]


def spec_of(row_or_units):
    """The component spec of a unit row or units table (turbofan when unknown)."""
    comp = row_or_units.get("component") if hasattr(row_or_units, "get") else None
    if isinstance(comp, pd.Series):
        comp = comp.iloc[0] if len(comp) else None
    return get(comp if isinstance(comp, str) else None)


def life(n, spec):
    """'1 cycle', '5 cycles', '12 minutes', '45%': n rounded to a whole life unit."""
    n = int(round(float(n)))
    unit = spec.life_unit
    if unit == "%":
        return f"{n}%"
    # Singularize plural unit labels like "cycles" -> "cycle" when n == 1.
    return f"{n} {unit[:-1]}" if n == 1 else f"{n} {unit}"


def parts(row):
    """Predicted condition of each labelled part (hydraulic): [{key, name, module, value, label, severity, p}]."""
    spec = spec_of(row)
    out = []
    # Match each component diagnosis definition against the `diag_<key>` prediction columns.
    for d in spec.diagnosis:
        if f"diag_{d.key}" not in row or pd.isna(row[f"diag_{d.key}"]):
            continue
        value = row[f"diag_{d.key}"]
        label, severity = next(((lab, sev) for v, lab, sev in d.levels if v == value), (str(value), 0))
        out.append({"key": d.key, "name": d.name, "module": d.module, "value": value, "label": label,
                    "severity": severity, "p": float(row.get(f"diag_{d.key}_p", np.nan))})
    return out


def worst_part(row):
    # Return the highest-severity degraded part, or None when all diagnosed parts are nominal.
    found = sorted(parts(row), key=lambda p: -p["severity"])
    return found[0] if found and found[0]["severity"] > 0 else None


def module_of(sensor):
    """Part of its component that a channel reports on, by name ('HPC', 'Races', 'Electrode stack')."""
    ch, spec = channel(sensor), spec_of_channel(sensor)
    return spec.module_name(ch.module) if ch is not None and ch.module else "Operating setting"


def _has(row, key):
    # Check presence and non-nullness while safely handling list-valued fields like rul_factors.
    if key not in row:
        return False
    value = row[key]
    return isinstance(value, list) or not pd.isna(value)


def short_history(row):
    # Detect the backend flag emitted when a unit has fewer cycles than spec.min_history.
    return any(r.startswith("short history") for r in row["review_reasons"])


def life_word(spec):
    """The life measure inside a sentence: 'RUL' stays as it is, 'Margin' becomes 'margin'."""
    return spec.rul_short if spec.rul_short.isupper() else spec.rul_short.lower()


def count(n, spec):
    """'1 engine', '100 engines': a count with the component's unit word."""
    return f"{n} {spec.unit_title.lower() if n == 1 else spec.unit_plural}"


def engine_state(row):
    """CRITICAL / WARNING / DEGRADING / HEALTHY / INSUFFICIENT for one unit row.

    Critical and warning are never masked by a data-quality flag: a short history only
    downgrades an otherwise healthy or degrading read to INSUFFICIENT.
    """
    spec = spec_of(row)
    band = row.get("risk_band")
    # Fall back to thresholding predicted_rul against spec.risk_limits when the risk classifier did not run.
    if not isinstance(band, str):
        if not _has(row, "predicted_rul"):
            return "INSUFFICIENT"
        rul = row["predicted_rul"]
        band = next((b for b in reversed(RISK_BANDS[1:]) if rul <= spec.risk_limits[b]), "NORMAL")
    state = BAND_TO_STATE[band]
    if state in ("CRITICAL", "WARNING"):
        return state
    if short_history(row):
        return "INSUFFICIENT"
    # Elevate an otherwise normal risk band to DEGRADING when the anomaly/health score is abnormal.
    if state == "HEALTHY" and row["health_condition"] == "abnormal":
        return "DEGRADING"
    return state


def add_states(units):
    """units with a `state` column and an urgency order (most severe, then lowest RUL)."""
    out = units.assign(state=units.apply(engine_state, axis=1))
    out["_rank"] = out["state"].map(STATE_ORDER.index)
    out["_rul"] = out["predicted_rul"] if "predicted_rul" in out else 0.0
    return out.sort_values(["_rank", "_rul"]).drop(columns=["_rank", "_rul"])


def state_counts(units):
    # Count units per state in fixed STATE_ORDER for distribution bars and summaries.
    states = units["state"] if "state" in units else units.apply(engine_state, axis=1)
    return {s: int((states == s).sum()) for s in STATE_ORDER}


def confidence(row):
    """Level (High/Medium/Low), the band probability and the review flags that qualify it."""
    spec = spec_of(row)
    p = row.get("risk_probability")
    p = float(p) if p is not None and not pd.isna(p) else None
    # Exclude "high risk" from data-quality flags so it does not artificially lower confidence.
    reasons = [r for r in row["review_reasons"] if r != "high risk"]
    if p is None:
        level = "Unknown"
    elif p >= 0.8 and not reasons:
        level = "High"
    elif p >= 0.6:
        level = "Medium"
    else:
        level = "Low"
    # A range wider than a third of the RUL scale: the band may be right but timing is uncertain.
    if level == "High" and _has(row, "rul_high") and row["rul_high"] - row["rul_low"] > spec.rul_cap / 3:
        level = "Medium"
    return {"level": level, "probability": p, "flags": reasons}


def band_window(spec, band):
    """'15 cycles or fewer', '16 to 30 cycles' for a band of this component."""
    lim = spec.risk_limits
    if band == "FAILURE_LIKELY":
        return f"{lim['FAILURE_LIKELY']} {spec.life_unit} or fewer"
    if band == "HIGH_RISK":
        return f"{lim['FAILURE_LIKELY'] + 1} to {lim['HIGH_RISK']} {spec.life_unit}"
    if band == "AT_RISK":
        return f"{lim['HIGH_RISK'] + 1} to {lim['AT_RISK']} {spec.life_unit}"
    return f"more than {lim['AT_RISK']} {spec.life_unit}"


def chance(p):
    """'<1%', '37%', '>99%': a probability as an operator reads it."""
    return "<1%" if p < 0.005 else ">99%" if p > 0.995 else f"{p:.0%}"


def failure_outlook(row):
    """Chance of being inside each band window: [{'band', 'limit', 'p'}], nearest window first.

    The windows are nested (RUL of 15, 30, 60 cycles or fewer for the turbofan), so the chance of
    being inside one is the sum of the band probabilities up to it. Empty when the risk model did not run.
    """
    spec = spec_of(row)
    if not all(_has(row, c) for c in BAND_P):
        return []
    out, p = [], 0.0
    # Accumulate band probabilities from shortest horizon (FAILURE_LIKELY) outward to AT_RISK.
    for band in reversed(RISK_BANDS[1:]):  # FAILURE_LIKELY, HIGH_RISK, AT_RISK
        p += float(row[f"p_{band.lower()}"])
        out.append({"band": band, "limit": spec.risk_limits[band], "p": min(p, 1.0)})
    return out


def _rul_cdf(row):
    """P(RUL <= n) from the point estimate and its 80% range: a normal split at the estimate."""
    point, low, high = (float(row[k]) for k in ("predicted_rul", "rul_low", "rul_high"))
    # Convert the asymmetric 80% interval half-widths into lower/upper standard deviations using Z80.
    below, above = max((point - low) / Z80, 1.0), max((high - point) / Z80, 1.0)  # at least one life unit
    return lambda n: float(norm.cdf((n - point) / (below if n <= point else above)))


def failure_chance(row, n):
    """Chance this unit reaches end of life within n life units; None when it has no life to run out.

    The risk classifier fixes how much probability lies in each band; the 80% RUL range decides how
    it spreads inside a band (evenly when there is no range, or the range misses the band). The
    result therefore equals the band probabilities exactly at the band limits. Beyond the at-risk
    limit the classifier only says "normal", so n may not exceed it.
    """
    spec = spec_of(row)
    outlook = failure_outlook(row)
    if not spec.has_life or not outlook:
        return None
    if n > outlook[-1]["limit"]:
        raise ValueError(f"n={n} is beyond the at-risk limit ({outlook[-1]['limit']} {spec.life_unit})")
    # Life is counted in whole units: "within n" is RUL <= n, so n + 0.5 on a continuous scale, as for the bands.
    x = n + 0.5
    edges = [0.0, *(o["limit"] + 0.5 for o in outlook)]
    below = [0.0, *(o["p"] for o in outlook)]
    cdf = _rul_cdf(row) if _has(row, "predicted_rul") and _has(row, "rul_low") else None
    # Locate the band interval [a, b] containing x and interpolate within it using the split-normal CDF (or linearly).
    k = next(i for i in range(len(edges) - 1) if x <= edges[i + 1])
    a, b = edges[k], edges[k + 1]
    share = (x - a) / (b - a)
    if cdf is not None and cdf(b) - cdf(a) > 1e-6:
        share = (cdf(x) - cdf(a)) / (cdf(b) - cdf(a))
    return float(min(1.0, max(0.0, below[k] + (below[k + 1] - below[k]) * share)))


def service_by(row):
    """(reading, life units from now) by which to service the unit: its age plus the low end of the RUL range.

    None when the component has no life to run out (hydraulic margin) or no range was predicted.
    """
    spec = spec_of(row)
    if not spec.has_life or not _has(row, "rul_low"):
        return None
    left = max(0, int(round(float(row["rul_low"]))))  # rounded like the range and the suggested action
    return int(row["cycle"]) + left, left


def at_cap(row):
    """True when the forecast sits at the model's ceiling, so it reads as 'this much or more'."""
    spec = spec_of(row)
    return spec.has_life and _has(row, "predicted_rul") and float(row["predicted_rul"]) >= 0.95 * spec.rul_cap


def defer_verdict(p, unit_state=None):
    """(state, verdict, reason) for the chance p of reaching end of life before the next check.

    A unit already in a warning or critical state is never told plainly that it can wait: a close
    check may well come first, but the work still has to be planned.
    """
    state, title, why = next((s, t, w) for limit, s, t, w in DEFER_LEVELS if p >= limit)
    if state == "HEALTHY" and unit_state in ("CRITICAL", "WARNING"):
        return ("DEGRADING", "Can wait, watch it", f"Unlikely to reach end of life before the check, but it is already in "
                                                   f"the {unit_state.lower()} state: plan the work now.")
    return state, title, why


def state_reason(row, state):
    """One sentence explaining the state in terms of the backend thresholds."""
    spec = spec_of(row)
    rul = row["predicted_rul"] if _has(row, "predicted_rul") else None
    if state == "INSUFFICIENT":
        if short_history(row):
            return (f"Only {life(row['cycle'], spec)} observed; predictions need {spec.min_history} or more "
                    "to be reliable.")
        return f"No RUL or risk prediction is available for this {spec.actions.get('noun', 'unit')}."
    what = spec.rul_short if spec.rul_short != "RUL" else "RUL"
    if rul is None:
        return f"Risk band {row['risk_band'].replace('_', ' ').lower()}; {what} prediction unavailable."
    # Append the worst diagnosed subsystem (e.g. hydraulic valve/cooler) when present.
    part = worst_part(row)
    tail = f" {part['name']}: {part['label'].lower()}." if part else ""
    if state == "CRITICAL":
        return f"Predicted {what} {life(rul, spec)}, inside the failure-likely window ({band_window(spec, 'FAILURE_LIKELY')}).{tail}"
    if state == "WARNING":
        return f"Predicted {what} {life(rul, spec)}, inside the high-risk window ({band_window(spec, 'HIGH_RISK')}).{tail}"
    if state == "DEGRADING":
        if rul <= spec.risk_limits["AT_RISK"]:
            return f"Predicted {what} {life(rul, spec)}, inside the at-risk window ({band_window(spec, 'AT_RISK')}).{tail}"
        return f"Health score {row['health_score']:.2f} is above the abnormal threshold although {what} is {life(rul, spec)}."
    return f"Predicted {what} {life(rul, spec)} and sensor drift within the healthy baseline."


def sensor_drift(unit_history, health):
    """Per modelled sensor: latest value, directed drift (sigma), peak drift, recent trend and status.

    Uses HealthAnalyzer.sensor_deviation exactly as the backend defines it (read-only).
    """
    hist = unit_history.sort_values("cycle")
    # Smooth directed z-scores over DRIFT_SMOOTHING cycles to match the 3D scene and avoid single-cycle spikes.
    z = health.sensor_deviation(hist).rolling(DRIFT_SMOOTHING, min_periods=1).mean()
    rows = []
    for s in health.sensors:
        series = z[s]
        recent = series.tail(20).to_numpy()
        # Fit a linear slope over the latest 20 cycles to measure how quickly drift is rising.
        slope = float(np.polyfit(np.arange(len(recent)), recent, 1)[0]) if len(recent) > 2 else 0.0
        now = float(series.iloc[-1])
        rows.append({
            "sensor": s, "code": SENSOR_INFO[s][0], "name": SENSOR_INFO[s][1], "unit": SENSOR_INFO[s][2],
            "module": module_of(s), "value": float(hist[s].iloc[-1]),
            # trend = change in drift per 10 cycles over the last 20 cycles
            "drift": round(now, 2), "peak": round(float(series.max()), 2), "trend": round(slope * 10, 2),
            "status": next((label for limit, label in DRIFT_LEVELS if now >= limit), "Nominal"),
            "history": [round(float(v), 2) for v in series.tail(60)],
        })
    return pd.DataFrame(rows).sort_values("drift", ascending=False).reset_index(drop=True)


def recommendations(row, state, drift=None):
    """Suggested next actions, most important first: [{'action', 'why'}]."""
    spec = spec_of(row)
    say = spec.actions
    noun = say.get("noun", "unit")
    out = []
    cycle = int(row["cycle"])
    has_rul = _has(row, "predicted_rul") and _has(row, "rul_low")
    hot = drift[drift["status"].isin(["Critical", "Warning"])] if drift is not None else pd.DataFrame()
    module = hot.iloc[0]["module"] if len(hot) else None  # drift is sorted, strongest first
    codes = ", ".join(hot[hot["module"] == module]["code"].head(3)) if module else ""
    part = worst_part(row)
    target = (part["name"] if part else module or noun).lower()  # the part to act on
    fill = dict(module=target, life=life(row["rul_low"], spec) if has_rul else "", cycle=0)

    # Primary action driven by the unit's overall condition state and component action templates.
    if state == "CRITICAL" and has_rul:
        fill["cycle"] = cycle + round(row["rul_low"])
        why = (f"{part['name']} condition: {part['label'].lower()} ({part['p']:.0%} confidence)." if part else
               f"Lower bound of the 80% {spec.rul_short} range is {life(row['rul_low'], spec)} from the latest reading.")
        out.append({"action": say["remove"].format(**fill), "why": why})
    elif state == "WARNING" and has_rul:
        why = (f"{part['name']} condition: {part['label'].lower()}; remaining margin {life(row['predicted_rul'], spec)}." if part
               else f"80% {spec.rul_short} range {row['rul_low']:.0f} to {row['rul_high']:.0f} {spec.life_unit}; risk band is high.")
        out.append({"action": say["schedule"].format(**fill), "why": why})
    elif state == "DEGRADING":
        out.append({"action": "Add to the watch list and re-assess at the next data upload",
                    "why": f"Degradation has started but the {noun} is outside the high-risk window."})
    elif state == "HEALTHY":
        out.append({"action": "No action required; continue routine monitoring",
                    "why": "RUL and sensor drift are within the healthy envelope."})
    else:
        out.append({"action": f"Collect at least {life(spec.min_history, spec)} before acting on this {noun}",
                    "why": "Rolling features are incomplete, so RUL and risk are provisional."})

    # Secondary inspection action targeting the physical module with the strongest sensor drift.
    if module and state in ("CRITICAL", "WARNING", "DEGRADING"):
        out.append({"action": say["inspect"].format(**{**fill, "module": module if spec.key == "turbofan" else module.lower()}),
                    "why": f"{codes} drifting beyond 2.4 sigma from the healthy baseline."})
    # Append data-quality and model-agreement review steps whenever flags are present.
    flags = confidence(row)["flags"]
    if "RUL and risk band disagree" in flags:
        out.append({"action": "Route to engineering review: models disagree",
                    "why": "The RUL estimate and the risk classifier point to bands more than one level apart."})
    if "readings outside training range" in flags:
        out.append({"action": "Check sensor calibration and data quality",
                    "why": "Some readings fall outside the range seen in training; predictions extrapolate."})
    if "low confidence" in flags:
        out.append({"action": "Treat the risk band as provisional",
                    "why": f"Classifier confidence is {row['risk_probability']:.0%}, below the 60% review threshold."})
    return out


# Backwards-compatible names used by older views.
MODULE_NAMES = dict(get("turbofan").modules)
SENSOR_MODULE = {c.key: c.module for c in get("turbofan").channels}
