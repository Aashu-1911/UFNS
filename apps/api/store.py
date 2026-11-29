"""M6 result store — reads precomputed M5 artifacts for DEMO & validated city scenarios for MUMBAI/VIJAYAWADA."""

from __future__ import annotations

import json
from functools import lru_cache
from pathlib import Path
from typing import Any

from services.contracts import get_active_city
from services.scenarios import MODEL_VERSION
from services.scenarios.city_scenarios import get_city_scenarios, resolve_scenario_id
from services.scenarios.profiles import D016_HUMAN_REVIEW, D016_STATUS
from services.scenarios.registry import M5_SCENARIOS
from services.scenarios.validator import build_validated_scenario_envelope

REPO_ROOT = Path(__file__).resolve().parents[2]
ARTIFACT_ROOT = REPO_ROOT / "data" / "demo" / "m5"

RESULTS_JSON = ARTIFACT_ROOT / "m5_results.json"
COMPARISON_JSON = ARTIFACT_ROOT / "m5_comparison.json"

VALID_SCENARIO_IDS = ("S1", "S2", "S3", "S4")


class StoreError(Exception):
    """Raised when the precomputed artifacts are missing or malformed."""


@lru_cache(maxsize=1)
def _load_json(path: Path) -> dict[str, Any]:
    if not path.exists():
        raise StoreError(f"precomputed artifact missing: {path}")
    try:
        with path.open("r", encoding="utf-8") as fh:
            data = json.load(fh)
    except json.JSONDecodeError as exc:
        raise StoreError(f"invalid JSON in {path}: {exc}") from exc
    if not isinstance(data, dict):
        raise StoreError(f"unexpected JSON structure in {path}")
    return data


def load_results() -> dict[str, dict[str, Any]]:
    """Per-scenario result summaries, keyed by scenario id (S1..S4)."""
    data = _load_json(RESULTS_JSON)
    for sid in VALID_SCENARIO_IDS:
        if sid not in data:
            raise StoreError(f"m5_results.json missing scenario {sid}")
    return data


def load_comparison() -> dict[str, Any]:
    """The deterministic M5 comparison artifact (incl. S3/S4 blockage diff)."""
    return _load_json(COMPARISON_JSON)


def _scenario_def(sid: str):
    if sid not in M5_SCENARIOS:
        return None
    return M5_SCENARIOS[sid]


