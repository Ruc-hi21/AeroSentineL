"""Reusable UI pieces: session state, pickers, tables and charts. Display only: numbers come from src/."""

import io
import json

import numpy as np
import pandas as pd
import plotly.graph_objects as go
import streamlit as st
from plotly.subplots import make_subplots

from app import insights
from app.theme import BAND_COLORS, BAND_TEXT, MONO, SANS as SANS_FONT, STATES, TOKENS, esc
from src.components import COMPONENTS, PROFILES, get, spec_of_profile
from src.components.splits import sample_id, sample_path
from src.config import DATASET, MODEL_VERSION, REPORTS_DIR, RISK_BANDS, SAMPLE_SET, SUBSETS
from src.explainability.sensor_names import SENSOR_INFO, describe
from src.models.artifacts import available_subsets, load_artifacts, model_status
from src.pipeline import analyze
from src.store import get_store

# Sample files (data/samples/, see src.config.SAMPLE_SET): a failing and a healthy held-out unit per component,
# each with its own history. Keyed 'FD001_failing'; SAMPLE_INFO holds profile, unit and state. The full test
# fleets stay in data/raw/ and can be uploaded on the ingest page.
SAMPLE_INFO = {sample_id(p, s): {"profile": p, "unit": u, "state": s} for p, u, s, _ in SAMPLE_SET}
SAMPLES = {k: sample_path(i["profile"], i["unit"], i["state"]) for k, i in SAMPLE_INFO.items()}
PROFILE_LABELS = {**{s: s for s in SUBSETS}, "PCOE": "Battery cells", "FEMTO": "Gearboxes", "UCI": "Hydraulics",
                  "IGBT": "Power electronics"}
FAULT_TEXT = {"HPC": "HPC degradation", "Fan": "fan degradation", "capacity fade": "capacity fade",
              "rolling contact wear": "rolling contact wear"}
# Operating-envelope axes per component: (x setting, y setting, label setting or None). Components without
# operating settings (hydraulic rig, IGBTs) have no envelope.
ENVELOPE = {"turbofan": ("setting_2", "setting_1", "setting_3"), "battery": ("load_a", "ambient_c", None),
            "bearing": ("speed_rpm", "load_kn", None)}
T = TOKENS
STATE_COLOR = {s: v["color"] for s, v in STATES.items()}
STATE_LABEL = {s: v["label"] for s, v in STATES.items()}
CONDITION_LABELS = {"normal": "Normal", "abnormal": "Abnormal"}


def zones(spec):
    """Band thresholds as (band, lower, upper RUL limit), most severe first, in the component's life units."""
    lim = spec.risk_limits
    return [("FAILURE_LIKELY", 0, lim["FAILURE_LIKELY"]), ("HIGH_RISK", lim["FAILURE_LIKELY"], lim["HIGH_RISK"]),
            ("AT_RISK", lim["HIGH_RISK"], lim["AT_RISK"])]


ZONES = zones(get("turbofan"))


# ---------------------------------------------------------------- state
def get_result():
    # Retrieve the latest successful AnalysisResult stored in Streamlit session state.
    return st.session_state.get("result")


def history_store():
    """The past-records database: DATABASE_URL from .streamlit/secrets.toml or the environment (a Neon Postgres
    connection string), else a local SQLite file. None when it cannot be reached; analyses then run without it."""
    url = None
    try:
        url = st.secrets.get("DATABASE_URL")
    except Exception:  # noqa: BLE001 - no secrets file
        pass
    return get_store(url)


def run_analysis(name, content, subset=None, component=None):
    """Analyze uploaded bytes and store the result for every page. None = the recognition model decides.

    The pipeline reads the file itself, so an unreadable file comes back as a FAILED result with a plain message
    instead of an exception on the page."""
    result = analyze(io.BytesIO(content), subset=subset, name=name, component=component, store=history_store())
    # Always update last_run and last_file so Data check can diagnose failures, while preserving prior good results.
    st.session_state["last_run"] = result
    st.session_state["last_file"] = (name, content)  # the admin data check profiles the file that was analysed
    if result.status != "FAILED":
        st.session_state["result"] = result
        st.session_state["source_name"] = name
        # Clear any unit selection from the previous file so pickers default to the new fleet's top unit.
        st.session_state.pop("selected_unit", None)
    return result


def subset_summary(subset):
    """'6 operating conditions, HPC and fan degradation' style description of a profile."""
    spec = spec_of_profile(subset)
    if spec.key != "turbofan":
        return spec.profiles[subset].description
    info = SUBSETS[subset]
    conditions = "1 operating condition" if info["conditions"] == 1 else f"{info['conditions']} operating conditions"
    return f"{conditions}, {' and '.join(FAULT_TEXT[f] for f in info['fault_modes'])}"


def sample_for(profile, state="failing"):
    """Key of a profile's sample, e.g. sample_for('FD001') -> 'FD001_failing'."""
    return sample_id(profile, state)


def sample_label(key):
    """'FD001 · failing engine 034' style name of a sample."""
    info = SAMPLE_INFO[key]
    spec = spec_of_profile(info["profile"])
    return f"{PROFILE_LABELS[info['profile']]} · {info['state']} {spec.unit_title.lower()} {spec.unit_id(info['unit'])}"


def sample_truth(key):
    """The sample unit's true remaining life, from data/samples/samples.json (None if unknown)."""
    try:
        entry = json.loads((SAMPLES[key].parent / "samples.json").read_text(encoding="utf-8"))[key]
    except (OSError, KeyError, ValueError):
        return None
    return insights.life(entry["true_life"], spec_of_profile(entry["profile"]))


def sample_of_file(name):
    """Sample key of a loaded file name, or None if it is not one of the bundled samples."""
    return next((k for k, path in SAMPLES.items() if path.name == name), None)


def sample_choice(key, label="Sample unit"):
    """Pick a bundled sample: a failing or a healthy held-out unit of each component."""
    trained = set(available_subsets())
    options = [k for k, i in SAMPLE_INFO.items() if i["profile"] in trained and SAMPLES[k].exists()]
    options = sorted(options, key=lambda k: (list(PROFILE_LABELS).index(SAMPLE_INFO[k]["profile"]),
                                             SAMPLE_INFO[k]["state"])) or [sample_for(DATASET)]
    choice = st.selectbox(label, options, index=0, key=key, format_func=sample_label,
                          help="Each sample is one unit the model never saw in training, with its history from the "
                           "first record: one close to failure and one in good health per component. Turbofan "
                           "FD001 flies at one operating condition, FD004 at six with fan wear as well.")
    return choice or options[0]


def sample_button(key, primary=True, subset=None, label=None, width="content", then=None, state="failing"):
    """Load a profile's sample in one click; `then` = page to open afterwards (else stay on this page)."""
    subset = subset or DATASET
    sample = sample_for(subset, state)
    spec = spec_of_profile(subset)
    label = label or ("Load a NASA sample engine" if subset == DATASET else f"Load a sample {spec.unit_title.lower()}")
    if SAMPLES[sample].exists() and st.button(label, type="primary" if primary else "secondary", key=key, width=width):
        load_sample(sample, then)


def load_sample(sample, then=None):
    """Analyze a sample file (key like 'FD001_failing'), then open `then` (a page path) or rerun this page."""
    path, profile = SAMPLES[sample], SAMPLE_INFO[sample]["profile"]
    with st.spinner(f"Analyzing {sample_label(sample)}"):
        run_analysis(path.name, path.read_bytes(), subset=profile)
    if then:
        st.switch_page(then)
    st.rerun()


