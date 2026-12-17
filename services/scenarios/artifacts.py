"""UFNS scenario artifact and raster data store (Services Layer).

Provides cached, deterministic access to:
1. Scenario result and comparison JSON artifacts.
2. Depth GeoTIFF reading and array decoding.
3. City-specific DEM, land-sea masks, and GridSpecs.
4. Depth grids and road networks for both synthetic demo and real pilots.

Eliminates circular dependencies between domain services and API layers.
"""

from __future__ import annotations

import gc
import hashlib
import json
import os
import threading
from functools import lru_cache
from pathlib import Path
from typing import Any, Optional

import numpy as np

from services.contracts import (
    CITY_METADATA,
    DEFAULT_CITY,
    GridSpec,
    get_active_city,
)
from services.ingestion.dem import CELL_SIZE_M, DOMAIN_M, GRID_CELLS, ORIGIN_X, ORIGIN_Y
from services.routing.roads import NETWORK
from services.scenarios import MODEL_VERSION
from services.scenarios.profiles import D016_HUMAN_REVIEW, D016_STATUS
from services.scenarios.registry import M5_SCENARIOS

REPO_ROOT = Path(__file__).resolve().parents[2]
DATA_DIR = REPO_ROOT / "data"
ARTIFACT_ROOT = DATA_DIR / "demo" / "m5"
PROCESSED_DIR = DATA_DIR / "processed"

RESULTS_JSON = ARTIFACT_ROOT / "m5_results.json"
COMPARISON_JSON = ARTIFACT_ROOT / "m5_comparison.json"

VALID_SCENARIO_IDS = ("S1", "S2", "S3", "S4")
LEADS = tuple(range(0, 181, 5))


class ArtifactStoreError(Exception):
    """Raised when precomputed scenario artifacts are missing or malformed."""


@lru_cache(maxsize=4)
def _load_json(path: Path) -> dict[str, Any]:
    if not path.exists():
        raise ArtifactStoreError(f"precomputed artifact missing: {path}")
    try:
        with path.open("r", encoding="utf-8") as fh:
            data = json.load(fh)
    except json.JSONDecodeError as exc:
        raise ArtifactStoreError(f"invalid JSON in {path}: {exc}") from exc
    if not isinstance(data, dict):
        raise ArtifactStoreError(f"unexpected JSON structure in {path}")
    return data


def load_results() -> dict[str, dict[str, Any]]:
    """Per-scenario result summaries, keyed by scenario id (S1..S4)."""
    data = _load_json(RESULTS_JSON)
    for sid in VALID_SCENARIO_IDS:
        if sid not in data:
            raise ArtifactStoreError(f"m5_results.json missing scenario {sid}")
    return data


def load_comparison() -> dict[str, Any]:
    """The deterministic M5 comparison artifact (incl. S3/S4 blockage diff)."""
    return _load_json(COMPARISON_JSON)


def scenario_metadata(sid: str) -> dict[str, Any]:
    """Full scenario metadata merged from live definition + precomputed result."""
    if sid not in M5_SCENARIOS:
        return {}
    s = M5_SCENARIOS[sid]
    results = load_results()
    r = results.get(sid, {})
    profile = s.rainfall_profile
    drain = s.drainage_condition
    return {
        "scenario_id": sid,
        "display_name": s.display_name,
        "description": s.description,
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
        "labels": ["SYNTHETIC", "SIMULATED", "PROVISIONAL"],
        "d016_status": D016_STATUS,
        "d016_human_review": D016_HUMAN_REVIEW,
        "model_version": MODEL_VERSION,
        "precomputed": {
            "run_id": r.get("run_id", ""),
            "run_fingerprint": r.get("run_fingerprint", ""),
            "peak_depth_m": r.get("peak_depth_m", 0.0),
            "mean_depth_m": r.get("mean_depth_m", 0.0),
            "max_flooded_area_m2": r.get("max_flooded_area_m2", 0.0),
            "time_to_peak_min": r.get("time_to_peak_min", 0.0),
            "max_drainage_surcharge_m": r.get("max_drainage_surcharge_m", 0.0),
            "wall_seconds": r.get("wall_seconds", 0.0),
            "cpu_seconds": r.get("cpu_seconds", 0.0),
            "peak_rss_mb": r.get("peak_rss_mb", 0.0),
            "snapshot_count": len(r.get("snapshot_inventory", [])),
        },
    }


