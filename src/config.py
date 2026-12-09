"""Project-wide settings. Change values here, not inside the modules."""

from pathlib import Path

# Paths
ROOT = Path(__file__).resolve().parents[1]  # repo root; parents[0]=src, parents[1]=repo
RAW_DATA_DIR = ROOT / "data" / "raw"  # raw downloaded training/test datasets
SAMPLES_DIR = ROOT / "data" / "samples"  # one-unit demo files, built by scripts/make_samples.py
MODELS_DIR = ROOT / "models"  # versioned serialized model artifacts directory
REPORTS_DIR = ROOT / "reports"  # evaluation metrics, predictions, and figures directory

# Dataset & reproducibility
# The four NASA C-MAPSS subsets. Conditions = distinct operating conditions (altitude, Mach,
# throttle) the engines fly through; fault modes = which modules degrade.
SUBSETS = {
    "FD001": {"conditions": 1, "fault_modes": ("HPC",), "train_engines": 100, "test_engines": 100},
    "FD002": {"conditions": 6, "fault_modes": ("HPC",), "train_engines": 260, "test_engines": 259},
    "FD003": {"conditions": 1, "fault_modes": ("HPC", "Fan"), "train_engines": 100, "test_engines": 100},
    "FD004": {"conditions": 6, "fault_modes": ("HPC", "Fan"), "train_engines": 249, "test_engines": 248},
}
DATASET = "FD001"  # default subset (sample fleet, scripts, tests)
# Model used for a file whose name does not say which subset it is, by its number of conditions. From the
# cross-subset benchmark (reports/benchmark.json): the FD003 model scores 94% risk accuracy on FD001 test engines
# and 92% on FD003; the FD004 model scores 93% on FD002 and 90% on FD004. Single-condition models cannot score
# multi-condition data at all.
AUTO_SUBSET = {"single": "FD003", "multi": "FD004"}
# The console's sample files: held-out units the models never saw in training, one failing and one healthy per
# component (two of each for the turbofan: one flying at a single operating condition, one at six). Each holds one
# unit's history from its first record. (profile, unit, state, before): `before` cuts the unit's full
# run-to-failure record that many time steps before its end of life; None keeps the unit as in the test file.
SAMPLE_SET = [
    ("FD001", 34, "failing", None), ("FD004", 135, "failing", None),
    ("FD001", 89, "healthy", None), ("FD004", 232, "healthy", None),
    ("PCOE", 44, "failing", 4), ("PCOE", 6, "healthy", 45),
    ("FEMTO", 17, "failing", 3), ("FEMTO", 24, "healthy", 50),
    ("UCI", 143, "failing", None), ("UCI", 131, "healthy", None),
    ("IGBT", 3, "failing", 2), ("IGBT", 3, "healthy", 46),
]
MODEL_VERSION = "v4"  # v4: turbofan, battery and bearing models behind a component-recognition model
SEED = 42  # global RNG seed for reproducible splits, clustering, tuning, and XGBoost training

# Raw C-MAPSS columns (26 per row)
ID_COLS = ["unit", "cycle"]  # entity identifier and monotonic time index
SETTING_COLS = [f"setting_{i}" for i in range(1, 4)]  # 3 operational settings (altitude, Mach, throttle)
SENSOR_COLS = [f"sensor_{i}" for i in range(1, 22)]  # sensor_1..sensor_21 per C-MAPSS spec
RAW_COLUMNS = ID_COLS + SETTING_COLS + SENSOR_COLS  # canonical 26-column C-MAPSS header order

# Labeling & split
RUL_CAP = 125  # early-life cycles treated as equally healthy (piecewise-linear target)
TEST_SIZE = 0.2  # fraction of engine units held out for validation

# Sensor selection
CONSTANT_STD_THRESHOLD = 0.01  # sensors with lower std carry no signal

# Component health analysis
BASELINE_CYCLES = 30  # first N cycles of each training engine = healthy reference
HEALTH_SMOOTHING = 5  # rolling window used to smooth the health score
ABNORMAL_QUANTILE = 0.99  # health score above this baseline quantile = abnormal
# Health score above this multiple of the abnormal threshold = critical. On FD001 validation
# units the threshold is ~1.0 and engines within 15 cycles of failure have a median score ~3.
CRITICAL_HEALTH_MULTIPLE = 2.0
RANGE_MARGIN = 0.1  # readings beyond training min/max by this share of the range are flagged

# Feature engineering (all causal: a feature at cycle t only uses cycles <= t of the same unit).
# Chosen by GroupKFold CV on the training engines. v2 (FD001 only): going from one 30-cycle window
# to multi-scale stats, trends and drift raised CV risk accuracy 0.889 -> 0.946 and cut CV RUL RMSE
# 15.3 -> 8.9 cycles. v3 adds 60/90-cycle windows for the noisier multi-condition subsets; 3-fold
# CV RUL RMSE (v2 windows -> these): FD001 9.05 -> 8.81, FD002 10.20 -> 9.33, FD003 8.73 -> 8.68,
# FD004 11.32 -> 10.91 cycles.
ROLLING_WINDOW = 30  # sensor-trend smoothing in sensor scoring; shorter unit histories are flagged for review
ROLLING_WINDOWS = (5, 15, 30, 60)  # rolling mean / std
EWM_ALPHAS = (0.05, 0.1, 0.3)  # exponentially weighted means: slow to fast memory
SLOPE_WINDOWS = (15, 30, 50, 90)  # least-squares trend of each sensor over the last N cycles
BASELINE_CYCLES_PER_UNIT = 15  # drift = smoothed reading minus the unit's own first-N-cycle mean
DRIFT_SMOOTHING = 5  # rolling mean window applied before subtracting per-unit baseline

# Risk bands, most severe first: a unit falls in the first band whose RUL limit it is <= to.
# These limits are a design choice, not a validated standard.
RISK_BANDS = ["NORMAL", "AT_RISK", "HIGH_RISK", "FAILURE_LIKELY"]  # ordered class labels (0..3)
RISK_LIMITS = {"FAILURE_LIKELY": 15, "HIGH_RISK": 30, "AT_RISK": 60}  # upper RUL thresholds per risk band
LOW_CONFIDENCE = 0.6  # risk predictions with lower probability are flagged for review
# Risk = (1 - blend) * classifier probabilities + blend * band probabilities implied by the RUL
# regressor (Gaussian with this sd around its prediction). blend is picked by CV during training.
RISK_BLEND_GRID = (0.0, 0.25, 0.5, 0.75, 1.0)  # candidate weights searched during CV calibration
RISK_BLEND_SIGMA = 8.0  # cycles; Gaussian std dev around point RUL prediction

# Training
# 0 = use default XGBoost params (~20 s). On FD001, 20 Optuna trials took ~4 min
# and changed validation RMSE by < 0.1, so tuning is opt-in: --trials 20
OPTUNA_TRIALS = 0  # default trial count (0 disables Optuna search)
CV_FOLDS = 3  # GroupKFold splits for optional Optuna tuning
REPORT_CV_FOLDS = 5  # GroupKFold splits for the reported CV metrics and the blend choice
RUL_INTERVAL = (0.1, 0.9)  # quantile pair yielding the 80% prediction interval

# Explainability
TOP_K_FACTORS = 5  # top SHAP sensors returned per unit in the dashboard
