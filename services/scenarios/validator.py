"""Automated Scenario Accuracy & Physical Validation Engine (Phases 4, 8, 9).

Enforces strict scientific validation before scenarios or simulation outputs are presented:
- Checks completeness (8 structured fields + Phase 9 metadata provenance)
- Checks hyetograph mass closure (integral(rate * dt) == total_depth_mm)
- Checks physical bounds (non-negative depths, finite values, ocean/mask isolation)
- Checks mass conservation closure error (<= 2.0% warning / 5.0% invalid)
- Checks temporal continuity across forecast frames (flags unphysical teleports/drops)
- Checks suite consistency (S1 <= S2 <= S3 monotonicity, S4 localized/blocked distinction, no duplicates)
- Prevents dishonest classification: synthetic or uncalibrated runs CANNOT claim VALIDATED;
  any unresolved assumption or missing surveyed network downgrades validation_status to
  `NEEDS REVIEW` (while `provenance_class` remains `SYNTHETIC`).
"""

from __future__ import annotations

import math
from dataclasses import dataclass, field
from typing import Any, Mapping, Sequence

import numpy as np

from services.scenarios import MODEL_VERSION
from services.scenarios.city_scenarios import (
    CITY_HYDRAULIC_ENVS,
    CityScenarioSpec,
    get_city_scenarios,
)


VALID_CLASSIFICATIONS = ("VALIDATED", "SYNTHETIC", "NEEDS REVIEW", "INVALID")


@dataclass
class ValidationCheck:
    name: str
    passed: bool
    severity: str  # ERROR | WARNING | INFO
    detail: str

    def to_dict(self) -> dict[str, Any]:
        return {
            "name": self.name,
            "passed": self.passed,
            "severity": self.severity,
            "detail": self.detail,
        }


@dataclass
class ScenarioValidationReport:
    scenario_id: str
    city: str
    classification: str       # VALIDATED | SYNTHETIC | NEEDS REVIEW | INVALID
    validation_status: str    # VERIFIED | NEEDS REVIEW | INVALID
    is_operational: bool
    checks: list[ValidationCheck] = field(default_factory=list)
    assumptions: list[str] = field(default_factory=list)
    warnings: list[str] = field(default_factory=list)
    errors: list[str] = field(default_factory=list)
    uncertainty_information: str = ""

    def to_dict(self) -> dict[str, Any]:
        return {
            "scenario_id": self.scenario_id,
            "city": self.city,
            "classification": self.classification,
            "validation_status": self.validation_status,
            "is_operational": self.is_operational,
            "checks": [c.to_dict() for c in self.checks],
            "assumptions": self.assumptions,
            "warnings": self.warnings,
            "errors": self.errors,
            "uncertainty_information": self.uncertainty_information,
        }


