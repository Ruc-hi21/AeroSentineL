"""What AeroSentinel needs to know about a monitored component.

Every component (turbofan, battery cell, engine gearbox, hydraulic system, power electronics) is
described once by a ComponentSpec. The
pipeline, the component-recognition model and the console all read from it, so adding a component
means adding a spec, a data builder and a trained model, not changing the pipeline.

Internally every table uses the same two key columns: `unit` (which engine, cell or bearing) and
`cycle` (its age: engine cycle, discharge cycle or minute of running). Upload files may use the
component's own names for them (`cell`, `bearing`, `minute`), which the reader maps.
"""

from dataclasses import dataclass, field

import numpy as np


@dataclass(frozen=True)
class Channel:
    # Immutable metadata describing a single measured, derived, or setting channel.
    key: str  # column name in the canonical table
    code: str  # short engineering symbol, e.g. "T50", "Cap", "RMSh"
    name: str  # compact name for tight layouts
    description: str  # full plain-language name
    unit: str
    decimals: int
    module: str  # module (part of the component) the reading reports on


@dataclass(frozen=True)
class Profile:
    """A trained model variant within a component (for the turbofan, one per C-MAPSS subset)."""
    key: str
    description: str
    conditions: int  # distinct operating conditions in its training data
    fault_modes: tuple = ()
    train_units: int = 0
    test_units: int = 0


@dataclass(frozen=True)
class Diagnosis:
    """A part whose condition the data labels directly (hydraulic cooler, valve, pump), predicted by
    its own classifier. levels: (value in the data, label, severity 0 nominal .. 3 near failure)."""
    key: str  # label column in the training data
    name: str
    module: str
    levels: tuple


@dataclass(frozen=True)
class ComponentSpec:
    # Central specification binding schemas, thresholds, profiles, and UI labels for one component type.
    key: str
    name: str  # "Turbofan engine"
    unit_title: str  # "Engine"
    unit_plural: str  # "engines"
    id_column: str  # id column name in upload files ("unit", "cell", "bearing")
    time_column: str  # age column name in upload files ("cycle", "minute")
    time_title: str  # "Cycle", "Minute"
    life_unit: str  # unit of RUL: "cycles", "minutes"
    settings: tuple  # operating-setting columns (define operating conditions)
    setting_labels: tuple  # axis labels for the operating-envelope chart, same order as settings
    setting_scale: tuple  # typical span of each setting, for distances between conditions
    reference_settings: tuple  # the condition every reading is corrected to
    channels: tuple  # Channel, ...
    modules: tuple  # (key, name), in physical order
    profiles: dict  # key -> Profile
    rul_cap: int  # early life counts as fully healthy beyond this many life units
    risk_limits: dict  # band -> upper RUL limit, most severe first
    min_history: int  # fewer cycles than this = insufficient data
    baseline_cycles: int  # first N cycles of each training unit = healthy reference
    derived: tuple = ()  # Channels computed from the measured ones (not in upload files)
    settings_as_features: bool = False  # give the models the operating settings when they set the wear rate
    unit_prefix: str = ""  # for labels: "B" + 0005
    unit_digits: int = 3
    actions: dict = field(default_factory=dict)  # wording of suggested actions
    data_note: str = ""  # one line on where the training data comes from
    # Components whose data labels condition, not time to failure, train on a target column instead
    # (hydraulic: remaining condition margin, %). Healthy baseline = rows at the cap when baseline_cycles is 0.
    target: str = ""
    rul_short: str = "RUL"  # what the console calls the prediction
    rul_long: str = "Remaining useful life"
    diagnosis: tuple = ()  # Diagnosis, ... (parts with labelled condition)
    not_assessed: str = ""  # a part the data cannot support, and why (shown in the console)
    group: str = ""  # training column that groups units for validation (hydraulic: test block)

    @property
    def has_life(self):
        """True when the prediction is time to failure (it has an end-of-life window)."""
        return not self.target

    @property
    def label_columns(self):
        # Collect optional target, part-diagnosis, and grouping columns present in training files.
        return [*([self.target] if self.target else []), *(d.key for d in self.diagnosis),
                *([self.group] if self.group else [])]

    @property
    def channel_keys(self):
        # Keys of measured input channels only.
        return [c.key for c in self.channels]

    @property
    def model_channels(self):
        """Channels the models may use: measured plus derived."""
        return [*self.channel_keys, *(c.key for c in self.derived)]

    @property
    def columns(self):
        """Canonical internal column order: unit, cycle, settings, channels."""
        return ["unit", "cycle", *self.settings, *self.channel_keys]

    @property
    def upload_columns(self):
        # External CSV/TXT column order expected in user uploads and raw splits.
        return [self.id_column, self.time_column, *self.settings, *self.channel_keys]

    @property
    def default_profile(self):
        # First registered profile serves as fallback default for this component.
        return next(iter(self.profiles))

    def label(self, unit):
        """'Engine 034', 'Cell B0005', 'Bearing 1_3'."""
        return f"{self.unit_title} {self.unit_id(unit)}"

    def unit_id(self, unit):
        # Format numeric unit id into display notation (e.g. Bearing 1_3 or Cell B0005).
        if self.key == "bearing":  # FEMTO test-bearing naming: condition _ index
            u = int(unit)
            return f"{u // 10}_{u % 10}"
        return f"{self.unit_prefix}{int(unit):0{self.unit_digits}d}"

    def module_name(self, key):
        # Translate internal module key to human-readable module title.
        return dict(self.modules).get(key, key)

    def scale(self):
        # Return setting_scale as a float NumPy array for distance calculations.
        return np.asarray(self.setting_scale, dtype=float)
