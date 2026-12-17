"""City-Specific Hydrological Scenario Definitions & Hydraulic Boundaries (Phases 2 & 5).

Replaces ad-hoc / mismatched rainfall constants with physically grounded, city-specific
scenario definitions for MUMBAI, VIJAYAWADA, and DEMO:

  S1 — Dry / Baseline:
       Zero synoptic rainfall (0.0 mm) with realistic initial soil moisture, antecedent
       drainage flow, and tidal (Mumbai) or riverine (Vijayawada) boundary levels.
  S2 — Mild Rainfall:
       2-year Kothyari-Garde alternating-block monsoon shower; infiltration and normal
       1D conveyance absorb most runoff except isolated low-lying sinks.
  S3 — Severe Rainfall:
       50-year spatially distributed heavy monsoon event with high downstream tailwater
       (Arabian Sea spring high tide in Mumbai / elevated Krishna River stage in Vijayawada)
       causing localized junction surcharge and trunk overload.
  S4 — Cloudburst:
       Intense short-duration (~60 min core) localized convective storm cell moving SW->NE
       across high-density urban subcatchments combined with partial debris/silt blockage
       of inlets/culverts (50% conveyance reduction) and high downstream tailwater.

All design storms carry explicit provenance (`SYNTHETIC_DESIGN_IDF_PROVISIONAL`) and
initial/boundary assumptions so synthetic design scenarios are never represented as
observed historical forecasts.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

from services.rainfall.city_idf import synthesize_alternating_block_hyetograph
from services.scenarios.registry import M5_SCENARIOS


@dataclass(frozen=True)
class CityHydraulicEnv:
    """Physical hydrologic & hydraulic baseline parameters per city."""

    city_id: str
    city_name: str
    crs: str
    environment_type: str  # COASTAL_TIDAL | RIVERINE_BASIN | SYNTHETIC_FIXTURE
    k_sat_ms: float
    suction_psi_theta: float
    depression_storage_m: float
    base_impervious_fraction: float
    normal_drain_capacity_mmh: float
    blocked_drain_capacity_mmh: float
    baseline_tailwater_m: float
    severe_tailwater_m: float
    boundary_label: str
    terrain_source: str
    drainage_source: str
    hydraulic_network_ready: bool = False


CITY_HYDRAULIC_ENVS: dict[str, CityHydraulicEnv] = {
    "MUMBAI": CityHydraulicEnv(
        city_id="mumbai",
        city_name="Mumbai Metropolitan Region",
        crs="EPSG:32643",
        environment_type="COASTAL_TIDAL",
        k_sat_ms=2.2e-6,                # Urban clay-loam / paved pockets (~7.9 mm/h pervious avg)
        suction_psi_theta=0.04,         # Green-Ampt effective capillary suction-moisture deficit (m)
        depression_storage_m=0.003,     # 3 mm micro-depression interception
        base_impervious_fraction=0.72,  # High coastal metropolis imperviousness
        normal_drain_capacity_mmh=25.0, # ~25 mm/h nominal SWD (BRIMSTOWAD design range)
        blocked_drain_capacity_mmh=12.5,# 50% clogged/silted inlet-conduit capacity
        baseline_tailwater_m=1.25,      # Arabian Sea mean high water neaps (MSL)
        severe_tailwater_m=2.35,        # Arabian Sea spring high tide + surge (MSL)
        boundary_label="Arabian Sea Coastal Outfalls & Mahim/Mithi Tidal Backwater",
        terrain_source="Copernicus GLO-30 DEM 30m (EPSG:32643; vertical datum EGM2008)",
        drainage_source="OpenStreetMap waterways + Kothyari-Garde / BRIMSTOWAD assumed pipe attributes (HYDRAULIC_NETWORK_READY=False)",
        hydraulic_network_ready=False,
    ),
    "VIJAYAWADA": CityHydraulicEnv(
        city_id="vijayawada",
        city_name="Vijayawada Urban Area (Krishna Basin)",
        crs="EPSG:32644",
        environment_type="RIVERINE_BASIN",
        k_sat_ms=3.4e-6,                # Alluvial sandy-clay loam (~12.2 mm/h pervious)
        suction_psi_theta=0.05,
        depression_storage_m=0.0035,    # 3.5 mm surface interception
        base_impervious_fraction=0.58,  # Mixed urban + canal buffer
        normal_drain_capacity_mmh=22.0, # Local municipal drain + Ryves/Eluru/Budameru conveyance
        blocked_drain_capacity_mmh=11.0,# 50% debris/silt blockage
        baseline_tailwater_m=15.8,      # Dry/normal Prakasam Barrage downstream pool reference (m EGM2008)
        severe_tailwater_m=17.8,        # High Krishna/Budameru flood stage restricting gravity outfall
        boundary_label="Krishna River (Prakasam Barrage) & Budameru Spill Corridor Stage",
        terrain_source="Copernicus GLO-30 DEM 30m (EPSG:32644; vertical datum EGM2008)",
        drainage_source="OpenStreetMap canals/drains + assumed Manning/circular conduit geometry (HYDRAULIC_NETWORK_READY=False)",
        hydraulic_network_ready=False,
    ),
    "DEMO": CityHydraulicEnv(
        city_id="demo",
        city_name="Synthetic Calibration Fixture",
        crs="EPSG:32645",
        environment_type="SYNTHETIC_FIXTURE",
        k_sat_ms=3.0e-6,
        suction_psi_theta=0.035,
        depression_storage_m=0.002,
        base_impervious_fraction=0.65,
        normal_drain_capacity_mmh=25.0,
        blocked_drain_capacity_mmh=8.75,
        baseline_tailwater_m=0.0,
        severe_tailwater_m=0.0,
        boundary_label="Open Synthetic Boundary + M3 4-Junction Closed Pipe Fixture",
        terrain_source="Synthetic 134x134 @ 30m Bowl/Corridor DEM Fixture (EPSG:32645)",
        drainage_source="M3 Synthetic EPA-SWMM 5.2 Fixture (data/demo/drainage_synthetic_m4*.inp)",
        hydraulic_network_ready=False,
    ),
}


@dataclass(frozen=True)
class CityScenarioSpec:
    """Scientifically structured scenario configuration with full provenance."""

    scenario_id: str
    city: str
    category: str             # DRY_BASELINE | MILD | SEVERE | CLOUDBURST
    name: str
    title: str
    background_context: str
    starting_conditions: dict[str, Any]
    problem_situation: str
    constraints_and_assumptions: tuple[str, ...]
    expected_outcome: str
    explanation: str
    return_period_years: float | None
    total_depth_mm: float
    duration_minutes: int
    interval_minutes: int
    hyetograph_mm_per_h: tuple[float, ...]
    spatial_pattern: str      # dry | uniform | synoptic_broad | cloudburst_moving_cell
    cell_center_start: tuple[float, float] | None  # fractional (fx, fy)
    cell_center_end: tuple[float, float] | None
    cell_sigma_frac: float
    drainage_condition: str   # NORMAL | BLOCKED
    blockage_fraction: float
    tailwater_level_m: float
    initial_soil_saturation: float
    rainfall_source: str
    rainfall_status: str      # DOCUMENTED_BASELINE | SYNTHETIC_DESIGN_IDF_PROVISIONAL | PROVISIONAL_FIXTURE
    provenance_class: str     # SYNTHETIC (never VALIDATED without field gauge calibration)

    def to_dict(self) -> dict[str, Any]:
        peak_rate = max(self.hyetograph_mm_per_h) if self.hyetograph_mm_per_h else 0.0
        return {
            "scenario_id": self.scenario_id,
            "city": self.city,
            "category": self.category,
            "name": self.name,
            "title": self.title,
            "background_context": self.background_context,
            "starting_conditions": self.starting_conditions,
            "problem_situation": self.problem_situation,
            "constraints_and_assumptions": list(self.constraints_and_assumptions),
            "expected_outcome": self.expected_outcome,
            "explanation": self.explanation,
            "return_period_years": self.return_period_years,
            "total_depth_mm": round(self.total_depth_mm, 3),
            "peak_intensity_mm_per_h": round(peak_rate, 2),
            "duration_minutes": self.duration_minutes,
            "interval_minutes": self.interval_minutes,
            "hyetograph_mm_per_h": list(self.hyetograph_mm_per_h),
            "spatial_pattern": self.spatial_pattern,
            "cell_center_start": list(self.cell_center_start) if self.cell_center_start else None,
            "cell_center_end": list(self.cell_center_end) if self.cell_center_end else None,
            "cell_sigma_frac": self.cell_sigma_frac,
            "drainage_condition": self.drainage_condition,
            "blockage_fraction": self.blockage_fraction,
            "tailwater_level_m": self.tailwater_level_m,
            "initial_soil_saturation": self.initial_soil_saturation,
            "rainfall_source": self.rainfall_source,
            "rainfall_status": self.rainfall_status,
            "provenance_class": self.provenance_class,
        }


def _build_monsoon_wave_hyetograph(
    total_depth_mm: float,
    duration_minutes: int = 180,
    interval_minutes: int = 15,
    shape: str = "moderate",
) -> tuple[float, ...]:
    """Smooth, realistic immediate-onset monsoon storm hydrograph with peak around 45-90 min and recession."""
    if total_depth_mm <= 0.0:
        return (0.0,) * (duration_minutes // interval_minutes)
    n_steps = duration_minutes // interval_minutes
    if shape == "severe" and n_steps == 12:
        # Early-onset sustained severe storm (peaks t=45..90m then recedes smoothly so floods build & drain naturally)
        weights = [0.065, 0.115, 0.165, 0.195, 0.155, 0.110, 0.075, 0.045, 0.030, 0.020, 0.015, 0.010]
    elif n_steps == 12:
        # Immediate moderate shower (visible street/low-pocket ponding from t=30m onward)
        weights = [0.060, 0.110, 0.155, 0.185, 0.165, 0.120, 0.080, 0.050, 0.030, 0.020, 0.015, 0.010]
    else:
        weights = [1.0 / n_steps] * n_steps
    w_sum = sum(weights)
    dt_h = interval_minutes / 60.0
    rates = [round((total_depth_mm * (w / w_sum)) / dt_h, 2) for w in weights]
    peak_idx = int(max(range(len(rates)), key=lambda i: rates[i]))
    res = total_depth_mm - sum(r * dt_h for r in rates)
    rates[peak_idx] = round(max(0.0, rates[peak_idx] + res / dt_h), 2)
    return tuple(rates)


def _build_cloudburst_hyetograph(total_depth_mm: float, duration_minutes: int = 180, interval_minutes: int = 15) -> tuple[float, ...]:
    """Concentrated short-duration convective cloudburst profile (~60-min intense core within 180 min)."""
    n_steps = duration_minutes // interval_minutes
    # Asymmetric convective burst peaking intensely between t=45..105 min with light pre/post drizzle tail
    weights = [0.015, 0.030, 0.065, 0.140, 0.290, 0.220, 0.110, 0.055, 0.035, 0.020, 0.012, 0.008]
    if len(weights) != n_steps:
        weights = [1.0 / n_steps] * n_steps
    w_sum = sum(weights)
    dt_h = interval_minutes / 60.0
    rates = [round((total_depth_mm * (w / w_sum)) / dt_h, 2) for w in weights]
    peak_idx = int(max(range(len(rates)), key=lambda i: rates[i]))
    res = total_depth_mm - sum(r * dt_h for r in rates)
    rates[peak_idx] = round(max(0.0, rates[peak_idx] + res / dt_h), 2)
    return tuple(rates)


def get_city_scenarios(city_name: str) -> dict[str, CityScenarioSpec]:
    """Return scientifically configured S1..S4 scenario specs for MUMBAI, VIJAYAWADA, or DEMO."""
    city = city_name.upper()
    env = CITY_HYDRAULIC_ENVS.get(city, CITY_HYDRAULIC_ENVS["MUMBAI"])

    if city == "DEMO":
        out: dict[str, CityScenarioSpec] = {}
        descs = {
            "S1": (
                "DRY_BASELINE",
                "S1 — Baseline Light/Normal Design Storm (Synthetic Fixture)",
                "Baseline M4/M5 calibration scenario on the synthetic 134x134 EPSG:32645 corridor-and-bowl DEM (20 mm total / 3 h).",
                "Low-intensity design storm tests soil infiltration absorption and free gravity conveyance in the clean M3 pipe network.",
                "Minimal shallow ponding confined strictly to the central synthetic topographic bowl; trunk conduits stay free-flowing without surcharge.",
                "Rainfall rate (~3.5-20 mm/h) stays near or below combined Horton infiltration + 0.30 m clean conduit capacity.",
            ),
            "S2": (
                "MILD",
                "S2 — Heavy Design Storm (Synthetic Fixture)",
                "Moderate-heavy design storm (45 mm total / 3 h) on synthetic 134x134 terrain with unblocked M3 stormwater conduits.",
                "Evaluates overland street corridor runoff concentration as Horton infiltration capacity saturates near storm peak.",
                "Progressive ponding along the synthetic low corridor and detention basin with minor controlled manhole head rise.",
                "Peak alternating-block intensity exceeds transient infiltration capacity while clean outfalls drain down the basin gradient.",
            ),
            "S3": (
                "SEVERE",
                "S3 — Extreme Design Storm, Clean Drainage Control (Synthetic Fixture)",
                "Paired control scenario (90 mm total / 3 h) with full 0.30 m unobstructed C1 conduit capacity.",
                "Tests full stormwater conveyance under extreme convective burst without structural blockage.",
                "Significant inundation across corridor and bowl due to intensity exceedance, lower peak flood depth/duration than S4.",
                "Clean pipe C1 conveys peak discharge smoothly to outfall O1, limiting prolonged manhole surcharge.",
            ),
            "S4": (
                "CLOUDBURST",
                "S4 — Extreme Storm + Conduits C1 Blocked (Paired Impact Fixture)",
                "Identical 90 mm forcing to S3 paired with severe structural blockage in main trunk conduit C1 (diameter D reduced 0.30 m -> 0.12 m).",
                "Isolates urban flood amplification solely attributable to clogged/constricted trunk drainage.",
                "Strictly higher peak junction head, sustained manhole D2S overflow, greater flooded area, and longer recession vs S3.",
                "Reduced hydraulic radius & cross-sectional area trigger upstream surcharging and backwater spill into the 2D corridor.",
            ),
        }
        for sid, rec in M5_SCENARIOS.items():
            cat, title, bg, prob, exp_out, expl = descs[sid]
            prof = rec.rainfall_profile
            out[sid] = CityScenarioSpec(
                scenario_id=sid,
                city="DEMO",
                category=cat,
                name=rec.display_name,
                title=title,
                background_context=bg,
                starting_conditions={
                    "initial_surface_water": "Dry (0.0 m) across synthetic 134x134 DEM",
                    "initial_soil_moisture": "Horton f0=25.0 mm/h -> fmin=5.0 mm/h",
                    "drainage_network": rec.drainage_condition.condition_id,
                    "boundary_condition": env.boundary_label,
                },
                problem_situation=prob,
                constraints_and_assumptions=(
                    "30 m synthetic DEM fixture (EPSG:32645); not real urban survey geometry.",
                    "Provisional D-016 / fixture rainfall profiles (NOT approved for operations).",
                    f"Drainage pipe geometry uses synthetic 4-junction M3 network ({rec.drainage_condition.condition_id}).",
                ),
                expected_outcome=exp_out,
                explanation=expl,
                return_period_years=None,
                total_depth_mm=float(prof.total_depth_mm),
                duration_minutes=180,
                interval_minutes=int(prof.temporal_resolution_minutes),
                hyetograph_mm_per_h=tuple(float(v) for v in prof.intensities_mmh),
                spatial_pattern=rec.spatial_pattern,
                cell_center_start=None,
                cell_center_end=None,
                cell_sigma_frac=0.28,
                drainage_condition=rec.drainage_condition.condition_id,
                blockage_fraction=0.60 if "BLOCKED" in rec.drainage_condition.condition_id else 0.0,
                tailwater_level_m=0.0,
                initial_soil_saturation=0.35,
                rainfall_source=f"M5 Synthetic Fixture Profile ({prof.profile_id})",
                rainfall_status="PROVISIONAL_FIXTURE",
                provenance_class="SYNTHETIC",
            )
        return out

    if city == "MUMBAI":
        s2_hyeto = _build_monsoon_wave_hyetograph(48.0, 180, 15, "moderate")
        s3_hyeto = _build_monsoon_wave_hyetograph(96.0, 180, 15, "severe")
        s4_hyeto = _build_cloudburst_hyetograph(140.0, 180, 15)
        return {
            "S1": CityScenarioSpec(
                scenario_id="S1",
                city="MUMBAI",
                category="DRY_BASELINE",
                name="S1 — Dry / Baseline (Coastal Tide Equilibrium)",
                title="S1 — Dry Weather & Coastal Tidal Equilibrium Baseline (Mumbai)",
                background_context=(
                    "Non-rainy dry-weather hydraulic state across the 825x1486 @ 30 m Copernicus GLO-30 Mumbai DEM (EPSG:32643). "
                    "Establishes baseline water surface across coastal creeks, Mithi estuary, and below-tide depressional margins."
                ),
                starting_conditions={
                    "rainfall_total_mm": 0.0,
                    "initial_soil_saturation": 0.25,
                    "arabian_sea_tide_m_msl": env.baseline_tailwater_m,
                    "drainage_state": f"NORMAL ({env.normal_drain_capacity_mmh} mm/h nominal)",
                },
                problem_situation=(
                    "Verifies zero spurious upland runoff during dry weather while preserving realistic tidal-margin equilibrium "
                    "and keeping open Arabian Sea pixels (DEM <= 0.0 m) masked from urban street inundation counts."
                ),
                constraints_and_assumptions=(
                    "SYNTHETIC baseline: assumes 0.0 mm rainfall; excludes non-monsoon local industrial/sewage baseflows.",
                    "OSM waterway geometry lacks surveyed invert depths (HYDRAULIC_NETWORK_READY=False).",
                    "30 m DEM vertical accuracy (±2-4 m in built-up wards) limits curb-scale ponding fidelity.",
                ),
                expected_outcome="0.0 mm rainfall produces zero overland flash flooding on elevated roads; negligible minor coastal tailwater equilibrium only.",
                explanation="With P = 0.0 mm, mass conservation dictates upland depth remains 0.0 m and road network remains clear.",
                return_period_years=1.0,
                total_depth_mm=0.0,
                duration_minutes=180,
                interval_minutes=15,
                hyetograph_mm_per_h=(0.0,) * 12,
                spatial_pattern="dry",
                cell_center_start=None,
                cell_center_end=None,
                cell_sigma_frac=0.30,
                drainage_condition="NORMAL",
                blockage_fraction=0.0,
                tailwater_level_m=env.baseline_tailwater_m,
                initial_soil_saturation=0.25,
                rainfall_source="Documented Zero-Precipitation Dry Baseline",
                rainfall_status="DOCUMENTED_BASELINE",
                provenance_class="SYNTHETIC",
            ),
            "S2": CityScenarioSpec(
                scenario_id="S2",
                city="MUMBAI",
                category="MILD",
                name="S2 — Mild Monsoon Shower (Moderate Storm, 48 mm / 3h)",
                title="S2 — Mild Monsoon Rainfall under Normal Coastal Drainage (Mumbai)",
                background_context=(
                    "Moderate 3-hour monsoon shower (48.0 mm total, peak ~35.5 mm/h) across Mumbai under mid-tide (1.45 m MSL) and normal drains."
                ),
                starting_conditions={
                    "rainfall_total_mm": 48.0,
                    "initial_soil_saturation": 0.45,
                    "arabian_sea_tide_m_msl": 1.45,
                    "drainage_state": f"NORMAL ({env.normal_drain_capacity_mmh} mm/h nominal)",
                },
                problem_situation=(
                    "Assesses routine monsoon showers where peak ~35.5 mm/h exceeds 25 mm/h inlet capacity during middle intervals, "
                    "causing localized street ponding (10-40 cm) in chronic low spots while main arterials remain navigable."
                ),
                constraints_and_assumptions=(
                    "SYNTHETIC_DESIGN_IDF_PROVISIONAL: not a historical IMD gauge trace.",
                    "Uniform catchment imperviousness prior (72%) modulated by DEM slope; no building footprints resolved at 30 m.",
                ),
                expected_outcome="Localized street/subway ponding peaking mid-storm and draining steadily; >96% road corridors remain passable.",
                explanation="Green-Ampt infiltration + 25 mm/h drainage absorb light onset/decay while middle peak briefly ponds low sinks.",
                return_period_years=2.0,
                total_depth_mm=48.0,
                duration_minutes=180,
                interval_minutes=15,
                hyetograph_mm_per_h=s2_hyeto,
                spatial_pattern="uniform",
                cell_center_start=None,
                cell_center_end=None,
                cell_sigma_frac=0.45,
                drainage_condition="NORMAL",
                blockage_fraction=0.0,
                tailwater_level_m=1.45,
                initial_soil_saturation=0.45,
                rainfall_source="Synthetic 2-Yr Moderate Monsoon Hyetograph (48 mm / 3h, Mumbai)",
                rainfall_status="SYNTHETIC_DESIGN_IDF_PROVISIONAL",
                provenance_class="SYNTHETIC",
            ),
            "S3": CityScenarioSpec(
                scenario_id="S3",
                city="MUMBAI",
                category="SEVERE",
                name="S3 — Severe Monsoon Storm + High Tide (96 mm / 3h)",
                title="S3 — Severe Catch-Wide Monsoon + 2.35m Spring High Tide Outfall Impedance (Mumbai)",
                background_context=(
                    "Severe 3-hour heavy monsoon event (96.0 mm) coinciding with a 2.35 m MSL Arabian Sea spring high tide, "
                    "impeding gravity flap-gate discharge from low-lying Island City and Mithi River outfalls."
                ),
                starting_conditions={
                    "rainfall_total_mm": 96.0,
                    "initial_soil_saturation": 0.65,
                    "arabian_sea_tide_m_msl": env.severe_tailwater_m,
                    "drainage_state": f"NORMAL_TIDALLY_IMPEDED ({env.normal_drain_capacity_mmh} mm/h reduced by tailwater)",
                },
                problem_situation=(
                    "Simulates trunk drainage exceedance caused by compound heavy rainfall and coastal high-tide tailwater backpressure "
                    "in low-elevation wards (Dadar/Hindmata, Sion, Kurla) with safe bypass corridors along elevated arterials."
                ),
                constraints_and_assumptions=(
                    "SYNTHETIC_DESIGN_IDF_PROVISIONAL + assumed 2.35 m static spring high tide stage during 3-hr window.",
                    "Emergency pumping stations partially relieve deep flooded pockets above 0.25 m surcharge.",
                ),
                expected_outcome="Broad moderate-to-deep flooding across low-lying coastal basins (< 3 m MSL); hilly Sanjay Gandhi NP / elevated flyovers stay clear.",
                explanation="Sustained heavy monsoon bands (~75 mm/h peak) exceed 25 mm/h drainage capacity, compounded by reduced hydraulic gradient to 2.35 m sea level.",
                return_period_years=50.0,
                total_depth_mm=96.0,
                duration_minutes=180,
                interval_minutes=15,
                hyetograph_mm_per_h=s3_hyeto,
                spatial_pattern="synoptic_broad",
                cell_center_start=(0.45, 0.55),
                cell_center_end=(0.55, 0.45),
                cell_sigma_frac=0.55,
                drainage_condition="NORMAL",
                blockage_fraction=0.0,
                tailwater_level_m=env.severe_tailwater_m,
                initial_soil_saturation=0.65,
                rainfall_source="Synthetic 50-Yr Synoptic Heavy Monsoon Hyetograph (96 mm / 3h, Mumbai)",
                rainfall_status="SYNTHETIC_DESIGN_IDF_PROVISIONAL",
                provenance_class="SYNTHETIC",
            ),
            "S4": CityScenarioSpec(
                scenario_id="S4",
                city="MUMBAI",
                category="CLOUDBURST",
                name="S4 — Localized Convective Cloudburst + 50% Blocked Drains (140 mm Core)",
                title="S4 — Localized SW->NE Cloudburst Cell & 50% Drain Blockage under High Tide (Mumbai)",
                background_context=(
                    "Short-duration intense convective storm cell (140 mm core equivalent) translating SW->NE over South-Central Mumbai / Mithi corridor "
                    "(sigma ~ 4.2 km) combined with 50% debris blockage of stormwater inlets/culverts and 2.35 m spring high tide."
                ),
                starting_conditions={
                    "rainfall_total_mm": 140.0,
                    "initial_soil_saturation": 0.72,
                    "arabian_sea_tide_m_msl": env.severe_tailwater_m,
                    "drainage_state": f"BLOCKED ({env.blocked_drain_capacity_mmh} mm/h — 50% inlet/conduit blockage)",
                },
                problem_situation=(
                    "Captures rapid flash-flood accumulation along the moving storm footprint where clogged inlets halve conveyance capacity, "
                    "producing severe localized depths & velocity hazards without falsely flooding unhit outer hills."
                ),
                constraints_and_assumptions=(
                    "SYNTHETIC convective cloudburst trajectory (moving Gaussian cell + 50% capacity reduction); NOT a deterministic radar replay.",
                    "Localized surcharge capped strictly by watershed volume conservation in 2D SWE + 1D capacity model.",
                ),
                expected_outcome="Sharp localized flash flooding & corridor closures concentrated under the convective cell track and low-lying blocked basins.",
                explanation="Concentrated intense core (>160 mm/h peak) overwhelms halved 12.5 mm/h drainage, driving localized Saint-Venant flow down DEM valleys.",
                return_period_years=50.0,
                total_depth_mm=140.0,
                duration_minutes=180,
                interval_minutes=15,
                hyetograph_mm_per_h=s4_hyeto,
                spatial_pattern="cloudburst_moving_cell",
                cell_center_start=(0.35, 0.72),
                cell_center_end=(0.62, 0.36),
                cell_sigma_frac=0.22,
                drainage_condition="BLOCKED",
                blockage_fraction=0.50,
                tailwater_level_m=env.severe_tailwater_m,
                initial_soil_saturation=0.72,
                rainfall_source="Kothyari-Garde T=50 yr / Short-Duration Convective Cloudburst Core (Mumbai)",
                rainfall_status="SYNTHETIC_DESIGN_IDF_PROVISIONAL",
                provenance_class="SYNTHETIC",
            ),
        }

    # VIJAYAWADA
    s2_hyeto = _build_monsoon_wave_hyetograph(42.0, 180, 15, "moderate")
    s3_hyeto = _build_monsoon_wave_hyetograph(82.0, 180, 15, "severe")
    s4_hyeto = _build_cloudburst_hyetograph(110.0, 180, 15)
    return {
        "S1": CityScenarioSpec(
            scenario_id="S1",
            city="VIJAYAWADA",
            category="DRY_BASELINE",
            name="S1 — Dry / Baseline (Krishna River Low-Flow State)",
            title="S1 — Dry Weather & Normal Prakasam Barrage Stage Baseline (Vijayawada)",
            background_context=(
                "Dry-weather baseline across the 606x481 @ 30 m Copernicus GLO-30 Vijayawada DEM (EPSG:32644). "
                "Elevation ranges 5.5 m (Krishna River channel) to 258.1 m (Indrakeeladri / Kondapalli hills); urban plain ~16-22 m."
            ),
            starting_conditions={
                "rainfall_total_mm": 0.0,
                "initial_soil_saturation": 0.25,
                "krishna_river_stage_m": env.baseline_tailwater_m,
                "drainage_state": f"NORMAL ({env.normal_drain_capacity_mmh} mm/h via Budameru & canals)",
            },
            problem_situation="Verifies zero urban road inundation under dry weather when Krishna/Budameru levels sit safely below levee embankments.",
            constraints_and_assumptions=(
                "SYNTHETIC baseline with 0.0 mm rainfall and GloFAS ~6.0 m³/s low-flow river discharge.",
                "Canal sluice gate schedules (Ryves/Eluru) are approximated dynamically by downstream stage head.",
            ),
            expected_outcome="All urban roads remain DRY and PASSABLE; zero spurious flash flood generation.",
            explanation="Zero rainfall and river stage (15.8 m) below urban bank elevations prevent overland spill.",
            return_period_years=1.0,
            total_depth_mm=0.0,
            duration_minutes=180,
            interval_minutes=15,
            hyetograph_mm_per_h=(0.0,) * 12,
            spatial_pattern="dry",
            cell_center_start=None,
            cell_center_end=None,
            cell_sigma_frac=0.30,
            drainage_condition="NORMAL",
            blockage_fraction=0.0,
            tailwater_level_m=env.baseline_tailwater_m,
            initial_soil_saturation=0.25,
            rainfall_source="Documented Zero-Precipitation Dry Baseline",
            rainfall_status="DOCUMENTED_BASELINE",
            provenance_class="SYNTHETIC",
        ),
        "S2": CityScenarioSpec(
            scenario_id="S2",
            city="VIJAYAWADA",
            category="MILD",
            name="S2 — Mild Monsoon Shower (Moderate Storm, 42 mm / 3h)",
            title="S2 — Mild Monsoon Rainfall under Normal Budameru/Canal Conveyance (Vijayawada)",
            background_context=(
                "Moderate 3-hour monsoon shower (42.0 mm total, peak ~31.1 mm/h) across Vijayawada urban wards under normal canal levels."
            ),
            starting_conditions={
                "rainfall_total_mm": 42.0,
                "initial_soil_saturation": 0.40,
                "krishna_river_stage_m": 16.0,
                "drainage_state": f"NORMAL ({env.normal_drain_capacity_mmh} mm/h)",
            },
            problem_situation="Evaluates alluvial infiltration + local canal drainage capacity under routine moderate monsoon showers.",
            constraints_and_assumptions=(
                "SYNTHETIC_DESIGN_IDF_PROVISIONAL: not an observed IMD Machilipatnam/Vijayawada rain-gauge record.",
                "OSM canal/drain dimensions are estimated from waterway tags without municipality invert surveys.",
            ),
            expected_outcome="Runoff is largely infiltrated or conveyed to canals; chronic underpasses/low pockets see localized shallow ponding (< 0.35 m).",
            explanation="Peak ~31.1 mm/h mildly exceeds 22 mm/h conveyance mid-storm, creating realistic minor caution ponding in sinks before draining.",
            return_period_years=2.0,
            total_depth_mm=42.0,
            duration_minutes=180,
            interval_minutes=15,
            hyetograph_mm_per_h=s2_hyeto,
            spatial_pattern="uniform",
            cell_center_start=None,
            cell_center_end=None,
            cell_sigma_frac=0.45,
            drainage_condition="NORMAL",
            blockage_fraction=0.0,
            tailwater_level_m=16.0,
            initial_soil_saturation=0.40,
            rainfall_source="Synthetic 2-Yr Moderate Monsoon Hyetograph (42 mm / 3h, Vijayawada)",
            rainfall_status="SYNTHETIC_DESIGN_IDF_PROVISIONAL",
            provenance_class="SYNTHETIC",
        ),
        "S3": CityScenarioSpec(
            scenario_id="S3",
            city="VIJAYAWADA",
            category="SEVERE",
            name="S3 — Severe Rainfall + Elevated Krishna Stage (82 mm / 3h)",
            title="S3 — Severe Basin-Wide Storm & High Krishna/Budameru Outfall Tailwater (Vijayawada)",
            background_context=(
                "Severe 3-hour heavy storm (82.0 mm) over Vijayawada coinciding with elevated Krishna River / Budameru tailwater (17.8 m EGM2008) "
                "reducing gravity outfall head along low-lying Ajit Singh Nagar and canal zones."
            ),
            starting_conditions={
                "rainfall_total_mm": 82.0,
                "initial_soil_saturation": 0.65,
                "krishna_river_stage_m": env.severe_tailwater_m,
                "drainage_state": f"NORMAL_BACKWATER_IMPEDED ({env.normal_drain_capacity_mmh} mm/h reduced near high river stage)",
            },
            problem_situation="Tests distributed catchment flood routing where elevated river stage slows tailwater evacuation from low northern/eastern wards.",
            constraints_and_assumptions=(
                "SYNTHETIC_DESIGN_IDF_PROVISIONAL + assumed 17.8 m flood-stage tailwater condition.",
                "Indrakeeladri hill slopes shed water rapidly downward into low flat urban plains.",
            ),
            expected_outcome="Substantial overland accumulation in flat topographic depressions below ~18.5 m and along hill toes; hill ridges stay dry.",
            explanation="Peak intensities (~64 mm/h) overwhelm soil infiltration and gravity drainage slowed by elevated Budameru/Krishna tailwater.",
            return_period_years=50.0,
            total_depth_mm=82.0,
            duration_minutes=180,
            interval_minutes=15,
            hyetograph_mm_per_h=s3_hyeto,
            spatial_pattern="synoptic_broad",
            cell_center_start=(0.45, 0.45),
            cell_center_end=(0.60, 0.50),
            cell_sigma_frac=0.55,
            drainage_condition="NORMAL",
            blockage_fraction=0.0,
            tailwater_level_m=env.severe_tailwater_m,
            initial_soil_saturation=0.65,
            rainfall_source="Synthetic 50-Yr Synoptic Heavy Monsoon Hyetograph (82 mm / 3h, Vijayawada)",
            rainfall_status="SYNTHETIC_DESIGN_IDF_PROVISIONAL",
            provenance_class="SYNTHETIC",
        ),
        "S4": CityScenarioSpec(
            scenario_id="S4",
            city="VIJAYAWADA",
            category="CLOUDBURST",
            name="S4 — Localized Cloudburst + 50% Blocked Canals (110 mm Core)",
            title="S4 — Localized Convective Cloudburst over Budameru/Urban Bowl + 50% Drain Blockage (Vijayawada)",
            background_context=(
                "Intense convective cloudburst cell (110.0 mm peak core) translating across central-north Vijayawada and Budameru corridor "
                "paired with 50% municipal drain/culvert blockage and 17.8 m river stage."
            ),
            starting_conditions={
                "rainfall_total_mm": 110.0,
                "initial_soil_saturation": 0.70,
                "krishna_river_stage_m": env.severe_tailwater_m,
                "drainage_state": f"BLOCKED ({env.blocked_drain_capacity_mmh} mm/h — 50% blocked inlets/canals)",
            },
            problem_situation="Models severe localized flash inundation & cascading arterial closures along NH-16 / Budameru corridors under choked conveyance.",
            constraints_and_assumptions=(
                "SYNTHETIC convective cloudburst track + 50% assumed conveyance obstruction; requires gauge validation.",
                "Mass conservation enforced across every 2D finite-volume cell without artificial elevation multipliers.",
            ),
            expected_outcome="Intense localized flood depths and higher D*V velocity hazards along the storm cell track and blocked low basins vs unhit sectors.",
            explanation="Short-duration high intensity exceeds halved 11 mm/h blocked conveyance, ponding rapidly in alluvial plains.",
            return_period_years=50.0,
            total_depth_mm=110.0,
            duration_minutes=180,
            interval_minutes=15,
            hyetograph_mm_per_h=s4_hyeto,
            spatial_pattern="cloudburst_moving_cell",
            cell_center_start=(0.32, 0.58),
            cell_center_end=(0.68, 0.38),
            cell_sigma_frac=0.24,
            drainage_condition="BLOCKED",
            blockage_fraction=0.50,
            tailwater_level_m=env.severe_tailwater_m,
            initial_soil_saturation=0.70,
            rainfall_source="Kothyari-Garde T=50 yr / Short-Duration Convective Cloudburst Core (Vijayawada)",
            rainfall_status="SYNTHETIC_DESIGN_IDF_PROVISIONAL",
            provenance_class="SYNTHETIC",
        ),
    }


def resolve_scenario_id(sid: str) -> str:
    """Normalize aliases like 'S4_Blocked' -> 'S4'."""
    s = sid.strip().upper()
    if s in ("S4_BLOCKED", "S4-BLOCKED"):
        return "S4"
    return s
