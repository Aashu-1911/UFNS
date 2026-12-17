import React, { useState, useEffect, useCallback, useRef } from 'react';
import { Navbar } from './components/Navbar';
import { SidebarTabs } from './components/SidebarTabs';
import { MapView } from './components/MapView';
import { TimelineController } from './components/TimelineController';
import { MetricsBar } from './components/MetricsBar';
import {
  CityId,
  CityMetadata,
  ScenarioMeta,
  RoadSegment,
  RoadImpact,
  RouteResponse,
  LiveTelemetry,
  CriticalAssetItem,
  LayerState,
  MetricsSummary,
} from './types';
import { GridMeta } from './gl/coords';

interface CachedFrame {
  depth: Float32Array;
  roadImpacts: Record<string, RoadImpact>;
  metrics: MetricsSummary;
  grid?: any;
}

export const App: React.FC = () => {
  // Active City State
  const [activeCity, setActiveCity] = useState<CityId>('MUMBAI');
  const [cityMeta, setCityMeta] = useState<CityMetadata | null>(null);

  // Core Simulation & Scenario State
  const [scenarios, setScenarios] = useState<ScenarioMeta[]>([]);
  const [activeScenarioId, setActiveScenarioId] = useState<string>('S4');
  const [currentLead, setCurrentLead] = useState<number>(30);
  const [currentTimeStep, setCurrentTimeStep] = useState<number>(5);

  // Basemap & Asset Filter State
  const [basemapStyle, setBasemapStyle] = useState<'vector' | 'dark' | 'voyager' | 'satellite' | 'cad'>('dark');
  const [selectedAssetCategory, setSelectedAssetCategory] = useState<string>('ALL');

  // GIS Data Stores
  const [gridMeta, setGridMeta] = useState<GridMeta>({
    origin_x: 262955.5669,
    origin_y: 2088778.4453,
    width: 825,
    height: 1486,
    cell_size_m: 30.0,
    crs: 'EPSG:32643',
  });
  const [depthGrid, setDepthGrid] = useState<Float32Array | null>(null);
  const [roads, setRoads] = useState<RoadSegment[]>([]);
  const [roadImpacts, setRoadImpacts] = useState<Record<string, RoadImpact>>({});
  const [drainage, setDrainage] = useState<any>(null);
  const [criticalAssets, setCriticalAssets] = useState<CriticalAssetItem[]>([]);
  const [activeRoute, setActiveRoute] = useState<RouteResponse | null>(null);
  const [telemetry, setTelemetry] = useState<LiveTelemetry | null>(null);

  // Interactive Pin & Hotspot Focus States
  const [originCoord, setOriginCoord] = useState<[number, number]>([274500.0, 2108500.0]);
  const [destCoord, setDestCoord] = useState<[number, number]>([271600.0, 2111200.0]);
  const [isPinMode, setIsPinMode] = useState<'origin' | 'destination' | null>(null);
  const [focusedLocation, setFocusedLocation] = useState<{ x: number; y: number; zoom?: number; name?: string } | null>(null);

  // In-Memory Fast Frame Cache & Pre-Buffering State
  const frameCacheRef = useRef<Map<string, CachedFrame>>(new Map());
  const [bufferedLeads, setBufferedLeads] = useState<number[]>([]);
  const [isBuffering, setIsBuffering] = useState<boolean>(false);

  // Active Navigation Pillar Tab
  const [activeTab, setActiveTab] = useState<'prediction' | 'blockages' | 'routing' | 'command'>('prediction');

  // Clean Layer Defaults (Clutter & smog turned OFF by default!)
  const [layers, setLayers] = useState<LayerState>({
    flood_2d: true,
    flood_1d: false, // Managed cleanly by activeTab
    roads: true,
    passability: true,
    policyFilter: false,
    drainage: true,
    assets: false,   // Off by default to avoid overlapping text badges
    tiles: true,
    elevation: false,
    rainfall: false, // Off by default to keep map clear and legible
    radar: false,    // Off by default
    vuln: false,
    sponge: false,
    risk: false,
  });

  // Loading indicator state
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [loadingMessage, setLoadingMessage] = useState<string>('Initializing High-Resolution Flood Engine...');

  // Real-Time Metrics State
  const [metrics, setMetrics] = useState<MetricsSummary>({
    lead_minutes: 30,
    rainfall_rate_mmh: 45.0,
    peak_depth_m: 0.61,
    flooded_area_m2: 384000,
    dry_roads_count: 1948,
    passable_roads_count: 34,
    impassable_roads_count: 18,
    surcharged_nodes_count: 48,
    storage_volume_m3: 124000,
    outfall_q_m3s: 82.5,
    active_model: 'Hydrodynamic (2D)',
    dataset_source: 'REAL_OBSERVED',
  });

  // Helper to parse raw API frame payload
  const parseFramePayload = useCallback((data: any, scenarioId: string, lead: number): CachedFrame => {
    const rawDepth = data.depth || data.depth_grid || data.grid_depth;
    let parsedDepth: Float32Array;
    if (rawDepth) {
      if (Array.isArray(rawDepth) && Array.isArray(rawDepth[0])) {
        const rows = rawDepth.length;
        const cols = rawDepth[0].length;
        parsedDepth = new Float32Array(rows * cols);
        for (let r = 0; r < rows; r++) {
          for (let c = 0; c < cols; c++) {
            parsedDepth[r * cols + c] = rawDepth[r][c];
          }
        }
      } else if (rawDepth instanceof Float32Array) {
        parsedDepth = rawDepth;
      } else {
        parsedDepth = new Float32Array(rawDepth);
      }
    } else {
      parsedDepth = new Float32Array(gridMeta.width * gridMeta.height);
    }

    const impacts: Record<string, RoadImpact> = {};
    if (Array.isArray(data.road_impacts)) {
      data.road_impacts.forEach((v: any) => {
        const rId = v.road_id || v.id;
        if (rId) {
          impacts[rId] = {
            road_id: rId,
            classification: v.classification || (v.status === 'IMPASSABLE' ? 'IMPASSABLE' : (v.max_depth_m > 0.15 ? 'CAUTION' : 'DRY')),
            max_depth_m: v.max_depth_m ?? v.peak_depth_m ?? v.depth_m ?? 0.0,
            mean_depth_m: v.mean_depth_m,
            hazard_score: v.hazard_score,
            hazard_level: v.hazard_level,
            flood_trend: v.flood_trend,
            confidence: v.confidence,
            blockage_cause: v.blockage_cause,
            passability: v.passability || (v.status === 'IMPASSABLE' ? 'IMPASSABLE' : 'PASSABLE'),
            is_passable: v.is_passable ?? (v.status !== 'IMPASSABLE'),
            effective_speed_kmh: v.effective_speed_kmh ?? v.velocity_ms ?? 30.0,
          };
        }
      });
    } else if (data.road_impacts && typeof data.road_impacts === 'object') {
      Object.entries(data.road_impacts).forEach(([k, v]: [string, any]) => {
        impacts[k] = {
          road_id: k,
          classification: v.classification || (v.status === 'IMPASSABLE' ? 'IMPASSABLE' : 'DRY'),
          max_depth_m: v.max_depth_m ?? v.depth_m ?? 0.0,
          mean_depth_m: v.mean_depth_m,
          hazard_score: v.hazard_score,
          hazard_level: v.hazard_level,
          flood_trend: v.flood_trend,
          confidence: v.confidence,
          blockage_cause: v.blockage_cause,
          passability: v.passability || (v.status === 'IMPASSABLE' ? 'IMPASSABLE' : 'PASSABLE'),
          is_passable: v.is_passable ?? (v.status !== 'IMPASSABLE'),
          effective_speed_kmh: v.effective_speed_kmh ?? v.velocity_ms ?? 0.0,
        };
      });
    }

    // Dynamic Road Classification Counts (no hardcoded fallback defaults)
    const impactList = Object.values(impacts);
    const impCount = impactList.filter((i) => i.classification === 'IMPASSABLE' || i.classification === 'HIGH_IMPACT').length;
    const cautCount = impactList.filter((i) => i.classification === 'CAUTION' || i.classification === 'LOW_IMPACT').length;
    const dryCount = impactList.filter((i) => i.classification === 'DRY').length;

    const m = data.metrics || {};
    const parsedMetrics: MetricsSummary = {
      lead_minutes: lead,
      rainfall_rate_mmh: m.rainfall_rate_mmh ?? data.rainfall?.current_intensity_mmh ?? 0.0,
      peak_depth_m: m.peak_depth_m ?? 0.0,
      flooded_area_m2: m.flooded_area_m2 ?? 0.0,
      dry_roads_count: m.dry_roads_count ?? dryCount,
      passable_roads_count: m.passable_roads_count ?? cautCount,
      impassable_roads_count: m.impassable_roads_count ?? impCount,
      unknown_hazard_roads_count: m.unknown_hazard_roads_count ?? 0,
      surcharged_nodes_count: m.surcharged_nodes_count ?? 0,
      storage_volume_m3: m.storage_volume_m3 ?? 0.0,
      outfall_q_m3s: m.outfall_q_m3s ?? 0.0,
      max_velocity_ms: m.max_velocity_ms ?? 0.0,
      mass_closure_error_pct: m.mass_closure_error_pct ?? data.validation?.mass_balance?.mass_closure_error_pct ?? null,
      flood_trend: m.flood_trend || 'STABLE',
      is_interpolated: Boolean(data.is_interpolated),
      validation_status: data.validation?.validation_status || 'NEEDS REVIEW',
      active_model: m.active_model || 'Hydrodynamic (2D SWE)',
      dataset_source: m.dataset_source || 'SYNTHETIC_DESIGN',
    };

    let gridObj: any = undefined;
    if (data.grid) {
      gridObj = {
        width: data.grid.width || data.grid.cols || (data.grid.shape ? data.grid.shape[1] : undefined),
        height: data.grid.height || data.grid.rows || (data.grid.shape ? data.grid.shape[0] : undefined),
        origin_x: data.grid.origin_x ?? (data.grid.origin ? data.grid.origin[0] : undefined),
        origin_y: data.grid.origin_y ?? (data.grid.origin ? data.grid.origin[1] : undefined),
        cell_size_m: data.grid.cell_size_m,
        crs: data.grid.crs,
      };
    }

    return {
      depth: parsedDepth,
      roadImpacts: impacts,
      metrics: parsedMetrics,
      grid: gridObj,
    };
  }, [gridMeta.width, gridMeta.height, telemetry?.precip_rate_mmh, roads.length]);

  // Sub-frame linear interpolation
  const getInterpolatedFrame = useCallback((scenarioId: string, exactLead: number): CachedFrame | null => {
    const keyExact = `${scenarioId}_${exactLead}`;
    if (frameCacheRef.current.has(keyExact)) {
      return frameCacheRef.current.get(keyExact)!;
    }

    const lowerKeyframe = Math.floor(exactLead / 5) * 5;
    const upperKeyframe = lowerKeyframe + 5;
    const keyLower = `${scenarioId}_${lowerKeyframe}`;
    const keyUpper = `${scenarioId}_${upperKeyframe}`;

    const lowerFrame = frameCacheRef.current.get(keyLower);
    const upperFrame = frameCacheRef.current.get(keyUpper);

    if (lowerFrame && upperFrame) {
      const alpha = (exactLead - lowerKeyframe) / 5.0;
      const len = lowerFrame.depth.length;
      const interpDepth = new Float32Array(len);
      for (let i = 0; i < len; i++) {
        interpDepth[i] = lowerFrame.depth[i] * (1 - alpha) + upperFrame.depth[i] * alpha;
      }

      const interpMetrics: MetricsSummary = {
        ...lowerFrame.metrics,
        lead_minutes: exactLead,
        is_interpolated: true,
        peak_depth_m: lowerFrame.metrics.peak_depth_m * (1 - alpha) + upperFrame.metrics.peak_depth_m * alpha,
        flooded_area_m2: Math.round(lowerFrame.metrics.flooded_area_m2 * (1 - alpha) + upperFrame.metrics.flooded_area_m2 * alpha),
        rainfall_rate_mmh: lowerFrame.metrics.rainfall_rate_mmh * (1 - alpha) + upperFrame.metrics.rainfall_rate_mmh * alpha,
        outfall_q_m3s: lowerFrame.metrics.outfall_q_m3s * (1 - alpha) + upperFrame.metrics.outfall_q_m3s * alpha,
        storage_volume_m3: lowerFrame.metrics.storage_volume_m3 * (1 - alpha) + upperFrame.metrics.storage_volume_m3 * alpha,
        impassable_roads_count: Math.round(lowerFrame.metrics.impassable_roads_count * (1 - alpha) + upperFrame.metrics.impassable_roads_count * alpha),
        passable_roads_count: Math.round(lowerFrame.metrics.passable_roads_count * (1 - alpha) + upperFrame.metrics.passable_roads_count * alpha),
        dry_roads_count: Math.round(lowerFrame.metrics.dry_roads_count * (1 - alpha) + upperFrame.metrics.dry_roads_count * alpha),
      };

      const blendedFrame: CachedFrame = {
        depth: interpDepth,
        roadImpacts: alpha < 0.5 ? lowerFrame.roadImpacts : upperFrame.roadImpacts,
        metrics: interpMetrics,
        grid: lowerFrame.grid,
      };
      return blendedFrame;
    }

    return lowerFrame || upperFrame || null;
  }, []);

  // Pre-load horizon frames in background
  const preloadHorizon = useCallback(async (horizonMinutes = 60, stepMinutes = 5) => {
    setIsBuffering(true);
    const leadsToFetch: number[] = [];
    for (let l = 0; l <= horizonMinutes; l += stepMinutes) {
      const key = `${activeScenarioId}_${l}`;
      if (!frameCacheRef.current.has(key)) {
        leadsToFetch.push(l);
      }
    }

    if (leadsToFetch.length === 0) {
      setIsBuffering(false);
      return;
    }

    const batchSize = 4;
    for (let i = 0; i < leadsToFetch.length; i += batchSize) {
      const batch = leadsToFetch.slice(i, i + batchSize);
      await Promise.all(
        batch.map(async (lead) => {
          try {
            const url = activeScenarioId === 'REALTIME'
              ? `/api/v1/nowcast/realtime/frame?lead=${lead}`
              : `/api/v1/scenarios/${activeScenarioId}/frame?lead=${lead}`;
            const res = await fetch(url);
            if (res.ok) {
              const data = await res.json();
              const cached = parseFramePayload(data, activeScenarioId, lead);
              frameCacheRef.current.set(`${activeScenarioId}_${lead}`, cached);
            }
          } catch (e) {
            console.warn(`Error preloading frame ${lead}:`, e);
          }
        })
      );

      const buffered = Array.from(frameCacheRef.current.keys())
        .filter((k) => k.startsWith(`${activeScenarioId}_`))
        .map((k) => parseInt(k.split('_')[1], 10))
        .sort((a, b) => a - b);
      setBufferedLeads(buffered);
    }
    setIsBuffering(false);
  }, [activeScenarioId, parseFramePayload]);

  // Load single or interpolated frame
  const loadFrame = useCallback(async (scenarioId: string, lead: number, showBlockingLoader = false) => {
    const cached = getInterpolatedFrame(scenarioId, lead);
    if (cached) {
      setDepthGrid(cached.depth);
      setRoadImpacts(cached.roadImpacts);
      setMetrics(cached.metrics);
      if (cached.grid) setGridMeta((prev) => ({ ...prev, ...cached.grid }));
      return;
    }

    if (showBlockingLoader) {
      setIsLoading(true);
      setLoadingMessage(`Solving Coupled Hydrodynamic Equations (T+${lead}m)...`);
    }

    try {
      const url = scenarioId === 'REALTIME'
        ? `/api/v1/nowcast/realtime/frame?lead=${lead}`
        : `/api/v1/scenarios/${scenarioId}/frame?lead=${lead}`;
      const res = await fetch(url);
      if (res.ok) {
        const data = await res.json();
        const parsed = parseFramePayload(data, scenarioId, lead);
        frameCacheRef.current.set(`${scenarioId}_${lead}`, parsed);
        setDepthGrid(parsed.depth);
        setRoadImpacts(parsed.roadImpacts);
        setMetrics(parsed.metrics);
        if (parsed.grid) setGridMeta((prev) => ({ ...prev, ...parsed.grid }));

        setBufferedLeads((prev) => Array.from(new Set([...prev, lead])).sort((a, b) => a - b));
      }
    } catch (e) {
      console.error('Error fetching frame:', e);
    } finally {
      if (showBlockingLoader) setIsLoading(false);
    }
  }, [getInterpolatedFrame, parseFramePayload]);

  // Load City Data (strictly invalidates cached frames & stale state on city switch)
  const loadCityData = useCallback(async (city: CityId) => {
    setIsLoading(true);
    setLoadingMessage(`Loading High-Precision GIS Topography & Drainage Network for ${city}...`);
    frameCacheRef.current.clear();
    setBufferedLeads([]);
    setActiveRoute(null);
    setDepthGrid(null);
    setRoadImpacts({});
    try {
      await fetch('/api/v1/city/switch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ city_id: city }),
      });

      const [metaRes, scenRes, roadsRes, drainRes, assetsRes, telemRes] = await Promise.all([
        fetch('/api/v1/city/active'),
        fetch('/api/v1/scenarios'),
        fetch('/api/v1/roads'),
        fetch('/api/v1/drainage/points'),
        fetch(`/api/v1/vulnerability/assets?city=${city}`),
        fetch('/api/v1/telemetry/live'),
      ]);

      if (metaRes.ok) {
        const m = await metaRes.json();
        setCityMeta(m);
        if (m.grid_spec?.bounds) {
          const b = m.grid_spec.bounds;
          setGridMeta({
            origin_x: b[0],
            origin_y: b[1],
            width: m.grid_spec.width,
            height: m.grid_spec.height,
            cell_size_m: m.grid_spec.cell_size_m,
            crs: m.grid_spec.crs_wkt_or_epsg,
          });
        }
      }

      if (scenRes.ok) {
        const sc = await scenRes.json();
        setScenarios(sc.scenarios || []);
      }

      if (roadsRes.ok) {
        const r = await roadsRes.json();
        setRoads(r.features || r.roads || []);
      }

      if (drainRes.ok) {
        const d = await drainRes.json();
        setDrainage(d);
      }

      if (assetsRes.ok) {
        const a = await assetsRes.json();
        setCriticalAssets(a.assets || []);
      }

      if (telemRes.ok) {
        const t = await telemRes.json();
        setTelemetry(t);
      }

      // Default Origin / Destination Coordinates per City
      if (city === 'MUMBAI') {
        setOriginCoord([274500.0, 2108500.0]); // Bandra Terminus
        setDestCoord([271600.0, 2111200.0]);   // Cooper Hospital
      } else if (city === 'VIJAYAWADA') {
        setOriginCoord([462400.0, 1825200.0]); // PNBS Bus Station
        setDestCoord([463200.0, 1826400.0]);   // GGH Hospital
      }
    } catch (e) {
      console.error('Error loading city data:', e);
    } finally {
      setIsLoading(false);
    }
  }, []);

  // Track active route params to auto-refresh when scenario/lead changes manually
  const lastRouteParamsRef = useRef<{
    origin: [number, number];
    destination: [number, number];
    mode: string;
    vehicleProfile: string;
  } | null>(null);

  // Handle Route Calculation via backend /api/v1/routes
  const handleCalculateRoute = useCallback(async (
    origin: [number, number],
    destination: [number, number],
    mode: string = 'flood_aware',
    vehicleProfile: string = 'LIGHT_VEHICLE'
  ): Promise<RouteResponse | null> => {
    lastRouteParamsRef.current = { origin, destination, mode, vehicleProfile };
    try {
      const res = await fetch('/api/v1/routes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          scenario_id: activeScenarioId,
          lead: currentLead,
          origin,
          destination,
          mode,
          vehicle_profile: vehicleProfile,
        }),
      });
      if (res.ok) {
        const routeData = await res.json();
        const found = Boolean(routeData.route_found ?? false);
        const waypoints = found ? (routeData.waypoints || routeData.flood_aware?.coordinates || []) : [];
        const mapped: RouteResponse = {
          route_found: found,
          status: routeData.comparison?.status || (found ? 'PASSABLE' : 'NO_SAFE_ROUTE'),
          mode: routeData.mode || mode,
          vehicle_profile: routeData.vehicle_profile || vehicleProfile,
          wading_threshold_m: routeData.wading_threshold_m ?? undefined,
          total_distance_m: routeData.total_distance_m ?? (found ? routeData.flood_aware?.length_m : 0) ?? 0,
          estimated_travel_time_min: routeData.estimated_travel_time_min ?? Math.round(((routeData.flood_aware?.travel_time_s || 0) / 60) * 10) / 10,
          max_encountered_depth_m: found ? (routeData.max_encountered_depth_m ?? routeData.flood_aware?.max_flood_depth_m ?? 0.0) : null,
          safety_status: routeData.safety_status || (found ? 'SAFE' : 'NO_SAFE_ROUTE'),
          baseline: routeData.baseline ? {
            route_found: Boolean(routeData.baseline.route_found ?? (routeData.baseline.length_m > 0)),
            distance_m: routeData.baseline.length_m ?? routeData.baseline.distance_m ?? 0,
            travel_time_min: routeData.baseline.travel_time_min ?? Math.round(((routeData.baseline.travel_time_s || 0) / 60) * 10) / 10,
            max_depth_m: routeData.baseline.max_flood_depth_m ?? routeData.baseline.max_depth_m ?? null,
            is_passable: routeData.baseline.is_passable,
          } : undefined,
          baseline_waypoints: routeData.baseline_waypoints || routeData.baseline?.coordinates || [],
          flood_aware: routeData.flood_aware ? {
            route_found: Boolean(routeData.flood_aware.route_found),
            distance_m: routeData.flood_aware.length_m ?? 0,
            travel_time_min: routeData.flood_aware.travel_time_min ?? Math.round(((routeData.flood_aware.travel_time_s || 0) / 60) * 10) / 10,
            max_depth_m: routeData.flood_aware.max_flood_depth_m ?? null,
            is_passable: routeData.flood_aware.is_passable,
          } : undefined,
          difference: routeData.comparison ? {
            additional_distance_m: routeData.comparison.detour_distance_m ?? 0,
            additional_travel_time_min: Math.round(((routeData.comparison.detour_time_s || 0) / 60) * 10) / 10,
          } : undefined,
          waypoints,
          segments: routeData.segments || [],
          itinerary: routeData.itinerary && routeData.itinerary.length > 0 ? routeData.itinerary : (
            found
              ? [
                  `Route evaluated against ${vehicleProfile} wading & D*V hazard policy (${routeData.threshold_source || 'B13'}).`,
                  `Max sampled road flood depth: ${(routeData.max_encountered_depth_m ?? 0).toFixed(2)} m.`,
                ]
              : ['No safe passable corridor found under active flood hazard threshold.']
          ),
          provenance_label: routeData.validation_status || 'NEEDS REVIEW',
        };
        setActiveRoute(mapped);
        return mapped;
      }
    } catch (e) {
      console.error('Route calculation error:', e);
    }
    return null;
  }, [activeScenarioId, currentLead]);

  // Canvas click handler when user drops pins on map
  const handleMapClickCoord = (coord: [number, number]) => {
    if (isPinMode === 'origin') {
      setOriginCoord(coord);
      setIsPinMode('destination');
    } else if (isPinMode === 'destination') {
      setDestCoord(coord);
      setIsPinMode(null);
      handleCalculateRoute(originCoord, coord, 'flood_aware');
    }
  };

  const handleFocusLocation = (x: number, y: number, zoom = 2.2, name = '') => {
    setFocusedLocation({ x, y, zoom, name });
  };

  const handleClearFocus = () => {
    setFocusedLocation(null);
  };

  // Initial Startup
  useEffect(() => {
    loadCityData(activeCity);
  }, [activeCity, loadCityData]);

  // When scenario changes
  useEffect(() => {
    loadFrame(activeScenarioId, currentLead, false);
    preloadHorizon(60, 5);
  }, [activeScenarioId, preloadHorizon]);

  // When lead changes
  useEffect(() => {
    loadFrame(activeScenarioId, currentLead, false);
  }, [currentLead, activeScenarioId, loadFrame]);

  // Auto-refresh active route (debounced) when scenario or lead changes so route stays synced with flood state
  useEffect(() => {
    if (!lastRouteParamsRef.current) return;
    const timer = window.setTimeout(() => {
      const p = lastRouteParamsRef.current;
      if (p) {
        handleCalculateRoute(p.origin, p.destination, p.mode, p.vehicleProfile);
      }
    }, 180);
    return () => window.clearTimeout(timer);
  }, [activeScenarioId, currentLead, handleCalculateRoute]);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', width: '100vw', height: '100vh', background: '#030712', overflow: 'hidden' }}>
      {/* 1. Sleek Top Navigation Bar */}
      <Navbar
        activeCity={activeCity}
        onCityChange={(city) => {
          setActiveCity(city);
          setActiveRoute(null);
          lastRouteParamsRef.current = null;
          frameCacheRef.current.clear();
          setBufferedLeads([]);
        }}
        cityMeta={cityMeta}
        telemetry={telemetry}
      />

      {/* 2. Main Middle Viewport (Sidebar + Map) */}
      <div style={{ display: 'flex', flex: 1, height: 'calc(100vh - 48px - 58px - 44px)', overflow: 'hidden', position: 'relative' }}>
        {/* Left Sidebar Tabs (Flood Prediction, Drain Blockages & Roads, Safe Route) */}
        <SidebarTabs
          scenarios={scenarios}
          activeScenarioId={activeScenarioId}
          onScenarioChange={(scId) => {
            setActiveScenarioId(scId);
            setCurrentLead(30);
          }}
          currentLead={currentLead}
          telemetry={telemetry}
          activeRoute={activeRoute}
          onCalculateRoute={handleCalculateRoute}
          criticalAssets={criticalAssets}
          roads={roads}
          roadImpacts={roadImpacts}
          activeCity={activeCity}
          focusedLocation={focusedLocation}
          onFocusLocation={handleFocusLocation}
          onClearFocus={handleClearFocus}
          isPinMode={isPinMode}
          onSetPinMode={setIsPinMode}
          originCoord={originCoord}
          destCoord={destCoord}
          onSetOriginCoord={setOriginCoord}
          onSetDestCoord={setDestCoord}
          drainage={drainage}
          activeTab={activeTab}
          onTabChange={setActiveTab}
        />

        {/* Center / Right Dynamic Canvas Map View */}
        <div style={{ flex: 1, position: 'relative', height: '100%', overflow: 'hidden' }}>
          <MapView
            cityMeta={cityMeta}
            gridMeta={gridMeta}
            depthGrid={depthGrid}
            roads={roads}
            roadImpacts={roadImpacts}
            drainage={drainage}
            criticalAssets={criticalAssets}
            activeRoute={activeRoute}
            currentLead={currentLead}
            minDepthThreshold={0.02}
            layers={layers}
            onLayersChange={setLayers}
            isLoading={isLoading}
            loadingMessage={loadingMessage}
            telemetry={telemetry}
            basemapStyle={basemapStyle}
            onBasemapChange={setBasemapStyle}
            selectedAssetCategory={selectedAssetCategory}
            focusedLocation={focusedLocation}
            onClearFocus={handleClearFocus}
            isPinMode={isPinMode}
            onMapClickCoord={handleMapClickCoord}
            originCoord={originCoord}
            destCoord={destCoord}
            activeTab={activeTab}
            activeScenarioId={activeScenarioId}
            metrics={metrics}
          />
        </div>
      </div>

      {/* 3. Bottom Smooth 0-3h Timeline Controller */}
      <TimelineController
        currentLead={currentLead}
        onLeadChange={setCurrentLead}
        maxLead={180}
        step={currentTimeStep}
        onStepChange={setCurrentTimeStep}
        bufferedLeads={bufferedLeads}
        isBuffering={isBuffering}
        onPreloadHorizon={preloadHorizon}
      />

      {/* 4. Bottom Real-Time Telemetry Metrics Strip */}
      <MetricsBar metrics={metrics} />
    </div>
  );
};
