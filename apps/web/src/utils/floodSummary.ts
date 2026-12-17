import { MetricsSummary, RoadImpact, RoadSegment } from '../types';
import { GridMeta } from '../gl/coords';

export interface RoadImpactSummary {
  total: number;
  critical: number; // IMPASSABLE + HIGH_IMPACT (>30cm or D*V>0.35)
  caution: number;  // CAUTION + LOW_IMPACT (5-30cm passable slow)
  dry: number;      // DRY (<=5cm)
  unknown: number;  // UNKNOWN_HAZARD (masked sea-bridge / outside raster)
}

/**
 * Single source of truth for classifying road segments across MapView,
 * SidebarTabs (Prediction & Blockages), and MetricsBar.
 * Matches backend metrics.impassable_roads_count / passable_roads_count / dry_roads_count / unknown_hazard_roads_count.
 */
export function summarizeRoadImpacts(
  roadImpacts: Record<string, RoadImpact>,
  metrics?: MetricsSummary | null
): RoadImpactSummary {
  const values = Object.values(roadImpacts);
  if (values.length > 0) {
    let critical = 0;
    let caution = 0;
    let dry = 0;
    let unknown = 0;

    for (let i = 0; i < values.length; i++) {
      const cls = values[i].classification;
      if (cls === 'UNKNOWN_HAZARD') {
        unknown += 1;
      } else if (cls === 'IMPASSABLE' || cls === 'HIGH_IMPACT') {
        critical += 1;
      } else if (cls === 'CAUTION' || cls === 'LOW_IMPACT') {
        caution += 1;
      } else {
        dry += 1;
      }
    }

    return {
      total: values.length,
      critical,
      caution,
      dry,
      unknown,
    };
  }

  return {
    total: 0,
    critical: metrics?.impassable_roads_count ?? 0,
    caution: metrics?.passable_roads_count ?? 0,
    dry: metrics?.dry_roads_count ?? 0,
    unknown: metrics?.unknown_hazard_roads_count ?? 0,
  };
}

/**
 * Canonical hotspot water-depth sampler shared by MapView canvas markers and SidebarTabs list.
 * Samples the 3x3 DEM grid window at the landmark coordinate AND road segments within 350 m.
 */
export function sampleHotspotDepthCm(
  utm: [number, number],
  depthGrid: Float32Array | null | undefined,
  gridMeta: GridMeta | null | undefined,
  roads: RoadSegment[],
  roadImpacts: Record<string, RoadImpact>
): number {
  let maxM = 0.0;

  if (depthGrid && depthGrid.length > 0 && gridMeta && gridMeta.width > 0 && gridMeta.height > 0) {
    const cs = gridMeta.cell_size_m || 30.0;
    const gw = gridMeta.width;
    const gh = gridMeta.height;
    const ox = gridMeta.origin_x || 0;
    const oy = gridMeta.origin_y || 0;
    const col0 = Math.floor((utm[0] - ox) / cs);
    const row0 = Math.floor(((oy + gh * cs) - utm[1]) / cs);
    for (let dr = -1; dr <= 1; dr++) {
      for (let dc = -1; dc <= 1; dc++) {
        const r = row0 + dr;
        const c = col0 + dc;
        if (r >= 0 && r < gh && c >= 0 && c < gw) {
          const val = depthGrid[r * gw + c] || 0.0;
          if (val > maxM) maxM = val;
        }
      }
    }
  }

  for (let i = 0; i < roads.length; i++) {
    const r = roads[i];
    if (!r.geometry || r.geometry.length < 2) continue;
    const imp = roadImpacts[r.road_id];
    if (!imp || imp.classification === 'UNKNOWN_HAZARD' || imp.max_depth_m == null || imp.max_depth_m <= 0) {
      continue;
    }
    const mid = r.geometry[Math.floor(r.geometry.length / 2)];
    if (Math.abs(mid[0] - utm[0]) < 350 && Math.abs(mid[1] - utm[1]) < 350) {
      if (imp.max_depth_m > maxM) maxM = imp.max_depth_m;
    }
  }

  return Math.round(maxM * 100);
}
