"""Loading, validation, cleaning, RUL labels and the engine-unit split.

All tests run on synthetic data so no disk files are required.
"""

import io

import numpy as np
import pandas as pd
import pytest

from src.config import RAW_COLUMNS, SENSOR_COLS
from src.data.loader import read_sensor_file
from src.data.validation import validate_dataset
from src.errors import InvalidDataError
from src.preprocessing.cleaning import clean_data
from src.preprocessing.labeling import add_rul, split_by_unit
from tests.conftest import make_engines


def test_reads_raw_text_and_csv(engines):  # TEST-D-001
    # Both headerless whitespace-delimited C-MAPSS text and headered CSV must yield RAW_COLUMNS.
    raw_text = engines.to_csv(sep=" ", header=False, index=False)
    assert list(read_sensor_file(io.StringIO(raw_text)).columns) == RAW_COLUMNS  # column order matters
    csv_bytes = io.BytesIO(engines.to_csv(index=False).encode())
    assert read_sensor_file(csv_bytes).shape == engines.shape


def test_wrong_column_count_is_rejected():  # TEST-D-002
    # Space-separated inputs not matching the 26-column C-MAPSS schema raise InvalidDataError.
    with pytest.raises(InvalidDataError, match="Expected 26 columns"):
        read_sensor_file(io.StringIO("1 2 3\n4 5 6\n"))


def test_empty_file_is_rejected():  # TEST-D-003
    # Whitespace-only files must fail validation early rather than returning an empty DataFrame.
    with pytest.raises(InvalidDataError):
        read_sensor_file(io.StringIO("   "))


def test_missing_columns_are_reported(engines):  # TEST-D-004
    # Dropping a required sensor column must identify the missing column name in the error.
    with pytest.raises(InvalidDataError, match="sensor_11"):
        validate_dataset(engines.drop(columns=["sensor_11"]), SENSOR_COLS)


def test_validation_warns_about_fixable_problems(engines):  # TEST-D-006
    # Non-numeric sensor cells produce a warning (not a hard error) because cleaning can coerce/impute them.
    engines = engines.astype({"sensor_2": object})
    engines.loc[0, "sensor_2"] = "bad"
    report = validate_dataset(engines, SENSOR_COLS)
    assert report["units"] == 4
    assert any("non-numeric" in w for w in report["warnings"])


def test_cleaning_handles_duplicates_missing_and_bad_types(engines):  # TEST-D-008
    # Inject a string value, a NaN sensor reading, a NaN unit ID (unrecoverable row), and a duplicate row.
    dirty = engines.astype({"sensor_2": object})
    dirty.loc[3, "sensor_2"] = "not a number"
    dirty.loc[5, "sensor_3"] = np.nan
    dirty.loc[7, "unit"] = np.nan
    dirty = pd.concat([dirty, dirty.iloc[[10]]])

    clean, report = clean_data(dirty)
    # Duplicate (unit, cycle) and invalid-unit rows are dropped; missing sensor cells are interpolated/filled.
    assert report["dropped_duplicates"] == 1
    assert report["dropped_invalid_rows"] == 1
    assert clean.isna().sum().sum() == 0
    assert clean["sensor_2"].dtype.kind == "f"
    assert clean.duplicated(subset=["unit", "cycle"]).sum() == 0


def test_rul_is_capped_and_zero_at_last_cycle(engines):  # TEST-D-005
    # Piecewise-linear RUL labeling caps early healthy cycles and hits 0 at each unit's final cycle.
    labeled = add_rul(engines, cap=25)
    assert labeled["rul"].max() == 25
    last = labeled.groupby("unit")["cycle"].idxmax()
    assert (labeled.loc[last, "rul"] == 0).all()


def test_split_never_shares_units():  # TEST-D-007
    # Group split keeps all cycles of a given unit exclusively in either train or validation (no leakage).
    df = make_engines(n_units=10)
    train, val = split_by_unit(df, test_size=0.2, seed=1)
    assert set(train["unit"]).isdisjoint(val["unit"])
    assert val["unit"].nunique() == 2
    assert len(train) + len(val) == len(df)


def test_fleet_summary_metrics():
    # Minimal sanity check for fleet row and unique-unit counts.
    df = pd.DataFrame({"unit": [1, 1, 2, 2], "cycle": [1, 2, 1, 2]})
    from src.preprocessing.cleaning import summarize_fleet_data
    summary = summarize_fleet_data(df)
    assert summary["total_records"] == 4
    assert summary["unique_units"] == 2