def upload_link():
    """Link to the page that loads a file: Ingest data in the main console, Data in the admin console."""
    for page, label in (("views/upload.py", "Go to Ingest data"),):
        try:
            st.page_link(page, label=label, icon=":material/upload:")
            return
        except st.errors.StreamlitAPIException:  # not a page of the app that is running
            continue


def require_result():
    """Stop the page with an empty state if nothing has been analyzed yet."""
    result = get_result()
    if result is None or result.units is None:
        from app.theme import empty
        empty("No data loaded", "Upload a sensor file on Ingest data to populate this view.")
        upload_link()
        st.stop()
    return result


def load_benchmark():
    """reports/benchmark.json written by training (every model on every subset), or None."""
    path = REPORTS_DIR / "benchmark.json"
    return json.loads(path.read_text(encoding="utf-8")) if path.exists() else None


TRUST_MIN_UNITS = 30  # a model scored on fewer test units than this is shown as indicative


def model_trust(result):
    """How far the loaded model's numbers can be trusted, from its own test results in the benchmark.

    {'level', 'color', 'units', 'hits', 'covered'}: test units, how many got the right risk band, and how
    many had their true value inside the 80% range. None when the model has no benchmark row.
    """
    row = ((load_benchmark() or {}).get("subsets") or {}).get(result.subset or DATASET)
    if not row or row.get("test_accuracy") is None:
        return None
    n = int(row["test_engines"])
    cover = row.get("test_interval_coverage_capped")
    cover = row.get("test_interval_coverage") if cover is None else cover
    tested = n >= TRUST_MIN_UNITS
    return {"level": "Tested" if tested else "Indicative", "color": None if tested else STATE_COLOR["DEGRADING"],
            "units": n, "hits": round(row["test_accuracy"] * n), "covered": None if cover is None else round(cover * n)}


def profile_spec(result):
    """Spec-strip facts for the loaded file: component, model, conditions, fault modes, size."""
    prof = result.profile or {}
    subset = result.subset or DATASET
    spec = spec_of_profile(subset)
    seen = prof.get("conditions_seen", 1)
    faults = prof.get("fault_modes") or list(spec.profiles[subset].fault_modes)
    return [("Component", spec.name), ("Model", f"{result.model_version} {subset}"),
            ("Operating conditions", f"{seen}" + (", corrected" if prof.get("corrected") else "")),
            ("Degradation", " and ".join(FAULT_TEXT.get(f, f) for f in faults)),
            (spec.unit_plural.capitalize(), f"{len(result.units)}"),
            (f"{spec.time_title}s", f"{len(result.history):,}"), ("Processing", f"{result.duration_ms:,.0f} ms")]


def active_subset():
    """The profile whose model scored the loaded data (the default subset before any analysis)."""
    result = get_result()
    return getattr(result, "subset", None) or DATASET


def active_spec():
    """The component spec of the loaded data (the turbofan before any analysis)."""
    return spec_of_profile(active_subset())


def require_model(subset=None):
    # Verify that trained artifacts for the target profile exist before loading them, stopping the page if missing.
    subset = subset or active_subset()
    status = model_status(MODEL_VERSION, subset)
    if not status["ready"]:
        st.error(f"Model unavailable. {status['message']}")
        st.stop()
    return load_artifacts(MODEL_VERSION, subset)


def fleet(result):
    """Units with condition state, in urgency order (cached per analysis job)."""
    # Cache urgency-sorted fleet table in session_state keyed by job_id to avoid recomputing across tabs/widgets.
    cache = st.session_state.setdefault("_fleet_cache", {})
    if result.job_id not in cache:
        cache.clear()
        cache[result.job_id] = insights.add_states(result.units)
    return cache[result.job_id]


def band_label(band):
    return BAND_TEXT.get(band, band)


def unit_label(row):
    # Format a picker option with unit id, condition state, and predicted RUL when available.
    spec = insights.spec_of(row)
    state = STATE_LABEL[insights.engine_state(row)]
    rul = f"   {spec.rul_short} {insights.life(row['predicted_rul'], spec)}" if "predicted_rul" in row else ""
    return f"{spec.label(row['unit'])}   {state}{rul}"


def unit_picker(units, key="unit", label=None):
    """Select an engine, most urgent first. The choice is shared across pages.
    A file with a single unit (the usual case: one engine and its history) needs no choice, so no picker is drawn."""
    if len(units) == 1:
        st.session_state["selected_unit"] = units["unit"].iloc[0]
        return units.iloc[0]
    label = label or insights.spec_of(units).unit_title
    ordered = insights.add_states(units)
    options = ordered["unit"].tolist()
    # Sync each page's widget key (`<key>_picker`) with the cross-page `selected_unit` state.
    current = st.session_state.get("selected_unit")
    index = options.index(current) if current in options else 0
    lookup = units.set_index("unit")

    def fmt(u):
        row = lookup.loc[u].copy()
        row["unit"] = u
        return unit_label(row)

    wkey = f"{key}_picker"
    kwargs = {} if st.session_state.get(wkey) in options else {"index": index}
    unit = st.selectbox(label, options, format_func=fmt, key=wkey, **kwargs)
    st.session_state["selected_unit"] = unit
    row = units.loc[units["unit"] == unit].iloc[0]
    return row


TABLE_CONFIG = {
    "Engine": st.column_config.TextColumn("Engine", width="small"),
    "RUL": st.column_config.NumberColumn("RUL (cycles)", format="%.0f"),
    "Range": st.column_config.TextColumn("Likely range", help="80% of the time the true value falls in this range"),
    "Confidence": st.column_config.NumberColumn("Band confidence", format="%.0f%%"),
    "Health": st.column_config.NumberColumn("Health score", format="%.2f"),
    "Cycles": st.column_config.NumberColumn("Cycles", format="%d"),
}


def units_table(units, columns=None):
    """Readable unit table with human labels, in the order the caller passes."""
    u = units if "state" in units else units.assign(state=units.apply(insights.engine_state, axis=1))
    spec = insights.spec_of(u)
    table = {"_unit": u["unit"], "Engine": u["unit"].map(spec.unit_id), "State": u["state"].map(STATE_LABEL),
             "Cycles": u["cycle"]}
    if "predicted_rul" in u:
        table["RUL"] = u["predicted_rul"]
        table["Range"] = [f"{lo:.0f} to {hi:.0f}" for lo, hi in zip(u["rul_low"], u["rul_high"])]
    if "risk_band" in u:
        table["Band"] = u["risk_band"].map(BAND_TEXT)
        table["Confidence"] = u["risk_probability"] * 100
    table["Health"] = u["health_score"]
    table["Condition"] = u["health_condition"].map(CONDITION_LABELS)
    if "rul_factors" in u:
        table["Top driver"] = u["rul_factors"].apply(lambda f: describe(f[0]["sensor"]) if isinstance(f, list) and f else "")
    table["Flags"] = u["review_reasons"].apply(lambda r: ", ".join(x for x in r if x != "high risk"))
    df = pd.DataFrame(table).reset_index(drop=True)
    keep = [c for c in (columns or df.columns) if c in df and c != "_unit"]
    return df[["_unit", *keep]]


def _style_states(df):
    color = {v: STATE_COLOR[k] for k, v in STATE_LABEL.items()}
    styler = df.style
    if "State" in df:
        styler = styler.map(lambda v: f"color: {color.get(v, T['text_1'])}; font-weight: 500", subset=["State"])
    return styler


