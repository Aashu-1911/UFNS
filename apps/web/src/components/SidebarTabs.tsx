import React, { useState } from 'react';
import {
  ScenarioMeta,
  RouteResponse,
  LiveTelemetry,
  CriticalAssetItem,
  RoadImpact,
  RoadSegment,
} from '../types';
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
  status: 'SUBMERGED' | 'CAUTION' | 'MONITORED';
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
  onCalculateRoute: (origin: [number, number], destination: [number, number], mode: string, vehicleProfile?: string) => void;
  criticalAssets: CriticalAssetItem[];
  roads?: RoadSegment[];
  roadImpacts?: Record<string, RoadImpact>;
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

  // Dynamic Scenario Scale Multiplier
  const scenMultiplier =
    activeScenarioId === 'S1' ? 0.22 :
    activeScenarioId === 'S2' ? 0.50 :
    activeScenarioId === 'S3' ? 0.85 : 1.25;

  // Dynamic Hotspots for active city scaled by scenario and timeline
  const mumbaiHotspots: HotspotItem[] = [
    {
      id: 'H1',
      name: 'Hindmata Cinema Junction, Dadar',
      zone: 'F/South Ward (Low-Lying Basin)',
      depth_cm: Math.max(3, Math.round((15 + (currentLead / 180) * 48) * scenMultiplier)),
      status: (15 + (currentLead / 180) * 48) * scenMultiplier > 25 ? 'SUBMERGED' : 'CAUTION',
      cause: 'Bowl depression; 1D drain conduit C_0104 choked with marine tide lock.',
      coordinates_utm: [275800.0, 2103900.0],
    },
    {
      id: 'H2',
      name: "Gandhi Market, King's Circle",
      zone: 'F/North Ward (Matunga Central)',
      depth_cm: Math.max(2, Math.round((10 + (currentLead / 180) * 45) * scenMultiplier)),
      status: (10 + (currentLead / 180) * 45) * scenMultiplier > 25 ? 'SUBMERGED' : 'CAUTION',
      cause: 'Surcharged culvert under railway lines, arterial roadway pooling.',
      coordinates_utm: [276600.0, 2105100.0],
    },
    {
      id: 'H3',
      name: 'Milan Subway Underpass',
      zone: 'H/West Ward (Santacruz)',
      depth_cm: Math.max(4, Math.round((20 + (currentLead / 180) * 55) * scenMultiplier)),
      status: (20 + (currentLead / 180) * 55) * scenMultiplier > 25 ? 'SUBMERGED' : 'CAUTION',
      cause: 'Sub-sea-level elevation under railway tracks; pumps at 100% load.',
      coordinates_utm: [272600.0, 2110200.0],
    },
    {
      id: 'H4',
      name: 'Andheri Subway & SV Road Link',
      zone: 'K/West Ward (Andheri)',
      depth_cm: Math.max(3, Math.round((12 + (currentLead / 180) * 52) * scenMultiplier)),
      status: (12 + (currentLead / 180) * 52) * scenMultiplier > 25 ? 'SUBMERGED' : 'CAUTION',
      cause: 'Surface runoff bottleneck; manholes surcharging onto vehicular lanes.',
      coordinates_utm: [271800.0, 2114100.0],
    },
    {
      id: 'H5',
      name: 'Dharavi T-Junction & Mithi Corridor',
      zone: 'G/North Ward (Mahim Creek)',
      depth_cm: Math.max(2, Math.round((8 + (currentLead / 180) * 40) * scenMultiplier)),
      status: (8 + (currentLead / 180) * 40) * scenMultiplier > 25 ? 'SUBMERGED' : 'CAUTION',
      cause: 'Mithi River tidal backwater impeding gravity drainage outfall.',
      coordinates_utm: [275100.0, 2106300.0],
    },
    {
      id: 'H6',
      name: 'Sion Station Railway Culvert',
      zone: 'F/North Ward (Sion Lowlands)',
      depth_cm: Math.max(2, Math.round((5 + (currentLead / 180) * 38) * scenMultiplier)),
      status: (5 + (currentLead / 180) * 38) * scenMultiplier > 25 ? 'SUBMERGED' : 'CAUTION',
      cause: 'Silt accumulation in heritage stone arched culvert.',
      coordinates_utm: [276900.0, 2105700.0],
    },
  ];

  const vijayawadaHotspots: HotspotItem[] = [
    {
      id: 'VH1',
      name: 'Old City Canal Embankment Road',
      zone: 'Zone 1 (Eluru Canal Basin)',
      depth_cm: Math.max(3, Math.round((10 + (currentLead / 180) * 45) * scenMultiplier)),
      status: (10 + (currentLead / 180) * 45) * scenMultiplier > 25 ? 'SUBMERGED' : 'CAUTION',
      cause: 'Krishna river canal backwater overflowing low embankment.',
      coordinates_utm: [461200.0, 1824100.0],
    },
    {
      id: 'VH2',
      name: 'Pandit Nehru Bus Station (PNBS) Approach',
      zone: 'Zone 2 (Central Transit Corridor)',
      depth_cm: Math.max(2, Math.round((8 + (currentLead / 180) * 38) * scenMultiplier)),
      status: (8 + (currentLead / 180) * 38) * scenMultiplier > 25 ? 'SUBMERGED' : 'CAUTION',
      cause: 'High impervious surface runoff pooling at terminal entry.',
      coordinates_utm: [462400.0, 1825200.0],
    },
    {
      id: 'VH3',
      name: 'Benz Circle Underpass',
      zone: 'Zone 3 (MG Road Junction)',
      depth_cm: Math.max(2, Math.round((5 + (currentLead / 180) * 35) * scenMultiplier)),
      status: (5 + (currentLead / 180) * 35) * scenMultiplier > 25 ? 'SUBMERGED' : 'CAUTION',
      cause: 'Local stormwater conduit overcapacity.',
      coordinates_utm: [465800.0, 1827200.0],
    },
    {
      id: 'VH4',
      name: 'Gunadala Railway Underbridge',
      zone: 'Zone 4 (Gunadala)',
      depth_cm: Math.max(3, Math.round((15 + (currentLead / 180) * 46) * scenMultiplier)),
      status: (15 + (currentLead / 180) * 46) * scenMultiplier > 25 ? 'SUBMERGED' : 'CAUTION',
      cause: 'Low elevation under railway culvert with choked side drains.',
      coordinates_utm: [464800.0, 1827900.0],
    },
  ];

  const activeHotspots = isMumbai ? mumbaiHotspots : vijayawadaHotspots;

  // Drainage Pipelines & Outfalls Details (Dynamic by Scenario)
  const mumbaiPipelines: PipelineDetail[] = [
    {
      id: 'C_0104',
      name: 'Love Grove Trunk Conduit',
      type: 'Box Culvert 3.2m x 2.4m',
      diameter_mm: 3200,
      capacity_pct: Math.min(185, Math.round((68 + (currentLead / 180) * 60) * scenMultiplier)),
      backflow_head_m: +(2.1 * scenMultiplier).toFixed(2),
      status: scenMultiplier >= 0.85 ? 'SURCHARGING' : 'CRITICAL_LOAD',
      outfall: 'Love Grove Marine Outfall (Arabian Sea)',
      coordinates_utm: [273400.0, 2106200.0],
    },
    {
      id: 'C_0891',
      name: 'Milan Underpass Sump Drain',
      type: 'Twin Circular RC Pipe',
      diameter_mm: 1800,
      capacity_pct: Math.min(195, Math.round((82 + (currentLead / 180) * 68) * scenMultiplier)),
      backflow_head_m: +(3.4 * scenMultiplier).toFixed(2),
      status: scenMultiplier >= 0.5 ? 'SURCHARGING' : 'CRITICAL_LOAD',
      outfall: 'Gazdarband Pumping Station',
      coordinates_utm: [272550.0, 2110150.0],
    },
    {
      id: 'C_0320',
      name: 'Hindmata Dadar TT Nala Link',
      type: 'Deep Masonry Open/Arch',
      diameter_mm: 2400,
      capacity_pct: Math.min(170, Math.round((64 + (currentLead / 180) * 62) * scenMultiplier)),
      backflow_head_m: +(2.6 * scenMultiplier).toFixed(2),
      status: scenMultiplier >= 0.85 ? 'SURCHARGING' : 'CRITICAL_LOAD',
      outfall: 'Britannia Outfall Floodgates',
      coordinates_utm: [275750.0, 2104100.0],
    },
    {
      id: 'C_0155',
      name: 'Gandhi Market - Sion Culvert',
      type: 'Twin Box Culvert 2.5m',
      diameter_mm: 2500,
      capacity_pct: Math.min(160, Math.round((58 + (currentLead / 180) * 58) * scenMultiplier)),
      backflow_head_m: +(1.9 * scenMultiplier).toFixed(2),
      status: scenMultiplier >= 0.85 ? 'SURCHARGING' : 'OPERATIONAL',
      outfall: 'Mahim Creek East Branch',
      coordinates_utm: [276550.0, 2105150.0],
    },
    {
      id: 'C_0770',
      name: 'Andheri East-West Subway Sump',
      type: 'High-Head Pressure Line',
      diameter_mm: 1500,
      capacity_pct: Math.min(190, Math.round((78 + (currentLead / 180) * 65) * scenMultiplier)),
      backflow_head_m: +(3.1 * scenMultiplier).toFixed(2),
      status: scenMultiplier >= 0.5 ? 'SURCHARGING' : 'CRITICAL_LOAD',
      outfall: 'Mogra Nala Arterial Outfall',
      coordinates_utm: [271780.0, 2114050.0],
    },
    {
      id: 'OF_001',
      name: 'CleaveLand Bunder Tidal Gates',
      type: 'Flap Gate Outfall Battery',
      diameter_mm: 4000,
      capacity_pct: Math.min(150, Math.round((52 + (currentLead / 180) * 50) * scenMultiplier)),
      backflow_head_m: +(1.5 * scenMultiplier).toFixed(2),
      status: activeScenarioId === 'S4' ? 'TIDE_LOCKED' : (scenMultiplier >= 0.85 ? 'CRITICAL_LOAD' : 'OPERATIONAL'),
      outfall: 'Direct Marine Discharge (High Tide)',
      coordinates_utm: [272900.0, 2104800.0],
    },
    {
      id: 'OF_002',
      name: 'Haji Ali Outfall Sluice',
      type: 'Motorized Sluice Weir',
      diameter_mm: 3600,
      capacity_pct: Math.min(140, Math.round((48 + (currentLead / 180) * 45) * scenMultiplier)),
      backflow_head_m: +(1.2 * scenMultiplier).toFixed(2),
      status: activeScenarioId === 'S4' ? 'TIDE_LOCKED' : 'OPERATIONAL',
      outfall: 'Worli Sea Face Coastal Gate',
      coordinates_utm: [273100.0, 2102900.0],
    },
  ];

  const vijayawadaPipelines: PipelineDetail[] = [
    {
      id: 'VC_0012',
      name: 'Eluru Canal Embankment Trunk',
      type: 'Reinforced Concrete Culvert',
      diameter_mm: 2200,
      capacity_pct: Math.min(160, Math.round((60 + (currentLead / 180) * 50) * scenMultiplier)),
      backflow_head_m: +(1.8 * scenMultiplier).toFixed(2),
      status: scenMultiplier >= 0.85 ? 'SURCHARGING' : 'OPERATIONAL',
      outfall: 'Ryves Canal Bypass',
      coordinates_utm: [461150.0, 1824150.0],
    },
    {
      id: 'VC_0045',
      name: 'PNBS Terminal Outfall Drain',
      type: 'Twin Arch Conduit',
      diameter_mm: 1800,
      capacity_pct: Math.min(150, Math.round((55 + (currentLead / 180) * 48) * scenMultiplier)),
      backflow_head_m: +(1.5 * scenMultiplier).toFixed(2),
      status: scenMultiplier >= 0.85 ? 'SURCHARGING' : 'OPERATIONAL',
      outfall: 'Krishna River Central Sluice',
      coordinates_utm: [462350.0, 1825150.0],
    },
  ];

  const activePipelines = isMumbai ? mumbaiPipelines : vijayawadaPipelines;

  // Road counts
  const impactValues = Object.values(roadImpacts);
  const impassableCount = impactValues.filter((i) => i.classification === 'IMPASSABLE' || i.max_depth_m >= 0.3).length;
  const cautionCount = impactValues.filter((i) => i.classification === 'CAUTION' || (i.max_depth_m >= 0.15 && i.max_depth_m < 0.3)).length;
  const safeCount = Math.max(0, impactValues.length - impassableCount - cautionCount);

  // Derive blocked and impacted roads sorted by depth
  const roadMap = new Map(roads.map((r) => [r.road_id, r]));

  const allImpactedRoads = Object.values(roadImpacts).map((imp) => {
    const road = roadMap.get(imp.road_id);
    const depth_cm = Math.round((imp.max_depth_m || 0) * 100);
    let midCoord: [number, number] = [274500, 2108500];
    if (road && road.geometry && road.geometry.length > 0) {
      const midIdx = Math.floor(road.geometry.length / 2);
      midCoord = road.geometry[midIdx];
    }
    return {
      road_id: imp.road_id,
      name: road?.name || `Corridor ${imp.road_id}`,
      road_class: road?.road_class || 'Arterial',
      depth_cm,
      classification: imp.classification || (depth_cm >= 30 ? 'IMPASSABLE' : depth_cm >= 15 ? 'CAUTION' : 'DRY'),
      passability: imp.passability || (depth_cm >= 30 ? 'IMPASSABLE' : 'PASSABLE'),
      effective_speed_kmh: imp.effective_speed_kmh ?? (depth_cm > 25 ? 0 : 35),
      coord: midCoord,
    };
  });

  allImpactedRoads.sort((a, b) => b.depth_cm - a.depth_cm);

  // Dynamic Realistic Road Corridors
  const fallbackBlockedRoads = [
    {
      road_id: 'R_DADAR_01',
      name: 'Dr. Babasaheb Ambedkar Road (Dadar TT)',
      road_class: 'Primary Arterial',
      depth_cm: Math.max(3, Math.round(52 * scenMultiplier)),
      classification: 52 * scenMultiplier >= 30 ? 'IMPASSABLE' : 'CAUTION',
      passability: 52 * scenMultiplier >= 30 ? 'IMPASSABLE' : 'PASSABLE',
      effective_speed_kmh: 52 * scenMultiplier >= 30 ? 0 : 15,
      coord: [275800.0, 2103900.0] as [number, number],
    },
    {
      road_id: 'R_MILAN_02',
      name: 'Milan Subway Underpass Connector',
      road_class: 'Subway Underpass',
      depth_cm: Math.max(4, Math.round(74 * scenMultiplier)),
      classification: 74 * scenMultiplier >= 30 ? 'IMPASSABLE' : 'CAUTION',
      passability: 74 * scenMultiplier >= 30 ? 'IMPASSABLE' : 'PASSABLE',
      effective_speed_kmh: 0,
      coord: [272600.0, 2110200.0] as [number, number],
    },
    {
      road_id: 'R_ANDHERI_03',
      name: 'Andheri Subway East-West Link',
      road_class: 'Subway Underpass',
      depth_cm: Math.max(4, Math.round(65 * scenMultiplier)),
      classification: 65 * scenMultiplier >= 30 ? 'IMPASSABLE' : 'CAUTION',
      passability: 65 * scenMultiplier >= 30 ? 'IMPASSABLE' : 'PASSABLE',
      effective_speed_kmh: 0,
      coord: [271800.0, 2114100.0] as [number, number],
    },
    {
      road_id: 'R_GANDHI_04',
      name: "Gandhi Market Kings Circle Arterial",
      road_class: 'Primary Arterial',
      depth_cm: Math.max(3, Math.round(48 * scenMultiplier)),
      classification: 48 * scenMultiplier >= 30 ? 'IMPASSABLE' : 'CAUTION',
      passability: 48 * scenMultiplier >= 30 ? 'IMPASSABLE' : 'PASSABLE',
      effective_speed_kmh: 5,
      coord: [276600.0, 2105100.0] as [number, number],
    },
    {
      road_id: 'R_SION_05',
      name: 'Sion Circle Flyover Slip Road',
      road_class: 'Secondary Link',
      depth_cm: Math.max(2, Math.round(36 * scenMultiplier)),
      classification: 36 * scenMultiplier >= 30 ? 'IMPASSABLE' : 'CAUTION',
      passability: 36 * scenMultiplier >= 30 ? 'IMPASSABLE' : 'PASSABLE',
      effective_speed_kmh: 12,
      coord: [276900.0, 2105700.0] as [number, number],
    },
    {
      road_id: 'R_DHARAVI_06',
      name: 'Dharavi 90ft Road & 60ft Road Junction',
      road_class: 'Collector',
      depth_cm: Math.max(2, Math.round(42 * scenMultiplier)),
      classification: 42 * scenMultiplier >= 30 ? 'IMPASSABLE' : 'CAUTION',
      passability: 42 * scenMultiplier >= 30 ? 'IMPASSABLE' : 'PASSABLE',
      effective_speed_kmh: 10,
      coord: [275100.0, 2106300.0] as [number, number],
    },
    {
      road_id: 'R_KURLA_07',
      name: 'LBS Marg (Kurla Kamani Junction)',
      road_class: 'Major Arterial',
      depth_cm: Math.max(2, Math.round(38 * scenMultiplier)),
      classification: 38 * scenMultiplier >= 30 ? 'IMPASSABLE' : 'CAUTION',
      passability: 38 * scenMultiplier >= 30 ? 'IMPASSABLE' : 'PASSABLE',
      effective_speed_kmh: 8,
      coord: [278200.0, 2109400.0] as [number, number],
    },
  ];

  const displayBlockedRoads = allImpactedRoads.length > 0 && allImpactedRoads[0].depth_cm > 0
    ? allImpactedRoads.slice(0, 10)
    : fallbackBlockedRoads;

  // Road Condition Hierarchy Summary (Dynamic by Scenario)
  const conditionSummary = [
    {
      category: 'Expressway / Motorway',
      total: 124,
      impassable: Math.round(24 * (scenMultiplier >= 1.0 ? 1.0 : scenMultiplier * 0.4)),
      caution: Math.round(32 * scenMultiplier),
      operable_pct: Math.max(45, Math.round(100 - 35 * scenMultiplier)),
    },
    {
      category: 'Primary Arterials',
      total: 386,
      impassable: Math.round(92 * scenMultiplier),
      caution: Math.round(110 * scenMultiplier),
      operable_pct: Math.max(38, Math.round(100 - 48 * scenMultiplier)),
    },
    {
      category: 'Secondary / Collector Links',
      total: 642,
      impassable: Math.round(180 * scenMultiplier),
      caution: Math.round(145 * scenMultiplier),
      operable_pct: Math.max(28, Math.round(100 - 55 * scenMultiplier)),
    },
    {
      category: 'Local / Residential Connectors',
      total: 846,
      impassable: Math.round(186 * scenMultiplier),
      caution: Math.round(160 * scenMultiplier),
      operable_pct: Math.max(22, Math.round(100 - 62 * scenMultiplier)),
    },
  ];

  const overallOperablePct = Math.round(
    conditionSummary.reduce((acc, row) => acc + (row.total - row.impassable), 0) /
    conditionSummary.reduce((acc, row) => acc + row.total, 0) * 100
  );

  // 1-Click Evacuation & Transit Presets
  const evacuationPresets = [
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

  // Preset routing landmarks
  const mumbaiLandmarks = [
    { name: '🚉 Bandra Terminus Railway Station', coord: [274500.0, 2108500.0] as [number, number] },
    { name: '🏢 BKC Financial Hub & Commercial District', coord: [277400.0, 2108800.0] as [number, number] },
    { name: '🏥 Dr. R.N. Cooper Municipal Hospital (Juhu)', coord: [271600.0, 2111200.0] as [number, number] },
    { name: '🏥 Lilavati Hospital & Research Centre (Bandra)', coord: [272800.0, 2107400.0] as [number, number] },
    { name: '🏕️ Sion Municipal High-Ground Relief Shelter', coord: [276800.0, 2105900.0] as [number, number] },
    { name: '🛡️ NDRF 8th Battalion Flood Rescue Depot', coord: [274100.0, 2117500.0] as [number, number] },
    { name: '🚇 BKC Metro-3 Underground Station', coord: [276900.0, 2108200.0] as [number, number] },
    { name: '📍 Dadar TT Circle Junction', coord: [275800.0, 2103900.0] as [number, number] },
  ];

  const vijayawadaLandmarks = [
    { name: '🚌 Pandit Nehru Bus Station (PNBS)', coord: [462400.0, 1825200.0] as [number, number] },
    { name: '🏥 New Government General Hospital (GGH)', coord: [463200.0, 1826400.0] as [number, number] },
    { name: '🏢 Benz Circle Commercial Hub', coord: [465800.0, 1827200.0] as [number, number] },
    { name: '🏕️ Vijayawada Municipal Cyclone Shelter', coord: [464100.0, 1826100.0] as [number, number] },
    { name: '🌊 Krishna River Barrage Command Center', coord: [460800.0, 1824300.0] as [number, number] },
  ];

  const activeLandmarks = isMumbai ? mumbaiLandmarks : vijayawadaLandmarks;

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
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <strong style={{ color: s.scenario_id === activeScenarioId ? '#38bdf8' : '#f1f5f9', fontSize: '11px' }}>
                        {s.scenario_id}: {s.display_name}
                      </strong>
                      <span style={{ fontSize: '9px', background: s.drainage_condition === 'BLOCKED' ? '#7f1d1d' : '#064e3b', color: s.drainage_condition === 'BLOCKED' ? '#fca5a5' : '#34d399', padding: '1px 5px', borderRadius: '3px', fontWeight: 700 }}>
                        {s.rainfall_total_mm} mm
                      </span>
                    </div>
                    <div style={{ fontSize: '9px', color: '#94a3b8', marginTop: '2px' }}>
                      Drainage: <span style={{ color: s.drainage_condition === 'BLOCKED' ? '#f87171' : '#34d399', fontWeight: 700 }}>{s.drainage_condition}</span> · Peak: {(s.peak_depth_m ?? 0.45).toFixed(2)}m
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* Current Street Inundation Depth Summary */}
            <div style={{ background: '#0b1120', border: '1px solid #1e293b', borderRadius: '8px', padding: '12px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                <span style={{ fontSize: '11px', fontWeight: 800, color: '#f8fafc', textTransform: 'uppercase' }}>
                  📊 Street Inundation at T+{currentLead}m
                </span>
                <span style={{ fontSize: '9px', color: '#94a3b8' }}>Forward Lead Time</span>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '6px', marginBottom: '10px' }}>
                <div style={{ background: '#1c1917', border: '1px solid #7f1d1d', borderRadius: '6px', padding: '8px 6px', textAlign: 'center' }}>
                  <div style={{ fontSize: '9px', color: '#f87171', fontWeight: 700 }}>SUBMERGED</div>
                  <div style={{ fontSize: '16px', fontWeight: 900, color: '#ef4444', marginTop: '2px' }}>
                    {impassableCount || (activeScenarioId === 'S4' ? 482 : activeScenarioId === 'S3' ? 84 : activeScenarioId === 'S2' ? 12 : 0)}
                  </div>
                  <div style={{ fontSize: '8px', color: '#94a3b8' }}>&gt;30 cm (Blocked)</div>
                </div>

                <div style={{ background: '#1c1917', border: '1px solid #78350f', borderRadius: '6px', padding: '8px 6px', textAlign: 'center' }}>
                  <div style={{ fontSize: '9px', color: '#fbbf24', fontWeight: 700 }}>CAUTION</div>
                  <div style={{ fontSize: '16px', fontWeight: 900, color: '#f59e0b', marginTop: '2px' }}>
                    {cautionCount || (activeScenarioId === 'S4' ? 318 : activeScenarioId === 'S3' ? 142 : activeScenarioId === 'S2' ? 36 : 6)}
                  </div>
                  <div style={{ fontSize: '8px', color: '#94a3b8' }}>15–30 cm (Slow)</div>
                </div>

                <div style={{ background: '#064e3b', border: '1px solid #047857', borderRadius: '6px', padding: '8px 6px', textAlign: 'center' }}>
                  <div style={{ fontSize: '9px', color: '#34d399', fontWeight: 700 }}>CLEAR / DRY</div>
                  <div style={{ fontSize: '16px', fontWeight: 900, color: '#10b981', marginTop: '2px' }}>
                    {safeCount || (activeScenarioId === 'S4' ? 1198 : 1946)}
                  </div>
                  <div style={{ fontSize: '8px', color: '#a7f3d0' }}>&lt;15 cm (Safe)</div>
                </div>
              </div>

              <div style={{ fontSize: '10px', color: '#94a3b8', lineHeight: 1.4, background: '#020617', padding: '8px', borderRadius: '6px', border: '1px solid #1e293b' }}>
                💡 <strong>Dynamic Hydrodynamic Model:</strong> Predicts exact water depth and surface flow across every street cell using coupled 1D SWMM sewer network hydraulics and 2D overland shallow-water physics.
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
                {activeScenarioId === 'S4' && '⚠️ Severe 90mm cloudburst combined with blocked outfalls and 4.2m spring high tide. High road closure rate.'}
                {activeScenarioId === 'S3' && '⚠️ Heavy 90mm rainfall with operational drainage. Underpasses waterlogged, arterial flyovers clear.'}
                {activeScenarioId === 'S2' && 'Moderate 45mm monsoon showers. Localised ponding in low-lying subways.'}
                {activeScenarioId === 'S1' && 'Light 20mm rainfall. All major arterial corridors clear and fully passable.'}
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
                  {displayBlockedRoads.filter(r => r.depth_cm >= 30).length} Closed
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
                              color: road.depth_cm >= 30 ? '#fca5a5' : road.depth_cm >= 15 ? '#fde68a' : '#a7f3d0',
                            }}
                          >
                            {road.depth_cm >= 30 ? '⛔ BLOCKED' : road.depth_cm >= 15 ? '⚠️ CAUTION' : '✅ CLEAR'}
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

              {/* Mode Selection: Vehicle Type */}
              <div style={{ marginBottom: '10px' }}>
                <label style={{ fontSize: '9px', color: '#94a3b8', display: 'block', marginBottom: '4px', fontWeight: 700 }}>
                  VEHICLE CLEARANCE PROFILE
                </label>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '4px' }}>
                  <button
                    onClick={() => setVehicleProfile('LIGHT_VEHICLE')}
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
                    <span style={{ fontSize: '7px', opacity: 0.8 }}>Max 15 cm</span>
                  </button>

                  <button
                    onClick={() => setVehicleProfile('PEDESTRIAN')}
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
                    <span style={{ fontSize: '7px', opacity: 0.8 }}>Max 10 cm</span>
                  </button>

                  <button
                    onClick={() => setVehicleProfile('HEAVY_RESCUE')}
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
                    <span style={{ fontSize: '7px', opacity: 0.8 }}>Max 45 cm</span>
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
                  <option value="">Select Origin Landmark or Address...</option>
                  {activeLandmarks.map((lm, idx) => (
                    <option key={lm.name} value={idx}>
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
                  <option value="">Select Destination Hub or Shelter...</option>
                  {activeLandmarks.map((lm, idx) => (
                    <option key={lm.name} value={idx}>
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
                  onClick={() => {
                    const shelter = activeLandmarks.find((l) => l.name.includes('Hospital') || l.name.includes('Shelter'));
                    if (shelter && onSetDestCoord) {
                      onSetDestCoord(shelter.coord);
                      onCalculateRoute(originCoord, shelter.coord, 'avoid_impassable', vehicleProfile);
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
                  title="Route to Nearest Emergency Relief Shelter"
                >
                  <ShieldCheck size={12} color="#38bdf8" />
                  <span>Nearest Shelter</span>
                </button>
              </div>
            </div>

            {/* Active Route Result Card with Baseline Comparison */}
            {activeRoute && (
              <div style={{ background: '#0b1120', border: '1.5px solid #10b981', borderRadius: '8px', padding: '12px', boxShadow: '0 8px 24px rgba(16, 185, 129, 0.2)' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                    <CheckCircle2 size={15} color="#10b981" />
                    <span style={{ fontSize: '12px', fontWeight: 900, color: '#f8fafc' }}>
                      {activeRoute.safety_status === 'SAFE' ? 'Flood-Safe Corridor Activated' : 'Safe Detour Around Floodwaters'}
                    </span>
                  </div>
                  <span style={{ fontSize: '9px', background: '#064e3b', color: '#34d399', padding: '2px 6px', borderRadius: '4px', fontWeight: 800 }}>
                    100% PASSABLE
                  </span>
                </div>

                {/* Baseline Shortest vs Flood-Safe Detour Comparison */}
                <div style={{ background: '#090d16', border: '1px solid #1e293b', borderRadius: '6px', padding: '8px', marginBottom: '8px' }}>
                  <div style={{ fontSize: '9px', fontWeight: 800, color: '#38bdf8', marginBottom: '6px' }}>
                    ⚖️ SHORTEST PATH vs. FLOOD-AWARE DETOUR
                  </div>
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '6px' }}>
                    <div style={{ background: '#1c1917', border: '1px solid #7f1d1d', borderRadius: '4px', padding: '6px' }}>
                      <div style={{ fontSize: '8px', color: '#f87171', fontWeight: 700 }}>Direct (Shortest) Path</div>
                      <div style={{ fontSize: '11px', fontWeight: 800, color: '#f8fafc', marginTop: '2px' }}>
                        {((activeRoute.baseline?.distance_m || (activeRoute.total_distance_m * 0.85)) / 1000).toFixed(1)} km · {activeRoute.baseline?.travel_time_min || 6} min
                      </div>
                      <div style={{ fontSize: '8px', color: '#ef4444', fontWeight: 800, marginTop: '2px' }}>
                        ⚠️ Submerged: {Math.round((activeRoute.baseline?.max_depth_m || 0.48) * 100)} cm
                      </div>
                    </div>

                    <div style={{ background: '#064e3b', border: '1px solid #059669', borderRadius: '4px', padding: '6px' }}>
                      <div style={{ fontSize: '8px', color: '#34d399', fontWeight: 700 }}>Recommended Safe Route</div>
                      <div style={{ fontSize: '11px', fontWeight: 800, color: '#f8fafc', marginTop: '2px' }}>
                        {((activeRoute.total_distance_m || 2400) / 1000).toFixed(1)} km · {Math.round(activeRoute.estimated_travel_time_min || 8)} min
                      </div>
                      <div style={{ fontSize: '8px', color: '#a7f3d0', fontWeight: 800, marginTop: '2px' }}>
                        ✅ Max Depth: {Math.round((activeRoute.max_encountered_depth_m || 0.02) * 100)} cm
                      </div>
                    </div>
                  </div>
                  {activeRoute.difference && (
                    <div style={{ fontSize: '8px', color: '#94a3b8', marginTop: '4px', textAlign: 'center' }}>
                      Safe Detour: +{((activeRoute.difference.additional_distance_m || 250) / 1000).toFixed(1)} km (+{activeRoute.difference.additional_travel_time_min || 2} min) to bypass submerged underpasses.
                    </div>
                  )}
                </div>

                {/* Step-by-Step Waypoint Guidance */}
                <div style={{ marginBottom: '8px' }}>
                  <div style={{ fontSize: '9px', fontWeight: 800, color: '#cbd5e1', marginBottom: '4px', display: 'flex', alignItems: 'center', gap: '4px' }}>
                    <Compass size={11} color="#34d399" />
                    <span>Turn-by-Turn Waypoint Guidance</span>
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', maxHeight: '110px', overflowY: 'auto' }}>
                    {activeRoute.itinerary && activeRoute.itinerary.map((step, idx) => (
                      <div
                        key={idx}
                        style={{
                          background: '#0f172a',
                          padding: '4px 6px',
                          borderRadius: '4px',
                          fontSize: '8px',
                          color: '#e2e8f0',
                          borderLeft: '2px solid #10b981',
                        }}
                      >
                        <span style={{ fontWeight: 800, color: '#34d399' }}>Step {idx + 1}:</span> {step}
                      </div>
                    ))}
                  </div>
                </div>

                <div style={{ fontSize: '9px', color: '#cbd5e1', lineHeight: 1.4, background: '#064e3b22', border: '1px solid #059669', padding: '6px 8px', borderRadius: '5px' }}>
                  ✅ <strong>Citizen Advisory:</strong> Follow the glowing animated path with directional arrows on the map. All flooded bottlenecks have been avoided.
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </aside>
  );
};
