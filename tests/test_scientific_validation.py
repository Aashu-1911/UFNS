"""Phase 8 — Automated Scientific, Hydrological & Scenario Accuracy Test Suite.

Covers all 17 physical/validation categories:
 1. Zero-rainfall baseline
 2. Uniform rainfall analytical closure
 3. Localized convective cloudburst spatial concentration
 4. Monotonic increasing intensity
 5. Drainage capacity exceedance & blockage amplification
 6. High-tide downstream tailwater restriction
 7. Low-tide free boundary drainage
 8. Surface depression ponding & hill-shedding
 9. Soil infiltration variation
10. Global mass conservation (C++20 Audusse SWE & Python fallback)
11. Non-negative water depths & coastal sea masking
12. Downslope flood wave propagation
13. Road passability (h & D*V stability envelope)
14. Conservative missing flood/sensor data handling
15. Validator catching broken/contradictory/duplicate scenarios & honest provenance
16. City-switching isolation (Mumbai vs Vijayawada vs DEMO)
17. Deterministic repeated simulation reproducibility
"""

from __future__ import annotations

import ctypes
import numpy as np
import pytest
from fastapi.testclient import TestClient

from apps.api import city_api, impacts
from apps.api.app import app
from services.physics_bridge import (
    _numpy_transient_timeseries,
    solve_inundation_2d,
    solve_inundation_timeseries,
)
from services.rainfall.city_idf import synthesize_alternating_block_hyetograph
from services.routing.policy import evaluate_segment_hazard
from services.scenarios.artifacts import clear_artifact_caches, get_depth_grid
from services.scenarios.city_scenarios import (
    CityScenarioSpec,
    get_city_scenarios,
)
from services.scenarios.validator import (
    build_validated_scenario_envelope,
    validate_scenario_spec,
)

client = TestClient(app)


def _flat_basin_dem(h: int = 30, w: int = 30, elev: float = 10.0) -> tuple[np.ndarray, np.ndarray]:
    """Flat domain walled around perimeter (edges high) for exact analytical closed-bowl mass test."""
    dem = np.full((h, w), elev, dtype=np.float32)
    dem[0, :] = elev + 20.0
    dem[-1, :] = elev + 20.0
    dem[:, 0] = elev + 20.0
    dem[:, -1] = elev + 20.0
    mask = np.ones((h, w), dtype=np.uint8)
    return dem, mask


def _call_cpp_custom(
    dem: np.ndarray,
    mask: np.ndarray,
    hyeto_mmh: list[float],
    *,
    spatial_mode: int = 0,
    drain_cap_mmh: float = 0.0,
    tailwater_m: float = -10.0,
    k_sat_ms: float = 1.0e-9,
    psi_theta: float = 0.0,
    dep_storage_m: float = 0.0,
    imperv_frac: float = 1.0,
    leads: tuple[int, ...] = (0, 30, 60),
):
    from services.physics_bridge import _CPP_LIB, _HAS_TIMESERIES_CPP, MassBalanceReportStruct

    assert _HAS_TIMESERIES_CPP and _CPP_LIB is not None
    height, width = dem.shape
    dem_c = np.ascontiguousarray(dem, dtype=np.float32)
    mask_c = np.ascontiguousarray(mask, dtype=np.uint8)
    hy_c = np.ascontiguousarray(hyeto_mmh, dtype=np.float32)
    ld_c = np.ascontiguousarray(leads, dtype=np.int32)
    n_l = len(leads)
    out_d = np.zeros(n_l * width * height, dtype=np.float32)
    out_u = np.zeros(n_l * width * height, dtype=np.float32)
    out_v = np.zeros(n_l * width * height, dtype=np.float32)
    rpts = (MassBalanceReportStruct * n_l)()

    rc = _CPP_LIB.ufns_solve_inundation_timeseries(
        dem_c.ctypes.data,
        mask_c.ctypes.data,
        ctypes.c_int(width),
        ctypes.c_int(height),
        ctypes.c_float(30.0),
        hy_c.ctypes.data,
        ctypes.c_int(len(hy_c)),
        ctypes.c_int(15),
        ctypes.c_int(spatial_mode),
        ctypes.c_float(0.35),
        ctypes.c_float(0.70),
        ctypes.c_float(0.65),
        ctypes.c_float(0.35),
        ctypes.c_float(0.22),
        ctypes.c_float(drain_cap_mmh),
        ctypes.c_float(tailwater_m),
        ctypes.c_float(k_sat_ms),
        ctypes.c_float(psi_theta),
        ctypes.c_float(dep_storage_m),
        ctypes.c_float(imperv_frac),
        ld_c.ctypes.data,
        ctypes.c_int(n_l),
        out_d.ctypes.data,
        out_u.ctypes.data,
        out_v.ctypes.data,
        rpts,
    )
    assert rc == 0
    return (
        out_d.reshape((n_l, height, width)),
        out_u.reshape((n_l, height, width)),
        out_v.reshape((n_l, height, width)),
        rpts,
    )


