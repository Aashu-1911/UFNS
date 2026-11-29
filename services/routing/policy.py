"""B13 — Vehicle passability policy (B13-DEMO-V1, PROVISIONAL DEMONSTRATION).

Vehicle/road passability thresholds are UNRESOLVED (IMPLEMENTATION_SPEC §4
B13, DECISIONS D-012/D-013). No expert-approved or operational threshold is
claimed anywhere in UFNS.

This module defines a single, centralized, configurable, versioned and
fingerprinted PROVISIONAL DEMONSTRATION POLICY. Thresholds are kept here —
never scattered through the code — so that a future human-approved policy can
replace B13-DEMO-V1 in one place without touching sampling, impact, routing or
UI code.

Severity bands reuse the demo bands already recorded in D-013 (0.05 / 0.15 /
0.30 m) and add a 0.50 m demonstration "impassable" cutoff. These are
demonstration severity bands, NOT safety standards.
"""

from __future__ import annotations

import hashlib
import json
from dataclasses import dataclass
from typing import Any

# ---------------------------------------------------------------------------
# Centralized, versioned policy constants
# ---------------------------------------------------------------------------

POLICY_ID = "B13-DEMO-V1"
POLICY_STATUS = "PROVISIONAL_DEMONSTRATION"  # NOT expert-approved
POLICY_VERSION = 1

# Impact classification thresholds (metres of simulated water depth).
#   DRY:          depth <= dry_m
#   LOW_IMPACT:   dry_m   < depth <= low_m
#   CAUTION:      low_m   < depth <= caution_m
#   HIGH_IMPACT:  caution_m < depth <= impassable_m
#   IMPASSABLE:   impassable_m < depth
THRESHOLDS: dict[str, float] = {
    "dry_m": 0.05,
    "low_m": 0.15,
    "caution_m": 0.30,
    "impassable_m": 0.50,
}

# A road cell is "impacted" (counted toward impacted_fraction / impacted length)
# when its simulated depth exceeds this value. Matches the M5 extent threshold
# (0.05 m) so road impact and flood extent use a consistent notion of "wet".
IMPACTED_DEPTH_THRESHOLD_M: float = 0.05

# Routing speed factors per impact class. A factor < 1.0 penalises travel on a
# flooded road by reducing its effective speed (documented, configurable — not
# an arbitrary hidden weight). IMPASSABLE roads are excluded from the graph.
SPEED_FACTORS: dict[str, float] = {
    "DRY": 1.0,
    "LOW_IMPACT": 0.7,
    "CAUTION": 0.5,
    "HIGH_IMPACT": 0.3,
    # IMPASSABLE: excluded (no speed factor)
}

# Road classes -> baseline free-flow speed (km/h). SYNTHETIC / ASSUMED.
BASELINE_SPEED_KMH: dict[str, float] = {
    "primary": 50.0,
    "secondary": 40.0,
    "local": 30.0,
}

# Ordered classification ladder (index order == severity order).
CLASS_ORDER = ("DRY", "LOW_IMPACT", "CAUTION", "HIGH_IMPACT", "IMPASSABLE")


from types import MappingProxyType

@dataclass(frozen=True)
class PassabilityPolicy:
    """The active passability policy (frozen, versioned, fingerprinted)."""

    policy_id: str
    status: str
    version: int
    thresholds: MappingProxyType[str, float]
    impacted_depth_threshold_m: float
    speed_factors: MappingProxyType[str, float]
    baseline_speed_kmh: MappingProxyType[str, float]
    disclaimer: str
    fingerprint: str

    def __init__(self, policy_id: str, status: str, version: int, thresholds: dict[str, float], impacted_depth_threshold_m: float, speed_factors: dict[str, float], baseline_speed_kmh: dict[str, float], disclaimer: str):
        object.__setattr__(self, "policy_id", policy_id)
        object.__setattr__(self, "status", status)
        object.__setattr__(self, "version", version)
        
        sealed_thresholds = MappingProxyType(dict(thresholds))
        object.__setattr__(self, "thresholds", sealed_thresholds)
        
        object.__setattr__(self, "impacted_depth_threshold_m", impacted_depth_threshold_m)
        
        sealed_speed = MappingProxyType(dict(speed_factors))
        object.__setattr__(self, "speed_factors", sealed_speed)
        
        sealed_base = MappingProxyType(dict(baseline_speed_kmh))
        object.__setattr__(self, "baseline_speed_kmh", sealed_base)
        
        object.__setattr__(self, "disclaimer", disclaimer)
        
        payload = {
            "policy_id": policy_id,
            "status": status,
            "version": version,
            "thresholds": dict(sealed_thresholds),
            "impacted_depth_threshold_m": impacted_depth_threshold_m,
            "speed_factors": dict(sealed_speed),
            "baseline_speed_kmh": dict(sealed_base),
            "class_order": CLASS_ORDER,
        }
        canon = json.dumps(payload, sort_keys=True, separators=(",", ":"))
        fp = hashlib.sha256(canon.encode("utf-8")).hexdigest()
        object.__setattr__(self, "fingerprint", fp)

    def to_dict(self) -> dict[str, Any]:
        return {
            "policy_id": self.policy_id,
            "status": self.status,
            "version": self.version,
            "thresholds": dict(self.thresholds),
            "impacted_depth_threshold_m": self.impacted_depth_threshold_m,
            "speed_factors": dict(self.speed_factors),
            "baseline_speed_kmh": dict(self.baseline_speed_kmh),
            "disclaimer": self.disclaimer,
            "fingerprint": self.fingerprint,
            "approved": False,
        }