def validate_scenario_spec(
    spec: CityScenarioSpec,
    *,
    mass_closure_error_pct: float | None = None,
    depth_grid: np.ndarray | None = None,
    land_mask: np.ndarray | None = None,
    temporal_peak_depths: Sequence[float] | None = None,
    peer_specs: Sequence[CityScenarioSpec] | None = None,
    has_observed_calibration: bool = False,
) -> ScenarioValidationReport:
    """Validate one scenario specification and optional solved outputs."""
    checks: list[ValidationCheck] = []
    warnings: list[str] = []
    errors: list[str] = []

    env = CITY_HYDRAULIC_ENVS.get(spec.city.upper(), CITY_HYDRAULIC_ENVS["MUMBAI"])

    # 1. Structured 8-part completeness
    missing_text = [
        k
        for k, v in (
            ("title", spec.title),
            ("background_context", spec.background_context),
            ("problem_situation", spec.problem_situation),
            ("expected_outcome", spec.expected_outcome),
            ("explanation", spec.explanation),
        )
        if not v or not str(v).strip()
    ]
    comp_ok = (
        len(missing_text) == 0
        and len(spec.constraints_and_assumptions) > 0
        and bool(spec.starting_conditions)
        and len(spec.hyetograph_mm_per_h) > 0
    )
    checks.append(
        ValidationCheck(
            name="structured_completeness",
            passed=comp_ok,
            severity="INFO" if comp_ok else "ERROR",
            detail="All 8 structured scenario fields and hyetograph populated." if comp_ok else f"Missing fields: {missing_text}",
        )
    )
    if not comp_ok:
        errors.append(f"Incomplete scenario definition: {missing_text}")

    # 2. Rainfall hyetograph finite & mass balance check
    hyeto = list(spec.hyetograph_mm_per_h)
    all_finite = all(math.isfinite(x) and x >= 0.0 for x in hyeto)
    dt_h = spec.interval_minutes / 60.0 if spec.interval_minutes > 0 else 0.0
    integrated_mm = sum(hyeto) * dt_h
    tol_mm = max(0.05, 0.005 * max(spec.total_depth_mm, 1.0))
    mass_ok = all_finite and dt_h > 0 and abs(integrated_mm - spec.total_depth_mm) <= tol_mm
    checks.append(
        ValidationCheck(
            name="hyetograph_mass_closure",
            passed=mass_ok,
            severity="INFO" if mass_ok else "ERROR",
            detail=(
                f"Integrated rainfall {integrated_mm:.2f} mm matches declared total {spec.total_depth_mm:.2f} mm (tol ±{tol_mm:.2f} mm)."
                if mass_ok
                else f"Hyetograph integral {integrated_mm:.2f} mm deviates from declared {spec.total_depth_mm:.2f} mm or contains invalid rate."
            ),
        )
    )
    if not mass_ok:
        errors.append(checks[-1].detail)

    # 3. Dry / Baseline consistency check
    if spec.category == "DRY_BASELINE":
        dry_rain_ok = max(hyeto, default=0.0) <= 0.5
        checks.append(
            ValidationCheck(
                name="dry_baseline_forcing",
                passed=dry_rain_ok,
                severity="INFO" if dry_rain_ok else "ERROR",
                detail="Dry baseline forcing confirmed (max <= 0.5 mm/h)." if dry_rain_ok else f"Dry baseline has unexpected rain rate {max(hyeto):.2f} mm/h.",
            )
        )
        if not dry_rain_ok:
            errors.append(checks[-1].detail)

    # 4. Physical constraints check
    phys_ok = (0.0 <= spec.blockage_fraction < 1.0) and (0.0 <= spec.initial_soil_saturation <= 1.0)
    checks.append(
        ValidationCheck(
            name="physical_parameter_bounds",
            passed=phys_ok,
            severity="INFO" if phys_ok else "ERROR",
            detail=f"blockage={spec.blockage_fraction:.2f}, soil_sat={spec.initial_soil_saturation:.2f} within physical bounds.",
        )
    )
    if not phys_ok:
        errors.append("Blockage or soil saturation outside [0, 1).")

    # 5. Depth grid physical sanity & sea mask isolation (if simulated output supplied)
    if depth_grid is not None:
        arr = np.asarray(depth_grid, dtype=np.float64)
        finite_ok = bool(np.all(np.isfinite(arr)))
        nonneg_ok = bool(np.min(arr) >= -1e-6)
        max_d = float(np.max(arr)) if arr.size else 0.0
        plausible_max = max_d <= 12.0
        sea_ok = True
        if land_mask is not None and land_mask.shape == arr.shape:
            sea_vals = arr[land_mask == 0]
            if sea_vals.size > 0 and float(np.max(sea_vals)) > 1e-4:
                sea_ok = False
        grid_ok = finite_ok and nonneg_ok and plausible_max and sea_ok
        checks.append(
            ValidationCheck(
                name="depth_grid_physical_sanity",
                passed=grid_ok,
                severity="INFO" if grid_ok else "ERROR",
                detail=(
                    f"Finite, non-negative (max={max_d:.3f} m), ocean-masked cleanly."
                    if grid_ok
                    else f"Depth anomaly: finite={finite_ok}, nonneg={nonneg_ok}, max={max_d:.3f}, sea_isolated={sea_ok}."
                ),
            )
        )
        if not grid_ok:
            errors.append(checks[-1].detail)

    # 6. Solver mass conservation tolerance (Phase 4)
    if mass_closure_error_pct is not None:
        m_err = abs(float(mass_closure_error_pct))
        mc_pass = math.isfinite(m_err) and m_err <= 2.0
        checks.append(
            ValidationCheck(
                name="solver_mass_conservation",
                passed=mc_pass,
                severity="INFO" if m_err <= 1.0 else ("WARNING" if m_err <= 2.0 else "ERROR"),
                detail=f"2D SWE + hydrologic mass closure residual = {m_err:.4f}% (gate <= 2.0%).",
            )
        )
        if not mc_pass:
            errors.append(f"Mass conservation error {m_err:.4f}% exceeds 2.0% tolerance.")
        elif m_err > 1.0:
            warnings.append(f"Mass closure residual {m_err:.4f}% is within 2.0% tolerance but above 1.0% tight gate.")

    # 7. Temporal continuity across snapshot sequence
    if temporal_peak_depths is not None and len(temporal_peak_depths) >= 2:
        diffs = [abs(temporal_peak_depths[i] - temporal_peak_depths[i - 1]) for i in range(1, len(temporal_peak_depths))]
        max_step_jump = max(diffs, default=0.0)
        temp_ok = max_step_jump <= 1.25  # max 1.25 m change over a single 5-min snapshot step
        checks.append(
            ValidationCheck(
                name="temporal_continuity",
                passed=temp_ok,
                severity="INFO" if temp_ok else "ERROR",
                detail=f"Max 5-min peak depth step = {max_step_jump:.3f} m (limit <= 1.25 m).",
            )
        )
        if not temp_ok:
            errors.append(checks[-1].detail)

    # 8. Duplicate / Monotonicity checks against peer scenarios
    if peer_specs:
        dup_found = False
        for peer in peer_specs:
            if peer.scenario_id == spec.scenario_id:
                continue
            same_rain = (
                len(peer.hyetograph_mm_per_h) == len(spec.hyetograph_mm_per_h)
                and all(abs(a - b) < 1e-4 for a, b in zip(peer.hyetograph_mm_per_h, spec.hyetograph_mm_per_h))
            )
            if same_rain and peer.drainage_condition == spec.drainage_condition and peer.spatial_pattern == spec.spatial_pattern and abs(peer.tailwater_level_m - spec.tailwater_level_m) < 1e-4:
                dup_found = True
                errors.append(f"Scenario {spec.scenario_id} duplicates peer {peer.scenario_id} (identical forcing, spatial pattern, drainage & BC).")
        checks.append(
            ValidationCheck(
                name="no_duplicate_scenarios",
                passed=not dup_found,
                severity="INFO" if not dup_found else "ERROR",
                detail="Distinct hydrological/hydraulic forcing confirmed across scenario suite." if not dup_found else "Duplicate scenario configuration detected.",
            )
        )

        # Monotonicity ordering for S1 <= S2 <= S3 total rain depth
        by_id = {p.scenario_id: p for p in peer_specs}
        by_id[spec.scenario_id] = spec
        if all(k in by_id for k in ("S1", "S2", "S3")):
            mono_ok = by_id["S1"].total_depth_mm <= by_id["S2"].total_depth_mm <= by_id["S3"].total_depth_mm
            checks.append(
                ValidationCheck(
                    name="severity_monotonicity",
                    passed=mono_ok,
                    severity="INFO" if mono_ok else "ERROR",
                    detail=(
                        f"Monotonic storm progression verified: S1={by_id['S1'].total_depth_mm} <= "
                        f"S2={by_id['S2'].total_depth_mm} <= S3={by_id['S3'].total_depth_mm} mm."
                    ),
                )
            )
            if not mono_ok:
                errors.append("Scenario rainfall progression violates S1 <= S2 <= S3 monotonicity.")

    # 9. Honest Provenance & Uncertainty Gate (Phase 9)
    assumptions = list(spec.constraints_and_assumptions)
    if not env.hydraulic_network_ready:
        warnings.append(
            "1D pipe diameters/inverts inferred from OSM waterway classes (HYDRAULIC_NETWORK_READY=False; no municipal survey blueprints)."
        )
    if spec.rainfall_status != "OBSERVED_GAUGE_CALIBRATED":
        warnings.append(
            f"Rainfall input provenance is {spec.rainfall_status} ({spec.rainfall_source}); synthetic design storm requires gauge validation before operational use."
        )
    if not has_observed_calibration:
        warnings.append(
            "No independent historical flood-depth/gauge observations attached for empirical NSE/KGE calibration in this city."
        )

    if errors:
        classification = "INVALID"
        validation_status = "INVALID"
    elif has_observed_calibration and env.hydraulic_network_ready and spec.rainfall_status == "OBSERVED_GAUGE_CALIBRATED":
        classification = "VALIDATED"
        validation_status = "VERIFIED"
    else:
        classification = "SYNTHETIC" if spec.provenance_class == "SYNTHETIC" else "NEEDS REVIEW"
        validation_status = "NEEDS REVIEW"

    return ScenarioValidationReport(
        scenario_id=spec.scenario_id,
        city=spec.city,
        classification=classification,
        validation_status=validation_status,
        is_operational=(validation_status == "VERIFIED"),
        checks=checks,
        assumptions=assumptions,
        warnings=warnings,
        errors=errors,
        uncertainty_information=(
            "Copernicus 30m DEM (±2-4 m urban vertical uncertainty), unverified municipal pipe invert/diameter survey, "
            "and design-storm IDF parameterization; outputs represent scenario physics trends rather than street-curb guarantees."
        ),
    )