def table_config(spec):
    """Column labels in the component's words: 'Cell', 'RUL (minutes)', 'Minutes'."""
    return {**TABLE_CONFIG,
            "Engine": st.column_config.TextColumn(spec.unit_title, width="small"),
            "RUL": st.column_config.NumberColumn(f"{spec.rul_short} ({spec.life_unit})", format="%.0f"),
            "Cycles": st.column_config.NumberColumn(f"{spec.time_title}s", format="%d")}


def show_table(units, columns=None, key=None, on_select=None, height="auto"):
    """Unit table. With on_select, a row click returns the selection state; df['_unit'] is the unit id."""
    df = units_table(units, columns)
    kwargs = dict(hide_index=True, width="stretch", column_config=table_config(insights.spec_of(units)), height=height,
                  column_order=[c for c in df.columns if c != "_unit"])
    if on_select:
        kwargs.update(on_select=on_select, selection_mode="single-row", key=key)
    event = st.dataframe(_style_states(df), **kwargs)
    return df, event


def review_box(row):
    reasons = [r for r in row["review_reasons"] if r != "high risk"]
    if reasons:
        st.warning("Needs human review: " + "; ".join(reasons))


# ---------------------------------------------------------------- chart helpers
RIGHT_LABELS = 132  # px of right margin for direct labels (band limits, thresholds, latest values)


def _band_zones(fig, row=None, col=None, axis="y", spec=None):
    """Faint band zones; each limit is labelled with its value in the right margin, clear of the data."""
    spec = spec or get("turbofan")
    # Plotly drops row/col shapes on subplots without traces yet unless told otherwise.
    pos = {"row": row, "col": col, "exclude_empty_subplots": False} if row else {}
    for band, lo, hi in zones(spec):
        kw = dict(fillcolor=BAND_COLORS[band], opacity=0.08, line_width=0, layer="below")
        if axis == "y":
            fig.add_hrect(y0=lo, y1=hi, **pos, **kw)
            fig.add_hline(y=hi, line=dict(color=BAND_COLORS[band], width=1, dash="dot"), opacity=0.8, **pos,
                          annotation_text=f"{BAND_TEXT[band]}  ≤{hi}", annotation_position="right",
                          annotation_font=dict(color=BAND_COLORS[band], size=11, family=MONO))
        else:
            fig.add_vrect(x0=lo, x1=hi, **kw)


def _end_label(fig, x, y, text, color, row=None, col=None):
    """Value at the end of a line, just right of the last point."""
    kw = {"row": row, "col": col} if row else {}
    fig.add_annotation(x=x, y=y, text=f"<b>{text}</b>", showarrow=False, xanchor="left", xshift=10,
                       font=dict(family=MONO, size=12, color=color), bgcolor="rgba(16, 16, 16, 0.85)", **kw)


def _threshold(fig, y, text, color, shift=0, row=None, col=None):
    """A dashed limit line labelled with its value in the right margin."""
    kw = {"row": row, "col": col, "exclude_empty_subplots": False} if row else {}
    fig.add_hline(y=y, line=dict(color=color, width=1, dash="dash"), annotation_text=text, annotation_position="right",
                  annotation_yshift=shift, annotation_font=dict(color=color, size=11, family=MONO), **kw)


def rul_chart(unit_history, row=None, height=360, spec=None):
    """Predicted RUL per cycle with band zones; the latest cycle carries the 80% range."""
    spec = spec or (insights.spec_of(row) if row is not None else get("turbofan"))
    has_band = "risk_band" in unit_history
    # Optionally stack a thin risk-band strip below the main RUL line on a shared cycle axis.
    fig = make_subplots(rows=2 if has_band else 1, cols=1, shared_xaxes=True, vertical_spacing=0.04,
                        row_heights=[0.9, 0.1] if has_band else [1])
    _band_zones(fig, row=1, col=1, spec=spec)
    fig.add_trace(go.Scatter(x=unit_history["cycle"], y=unit_history["predicted_rul"], mode="lines", name=f"Predicted {spec.rul_short}",
                             line=dict(color=T["accent"], width=2.2),
                             hovertemplate=f"{spec.rul_short} " + "%{y:.1f} " + spec.life_unit + "<extra></extra>"), row=1, col=1)
    last = unit_history.iloc[-1]
    _end_label(fig, last["cycle"], last["predicted_rul"], insights.life(last["predicted_rul"], spec), T["accent"], row=1, col=1)
    if row is not None and "rul_low" in row:
        # Plot the conformal 80% prediction interval as asymmetric error bars on the latest cycle.
        fig.add_trace(go.Scatter(
            x=[row["cycle"]], y=[row["predicted_rul"]], mode="markers", name=f"80% range, latest {spec.time_title.lower()}",
            marker=dict(color=T["accent"], size=8, line=dict(color=T["bg"], width=2)),
            error_y=dict(type="data", symmetric=False, array=[row["rul_high"] - row["predicted_rul"]],
                         arrayminus=[row["predicted_rul"] - row["rul_low"]], color=T["accent"], thickness=1.5, width=8),
            hovertemplate=f"80% range {row['rul_low']:.0f} to {row['rul_high']:.0f} {spec.life_unit}<extra></extra>"), row=1, col=1)
    if has_band:
        fig.add_trace(go.Scatter(
            x=unit_history["cycle"], y=[0] * len(unit_history), mode="markers", name="Risk band per cycle",
            marker=dict(symbol="square", size=6, color=[BAND_COLORS[b] for b in unit_history["risk_band"]]),
            customdata=[BAND_TEXT[b] for b in unit_history["risk_band"]], showlegend=False,
            hovertemplate="band %{customdata}<extra></extra>"), row=2, col=1)
        fig.update_yaxes(visible=False, row=2, col=1)
        fig.update_xaxes(title_text=spec.time_title.lower(), row=2, col=1)
    else:
        fig.update_xaxes(title_text=spec.time_title.lower())
    fig.update_yaxes(title_text=f"predicted {spec.rul_short} ({spec.life_unit})", range=[0, spec.rul_cap + 5], row=1, col=1)
    fig.update_layout(height=height, showlegend=True, margin=dict(t=30, b=40, l=56, r=RIGHT_LABELS))
    return crosshair(fig)


def past_forecasts_chart(past, spec, height=300):
    """One point per earlier analysis of the unit: the forecast made then, with its 80% range, at the age it had."""
    fig = go.Figure()
    _band_zones(fig, spec=spec)
    has_range = past["rul_low"].notna() & past["rul_high"].notna()
    when = pd.to_datetime(past["created_at"]).dt.strftime("%d %b %Y %H:%M")
    fig.add_trace(go.Scatter(
        x=past["cycle"], y=past["predicted_rul"], mode="lines+markers", name="Forecast at each upload",
        line=dict(color=T["accent"], width=1.6, dash="dot"), marker=dict(color=T["accent"], size=9, line=dict(color=T["bg"], width=2)),
        error_y=dict(type="data", symmetric=False, array=(past["rul_high"] - past["predicted_rul"]).where(has_range, 0),
                     arrayminus=(past["predicted_rul"] - past["rul_low"]).where(has_range, 0), color=T["accent"], thickness=1.2, width=6),
        customdata=list(zip(when, past["source"].fillna(""), past["cycles_seen"].fillna(0).astype(int))),
        hovertemplate=f"{spec.rul_short} " + "%{y:.0f} " + spec.life_unit + "<br>%{customdata[0]} · %{customdata[1]}"
                      "<br>%{customdata[2]} " + spec.time_title.lower() + "s of history<extra></extra>"))
    fig.update_xaxes(title_text=f"{spec.time_title.lower()} at upload")
    fig.update_yaxes(title_text=f"predicted {spec.rul_short} ({spec.life_unit})", range=[0, spec.rul_cap + 5])
    fig.update_layout(height=height, showlegend=False, margin=dict(t=20, b=40, l=56, r=RIGHT_LABELS))
    return crosshair(fig)