def scenario_metadata(sid: str) -> dict[str, Any]:
    """Full scenario metadata merged with 8-part spec + validation status."""
    sid_norm = resolve_scenario_id(sid)
    active = get_active_city()

    if active != "DEMO":
        specs = get_city_scenarios(active)
        if sid_norm not in specs:
            return {}
        env = build_validated_scenario_envelope(active, sid_norm)
        spec = specs[sid_norm]
        return {
            **env,
            "display_name": spec.name,
            "description": spec.background_context,
            "rainfall_profile": {
                "profile_id": f"{active}_{sid_norm}_IDF",
                "total_depth_mm": spec.total_depth_mm,
                "temporal_resolution_minutes": spec.interval_minutes,
                "intensities_mmh": list(spec.hyetograph_mm_per_h),
                "review_status": "PROVISIONAL",
                "source": spec.rainfall_source,
            },
            "rainfall_profile_id": f"{active}_{sid_norm}_IDF",
            "drainage_condition": {
                "condition_id": spec.drainage_condition,
                "status": spec.drainage_condition,
                "blockage_fraction": spec.blockage_fraction,
                "tailwater_level_m": spec.tailwater_level_m,
            },
            "duration_minutes": spec.duration_minutes,
            "start_time": env["simulation_start_time"],
            "snapshot_interval_minutes": 5,
            "extent_threshold_m": 0.05,
            "assumptions": list(spec.constraints_and_assumptions),
            "limitations": [env["uncertainty_information"]],
            "provenance": spec.rainfall_source,
            "dataset_status": "SYNTHETIC",
            "d016_status": D016_STATUS,
            "d016_human_review": D016_HUMAN_REVIEW,
            "labels": ["SYNTHETIC", "SIMULATED", "PROVISIONAL", env["validation_status"]],
        }

    s = _scenario_def(sid_norm)
    if s is None:
        return {}
    results = load_results()
    r = results.get(sid_norm, {})
    profile = s.rainfall_profile
    drain = s.drainage_condition
    validated_env = build_validated_scenario_envelope("DEMO", sid_norm)
    return {
        "scenario_id": sid_norm,
        "display_name": s.display_name,
        "description": s.description,
        "title": validated_env["title"],
        "background_context": validated_env["background_context"],
        "starting_conditions": validated_env["starting_conditions"],
        "problem_situation": validated_env["problem_situation"],
        "constraints_and_assumptions": validated_env["constraints_and_assumptions"],
        "expected_outcome": validated_env["expected_outcome"],
        "explanation": validated_env["explanation"],
        "validation_status": validated_env["validation_status"],
        "validation_results": validated_env["validation_results"],
        "classification": validated_env["classification"],
        "uncertainty_information": validated_env["uncertainty_information"],
        "rainfall_profile": profile.to_dict(),
        "rainfall_profile_id": profile.profile_id,
        "rainfall_status": s.rainfall_status,
        "drainage_condition": drain.to_dict(),
        "duration_minutes": s.duration_minutes,
        "start_time": s.start_time.isoformat(),
        "coupling_timestep_s": s.coupling_timestep_s,
        "snapshot_interval_minutes": s.snapshot_interval_minutes,
        "surface_config_fingerprint": s.surface_config_fingerprint,
        "swmm_fixture_fingerprint": s.swmm_fixture_fingerprint,
        "scenario_fingerprint": s.fingerprint,
        "extent_threshold_m": s.extent_threshold_m,
        "assumptions": list(s.assumptions),
        "limitations": list(s.limitations),
        "provenance": s.provenance_note,
        "model_version": MODEL_VERSION,
        "engine_version": r.get("engine_version", ""),
        "run_id": r.get("run_id", ""),
        "dataset_status": "SYNTHETIC",
        "d016_status": D016_STATUS,
        "d016_human_review": D016_HUMAN_REVIEW,
        "labels": ["SYNTHETIC", "SIMULATED", "PROVISIONAL"],
        "not_for_operational_use": True,
    }


def scenario_result(sid: str) -> dict[str, Any]:
    """Authoritative ScenarioResult for one scenario (city-aware)."""
    sid_norm = resolve_scenario_id(sid)
    active = get_active_city()

    if active != "DEMO":
        from datetime import datetime, timedelta, timezone
        specs = get_city_scenarios(active)
        if sid_norm not in specs:
            return {}
        spec = specs[sid_norm]
        t0 = datetime(2026, 8, 22, 12, 0, tzinfo=timezone.utc)
        snaps = [
            {
                "lead_minutes": l,
                "valid_time": (t0 + timedelta(minutes=l)).isoformat().replace("+00:00", "Z"),
            }
            for l in range(0, 181, 5)
        ]
        env = build_validated_scenario_envelope(active, sid_norm)
        return {
            "scenario_id": sid_norm,
            "city": active,
            "display_name": spec.name,
            "snapshot_inventory": snaps,
            "extent_threshold_m": 0.05,
            "validation_status": env["validation_status"],
            "validation_results": env["validation_results"],
            "classification": env["classification"],
            "not_for_operational_use": True,
            "d016_status": D016_STATUS,
            "d016_human_review": D016_HUMAN_REVIEW,
        }

    results = load_results()
    r = results.get(sid_norm)
    if r is None:
        return {}
    out = dict(r)
    out["snapshot_inventory"] = [
        {k: v for k, v in snap.items() if k != "depth_asset_uri"}
        for snap in r.get("snapshot_inventory", [])
    ]
    out["d016_status"] = D016_STATUS
    out["d016_human_review"] = D016_HUMAN_REVIEW
    out["not_for_operational_use"] = True
    return out


