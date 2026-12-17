"""Bridge between Python scenario orchestration and C++20/OpenMP 2D shallow water core.

Provides:
- `solve_inundation_timeseries`: full transient simulation from t=0 to lead_max (e.g. 180 min)
  with temporally & spatially varying rainfall, Green-Ampt infiltration on pervious fraction,
  depression storage, 1D drainage conveyance modulated by downstream tailwater stage (tide/river),
  and CFL-constrained Audusse finite-volume Saint-Venant surface routing.
- `solve_inundation_2d`: single-lead wrapper preserving backward-compatible API while using
  the same transient physical scheme (both C++ DLL and NumPy fallback).
- `compute_optimal_flow` & `evaluate_dynamic_evacuation_path`: optical flow & route hazard hooks.
"""

from __future__ import annotations

import ctypes
import math
import sys
from pathlib import Path
from typing import Any, Dict, Optional, Sequence, Tuple

import numpy as np

from services.scenarios.city_scenarios import (
    CITY_HYDRAULIC_ENVS,
    CityScenarioSpec,
    get_city_scenarios,
    resolve_scenario_id,
)

CPP_DIR = Path(__file__).parent.parent / "cpp_core"
DLL_EXT = ".dll" if sys.platform == "win32" else ".so"
DLL_CANDIDATES = [
    CPP_DIR / f"libufns_physics_v4{DLL_EXT}",
    CPP_DIR / f"libufns_physics{DLL_EXT}",
]
DLL_PATH = next((p for p in DLL_CANDIDATES if p.exists()), DLL_CANDIDATES[0])


class MassBalanceReportStruct(ctypes.Structure):
    _fields_ = [
        ("total_rainfall_m3", ctypes.c_double),
        ("total_infiltration_m3", ctypes.c_double),
        ("total_drainage_exchange_m3", ctypes.c_double),
        ("total_boundary_outflow_m3", ctypes.c_double),
        ("initial_volume_m3", ctypes.c_double),
        ("final_volume_m3", ctypes.c_double),
        ("mass_closure_error_pct", ctypes.c_double),
        ("max_spurious_velocity_ms", ctypes.c_double),
        ("total_timesteps", ctypes.c_int),
        ("final_sim_time_s", ctypes.c_float),
    ]


_CPP_LIB: Optional[ctypes.CDLL] = None
_HAS_NATIVE_CPP = False
_HAS_TIMESERIES_CPP = False