def health_chart(unit_history, threshold, critical, height=300):
    fig = go.Figure()
    top = max(float(unit_history["health_score"].max()), critical) * 1.15
    _threshold(fig, threshold, f"abnormal >{threshold:.2f}", STATE_COLOR["DEGRADING"], shift=-9)
    _threshold(fig, critical, f"critical >{critical:.2f}", STATE_COLOR["CRITICAL"], shift=9)
    fig.add_trace(go.Scatter(x=unit_history["cycle"], y=unit_history["health_score"], mode="lines", name="Health score",
                             line=dict(color=T["accent_2"], width=2.2),
                             hovertemplate="health %{y:.2f}<extra></extra>"))
    last = unit_history.iloc[-1]
    _end_label(fig, last["cycle"], last["health_score"], f"{last['health_score']:.2f}", T["accent_2"])
    fig.update_layout(height=height, showlegend=False, xaxis_title="cycle", yaxis_title="health score (0 = like new)",
                      yaxis_range=[min(-0.5, float(unit_history["health_score"].min()) - 0.2), top],
                      margin=dict(t=24, b=40, l=56, r=RIGHT_LABELS))
    return crosshair(fig)


def sensor_chart(unit_history, sensors, health=None):
    """Small multiples, one per sensor: raw reading plus 10-cycle mean. With `health`, each modelled sensor
    also gets its healthy baseline (dotted) and its warning level (dashed)."""
    rows = (len(sensors) + 2) // 3
    fig = make_subplots(rows=rows, cols=3, subplot_titles=[describe(s) for s in sensors],
                        vertical_spacing=0.16 / rows, horizontal_spacing=0.06)
    for i, s in enumerate(sensors):
        r, c = i // 3 + 1, i % 3 + 1
        fig.add_trace(go.Scatter(x=unit_history["cycle"], y=unit_history[s], mode="lines", line=dict(color=T["text_3"], width=1),
                                 opacity=0.6, showlegend=False, hoverinfo="skip"), row=r, col=c)
        fig.add_trace(go.Scatter(x=unit_history["cycle"], y=unit_history[s].rolling(10, min_periods=1).mean(), mode="lines",
                                 line=dict(color=T["accent"], width=1.8), showlegend=False,
                                 hovertemplate="cycle %{x}<br>%{y:.2f}<extra>" + s + "</extra>"), row=r, col=c)
        if health is not None and s in health.sensors:
            base = health.mean[s]
            fig.add_hline(y=base, line=dict(color=T["text_2"], width=1, dash="dot"), row=r, col=c)
            fig.add_hline(y=base + 2.4 * health.std[s] * health.direction[s],
                          line=dict(color=STATE_COLOR["WARNING"], width=1, dash="dash"), row=r, col=c)
    fig.update_annotations(font=dict(size=12, color=T["text_2"]), xanchor="left", x=None)
    for i, a in enumerate(fig.layout.annotations):
        a.x = (i % 3) / 3 + 0.005
    fig.update_layout(height=230 * rows, margin=dict(t=36, b=24, l=48, r=8))
    return fig


def sensor_label(sensor):
    """Short axis label: symbol plus plain-language name, e.g. 'Ps30  HPC static press.'"""
    if sensor == "cycle":
        return "Engine age (cycles)"
    code, name = SENSOR_INFO[sensor][:2]
    return f"{code}  {name}"


def factor_chart(factors, x_title, negative_color, positive_color, height=None):
    """Signed SHAP impact per sensor, largest at the top."""
    names = [sensor_label(f["sensor"]) for f in factors][::-1]
    values = [f["impact"] for f in factors][::-1]
    colors = [negative_color if v < 0 else positive_color for v in values]
    lo, hi = min(0.0, *values), max(0.0, *values)
    pad = (hi - lo) * 0.18 or 1.0  # room for the value labels beyond the bar ends
    fig = go.Figure(go.Bar(x=values, y=names, orientation="h", marker=dict(color=colors), width=0.55,
                           text=[f"{v:+.1f}" for v in values], textposition="outside", cliponaxis=False,
                           textfont=dict(family=MONO, size=11, color=T["text_2"]),
                           hovertemplate="%{y}<br>%{x:+.3f}<extra></extra>"))
    fig.add_vline(x=0, line=dict(color=T["line_strong"], width=1))
    fig.update_layout(height=height or 60 + 34 * len(factors), margin=dict(t=8, b=36, l=8, r=16), xaxis_title=x_title,
                      xaxis_range=[lo - (pad if lo < 0 else 0), hi + (pad if hi > 0 else 0)],
                      yaxis=dict(ticks="", tickfont=dict(family="IBM Plex Sans", size=12, color=T["text_2"])))
    return fig


def confusion_chart(matrix, units="engines"):
    labels = [BAND_TEXT[b] for b in RISK_BANDS]
    z = np.asarray(matrix, dtype=float)
    norm = z / np.maximum(z.sum(axis=1, keepdims=True), 1)
    fig = go.Figure(go.Heatmap(
        z=norm, x=labels, y=labels, text=np.asarray(matrix), texttemplate="%{text}", showscale=False,
        textfont=dict(family=MONO, size=13, color=T["text_1"]), xgap=2, ygap=2,
        # capped at a mid blue so white counts keep at least 4.5:1 contrast
        colorscale=[[0, T["surface"]], [0.5, "#3a4650"], [1, "#6d8799"]], zmin=0, zmax=1,
        hovertemplate="true %{y}<br>predicted %{x}<br>%{text} " + units + "<extra></extra>"))
    fig.update_layout(height=360, xaxis_title="predicted band", yaxis_title="true band", yaxis_autorange="reversed",
                      margin=dict(t=8, b=48, l=96, r=8))
    fig.update_xaxes(showgrid=False, ticks="")
    fig.update_yaxes(showgrid=False, ticks="")
    return fig