def test_01_zero_rainfall_baseline():
    """Dry domain under 0 mm rainfall must stay completely dry (zero spurious water)."""
    dem, mask = _flat_basin_dem()
    d, _, _, rpts = _call_cpp_custom(dem, mask, [0.0] * 4, leads=(0, 30, 60))
    assert float(np.max(d)) == 0.0
    assert rpts[-1].total_rainfall_m3 == 0.0
    assert rpts[-1].mass_closure_error_pct == 0.0


def test_02_uniform_rainfall_analytical_volume():
    """30 mm/h uniform rain for 1 hr on closed impervious basin -> ~0.030 m uniform depth."""
    dem, mask = _flat_basin_dem(24, 24, elev=10.0)
    d, _, _, rpts = _call_cpp_custom(
        dem, mask, [30.0] * 4, drain_cap_mmh=0.0, imperv_frac=1.0, k_sat_ms=1e-9, leads=(0, 60)
    )
    interior = d[1, 3:-3, 3:-3]
    mean_d = float(np.mean(interior))
    assert 0.025 <= mean_d <= 0.035
    assert rpts[1].mass_closure_error_pct < 0.05


def test_03_localized_cloudburst_concentration():
    """Moving convective cloudburst cell must concentrate deeper rain under track than outer margin."""
    dem = np.full((60, 60), 10.0, dtype=np.float32)
    mask = np.ones((60, 60), dtype=np.uint8)
    d_conv, _, _, _ = _call_cpp_custom(
        dem, mask, [100.0] * 4, spatial_mode=1, drain_cap_mmh=0.0, imperv_frac=1.0, leads=(0, 30, 60)
    )
    d_unif, _, _, _ = _call_cpp_custom(
        dem, mask, [100.0] * 4, spatial_mode=0, drain_cap_mmh=0.0, imperv_frac=1.0, leads=(0, 30, 60)
    )
    # Convective center peaks > uniform; corner far from cell path stays < uniform
    assert float(np.max(d_conv[1])) > float(np.max(d_unif[1])) * 1.25
    assert float(d_conv[1, 2, 57]) < float(d_unif[1, 2, 57]) * 0.50


def test_04_increasing_rainfall_monotonic():
    """Higher intensity forcing on identical domain yields monotonically higher flood volume."""
    dem, mask = _flat_basin_dem(20, 20, elev=10.0)
    vols = []
    for rate in (0.0, 25.0, 60.0, 110.0):
        d, _, _, _ = _call_cpp_custom(dem, mask, [rate] * 4, drain_cap_mmh=10.0, imperv_frac=0.8, leads=(0, 60))
        vols.append(float(np.sum(d[1])))
    assert vols[0] <= vols[1] < vols[2] < vols[3]


def test_05_drainage_capacity_exceedance_and_blockage():
    """Halving 1D drainage capacity (blocked conduits) increases retained surface flood volume."""
    dem, mask = _flat_basin_dem(20, 20, elev=10.0)
    d_clean, _, _, _ = _call_cpp_custom(dem, mask, [60.0] * 4, drain_cap_mmh=30.0, imperv_frac=1.0, leads=(0, 60))
    d_block, _, _, _ = _call_cpp_custom(dem, mask, [60.0] * 4, drain_cap_mmh=10.0, imperv_frac=1.0, leads=(0, 60))
    assert float(np.sum(d_block[1])) > float(np.sum(d_clean[1])) * 1.5