def grid_metadata(city_key: str | None = None) -> dict[str, Any]:
    """Grid bounds/affine mapping pixels <-> metres <-> cells."""
    active = (city_key or get_active_city()).upper()
    if active != "DEMO":
        city_id = CITY_METADATA.get(active, {}).get("city_id", "mumbai")
        grid_file = PROCESSED_DIR / city_id / "grid_spec.json"
        if grid_file.exists():
            gs = json.loads(grid_file.read_text(encoding="utf-8"))
            b = gs["bounds"]
            return {
                "width": gs["width"],
                "height": gs["height"],
                "cell_size_m": gs["cell_size_m"],
                "crs": gs["crs_wkt_or_epsg"],
                "origin_x": b[0],
                "origin_y": b[1],
                "domain_m": max(b[2] - b[0], b[3] - b[1]),
                "bounds": b,
            }
    return {
        "width": GRID_CELLS,
        "height": GRID_CELLS,
        "cell_size_m": CELL_SIZE_M,
        "crs": "EPSG:32645",
        "origin_x": ORIGIN_X,
        "origin_y": ORIGIN_Y,
        "domain_m": DOMAIN_M,
        "bounds": [ORIGIN_X, ORIGIN_Y, ORIGIN_X + DOMAIN_M, ORIGIN_Y + DOMAIN_M],
    }


@lru_cache(maxsize=512)
def read_depth_tif(tif_path: str) -> np.ndarray:
    """Read a single-band float32 depth GeoTIFF (m) with LRU memory caching."""
    import rasterio

    with rasterio.open(tif_path) as src:
        arr = src.read(1)
    return arr.astype(np.float64)


@lru_cache(maxsize=4)
def load_city_dem_and_mask(city_key: str) -> tuple[np.ndarray, np.ndarray, dict[str, Any]]:
    """Load normalized DEM, land-sea mask, and grid spec for a real city pilot."""
    import rasterio

    dem_path = PROCESSED_DIR / city_key / "dem_normalized.tif"
    mask_path = PROCESSED_DIR / city_key / "land_sea_mask.npy"
    grid_file = PROCESSED_DIR / city_key / "grid_spec.json"
    grid_meta = json.loads(grid_file.read_text(encoding="utf-8")) if grid_file.exists() else {}

    dem = np.zeros((134, 134), dtype=np.float32)
    if dem_path.exists():
        with rasterio.open(dem_path) as src:
            dem = src.read(1).astype(np.float32)

    if mask_path.exists():
        mask = np.load(mask_path).astype(np.uint8)
        if mask.shape != dem.shape:
            mask = None
    else:
        mask = None

    if mask is None:
        # Sea/inactive cells: NoData (-9999 / non-finite) AND open coastal water <= 0.0 m MSL
        # (for Vijayawada inland DEM, min is 5.5 m so all valid cells remain 1; for Mumbai 43.9% sea is <= 0.0 m)
        is_valid = np.isfinite(dem) & (dem > -100.0)
        if city_key.lower() == "mumbai":
            is_valid = is_valid & (dem > 0.0)
        mask = is_valid.astype(np.uint8)

    return dem, mask, grid_meta


_SCENARIO_LOCKS_GUARD = threading.Lock()
_SCENARIO_LOCKS: dict[tuple[str, str], threading.Lock] = {}


def _get_scenario_lock(city_key: str, norm_sid: str) -> threading.Lock:
    key = (city_key.lower(), norm_sid.upper())
    with _SCENARIO_LOCKS_GUARD:
        lock = _SCENARIO_LOCKS.get(key)
        if lock is None:
            lock = threading.Lock()
            _SCENARIO_LOCKS[key] = lock
        return lock