def ladder_chart(units, limit=None):
    """Fleet RUL forecast: one row per unit, 80% range as a bar, point estimate as a marker."""
    spec = insights.spec_of(units)
    u = units.head(limit) if limit else units
    labels = [spec.unit_id(x) for x in u["unit"]]
    fig = go.Figure()
    _band_zones(fig, axis="x", spec=spec)
    for band, lo, hi in zones(spec):
        # One word per line, so the names of the narrow severe zones never run into each other.
        fig.add_annotation(x=(lo + hi) / 2, y=1.0, yref="paper", yanchor="bottom", showarrow=False,
                           text=BAND_TEXT[band].replace(" ", "<br>"), font=dict(color=BAND_COLORS[band], size=11))
    colors = [STATE_COLOR[s] for s in u["state"]]
    fig.add_trace(go.Bar(
        x=u["rul_high"] - u["rul_low"], base=u["rul_low"], y=labels, orientation="h", name="80% range",
        marker=dict(color=colors, opacity=0.28), width=0.6, hoverinfo="skip"))
    fig.add_trace(go.Scatter(
        x=u["predicted_rul"], y=labels, mode="markers+text", name=f"Predicted {spec.rul_short}",
        text=[f"{v:.0f}" for v in u["predicted_rul"]], textposition="middle right",
        textfont=dict(family=MONO, size=11, color=T["text_2"]),
        marker=dict(color=colors, size=9, symbol="diamond", line=dict(color=T["bg"], width=1)),
        customdata=np.stack([u["unit"], u["rul_low"], u["rul_high"], u["state"].map(STATE_LABEL)], axis=1),
        hovertemplate=f"{spec.unit_title} " + "%{y}<br>" + spec.rul_short + " %{x:.1f} " + spec.life_unit + " (80%: %{customdata[1]:.0f} to %{customdata[2]:.0f})"
                      "<br>%{customdata[3]}<extra></extra>"))
    fig.update_layout(height=max(260, 26 * len(u) + 80), barmode="overlay", showlegend=False, bargap=0.4,
                      margin=dict(t=40, b=40, l=44, r=12), hovermode="closest", clickmode="event+select")
    fig.update_xaxes(title_text=f"{spec.rul_long.lower()} ({spec.life_unit})", range=[0, spec.rul_cap * 1.08 + 2], side="bottom")
    # Every unit named: Plotly otherwise thins category labels to every third or fourth row.
    fig.update_yaxes(autorange="reversed", type="category", tickmode="array", tickvals=labels, ticktext=labels,
                     tickfont=dict(family=MONO, size=11), showgrid=False, ticks="")
    return fig


HEAT_STATES = ("Healthy", "Abnormal", "Critical")
HEAT_COLORS = ("#343434", "#7a6a3a", "#9c4a45")  # muted fills of the status colours, for large areas