def test_06_07_high_tide_vs_low_tide_boundary():
    """High tailwater (spring tide) slows drainage compared to low tide on low-elevation coast."""
    dem = np.full((24, 24), 1.5, dtype=np.float32)  # coastal 1.5m ward
    mask = np.ones((24, 24), dtype=np.uint8)
    mask[:, -1] = 0  # Arabian Sea eastern/coastal border

    d_low, _, _, _ = _call_cpp_custom(
        dem, mask, [50.0] * 4, drain_cap_mmh=25.0, tailwater_m=0.2, imperv_frac=1.0, leads=(0, 60)
    )
    d_high, _, _, _ = _call_cpp_custom(
        dem, mask, [50.0] * 4, drain_cap_mmh=25.0, tailwater_m=2.3, imperv_frac=1.0, leads=(0, 60)
    )
    assert float(np.mean(d_high[1][mask == 1])) > float(np.mean(d_low[1][mask == 1]))


def test_08_surface_depression_ponding():
    """Overland flow sheds off high rim into low central sink pit."""
    yy, xx = np.mgrid[0:30, 0:30]
    dist = np.hypot(xx - 15.0, yy - 15.0)
    dem = (10.0 + 0.3 * dist).astype(np.float32)
    mask = np.ones((30, 30), dtype=np.uint8)
    d, _, _, _ = _call_cpp_custom(dem, mask, [50.0] * 4, drain_cap_mmh=0.0, imperv_frac=1.0, leads=(0, 60))
    assert float(d[1, 15, 15]) > float(d[1, 3, 3]) * 2.0


def test_09_infiltration_variation():
    """Pervious high-Ksat soil loses more runoff to infiltration than low-Ksat impervious soil."""
    dem, mask = _flat_basin_dem(20, 20)
    d_imp, _, _, _ = _call_cpp_custom(
        dem, mask, [40.0] * 4, k_sat_ms=1e-7, psi_theta=0.01, imperv_frac=0.95, leads=(0, 60)
    )
    d_perv, _, _, rpts_perv = _call_cpp_custom(
        dem, mask, [40.0] * 4, k_sat_ms=2.0e-5, psi_theta=0.05, imperv_frac=0.10, leads=(0, 60)
    )
    assert float(np.sum(d_imp[1])) > float(np.sum(d_perv[1]))
    assert rpts_perv[1].total_infiltration_m3 > 0.0


def test_10_mass_conservation_cpp_and_numpy():
    """Both C++20 Audusse SWE and NumPy fallback must conserve global volume within <= 0.5%."""
    dem, mask = _flat_basin_dem(20, 20, elev=12.0)
    mask[10:12, -2:] = 0  # mixed coastal outflow border
    _, _, _, rpts = _call_cpp_custom(dem, mask, [80.0] * 4, drain_cap_mmh=15.0, tailwater_m=1.0, leads=(0, 30, 60))
    assert rpts[1].mass_closure_error_pct < 0.25
    assert rpts[2].mass_closure_error_pct < 0.25

    spec = get_city_scenarios("VIJAYAWADA")["S3"]
    py_res = _numpy_transient_timeseries(dem, mask, spec, 30.0, (0, 30, 60))
    assert py_res[60]["mass_balance"]["mass_closure_error_pct"] < 0.5


def test_11_non_negative_and_sea_masking():
    """Solved water depths are finite, >= 0.0, and strictly 0.0 on masked ocean cells."""
    dem = np.full((24, 24), 4.0, dtype=np.float32)
    dem[:, :8] = -3.0
    mask = (dem > 0.0).astype(np.uint8)
    d, _, _, _ = _call_cpp_custom(dem, mask, [100.0] * 4, drain_cap_mmh=10.0, tailwater_m=1.5, leads=(0, 60))
    assert np.all(np.isfinite(d))
    assert float(np.min(d)) >= 0.0
    assert float(np.max(d[:, :, :8])) == 0.0