def _scenario_cache_paths(city_key: str, norm_sid: str) -> tuple[Path, Path, Path, Path]:
    from services.scenarios.city_scenarios import get_city_scenarios

    scenarios = get_city_scenarios(city_key.upper())
    spec = scenarios[norm_sid]
    spec_fp = hashlib.sha256(
        json.dumps(
            {
                "hyeto": list(spec.hyetograph_mm_per_h),
                "pat": spec.spatial_pattern,
                "drain": spec.drainage_condition,
                "tail": spec.tailwater_level_m,
                "blk": spec.blockage_fraction,
            },
            sort_keys=True,
        ).encode("utf-8")
    ).hexdigest()[:12]
    cache_dir = PROCESSED_DIR / city_key.lower() / "sim_cache"
    cache_file = cache_dir / f"{norm_sid}_{spec_fp}.npz"
    meta_file = cache_dir / f"{norm_sid}_{spec_fp}_mb.json"
    leads_dir = cache_dir / f"{norm_sid}_{spec_fp}_leads"
    return cache_dir, cache_file, meta_file, leads_dir


@lru_cache(maxsize=16)
def _load_mb_map(meta_path_str: str) -> dict[str, Any]:
    p = Path(meta_path_str)
    if not p.exists():
        return {}
    return json.loads(p.read_text(encoding="utf-8"))


def _split_monolithic_to_leads(cache_file: Path, leads_dir: Path) -> None:
    leads_dir.mkdir(parents=True, exist_ok=True)
    with np.load(cache_file) as npz:
        leads = npz["leads"]
        depths = npz["depths"]
        us = npz["u"]
        vs = npz["v"]
        for i, lv in enumerate(leads):
            l_int = int(lv)
            lead_path = leads_dir / f"L{l_int:03d}.npz"
            if not lead_path.exists():
                np.savez_compressed(
                    lead_path,
                    depth=depths[i].astype(np.float32),
                    u=us[i].astype(np.float32),
                    v=vs[i].astype(np.float32),
                )


def _solve_and_persist_city_scenario(city_key: str, norm_sid: str, cache_dir: Path, cache_file: Path, meta_file: Path, leads_dir: Path) -> dict[int, dict[str, Any]]:
    from services.physics_bridge import solve_inundation_timeseries

    dem, mask, grid_meta = load_city_dem_and_mask(city_key)
    cell_size = float(grid_meta.get("cell_size_m", 30.0))
    bundle = solve_inundation_timeseries(
        dem=dem,
        land_mask=mask,
        city_name=city_key.upper(),
        scenario_id=norm_sid,
        lead_times_min=LEADS,
        cell_size_m=cell_size,
    )
    try:
        cache_dir.mkdir(parents=True, exist_ok=True)
        leads_dir.mkdir(parents=True, exist_ok=True)
        leads_arr = np.array(sorted(bundle.keys()), dtype=np.int32)
        depths_arr = np.stack([bundle[int(l)]["depth"].astype(np.float32) for l in leads_arr], axis=0)
        u_arr = np.stack([bundle[int(l)]["u"].astype(np.float32) for l in leads_arr], axis=0)
        v_arr = np.stack([bundle[int(l)]["v"].astype(np.float32) for l in leads_arr], axis=0)
        mb_map = {str(int(l)): bundle[int(l)]["mass_balance"] for l in leads_arr}
        np.savez_compressed(cache_file, leads=leads_arr, depths=depths_arr, u=u_arr, v=v_arr)
        meta_file.write_text(json.dumps(mb_map, indent=2), encoding="utf-8")
        for i, l_val in enumerate(leads_arr):
            np.savez_compressed(
                leads_dir / f"L{int(l_val):03d}.npz",
                depth=depths_arr[i],
                u=u_arr[i],
                v=v_arr[i],
            )
    except Exception:
        pass
    return bundle


def _snap_lead(lead: int) -> int:
    lead_int = max(0, min(180, int(lead)))
    if lead_int in LEADS:
        return lead_int
    return min(LEADS, key=lambda l: abs(l - lead_int))


