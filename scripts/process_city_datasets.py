#!/usr/bin/env python3
"""Transform raw city datasets into normalized, coupled model assets for Mumbai & Vijayawada.

Performs:
1. DEM Transformation: Reprojection (EPSG:4326 -> UTM EPSG:32643 / EPSG:32644), 30m grid alignment.
2. 1D Drainage Hydraulics: Elevation sampling, slope calculation, Manning's equation capacity,
   and EPA-SWMM .inp model generation.
3. Road Graph Indexing: Graph topology, segment lengths, DEM depth sampling hooks, and passability thresholds.
4. IDF & Scenario Hyetographs: Kothyari-Garde & Sherman power-law design storms (S1-S4).
5. Manifest & Lineage: Full SHA-256 ledger recording.

Usage:
    python scripts/process_city_datasets.py
    python scripts/process_city_datasets.py --city mumbai
    python scripts/process_city_datasets.py --city vijayawada
"""

from __future__ import annotations

import argparse
import collections
import hashlib
import json
import math
import sys
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import numpy as np
import pyproj
import rasterio
from rasterio.enums import Resampling
from rasterio.transform import from_origin
from rasterio.warp import calculate_default_transform, reproject
from shapely.geometry import LineString, shape

REPO_ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(REPO_ROOT))

from services.contracts import GridSpec, ProvenanceClass, QualityFlag
from services.rainfall.city_idf import CITY_CONFIGS, synthesize_alternating_block_hyetograph

RAW_DIR = REPO_ROOT / "data" / "raw"
PROCESSED_DIR = REPO_ROOT / "data" / "processed"


CITY_SPECS = {
    "mumbai": {
        "name": "Mumbai",
        "utm_crs": "EPSG:32643",
        "epsg": 32643,
        "cell_size_m": 30.0,
        "raw_dir": RAW_DIR / "mumbai",
        "out_dir": PROCESSED_DIR / "mumbai",
        "dem_raw": "mumbai_dem.tif",
        "drains_raw": "mumbai_drains.geojson",
        "roads_raw": "mumbai_roads.geojson",
        "idf_raw": "mumbai_idf.json",
    },
    "vijayawada": {
        "name": "Vijayawada",
        "utm_crs": "EPSG:32644",
        "epsg": 32644,
        "cell_size_m": 30.0,
        "raw_dir": RAW_DIR / "vijayawada",
        "out_dir": PROCESSED_DIR / "vijayawada",
        "dem_raw": "vijayawada_dem.tif",
        "drains_raw": "vijayawada_drains.geojson",
        "roads_raw": "vijayawada_roads.geojson",
        "idf_raw": "vijayawada_idf.json",
    },
}


def compute_sha256(path: Path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(65536), b""):
            h.update(chunk)
    return h.hexdigest()


# ---------------------------------------------------------------------------
# 1. DEM Transformation & Normalization
# ---------------------------------------------------------------------------