DISCLAIMER = (
    "Vehicle passability: PROVISIONAL DEMONSTRATION POLICY. "
    "Not an operational safety recommendation. Thresholds are demonstration "
    "severity bands, not expert-approved or universal public-safety limits."
)

POLICY = PassabilityPolicy(
    policy_id=POLICY_ID,
    status=POLICY_STATUS,
    version=POLICY_VERSION,
    thresholds=THRESHOLDS,
    impacted_depth_threshold_m=IMPACTED_DEPTH_THRESHOLD_M,
    speed_factors=SPEED_FACTORS,
    baseline_speed_kmh=BASELINE_SPEED_KMH,
    disclaimer=DISCLAIMER,
)


def classify(max_depth_m: float, policy: PassabilityPolicy = POLICY) -> str:
    """Map a road's maximum sampled depth (m) to an impact class."""
    t = policy.thresholds
    if max_depth_m <= t["dry_m"]:
        return "DRY"
    if max_depth_m <= t["low_m"]:
        return "LOW_IMPACT"
    if max_depth_m <= t["caution_m"]:
        return "CAUTION"
    if max_depth_m <= t["impassable_m"]:
        return "HIGH_IMPACT"
    return "IMPASSABLE"


def passability(classification: str) -> str:
    """PASSABLE for every class except IMPASSABLE."""
    return "IMPASSABLE" if classification == "IMPASSABLE" else "PASSABLE"


def speed_factor(classification: str, policy: PassabilityPolicy = POLICY) -> float:
    """Routing speed factor for an impact class (IMPASSABLE has none)."""
    if classification == "IMPASSABLE":
        raise ValueError("IMPASSABLE roads are excluded; no speed factor exists")
    return policy.speed_factors[classification]


# ---------------------------------------------------------------------------
# Configurable Vehicle / Pedestrian Hydrodynamic Stability Thresholds (Phase 6)
# References: Cox et al. (2010) ARR Project 10 Pedestrian Stability;
# Smith et al. (2014) / Martinez-Gomariz et al. (2018) Small Passenger Vehicle Stability.
# Limitations: Derived from laboratory flume stability limits on level smooth tarmac;
# unverified for uneven urban potholes, open manholes, or debris-laden flows.
# ---------------------------------------------------------------------------

VEHICLE_HAZARD_PROFILES: dict[str, dict[str, Any]] = {
    "PEDESTRIAN": {
        "caution_depth_m": 0.10,
        "max_depth_m": 0.25,
        "max_dv_m2s": 0.35,
        "source": "Cox et al. (2010) ARR Project 10 — Adult/Child Low-Hazard Limit",
        "limitation": "Assumes calm slip-free pavement; unsafe near open drains/currents.",
    },
    "LIGHT_VEHICLE": {
        "caution_depth_m": 0.15,
        "max_depth_m": 0.30,
        "max_dv_m2s": 0.35,
        "source": "Smith et al. (2014) / Cox et al. (2010) Small Passenger Sedan (D<=0.30m, DxV<=0.35 m2/s)",
        "limitation": "Sedan air-intake clearance (~0.25-0.30m) varies by model and wave wake.",
    },
    "CIVILIAN": {
        "caution_depth_m": 0.15,
        "max_depth_m": 0.30,
        "max_dv_m2s": 0.35,
        "source": "Small Passenger Sedan (h<=0.15m caution, h<=0.30m cutoff, DxV<=0.35 m2/s)",
        "limitation": "Varies with vehicle kerb mass and engine air-intake elevation.",
    },
    "SUV": {
        "caution_depth_m": 0.20,
        "max_depth_m": 0.45,
        "max_dv_m2s": 0.55,
        "source": "ARR Project 10 4WD / Large Utility Vehicle Curve",
        "limitation": "Excludes submerged manhole traps and high-velocity flash currents.",
    },
    "AMBULANCE": {
        "caution_depth_m": 0.15,
        "max_depth_m": 0.30,
        "max_dv_m2s": 0.40,
        "source": "Commercial Van / EMS Transit Stability Limit",
        "limitation": "Requires slow transit (<=15 km/h) to avoid bow-wave engine stall.",
    },
    "RESCUE_4X4": {
        "caution_depth_m": 0.30,
        "max_depth_m": 0.60,
        "max_dv_m2s": 0.75,
        "source": "High-Clearance 4x4 Heavy Rescue Envelope",
        "limitation": "Bridge scour / washout cannot be detected from water-depth rasters alone.",
    },
    "HEAVY_RESCUE": {
        "caution_depth_m": 0.30,
        "max_depth_m": 0.60,
        "max_dv_m2s": 0.75,
        "source": "High-Clearance Emergency Heavy Apparatus Envelope",
        "limitation": "Structural pavement washout risk remains unmodeled.",
    },
}


