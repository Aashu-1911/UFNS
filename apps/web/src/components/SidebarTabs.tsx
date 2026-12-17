import React, { useState } from 'react';
import {
  ScenarioMeta,
  RouteResponse,
  LiveTelemetry,
  CriticalAssetItem,
  RoadImpact,
  RoadSegment,
  MetricsSummary,
} from '../types';
import { GridMeta } from '../gl/coords';
import { sampleHotspotDepthCm, summarizeRoadImpacts } from '../utils/floodSummary';
import {
  Waves,
  Droplets,
  Navigation,
  CheckCircle2,
  ShieldAlert,
  ShieldCheck,
  AlertTriangle,
  Car,
  Footprints,
  Compass,
} from 'lucide-react';

interface HotspotItem {
  id: string;
  name: string;
  zone: string;
  depth_cm: number;
  status: 'SUBMERGED' | 'CAUTION' | 'MONITORED' | 'CLEAR';
  cause: string;
  coordinates_utm: [number, number];
}

interface PipelineDetail {
  id: string;
  name: string;
  type: string;
  diameter_mm: number;
  capacity_pct: number;
  backflow_head_m: number;
  status: 'SURCHARGING' | 'CRITICAL_LOAD' | 'OPERATIONAL' | 'TIDE_LOCKED';
  outfall: string;
  coordinates_utm: [number, number];
}

interface SidebarTabsProps {
  scenarios: ScenarioMeta[];
  activeScenarioId: string;
  onScenarioChange: (id: string) => void;
  currentLead: number;
  telemetry: LiveTelemetry | null;
  activeRoute: RouteResponse | null;
  onCalculateRoute: (origin: [number, number], destination: [number, number], mode: string, vehicleProfile?: string) => void | Promise<RouteResponse | null>;
  criticalAssets: CriticalAssetItem[];
  roads?: RoadSegment[];
  roadImpacts?: Record<string, RoadImpact>;
  depthGrid?: Float32Array | null;
  gridMeta?: GridMeta | null;
  metrics?: MetricsSummary | null;
  activeCity?: string;
  focusedLocation?: { x: number; y: number; zoom?: number; name?: string } | null;
  onFocusLocation?: (x: number, y: number, zoom?: number, name?: string) => void;
  onClearFocus?: () => void;
  isPinMode?: 'origin' | 'destination' | null;
  onSetPinMode?: (mode: 'origin' | 'destination' | null) => void;
  originCoord?: [number, number];
  destCoord?: [number, number];
  onSetOriginCoord?: (pt: [number, number]) => void;
  onSetDestCoord?: (pt: [number, number]) => void;
  drainage?: any;
  activeTab?: 'prediction' | 'blockages' | 'routing' | 'command';
  onTabChange?: (tab: 'prediction' | 'blockages' | 'routing') => void;
}