def process_dem(city: str, spec: dict) -> tuple[np.ndarray, GridSpec, rasterio.Affine]:
    print(f"  [1/4] Processing DEM for {spec['name']} ...")
    raw_dem_path = spec["raw_dir"] / spec["dem_raw"]
    if not raw_dem_path.exists():
        raise FileNotFoundError(f"Missing raw DEM: {raw_dem_path}")

    out_dir = spec["out_dir"]
    out_dir.mkdir(parents=True, exist_ok=True)
    norm_dem_path = out_dir / "dem_normalized.tif"

    dst_crs = spec["utm_crs"]
    cell_size = spec["cell_size_m"]

    with rasterio.open(raw_dem_path) as src:
        transform, width, height = calculate_default_transform(
            src.crs, dst_crs, src.width, src.height, *src.bounds, resolution=(cell_size, cell_size)
        )
        kwargs = src.meta.copy()
        kwargs.update({
            "crs": dst_crs,
            "transform": transform,
            "width": width,
            "height": height,
            "dtype": np.float32,
            "nodata": -9999.0,
        })

        dem_data = np.empty((height, width), dtype=np.float32)
        reproject(
            source=rasterio.band(src, 1),
            destination=dem_data,
            src_transform=src.transform,
            src_crs=src.crs,
            dst_transform=transform,
            dst_crs=dst_crs,
            resampling=Resampling.bilinear,
            dst_nodata=-9999.0,
        )

    # Condition DEM: replace invalid/nodata with minimum valid terrain elevation
    valid_mask = (dem_data > -100.0) & (dem_data < 9000.0)
    min_elev = float(np.min(dem_data[valid_mask])) if np.any(valid_mask) else 1.0
    dem_conditioned = np.where(valid_mask, dem_data, min_elev)

    with rasterio.open(norm_dem_path, "w", **kwargs) as dst:
        dst.write(dem_conditioned, 1)

    xmin = transform.c
    ymax = transform.f
    xmax = xmin + width * cell_size
    ymin = ymax - height * cell_size

    grid_spec = GridSpec(
        grid_id=f"{city}_utm_grid",
        crs_wkt_or_epsg=dst_crs,
        vertical_crs="EGM2008",
        width=width,
        height=height,
        affine_transform=[transform.a, transform.b, transform.c, transform.d, transform.e, transform.f],
        cell_size_m=cell_size,
        nodata=-9999.0,
        bounds=[xmin, ymin, xmax, ymax],
    )

    with open(out_dir / "grid_spec.json", "w", encoding="utf-8") as f:
        json.dump(grid_spec.model_dump(), f, indent=2)

    print(f"        -> DEM Normalized: {width}x{height} cells ({cell_size}m) | CRS: {dst_crs}")
    return dem_conditioned, grid_spec, transform


# ---------------------------------------------------------------------------
# 2. Drainage Network Hydraulics & SWMM Model Generation
# ---------------------------------------------------------------------------

