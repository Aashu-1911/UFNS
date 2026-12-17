"""Service-layer city road-graph flood sampling & flood-aware Dijkstra routing.

Keeps domain routing cleanly inside `services/` (zero reverse imports from `apps/`).
"""

from __future__ import annotations

import collections
import heapq
import json
import math
from functools import lru_cache
from pathlib import Path
from typing import Any

import numpy as np

from services.routing.policy import VEHICLE_HAZARD_PROFILES, evaluate_segment_hazard
from services.scenarios.artifacts import (
    _city_timeseries_bundle,
    load_city_dem_and_mask,
)
from services.scenarios.city_scenarios import resolve_scenario_id

PROCESSED_DIR = Path(__file__).resolve().parents[2] / "data" / "processed"


@lru_cache(maxsize=4)
def load_city_routing_graph(city_key: str):
    road_file = PROCESSED_DIR / city_key / "road_graph.json"
    if not road_file.exists():
        return {}, {}, collections.defaultdict(list), {}
    rg = json.loads(road_file.read_text(encoding="utf-8"))
    nodes = rg.get("nodes", {})
    edges = rg.get("edges", [])
    adj = collections.defaultdict(list)
    edge_by_id = {}
    for e in edges:
        edge_by_id[e["edge_id"]] = e
        l_m = float(e.get("length_m", 100.0))
        t_s = float(e.get("free_flow_time_s", 15.0))
        adj[e["from_node"]].append((e["to_node"], e["edge_id"], l_m, t_s))
        adj[e["to_node"]].append((e["from_node"], e["edge_id"], l_m, t_s))
    spatial_grid = collections.defaultdict(list)
    for nid, n in nodes.items():
        spatial_grid[(int(n["x"] // 500), int(n["y"] // 500))].append((nid, n["x"], n["y"]))
    return nodes, edge_by_id, adj, spatial_grid


def route_city_corridor(
    city_key: str,
    scenario_id: str,
    lead_minutes: int,
    origin_utm: tuple[float, float],
    destination_utm: tuple[float, float],
    vehicle_profile: str = "LIGHT_VEHICLE",
    max_depth_override: float | None = None,
) -> dict[str, Any]:
    """Solve flood-aware Dijkstra on real city road graph against 2D SWE depth+velocity."""
    nodes, edge_by_id, adj, spatial_grid = load_city_routing_graph(city_key)
    if not nodes:
        return {"route_found": False, "is_passable": False, "reason": "No city road graph available."}

    dem, mask, gs = load_city_dem_and_mask(city_key)
    height, width = dem.shape
    bounds = gs.get("bounds")
    cell = float(gs.get("cell_size_m", 30.0))
    xmin = float(bounds[0]) if bounds else 0.0
    ymax = float(bounds[3]) if bounds else float(height * cell)

    norm_sid = resolve_scenario_id(scenario_id)
    bundle = _city_timeseries_bundle(city_key, norm_sid)
    snap = bundle.get(int(lead_minutes)) or bundle[min(bundle.keys(), key=lambda l: abs(l - int(lead_minutes)))]
    depth_grid = snap["depth"]
    speed_grid = np.hypot(snap["u"], snap["v"])

    prof_key = vehicle_profile.upper()
    prof_cfg = VEHICLE_HAZARD_PROFILES.get(prof_key, VEHICLE_HAZARD_PROFILES["LIGHT_VEHICLE"])
    depth_limit = max_depth_override if max_depth_override is not None else prof_cfg["max_depth_m"]

    def nearest_node(pt: tuple[float, float]) -> str:
        px, py = pt
        cgx, cgy = int(px // 500), int(py // 500)
        best_any, d_any = None, 1e12
        best_main, d_main = None, 1e12
        for r in range(1, 6):
            for dx in range(-r, r + 1):
                for dy in range(-r, r + 1):
                    for nid, nx, ny in spatial_grid.get((cgx + dx, cgy + dy), []):
                        d = math.hypot(nx - px, ny - py)
                        if d < d_any:
                            d_any, best_any = d, nid
                        if nodes.get(nid, {}).get("is_main_component", True) and d < d_main:
                            d_main, best_main = d, nid
            if best_main is not None:
                break
        if best_main is None:
            for nid, n in nodes.items():
                d = math.hypot(n["x"] - px, n["y"] - py)
                if d < d_any:
                    d_any, best_any = d, nid
                if n.get("is_main_component", True) and d < d_main:
                    d_main, best_main = d, nid
        if best_main is not None and (best_any is None or d_main <= min(900.0, d_any + 400.0)):
            return best_main
        return best_any or ""

    def edge_hazard(eid: str) -> dict[str, Any]:
        e = edge_by_id[eid]
        geom = e.get("geometry") or []
        d_vals = []
        v_vals = []
        for pt in geom:
            c = int((float(pt[0]) - xmin) / cell)
            r = int((ymax - float(pt[1])) / cell)
            if 0 <= r < height and 0 <= c < width and mask[r, c] == 1 and np.isfinite(depth_grid[r, c]):
                d_vals.append(float(depth_grid[r, c]))
                v_vals.append(float(speed_grid[r, c]))
        if not d_vals:
            return evaluate_segment_hazard(None, 0.0, has_valid_data=False, vehicle_profile=prof_key, custom_max_depth_m=depth_limit)
        return evaluate_segment_hazard(max(d_vals), max(v_vals), has_valid_data=True, vehicle_profile=prof_key, custom_max_depth_m=depth_limit)

    orig_node = nearest_node(origin_utm)
    dest_node = nearest_node(destination_utm)
    dist = {orig_node: 0.0}
    prev: dict[str, tuple[str, str]] = {}
    heap = [(0.0, orig_node)]
    haz_cache: dict[str, dict[str, Any]] = {}

    while heap:
        cost_u, u = heapq.heappop(heap)
        if u == dest_node:
            break
        if cost_u > dist.get(u, 1e12):
            continue
        for v, eid, _, time_s in adj[u]:
            if eid not in haz_cache:
                haz_cache[eid] = edge_hazard(eid)
            haz = haz_cache[eid]
            if not haz["is_passable"]:
                continue
            step_cost = time_s / max(0.25, haz["speed_factor"])
            nc = cost_u + step_cost
            if nc < dist.get(v, 1e12):
                dist[v] = nc
                prev[v] = (u, eid)
                heapq.heappush(heap, (nc, v))

    if orig_node != dest_node and dest_node not in prev:
        return {"route_found": False, "is_passable": False, "reason": "No passable corridor to shelter."}

    path_edges: list[str] = []
    path_nodes: list[str] = [dest_node]
    curr = dest_node
    while curr in prev:
        u, eid = prev[curr]
        path_edges.append(eid)
        path_nodes.append(u)
        curr = u
    path_edges.reverse()
    path_nodes.reverse()

    coords: list[list[float]] = [list(origin_utm)]
    tot_len = 0.0
    tot_time = 0.0
    max_d = 0.0
    max_dv = 0.0
    for step_idx, eid in enumerate(path_edges):
        e = edge_by_id[eid]
        u_node = path_nodes[step_idx]
        geom_pts = list(e.get("geometry", []))
        if u_node != e.get("from_node") and geom_pts:
            geom_pts.reverse()
        for pt in geom_pts:
            if not coords or math.hypot(pt[0] - coords[-1][0], pt[1] - coords[-1][1]) > 0.2:
                coords.append([float(pt[0]), float(pt[1])])
        tot_len += float(e.get("length_m", 100.0))
        haz = haz_cache.get(eid) or edge_hazard(eid)
        tot_time += float(e.get("free_flow_time_s", 15.0)) / max(0.25, haz["speed_factor"])
        # Re-read sampled max depth & dv
        for pt in geom_pts:
            c = int((float(pt[0]) - xmin) / cell)
            r = int((ymax - float(pt[1])) / cell)
            if 0 <= r < height and 0 <= c < width and mask[r, c] == 1:
                dv = float(depth_grid[r, c])
                vv = float(speed_grid[r, c])
                max_d = max(max_d, dv)
                max_dv = max(max_dv, dv * vv)
    coords.append(list(destination_utm))

    return {
        "route_found": True,
        "is_passable": True,
        "travel_time_s": round(tot_time, 1),
        "length_m": round(tot_len, 1),
        "max_flood_depth_m": round(max_d, 4),
        "max_dv_m2s": round(max_dv, 4),
        "path_nodes": path_nodes,
        "path_segment_ids": path_edges,
        "coordinates": coords,
    }