def test_12_flood_propagation_downslope():
    """Tilted ramp carries rain runoff downslope into lower elevation boundary cells."""
    yy, xx = np.mgrid[0:24, 0:40]
    dem = (30.0 - xx * 0.5).astype(np.float32)  # slopes West (30m) -> East (10.5m)
    mask = np.ones((24, 40), dtype=np.uint8)
    d, u, _, _ = _call_cpp_custom(dem, mask, [80.0, 80.0, 0.0, 0.0], drain_cap_mmh=0.0, imperv_frac=1.0, leads=(0, 30, 60))
    # Depth accumulation near east slope end exceeds upper west rim after rainfall stops
    assert float(np.mean(d[2, :, -6:-2])) > float(np.mean(d[2, :, 2:6]))
    assert float(np.mean(u[1, :, 10:30])) > 0.0  # positive eastward downhill velocity


def test_13_road_passability_depth_and_dv_hazard():
    """Enforce both h <= 0.15/0.30 m and D*V <= 0.35 m2/s hazard limits for LIGHT_VEHICLE."""
    safe = evaluate_segment_hazard(0.08, 0.5, has_valid_data=True, vehicle_profile="LIGHT_VEHICLE")
    assert safe["is_passable"] and safe["classification"] == "LOW_IMPACT"

    caution = evaluate_segment_hazard(0.20, 0.5, has_valid_data=True, vehicle_profile="LIGHT_VEHICLE")
    assert caution["is_passable"] and caution["classification"] == "CAUTION"

    # High velocity makes shallow 0.20 m water unsafe because D*V = 0.20 * 2.5 = 0.50 > 0.35 m2/s!
    fast_hazard = evaluate_segment_hazard(0.20, 2.5, has_valid_data=True, vehicle_profile="LIGHT_VEHICLE")
    assert not fast_hazard["is_passable"]
    assert fast_hazard["classification"] == "IMPASSABLE"


def test_14_missing_sensor_and_flood_data_conservative():
    """Missing flood raster coverage MUST mark road UNSAFE_MISSING_DATA / UNKNOWN_HAZARD."""
    unk = evaluate_segment_hazard(None, 0.0, has_valid_data=False)
    assert not unk["is_passable"]
    assert unk["classification"] == "UNKNOWN_HAZARD"
    assert unk["passability"] == "UNSAFE_MISSING_DATA"

    # NWP status must NOT fabricate VALIDATED/REAL_OBSERVED when GRIB2/NetCDF absent
    r_nwp = client.get("/api/v1/nwp/status").json()
    assert r_nwp["real_data_available"] is False
    assert r_nwp["status"] != "VALIDATED"

    # Radar prewarm must never label synthetic frame as SourceType.REAL
    from services.nowcast.providers import SourceType
    from services.nowcast.providers.radar_provider import RadarRainfallProvider
    rp = RadarRainfallProvider()
    obs = rp.prewarm_radar_buffer()
    assert obs.source_type == SourceType.SYNTHETIC


def test_15_scenario_validator_catches_errors_and_never_fakes_validated():
    """Validator detects hyetograph mismatches, ocean flooding, and downgrades synthetic runs to NEEDS REVIEW."""
    env = build_validated_scenario_envelope("MUMBAI", "S3")
    assert env["validation_status"] == "NEEDS REVIEW"
    assert env["classification"] == "SYNTHETIC"
    assert env["not_for_operational_use"] is True
    assert all(k in env for k in ("title", "background_context", "starting_conditions", "problem_situation", "constraints_and_assumptions", "expected_outcome", "explanation"))

    # Inject corrupted hyetograph mismatch -> must classify as INVALID
    bad_spec = get_city_scenarios("VIJAYAWADA")["S2"]
    corrupt = CityScenarioSpec(**{**bad_spec.__dict__, "total_depth_mm": 999.0})
    rpt_bad = validate_scenario_spec(corrupt)
    assert rpt_bad.validation_status == "INVALID"
    assert rpt_bad.classification == "INVALID"

    # Inject negative depth + ocean leakage -> must classify as INVALID
    grid = np.zeros((10, 10), dtype=np.float64)
    mask = np.ones((10, 10), dtype=np.uint8)
    mask[:, :2] = 0
    grid[0, 0] = 0.45  # ocean flooded!
    grid[5, 5] = -0.10  # negative!
    rpt_grid = validate_scenario_spec(bad_spec, depth_grid=grid, land_mask=mask)
    assert rpt_grid.validation_status == "INVALID"

    # Fix: alternating-block hyetograph closes strictly on total_depth_mm and never leaves index 0 = 0.0
    hy = synthesize_alternating_block_hyetograph(140.0, 180, 15, "mumbai", 50.0)
    assert hy[0] > 0.0
    assert abs(sum(hy) * 0.25 - 140.0) < 0.05