def evaluate_segment_hazard(
    max_depth_m: float | None,
    max_velocity_ms: float = 0.0,
    has_valid_data: bool = True,
    vehicle_profile: str = "LIGHT_VEHICLE",
    custom_max_depth_m: float | None = None,
    custom_max_dv_m2s: float | None = None,
) -> dict[str, Any]:
    """Conservative flood hazard & passability evaluation for a road segment.

    Phase 6 rule: missing/NaN/uncovered flood data MUST NEVER declare a road SAFE/PASSABLE.
    """
    prof = VEHICLE_HAZARD_PROFILES.get(vehicle_profile.upper(), VEHICLE_HAZARD_PROFILES["LIGHT_VEHICLE"])
    h_caution = prof["caution_depth_m"]
    h_limit = custom_max_depth_m if custom_max_depth_m is not None else prof["max_depth_m"]
    dv_limit = custom_max_dv_m2s if custom_max_dv_m2s is not None else prof["max_dv_m2s"]

    if (not has_valid_data) or (max_depth_m is None) or (max_depth_m != max_depth_m):
        return {
            "classification": "UNKNOWN_HAZARD",
            "passability": "UNSAFE_MISSING_DATA",
            "is_passable": False,
            "hazard_level": "UNKNOWN",
            "hazard_score": 100.0,
            "dv_m2s": None,
            "speed_factor": 0.0,
            "reason": "Missing or invalid flood raster coverage — excluded conservatively from safe evacuation routes.",
        }

    d = max(0.0, float(max_depth_m))
    v = max(0.0, float(max_velocity_ms))
    dv = d * v

    if d > h_limit or dv > dv_limit:
        return {
            "classification": "IMPASSABLE",
            "passability": "IMPASSABLE",
            "is_passable": False,
            "hazard_level": "CRITICAL" if d >= 0.45 or dv > dv_limit * 1.3 else "DANGER",
            "hazard_score": round(min(100.0, max(d / max(h_limit, 0.05), dv / max(dv_limit, 0.05)) * 75.0), 1),
            "dv_m2s": round(dv, 4),
            "speed_factor": 0.0,
            "reason": (
                f"Depth {d:.2f}m exceeds {h_limit:.2f}m"
                if d > h_limit
                else f"Flood hazard D*V={dv:.2f} m2/s exceeds {dv_limit:.2f} m2/s"
            ),
        }
    if d > h_caution or dv > dv_limit * 0.6:
        return {
            "classification": "CAUTION",
            "passability": "PASSABLE",
            "is_passable": True,
            "hazard_level": "CAUTION",
            "hazard_score": round(min(74.0, max(d / max(h_limit, 0.05), dv / max(dv_limit, 0.05)) * 65.0), 1),
            "dv_m2s": round(dv, 4),
            "speed_factor": 0.45,
            "reason": f"Moderate surface water ({d:.2f}m, D*V={dv:.2f} m2/s); reduced speed advised.",
        }
    if d > 0.05:
        return {
            "classification": "LOW_IMPACT",
            "passability": "PASSABLE",
            "is_passable": True,
            "hazard_level": "MONITOR",
            "hazard_score": round(min(30.0, (d / 0.15) * 25.0), 1),
            "dv_m2s": round(dv, 4),
            "speed_factor": 0.80,
            "reason": f"Shallow street ponding ({d:.2f}m); within safe caution envelope.",
        }
    return {
        "classification": "DRY",
        "passability": "PASSABLE",
        "is_passable": True,
        "hazard_level": "CLEAR",
        "hazard_score": 0.0,
        "dv_m2s": round(dv, 4),
        "speed_factor": 1.0,
        "reason": "Dry / negligible surface film (<=0.05m).",
    }