export const SidebarTabs: React.FC<SidebarTabsProps> = ({
  scenarios,
  activeScenarioId,
  onScenarioChange,
  currentLead,
  telemetry,
  activeRoute,
  onCalculateRoute,
  roads = [],
  roadImpacts = {},
  depthGrid = null,
  gridMeta = null,
  metrics = null,
  activeCity = 'MUMBAI',
  focusedLocation,
  onFocusLocation,
  onClearFocus,
  isPinMode,
  onSetPinMode,
  originCoord = [274500.0, 2108500.0],
  destCoord = [271600.0, 2111200.0],
  onSetOriginCoord,
  onSetDestCoord,
  drainage,
  activeTab: activeTabProp,
  onTabChange: onTabChangeProp,
}) => {
  // 3 Primary Pillars: 'prediction' | 'blockages' | 'routing'
  const [internalTab, setInternalTab] = useState<'prediction' | 'blockages' | 'routing'>('prediction');
  const activeTab = (activeTabProp === 'command' ? 'blockages' : activeTabProp) || internalTab;
  const setActiveTab = (tab: 'prediction' | 'blockages' | 'routing') => {
    if (onTabChangeProp) onTabChangeProp(tab);
    else setInternalTab(tab);
  };

  // Toggle or dismiss focused location marker
  const handleToggleFocus = (x: number, y: number, zoom = 2.4, name = '') => {
    if (focusedLocation && Math.abs(focusedLocation.x - x) < 50 && Math.abs(focusedLocation.y - y) < 50) {
      if (onClearFocus) onClearFocus();
      else if (onFocusLocation) onFocusLocation(0, 0, 0, '');
    } else {
      if (onFocusLocation) onFocusLocation(x, y, zoom, name);
    }
  };

  // Vehicle Profile for Routing
  const [vehicleProfile, setVehicleProfile] = useState<string>('LIGHT_VEHICLE');
  const [routeMode] = useState<string>('flood_aware');

  const isMumbai = activeCity !== 'VIJAYAWADA';

  // Use canonical hotspot sampler shared with MapView canvas markers
  const makeHotspot = (id: string, name: string, zone: string, cause: string, coords: [number, number]): HotspotItem => {
    const depth_cm = sampleHotspotDepthCm(coords, depthGrid, gridMeta, roads, roadImpacts);
    return {
      id,
      name,
      zone,
      depth_cm,
      status: depth_cm >= 30 ? 'SUBMERGED' : depth_cm >= 15 ? 'CAUTION' : 'CLEAR',
      cause: depth_cm >= 15 ? cause : 'No significant overland ponding above 15 cm sampled at current lead.',
      coordinates_utm: coords,
    };
  };

  const mumbaiHotspots: HotspotItem[] = [
    makeHotspot('H1', 'Hindmata Cinema Junction, Dadar', 'F/South Ward (Low-Lying Basin)', 'Bowl depression; marine tailwater + drainage exceedance.', [275800.0, 2103900.0]),
    makeHotspot('H2', "Gandhi Market, King's Circle", 'F/North Ward (Matunga Central)', 'Rail culvert constriction and arterial depression ponding.', [276600.0, 2105100.0]),
    makeHotspot('H3', 'Milan Subway Underpass', 'H/West Ward (Santacruz)', 'Low-elevation railway underpass catchment concentration.', [272600.0, 2110200.0]),
    makeHotspot('H4', 'Andheri Subway & SV Road Link', 'K/West Ward (Andheri)', 'Urban surface runoff bottleneck at underpass approach.', [271800.0, 2114100.0]),
    makeHotspot('H5', 'Sion Circle & Station Culvert', 'F/North Ward (Sion Lowlands)', 'Surcharged low-slope collector drainage zone.', [276900.0, 2105700.0]),
  ];

  const vijayawadaHotspots: HotspotItem[] = [
    makeHotspot('VH1', 'Old City Canal Embankment Road', 'Zone 1 (Eluru Canal Basin)', 'Krishna/canal backwater reducing local drainage head.', [461200.0, 1824100.0]),
    makeHotspot('VH2', 'Pandit Nehru Bus Station (PNBS) Approach', 'Zone 2 (Central Transit Corridor)', 'Low-lying impervious plaza runoff accumulation.', [462400.0, 1825200.0]),
    makeHotspot('VH3', 'Benz Circle Underpass', 'Zone 3 (MG Road Junction)', 'Local stormwater conduit exceedance near peak.', [465800.0, 1827200.0]),
    makeHotspot('VH4', 'Gunadala Railway Underbridge', 'Zone 4 (Gunadala)', 'Low underpass depression below surrounding terrain.', [464800.0, 1827900.0]),
  ];

  const activeHotspots = isMumbai ? mumbaiHotspots : vijayawadaHotspots;

  // Canonical road impact counts synced identically with MapView HUD & MetricsBar
  const impactValues = Object.values(roadImpacts);
  const roadSummary = summarizeRoadImpacts(roadImpacts, metrics);
  const impassableCount = roadSummary.critical;
  const cautionCount = roadSummary.caution;
  const safeCount = roadSummary.dry;
  const unknownCount = roadSummary.unknown;

  const roadMap = new Map(roads.map((r) => [r.road_id, r]));
  const allImpactedRoads = impactValues.map((imp) => {
    const road = roadMap.get(imp.road_id);
    const depth_cm = imp.max_depth_m != null ? Math.round(imp.max_depth_m * 100) : 0;
    let midCoord: [number, number] = isMumbai ? [274500, 2108500] : [462400, 1825200];
    if (road && road.geometry && road.geometry.length > 0) {
      midCoord = road.geometry[Math.floor(road.geometry.length / 2)];
    }
    return {
      road_id: imp.road_id,
      name: road?.name || `Corridor ${imp.road_id}`,
      road_class: road?.road_class || 'Road',
      depth_cm,
      classification: imp.classification,
      passability: imp.passability,
      effective_speed_kmh: imp.effective_speed_kmh ?? 0,
      coord: midCoord,
    };
  });
  allImpactedRoads.sort((a, b) => b.depth_cm - a.depth_cm);

  const displayBlockedRoads = allImpactedRoads
    .filter((r) => r.classification === 'IMPASSABLE' || r.classification === 'HIGH_IMPACT' || r.classification === 'CAUTION' || r.depth_cm >= 10)
    .slice(0, 12);

  // Build dynamic Condition Hierarchy directly from real city road segments & impacts
  const classGroups = new Map<string, { total: number; impassable: number; caution: number }>();
  for (const r of roads) {
    const hw = (r.road_class || 'other').toLowerCase();
    const cat =
      hw === 'motorway' || hw === 'trunk' ? 'Expressway / Trunk'
      : hw === 'primary' ? 'Primary Arterials'
      : hw === 'secondary' || hw === 'tertiary' ? 'Secondary / Collectors'
      : 'Local / Residential';
    const cur = classGroups.get(cat) || { total: 0, impassable: 0, caution: 0 };
    cur.total += 1;
    const imp = roadImpacts[r.road_id];
    if (imp) {
      if (imp.classification === 'IMPASSABLE' || imp.classification === 'HIGH_IMPACT') cur.impassable += 1;
      else if (imp.classification === 'CAUTION' || imp.classification === 'LOW_IMPACT') cur.caution += 1;
    }
    classGroups.set(cat, cur);
  }
  const conditionSummary = Array.from(classGroups.entries()).map(([category, g]) => ({
    category,
    total: g.total,
    impassable: g.impassable,
    caution: g.caution,
    operable_pct: g.total > 0 ? Math.round(((g.total - g.impassable) / g.total) * 100) : 100,
  }));
  const totSegs = conditionSummary.reduce((acc, row) => acc + row.total, 0);
  const totImpSegs = conditionSummary.reduce((acc, row) => acc + row.impassable, 0);
  const overallOperablePct = totSegs > 0 ? Math.round(((totSegs - totImpSegs) / totSegs) * 100) : 100;

  const activePipelines: PipelineDetail[] = [];

  // 1-Click Evacuation & Transit Presets (city-aware!)
  const mumbaiPresets = [
    {
      title: '🚨 Dadar TT → KEM Hospital',
      sub: 'Critical Medical Bypass Route',
      origin: [275800.0, 2103900.0] as [number, number],
      dest: [274800.0, 2102100.0] as [number, number],
      vehicle: 'HEAVY_RESCUE',
    },
    {
      title: '🚨 Milan Subway → Cooper Hospital',
      sub: 'Subway Bypass to Juhu Care Hub',
      origin: [272600.0, 2110200.0] as [number, number],
      dest: [271600.0, 2111200.0] as [number, number],
      vehicle: 'LIGHT_VEHICLE',
    },
    {
      title: "🏕️ King's Circle → Sion Relief Shelter",
      sub: 'Low-Lying Basin to High Ground',
      origin: [276600.0, 2105100.0] as [number, number],
      dest: [276800.0, 2105900.0] as [number, number],
      vehicle: 'PEDESTRIAN',
    },
    {
      title: '🚗 Andheri Subway → WEH Flyover',
      sub: 'Subway Escape to Elevated Arterial',
      origin: [271800.0, 2114100.0] as [number, number],
      dest: [273100.0, 2113900.0] as [number, number],
      vehicle: 'LIGHT_VEHICLE',
    },
  ];

  const vijayawadaPresets = [
    {
      title: '🚑 PNBS Station → GGH Hospital',
      sub: 'Central Transit to General Hospital',
      origin: [462400.0, 1825200.0] as [number, number],
      dest: [463200.0, 1826400.0] as [number, number],
      vehicle: 'HEAVY_RESCUE',
    },
    {
      title: '🏕️ Old City Canal → Cyclone Shelter',
      sub: 'Canal Embankment to High-Ground Shelter',
      origin: [461200.0, 1824100.0] as [number, number],
      dest: [464100.0, 1826100.0] as [number, number],
      vehicle: 'LIGHT_VEHICLE',
    },
    {
      title: '🚗 PNBS → Benz Circle Hub',
      sub: 'Primary MG Road Arterial Bypass',
      origin: [462400.0, 1825200.0] as [number, number],
      dest: [465800.0, 1827200.0] as [number, number],
      vehicle: 'LIGHT_VEHICLE',
    },
    {
      title: '🏥 Barrage Command → GGH Hospital',
      sub: 'Prakasam Riverfront Evacuation Link',
      origin: [460800.0, 1824300.0] as [number, number],
      dest: [463200.0, 1826400.0] as [number, number],
      vehicle: 'LIGHT_VEHICLE',
    },
  ];

  const evacuationPresets = isMumbai ? mumbaiPresets : vijayawadaPresets;

  // Preset routing landmarks (matching all preset origins/destinations & civic shelters)
  const mumbaiLandmarks = [
    { name: '🚉 Bandra Terminus Railway Station', coord: [274500.0, 2108500.0] as [number, number] },
    { name: '🏢 BKC Financial Hub & Commercial District', coord: [277400.0, 2108800.0] as [number, number] },
    { name: '🏥 Dr. R.N. Cooper Municipal Hospital (Juhu)', coord: [271600.0, 2111200.0] as [number, number] },
    { name: '🏥 KEM Hospital (Parel)', coord: [274800.0, 2102100.0] as [number, number] },
    { name: '🏥 Lilavati Hospital & Research Centre (Bandra)', coord: [272800.0, 2107400.0] as [number, number] },
    { name: '🏕️ Sion Municipal High-Ground Relief Shelter', coord: [276800.0, 2105900.0] as [number, number] },
    { name: '🛡️ NDRF 8th Battalion Flood Rescue Depot', coord: [274100.0, 2117500.0] as [number, number] },
    { name: '📍 Dadar TT Circle Junction', coord: [275800.0, 2103900.0] as [number, number] },
    { name: '📍 Andheri Subway & SV Road', coord: [271800.0, 2114100.0] as [number, number] },
    { name: '📍 Western Express Hwy Flyover (Andheri East)', coord: [273100.0, 2113900.0] as [number, number] },
    { name: '📍 Milan Subway Underpass (Santacruz)', coord: [272600.0, 2110200.0] as [number, number] },
    { name: "📍 King's Circle / Gandhi Market (Matunga)", coord: [276600.0, 2105100.0] as [number, number] },
  ];

  const vijayawadaLandmarks = [
    { name: '🚌 Pandit Nehru Bus Station (PNBS)', coord: [462400.0, 1825200.0] as [number, number] },
    { name: '🏥 New Government General Hospital (GGH)', coord: [463200.0, 1826400.0] as [number, number] },
    { name: '🏢 Benz Circle Commercial Hub', coord: [465800.0, 1827200.0] as [number, number] },
    { name: '🏕️ Vijayawada Municipal Cyclone Shelter', coord: [464100.0, 1826100.0] as [number, number] },
    { name: '📍 Old City Canal Embankment', coord: [461200.0, 1824100.0] as [number, number] },
    { name: '🌊 Krishna River Barrage Command Center', coord: [460800.0, 1824300.0] as [number, number] },
  ];

  const activeLandmarks = isMumbai ? mumbaiLandmarks : vijayawadaLandmarks;
  const findLandmarkIdx = (pt: [number, number]) => {
    const idx = activeLandmarks.findIndex(
      (lm) => Math.abs(lm.coord[0] - pt[0]) < 25 && Math.abs(lm.coord[1] - pt[1]) < 25
    );
    return idx >= 0 ? String(idx) : 'custom';
  };

  return (
    <aside
      style={{
        width: '390px',
        background: '#030712',
        borderRight: '1px solid #1f2937',
        display: 'flex',
        flexDirection: 'column',
        height: '100%',
        overflow: 'hidden',
      }}
    >
      {/* 1. TOP 3-PILLAR PRIMARY NAVIGATION TABS (Command block completely removed) */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(3, 1fr)',
          background: '#090d16',
          padding: '6px',
          borderBottom: '1px solid #1f2937',
          gap: '4px',
        }}
      >
        <button
          onClick={() => setActiveTab('prediction')}
          style={{
            background: activeTab === 'prediction' ? '#0284c7' : 'transparent',
            color: activeTab === 'prediction' ? '#ffffff' : '#94a3b8',
            border: activeTab === 'prediction' ? '1px solid #38bdf8' : '1px solid transparent',
            borderRadius: '6px',
            padding: '7px 2px',
            fontSize: '10px',
            fontWeight: 800,
            cursor: 'pointer',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            gap: '3px',
            transition: 'all 0.15s ease',
          }}
          title="Street Flood Prediction (0-3 Hours)"
        >
          <Waves size={15} color={activeTab === 'prediction' ? '#ffffff' : '#38bdf8'} />
          <span>Flood (0-3h)</span>
        </button>

        <button
          onClick={() => setActiveTab('blockages')}
          style={{
            background: activeTab === 'blockages' ? '#dc2626' : 'transparent',
            color: activeTab === 'blockages' ? '#ffffff' : '#94a3b8',
            border: activeTab === 'blockages' ? '1px solid #f87171' : '1px solid transparent',
            borderRadius: '6px',
            padding: '7px 2px',
            fontSize: '10px',
            fontWeight: 800,
            cursor: 'pointer',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            gap: '3px',
            transition: 'all 0.15s ease',
          }}
          title="Current Blocked Roads, Condition Breakdown & Drainage Pipelines"
        >
          <Droplets size={15} color={activeTab === 'blockages' ? '#ffffff' : '#f87171'} />
          <span>Blockages & Roads</span>
        </button>

        <button
          onClick={() => setActiveTab('routing')}
          style={{
            background: activeTab === 'routing' ? '#059669' : 'transparent',
            color: activeTab === 'routing' ? '#ffffff' : '#94a3b8',
            border: activeTab === 'routing' ? '1px solid #34d399' : '1px solid transparent',
            borderRadius: '6px',
            padding: '7px 2px',
            fontSize: '10px',
            fontWeight: 800,
            cursor: 'pointer',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            gap: '3px',
            transition: 'all 0.15s ease',
          }}
          title="Citizen & Emergency Flood-Safe Route Finder"
        >
          <Navigation size={15} color={activeTab === 'routing' ? '#ffffff' : '#34d399'} />
          <span>Safe Route</span>
        </button>
      </div>

      {/* 2. SCROLLABLE CONTENT BODY */}
      <div style={{ flex: 1, overflowY: 'auto', padding: '12px', display: 'flex', flexDirection: 'column', gap: '12px' }}>
        
        {/* ============================================================== */}
        {/* PILLAR 1: STREET FLOOD PREDICTION (0-3H FORWARD HORIZON)       */}
        {/* ============================================================== */}
        {activeTab === 'prediction' && (
          <>
            {/* Storm Scenario Selection Card */}
            <div style={{ background: '#0b1120', border: '1px solid #1e293b', borderRadius: '8px', padding: '12px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                <span style={{ fontSize: '11px', fontWeight: 800, color: '#38bdf8', textTransform: 'uppercase', letterSpacing: '0.5px' }}>
                  🌧️ Storm Rainfall Scenario
                </span>
                <span style={{ fontSize: '9px', background: '#0284c7', color: '#fff', padding: '2px 6px', borderRadius: '4px', fontWeight: 700 }}>
                  Coupled 1D/2D DEM
                </span>
              </div>

              {/* LIVE Doppler Radar Nowcast Trigger */}
              <div
                onClick={() => onScenarioChange('REALTIME')}
                style={{
                  background: activeScenarioId === 'REALTIME' ? 'linear-gradient(135deg, #1e1b4b, #172554)' : '#0f172a',
                  border: activeScenarioId === 'REALTIME' ? '1.5px solid #818cf8' : '1px solid #1e293b',
                  borderRadius: '6px',
                  padding: '8px 10px',
                  cursor: 'pointer',
                  marginBottom: '6px',
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                    <span className="pulse" style={{ width: '8px', height: '8px', borderRadius: '50%', background: '#ef4444', display: 'inline-block' }} />
                    <strong style={{ color: activeScenarioId === 'REALTIME' ? '#a5b4fc' : '#f8fafc', fontSize: '11px' }}>
                      LIVE IMD Doppler Radar Nowcast
                    </strong>
                  </div>
                  <span style={{ fontSize: '9px', background: '#311042', color: '#e879f9', padding: '2px 6px', borderRadius: '3px', fontWeight: 700 }}>
                    {telemetry?.precip_rate_mmh != null ? `${telemetry.precip_rate_mmh.toFixed(1)} mm/h` : 'ONLINE'}
                  </span>
                </div>
                <div style={{ fontSize: '9px', color: '#94a3b8', marginTop: '3px' }}>
                  Real-time advection tracking over city terrain · 0–60 min optical flow
                </div>
              </div>

              {/* Pre-calibrated Design Storms S1 to S4 */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: '5px' }}>
                {scenarios.map((s) => (
                  <div
                    key={s.scenario_id}
                    onClick={() => onScenarioChange(s.scenario_id)}
                    style={{
                      background: s.scenario_id === activeScenarioId ? '#172554' : '#0f172a',
                      border: s.scenario_id === activeScenarioId ? '1.5px solid #0284c7' : '1px solid #1e293b',
                      borderRadius: '6px',
                      padding: '7px 10px',
                      cursor: 'pointer',
                      transition: 'all 0.1s ease',
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '4px' }}>
                      <strong style={{ color: s.scenario_id === activeScenarioId ? '#38bdf8' : '#f1f5f9', fontSize: '10.5px' }}>
                        {s.display_name || `${s.scenario_id}`}
                      </strong>
                      <div style={{ display: 'flex', gap: '3px', flexShrink: 0 }}>
                        <span style={{
                          fontSize: '8px',
                          background: s.validation_status === 'INVALID' ? '#7f1d1d' : s.validation_status === 'VERIFIED' ? '#064e3b' : '#451a03',
                          color: s.validation_status === 'INVALID' ? '#fca5a5' : s.validation_status === 'VERIFIED' ? '#34d399' : '#fbbf24',
                          padding: '1px 4px',
                          borderRadius: '3px',
                          fontWeight: 800,
                        }}>
                          {s.validation_status || 'NEEDS REVIEW'}
                        </span>
                        <span style={{ fontSize: '8px', background: s.drainage_condition === 'BLOCKED' ? '#7f1d1d' : '#064e3b', color: s.drainage_condition === 'BLOCKED' ? '#fca5a5' : '#34d399', padding: '1px 4px', borderRadius: '3px', fontWeight: 700 }}>
                          {s.rainfall_total_mm} mm
                        </span>
                      </div>
                    </div>
                    <div style={{ fontSize: '9px', color: '#94a3b8', marginTop: '2px' }}>
                      Drainage: <span style={{ color: s.drainage_condition === 'BLOCKED' ? '#f87171' : '#34d399', fontWeight: 700 }}>{s.drainage_condition}</span>
                      {' · '}Type: <span style={{ color: '#cbd5e1' }}>{s.classification || 'SYNTHETIC'}</span>
                    </div>
                  </div>
                ))}
              </div>

              {/* Structured 8-Part Scenario Specification & Assumptions for Selected Scenario */}
              {(() => {
                const activeScen = scenarios.find((s) => s.scenario_id === activeScenarioId);
                if (!activeScen) return null;
                return (
                  <div style={{ marginTop: '8px', background: '#020617', border: '1px solid #1e293b', borderRadius: '6px', padding: '8px', fontSize: '9.5px', lineHeight: 1.45, color: '#cbd5e1' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '4px' }}>
                      <strong style={{ color: '#38bdf8' }}>{activeScen.title || activeScen.display_name}</strong>
                    </div>
                    {activeScen.background_context && (
                      <div style={{ color: '#94a3b8', marginBottom: '4px' }}>{activeScen.background_context}</div>
                    )}
                    {activeScen.problem_situation && (
                      <div style={{ marginBottom: '3px' }}>
                        <strong style={{ color: '#e2e8f0' }}>Situation:</strong> {activeScen.problem_situation}
                      </div>
                    )}
                    {activeScen.expected_outcome && (
                      <div style={{ marginBottom: '3px' }}>
                        <strong style={{ color: '#34d399' }}>Expected Outcome:</strong> {activeScen.expected_outcome}
                      </div>
                    )}
                    {activeScen.explanation && (
                      <div style={{ marginBottom: '4px' }}>
                        <strong style={{ color: '#c084fc' }}>Why Correct:</strong> {activeScen.explanation}
                      </div>
                    )}
                    {activeScen.constraints_and_assumptions && activeScen.constraints_and_assumptions.length > 0 && (
                      <div style={{ borderTop: '1px solid #1e293b', paddingTop: '4px', marginTop: '4px', color: '#fbbf24' }}>
                        <strong>Constraints &amp; Assumptions:</strong>
                        <ul style={{ margin: '2px 0 0 14px', padding: 0 }}>
                          {activeScen.constraints_and_assumptions.map((c, idx) => (
                            <li key={idx}>{c}</li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </div>
                );
              })()}
            </div>

            {/* Current Street Inundation Depth Summary (Zero Fake Fallbacks) */}
            <div style={{ background: '#0b1120', border: '1px solid #1e293b', borderRadius: '8px', padding: '12px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                <span style={{ fontSize: '11px', fontWeight: 800, color: '#f8fafc', textTransform: 'uppercase' }}>
                  📊 Street Inundation at T+{currentLead}m
                </span>
                <span style={{ fontSize: '9px', color: '#94a3b8' }}>Sampled on {impactValues.length} Roads</span>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '6px', marginBottom: '10px' }}>
                <div style={{ background: '#1c1917', border: '1px solid #7f1d1d', borderRadius: '6px', padding: '8px 6px', textAlign: 'center' }}>
                  <div style={{ fontSize: '9px', color: '#f87171', fontWeight: 700 }}>SUBMERGED</div>
                  <div style={{ fontSize: '16px', fontWeight: 900, color: '#ef4444', marginTop: '2px' }}>
                    {impassableCount}
                  </div>
                  <div style={{ fontSize: '8px', color: '#94a3b8' }}>&gt;30 cm / D×V&gt;0.35</div>
                </div>

                <div style={{ background: '#1c1917', border: '1px solid #78350f', borderRadius: '6px', padding: '8px 6px', textAlign: 'center' }}>
                  <div style={{ fontSize: '9px', color: '#fbbf24', fontWeight: 700 }}>CAUTION</div>
                  <div style={{ fontSize: '16px', fontWeight: 900, color: '#f59e0b', marginTop: '2px' }}>
                    {cautionCount}
                  </div>
                  <div style={{ fontSize: '8px', color: '#94a3b8' }}>5–30 cm (Slow)</div>
                </div>

                <div style={{ background: '#064e3b', border: '1px solid #047857', borderRadius: '6px', padding: '8px 6px', textAlign: 'center' }}>
                  <div style={{ fontSize: '9px', color: '#34d399', fontWeight: 700 }}>CLEAR / DRY</div>
                  <div style={{ fontSize: '16px', fontWeight: 900, color: '#10b981', marginTop: '2px' }}>
                    {safeCount}
                  </div>
                  <div style={{ fontSize: '8px', color: '#a7f3d0' }}>&lt;=5 cm (Passable)</div>
                </div>
              </div>

              <div style={{ fontSize: '10px', color: '#94a3b8', lineHeight: 1.4, background: '#020617', padding: '8px', borderRadius: '6px', border: '1px solid #1e293b' }}>
                💡 <strong>Audusse 2D SWE + Hydrology:</strong> Matches live map &amp; bottom strip counts ({impassableCount} critical, {cautionCount} caution, {safeCount} clear
                {unknownCount > 0 ? `, plus ${unknownCount} sea-bridge/masked links conservatively excluded from routing` : ''}).
              </div>
            </div>

            {/* Clickable High-Risk Flood Hotspots List */}
            <div style={{ background: '#0b1120', border: '1px solid #1e293b', borderRadius: '8px', padding: '12px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                <span style={{ fontSize: '11px', fontWeight: 800, color: '#f87171', textTransform: 'uppercase', display: 'flex', alignItems: 'center', gap: '5px' }}>
                  <AlertTriangle size={13} color="#ef4444" />
                  <span>Critical Flooding Hotspots ({activeHotspots.length})</span>
                </span>
                <span style={{ fontSize: '8px', color: '#94a3b8' }}>Click to Zoom / Toggle</span>
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                {activeHotspots.map((h) => (
                  <div
                    key={h.id}
                    onClick={() => handleToggleFocus(h.coordinates_utm[0], h.coordinates_utm[1], 2.4, h.name)}
                    style={{
                      background: '#0f172a',
                      border: h.status === 'SUBMERGED' ? '1px solid #ef4444' : '1px solid #f59e0b',
                      borderRadius: '6px',
                      padding: '8px 10px',
                      cursor: 'pointer',
                      transition: 'all 0.15s ease',
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
                      <span style={{ fontWeight: 800, fontSize: '11px', color: '#f8fafc' }}>{h.name}</span>
                      <span
                        style={{
                          fontSize: '10px',
                          fontWeight: 800,
                          color: h.status === 'SUBMERGED' ? '#ef4444' : '#f59e0b',
                          background: h.status === 'SUBMERGED' ? 'rgba(239, 68, 68, 0.15)' : 'rgba(245, 158, 11, 0.15)',
                          padding: '1px 5px',
                          borderRadius: '4px',
                        }}
                      >
                        {h.depth_cm} cm
                      </span>
                    </div>
                    <div style={{ fontSize: '9px', color: '#94a3b8', marginTop: '3px' }}>
                      {h.zone}
                    </div>
                    <div style={{ fontSize: '8px', color: '#cbd5e1', marginTop: '2px', display: 'flex', alignItems: 'center', gap: '4px' }}>
                      <span style={{ color: '#38bdf8' }}>🔍 Click to zoom · Click again to dismiss</span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </>
        )}

        {/* ============================================================== */}
        {/* PILLAR 2: CURRENT BLOCKED ROADS, CONDITIONS & PIPELINES (3 TABLES) */}
        {/* ============================================================== */}
        {activeTab === 'blockages' && (
          <>
            {/* Scenario Condition Status Header */}
            <div style={{ background: '#0b1120', border: '1px solid #1e293b', borderRadius: '8px', padding: '10px 12px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span style={{ fontSize: '11px', fontWeight: 800, color: '#f87171', textTransform: 'uppercase' }}>
                  🚧 Road Closures &amp; Pipe Surcharge
                </span>
                <span
                  style={{
                    fontSize: '9px',
                    background: activeScenarioId === 'S4' ? '#7f1d1d' : activeScenarioId === 'S3' ? '#78350f' : '#064e3b',
                    color: activeScenarioId === 'S4' ? '#fca5a5' : activeScenarioId === 'S3' ? '#fde68a' : '#34d399',
                    padding: '2px 7px',
                    borderRadius: '4px',
                    fontWeight: 800,
                  }}
                >
                  {activeScenarioId} Dynamic State
                </span>
              </div>
              <div style={{ fontSize: '9px', color: '#94a3b8', marginTop: '4px', lineHeight: 1.4 }}>
                {(() => {
                  const s = scenarios.find((sc) => sc.scenario_id === activeScenarioId);
                  if (!s) return `Scenario ${activeScenarioId} · Peak depth ${(metrics?.peak_depth_m ?? 0).toFixed(2)} m · ${impassableCount} closed road segments.`;
                  return `${s.title || s.display_name} — ${s.rainfall_total_mm} mm total, ${s.drainage_condition} drainage. At T+${currentLead}m: ${impassableCount} closed, ${cautionCount} caution, ${safeCount} clear.`;
                })()}
              </div>
            </div>

            {/* ------------------------------------------------------------ */}
            {/* TABLE 1: CURRENT BLOCKED & FLOODED ROADS                     */}
            {/* ------------------------------------------------------------ */}
            <div style={{ background: '#0b1120', border: '1px solid #1e293b', borderRadius: '8px', padding: '12px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                <span style={{ fontSize: '11px', fontWeight: 800, color: '#fca5a5', textTransform: 'uppercase', display: 'flex', alignItems: 'center', gap: '5px' }}>
                  <AlertTriangle size={13} color="#ef4444" />
                  <span>1. Current Blocked &amp; Flooded Roads</span>
                </span>
                <span style={{ fontSize: '8px', color: '#94a3b8' }}>
                  {impassableCount} Closed
                </span>
              </div>

              <div style={{ overflowX: 'auto', borderRadius: '6px', border: '1px solid #1e293b' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '9px', textAlign: 'left' }}>
                  <thead>
                    <tr style={{ background: '#090d16', color: '#94a3b8', borderBottom: '1px solid #1e293b' }}>
                      <th style={{ padding: '6px 8px' }}>Road Corridor</th>
                      <th style={{ padding: '6px 6px', textAlign: 'center' }}>Depth</th>
                      <th style={{ padding: '6px 6px', textAlign: 'center' }}>Passability</th>
                      <th style={{ padding: '6px 8px', textAlign: 'center' }}>Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {displayBlockedRoads.map((road, idx) => (
                      <tr
                        key={road.road_id || idx}
                        style={{
                          borderBottom: '1px solid #111827',
                          background: idx % 2 === 0 ? '#0b1120' : '#0f172a',
                        }}
                      >
                        <td style={{ padding: '6px 8px' }}>
                          <div style={{ fontWeight: 800, color: '#f8fafc', fontSize: '10px' }}>{road.name}</div>
                          <div style={{ fontSize: '8px', color: '#64748b' }}>{road.road_class}</div>
                        </td>
                        <td style={{ padding: '6px 6px', textAlign: 'center' }}>
                          <span
                            style={{
                              fontWeight: 900,
                              color: road.depth_cm >= 30 ? '#ef4444' : road.depth_cm >= 15 ? '#f59e0b' : '#10b981',
                              background: road.depth_cm >= 30 ? 'rgba(239, 68, 68, 0.15)' : road.depth_cm >= 15 ? 'rgba(245, 158, 11, 0.15)' : 'rgba(16, 185, 129, 0.15)',
                              padding: '2px 5px',
                              borderRadius: '4px',
                              display: 'inline-block',
                            }}
                          >
                            {road.depth_cm} cm
                          </span>
                        </td>
                        <td style={{ padding: '6px 6px', textAlign: 'center' }}>
                          <span
                            style={{
                              fontWeight: 800,
                              fontSize: '8px',
                              color:
                                road.classification === 'UNKNOWN_HAZARD' ? '#cbd5e1'
                                : (road.classification === 'IMPASSABLE' || road.classification === 'HIGH_IMPACT' || road.depth_cm >= 30) ? '#fca5a5'
                                : (road.classification === 'CAUTION' || road.classification === 'LOW_IMPACT' || road.depth_cm >= 5) ? '#fde68a'
                                : '#a7f3d0',
                            }}
                          >
                            {road.classification === 'UNKNOWN_HAZARD'
                              ? '❔ UNVERIFIED'
                              : (road.classification === 'IMPASSABLE' || road.classification === 'HIGH_IMPACT' || road.depth_cm >= 30)
                              ? '⛔ BLOCKED'
                              : (road.classification === 'CAUTION' || road.classification === 'LOW_IMPACT' || road.depth_cm >= 5)
                              ? '⚠️ CAUTION'
                              : '✅ CLEAR'}
                          </span>
                        </td>
                        <td style={{ padding: '6px 8px', textAlign: 'center' }}>
                          <button
                            onClick={() => handleToggleFocus(road.coord[0], road.coord[1], 2.5, road.name)}
                            style={{
                              background: '#1e293b',
                              border: '1px solid #38bdf8',
                              color: '#38bdf8',
                              borderRadius: '4px',
                              padding: '2px 6px',
                              fontSize: '8px',
                              fontWeight: 700,
                              cursor: 'pointer',
                            }}
                            title="Click to Zoom / Click again to dismiss"
                          >
                            🔍 Zoom
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            {/* ------------------------------------------------------------ */}
            {/* TABLE 2: ROAD NETWORK OPERATIONAL CONDITION SUMMARY           */}
            {/* ------------------------------------------------------------ */}
            <div style={{ background: '#0b1120', border: '1px solid #1e293b', borderRadius: '8px', padding: '12px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                <span style={{ fontSize: '11px', fontWeight: 800, color: '#38bdf8', textTransform: 'uppercase' }}>
                  📊 2. Road Network Conditions Breakdown
                </span>
                <span style={{ fontSize: '9px', background: '#0284c7', color: '#fff', padding: '2px 6px', borderRadius: '4px', fontWeight: 800 }}>
                  {overallOperablePct}% Operable
                </span>
              </div>

              <div style={{ overflowX: 'auto', borderRadius: '6px', border: '1px solid #1e293b' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '9px', textAlign: 'left' }}>
                  <thead>
                    <tr style={{ background: '#090d16', color: '#94a3b8', borderBottom: '1px solid #1e293b' }}>
                      <th style={{ padding: '6px 8px' }}>Road Hierarchy</th>
                      <th style={{ padding: '6px 6px', textAlign: 'center' }}>Total</th>
                      <th style={{ padding: '6px 6px', textAlign: 'center' }}>Blocked</th>
                      <th style={{ padding: '6px 6px', textAlign: 'center' }}>Caution</th>
                      <th style={{ padding: '6px 8px', textAlign: 'center' }}>Operable</th>
                    </tr>
                  </thead>
                  <tbody>
                    {conditionSummary.map((row, idx) => (
                      <tr
                        key={row.category}
                        style={{
                          borderBottom: '1px solid #111827',
                          background: idx % 2 === 0 ? '#0b1120' : '#0f172a',
                        }}
                      >
                        <td style={{ padding: '6px 8px', fontWeight: 700, color: '#f8fafc' }}>
                          {row.category}
                        </td>
                        <td style={{ padding: '6px 6px', textAlign: 'center', color: '#cbd5e1' }}>
                          {row.total}
                        </td>
                        <td style={{ padding: '6px 6px', textAlign: 'center', color: row.impassable > 0 ? '#ef4444' : '#64748b', fontWeight: 800 }}>
                          {row.impassable}
                        </td>
                        <td style={{ padding: '6px 6px', textAlign: 'center', color: row.caution > 0 ? '#f59e0b' : '#64748b', fontWeight: 700 }}>
                          {row.caution}
                        </td>
                        <td style={{ padding: '6px 8px', textAlign: 'center' }}>
                          <span
                            style={{
                              fontWeight: 900,
                              color: row.operable_pct > 75 ? '#10b981' : row.operable_pct > 40 ? '#f59e0b' : '#ef4444',
                            }}
                          >
                            {row.operable_pct}%
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            {/* ------------------------------------------------------------ */}
            {/* TABLE 3: DRAINAGE CONDUITS & PIPELINES DETAILS                */}
            {/* ------------------------------------------------------------ */}
            <div style={{ background: '#0b1120', border: '1px solid #1e293b', borderRadius: '8px', padding: '12px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                <span style={{ fontSize: '11px', fontWeight: 800, color: '#34d399', textTransform: 'uppercase', display: 'flex', alignItems: 'center', gap: '5px' }}>
                  <Droplets size={13} color="#10b981" />
                  <span>3. Drainage Pipelines &amp; Outfalls Details</span>
                </span>
                <span style={{ fontSize: '8px', color: '#94a3b8' }}>1D SWMM Links</span>
              </div>

              <div style={{ overflowX: 'auto', borderRadius: '6px', border: '1px solid #1e293b' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '9px', textAlign: 'left' }}>
                  <thead>
                    <tr style={{ background: '#090d16', color: '#94a3b8', borderBottom: '1px solid #1e293b' }}>
                      <th style={{ padding: '6px 8px' }}>Conduit / Outfall</th>
                      <th style={{ padding: '6px 6px', textAlign: 'center' }}>Hydraulic Load</th>
                      <th style={{ padding: '6px 6px', textAlign: 'center' }}>Backflow Head</th>
                      <th style={{ padding: '6px 6px', textAlign: 'center' }}>Status</th>
                      <th style={{ padding: '6px 6px', textAlign: 'center' }}>Locate</th>
                    </tr>
                  </thead>
                  <tbody>
                    {activePipelines.map((pipe, idx) => (
                      <tr
                        key={pipe.id}
                        style={{
                          borderBottom: '1px solid #111827',
                          background: idx % 2 === 0 ? '#0b1120' : '#0f172a',
                        }}
                      >
                        <td style={{ padding: '6px 8px' }}>
                          <div style={{ fontWeight: 800, color: '#f8fafc', fontSize: '10px' }}>
                            {pipe.id}: {pipe.name}
                          </div>
                          <div style={{ fontSize: '8px', color: '#64748b' }}>
                            {pipe.type} (⌀{pipe.diameter_mm}mm)
                          </div>
                        </td>
                        <td style={{ padding: '6px 6px', textAlign: 'center' }}>
                          <div style={{ fontWeight: 900, color: pipe.capacity_pct >= 100 ? '#ef4444' : pipe.capacity_pct >= 80 ? '#f59e0b' : '#10b981' }}>
                            {pipe.capacity_pct}%
                          </div>
                          <div style={{ width: '45px', height: '3px', background: '#1e293b', borderRadius: '2px', margin: '2px auto 0' }}>
                            <div
                              style={{
                                width: `${Math.min(100, (pipe.capacity_pct / 150) * 100)}%`,
                                height: '100%',
                                background: pipe.capacity_pct >= 100 ? '#ef4444' : pipe.capacity_pct >= 80 ? '#f59e0b' : '#10b981',
                                borderRadius: '2px',
                              }}
                            />
                          </div>
                        </td>
                        <td style={{ padding: '6px 6px', textAlign: 'center', color: '#f87171', fontWeight: 800 }}>
                          +{pipe.backflow_head_m}m
                        </td>
                        <td style={{ padding: '6px 6px', textAlign: 'center' }}>
                          <span
                            style={{
                              fontSize: '8px',
                              fontWeight: 800,
                              padding: '1px 4px',
                              borderRadius: '3px',
                              background:
                                pipe.status === 'SURCHARGING' ? '#7f1d1d' :
                                pipe.status === 'TIDE_LOCKED' ? '#581c87' :
                                pipe.status === 'CRITICAL_LOAD' ? '#78350f' : '#064e3b',
                              color:
                                pipe.status === 'SURCHARGING' ? '#fca5a5' :
                                pipe.status === 'TIDE_LOCKED' ? '#e9d5ff' :
                                pipe.status === 'CRITICAL_LOAD' ? '#fde68a' : '#a7f3d0',
                            }}
                          >
                            {pipe.status === 'SURCHARGING' ? 'SURCHARGE' :
                             pipe.status === 'TIDE_LOCKED' ? 'TIDE LOCK' :
                             pipe.status === 'CRITICAL_LOAD' ? 'CRITICAL' : 'OK'}
                          </span>
                        </td>
                        <td style={{ padding: '6px 6px', textAlign: 'center' }}>
                          <button
                            onClick={() => handleToggleFocus(pipe.coordinates_utm[0], pipe.coordinates_utm[1], 2.6, `${pipe.id}: ${pipe.name}`)}
                            style={{
                              background: '#1e293b',
                              border: '1px solid #34d399',
                              color: '#34d399',
                              borderRadius: '4px',
                              padding: '2px 5px',
                              fontSize: '8px',
                              fontWeight: 700,
                              cursor: 'pointer',
                            }}
                            title="Click to Zoom / Click again to dismiss"
                          >
                            🔍 Pin
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div style={{ fontSize: '9px', color: '#94a3b8', marginTop: '8px', lineHeight: 1.4, background: '#020617', padding: '6px 8px', borderRadius: '5px' }}>
                💡 <strong>Dismissal Tip:</strong> Clicking on any pipeline or road marker zooms in to inspect it. Click the marker again or click anywhere on the map to dismiss the highlight ring.
              </div>
            </div>
          </>
        )}

        {/* ============================================================== */}
        {/* PILLAR 3: CITIZEN & EMERGENCY FLOOD-SAFE NAVIGATION            */}
        {/* ============================================================== */}
        {activeTab === 'routing' && (
          <>
            {/* 1-Click Evacuation & Emergency Presets */}
            <div style={{ background: '#0b1120', border: '1px solid #1e293b', borderRadius: '8px', padding: '12px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                <span style={{ fontSize: '11px', fontWeight: 800, color: '#34d399', textTransform: 'uppercase', display: 'flex', alignItems: 'center', gap: '5px' }}>
                  <ShieldCheck size={13} color="#34d399" />
                  <span>1-Click Evacuation &amp; Emergency Presets</span>
                </span>
                <span style={{ fontSize: '8px', color: '#94a3b8' }}>Instant Routing</span>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '6px' }}>
                {evacuationPresets.map((preset) => (
                  <button
                    key={preset.title}
                    onClick={() => {
                      if (onSetOriginCoord) onSetOriginCoord(preset.origin);
                      if (onSetDestCoord) onSetDestCoord(preset.dest);
                      setVehicleProfile(preset.vehicle);
                      onCalculateRoute(preset.origin, preset.dest, 'flood_aware', preset.vehicle);
                    }}
                    style={{
                      background: '#0f172a',
                      border: '1px solid #10b981',
                      borderRadius: '6px',
                      padding: '7px 8px',
                      textAlign: 'left',
                      cursor: 'pointer',
                      transition: 'all 0.15s ease',
                    }}
                  >
                    <div style={{ fontSize: '10px', fontWeight: 800, color: '#f8fafc' }}>
                      {preset.title}
                    </div>
                    <div style={{ fontSize: '8px', color: '#94a3b8', marginTop: '2px' }}>
                      {preset.sub}
                    </div>
                  </button>
                ))}
              </div>
            </div>

            {/* Route Planning Controls Card */}
            <div style={{ background: '#0b1120', border: '1px solid #1e293b', borderRadius: '8px', padding: '12px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                <span style={{ fontSize: '11px', fontWeight: 800, color: '#38bdf8', textTransform: 'uppercase' }}>
                  🧭 Custom Hazard-Aware Router (A*)
                </span>
                <span style={{ fontSize: '9px', background: '#064e3b', color: '#34d399', padding: '2px 6px', borderRadius: '4px', fontWeight: 700 }}>
                  Active
                </span>
              </div>

              {/* Mode Selection: Vehicle Type (aligned with B13 / Cox & Smith D*V stability limits) */}
              <div style={{ marginBottom: '10px' }}>
                <label style={{ fontSize: '9px', color: '#94a3b8', display: 'block', marginBottom: '4px', fontWeight: 700 }}>
                  VEHICLE CLEARANCE PROFILE
                </label>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '4px' }}>
                  <button
                    onClick={() => {
                      setVehicleProfile('LIGHT_VEHICLE');
                      if (activeRoute) onCalculateRoute(originCoord, destCoord, routeMode, 'LIGHT_VEHICLE');
                    }}
                    style={{
                      background: vehicleProfile === 'LIGHT_VEHICLE' ? '#0284c7' : '#0f172a',
                      color: vehicleProfile === 'LIGHT_VEHICLE' ? '#fff' : '#94a3b8',
                      border: vehicleProfile === 'LIGHT_VEHICLE' ? '1px solid #38bdf8' : '1px solid #1e293b',
                      borderRadius: '5px',
                      padding: '6px 2px',
                      fontSize: '9px',
                      fontWeight: 700,
                      cursor: 'pointer',
                      display: 'flex',
                      flexDirection: 'column',
                      alignItems: 'center',
                      gap: '2px',
                    }}
                  >
                    <Car size={13} />
                    <span>🚗 Car / Bike</span>
                    <span style={{ fontSize: '7px', opacity: 0.85 }}>Max 30 cm · Caution &gt;15</span>
                  </button>

                  <button
                    onClick={() => {
                      setVehicleProfile('PEDESTRIAN');
                      if (activeRoute) onCalculateRoute(originCoord, destCoord, routeMode, 'PEDESTRIAN');
                    }}
                    style={{
                      background: vehicleProfile === 'PEDESTRIAN' ? '#0284c7' : '#0f172a',
                      color: vehicleProfile === 'PEDESTRIAN' ? '#fff' : '#94a3b8',
                      border: vehicleProfile === 'PEDESTRIAN' ? '1px solid #38bdf8' : '1px solid #1e293b',
                      borderRadius: '5px',
                      padding: '6px 2px',
                      fontSize: '9px',
                      fontWeight: 700,
                      cursor: 'pointer',
                      display: 'flex',
                      flexDirection: 'column',
                      alignItems: 'center',
                      gap: '2px',
                    }}
                  >
                    <Footprints size={13} />
                    <span>🚶 Walking</span>
                    <span style={{ fontSize: '7px', opacity: 0.85 }}>Max 25 cm · Caution &gt;10</span>
                  </button>

                  <button
                    onClick={() => {
                      setVehicleProfile('HEAVY_RESCUE');
                      if (activeRoute) onCalculateRoute(originCoord, destCoord, routeMode, 'HEAVY_RESCUE');
                    }}
                    style={{
                      background: vehicleProfile === 'HEAVY_RESCUE' ? '#0284c7' : '#0f172a',
                      color: vehicleProfile === 'HEAVY_RESCUE' ? '#fff' : '#94a3b8',
                      border: vehicleProfile === 'HEAVY_RESCUE' ? '1px solid #38bdf8' : '1px solid #1e293b',
                      borderRadius: '5px',
                      padding: '6px 2px',
                      fontSize: '9px',
                      fontWeight: 700,
                      cursor: 'pointer',
                      display: 'flex',
                      flexDirection: 'column',
                      alignItems: 'center',
                      gap: '2px',
                    }}
                  >
                    <ShieldAlert size={13} />
                    <span>🚑 Emergency</span>
                    <span style={{ fontSize: '7px', opacity: 0.85 }}>Max 60 cm · Caution &gt;30</span>
                  </button>
                </div>
              </div>

              {/* Origin Selection */}
              <div style={{ marginBottom: '8px' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '3px' }}>
                  <label style={{ fontSize: '9px', color: '#94a3b8', fontWeight: 700 }}>
                    🟢 START POINT (ORIGIN)
                  </label>
                  {onSetPinMode && (
                    <button
                      onClick={() => onSetPinMode(isPinMode === 'origin' ? null : 'origin')}
                      style={{
                        background: isPinMode === 'origin' ? '#10b981' : '#1e293b',
                        color: isPinMode === 'origin' ? '#fff' : '#34d399',
                        border: 'none',
                        borderRadius: '3px',
                        padding: '2px 5px',
                        fontSize: '8px',
                        fontWeight: 700,
                        cursor: 'pointer',
                      }}
                    >
                      {isPinMode === 'origin' ? '📍 Click Map to Place' : '📍 Drop Pin on Map'}
                    </button>
                  )}
                </div>
                <select
                  value={findLandmarkIdx(originCoord)}
                  onChange={(e) => {
                    const idx = parseInt(e.target.value, 10);
                    if (!isNaN(idx) && activeLandmarks[idx] && onSetOriginCoord) {
                      onSetOriginCoord(activeLandmarks[idx].coord);
                    }
                  }}
                  style={{
                    width: '100%',
                    background: '#0f172a',
                    color: '#f8fafc',
                    border: '1px solid #1e293b',
                    borderRadius: '5px',
                    padding: '6px 8px',
                    fontSize: '11px',
                    outline: 'none',
                    cursor: 'pointer',
                  }}
                >
                  <option value="custom">Custom Coordinates / Map Pin</option>
                  {activeLandmarks.map((lm, idx) => (
                    <option key={lm.name} value={String(idx)}>
                      {lm.name}
                    </option>
                  ))}
                </select>
                <div style={{ fontSize: '8px', color: '#64748b', marginTop: '2px' }}>
                  UTM: [{originCoord[0].toFixed(0)}, {originCoord[1].toFixed(0)}]
                </div>
              </div>

              {/* Destination Selection */}
              <div style={{ marginBottom: '10px' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '3px' }}>
                  <label style={{ fontSize: '9px', color: '#94a3b8', fontWeight: 700 }}>
                    🏁 DESTINATION (SAFE GOAL)
                  </label>
                  {onSetPinMode && (
                    <button
                      onClick={() => onSetPinMode(isPinMode === 'destination' ? null : 'destination')}
                      style={{
                        background: isPinMode === 'destination' ? '#ef4444' : '#1e293b',
                        color: isPinMode === 'destination' ? '#fff' : '#f87171',
                        border: 'none',
                        borderRadius: '3px',
                        padding: '2px 5px',
                        fontSize: '8px',
                        fontWeight: 700,
                        cursor: 'pointer',
                      }}
                    >
                      {isPinMode === 'destination' ? '📍 Click Map to Place' : '📍 Drop Pin on Map'}
                    </button>
                  )}
                </div>
                <select
                  value={findLandmarkIdx(destCoord)}
                  onChange={(e) => {
                    const idx = parseInt(e.target.value, 10);
                    if (!isNaN(idx) && activeLandmarks[idx] && onSetDestCoord) {
                      onSetDestCoord(activeLandmarks[idx].coord);
                    }
                  }}
                  style={{
                    width: '100%',
                    background: '#0f172a',
                    color: '#f8fafc',
                    border: '1px solid #1e293b',
                    borderRadius: '5px',
                    padding: '6px 8px',
                    fontSize: '11px',
                    outline: 'none',
                    cursor: 'pointer',
                  }}
                >
                  <option value="custom">Custom Coordinates / Map Pin</option>
                  {activeLandmarks.map((lm, idx) => (
                    <option key={lm.name} value={String(idx)}>
                      {lm.name}
                    </option>
                  ))}
                </select>
                <div style={{ fontSize: '8px', color: '#64748b', marginTop: '2px' }}>
                  UTM: [{destCoord[0].toFixed(0)}, {destCoord[1].toFixed(0)}]
                </div>
              </div>

              {/* Action Buttons */}
              <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr', gap: '6px' }}>
                <button
                  onClick={() => onCalculateRoute(originCoord, destCoord, routeMode, vehicleProfile)}
                  style={{
                    background: 'linear-gradient(135deg, #059669, #0284c7)',
                    color: '#ffffff',
                    border: 'none',
                    borderRadius: '6px',
                    padding: '8px 10px',
                    fontSize: '11px',
                    fontWeight: 800,
                    cursor: 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: '6px',
                    boxShadow: '0 4px 12px rgba(5, 150, 105, 0.4)',
                  }}
                >
                  <Navigation size={13} />
                  <span>Compute Flood-Safe Path</span>
                </button>

                <button
                  onClick={async () => {
                    const shelters = activeLandmarks
                      .filter((l) => l.name.includes('Hospital') || l.name.includes('Shelter') || l.name.includes('Rescue'))
                      .map((l) => ({
                        ...l,
                        dist: Math.hypot(l.coord[0] - originCoord[0], l.coord[1] - originCoord[1]),
                      }))
                      .filter((l) => l.dist > 60)
                      .sort((a, b) => a.dist - b.dist);
                    if (shelters.length === 0) return;
                    // Try shelters in ascending Euclidean distance until a flood-safe corridor is found
                    for (const candidate of shelters) {
                      if (onSetDestCoord) onSetDestCoord(candidate.coord);
                      const res = await onCalculateRoute(originCoord, candidate.coord, 'flood_aware', vehicleProfile);
                      if (res && res.route_found) break;
                    }
                  }}
                  style={{
                    background: '#1e293b',
                    color: '#38bdf8',
                    border: '1px solid #0284c7',
                    borderRadius: '6px',
                    padding: '8px 6px',
                    fontSize: '10px',
                    fontWeight: 700,
                    cursor: 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: '4px',
                  }}
                  title="Find & route to the nearest passable Emergency Relief Shelter"
                >
                  <ShieldCheck size={12} color="#38bdf8" />
                  <span>Nearest Shelter</span>
                </button>
              </div>
            </div>

            {/* Active Route Result Card with Honest Passability & Baseline Comparison */}
            {activeRoute && (() => {
              const found = Boolean(activeRoute.route_found);
              const baseFound = Boolean(activeRoute.baseline?.route_found ?? ((activeRoute.baseline?.distance_m ?? 0) > 0));
              const baseDistKm = ((activeRoute.baseline?.distance_m ?? 0) / 1000).toFixed(1);
              const baseMin = (activeRoute.baseline?.travel_time_min ?? 0).toFixed(1);
              const baseMaxCm = activeRoute.baseline?.max_depth_m != null ? Math.round(activeRoute.baseline.max_depth_m * 100) : null;
              const safeDistKm = ((activeRoute.total_distance_m ?? 0) / 1000).toFixed(1);
              const safeMin = (activeRoute.estimated_travel_time_min ?? 0).toFixed(1);
              const safeMaxCm = activeRoute.max_encountered_depth_m != null ? Math.round(activeRoute.max_encountered_depth_m * 100) : null;
              const detourM = activeRoute.difference?.additional_distance_m ?? 0;
              const detourMin = activeRoute.difference?.additional_travel_time_min ?? 0;
              const isDetour = found && baseFound && (detourM > 15 || activeRoute.baseline?.is_passable === false);

              return (
                <div
                  style={{
                    background: '#0b1120',
                    border: `1.5px solid ${found ? '#10b981' : '#ef4444'}`,
                    borderRadius: '8px',
                    padding: '12px',
                    boxShadow: found ? '0 8px 24px rgba(16, 185, 129, 0.2)' : '0 8px 24px rgba(239, 68, 68, 0.18)',
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px', gap: '6px' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                      {found ? <CheckCircle2 size={15} color="#10b981" /> : <AlertTriangle size={15} color="#ef4444" />}
                      <span style={{ fontSize: '12px', fontWeight: 900, color: '#f8fafc' }}>
                        {found
                          ? (isDetour ? 'Safe Detour Around Floodwaters' : 'Flood-Safe Corridor Activated')
                          : 'No Safe Passable Route Found'}
                      </span>
                    </div>
                    <span
                      style={{
                        fontSize: '9px',
                        background: found ? '#064e3b' : '#7f1d1d',
                        color: found ? '#34d399' : '#fecaca',
                        padding: '2px 6px',
                        borderRadius: '4px',
                        fontWeight: 800,
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {found ? activeRoute.safety_status : 'NO SAFE ROUTE'}
                    </span>
                  </div>

                  {/* Baseline Shortest vs Flood-Safe Detour Comparison */}
                  <div style={{ background: '#090d16', border: '1px solid #1e293b', borderRadius: '6px', padding: '8px', marginBottom: '8px' }}>
                    <div style={{ fontSize: '9px', fontWeight: 800, color: '#38bdf8', marginBottom: '6px' }}>
                      ⚖️ SHORTEST PATH vs. FLOOD-AWARE ROUTE
                    </div>
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '6px' }}>
                      <div
                        style={{
                          background: '#1c1917',
                          border: `1px solid ${activeRoute.baseline?.is_passable === false || !baseFound ? '#7f1d1d' : '#334155'}`,
                          borderRadius: '4px',
                          padding: '6px',
                        }}
                      >
                        <div style={{ fontSize: '8px', color: activeRoute.baseline?.is_passable === false ? '#f87171' : '#94a3b8', fontWeight: 700 }}>
                          Direct (Shortest) Path
                        </div>
                        <div style={{ fontSize: '11px', fontWeight: 800, color: '#f8fafc', marginTop: '2px' }}>
                          {baseFound ? `${baseDistKm} km · ${baseMin} min` : 'Unreachable'}
                        </div>
                        <div style={{ fontSize: '8px', color: activeRoute.baseline?.is_passable === false ? '#ef4444' : '#cbd5e1', fontWeight: 800, marginTop: '2px' }}>
                          {baseFound && baseMaxCm != null
                            ? (activeRoute.baseline?.is_passable === false ? `⚠️ Flooded: ${baseMaxCm} cm` : `✓ Max Depth: ${baseMaxCm} cm`)
                            : '⚠️ Network Disconnected'}
                        </div>
                      </div>

                      <div
                        style={{
                          background: found ? '#064e3b' : '#450a0a',
                          border: `1px solid ${found ? '#059669' : '#dc2626'}`,
                          borderRadius: '4px',
                          padding: '6px',
                        }}
                      >
                        <div style={{ fontSize: '8px', color: found ? '#34d399' : '#fca5a5', fontWeight: 700 }}>
                          Recommended Safe Route
                        </div>
                        <div style={{ fontSize: '11px', fontWeight: 800, color: '#f8fafc', marginTop: '2px' }}>
                          {found ? `${safeDistKm} km · ${safeMin} min` : 'Blocked / None Found'}
                        </div>
                        <div style={{ fontSize: '8px', color: found ? '#a7f3d0' : '#fecaca', fontWeight: 800, marginTop: '2px' }}>
                          {found && safeMaxCm != null
                            ? `✅ Max Depth: ${safeMaxCm} cm`
                            : '🚫 All Corridors Exceed Limit'}
                        </div>
                      </div>
                    </div>
                    {found && baseFound && detourM > 15 && (
                      <div style={{ fontSize: '8px', color: '#94a3b8', marginTop: '4px', textAlign: 'center' }}>
                        Flood Detour: +{(detourM / 1000).toFixed(2)} km (+{detourMin.toFixed(1)} min) to avoid flooded links.
                      </div>
                    )}
                  </div>

                  {/* Step-by-Step Waypoint Guidance */}
                  <div style={{ marginBottom: '8px' }}>
                    <div style={{ fontSize: '9px', fontWeight: 800, color: '#cbd5e1', marginBottom: '4px', display: 'flex', alignItems: 'center', gap: '4px' }}>
                      <Compass size={11} color={found ? '#34d399' : '#f87171'} />
                      <span>{found ? 'Turn-by-Turn Waypoint Guidance' : 'Blocking & Hazard Diagnostic'}</span>
                    </div>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', maxHeight: '120px', overflowY: 'auto' }}>
                      {activeRoute.itinerary && activeRoute.itinerary.map((step, idx) => (
                        <div
                          key={idx}
                          style={{
                            background: '#0f172a',
                            padding: '4px 6px',
                            borderRadius: '4px',
                            fontSize: '8px',
                            color: '#e2e8f0',
                            borderLeft: `2px solid ${found ? '#10b981' : '#ef4444'}`,
                          }}
                        >
                          <span style={{ fontWeight: 800, color: found ? '#34d399' : '#f87171' }}>Step {idx + 1}:</span> {step}
                        </div>
                      ))}
                    </div>
                  </div>

                  <div
                    style={{
                      fontSize: '9px',
                      color: found ? '#cbd5e1' : '#fecaca',
                      lineHeight: 1.4,
                      background: found ? '#064e3b22' : '#7f1d1d33',
                      border: `1px solid ${found ? '#059669' : '#ef4444'}`,
                      padding: '6px 8px',
                      borderRadius: '5px',
                    }}
                  >
                    {found ? (
                      <>
                        ✅ <strong>Citizen Advisory:</strong> Follow the green highlighted corridor ({activeRoute.provenance_label}). Submerged and unverified road segments have been excluded.
                      </>
                    ) : (
                      <>
                        ⚠️ <strong>Safety Advisory:</strong> Do not attempt to drive or wade through deep floodwaters. Switch vehicle profile, move destination closer, or shelter in place until floodwaters recede.
                      </>
                    )}
                  </div>
                </div>
              );
            })()}
          </>
        )}
      </div>
    </aside>
  );
};