def list_scenarios() -> list[dict[str, Any]]:
    """Scenario list with 8-part spec and explicit validation status."""
    active = get_active_city()
    if active != "DEMO":
        specs = get_city_scenarios(active)
        out: list[dict[str, Any]] = []
        for sid in VALID_SCENARIO_IDS:
            spec = specs[sid]
            env = build_validated_scenario_envelope(active, sid)
            out.append({
                **env,
                "display_name": spec.name,
                "rainfall_profile_id": f"{active}_{sid}_IDF",
                "rainfall_total_mm": spec.total_depth_mm,
                "dataset_status": "SYNTHETIC",
                "d016_status": D016_STATUS,
                "labels": ["SYNTHETIC", "SIMULATED", "PROVISIONAL", env["validation_status"]],
            })
        return out

    results = load_results()
    out = []
    for sid in VALID_SCENARIO_IDS:
        s = _scenario_def(sid)
        r = results.get(sid, {})
        if s is None:
            continue
        env = build_validated_scenario_envelope("DEMO", sid)
        out.append({
            "scenario_id": sid,
            "display_name": s.display_name,
            "title": env["title"],
            "category": env["category"],
            "background_context": env["background_context"],
            "starting_conditions": env["starting_conditions"],
            "problem_situation": env["problem_situation"],
            "constraints_and_assumptions": env["constraints_and_assumptions"],
            "expected_outcome": env["expected_outcome"],
            "explanation": env["explanation"],
            "validation_status": env["validation_status"],
            "validation_results": env["validation_results"],
            "classification": env["classification"],
            "uncertainty_information": env["uncertainty_information"],
            "rainfall_profile_id": s.rainfall_profile.profile_id,
            "rainfall_total_mm": s.rainfall_profile.total_depth_mm,
            "rainfall_status": s.rainfall_status,
            "drainage_condition": s.drainage_condition.status.value,
            "drainage_fingerprint": s.drainage_condition.inp_fingerprint,
            "peak_depth_m": r.get("peak_depth_m"),
            "max_flooded_area_m2": r.get("max_flooded_area_m2"),
            "mass_gate": (r.get("mass_ledger") or {}).get("gate"),
            "scenario_fingerprint": s.fingerprint,
            "dataset_status": "SYNTHETIC",
            "d016_status": D016_STATUS,
            "labels": ["SYNTHETIC", "SIMULATED", "PROVISIONAL"],
        })
    return out


def s3s4_comparison() -> dict[str, Any]:
    """S3/S4 paired comparison for DEMO or city scenario comparison for active city."""
    active = get_active_city()
    if active != "DEMO":
        specs = get_city_scenarios(active)
        return {
            "comparison": {
                "city": active,
                "s3_total_depth_mm": specs["S3"].total_depth_mm,
                "s4_total_depth_mm": specs["S4"].total_depth_mm,
                "s3_pattern": specs["S3"].spatial_pattern,
                "s4_pattern": specs["S4"].spatial_pattern,
                "s3_drainage": specs["S3"].drainage_condition,
                "s4_drainage": specs["S4"].drainage_condition,
                "note": "S3 models a synoptic basin-wide 50-yr storm; S4 models a localized moving convective cloudburst + 50% drain blockage.",
            },
            "comparability_controls": {
                "shared_dem_grid": True,
                "shared_tailwater_m": specs["S3"].tailwater_level_m == specs["S4"].tailwater_level_m,
            },
            "model_version": MODEL_VERSION,
            "d016_status": D016_STATUS,
            "d016_human_review": D016_HUMAN_REVIEW,
            "labels": ["SYNTHETIC", "SIMULATED", "PROVISIONAL", "NEEDS REVIEW"],
        }

    comp = load_comparison()
    return {
        "comparison": comp.get("s3s4_blockage_comparison", {}),
        "comparability_controls": comp.get("comparability_controls", {}),
        "model_version": comp.get("model_version", MODEL_VERSION),
        "d016_status": D016_STATUS,
        "d016_human_review": D016_HUMAN_REVIEW,
        "labels": ["SYNTHETIC", "SIMULATED", "PROVISIONAL"],
    }


def snapshot_timeline(sid: str) -> list[dict[str, Any]]:
    """Per-snapshot timeline for one scenario (lead-aligned)."""
    r = scenario_result(sid)
    return r.get("snapshot_inventory", [])


def artifact_tif_path(sid: str, lead_minutes: int) -> Path:
    """Derive the depth GeoTIFF path for a scenario/lead (no client paths)."""
    timeline = snapshot_timeline(sid)
    known_leads = {snap["lead_minutes"] for snap in timeline}
    if lead_minutes not in known_leads:
        raise KeyError(f"lead {lead_minutes} not in {sid} snapshot inventory")
    return ARTIFACT_ROOT / sid.lower() / f"depth_t{lead_minutes:03d}.tif"