def process_drainage(
    city: str, spec: dict, dem: np.ndarray, transform: rasterio.Affine, grid: GridSpec
) -> dict:
    print(f"  [2/4] Processing 1D Drainage Hydraulics & SWMM model ...")
    drains_path = spec["raw_dir"] / spec["drains_raw"]
    if not drains_path.exists():
        raise FileNotFoundError(f"Missing raw drains: {drains_path}")

    with open(drains_path, "r", encoding="utf-8") as f:
        geojson = json.load(f)

    transformer = pyproj.Transformer.from_crs("EPSG:4326", spec["utm_crs"], always_xy=True)

    def get_elev_at(x_utm: float, y_utm: float) -> float:
        col = int((x_utm - transform.c) / transform.a)
        row = int((y_utm - transform.f) / transform.e)
        if 0 <= row < dem.shape[0] and 0 <= col < dem.shape[1]:
            val = float(dem[row, col])
            return val if val > -100 else 2.0
        return 2.0

    junctions: dict[str, dict] = {}
    conduits: list[dict] = []
    outfalls: dict[str, dict] = {}

    features = geojson.get("features", [])
    for idx, feat in enumerate(features):
        geom_type = feat.get("geometry", {}).get("type")
        coords = feat.get("geometry", {}).get("coordinates", [])
        props = feat.get("properties", {})

        if geom_type != "LineString" or len(coords) < 2:
            continue

        # Project coordinates
        utm_coords = [transformer.transform(lon, lat) for lon, lat in coords]
        start_pt = utm_coords[0]
        end_pt = utm_coords[-1]

        j_in_id = f"J_{idx:04d}_IN"
        j_out_id = f"J_{idx:04d}_OUT"

        z_in = get_elev_at(start_pt[0], start_pt[1])
        z_out = get_elev_at(end_pt[0], end_pt[1])

        # Ensure positive flow gradient
        if z_out >= z_in:
            z_out = max(z_in - 0.2, 0.5)

        junctions[j_in_id] = {
            "id": j_in_id,
            "x": start_pt[0],
            "y": start_pt[1],
            "elevation": round(z_in, 2),
            "max_depth": 2.5,
        }
        junctions[j_out_id] = {
            "id": j_out_id,
            "x": end_pt[0],
            "y": end_pt[1],
            "elevation": round(z_out, 2),
            "max_depth": 2.5,
        }

        # Calculate conduit length
        length_m = sum(
            math.hypot(utm_coords[i][0] - utm_coords[i - 1][0], utm_coords[i][1] - utm_coords[i - 1][1])
            for i in range(1, len(utm_coords))
        )
        length_m = max(length_m, 10.0)

        # Assign hydraulic diameter & Manning's n based on waterway type
        ww_type = props.get("waterway", "drain")
        if ww_type in ("canal", "river"):
            diameter_m = 4.0
            manning_n = 0.025
        elif ww_type in ("stream", "ditch"):
            diameter_m = 2.0
            manning_n = 0.020
        else:
            diameter_m = 1.2
            manning_n = 0.015

        slope = max((z_in - z_out) / length_m, 0.0005)
        # Manning's Equation: Q = (1/n) * A * R_h^(2/3) * S_0^(1/2) for full pipe
        area = (math.pi * (diameter_m / 2.0) ** 2)
        r_hyd = diameter_m / 4.0
        q_cap = (1.0 / manning_n) * area * (r_hyd ** (2.0 / 3.0)) * math.sqrt(slope)

        conduit_id = f"C_{idx:04d}"
        conduit_geom = [[round(p[0], 2), round(p[1], 2)] for p in utm_coords]
        conduits.append({
            "id": conduit_id,
            "from_node": j_in_id,
            "to_node": j_out_id,
            "length_m": round(length_m, 2),
            "diameter_m": diameter_m,
            "manning_n": manning_n,
            "slope": round(slope, 5),
            "capacity_cms": round(q_cap, 3),
            "waterway_type": ww_type,
            "osm_id": props.get("osm_id", idx),
            "geometry": conduit_geom,
        })

    # Pick lowest 5 junctions as outfalls
    sorted_j = sorted(junctions.values(), key=lambda j: j["elevation"])
    outfall_nodes = {j["id"]: j for j in sorted_j[:min(len(sorted_j), 10)]}
    for oid in outfall_nodes:
        if oid in junctions:
            del junctions[oid]

    # Generate EPA-SWMM .inp file content
    inp_lines = [
        "[TITLE]",
        f";; UFNS Operational 1D Stormwater Network Model for {spec['name']}",
        f";; Derived from OSM waterways and 30m GLO-30 DEM",
        "",
        "[OPTIONS]",
        "FLOW_UNITS           CMS",
        "INFILTRATION         HORTON",
        "FLOW_ROUTING         DYNWAVE",
        "START_DATE           08/27/2026",
        "START_TIME           00:00:00",
        "END_DATE             08/27/2026",
        "END_TIME             06:00:00",
        "REPORT_STEP          00:05:00",
        "DRY_STEP             00:01:00",
        "WET_STEP             00:01:00",
        "ROUTING_STEP         1.0",
        "ALLOW_PONDING        NO",
        "",
        "[JUNCTIONS]",
        ";;Name           Elevation  MaxDepth   InitDepth  SurDepth   Aponded",
    ]
    # Filter conduits to only those whose from and to nodes are in junctions or outfalls
    valid_node_ids = set(junctions.keys()) | set(outfall_nodes.keys())
    valid_conduits = [c for c in conduits if c["from_node"] in valid_node_ids and c["to_node"] in valid_node_ids]

    for j in junctions.values():
        inp_lines.append(f"{j['id']:<16} {j['elevation']:<10.2f} {j['max_depth']:<10.2f} 0.0        0.0        0.0")

    inp_lines.extend([
        "",
        "[OUTFALLS]",
        ";;Name           Elevation  Type  Stage/Gated",
    ])
    for o in outfall_nodes.values():
        inp_lines.append(f"{o['id']:<16} {o['elevation']:<10.2f} FREE  NO")

    inp_lines.extend([
        "",
        "[CONDUITS]",
        ";;Name           From             To               Length     Manning    InOffset   OutOffset  InitFlow   MaxFlow",
    ])
    for c in valid_conduits:
        inp_lines.append(
            f"{c['id']:<16} {c['from_node']:<16} {c['to_node']:<16} {c['length_m']:<10.2f} "
            f"{c['manning_n']:<10.4f} 0.0        0.0        0.0        0.0"
        )

    inp_lines.extend([
        "",
        "[XSECTIONS]",
        ";;Link           Shape        Geom1      Geom2      Geom3      Geom4      Barrels",
    ])
    for c in valid_conduits:
        inp_lines.append(f"{c['id']:<16} CIRCULAR     {c['diameter_m']:<10.2f} 0.0        0.0        0.0        1")

    inp_lines.extend([
        "",
        "[REPORT]",
        "INPUT YES",
        "CONTROLS YES",
        "NODES ALL",
        "LINKS ALL",
        "",
    ])

    inp_path = spec["out_dir"] / "drainage_network.inp"
    inp_path.write_text("\n".join(inp_lines), encoding="utf-8")

    inlet_list = [[round(j["x"], 2), round(j["y"], 2)] for j in junctions.values()]
    outfall_list = [[round(o["x"], 2), round(o["y"], 2)] for o in outfall_nodes.values()]
    channel_list = [
        {
            "channel_id": c["id"],
            "waterway": c["waterway_type"],
            "geometry": c["geometry"],
            "length_m": c["length_m"],
            "capacity_cms": c["capacity_cms"],
            "diameter_m": c["diameter_m"],
        }
        for c in conduits
    ]
    vent_coord = outfall_list[0] if outfall_list else (inlet_list[0] if inlet_list else [0.0, 0.0])

    drainage_graph = {
        "city": city,
        "crs": spec["utm_crs"],
        "junction_count": len(junctions) + len(outfall_nodes),
        "conduit_count": len(conduits),
        "total_conduit_length_m": round(sum(c["length_m"] for c in conduits), 2),
        "total_capacity_cms": round(sum(c["capacity_cms"] for c in conduits), 3),
        "inlets": inlet_list,
        "outfalls": outfall_list,
        "channels": channel_list,
        "vent": vent_coord,
        "conduits_sample": conduits[:50],
    }
    with open(spec["out_dir"] / "drainage_graph.json", "w", encoding="utf-8") as f:
        json.dump(drainage_graph, f, indent=2)

    print(f"        -> SWMM Model: {len(junctions)} junctions, {len(conduits)} conduits, {len(outfall_nodes)} outfalls -> {inp_path.name}")
    return drainage_graph