@lru_cache(maxsize=24)
def _city_lead_snapshot_cached(city_key: str, norm_sid: str, lead: int) -> dict[str, Any]:
    """Thread-safe, stampede-free loader for ONE (city, scenario, lead) slice (~25ms cold, ~15MB RAM)."""
    snapped = _snap_lead(lead)
    cache_dir, cache_file, meta_file, leads_dir = _scenario_cache_paths(city_key, norm_sid)
    lead_file = leads_dir / f"L{snapped:03d}.npz"
    lock = _get_scenario_lock(city_key, norm_sid)

    with lock:
        if not (lead_file.exists() and meta_file.exists()):
            if cache_file.exists() and meta_file.exists():
                try:
                    _split_monolithic_to_leads(cache_file, leads_dir)
                except Exception:
                    pass
            if not (lead_file.exists() and meta_file.exists()):
                bundle = _solve_and_persist_city_scenario(city_key, norm_sid, cache_dir, cache_file, meta_file, leads_dir)
                return bundle[snapped]

    mb_map = _load_mb_map(str(meta_file))
    with np.load(lead_file) as npz:
        return {
            "depth": npz["depth"].astype(np.float32),
            "u": npz["u"].astype(np.float32),
            "v": npz["v"].astype(np.float32),
            "mass_balance": mb_map.get(str(snapped), {}),
        }


def get_city_lead_snapshot(city_key: str, sid: str, lead: int) -> dict[str, Any]:
    from services.scenarios.city_scenarios import resolve_scenario_id

    norm_sid = resolve_scenario_id(sid)
    return _city_lead_snapshot_cached(city_key.lower(), norm_sid, _snap_lead(lead))


@lru_cache(maxsize=2)
def _city_timeseries_bundle(city_key: str, sid: str) -> dict[int, dict[str, Any]]:
    from services.scenarios.city_scenarios import resolve_scenario_id

    norm_sid = resolve_scenario_id(sid)
    cache_dir, cache_file, meta_file, leads_dir = _scenario_cache_paths(city_key, norm_sid)
    lock = _get_scenario_lock(city_key, norm_sid)

    with lock:
        if cache_file.exists() and meta_file.exists():
            try:
                mb_map = _load_mb_map(str(meta_file))
                with np.load(cache_file) as npz:
                    leads = npz["leads"]
                    depths = npz["depths"]
                    us = npz["u"]
                    vs = npz["v"]
                    bundle: dict[int, dict[str, Any]] = {}
                    for i, lv in enumerate(leads):
                        l_int = int(lv)
                        bundle[l_int] = {
                            "depth": depths[i].astype(np.float32),
                            "u": us[i].astype(np.float32),
                            "v": vs[i].astype(np.float32),
                            "mass_balance": mb_map.get(str(l_int), {}),
                        }
                    return bundle
            except Exception:
                pass
        return _solve_and_persist_city_scenario(city_key, norm_sid, cache_dir, cache_file, meta_file, leads_dir)


def get_velocity_grids(sid: str, lead: int, city_key: str | None = None) -> tuple[np.ndarray, np.ndarray]:
    """Return simulated velocity components (u, v in m/s) matching depth_grid(sid, lead)."""
    active = (city_key or get_active_city()).upper()
    if active != "DEMO":
        city_id = CITY_METADATA.get(active, {}).get("city_id", "mumbai")
        snap = get_city_lead_snapshot(city_id, sid, int(lead))
        return snap["u"], snap["v"]
    d = get_depth_grid(sid, lead, city_key)
    z = np.zeros_like(d, dtype=np.float32)
    return z, z


def get_mass_balance(sid: str, lead: int, city_key: str | None = None) -> dict[str, Any]:
    """Return cumulative hydrologic/hydraulic mass balance ledger at snapshot lead."""
    active = (city_key or get_active_city()).upper()
    if active != "DEMO":
        city_id = CITY_METADATA.get(active, {}).get("city_id", "mumbai")
        snap = get_city_lead_snapshot(city_id, sid, int(lead))
        return dict(snap.get("mass_balance", {}))
    r = load_results()
    sc = r.get("scenarios", {}).get(sid, {})
    return dict(sc.get("mass_balance", {}))