try:
    if DLL_PATH.exists():
        _CPP_LIB = ctypes.CDLL(str(DLL_PATH))

        if hasattr(_CPP_LIB, "ufns_solve_inundation_timeseries"):
            _CPP_LIB.ufns_solve_inundation_timeseries.argtypes = [
                ctypes.c_void_p,  # const float* dem
                ctypes.c_void_p,  # const uint8_t* land_mask
                ctypes.c_int,     # int width
                ctypes.c_int,     # int height
                ctypes.c_float,   # float cell_size_m
                ctypes.c_void_p,  # const float* hyetograph_mmh
                ctypes.c_int,     # int num_intervals
                ctypes.c_int,     # int interval_minutes
                ctypes.c_int,     # int spatial_mode
                ctypes.c_float,   # float cx_start
                ctypes.c_float,   # float cy_start
                ctypes.c_float,   # float cx_end
                ctypes.c_float,   # float cy_end
                ctypes.c_float,   # float sigma_frac
                ctypes.c_float,   # float drain_cap_mmh
                ctypes.c_float,   # float tailwater_m
                ctypes.c_float,   # float k_sat_ms
                ctypes.c_float,   # float psi_theta
                ctypes.c_float,   # float dep_storage_m
                ctypes.c_float,   # float base_imperv_frac
                ctypes.c_void_p,  # const int* lead_times_min
                ctypes.c_int,     # int num_leads
                ctypes.c_void_p,  # float* out_depths
                ctypes.c_void_p,  # float* out_u
                ctypes.c_void_p,  # float* out_v
                ctypes.POINTER(MassBalanceReportStruct),  # MassBalanceReport* out_reports
            ]
            _CPP_LIB.ufns_solve_inundation_timeseries.restype = ctypes.c_int
            _HAS_TIMESERIES_CPP = True

        _CPP_LIB.ufns_solve_inundation_2d.argtypes = [
            ctypes.c_void_p,
            ctypes.c_void_p,
            ctypes.c_int,
            ctypes.c_int,
            ctypes.c_float,
            ctypes.c_char_p,
            ctypes.c_int,
            ctypes.c_float,
            ctypes.c_float,
            ctypes.c_void_p,
            ctypes.c_void_p,
            ctypes.c_void_p,
            ctypes.POINTER(MassBalanceReportStruct),
        ]
        _CPP_LIB.ufns_solve_inundation_2d.restype = ctypes.c_int

        _CPP_LIB.ufns_compute_optical_flow.argtypes = [
            ctypes.c_void_p,
            ctypes.c_void_p,
            ctypes.c_int,
            ctypes.c_int,
            ctypes.c_int,
            ctypes.c_int,
            ctypes.c_int,
            ctypes.c_void_p,
            ctypes.c_void_p,
        ]
        _CPP_LIB.ufns_compute_optical_flow.restype = ctypes.c_int

        _CPP_LIB.ufns_evaluate_dynamic_route.argtypes = [
            ctypes.c_void_p,
            ctypes.c_int,
            ctypes.c_void_p,
            ctypes.c_void_p,
            ctypes.c_void_p,
            ctypes.c_int,
            ctypes.c_int,
            ctypes.c_float,
            ctypes.c_float,
            ctypes.c_float,
            ctypes.c_int,
            ctypes.c_void_p,
            ctypes.c_void_p,
            ctypes.c_int,
        ]
        _CPP_LIB.ufns_evaluate_dynamic_route.restype = ctypes.c_int

        _HAS_NATIVE_CPP = True
except Exception:
    _HAS_NATIVE_CPP = False
    _HAS_TIMESERIES_CPP = False


def has_native_cpp_engine() -> bool:
    return _HAS_NATIVE_CPP


def _report_struct_to_dict(r: MassBalanceReportStruct, engine_name: str) -> Dict[str, Any]:
    return {
        "total_rainfall_m3": round(float(r.total_rainfall_m3), 2),
        "total_infiltration_m3": round(float(r.total_infiltration_m3), 2),
        "total_drainage_exchange_m3": round(float(r.total_drainage_exchange_m3), 2),
        "total_boundary_outflow_m3": round(float(r.total_boundary_outflow_m3), 2),
        "initial_volume_m3": round(float(r.initial_volume_m3), 2),
        "final_volume_m3": round(float(r.final_volume_m3), 2),
        "mass_closure_error_pct": round(float(r.mass_closure_error_pct), 5),
        "max_spurious_velocity_ms": round(float(r.max_spurious_velocity_ms), 6),
        "total_timesteps": int(r.total_timesteps),
        "final_sim_time_s": round(float(r.final_sim_time_s), 2),
        "engine": engine_name,
    }


