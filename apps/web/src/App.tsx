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

const MAX_CACHED_FRAMES = 18;
const SCENARIO_SWITCH_WAIT_SECONDS = 10;

const createEmptyMetrics = (lead = 0): MetricsSummary => ({
  lead_minutes: lead,
  rainfall_rate_mmh: 0.0,
  peak_depth_m: 0.0,
  flooded_area_m2: 0.0,
  dry_roads_count: 0,
  passable_roads_count: 0,
  impassable_roads_count: 0,
  unknown_hazard_roads_count: 0,
  surcharged_nodes_count: 0,
  storage_volume_m3: 0.0,
  outfall_q_m3s: 0.0,
  max_velocity_ms: 0.0,
  mass_closure_error_pct: null,
  flood_trend: 'STABLE',
  is_interpolated: false,
  validation_status: 'NEEDS REVIEW',
  active_model: 'C++20 Audusse 2D SWE',
  dataset_source: 'SYNTHETIC_DESIGN',
});

export const App: React.FC = () => {
  // Active City State
  const [activeCity, setActiveCity] = useState<CityId>('MUMBAI');
  const [cityMeta, setCityMeta] = useState<CityMetadata | null>(null);

  // Core Simulation & Scenario State
  const [scenarios, setScenarios] = useState<ScenarioMeta[]>([]);
  const [activeScenarioId, setActiveScenarioId] = useState<string>('S4');
  const [currentLead, setCurrentLead] = useState<number>(0);
  const [currentTimeStep, setCurrentTimeStep] = useState<number>(5);
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [switchCountdown, setSwitchCountdown] = useState<number | null>(null);
  const [pendingScenarioLabel, setPendingScenarioLabel] = useState<string>('');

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

  // In-Memory Fast Bounded Frame Cache & Pre-Buffering State
  const frameCacheRef = useRef<Map<string, CachedFrame>>(new Map());
  const scenarioEpochRef = useRef<number>(0);
  const frameAbortRef = useRef<AbortController | null>(null);
  const preloadAbortRef = useRef<AbortController | null>(null);
  const routeAbortRef = useRef<AbortController | null>(null);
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

  // Loading indicator state (city loading strictly separated from frame loading so useEffects never loop)
  const [isCityLoading, setIsCityLoading] = useState<boolean>(true);
  const [isFrameLoading, setIsFrameLoading] = useState<boolean>(false);
  const [loadingMessage, setLoadingMessage] = useState<string>('Initializing High-Resolution Flood Engine...');
  const [loadError, setLoadError] = useState<string | null>(null);

  // Real-Time Metrics State (always starts cleanly at zeroed T+0m baseline)
  const [metrics, setMetrics] = useState<MetricsSummary>(() => createEmptyMetrics(0));

  // Bounded LRU cache helper: isolates cache strictly to active scenario & caps RAM
  const putBoundedFrame = useCallback((scenarioId: string, lead: number, frame: CachedFrame) => {
    const cache = frameCacheRef.current;
    const prefix = `${scenarioId}_`;
    for (const k of Array.from(cache.keys())) {
      if (!k.startsWith(prefix)) {
        cache.delete(k);
      }
    }
    const key = `${scenarioId}_${lead}`;
    if (cache.has(key)) {
      cache.delete(key);
    } else if (cache.size >= MAX_CACHED_FRAMES) {
      const oldestKey = cache.keys().next().value;
      if (oldestKey !== undefined) {
        cache.delete(oldestKey);
      }
    }
    cache.set(key, frame);
  }, []);

  const gridMetaRef = useRef<GridMeta>(gridMeta);
  gridMetaRef.current = gridMeta;

  // Helper to parse raw API frame payload (stores compact RoadImpact objects to curb heap size)
  const parseFramePayload = useCallback((data: any, _scenarioId: string, lead: number): CachedFrame => {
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
      parsedDepth = new Float32Array(gridMetaRef.current.width * gridMetaRef.current.height);
    }

    const impacts: Record<string, RoadImpact> = {};
    if (Array.isArray(data.road_impacts)) {
      for (let i = 0; i < data.road_impacts.length; i++) {
        const v = data.road_impacts[i];
        const rId = v.road_id || v.id;
        if (rId) {
          impacts[rId] = {
            road_id: rId,
            classification: v.classification || (v.status === 'IMPASSABLE' ? 'IMPASSABLE' : (v.max_depth_m > 0.15 ? 'CAUTION' : 'DRY')),
            max_depth_m: v.max_depth_m ?? v.peak_depth_m ?? v.depth_m ?? 0.0,
            hazard_score: v.hazard_score,
            hazard_level: v.hazard_level,
            flood_trend: v.flood_trend,
            passability: v.passability || (v.status === 'IMPASSABLE' ? 'IMPASSABLE' : 'PASSABLE'),
            is_passable: v.is_passable ?? (v.status !== 'IMPASSABLE'),
            effective_speed_kmh: v.effective_speed_kmh ?? v.velocity_ms ?? 30.0,
          };
        }
      }
    } else if (data.road_impacts && typeof data.road_impacts === 'object') {
      Object.entries(data.road_impacts).forEach(([k, v]: [string, any]) => {
        impacts[k] = {
          road_id: k,
          classification: v.classification || (v.status === 'IMPASSABLE' ? 'IMPASSABLE' : 'DRY'),
          max_depth_m: v.max_depth_m ?? v.depth_m ?? 0.0,
          hazard_score: v.hazard_score,
          hazard_level: v.hazard_level,
          flood_trend: v.flood_trend,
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
  }, []);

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

      const refMetrics = alpha < 0.5 ? lowerFrame.metrics : upperFrame.metrics;
      const interpMetrics: MetricsSummary = {
        ...refMetrics,
        lead_minutes: exactLead,
        is_interpolated: true,
        peak_depth_m: lowerFrame.metrics.peak_depth_m * (1 - alpha) + upperFrame.metrics.peak_depth_m * alpha,
        flooded_area_m2: Math.round(lowerFrame.metrics.flooded_area_m2 * (1 - alpha) + upperFrame.metrics.flooded_area_m2 * alpha),
        rainfall_rate_mmh: lowerFrame.metrics.rainfall_rate_mmh * (1 - alpha) + upperFrame.metrics.rainfall_rate_mmh * alpha,
        outfall_q_m3s: lowerFrame.metrics.outfall_q_m3s * (1 - alpha) + upperFrame.metrics.outfall_q_m3s * alpha,
        storage_volume_m3: lowerFrame.metrics.storage_volume_m3 * (1 - alpha) + upperFrame.metrics.storage_volume_m3 * alpha,
        impassable_roads_count: refMetrics.impassable_roads_count,
        passable_roads_count: refMetrics.passable_roads_count,
        dry_roads_count: refMetrics.dry_roads_count,
        unknown_hazard_roads_count: refMetrics.unknown_hazard_roads_count,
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

  // Unified atomic cleaner for scenario/city switches (aborts in-flight HTTP, frees browser RAM, clears UI)
  const clearAllWebsiteState = useCallback((nextScenarioId?: string) => {
    scenarioEpochRef.current += 1;
    if (frameAbortRef.current) {
      frameAbortRef.current.abort();
      frameAbortRef.current = null;
    }
    if (preloadAbortRef.current) {
      preloadAbortRef.current.abort();
      preloadAbortRef.current = null;
    }
    if (routeAbortRef.current) {
      routeAbortRef.current.abort();
      routeAbortRef.current = null;
    }
    lastRouteParamsRef.current = null;
    frameCacheRef.current.clear();
    setIsPlaying(false);
    setIsBuffering(false);
    setBufferedLeads([]);
    setDepthGrid(null);
    setRoadImpacts({});
    setActiveRoute(null);
    setFocusedLocation(null);
    setIsPinMode(null);
    setMetrics(createEmptyMetrics(0));
    setCurrentLead(0);
    setLoadError(null);
    setIsFrameLoading(false);
    if (nextScenarioId) {
      setActiveScenarioId(nextScenarioId);
    }
  }, []);

  // Pre-load horizon frames in background (strictly bounded LRU + epoch/abort guarded)
  const preloadHorizon = useCallback(async (horizonMinutes = 60, stepMinutes = 5) => {
    if (switchCountdown !== null) return;
    const epoch = scenarioEpochRef.current;
    const scenId = activeScenarioId;

    if (preloadAbortRef.current) preloadAbortRef.current.abort();
    const ctrl = new AbortController();
    preloadAbortRef.current = ctrl;

    setIsBuffering(true);
    const maxLeads = Math.min(horizonMinutes, (MAX_CACHED_FRAMES - 2) * stepMinutes);
    const leadsToFetch: number[] = [];
    for (let l = 0; l <= maxLeads; l += stepMinutes) {
      const key = `${scenId}_${l}`;
      if (!frameCacheRef.current.has(key)) {
        leadsToFetch.push(l);
      }
    }

    if (leadsToFetch.length === 0) {
      setIsBuffering(false);
      return;
    }

    const batchSize = 1;
    for (let i = 0; i < leadsToFetch.length; i += batchSize) {
      if (ctrl.signal.aborted || epoch !== scenarioEpochRef.current) break;
      const batch = leadsToFetch.slice(i, i + batchSize);
      await Promise.all(
        batch.map(async (lead) => {
          if (ctrl.signal.aborted || epoch !== scenarioEpochRef.current) return;
          try {
            const url = scenId === 'REALTIME'
              ? `/api/v1/nowcast/realtime/frame?lead=${lead}`
              : `/api/v1/scenarios/${scenId}/frame?lead=${lead}`;
            const res = await fetch(url, { signal: ctrl.signal });
            if (!res.ok || epoch !== scenarioEpochRef.current) return;
            const data = await res.json();
            if (epoch !== scenarioEpochRef.current) return;
            const cached = parseFramePayload(data, scenId, lead);
            putBoundedFrame(scenId, lead, cached);
          } catch (e: any) {
            if (e?.name !== 'AbortError') {
              console.warn(`Error preloading frame ${lead}:`, e);
            }
          }
        })
      );

      if (epoch !== scenarioEpochRef.current || ctrl.signal.aborted) break;
      const buffered = Array.from(frameCacheRef.current.keys())
        .filter((k) => k.startsWith(`${scenId}_`))
        .map((k) => parseInt(k.split('_')[1], 10))
        .sort((a, b) => a - b);
      setBufferedLeads(buffered);
    }
    if (epoch === scenarioEpochRef.current) {
      setIsBuffering(false);
    }
  }, [activeScenarioId, parseFramePayload, putBoundedFrame, switchCountdown]);

  // Load single or interpolated frame (ONLY requests valid 5-min solver keyframes -> 0 HTTP 400 errors)
  const loadFrame = useCallback(async (scenarioId: string, lead: number, showBlockingLoader = false) => {
    const epoch = scenarioEpochRef.current;
    const clampedLead = Math.max(0, Math.min(180, Math.round(lead)));
    const cached = getInterpolatedFrame(scenarioId, clampedLead);
    if (cached && (!cached.metrics.is_interpolated || frameCacheRef.current.has(`${scenarioId}_${Math.min(180, Math.floor(clampedLead / 5) * 5 + 5)}`))) {
      if (epoch !== scenarioEpochRef.current) return;
      setDepthGrid(cached.depth);
      setRoadImpacts(cached.roadImpacts);
      setMetrics(cached.metrics);
      if (cached.grid) setGridMeta((prev) => ({ ...prev, ...cached.grid }));
      return;
    }

    if (frameAbortRef.current) frameAbortRef.current.abort();
    const ctrl = new AbortController();
    frameAbortRef.current = ctrl;

    const lower = Math.floor(clampedLead / 5) * 5;
    const upper = Math.min(180, lower + 5);
    const needed = clampedLead % 5 === 0
      ? [lower]
      : Array.from(new Set([lower, upper])).filter((k) => !frameCacheRef.current.has(`${scenarioId}_${k}`));

    if (showBlockingLoader) {
      setIsFrameLoading(true);
      setLoadingMessage(`Solving Coupled Hydrodynamic Equations (T+${clampedLead}m)...`);
    }

    let timedOut = false;
    const timeoutId = window.setTimeout(() => {
      timedOut = true;
      ctrl.abort();
    }, 30000);

    try {
      await Promise.all(
        needed.map(async (kLead) => {
          const url = scenarioId === 'REALTIME'
            ? `/api/v1/nowcast/realtime/frame?lead=${kLead}`
            : `/api/v1/scenarios/${scenarioId}/frame?lead=${kLead}`;
          const res = await fetch(url, { signal: ctrl.signal });
          if (!res.ok) {
            throw new Error(`HTTP ${res.status} loading ${scenarioId} frame T+${kLead}m`);
          }
          if (epoch === scenarioEpochRef.current) {
            const data = await res.json();
            if (epoch !== scenarioEpochRef.current) return;
            const parsed = parseFramePayload(data, scenarioId, kLead);
            putBoundedFrame(scenarioId, kLead, parsed);
          }
        })
      );

      if (epoch !== scenarioEpochRef.current) return;
      setLoadError(null);
      const resolved = getInterpolatedFrame(scenarioId, clampedLead);
      if (resolved) {
        setDepthGrid(resolved.depth);
        setRoadImpacts(resolved.roadImpacts);
        setMetrics(resolved.metrics);
        if (resolved.grid) setGridMeta((prev) => ({ ...prev, ...resolved.grid }));
      }
      const buffered = Array.from(frameCacheRef.current.keys())
        .filter((k) => k.startsWith(`${scenarioId}_`))
        .map((k) => parseInt(k.split('_')[1], 10))
        .sort((a, b) => a - b);
      setBufferedLeads(buffered);
    } catch (e: any) {
      if (timedOut && epoch === scenarioEpochRef.current) {
        setLoadError(`Timed out loading ${scenarioId} T+${clampedLead}m — click Retry`);
      } else if (e?.name !== 'AbortError') {
        console.error('Error fetching frame:', e);
        if (epoch === scenarioEpochRef.current) {
          setLoadError(e?.message || `Failed to load ${scenarioId} T+${clampedLead}m`);
        }
      }
    } finally {
      window.clearTimeout(timeoutId);
      if (showBlockingLoader && epoch === scenarioEpochRef.current) setIsFrameLoading(false);
    }
  }, [getInterpolatedFrame, parseFramePayload, putBoundedFrame]);

  // Load City Data (strictly invalidates cached frames & stale state on city switch)
  const loadCityData = useCallback(async (city: CityId) => {
    clearAllWebsiteState();
    const epoch = scenarioEpochRef.current;
    setIsCityLoading(true);
    setLoadingMessage(`Loading High-Precision GIS Topography & Drainage Network for ${city}...`);
    setRoads([]);
    setDrainage(null);
    setCriticalAssets([]);
    try {
      await fetch('/api/v1/city/switch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ city_id: city }),
      });
      await fetch('/api/v1/scenarios/reset', { method: 'POST' });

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
    } catch (e: any) {
      console.error('Error loading city data:', e);
      if (epoch === scenarioEpochRef.current) {
        setLoadError(e?.message || `Failed to load city ${city}`);
      }
    } finally {
      if (epoch === scenarioEpochRef.current) {
        setIsCityLoading(false);
      }
    }
  }, [clearAllWebsiteState]);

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
    if (switchCountdown !== null) return null;
    const epoch = scenarioEpochRef.current;
    if (routeAbortRef.current) routeAbortRef.current.abort();
    const ctrl = new AbortController();
    routeAbortRef.current = ctrl;

    lastRouteParamsRef.current = { origin, destination, mode, vehicleProfile };
    try {
      const res = await fetch('/api/v1/routes', {
        method: 'POST',
        signal: ctrl.signal,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          scenario_id: activeScenarioId,
          lead: Math.max(0, Math.min(180, Math.round(currentLead / 5) * 5)),
          origin,
          destination,
          mode,
          vehicle_profile: vehicleProfile,
        }),
      });
      if (res.ok && epoch === scenarioEpochRef.current) {
        const routeData = await res.json();
        if (epoch !== scenarioEpochRef.current) return null;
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
        if (epoch === scenarioEpochRef.current) {
          setActiveRoute(mapped);
          return mapped;
        }
      }
    } catch (e: any) {
      if (e?.name !== 'AbortError') {
        console.error('Route calculation error:', e);
      }
    }
    return null;
  }, [activeScenarioId, currentLead, switchCountdown]);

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

  // Clean Scenario Switch Handler: clears all old state immediately, resets backend caches, waits 10s, then starts from T+0m
  const handleScenarioChange = useCallback((nextScenarioId: string) => {
    if (nextScenarioId === activeScenarioId && switchCountdown === null) {
      return;
    }
    const meta = scenarios.find((s) => s.scenario_id === nextScenarioId);
    setPendingScenarioLabel(meta?.title || meta?.display_name || nextScenarioId);
    clearAllWebsiteState(nextScenarioId);
    setSwitchCountdown(SCENARIO_SWITCH_WAIT_SECONDS);
    // Flush backend scenario caches & reclaim RAM asynchronously while countdown runs
    fetch('/api/v1/scenarios/reset', { method: 'POST' }).catch(() => {});
  }, [activeScenarioId, switchCountdown, scenarios, clearAllWebsiteState]);

  // 10-second Scenario Cleanup Countdown Ticker
  useEffect(() => {
    if (switchCountdown === null) return;
    if (switchCountdown <= 0) {
      setSwitchCountdown(null);
      return;
    }
    const timer = window.setTimeout(() => {
      setSwitchCountdown((prev) => (prev !== null && prev > 1 ? prev - 1 : null));
    }, 1000);
    return () => window.clearTimeout(timer);
  }, [switchCountdown]);

  // Initial Startup / City Switch
  useEffect(() => {
    setSwitchCountdown(null);
    loadCityData(activeCity);
  }, [activeCity, loadCityData]);

  // Single authoritative frame loader: depends strictly on isCityLoading (never isFrameLoading -> zero re-trigger loops!)
  useEffect(() => {
    if (isCityLoading || switchCountdown !== null) return;
    loadFrame(activeScenarioId, currentLead, currentLead === 0);
  }, [activeCity, activeScenarioId, currentLead, isCityLoading, switchCountdown, loadFrame]);

  const hasLoadedFrame = depthGrid !== null;

  // Background horizon preload starts ONLY AFTER T+0m renders (zero duplicate T+0m stampede)
  useEffect(() => {
    if (isCityLoading || isFrameLoading || switchCountdown !== null || !hasLoadedFrame) return;
    const t = window.setTimeout(() => {
      preloadHorizon(45, 5);
    }, 250);
    return () => window.clearTimeout(t);
  }, [activeCity, activeScenarioId, isCityLoading, isFrameLoading, switchCountdown, hasLoadedFrame, preloadHorizon]);

  // Auto-refresh active route (debounced) when scenario or lead changes after countdown completes
  useEffect(() => {
    if (switchCountdown !== null || !lastRouteParamsRef.current) return;
    const timer = window.setTimeout(() => {
      const p = lastRouteParamsRef.current;
      if (p) {
        handleCalculateRoute(p.origin, p.destination, p.mode, p.vehicleProfile);
      }
    }, 180);
    return () => window.clearTimeout(timer);
  }, [activeScenarioId, currentLead, switchCountdown, handleCalculateRoute]);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', width: '100vw', height: '100vh', background: '#030712', overflow: 'hidden' }}>
      {/* 1. Sleek Top Navigation Bar */}
      <Navbar
        activeCity={activeCity}
        onCityChange={(city) => {
          setSwitchCountdown(null);
          clearAllWebsiteState();
          setActiveCity(city);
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
          onScenarioChange={handleScenarioChange}
          currentLead={currentLead}
          telemetry={telemetry}
          activeRoute={activeRoute}
          onCalculateRoute={handleCalculateRoute}
          criticalAssets={criticalAssets}
          roads={roads}
          roadImpacts={roadImpacts}
          depthGrid={depthGrid}
          gridMeta={gridMeta}
          metrics={metrics}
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
            isLoading={isCityLoading || isFrameLoading}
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

          {/* Explicit Scenario Loading Error Banner with Retry (never silently stalls) */}
          {loadError && switchCountdown === null && (
            <div
              style={{
                position: 'absolute',
                top: '56px',
                right: '14px',
                zIndex: 65,
                background: 'rgba(127, 29, 29, 0.94)',
                border: '1px solid #ef4444',
                borderRadius: '8px',
                padding: '8px 12px',
                color: '#fecaca',
                fontSize: '11px',
                display: 'flex',
                alignItems: 'center',
                gap: '10px',
                boxShadow: '0 8px 24px rgba(0,0,0,0.6)',
              }}
            >
              <span>⚠️ {loadError}</span>
              <button
                onClick={() => {
                  setLoadError(null);
                  loadFrame(activeScenarioId, currentLead, true);
                }}
                style={{
                  background: '#ef4444',
                  color: '#fff',
                  border: 'none',
                  borderRadius: '4px',
                  padding: '3px 8px',
                  fontSize: '10px',
                  fontWeight: 800,
                  cursor: 'pointer',
                }}
              >
                Retry
              </button>
            </div>
          )}

          {/* Clean 10-Second Scenario Reset & Memory Purge Countdown Overlay */}
          {switchCountdown !== null && (
            <div
              style={{
                position: 'absolute',
                inset: 0,
                background: 'rgba(2, 6, 23, 0.82)',
                backdropFilter: 'blur(6px)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                zIndex: 60,
              }}
            >
              <div
                style={{
                  width: '400px',
                  maxWidth: '90vw',
                  background: '#0b1120',
                  border: '1.5px solid #0284c7',
                  borderRadius: '12px',
                  padding: '20px',
                  boxShadow: '0 20px 50px rgba(0, 0, 0, 0.65)',
                  color: '#f8fafc',
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px' }}>
                  <span style={{ fontSize: '12px', fontWeight: 900, color: '#38bdf8', textTransform: 'uppercase', letterSpacing: '0.4px' }}>
                    Resetting Scenario Environment
                  </span>
                  <span
                    style={{
                      fontSize: '14px',
                      fontWeight: 900,
                      color: '#34d399',
                      background: '#064e3b',
                      padding: '2px 10px',
                      borderRadius: '6px',
                      fontVariantNumeric: 'tabular-nums',
                    }}
                  >
                    {switchCountdown}s
                  </span>
                </div>

                <div style={{ fontSize: '13px', fontWeight: 700, color: '#e2e8f0', marginBottom: '6px' }}>
                  Preparing {pendingScenarioLabel || activeScenarioId} from T+0m
                </div>
                <div style={{ fontSize: '11px', color: '#94a3b8', lineHeight: 1.45, marginBottom: '12px' }}>
                  Cleared previous flood rasters, road impact indices, active routes, map pins, and backend lead caches to eliminate stale data conflicts and reclaim RAM.
                </div>

                {/* Progress Bar */}
                <div style={{ width: '100%', height: '6px', background: '#1e293b', borderRadius: '999px', overflow: 'hidden', marginBottom: '12px' }}>
                  <div
                    style={{
                      height: '100%',
                      width: `${Math.round(((SCENARIO_SWITCH_WAIT_SECONDS - switchCountdown) / SCENARIO_SWITCH_WAIT_SECONDS) * 100)}%`,
                      background: 'linear-gradient(90deg, #0284c7, #10b981)',
                      transition: 'width 0.3s ease',
                    }}
                  />
                </div>

                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span style={{ fontSize: '10px', color: '#64748b' }}>
                    Auto-starting at T+0m when timer hits 0s...
                  </span>
                  <button
                    onClick={() => setSwitchCountdown(null)}
                    style={{
                      background: '#0284c7',
                      color: '#ffffff',
                      border: 'none',
                      borderRadius: '5px',
                      padding: '5px 12px',
                      fontSize: '10px',
                      fontWeight: 800,
                      cursor: 'pointer',
                    }}
                  >
                    Start Now
                  </button>
                </div>
              </div>
            </div>
          )}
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
        isPlaying={isPlaying}
        onPlayingChange={setIsPlaying}
      />

      {/* 4. Bottom Real-Time Telemetry Metrics Strip */}
      <MetricsBar metrics={metrics} />
    </div>
  );
};