def test_16_city_switching_isolation():
    """Switching cities resets state, enforces exact planar road counts (2270 Vijayawada / 15874 Mumbai), and never mixes parameters."""
    try:
        r_vj = client.post("/api/v1/city/switch", json={"city_id": "VIJAYAWADA"})
        assert r_vj.status_code == 200
        act_vj = client.get("/api/v1/city/active").json()
        assert act_vj["active_city"] == "VIJAYAWADA"
        assert act_vj["metadata"]["road_edges"] == 2270
        assert act_vj["metadata"]["drainage_conduits"] == 253
        assert act_vj["metadata"]["crs"] == "EPSG:32644"

        fr_vj = client.get("/api/v1/scenarios/S1/frame?lead=60").json()
        assert fr_vj["city"] == "VIJAYAWADA"
        assert fr_vj["metrics"]["impassable_roads_count"] == 0
        assert fr_vj["metrics"]["rainfall_rate_mmh"] == 0.0

        r_mum = client.post("/api/v1/city/switch", json={"city_id": "MUMBAI"})
        assert r_mum.status_code == 200
        act_mum = client.get("/api/v1/city/active").json()
        assert act_mum["active_city"] == "MUMBAI"
        assert act_mum["metadata"]["road_edges"] == 15874
        assert act_mum["metadata"]["crs"] == "EPSG:32643"

        fr_s4 = client.get("/api/v1/scenarios/S4/frame?lead=90").json()
        assert fr_s4["city"] == "MUMBAI"
        assert fr_s4["metrics"]["mass_closure_error_pct"] < 1.0
        assert fr_s4["metrics"]["peak_depth_m"] > 0.5
        assert fr_s4["validation"]["validation_status"] == "NEEDS REVIEW"
    finally:
        client.post("/api/v1/city/switch", json={"city_id": "DEMO"})


def test_17_reproducibility_and_s3_s4_non_inversion():
    """Repeated simulation runs are deterministic and artifacts fallback no longer inverts S3/S4."""
    dem, mask = _flat_basin_dem(20, 20)
    a, mb_a = solve_inundation_2d(dem, mask, "S4", 60)
    b, mb_b = solve_inundation_2d(dem, mask, "S4", 60)
    assert np.array_equal(a, b)
    assert mb_a == mb_b

    # Verify fallback depth_grid for real city never gives S3 higher drainage blockage than S4
    clear_artifact_caches()
    d_s3 = get_depth_grid("S3", 90, city_key="VIJAYAWADA")
    d_s4 = get_depth_grid("S4", 90, city_key="VIJAYAWADA")
    # S4 localized convective cloudburst core peak exceeds broad S3 at peak minute 90
    assert float(np.max(d_s4)) >= float(np.max(d_s3))