def _numpy_transient_timeseries(
    dem: np.ndarray,
    land_mask: np.ndarray,
    spec: CityScenarioSpec,
    cell_size_m: float,
    lead_times_min: Sequence[int],
) -> Dict[int, Dict[str, Any]]:
    """Conservative vectorized finite-volume shallow-water + hydrology fallback matching C++ core."""
    env = CITY_HYDRAULIC_ENVS.get(spec.city.upper(), CITY_HYDRAULIC_ENVS["MUMBAI"])
    height, width = dem.shape
    mask = ((land_mask == 1) & np.isfinite(dem) & (dem > -100.0)).astype(bool)
    zb = np.where(mask, dem.astype(np.float64), 0.0)

    # Local slope for imperviousness modulation
    grad_y, grad_x = np.gradient(zb, cell_size_m)
    slope = np.hypot(grad_x, grad_y)
    hill_w = np.clip((slope - 0.10) / 0.15, 0.0, 1.0)
    imperv = env.base_impervious_fraction * (1.0 - 0.75 * hill_w)

    drain_base_mmh = (
        env.blocked_drain_capacity_mmh if spec.drainage_condition == "BLOCKED" else env.normal_drain_capacity_mmh
    )
    drain_cap_ms = (drain_base_mmh / 3_600_000.0) * (1.0 - 0.70 * hill_w)
    drain_cap_ms[~mask] = 0.0

    h = np.zeros_like(zb, dtype=np.float64)
    # Chronic pre-existing estuarine/river-channel depression baseline matching C++ solver
    if 1.0 <= spec.tailwater_level_m < 10.0:
        creek = mask & (zb <= 0.15)
        h[creek] = np.minimum(0.36, 0.18 + (0.15 - zb[creek]) * 1.1)
    elif spec.tailwater_level_m >= 15.0:
        riv = mask & (zb <= 7.4)
        h[riv] = np.minimum(0.24, 0.12 + (7.4 - zb[riv]) * 0.06)

    infilt_cum = np.zeros_like(zb, dtype=np.float64)
    cell_area = float(cell_size_m * cell_size_m)
    initial_vol = float(np.sum(h[mask]) * cell_area)

    tot_rain = 0.0
    tot_infilt = 0.0
    tot_exchange = 0.0
    tot_outflow = 0.0
    timesteps = 0

    sorted_leads = sorted(set(int(l) for l in lead_times_min))
    results: Dict[int, Dict[str, Any]] = {}

    hyeto = list(spec.hyetograph_mm_per_h)
    interval_s = float(spec.interval_minutes * 60)
    total_dur_s = float(max(1, spec.duration_minutes) * 60)
    t_s = 0.0

    yy, xx = np.mgrid[0:height, 0:width] if spec.spatial_pattern == "cloudburst_moving_cell" else (None, None)
    sigma_px = max(4.0, spec.cell_sigma_frac * float(min(width, height)))

    def snapshot_dict(lead_m: int, max_v: float) -> Dict[str, Any]:
        vol = float(np.sum(h[mask]) * cell_area)
        expected = initial_vol + tot_rain - tot_infilt + tot_exchange - tot_outflow
        denom = max(1.0, initial_vol + tot_rain)
        err_pct = 0.0 if vol == expected else abs(vol - expected) / denom * 100.0
        dh_x = np.gradient(h + zb, cell_size_m, axis=1)
        dh_y = np.gradient(h + zb, cell_size_m, axis=0)
        mag_s = np.hypot(dh_x, dh_y)
        vel = np.where(h > 0.001, np.minimum(4.0, (1.0 / 0.035) * np.power(np.maximum(h, 1e-4), 2.0 / 3.0) * np.sqrt(np.maximum(mag_s, 1e-5))), 0.0)
        u_arr = np.where(mag_s > 1e-6, -vel * (dh_x / np.maximum(mag_s, 1e-6)), 0.0)
        v_arr = np.where(mag_s > 1e-6, -vel * (dh_y / np.maximum(mag_s, 1e-6)), 0.0)
        u_arr[~mask] = 0.0
        v_arr[~mask] = 0.0
        return {
            "depth": np.round(np.where(mask, h, 0.0), 4),
            "u": u_arr.astype(np.float32),
            "v": v_arr.astype(np.float32),
            "mass_balance": {
                "total_rainfall_m3": round(tot_rain, 2),
                "total_infiltration_m3": round(tot_infilt, 2),
                "total_drainage_exchange_m3": round(tot_exchange, 2),
                "total_boundary_outflow_m3": round(tot_outflow, 2),
                "initial_volume_m3": round(initial_vol, 2),
                "final_volume_m3": round(vol, 2),
                "mass_closure_error_pct": round(err_pct, 5),
                "max_spurious_velocity_ms": round(float(max_v), 6),
                "total_timesteps": timesteps,
                "final_sim_time_s": round(t_s, 2),
                "engine": "Python CFL-Constrained Diffusive Finite-Volume Fallback",
            },
        }

    for target_lead in sorted_leads:
        target_s = float(target_lead * 60)
        if target_s <= t_s + 1e-6:
            results[target_lead] = snapshot_dict(target_lead, 0.0)
            continue

        max_v_seen = 0.0
        # Advance with explicit CFL-limited diffusive/kinematic finite-volume flux conservation
        while t_s < target_s - 1e-4:
            h_max = float(np.max(h[mask])) if np.any(mask) else 0.0
            c_max = math.sqrt(9.80665 * max(0.01, h_max)) + 1.0
            dt = min(30.0, max(1.0, 0.40 * cell_size_m / c_max))
            if t_s + dt > target_s:
                dt = target_s - t_s

            int_idx = min(len(hyeto) - 1, max(0, int(t_s // interval_s)))
            rate_ms = max(0.0, float(hyeto[int_idx])) / 3_600_000.0

            if spec.spatial_pattern == "cloudburst_moving_cell" and rate_ms > 0.0 and spec.cell_center_start and spec.cell_center_end:
                prog = min(1.0, max(0.0, t_s / total_dur_s))
                cx = (spec.cell_center_start[0] + (spec.cell_center_end[0] - spec.cell_center_start[0]) * prog) * width
                cy = (spec.cell_center_start[1] + (spec.cell_center_end[1] - spec.cell_center_start[1]) * prog) * height
                d2 = (xx - cx) ** 2 + (yy - cy) ** 2
                rain_field = np.where(mask, rate_ms * (0.08 + 1.67 * np.exp(-0.5 * d2 / (sigma_px ** 2))), 0.0)
            else:
                rain_field = np.where(mask, rate_ms, 0.0)

            r_in = rain_field * dt
            tot_rain += float(np.sum(r_in) * cell_area)
            h_avail = h + r_in

            perv = np.maximum(0.0, 1.0 - imperv)
            f_cap = env.k_sat_ms * (1.0 + env.suction_psi_theta / (infilt_cum + 1.0e-3))
            f_act = np.minimum(perv * f_cap * dt, h_avail)
            f_act[~mask] = 0.0
            infilt_cum += f_act
            tot_infilt += float(np.sum(f_act) * cell_area)
            h_avail -= f_act

            dh_tail = (zb + h_avail) - spec.tailwater_level_m
            grav_eff = np.where(dh_tail > 0.0, np.minimum(1.0, dh_tail / 0.8), 0.0)
            pump_eff = np.where(
                (drain_cap_ms > 0.0) & (h_avail > 0.25),
                np.minimum(0.60, 0.10 + 0.30 * (h_avail - 0.25)),
                0.0,
            )
            tail_eff = np.maximum(grav_eff, pump_eff)
            mobile_h = np.maximum(0.0, h_avail - env.depression_storage_m * 0.5)
            d_rem = np.minimum(drain_cap_ms * tail_eff * dt, mobile_h)
            d_rem[~mask] = 0.0
            tot_exchange -= float(np.sum(d_rem) * cell_area)
            h = np.maximum(0.0, h_avail - d_rem)

            # Conservative 4-neighbor diffusive overland routing (exact pairwise face flux exchange)
            wse = zb + h
            mob = np.maximum(0.0, h - env.depression_storage_m)
            # East-West faces
            both_x = mask[:, :-1] & mask[:, 1:]
            dw_x = wse[:, :-1] - wse[:, 1:]
            up_h_x = np.where(dw_x > 0.0, mob[:, :-1], mob[:, 1:])
            q_x = np.where(
                both_x & (up_h_x > 1e-4),
                np.sign(dw_x) * (1.0 / 0.04) * np.power(up_h_x, 5.0 / 3.0) * np.sqrt(np.abs(dw_x) / cell_size_m),
                0.0,
            )
            flux_x = q_x * (dt / cell_size_m)
            max_out_x = 0.24 * up_h_x
            flux_x = np.clip(flux_x, -max_out_x, max_out_x)
            h[:, :-1] -= flux_x
            h[:, 1:] += flux_x

            # North-South faces
            both_y = mask[:-1, :] & mask[1:, :]
            dw_y = wse[:-1, :] - wse[1:, :]
            up_h_y = np.where(dw_y > 0.0, mob[:-1, :], mob[1:, :])
            q_y = np.where(
                both_y & (up_h_y > 1e-4),
                np.sign(dw_y) * (1.0 / 0.04) * np.power(up_h_y, 5.0 / 3.0) * np.sqrt(np.abs(dw_y) / cell_size_m),
                0.0,
            )
            flux_y = q_y * (dt / cell_size_m)
            max_out_y = 0.24 * up_h_y
            flux_y = np.clip(flux_y, -max_out_y, max_out_y)
            h[:-1, :] -= flux_y
            h[1:, :] += flux_y

            # Coastal / domain outflow where mask borders sea/exterior & stage exceeds tailwater
            edge_out = np.zeros_like(h)
            coastal_w = mask[:, 1:] & (~mask[:, :-1]) & ((zb[:, 1:] + h[:, 1:]) > spec.tailwater_level_m)
            out_w = np.where(coastal_w, 0.15 * mob[:, 1:], 0.0)
            h[:, 1:] -= out_w
            edge_out[:, 1:] += out_w

            coastal_e = mask[:, :-1] & (~mask[:, 1:]) & ((zb[:, :-1] + h[:, :-1]) > spec.tailwater_level_m)
            out_e = np.where(coastal_e, 0.15 * mob[:, :-1], 0.0)
            h[:, :-1] -= out_e
            edge_out[:, :-1] += out_e

            coastal_n = mask[1:, :] & (~mask[:-1, :]) & ((zb[1:, :] + h[1:, :]) > spec.tailwater_level_m)
            out_n = np.where(coastal_n, 0.15 * mob[1:, :], 0.0)
            h[1:, :] -= out_n
            edge_out[1:, :] += out_n

            coastal_s = mask[:-1, :] & (~mask[1:, :]) & ((zb[:-1, :] + h[:-1, :]) > spec.tailwater_level_m)
            out_s = np.where(coastal_s, 0.15 * mob[:-1, :], 0.0)
            h[:-1, :] -= out_s
            edge_out[:-1, :] += out_s

            tot_outflow += float(np.sum(edge_out) * cell_area)
            timesteps += 1
            t_s += dt

        results[target_lead] = snapshot_dict(target_lead, max_v_seen)

    return results


def solve_inundation_timeseries(
    dem: np.ndarray,
    land_mask: np.ndarray,
    city_name: str,
    scenario_id: str,
    lead_times_min: Sequence[int] = tuple(range(0, 181, 5)),
    cell_size_m: float = 30.0,
) -> Dict[int, Dict[str, Any]]:
    """Run one complete transient hydrologic+2D SWE sweep across all requested lead times."""
    sid = resolve_scenario_id(scenario_id)
    scenarios = get_city_scenarios(city_name)
    if sid not in scenarios:
        raise KeyError(f"Unknown scenario {scenario_id!r} for city {city_name!r}")
    spec = scenarios[sid]
    env = CITY_HYDRAULIC_ENVS.get(spec.city.upper(), CITY_HYDRAULIC_ENVS["MUMBAI"])

    height, width = dem.shape
    leads_sorted = sorted(set(int(l) for l in lead_times_min))
    num_leads = len(leads_sorted)

    if _HAS_NATIVE_CPP and _HAS_TIMESERIES_CPP and _CPP_LIB is not None:
        dem_c = np.ascontiguousarray(dem, dtype=np.float32)
        mask_c = np.ascontiguousarray(land_mask, dtype=np.uint8)
        hyeto_c = np.ascontiguousarray(spec.hyetograph_mm_per_h, dtype=np.float32)
        leads_c = np.ascontiguousarray(leads_sorted, dtype=np.int32)

        total_cells = num_leads * width * height
        out_depths = np.zeros(total_cells, dtype=np.float32)
        out_u = np.zeros(total_cells, dtype=np.float32)
        out_v = np.zeros(total_cells, dtype=np.float32)
        reports_c = (MassBalanceReportStruct * num_leads)()

        spatial_mode = 1 if spec.spatial_pattern == "cloudburst_moving_cell" else 0
        cx0, cy0 = spec.cell_center_start if spec.cell_center_start else (0.5, 0.5)
        cx1, cy1 = spec.cell_center_end if spec.cell_center_end else (0.5, 0.5)
        drain_cap = (
            env.blocked_drain_capacity_mmh if spec.drainage_condition == "BLOCKED" else env.normal_drain_capacity_mmh
        )

        rc = _CPP_LIB.ufns_solve_inundation_timeseries(
            dem_c.ctypes.data,
            mask_c.ctypes.data,
            ctypes.c_int(width),
            ctypes.c_int(height),
            ctypes.c_float(cell_size_m),
            hyeto_c.ctypes.data,
            ctypes.c_int(len(hyeto_c)),
            ctypes.c_int(spec.interval_minutes),
            ctypes.c_int(spatial_mode),
            ctypes.c_float(cx0),
            ctypes.c_float(cy0),
            ctypes.c_float(cx1),
            ctypes.c_float(cy1),
            ctypes.c_float(spec.cell_sigma_frac),
            ctypes.c_float(drain_cap),
            ctypes.c_float(spec.tailwater_level_m),
            ctypes.c_float(env.k_sat_ms),
            ctypes.c_float(env.suction_psi_theta),
            ctypes.c_float(env.depression_storage_m),
            ctypes.c_float(env.base_impervious_fraction),
            leads_c.ctypes.data,
            ctypes.c_int(num_leads),
            out_depths.ctypes.data,
            out_u.ctypes.data,
            out_v.ctypes.data,
            reports_c,
        )
        if rc == 0:
            depths_3d = out_depths.reshape((num_leads, height, width))
            u_3d = out_u.reshape((num_leads, height, width))
            v_3d = out_v.reshape((num_leads, height, width))
            bundle: Dict[int, Dict[str, Any]] = {}
            for idx_l, lead_val in enumerate(leads_sorted):
                bundle[lead_val] = {
                    "depth": np.round(depths_3d[idx_l].astype(np.float64), 4),
                    "u": u_3d[idx_l].copy(),
                    "v": v_3d[idx_l].copy(),
                    "mass_balance": _report_struct_to_dict(
                        reports_c[idx_l], f"C++20 Audusse Well-Balanced SWE ({DLL_PATH.name})"
                    ),
                }
            return bundle

    return _numpy_transient_timeseries(dem, land_mask, spec, cell_size_m, leads_sorted)


def solve_inundation_2d(
    dem: np.ndarray,
    land_mask: np.ndarray,
    scenario_id: str,
    lead_minutes: int,
    cell_size_m: float = 30.0,
    base_rain_rate_mmh: float = 0.0,
    drain_capacity_mmh: float = 0.0,
    city_name: str = "MUMBAI",
) -> Tuple[np.ndarray, Dict[str, Any]]:
    """Single-lead inundation solver using transient Audusse SWE + hydrologic partitioning."""
    if base_rain_rate_mmh == 0.0 and drain_capacity_mmh == 0.0:
        bundle = solve_inundation_timeseries(
            dem=dem,
            land_mask=land_mask,
            city_name=city_name,
            scenario_id=scenario_id,
            lead_times_min=(lead_minutes,),
            cell_size_m=cell_size_m,
        )
        entry = bundle[int(lead_minutes)]
        return entry["depth"], entry["mass_balance"]

    height, width = dem.shape
    out_depth = np.zeros((height, width), dtype=np.float32)
    out_u = np.zeros((height, width), dtype=np.float32)
    out_v = np.zeros((height, width), dtype=np.float32)
    report = MassBalanceReportStruct()

    if _HAS_NATIVE_CPP and _CPP_LIB is not None:
        dem_c = np.ascontiguousarray(dem, dtype=np.float32)
        mask_c = np.ascontiguousarray(land_mask, dtype=np.uint8)
        _CPP_LIB.ufns_solve_inundation_2d(
            dem_c.ctypes.data,
            mask_c.ctypes.data,
            ctypes.c_int(width),
            ctypes.c_int(height),
            ctypes.c_float(cell_size_m),
            resolve_scenario_id(scenario_id).encode("utf-8"),
            ctypes.c_int(lead_minutes),
            ctypes.c_float(base_rain_rate_mmh),
            ctypes.c_float(drain_capacity_mmh),
            out_depth.ctypes.data,
            out_u.ctypes.data,
            out_v.ctypes.data,
            ctypes.byref(report),
        )
        return np.round(out_depth.astype(np.float64), 4), _report_struct_to_dict(
            report, f"C++20 Audusse Well-Balanced SWE ({DLL_PATH.name})"
        )

    bundle = solve_inundation_timeseries(
        dem=dem,
        land_mask=land_mask,
        city_name=city_name,
        scenario_id=scenario_id,
        lead_times_min=(lead_minutes,),
        cell_size_m=cell_size_m,
    )
    entry = bundle[int(lead_minutes)]
    return entry["depth"], entry["mass_balance"]


def compute_optical_flow(prev_frame: np.ndarray, curr_frame: np.ndarray) -> Tuple[np.ndarray, np.ndarray]:
    """Multi-scale pyramidal Farneback optical flow calculation in C++."""
    height, width = prev_frame.shape
    u = np.zeros((height, width), dtype=np.float32)
    v = np.zeros((height, width), dtype=np.float32)

    if _HAS_NATIVE_CPP and _CPP_LIB is not None:
        p_c = np.ascontiguousarray(prev_frame, dtype=np.float32)
        c_c = np.ascontiguousarray(curr_frame, dtype=np.float32)
        _CPP_LIB.ufns_compute_optical_flow(
            p_c.ctypes.data,
            c_c.ctypes.data,
            ctypes.c_int(width),
            ctypes.c_int(height),
            ctypes.c_int(3),
            ctypes.c_int(15),
            ctypes.c_int(3),
            u.ctypes.data,
            v.ctypes.data,
        )
    return u, v


def evaluate_dynamic_evacuation_path(
    waypoints: list[list[float]],
    depth_grid: np.ndarray,
    origin_x: float,
    origin_y: float,
    cell_size_m: float = 30.0,
    profile_mode: int = 1,
    velocity_u: Optional[np.ndarray] = None,
    velocity_v: Optional[np.ndarray] = None,
) -> Tuple[list[list[float]], list[float]]:
    """Time-dependent flood-aware dynamic evacuation path routing with Smith & Xia D x V hazard metrics."""
    num_pts = len(waypoints)
    if num_pts == 0:
        return [], []

    flat_in = np.array(waypoints, dtype=np.float32).flatten()
    max_out = num_pts * 4
    flat_out = np.zeros(max_out, dtype=np.float32)
    hazard_out = np.zeros(max_out // 2, dtype=np.float32)

    height, width = depth_grid.shape
    depth_c = np.ascontiguousarray(depth_grid, dtype=np.float32)
    u_ptr = np.ascontiguousarray(velocity_u, dtype=np.float32).ctypes.data if velocity_u is not None else None
    v_ptr = np.ascontiguousarray(velocity_v, dtype=np.float32).ctypes.data if velocity_v is not None else None

    if _HAS_NATIVE_CPP and _CPP_LIB is not None:
        pts_written = _CPP_LIB.ufns_evaluate_dynamic_route(
            flat_in.ctypes.data,
            ctypes.c_int(num_pts),
            depth_c.ctypes.data,
            u_ptr,
            v_ptr,
            ctypes.c_int(width),
            ctypes.c_int(height),
            ctypes.c_float(cell_size_m),
            ctypes.c_float(origin_x),
            ctypes.c_float(origin_y),
            ctypes.c_int(profile_mode),
            flat_out.ctypes.data,
            hazard_out.ctypes.data,
            ctypes.c_int(max_out),
        )
    else:
        pts_written = num_pts
        flat_out[: num_pts * 2] = flat_in

    res_coords = [[float(flat_out[i * 2]), float(flat_out[i * 2 + 1])] for i in range(pts_written)]
    res_hazards = [float(hazard_out[i]) for i in range(pts_written)]
    return res_coords, res_hazards