# ---------------------------------------------------------------------------
# 3. Road Graph Processing & Passability Indexing
# ---------------------------------------------------------------------------

def process_roads(city: str, spec: dict, dem: np.ndarray, transform: rasterio.Affine) -> dict:
    print(f"  [3/4] Processing Road Graph & B13 Passability Network ...")
    roads_path = spec["raw_dir"] / spec["roads_raw"]
    if not roads_path.exists():
        raise FileNotFoundError(f"Missing raw roads: {roads_path}")

    with open(roads_path, "r", encoding="utf-8") as f:
        geojson = json.load(f)

    transformer = pyproj.Transformer.from_crs("EPSG:4326", spec["utm_crs"], always_xy=True)

    def get_elev_at(x_utm: float, y_utm: float) -> float:
        col = int((x_utm - transform.c) / transform.a)
        row = int((y_utm - transform.f) / transform.e)
        if 0 <= row < dem.shape[0] and 0 <= col < dem.shape[1]:
            val = float(dem[row, col])
            return val if val > -100 else 2.0
        return 2.0

    nodes: dict[str, dict] = {}
    edges: list[dict] = []

    # Calculate DEM bounding box in UTM coordinates [xmin, ymin, xmax, ymax]
    x_c1 = transform.c
    x_c2 = transform.c + dem.shape[1] * transform.a
    y_r1 = transform.f
    y_r2 = transform.f + dem.shape[0] * transform.e
    bounds = [min(x_c1, x_c2), min(y_r1, y_r2), max(x_c1, x_c2), max(y_r1, y_r2)]

    features = geojson.get("features", [])
    clipped_lines: list[tuple[int, dict[str, Any], list[tuple[float, float]]]] = []
    vertex_counts: collections.Counter[tuple[float, float]] = collections.Counter()

    for idx, feat in enumerate(features):
        geom_type = feat.get("geometry", {}).get("type")
        coords = feat.get("geometry", {}).get("coordinates", [])
        props = feat.get("properties", {})

        if geom_type != "LineString" or len(coords) < 2:
            continue

        raw_utm_pts = [transformer.transform(lon, lat) for lon, lat in coords]
        utm_pts = [
            (round(pt[0], 1), round(pt[1], 1))
            for pt in raw_utm_pts
            if bounds[0] <= pt[0] <= bounds[2] and bounds[1] <= pt[1] <= bounds[3]
        ]
        if len(utm_pts) < 2:
            continue

        clipped_lines.append((idx, props, utm_pts))
        for pt in utm_pts:
            vertex_counts[pt] += 1
        # Force endpoints to always be graph nodes
        vertex_counts[utm_pts[0]] += 1
        vertex_counts[utm_pts[-1]] += 1

    edge_counter = 0
    adj_tmp: dict[str, list[str]] = collections.defaultdict(list)

    def _add_node(pt_xy: tuple[float, float]) -> str:
        nid = f"N_{pt_xy[0]:.1f}_{pt_xy[1]:.1f}"
        if nid not in nodes:
            nodes[nid] = {
                "id": nid,
                "x": round(pt_xy[0], 2),
                "y": round(pt_xy[1], 2),
                "elevation_m": round(get_elev_at(pt_xy[0], pt_xy[1]), 2),
            }
        return nid

    for osm_idx, props, utm_pts in clipped_lines:
        hw_type = props.get("highway", "primary")
        speed_kmh = (
            50.0 if hw_type in ("motorway", "trunk", "motorway_link", "trunk_link")
            else 35.0 if hw_type in ("primary", "secondary", "primary_link", "secondary_link")
            else 25.0
        )
        road_name = props.get("name") or props.get("name:en") or f"{hw_type.replace('_', ' ').title()} Road"

        # Split polyline at every shared OSM vertex (planar intersection/T-junction noding)
        seg_pts: list[tuple[float, float]] = [utm_pts[0]]
        for i in range(1, len(utm_pts)):
            pt = utm_pts[i]
            seg_pts.append(pt)
            is_terminal = (i == len(utm_pts) - 1)
            is_junction = vertex_counts[pt] >= 2
            if is_terminal or is_junction:
                if len(seg_pts) >= 2 and seg_pts[0] != seg_pts[-1]:
                    length_m = sum(
                        math.hypot(seg_pts[k][0] - seg_pts[k - 1][0], seg_pts[k][1] - seg_pts[k - 1][1])
                        for k in range(1, len(seg_pts))
                    )
                    if length_m >= 1.0:
                        start_id = _add_node(seg_pts[0])
                        end_id = _add_node(seg_pts[-1])
                        free_flow_time_s = length_m / (speed_kmh * 1000.0 / 3600.0)
                        mid_pt = seg_pts[len(seg_pts) // 2]
                        mid_elev = get_elev_at(mid_pt[0], mid_pt[1])
                        edge_id = f"R_{edge_counter:05d}"
                        edge_counter += 1
                        edges.append({
                            "edge_id": edge_id,
                            "from_node": start_id,
                            "to_node": end_id,
                            "highway": hw_type,
                            "name": road_name,
                            "length_m": round(length_m, 2),
                            "free_flow_time_s": round(free_flow_time_s, 1),
                            "midpoint_elevation_m": round(mid_elev, 2),
                            "wading_threshold_m": 0.30,  # ALIGNED WITH POLICY LIGHT_VEHICLE max_depth_m
                            "osm_id": props.get("osm_id", osm_idx),
                            "geometry": [[round(p[0], 2), round(p[1], 2)] for p in seg_pts],
                        })
                        adj_tmp[start_id].append(end_id)
                        adj_tmp[end_id].append(start_id)
                seg_pts = [pt]

    # Connected-component analysis so routing snaps cleanly to main reachable component
    visited: set[str] = set()
    components: list[list[str]] = []
    for nid in nodes:
        if nid in visited:
            continue
        comp: list[str] = []
        queue = collections.deque([nid])
        visited.add(nid)
        while queue:
            u = queue.popleft()
            comp.append(u)
            for v in adj_tmp.get(u, ()):
                if v not in visited:
                    visited.add(v)
                    queue.append(v)
        components.append(comp)
    components.sort(key=len, reverse=True)
    main_comp_size = len(components[0]) if components else 0
    for cid, comp in enumerate(components):
        is_main = (cid == 0)
        for nid in comp:
            nodes[nid]["component_id"] = cid
            nodes[nid]["is_main_component"] = is_main

    road_graph = {
        "city": city,
        "crs": spec["utm_crs"],
        "node_count": len(nodes),
        "edge_count": len(edges),
        "component_count": len(components),
        "main_component_node_count": main_comp_size,
        "nodes": nodes,
        "edges": edges,
    }
    with open(spec["out_dir"] / "road_graph.json", "w", encoding="utf-8") as f:
        json.dump(road_graph, f, indent=2)

    print(
        f"        -> Road Graph: {len(nodes)} nodes, {len(edges)} edges "
        f"({len(components)} components, main={main_comp_size} nodes) -> road_graph.json"
    )
    return road_graph


# ---------------------------------------------------------------------------
# 4. Scenario Synthesizer & Hyetographs
# ---------------------------------------------------------------------------

def process_scenarios(city: str, spec: dict) -> dict:
    print(f"  [4/4] Generating Validated City-Specific Scenarios (S1-S4) ...")
    from services.scenarios.validator import build_validated_scenario_envelope
    from services.scenarios.city_scenarios import get_city_scenarios

    scenarios_map = get_city_scenarios(city)
    scenarios = {}
    for sc_id in scenarios_map:
        scenarios[sc_id] = build_validated_scenario_envelope(city, sc_id)

    with open(spec["out_dir"] / "scenarios.json", "w", encoding="utf-8") as f:
        json.dump({"city": city, "scenarios": scenarios}, f, indent=2)

    print(f"        -> Scenarios S1-S4 validated and saved -> scenarios.json")
    return scenarios


# ---------------------------------------------------------------------------
# 5. Manifest & Lineage
# ---------------------------------------------------------------------------

def write_processed_manifest(city: str, spec: dict) -> None:
    out_dir = spec["out_dir"]
    files = {}
    for p in out_dir.iterdir():
        if p.is_file() and p.name != "manifest.json":
            files[p.name] = {
                "size_bytes": p.stat().st_size,
                "sha256": compute_sha256(p),
                "created_at": datetime.now(timezone.utc).isoformat(),
            }

    manifest = {
        "city": city,
        "status": "VALIDATED_PROCESSED_DATASET",
        "crs": spec["utm_crs"],
        "files": files,
    }
    with open(out_dir / "manifest.json", "w", encoding="utf-8") as f:
        json.dump(manifest, f, indent=2)
    print(f"  [OK] Processed manifest written -> {out_dir / 'manifest.json'}")


# ---------------------------------------------------------------------------
# Main Orchestrator
# ---------------------------------------------------------------------------

def main() -> None:
    parser = argparse.ArgumentParser(description="Transform city datasets for UFNS")
    parser.add_argument("--city", choices=list(CITY_SPECS) + ["all"], default="all")
    args = parser.parse_args()

    target_cities = list(CITY_SPECS) if args.city == "all" else [args.city]

    print("\n" + "=" * 70)
    print("  UFNS CITY DATASET TRANSFORMATION PIPELINE")
    print("=" * 70)

    for city in target_cities:
        spec = CITY_SPECS[city]
        print(f"\n>>> TRANSFORMING CITY: {spec['name'].upper()}")
        dem, grid, transform = process_dem(city, spec)
        process_drainage(city, spec, dem, transform, grid)
        process_roads(city, spec, dem, transform)
        process_scenarios(city, spec)
        write_processed_manifest(city, spec)

    print("\n" + "=" * 70)
    print("  [OK] ALL CITY DATASETS SUCCESSFULLY TRANSFORMED & VALIDATED")
    print("=" * 70 + "\n")


if __name__ == "__main__":
    main()