@lru_cache(maxsize=64)
def get_depth_grid(sid: str, lead: int, city_key: str | None = None) -> np.ndarray:
    """Coupled mass-conservation depth grid (m) for one scenario snapshot."""
    active = (city_key or get_active_city()).upper()
    if active != "DEMO":
        city_id = CITY_METADATA.get(active, {}).get("city_id", "mumbai")
        snap = get_city_lead_snapshot(city_id, sid, int(lead))
        return snap["depth"]

    # Synthetic demo fixture
    tif = ARTIFACT_ROOT / sid.lower() / f"depth_t{lead:03d}.tif"
    if not tif.exists():
        tif = ARTIFACT_ROOT / sid / "depth_tifs" / f"depth_{lead:03d}.tif"
    if not tif.exists():
        raise ArtifactStoreError(f"depth GeoTIFF missing for {sid} at lead {lead}: {tif}")
    return read_depth_tif(str(tif))


def get_road_network(city_key: str | None = None) -> dict[str, Any]:
    """Retrieve road network geometry and segments for active city or demo."""
    active = (city_key or get_active_city()).upper()
    if active != "DEMO":
        city_id = CITY_METADATA.get(active, {}).get("city_id", "mumbai")
        road_file = PROCESSED_DIR / city_id / "road_graph.json"
        grid_meta = grid_metadata(active)
        if road_file.exists():
            rg = json.loads(road_file.read_text(encoding="utf-8"))
            nodes = rg.get("nodes", {})
            edges = rg.get("edges", [])
            segments = []
            for e in edges:
                geom = e.get("geometry")
                if not geom:
                    fn = nodes.get(e["from_node"], {})
                    tn = nodes.get(e["to_node"], {})
                    if fn and tn:
                        geom = [[fn["x"], fn["y"]], [tn["x"], tn["y"]]]
                    else:
                        geom = [[grid_meta["origin_x"], grid_meta["origin_y"]], [grid_meta["origin_x"] + 100, grid_meta["origin_y"] + 100]]
                segments.append({
                    "road_id": e["edge_id"],
                    "road_class": e.get("highway", "primary"),
                    "name": e.get("name") or e.get("highway", "Street").replace("_", " ").title(),
                    "length_m": e.get("length_m", 100.0),
                    "baseline_speed_kmh": (
                        60.0
                        if e.get("highway") in ("primary", "trunk", "motorway")
                        else 35.0
                        if e.get("highway") in ("secondary", "tertiary")
                        else 25.0
                    ),
                    "geometry": geom,
                    "source": "OSM_GEOFABRIK_REAL",
                    "status": "REAL_OBSERVED",
                    "fingerprint": e["edge_id"],
                })
            return {
                "source": f"REAL_ROADS_{active}",
                "status": "REAL_OBSERVED",
                "fingerprint": f"fp-{active.lower()}",
                "crs": grid_meta["crs"],
                "grid": grid_meta,
                "segments": segments,
                "segment_count": len(segments),
                "primary_count": sum(1 for s in segments if s["road_class"] in ("primary", "trunk", "motorway")),
                "secondary_count": sum(1 for s in segments if s["road_class"] not in ("primary", "trunk", "motorway")),
                "total_length_m": sum(s["length_m"] for s in segments),
            }
    return NETWORK.to_dict()


def clear_artifact_caches() -> None:
    """Clear all LRU caches for artifact loading and reclaim memory."""
    _load_json.cache_clear()
    _load_mb_map.cache_clear()
    read_depth_tif.cache_clear()
    load_city_dem_and_mask.cache_clear()
    _city_lead_snapshot_cached.cache_clear()
    _city_timeseries_bundle.cache_clear()
    get_depth_grid.cache_clear()
    gc.collect()