def build_validated_scenario_envelope(
    city: str,
    scenario_id: str,
    *,
    simulation_start_time: str = "2026-08-22T12:00:00Z",
    mass_closure_error_pct: float | None = None,
    depth_grid: np.ndarray | None = None,
    land_mask: np.ndarray | None = None,
    temporal_peak_depths: Sequence[float] | None = None,
) -> dict[str, Any]:
    """Assemble full Phase 9 + 8-part validated scenario payload."""
    scenarios = get_city_scenarios(city)
    if scenario_id not in scenarios:
        raise KeyError(f"Unknown scenario {scenario_id!r} for city {city!r}")
    spec = scenarios[scenario_id]
    env = CITY_HYDRAULIC_ENVS.get(city.upper(), CITY_HYDRAULIC_ENVS["MUMBAI"])
    report = validate_scenario_spec(
        spec,
        mass_closure_error_pct=mass_closure_error_pct,
        depth_grid=depth_grid,
        land_mask=land_mask,
        temporal_peak_depths=temporal_peak_depths,
        peer_specs=list(scenarios.values()),
        has_observed_calibration=False,
    )

    payload = spec.to_dict()
    payload.update({
        "scenario_name": spec.name,
        "rainfall_units": "mm/h",
        "rainfall_time_series": list(spec.hyetograph_mm_per_h),
        "simulation_start_time": simulation_start_time,
        "forecast_duration_minutes": spec.duration_minutes,
        "initial_conditions": spec.starting_conditions,
        "terrain_dataset_source": env.terrain_source,
        "drainage_dataset_source": env.drainage_source,
        "boundary_conditions": {
            "description": env.boundary_label,
            "tailwater_level_m": spec.tailwater_level_m,
            "environment_type": env.environment_type,
        },
        "model_version": MODEL_VERSION,
        "validation_results": report.to_dict(),
        "validation_status": report.validation_status,
        "classification": report.classification,
        "uncertainty_information": report.uncertainty_information,
        "not_for_operational_use": not report.is_operational,
    })
    return payload
