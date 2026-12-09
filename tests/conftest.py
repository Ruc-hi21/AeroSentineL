"""Shared pytest fixtures generating synthetic C-MAPSS-formatted fleet telemetry."""

import numpy as np
import pandas as pd
import pytest

from src.config import RAW_COLUMNS, SENSOR_COLS


def make_engines(n_units=4, cycles=40, seed=0):
    """Small synthetic C-MAPSS-shaped data: a few sensors drift as each unit ages."""
    # Use a deterministic RNG so unit tests stay reproducible across runs.
    rng = np.random.default_rng(seed)
    rows = []
    for unit in range(1, n_units + 1):
        for cycle in range(1, cycles + 1):
            # Linear degradation ratio from 1/cycles up to 1.0 at end-of-run.
            wear = cycle / cycles
            # Only sensors with (i % 3) != 0 drift with wear; others stay noisy around 100.
            sensors = [100 + 5 * wear * (i % 3) + rng.normal(0, 0.5) for i in range(len(SENSOR_COLS))]
            # Fixed sea-level-like operating settings [setting_1, setting_2, setting_3].
            rows.append([unit, cycle, 0.0, 0.0, 100.0, *sensors])
    df = pd.DataFrame(rows, columns=RAW_COLUMNS)
    df["sensor_1"] = 518.67  # constant, like the real dataset
    return df


@pytest.fixture
def engines():
    # Default 4-unit x 40-cycle synthetic fleet fixture injected into unit tests.
    return make_engines()