def health_heatmap(units, history, threshold, critical, rows=20, window=60, block=5):
    """Health state over the last `window` cycles for the most urgent units, in `block`-cycle steps.

    Each cell is the mean health score of one block, shown as one of three states (healthy, abnormal,
    critical) instead of a continuous scale; the exact score is in the hover.
    """
    spec = insights.spec_of(units)
    top = units.head(rows)["unit"].tolist()
    h = history[history["unit"].isin(top)].copy()
    # Align every unit to cycles before its own latest reading and bin into fixed-width blocks.
    h["rel"] = h["cycle"] - h.groupby("unit")["cycle"].transform("max")
    h = h[h["rel"] > -window]
    h["block"] = -((-h["rel"]) // block) * block  # 0 = the latest block, -5 the one before, ...
    grid = h.pivot_table(index="unit", columns="block", values="health_score").reindex(top)
    score = grid.to_numpy()
    # Discretize block mean scores into 0 (Healthy), 1 (Abnormal), 2 (Critical) for a stepped colorscale.
    state = np.where(np.isnan(score), np.nan, np.where(score > critical, 2, np.where(score > threshold, 1, 0)))
    scale = []
    for i, color in enumerate(HEAT_COLORS):
        scale += [[i / 3, color], [(i + 1) / 3, color]]
    labels = [spec.unit_id(u) for u in grid.index]
    names = np.vectorize(lambda s: "" if np.isnan(s) else HEAT_STATES[int(s)], otypes=[object])(state)
    fig = go.Figure(go.Heatmap(
        z=state, x=grid.columns, y=labels, zmin=-0.5, zmax=2.5, colorscale=scale, xgap=2, ygap=2,
        customdata=np.dstack([score, names]),
        colorbar=dict(tickvals=[0, 1, 2], ticktext=list(HEAT_STATES), thickness=10, len=0.5, y=1, yanchor="top",
                      outlinewidth=0, tickfont=dict(size=11, color=T["text_2"])),
        hovertemplate=f"{spec.unit_title} " + "%{y}<br>%{customdata[1]}, health %{customdata[0]:.2f}<br>"
                      + f"{block} {spec.time_title.lower()}s ending " + "%{x} before latest<extra></extra>"))
    fig.update_layout(height=max(240, 22 * len(top) + 70), margin=dict(t=8, b=44, l=44, r=8))
    fig.update_xaxes(title_text=f"{spec.time_title.lower()}s before latest reading", showgrid=False,
                     tickvals=list(range(0, -window, -10)), ticktext=["now"] + [str(v) for v in range(-10, -window, -10)])
    fig.update_yaxes(autorange="reversed", type="category", tickmode="array", tickvals=labels, ticktext=labels,
                     tickfont=dict(family=MONO, size=11), showgrid=False, ticks="")
    return fig


def step_unit(units, key, delta):
    """Callback for previous/next buttons: move the picker along the urgency order."""
    # Update both the widget-specific key and shared selected_unit with wrap-around indexing.
    options = insights.add_states(units)["unit"].tolist()
    wkey = f"{key}_picker"
    current = st.session_state.get(wkey, st.session_state.get("selected_unit", options[0]))
    i = options.index(current) if current in options else 0
    st.session_state[wkey] = st.session_state["selected_unit"] = options[(i + delta) % len(options)]


def trend_chart(unit_history, row, threshold, critical, height=430):
    """What is changing: predicted RUL (with band zones) above the health score, on one cycle axis."""
    spec = insights.spec_of(row)
    fig = make_subplots(rows=2, cols=1, shared_xaxes=True, vertical_spacing=0.08, row_heights=[0.58, 0.42])
    _band_zones(fig, row=1, col=1, spec=spec)
    if "predicted_rul" in unit_history:
        fig.add_trace(go.Scatter(x=unit_history["cycle"], y=unit_history["predicted_rul"], mode="lines", name=f"Predicted {spec.rul_short}",
                                 line=dict(color=T["accent"], width=2.2),
                                 hovertemplate=f"{spec.rul_short} " + "%{y:.1f} " + spec.life_unit + "<extra></extra>"),
                      row=1, col=1)
        last = unit_history.iloc[-1]
        _end_label(fig, last["cycle"], last["predicted_rul"], insights.life(last["predicted_rul"], spec), T["accent"], row=1, col=1)
    if "rul_low" in row:
        fig.add_trace(go.Scatter(
            x=[row["cycle"]], y=[row["predicted_rul"]], mode="markers", name=f"80% range, latest {spec.time_title.lower()}",
            marker=dict(color=T["accent"], size=8, line=dict(color=T["bg"], width=2)),
            error_y=dict(type="data", symmetric=False, array=[row["rul_high"] - row["predicted_rul"]],
                         arrayminus=[row["predicted_rul"] - row["rul_low"]], color=T["accent"], thickness=1.5, width=8),
            hovertemplate="latest reading, 80%% range %s<extra></extra>" % (
                f"{row['rul_low']:.0f} to {row['rul_high']:.0f}")), row=1, col=1)
    _threshold(fig, threshold, f"abnormal >{threshold:.2f}", STATE_COLOR["DEGRADING"], shift=-9, row=2, col=1)
    _threshold(fig, critical, f"critical >{critical:.2f}", STATE_COLOR["CRITICAL"], shift=9, row=2, col=1)
    fig.add_trace(go.Scatter(x=unit_history["cycle"], y=unit_history["health_score"], mode="lines", name="Health score",
                             line=dict(color=T["accent_2"], width=1.8), hovertemplate="health %{y:.2f}<extra></extra>"),
                  row=2, col=1)
    last = unit_history.iloc[-1]
    _end_label(fig, last["cycle"], last["health_score"], f"{last['health_score']:.2f}", T["accent_2"], row=2, col=1)
    fig.update_yaxes(title_text=f"{spec.rul_short} ({spec.life_unit})", range=[0, spec.rul_cap + 5], row=1, col=1)
    fig.update_yaxes(title_text="health score", row=2, col=1,
                     range=[min(-0.5, float(unit_history["health_score"].min()) - 0.2), max(critical * 1.3, float(unit_history["health_score"].max()) * 1.1)])
    fig.update_xaxes(title_text=spec.time_title.lower(), row=2, col=1)
    fig.update_layout(height=height, margin=dict(t=30, b=40, l=56, r=RIGHT_LABELS))
    return crosshair(fig)


DRIFT_COLORS = {"Critical": STATE_COLOR["CRITICAL"], "Warning": STATE_COLOR["WARNING"], "Elevated": STATE_COLOR["DEGRADING"],
                "Nominal": T["text_3"]}


def band_bars(row, spec):
    """The model's probability for each of the four risk bands, most severe on top, each with its window.
    The predicted band is drawn solid, the others faint."""
    bands = RISK_BANDS[::-1]
    p = [float(row[f"p_{b.lower()}"]) for b in bands]
    labels = [f"{BAND_TEXT[b]}  ·  {insights.band_window(spec, b)}" for b in bands]
    fig = go.Figure(go.Bar(
        x=p, y=labels, orientation="h", width=0.5,
        marker=dict(color=[BAND_COLORS[b] for b in bands], opacity=[1.0 if b == row["risk_band"] else 0.35 for b in bands]),
        text=[insights.chance(v) for v in p], textposition="outside", cliponaxis=False,
        textfont=dict(family=MONO, size=12, color=T["text_1"]), hovertemplate="%{y}<br>%{x:.0%}<extra></extra>"))
    fig.update_layout(height=320, margin=dict(t=8, b=40, l=8, r=48), showlegend=False, xaxis_title="model probability")
    fig.update_xaxes(range=[0, 1.0], tickvals=[0, 0.25, 0.5, 0.75, 1], tickformat=".0%")
    fig.update_yaxes(autorange="reversed", type="category", ticks="", ticklabelstandoff=6, showgrid=False,
                     tickfont=dict(family=SANS_FONT, size=12, color=T["text_2"]))
    return fig


def failure_curve(row, spec, check):
    """Chance of reaching end of life within n life units, for every n up to the at-risk limit, with the
    verdict cut-offs as dashed lines and the chosen check marked."""
    xs = list(range(1, spec.risk_limits["AT_RISK"] + 1))
    ps = [insights.failure_chance(row, n) for n in xs]
    fig = go.Figure()
    for (limit, state, _, _), name in zip(insights.DEFER_LEVELS, ("do not wait", "bring forward", "watch")):
        _threshold(fig, limit, f"{name}  {limit:.0%}", STATE_COLOR[state])
    fig.add_trace(go.Scatter(x=xs, y=ps, mode="lines", line=dict(color=T["accent"], width=2.2),
                             hovertemplate="within %{x} " + spec.life_unit + "<br>%{y:.0%}<extra></extra>"))
    fig.add_vline(x=check, line=dict(color=T["text_3"], width=1, dash="dot"))
    fig.add_trace(go.Scatter(x=[check], y=[ps[check - 1]], mode="markers", hoverinfo="skip",
                             marker=dict(color=T["text_1"], size=10, line=dict(color=T["bg"], width=2))))
    fig.update_layout(height=320, showlegend=False, margin=dict(t=8, b=40, l=56, r=RIGHT_LABELS),
                      xaxis_title=f"{spec.life_unit} from the latest reading", yaxis_title="chance of end of life")
    fig.update_yaxes(range=[0, 1.05], tickformat=".0%")
    return fig


# ---------------------------------------------------------------- engineering views
def crosshair(fig):
    """Oscilloscope-style readout: a dotted cursor across the plot and one hover box per cycle."""
    fig.update_xaxes(showspikes=True, spikemode="across", spikesnap="cursor", spikethickness=1, spikedash="dot",
                     spikecolor=T["text_3"])
    fig.update_layout(hovermode="x unified", spikedistance=-1, hoverdistance=-1)
    return fig


def envelope_chart(history, trained, spec=None, height=300):
    """Operating envelope: the conditions in the file against the conditions the model was trained on."""
    spec = spec or get("turbofan")
    xk, yk, tk = ENVELOPE[spec.key]
    labels = dict(zip(spec.settings, spec.setting_labels))
    cols = [c for c in (xk, yk, tk) if c]
    pts = history[cols + ["condition_known"]].copy()
    for c in cols:
        pts[c] = pts[c].round(2 if pts[c].abs().max() < 10 else 0)
    seen = pts.groupby(cols).agg(cycles=(xk, "size"), known=("condition_known", "all")).reset_index()
    fig = go.Figure()
    size = 10 + 26 * np.sqrt(seen["cycles"] / seen["cycles"].max())
    colors = [T["accent"] if k else STATE_COLOR["CRITICAL"] for k in seen["known"]]
    fig.add_trace(go.Scatter(
        x=seen[xk], y=seen[yk], mode="markers+text" if tk else "markers", name="in this file",
        marker=dict(size=size, color=colors, opacity=0.85, line=dict(color=T["bg"], width=1)),
        text=[f"TRA {t:.0f}" for t in seen[tk]] if tk else None, textposition="middle right",
        textfont=dict(family=MONO, size=10, color=T["text_2"]), cliponaxis=False,
        customdata=np.stack([seen["cycles"], np.where(seen["known"], "trained", "not trained")], axis=1),
        hovertemplate=f"{labels[yk]} " + "%{y}<br>" + f"{labels[xk]} " + "%{x}<br>%{customdata[0]:,} "
                      + f"{spec.time_title.lower()}s" + "<br>condition %{customdata[1]}<extra></extra>"))
    # Training conditions as rings drawn over the data, so a filled dot inside a ring reads as "covered".
    ring_x = [c.get("settings", {}).get(xk, c.get("mach")) for c in trained]
    ring_y = [c.get("settings", {}).get(yk, c.get("altitude_kft")) for c in trained]
    fig.add_trace(go.Scatter(
        x=ring_x, y=ring_y, mode="markers", name="trained conditions",
        marker=dict(size=46, color="rgba(0, 0, 0, 0)", line=dict(color=T["text_3"], width=1)), hoverinfo="skip"))
    fig.update_layout(height=height, showlegend=False, margin=dict(t=8, b=44, l=56, r=60))
    span = lambda v: (min(v), max(v))  # noqa: E731
    xs, ys = span(list(seen[xk]) + [v for v in ring_x if v is not None]), span(list(seen[yk]) + [v for v in ring_y if v is not None])
    pad = lambda lo, hi: max((hi - lo) * 0.15, abs(hi) * 0.08, 0.1)  # noqa: E731
    fig.update_xaxes(title_text=labels[xk], range=[xs[0] - pad(*xs), xs[1] + pad(*xs) * 1.6], zeroline=False)
    fig.update_yaxes(title_text=labels[yk], range=[ys[0] - pad(*ys), ys[1] + pad(*ys)], zeroline=False)
    return fig


def cross_chart(cross, metric="accuracy"):
    """Generalisation matrix: each subset's model (rows) scored on every subset's test fleet (columns)."""
    models = list(cross)
    data = sorted({d for row in cross.values() for d in row})
    z, text, hover = [], [], []
    for m in models:
        zr, tr, hr = [], [], []
        for d in data:
            cell = cross[m].get(d, {})
            v = cell.get(metric)
            known = cell.get("known_conditions", 1.0)
            zr.append(None if v is None or known < 0.5 else v)
            label = "n/a" if v is None else (f"{v:.0%}" if metric == "accuracy" else f"{v:.1f}")
            tr.append(label if known >= 0.5 else f"{label}<br><span style='font-size:9px'>untrained conditions</span>")
            hr.append(f"{m} model on {d} test fleet<br>{label}" + ("" if known >= 0.5 else "<br>conditions it was not trained on"))
        z.append(zr), text.append(tr), hover.append(hr)
    better_high = metric == "accuracy"
    scale = [[0, T["surface"]], [1, "#6d8799"]] if better_high else [[0, "#6d8799"], [1, T["surface"]]]
    fig = go.Figure(go.Heatmap(
        z=z, x=[f"{d} test" for d in data], y=[f"{m} model" for m in models], text=text, texttemplate="%{text}",
        customdata=hover, hovertemplate="%{customdata}<extra></extra>", showscale=False, xgap=2, ygap=2,
        textfont=dict(family=MONO, size=12, color=T["text_1"]), colorscale=scale))
    fig.update_layout(height=70 + 52 * len(models), margin=dict(t=8, b=32, l=96, r=8), plot_bgcolor=T["bg"])
    fig.update_xaxes(showgrid=False, ticks="", side="top")
    fig.update_yaxes(showgrid=False, ticks="", autorange="reversed")
    return fig


# ---------------------------------------------------------------- simple charts (maintainer pages)
def fleet_bars(units, spec):
    """One bar per unit: time left, coloured by condition, value at the bar's end. No ranges, no zones."""
    u = insights.add_states(units).reset_index(drop=True)
    labels = [spec.unit_id(x) for x in u["unit"]]
    fig = go.Figure(go.Bar(
        x=u["predicted_rul"], y=labels, orientation="h", width=0.5 if len(u) > 3 else 0.3,
        marker_color=[STATE_COLOR[s] for s in u["state"]],
        text=[insights.life(v, spec) for v in u["predicted_rul"]], textposition="outside", cliponaxis=False,
        textfont=dict(family=MONO, size=12, color=T["text_1"]),
        hovertemplate=f"{spec.unit_title} " + "%{y}<br>%{x:.0f} " + spec.life_unit + " left<extra></extra>"))
    fig.update_layout(height=max(220, 28 * len(u) + 60), margin=dict(t=8, b=40, l=8, r=70), showlegend=False,
                      xaxis_title=f"{insights.life_word(spec)} left ({spec.life_unit})")
    fig.update_xaxes(range=[0, spec.rul_cap * 1.05])
    fig.update_yaxes(autorange="reversed", type="category", tickmode="array", tickvals=labels, ticktext=labels,
                     tickfont=dict(family=MONO, size=12), showgrid=False, ticks="", ticklabelstandoff=10)
    return fig


def _zone_bands(fig, edges, colors, names):
    """Plain horizontal colour zones with their names on the right: healthy / abnormal / critical, etc."""
    for (lo, hi), color, name in zip(edges, colors, names):
        fig.add_hrect(y0=lo, y1=hi, fillcolor=color, opacity=0.10, line_width=0, layer="below",
                      annotation_text=name, annotation_position="outside right",
                      annotation_font=dict(color=color, size=12))


def simple_health_chart(unit_history, threshold, critical, spec):
    """Health score over the unit's life on three plain zones: healthy, abnormal, critical."""
    h = unit_history["health_score"]
    top = max(float(h.max()), critical) * 1.15
    fig = go.Figure()
    _zone_bands(fig, [(min(-0.5, float(h.min())), threshold), (threshold, critical), (critical, top)],
                [STATE_COLOR["HEALTHY"], STATE_COLOR["DEGRADING"], STATE_COLOR["CRITICAL"]],
                ["Healthy", "Abnormal", "Critical"])
    fig.add_trace(go.Scatter(x=unit_history["cycle"], y=h, mode="lines", line=dict(color=T["text_1"], width=2.4),
                             hovertemplate=f"{spec.time_title} " + "%{x}<br>health %{y:.2f}<extra></extra>"))
    fig.update_layout(height=320, showlegend=False, margin=dict(t=8, b=40, l=48, r=90),
                      xaxis_title=spec.time_title.lower(), yaxis_title="health score (0 = like new)")
    fig.update_yaxes(range=[min(-0.5, float(h.min())), top])
    return fig


def simple_rul_chart(unit_history, spec):
    """Predicted time left at every reading, on the four risk-band zones."""
    fig = go.Figure()
    limits = spec.risk_limits
    edges = [(0, limits["FAILURE_LIKELY"]), (limits["FAILURE_LIKELY"], limits["HIGH_RISK"]),
             (limits["HIGH_RISK"], limits["AT_RISK"]), (limits["AT_RISK"], spec.rul_cap * 1.05)]
    _zone_bands(fig, edges, [BAND_COLORS[b] for b in ("FAILURE_LIKELY", "HIGH_RISK", "AT_RISK", "NORMAL")],
                [BAND_TEXT[b] for b in ("FAILURE_LIKELY", "HIGH_RISK", "AT_RISK", "NORMAL")])
    fig.add_trace(go.Scatter(x=unit_history["cycle"], y=unit_history["predicted_rul"], mode="lines",
                             line=dict(color=T["text_1"], width=2.4),
                             hovertemplate=f"{spec.time_title} " + "%{x}<br>%{y:.0f} " + spec.life_unit + " left<extra></extra>"))
    fig.update_layout(height=320, showlegend=False, margin=dict(t=8, b=40, l=48, r=110),
                      xaxis_title=spec.time_title.lower(), yaxis_title=f"{insights.life_word(spec)} left ({spec.life_unit})")
    fig.update_yaxes(range=[0, spec.rul_cap * 1.05])
    return fig


def reason_text(factor, spec):
    """'HPC static pressure (Ps30) shortened the predicted life by about 24 cycles.'"""
    code, name = SENSOR_INFO[factor["sensor"]][:2] if factor["sensor"] in SENSOR_INFO else ("", "Age")
    what = f"{name} ({code})" if code else f"{spec.time_title} count"
    verb = "shortened" if factor["impact"] < 0 else "lengthened"
    return what, f"{verb.capitalize()} the predicted {insights.life_word(spec)} by about {insights.life(abs(factor['impact']), spec)}."


# ---------------------------------------------------------------- sensor charts
DRIFT_BANDS = [(3.2, "Critical", STATES["CRITICAL"]["color"]), (2.4, "Warning", STATES["WARNING"]["color"]),
               (1.6, "Elevated", STATES["DEGRADING"]["color"])]


def drift_bars(drift, spec, top=None):
    """Every sensor's drift at the latest reading, strongest first, coloured by level, with the level limits."""
    d = drift.head(top) if top else drift
    labels = [f"{n}  ·  {c}" for n, c in zip(d["name"], d["code"])]
    colors = [next((col for lim, _, col in DRIFT_BANDS if z >= lim), T["text_3"]) for z in d["drift"]]
    fig = go.Figure(go.Bar(
        x=d["drift"], y=labels, orientation="h", width=0.6, marker_color=colors,
        text=[f"{z:+.1f}σ" for z in d["drift"]], textposition="outside", cliponaxis=False,
        textfont=dict(family=MONO, size=11, color=T["text_2"]),
        hovertemplate="%{y}<br>%{x:+.2f} standard deviations from healthy<extra></extra>"))
    for lim, _, col in DRIFT_BANDS:  # the three level limits, named by the x-axis ticks below
        fig.add_vline(x=lim, line=dict(color=col, width=1, dash="dot"))
    fig.add_vline(x=0, line=dict(color=T["line_strong"], width=1))
    lo = min(-1.0, float(d["drift"].min()) - 1.2)  # room for the value labels of negative bars
    hi = max(4.0, float(d["drift"].max()) + 0.9)
    fig.update_layout(height=50 + 26 * len(d), margin=dict(t=8, b=44, l=8, r=40), showlegend=False,
                      xaxis_title="drift from a healthy reading (standard deviations)")
    fig.update_xaxes(range=[lo, hi], tickvals=[0, 1.6, 2.4, 3.2], ticktext=["0", "1.6", "2.4", "3.2"],
                     tickfont=dict(size=10))
    fig.update_yaxes(autorange="reversed", type="category", tickmode="array", tickvals=labels, ticktext=labels,
                     tickfont=dict(family=SANS_FONT, size=12, color=T["text_2"]), ticks="", ticklabelstandoff=6)
    return fig


def drift_lines(unit_history, health, sensors, spec, height=320):
    """Drift of up to three sensors over the unit's life, against the three level limits."""
    hist = unit_history.sort_values("cycle")
    z = health.sensor_deviation(hist).rolling(insights.DRIFT_SMOOTHING, min_periods=1).mean()[list(sensors)]
    fig = go.Figure()
    for lim, name, col in DRIFT_BANDS:
        _threshold(fig, lim, f"{name}  {lim}", col)
    for s, color in zip(sensors, (T["accent"], T["accent_2"], T["text_2"])):
        code, name = SENSOR_INFO[s][:2]
        # Code only in the legend so it stays on one line; the full name is in the hover.
        fig.add_trace(go.Scatter(x=hist["cycle"], y=z[s].to_numpy(), mode="lines", name=code, line=dict(color=color, width=2),
                                 hovertemplate=f"{code} {name}" + " %{y:+.1f}σ<extra></extra>"))
    fig.update_layout(height=height, margin=dict(t=30, b=40, l=48, r=RIGHT_LABELS), xaxis_title=spec.time_title.lower(),
                      yaxis_title="drift (standard deviations)")
    fig.update_yaxes(range=[min(-1.0, float(z.min().min()) - 0.3), max(4.0, float(z.max().max()) + 0.4)])
    return crosshair(fig)


def drift_heatmap(unit_history, health, spec, block=5, smoothing=5):
    """Every sensor's drift over the unit's life (rows = sensors, strongest now on top; columns = blocks of readings)."""
    hist = unit_history.sort_values("cycle")
    z = health.sensor_deviation(hist).rolling(smoothing, min_periods=1).mean()
    z.index = hist["cycle"].to_numpy()
    step = max(1, block if len(z) > 60 else 1)
    zb = z.groupby((z.index - z.index.min()) // step * step + z.index.min()).mean()
    order = zb.iloc[-1].sort_values(ascending=False).index
    names = [f"{SENSOR_INFO[s][1]}  ·  {SENSOR_INFO[s][0]}" for s in order]
    t = spec.time_title.lower()
    fig = go.Figure(go.Heatmap(
        z=zb[order].T.to_numpy(), x=zb.index, y=names, zmin=-3.2, zmax=3.2, xgap=2, ygap=2,
        # Diverging: blue = moving away from wear, the surface colour = healthy, then the three drift levels.
        colorscale=[[0, "#5f7889"], [0.5, T["surface"]], [0.75, "#7a6a3a"], [0.875, "#96653c"], [1, "#ad534d"]],
        colorbar=dict(title=dict(text="drift σ", side="top", font=dict(size=11)), thickness=10, outlinewidth=0,
                      tickvals=[-3.2, -1.6, 0, 1.6, 2.4, 3.2], tickfont=dict(family=MONO, size=10)),
        hovertemplate="%{y}<br>" + t + " %{x}<br>drift %{z:+.2f}σ<extra></extra>"))
    fig.update_layout(height=max(260, 24 * len(names) + 80), margin=dict(t=14, b=44, l=8, r=8))
    fig.update_xaxes(title_text=f"{t} ({step}-{t} blocks)" if step > 1 else t, showgrid=False)
    fig.update_yaxes(autorange="reversed", type="category", tickmode="array", tickvals=names, ticktext=names,
                     tickfont=dict(family=SANS_FONT, size=12, color=T["text_2"]), ticks="", showgrid=False, ticklabelstandoff=6)
    return fig


def focus_chart(unit_history, health, sensor, spec, height=400):
    """One sensor in full, on one time axis: its reading (with the healthy baseline and warning level) above its
    drift from healthy (with the three level limits). Two panels, never two scales on one plot."""
    hist = unit_history.sort_values("cycle")
    code, name, unit = SENSOR_INFO[sensor][:3]
    modelled = sensor in health.sensors
    fig = make_subplots(rows=2 if modelled else 1, cols=1, shared_xaxes=True, vertical_spacing=0.1,
                        row_heights=[0.55, 0.45] if modelled else [1])
    t = spec.time_title.lower()
    fig.add_trace(go.Scatter(x=hist["cycle"], y=hist[sensor], mode="lines", name="reading", line=dict(color=T["text_3"], width=1),
                             opacity=0.65, hovertemplate="reading %{y:.2f}<extra></extra>"), row=1, col=1)
    mean = hist[sensor].rolling(10, min_periods=1).mean()
    fig.add_trace(go.Scatter(x=hist["cycle"], y=mean, mode="lines", name=f"10-{t} mean", line=dict(color=T["accent"], width=2.2),
                             hovertemplate="mean %{y:.2f}<extra></extra>"), row=1, col=1)
    _end_label(fig, hist["cycle"].iloc[-1], mean.iloc[-1], f"{mean.iloc[-1]:.2f}", T["accent"], row=1, col=1)
    fig.update_yaxes(title_text=f"{code} ({unit})" if unit else code, row=1, col=1)
    if modelled:
        base = health.mean[sensor]
        _threshold(fig, base, "healthy baseline", T["text_2"], row=1, col=1)
        _threshold(fig, base + 2.4 * health.std[sensor] * health.direction[sensor], "warning level", STATE_COLOR["WARNING"], row=1, col=1)
        z = health.sensor_deviation(hist).rolling(insights.DRIFT_SMOOTHING, min_periods=1).mean()[sensor]
        for lim, level, col in DRIFT_BANDS:
            _threshold(fig, lim, f"{level}  {lim}", col, row=2, col=1)
        fig.add_trace(go.Scatter(x=hist["cycle"], y=z.to_numpy(), mode="lines", name="drift", line=dict(color=T["accent_2"], width=2.2),
                                 hovertemplate="drift %{y:+.2f}σ<extra></extra>"), row=2, col=1)
        _end_label(fig, hist["cycle"].iloc[-1], float(z.iloc[-1]), f"{float(z.iloc[-1]):+.1f}σ", T["accent_2"], row=2, col=1)
        fig.update_yaxes(title_text="drift (σ)", range=[min(-1.0, float(z.min()) - 0.3), max(4.0, float(z.max()) + 0.4)], row=2, col=1)
    fig.update_xaxes(title_text=t, row=2 if modelled else 1, col=1)
    fig.update_layout(height=height if modelled else height * 0.6, showlegend=False, margin=dict(t=18, b=40, l=60, r=RIGHT_LABELS))
    return crosshair(fig)