def test_18_real_city_connected_safe_routing_and_detours():
    """Planar road graph connects real city corridors, detours around flooded links, and rejects impassable floods."""
    try:
        # 1. Mumbai S3 t=65: Bandra Terminus -> BKC baseline crosses >0.30m water, flood_aware detours safely
        assert client.post("/api/v1/city/switch", json={"city_id": "MUMBAI"}).status_code == 200
        res_detour = client.post(
            "/api/v1/routes",
            json={
                "scenario_id": "S3",
                "lead": 65,
                "origin": [274500.0, 2108500.0],
                "destination": [277400.0, 2108800.0],
                "mode": "flood_aware",
                "vehicle_profile": "LIGHT_VEHICLE",
            },
        )
        assert res_detour.status_code == 200
        d = res_detour.json()
        assert d["route_found"] is True
        assert d["safety_status"] == "SAFE"
        assert d["baseline"]["is_passable"] is False
        assert d["baseline"]["max_flood_depth_m"] > 0.30
        assert d["max_encountered_depth_m"] <= 0.30
        assert d["total_distance_m"] > d["baseline"]["length_m"]
        assert len(d["waypoints"]) > 10
        assert len(d["itinerary"]) >= 2

        # Verify oriented continuous path (no random jumps across graph edges)
        wps = d["waypoints"]
        internal_jumps = [
            float(np.hypot(wps[i][0] - wps[i - 1][0], wps[i][1] - wps[i - 1][1]))
            for i in range(2, len(wps) - 2)
        ]
        assert max(internal_jumps) < 600.0

        # 2. Mumbai S4 t=90: Extreme inundation returns honest NO_SAFE_ROUTE with empty waypoints
        res_blocked = client.post(
            "/api/v1/routes",
            json={
                "scenario_id": "S4",
                "lead": 90,
                "origin": [274500.0, 2108500.0],
                "destination": [277400.0, 2108800.0],
                "mode": "flood_aware",
                "vehicle_profile": "LIGHT_VEHICLE",
            },
        )
        assert res_blocked.status_code == 200
        b = res_blocked.json()
        assert b["route_found"] is False
        assert b["safety_status"] == "NO_SAFE_ROUTE"
        assert b["waypoints"] == []
        assert b["max_encountered_depth_m"] is None

        # 3. Vijayawada S1 t=50: PNBS -> GGH connects cleanly on mainland component
        assert client.post("/api/v1/city/switch", json={"city_id": "VIJAYAWADA"}).status_code == 200
        res_vj = client.post(
            "/api/v1/routes",
            json={
                "scenario_id": "S1",
                "lead": 50,
                "origin": [462400.0, 1825200.0],
                "destination": [463200.0, 1826400.0],
                "mode": "flood_aware",
                "vehicle_profile": "LIGHT_VEHICLE",
            },
        )
        assert res_vj.status_code == 200
        v = res_vj.json()
        assert v["route_found"] is True
        assert v["safety_status"] == "SAFE"
        assert v["total_distance_m"] > 1000.0
    finally:
        client.post("/api/v1/city/switch", json={"city_id": "DEMO"})


def test_19_scenario_reset_clears_caches_and_reclaims_ram():
    """POST /api/v1/scenarios/reset flushes bounded scenario caches cleanly while keeping static road geometry."""
    from apps.api import impacts
    from services.scenarios.artifacts import _city_timeseries_bundle

    try:
        assert client.post("/api/v1/city/switch", json={"city_id": "MUMBAI"}).status_code == 200
        # Load frames across scenarios to populate bounded caches
        assert client.get("/api/v1/scenarios/S4/frame?lead=0").status_code == 200
        assert client.get("/api/v1/scenarios/S3/frame?lead=90").status_code == 200
        assert impacts._city_lead_impacts_cached.cache_info().currsize >= 2
        assert _city_timeseries_bundle.cache_info().currsize <= 2  # Strictly capped <= 2 bundles

        res_rst = client.post("/api/v1/scenarios/reset")
        assert res_rst.status_code == 200
        body = res_rst.json()
        assert body["status"] == "CLEARED"
        assert impacts._city_lead_impacts_cached.cache_info().currsize == 0
        assert impacts._depth_grid_cached.cache_info().currsize == 0
        assert _city_timeseries_bundle.cache_info().currsize == 0

        # Immediately load fresh scenario from T+0m with zero errors
        fr = client.get("/api/v1/scenarios/S1/frame?lead=0")
        assert fr.status_code == 200
        assert fr.json()["lead_minutes"] == 0
        assert fr.json()["scenario_id"] == "S1"
    finally:
        client.post("/api/v1/city/switch", json={"city_id": "DEMO"})
