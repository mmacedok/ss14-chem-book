"""Extracts Starlight Atmospherics reference data (22 gases, 26 reactions, 32 RPD pieces) for docs/data/atmos.json."""
from __future__ import annotations

import json
import re
from pathlib import Path
from typing import Callable

import yaml
from PIL import ImageColor

# Exact enum order from Content.Shared/Atmos/Atmospherics.cs (0..21)
GAS_ORDER = [
    "Oxygen", "Nitrogen", "CarbonDioxide", "Plasma", "Tritium", "WaterVapor",
    "Ammonia", "NitrousOxide", "Frezon", "BZ", "Healium", "Nitrium", "Pluoxium",
    "Hydrogen", "HyperNoblium", "ProtoNitrate", "Zauker", "Halon", "Helium",
    "AntiNoblium", "Ulnitranium", "ZXA",
]

CONSTANTS = {
    "R": 8.314462618,
    "oneAtm": 101.325,
    "t0c": 273.15,
    "t20c": 293.15,
    "tCmb": 2.7,
    "cellVolume": 2500.0,
    "condenserMultiplier": 0.2137,
    "rpdMaxCharges": 90,
}

# Beginner-friendly hazard / breathing / practical notes per gas.
GAS_NOTES: dict[str, dict[str, str]] = {
    "Oxygen": {
        "role": "Breathable air",
        "effects": "Standard breathing gas for humans and most species (21% of Distro air). Supports fire when mixed with Plasma, Tritium, or Hydrogen above 373.15 K (100 °C).",
    },
    "Nitrogen": {
        "role": "Breathable air",
        "effects": "Inert filler gas (79% of Distro air) and primary breathing gas for Slime/Vox-like species. Acts as a catalyst in Frezon production and cools rooms when reacted with Frezon.",
    },
    "CarbonDioxide": {
        "role": "Waste gas",
        "effects": "Exhaled by breathing and produced by Plasma fires. Toxic in high concentrations for most crew — scrub it out via the Waste line. Needed to make Pluoxium.",
    },
    "Plasma": {
        "role": "Fuel & hazard",
        "effects": "Highly flammable and toxic gas. Ignites above 373.15 K (100 °C) with O₂ or Pluoxium, producing CO₂ (and Tritium in oxygen-rich burns!). Key input for BZ and burn chambers.",
    },
    "Tritium": {
        "role": "Fuel & synthesis",
        "effects": "Radioactive green fuel gas made by burning Plasma in excess Oxygen (>95% O₂). Burns ultra-hot into Water Vapor; key input for Frezon, Pluoxium, Nitrium, Hyper-Noblium, and Ulnitranium.",
    },
    "WaterVapor": {
        "role": "Utility",
        "effects": "Produced when Tritium or Hydrogen burns, or Ammonia oxidizes. Makes floors slippery if dense; condenses into Water. Used in ZXA synthesis.",
    },
    "Ammonia": {
        "role": "Utility & synthesis",
        "effects": "Pungent alkaline gas; toxic to breathe. Synthesized from N₂ + H₂ above 590 K; oxidizes with O₂ above 323 K into N₂O and Water Vapor. Great for Botany when condensed.",
    },
    "NitrousOxide": {
        "role": "Medical & synthesis",
        "effects": "Laughing gas (N₂O) — puts people to sleep at moderate concentration. Decomposes above 850 K into N₂ + O₂. Core input for BZ, Ulnitranium, and ZXA.",
    },
    "Frezon": {
        "role": "Coolant & synthesis",
        "effects": "Super-coolant gas (high heat capacity 600 J/mol·K). Reacts with N₂ above 23.15 K to absorb massive heat, making it ideal for cryo/cooling. Synthesized cold (<73.15 K) from O₂ + N₂ + T.",
    },
    "BZ": {
        "role": "Synthesis & narcotic",
        "effects": "Purple hallucinogenic gas made from Plasma + N₂O below 313 K at low pressure. Essential precursor for Healium, Nitrium, Metal Hydrogen, ZXA, and Proto-Nitrate conversion.",
    },
    "Healium": {
        "role": "Medical gas",
        "effects": "Salmon-pink healing gas that slowly heals crew who breathe it (and induces sleep). Synthesized cold (22–300 K) from BZ + Frezon. Condenses into liquid Healium for Chemistry!",
    },
    "Nitrium": {
        "role": "Stimulant & hazard",
        "effects": "Brownish gas made super-hot (>1500 K) from T + N₂ + BZ. Boosts movement/metabolism when breathed, but breaks down below 343 K into H₂ + N₂ and can cause cellular damage.",
    },
    "Pluoxium": {
        "role": "Super oxidizer",
        "effects": "Replaces Oxygen in breathing AND acts as a Starlight oxidizer in fires (5× more O₂-dense per mole). Made from CO₂ + O₂ + trace Tritium (or radiation) between 50–273 K.",
    },
    "Hydrogen": {
        "role": "Fuel & synthesis",
        "effects": "Extremely light flammable fuel gas. Byproduct of Pluoxium, Ulnitranium, and Nitrium decomposition. Used for Ammonia synthesis, Proto-Nitrate, and Metal Hydrogen.",
    },
    "HyperNoblium": {
        "role": "Reaction stopper",
        "effects": "Ultra-rare cyan noble gas made at cryogenic temperatures (2.7–15 K) from N₂ + T. When ≥ 5 mol is present, it suppresses almost every gas reaction in the mixture!",
    },
    "ProtoNitrate": {
        "role": "Exotic synthesis",
        "effects": "Volatile green gas made ultra-hot (5000–10000 K) from H₂ + Pluoxium (or Ulnitranium). Converts BZ into N₂, He, and Plasma around 260–280 K.",
    },
    "Zauker": {
        "role": "Exotic hazard",
        "effects": "Dark heavy toxic gas made at extreme temperatures (50000–75000 K) from Hyper-Noblium + Nitrium. Decomposes spontaneously into O₂ + N₂.",
    },
    "Halon": {
        "role": "Fire suppressor",
        "effects": "Fire-fighting gas that absorbs huge amounts of Oxygen in fires (>373 K) and turns it into CO₂, extinguishing burns rapidly.",
    },
    "Helium": {
        "role": "Inert gas",
        "effects": "Light inert noble gas produced by Proto-Nitrate's BZ conversion. Safe to share pipes with reactive gases; very high heat capacity ratio.",
    },
    "AntiNoblium": {
        "role": "Exotic",
        "effects": "Ultra-dense exotic gas with minimal heat capacity. Extremely volatile in special setups.",
    },
    "Ulnitranium": {
        "role": "Starlight gas",
        "effects": "Starlight-exclusive orange gas made from N₂O + N₂ + trace Tritium (or radiation) between 50–273 K. Alternative feedstock to Pluoxium for making Proto-Nitrate.",
    },
    "ZXA": {
        "role": "Starlight gas",
        "effects": "Starlight-exclusive pale-cyan gas made from BZ + N₂O + Water Vapor below 313 K at low pressure.",
    },
}

# Verified stoichiometry, energy direction, and practical tips for all 26 Starlight gas reactions.
REACTION_INFO: dict[str, dict] = {
    "PlasmaCombinedFire": {
        "name": "Plasma Fire",
        "inputs": ["Plasma", "Oxygen", "Pluoxium"],
        "outputs": ["CarbonDioxide", "Tritium"],
        "energy": "exothermic",
        "summary": "Ignites Plasma with O₂ and/or Pluoxium above 373.15 K (100 °C). At high O₂/Plasma ratios (super-saturated burn, ~95% O₂ / 5% Plasma), produces Tritium alongside CO₂.",
        "tips": "Core burn-chamber recipe for Tritium: feed ~95% O₂ + ~5% Plasma into an insulated room, heat past 100 °C, and scrub Tritium out immediately.",
    },
    "TritiumCombinedFire": {
        "name": "Tritium Fire",
        "inputs": ["Tritium", "Oxygen", "Pluoxium"],
        "outputs": ["WaterVapor"],
        "energy": "exothermic",
        "summary": "Burns Tritium violently with O₂ and/or Pluoxium above 373.15 K, producing massive heat and Water Vapor.",
        "tips": "Used to reach extreme temperatures (for Nitrium, Proto-Nitrate, or Zauker) — keep Tritium away from hot O₂ lines in normal distro!",
    },
    "HydrogenCombinedFire": {
        "name": "Hydrogen Fire",
        "inputs": ["Hydrogen", "Oxygen", "Pluoxium"],
        "outputs": ["WaterVapor"],
        "energy": "exothermic",
        "summary": "Ignites Hydrogen with O₂ and/or Pluoxium above 373.15 K, producing Water Vapor and strong heat.",
        "tips": "Safe to vent byproduct H₂ into space or burn it cleanly when you need hot Water Vapor.",
    },
    "FrezonProduction": {
        "name": "Frezon Production",
        "inputs": ["Oxygen", "Tritium", "Nitrogen"],
        "outputs": ["Frezon", "Nitrogen"],
        "energy": "endothermic",
        "summary": "Produces Frezon from O₂ + Tritium below 73.15 K (-200 °C), using N₂ as a catalyst. Paradoxically gets MORE efficient the closer temperature is to 73 K.",
        "tips": "Use a Freezer set to ~60–70 K in a loop with O₂, Tritium, and a small amount of N₂ (too much N₂ acts as a stopper). Filter Frezon out!",
    },
    "FrezonCoolant": {
        "name": "Frezon Coolant",
        "inputs": ["Frezon", "Nitrogen"],
        "outputs": ["NitrousOxide"],
        "energy": "endothermic",
        "summary": "Consumes Frezon + N₂ above 23.15 K to absorb enormous heat energy, outputting N₂O.",
        "tips": "Never leave Frezon sitting in an N₂ line unless you want to freeze the room solid and fill it with N₂O!",
    },
    "AmmoniaOxygenReaction": {
        "name": "Ammonia Oxidation",
        "inputs": ["Ammonia", "Oxygen"],
        "outputs": ["NitrousOxide", "WaterVapor"],
        "energy": "exothermic",
        "summary": "Oxidizes Ammonia with O₂ above 323.15 K (50 °C): 1 NH₃ + 1 O₂ → 0.5 N₂O + 1.5 H₂O vapor.",
        "tips": "A handy renewable way to manufacture Nitrous Oxide when station N₂O canisters run low.",
    },
    "AmmoniaProduction": {
        "name": "Ammonia Synthesis (Haber)",
        "inputs": ["Nitrogen", "Hydrogen"],
        "outputs": ["Ammonia"],
        "energy": "exothermic",
        "summary": "Reversible equilibrium synthesis: N₂ + 3 H₂ ⇌ 2 NH₃ above 590.15 K (317 °C). Favored by high pressure.",
        "tips": "Run a high-pressure loop with a Heater above 590 K and filter NH₃ out continuously to push equilibrium forward.",
    },
    "AmmoniaDecay": {
        "name": "Ammonia Decay",
        "inputs": ["Ammonia"],
        "outputs": ["Nitrogen", "Hydrogen"],
        "energy": "endothermic",
        "summary": "Reverse half of the Haber equilibrium: hot Ammonia (>590.15 K) breaks back down into N₂ + 3 H₂ when concentration exceeds equilibrium.",
        "tips": "Cool and filter Ammonia immediately after synthesis so it doesn't revert.",
    },
    "N2ODecomposition": {
        "name": "N₂O Decomposition",
        "inputs": ["NitrousOxide"],
        "outputs": ["Nitrogen", "Oxygen"],
        "energy": "neutral",
        "summary": "Above 850 K (577 °C), Nitrous Oxide breaks down into 1 N₂ + 0.5 O₂.",
        "tips": "Keep N₂O away from burn chambers unless you intentionally want free N₂/O₂.",
    },
    "bzProduction": {
        "name": "BZ Production",
        "inputs": ["Plasma", "NitrousOxide"],
        "outputs": ["BZ"],
        "energy": "exothermic",
        "summary": "Forms BZ from Plasma + N₂O below 313.15 K (40 °C). Faster at LOWER pressure and higher volume (volume / pressure scaling). Above 3:1 Plasma:N₂O, N₂O decomposes instead.",
        "tips": "Keep pressure low (use a large room/pipe network or siphon output) and feed slightly more N₂O than Plasma (e.g. 60% N₂O / 40% Plasma) around room temp.",
    },
    "HealiumProduction": {
        "name": "Healium Production",
        "inputs": ["BZ", "Frezon"],
        "outputs": ["Healium"],
        "energy": "endothermic",
        "summary": "Produces Healium from BZ + Frezon between 22 K and 300 K (27 °C). Efficiency improves at colder temperatures.",
        "tips": "Mix BZ and Frezon in a chilled chamber (Freezer at ~50–100 K) and filter Healium into a Gas Condenser to hand liquid Healium to Chemistry!",
    },
    "NitriumProduction": {
        "name": "Nitrium Production",
        "inputs": ["Tritium", "Nitrogen", "BZ"],
        "outputs": ["Nitrium"],
        "energy": "exothermic",
        "summary": "Forms Nitrium from Tritium + N₂ + BZ at high temperature (≥ 1500 K).",
        "tips": "Heat the mix past 1500 K (via a Tritium/Plasma burn or Heater) and filter Nitrium straight into a canister before it cools.",
    },
    "NitriumDecomposition": {
        "name": "Nitrium Decomposition",
        "inputs": ["Nitrium", "Oxygen"],
        "outputs": ["Hydrogen", "Nitrogen"],
        "energy": "exothermic",
        "summary": "In the presence of Oxygen below 343.15 K (70 °C), Nitrium breaks down into Hydrogen + Nitrogen.",
        "tips": "Always keep Nitrium isolated from Oxygen pipes, or keep it warm (>70 °C) until stored.",
    },
    "PluoxiumProduction": {
        "name": "Pluoxium Production (Tritium)",
        "inputs": ["CarbonDioxide", "Oxygen", "Tritium"],
        "outputs": ["Pluoxium", "Hydrogen"],
        "energy": "exothermic",
        "summary": "Uses a tiny catalytic amount of Tritium (0.01×) to convert CO₂ + O₂ into Pluoxium + trace H₂ between 50 K and 273.15 K (0 °C).",
        "tips": "Great way to recycle station Waste CO₂ into super-oxidizer Pluoxium! Chill below 0 °C and inject a trickle of Tritium.",
    },
    "PluoxiumRadiationProduction": {
        "name": "Pluoxium Production (Radiation)",
        "inputs": ["CarbonDioxide", "Oxygen"],
        "outputs": ["Pluoxium"],
        "energy": "exothermic",
        "summary": "Same cold CO₂ + O₂ → Pluoxium conversion (50–273.15 K), driven by radiation instead of Tritium.",
        "tips": "Requires a radioactive source near the chamber; Tritium-catalyzed production is usually easier in pure Atmos setups.",
    },
    "MetalHydrogenReaction": {
        "name": "Metal Hydrogen",
        "inputs": ["Hydrogen", "BZ"],
        "outputs": [],
        "energy": "endothermic",
        "summary": "Converts high-molar amounts of Hydrogen (300+ mol) + BZ (50+ mol) below 273.2 K into solid metal hydrogen crystals.",
        "tips": "High-pressure cryogenic specialty reaction — rarely needed for basic station life support.",
    },
    "HyperNobliumProduction": {
        "name": "Hyper-Noblium Production",
        "inputs": ["Nitrogen", "Tritium"],
        "outputs": ["HyperNoblium"],
        "energy": "exothermic",
        "summary": "Ultra-cold reaction (2.7–15 K): 10 N₂ + 5 T → 1 Hyper-Noblium (needs ≥10 mol N₂ and ≥5 mol T).",
        "tips": "Keep the chamber colder than 15 K (Frezon cooling or space-assisted cryo loop). ≥5 mol Hyper-Nob halts nearly all other reactions in the same mix!",
    },
    "HalonOxygenAbsorption": {
        "name": "Halon Oxygen Absorption",
        "inputs": ["Halon", "Oxygen"],
        "outputs": ["CarbonDioxide"],
        "energy": "endothermic",
        "summary": "Above 373.15 K (100 °C), Halon rapidly consumes 20× its moles of Oxygen to produce CO₂ and cool the fire.",
        "tips": "Ideal emergency fire suppressant — starves fires of Oxygen without adding fuel.",
    },
    "ZaukerProduction": {
        "name": "Zauker Production",
        "inputs": ["HyperNoblium", "Nitrium"],
        "outputs": ["Zauker"],
        "energy": "exothermic",
        "summary": "Extreme-temperature reaction (50,000–75,000 K): Hyper-Noblium + Nitrium → Zauker.",
        "tips": "Requires superheated burn chambers; treat Zauker as strictly lethal hazmat.",
    },
    "ZaukerDecomposition": {
        "name": "Zauker Decomposition",
        "inputs": ["Zauker"],
        "outputs": ["Oxygen", "Nitrogen"],
        "energy": "exothermic",
        "summary": "Zauker spontaneously breaks down into 30% O₂ and 70% N₂ when mixed with Nitrogen.",
        "tips": "Do not let Zauker touch normal N₂ Distro air unless purging it intentionally.",
    },
    "ProtoNitrateProduction": {
        "name": "Proto-Nitrate Production",
        "inputs": ["Hydrogen", "Pluoxium"],
        "outputs": ["ProtoNitrate"],
        "energy": "exothermic",
        "summary": "Between 5,000 K and 10,000 K, combines Hydrogen + Pluoxium into Proto-Nitrate (2 H₂ + 0.2 Pluox → 2.2 Proto-Nitrate).",
        "tips": "Keep temperature strictly inside 5,000–10,000 K; use space radiators or a Freezer loop to prevent overshoot.",
    },
    "ProtoNitrateAlternateProduction": {
        "name": "Proto-Nitrate (Ulnitranium)",
        "inputs": ["Hydrogen", "Ulnitranium"],
        "outputs": ["ProtoNitrate"],
        "energy": "exothermic",
        "summary": "Starlight alternate route (5,000–10,000 K): replaces Pluoxium with Ulnitranium (2 H₂ + 0.2 Ulnit → 2.2 Proto-Nitrate).",
        "tips": "Useful when you have abundant N₂O/N₂ instead of CO₂/O₂.",
    },
    "ProtoNitrateBZConversionReaction": {
        "name": "Proto-Nitrate BZ Conversion",
        "inputs": ["BZ", "ProtoNitrate"],
        "outputs": ["Nitrogen", "Helium", "Plasma"],
        "energy": "exothermic",
        "summary": "Between 260 K and 280 K, Proto-Nitrate converts BZ into 0.4 N₂ + 1.6 Helium + 0.8 Plasma.",
        "tips": "Main Atmos source of Helium and a neat way to recycle spare BZ back into Plasma.",
    },
    "UlnitraniumProduction": {
        "name": "Ulnitranium Production (Tritium)",
        "inputs": ["NitrousOxide", "Nitrogen", "Tritium"],
        "outputs": ["Ulnitranium", "Hydrogen"],
        "energy": "exothermic",
        "summary": "Starlight reaction (50–273.15 K): uses trace Tritium (0.01×) to convert N₂O + 0.5 N₂ → Ulnitranium + 0.01 H₂.",
        "tips": "Chill N₂O + N₂ below 0 °C and trickle in Tritium; pair with Proto-Nitrate alternate synthesis.",
    },
    "UlnitraniumRadiationProduction": {
        "name": "Ulnitranium (Radiation)",
        "inputs": ["NitrousOxide", "Nitrogen"],
        "outputs": ["Ulnitranium"],
        "energy": "exothermic",
        "summary": "Radiation-driven version of Ulnitranium synthesis between 50 K and 273.15 K.",
        "tips": "No Tritium consumed if placed near a radiation source.",
    },
    "ZXAProduction": {
        "name": "ZXA Production",
        "inputs": ["BZ", "NitrousOxide", "WaterVapor"],
        "outputs": ["ZXA"],
        "energy": "exothermic",
        "summary": "Starlight reaction below 313.15 K (40 °C) at low pressure: BZ + N₂O + Water Vapor → ZXA (decomposes N₂O if BZ > 3× N₂O).",
        "tips": "Like BZ production, keep pressure low and supply extra N₂O + steady Water Vapor.",
    },
}

RPD_CATEGORIES = [
    ("Piping", "Pipes & Manifolds"),
    ("PumpsValves", "Pumps & Valves"),
    ("Vents", "Vents & Scrubbers"),
    ("AtmosphericUtility", "Mixers, Filters & Radiators"),
    ("InterfacesStorage", "Ports & Storage"),
    ("SensorsMonitors", "Sensors & Air Alarms"),
]

RPD_GUIDES: dict[str, dict[str, str]] = {
    "PipeStraight": {"name": "Straight Pipe", "what": "Basic straight pipe segment on one of 5 layers.", "when": "Connects machines, vents, and junctions across straight tiles."},
    "PipeBend": {"name": "Elbow / Bend Pipe", "what": "Turns a pipe 90° on the same layer.", "when": "Use to route around walls, rooms, and other machinery."},
    "PipeTJunction": {"name": "T-Junction Pipe", "what": "Splits or joins 3 directions on one layer.", "when": "Branch a main Distro or Waste trunk line into a room."},
    "PipeFourway": {"name": "4-Way Pipe", "what": "Joins all 4 directions on one layer.", "when": "Crossroads on a single pipe layer (note: mixes all connected gases!)."},
    "PipeHalf": {"name": "Half / Stub Pipe", "what": "Connects to only one direction on a tile.", "when": "Cap a dead-end or attach a single stub port neatly."},
    "PipeManifold": {"name": "Pipe Manifold", "what": "Joins ALL 5 pipe layers together on its tile (cannot be layered itself).", "when": "Merge two gases from different layers or step a line up/down from Layer 1 to Layer 2–5."},
    "PressurePump": {"name": "Gas Pressure Pump", "what": "Pumps gas from inlet to outlet until the outlet hits a target pressure (up to 4,500 kPa).", "when": "Standard Distro pump! Great for pushing gas into pressurized storage or rooms."},
    "VolumetricPump": {"name": "Volumetric Gas Pump", "what": "Moves a fixed volume of gas per second (up to 200 L/s) regardless of outlet pressure.", "when": "Use for emptying waste lines fast or feeding burn chambers at steady flow."},
    "ManualValve": {"name": "Manual Valve", "what": "Unpowered pipe gate toggled open/closed by hand.", "when": "Emergency shutoff, burn-chamber ignition gate, or isolating canisters."},
    "SignalValve": {"name": "Signal Valve", "what": "Opens/closes based on wired button or Air Alarm signals.", "when": "Automating airlocks, chambers, or remote shutoffs."},
    "PressureValve": {"name": "Pneumatic / Pressure Valve", "what": "Opens automatically when the control-port pressure crosses a threshold.", "when": "Self-regulating overflow or safety release without power."},
    "PressureRegulator": {"name": "Inlet Pressure Regulator", "what": "Unpowered gate that releases gas only when inlet pressure exceeds the limit.", "when": "Keep a burn chamber or distro pipe from over-pressurizing."},
    "PassiveGate": {"name": "Passive Gate", "what": "Unpowered one-way valve — lets gas flow forward only, equalizing pressure.", "when": "Prevent backflow into canisters or feed tanks without needing power."},
    "VentGas": {"name": "Air Vent", "what": "Pressurizes a room from Distro up to 101.3 kPa (external bound) automatically.", "when": "Put one in every crew room connected to the blue Distro line."},
    "VentScrubber": {"name": "Air Scrubber", "what": "Pulls selected bad gases (CO₂, Plasma, N₂O…) or everything (Siphon mode) into the Waste pipe.", "when": "Put one in every crew room connected to the red Waste line."},
    "DualPortVent": {"name": "Dual-Port Air Vent", "what": "Air vent with connections for two separate pipe ports.", "when": "Space-saving room venting or airlock cycling setups."},
    "OutletInjector": {"name": "Air Injector", "what": "Blasts gas into a room with NO 101 kPa cap — keeps pumping until pipe empties.", "when": "Burn chambers, gas synthesis rooms, and rapid emergency repressurization."},
    "GasInletSiphon": {"name": "Air Siphon", "what": "Aggressively pulls room air back into a pipe regardless of pressure.", "when": "Emptying burn chambers or vacuum-sealing storage vaults."},
    "VentPassive": {"name": "Passive Vent", "what": "Unpowered grate that freely equalizes room air with the pipe network.", "when": "Heater/Freezer room loops, gas mining rooms, or radiator arrays."},
    "MixerGasVolumetric": {"name": "Volumetric Gas Mixer", "what": "Blends two inputs by VOLUME percentage (ignores gas temperature & pressure differences).", "when": "Classic Distro air mixing when both feeds share the same temp/pressure."},
    "MixerGasMolar": {"name": "Molar Gas Mixer", "what": "Blends two inputs by true MOLAR percentage regardless of temp or pressure.", "when": "Best for accurate 21/79 O₂/N₂ Distro or 95/5 O₂/Plasma Tritium burn ratios!"},
    "FilterGas": {"name": "Gas Filter (3-way)", "what": "Separates selected gases out the side port; everything else goes straight.", "when": "Extract pure Tritium, Frezon, BZ, or Healium from a reaction stream."},
    "FilterGasInline": {"name": "Inline Gas Filter", "what": "Passes selected gases straight through and blocks the rest.", "when": "Protect a sensitive line (e.g. only let Frezon reach a Gas Condenser)."},
    "Radiator": {"name": "Heat Exchanger / Radiator", "what": "Straight pipe that transfers heat between its gas and the room (or Space).", "when": "Cool hot burn-chamber gas cheaply by routing it across Space tiles!"},
    "RadiatorBend": {"name": "Radiator Bend", "what": "90° corner radiator pipe for compact heat-exchange snakes.", "when": "Build zigzag radiator banks in Space or cold rooms."},
    "InlineRadiator": {"name": "Inline Radiator", "what": "Inline straight heat exchanger fitting compactly in tight corridors.", "when": "Supplemental cooling or heat recovery between pipe loops."},
    "InlineRadiatorBend": {"name": "Inline Radiator Bend", "what": "90° corner version of the inline radiator.", "when": "Turn tight inline cooling loops."},
    "CanisterPort": {"name": "Connector Port", "what": "Floor dock that links a wheeled Gas Canister directly to your pipe network.", "when": "Connect O₂/N₂/Plasma canisters to pumps, mixers, or Condenser feeds."},
    "GasTankSubfloor": {"name": "Subfloor Gas Tank", "what": "High-volume hidden buffer tank built directly onto a pipe layer.", "when": "Store huge reserves of breathable air, waste, or rare gases under the floor."},
    "PipeSensor": {"name": "Gas Pipe Sensor", "what": "Reads gas composition, pressure, and temperature inside the attached pipe.", "when": "Monitor burn chambers, mixers, and filter outputs remotely."},
    "AirSensor": {"name": "Air Sensor", "what": "Wall sensor measuring room air pressure, temperature, and gases for the Air Alarm.", "when": "Mount in rooms alongside an Air Alarm for automatic warnings."},
    "AirAlarm": {"name": "Air Alarm", "what": "Room control console switching linked Vents & Scrubbers between Filtering, Panic Siphon, Fill, and Off.", "when": "Every room needs one to clear plasma leaks fast and keep crew air safe."},
}

_YAML_LOADER = type("AtmosYamlLoader", (getattr(yaml, "CSafeLoader", yaml.SafeLoader),), {})


def _tagged(loader, suffix, node):
    name = suffix.removeprefix("type:")
    if isinstance(node, yaml.MappingNode):
        return loader.construct_mapping(node, deep=True) | {"!type": name}
    if isinstance(node, yaml.SequenceNode):
        return loader.construct_sequence(node, deep=True)
    value = loader.construct_scalar(node)
    return f"partial {value}" if suffix == "PartialOnly" else value


_YAML_LOADER.add_multi_constructor("!", _tagged)


def _locale(resources: Path) -> dict[str, str]:
    strings: dict[str, str] = {}
    for path in (resources / "Locale/en-US").rglob("*.ftl"):
        for key, value in re.findall(r"^([\w-]+)[ \t]*=[ \t]*(.+)$", path.read_text(encoding="utf-8-sig"), re.M):
            strings[key] = value.strip()
    return strings


def _readable(hex_color: str) -> str:
    r, g, b = ImageColor.getrgb(hex_color)[:3]
    while 0.299 * r + 0.587 * g + 0.114 * b < 155:
        r, g, b = (c + (255 - c) * 0.2 for c in (r, g, b))
    return f"#{round(r):02x}{round(g):02x}{round(b):02x}"


def _pretty_gas_name(gas_id: str, raw_name: str | None, strings: dict[str, str]) -> str:
    if raw_name and raw_name in strings:
        return strings[raw_name]
    return re.sub(r"([a-z])([A-Z])", r"\1 \2", gas_id).replace("Nitrous Oxide", "Nitrous Oxide")


def load_atmos(resources: Path, sprite_fn: Callable[[Path], str] | None = None,
               lessons_path: Path | None = None) -> dict:
    """Builds the full docs/data/atmos.json dict directly from Starlight Resources."""
    protos = resources / "Prototypes"
    textures = resources / "Textures"
    strings = _locale(resources)

    # 1. Gases (merging !PartialOnly overrides like Pluoxium.isOxidizer)
    gases_raw: dict[str, dict] = {}
    for rel in ("Atmospherics/gases.yml", "_Funkystation/Atmospherics/gases.yml", "_Starlight/Atmospherics/gases.yml"):
        for row in yaml.load((protos / rel).read_text(encoding="utf-8-sig"), Loader=_YAML_LOADER) or []:
            if row.get("type") == "gas":
                gases_raw[row["id"]] = dict(row)
    partial_path = protos / "_Starlight/Partials/_Funkystation/Atmospherics/gases.yml"
    if partial_path.exists():
        for row in yaml.load(partial_path.read_text(encoding="utf-8-sig"), Loader=_YAML_LOADER) or []:
            gid = row.get("id")
            if gid in gases_raw:
                for k, v in row.items():
                    if k not in ("type", "id"):
                        gases_raw[gid][k] = v

    # 2. Reactions (all 26 gasReaction prototypes)
    reactions_raw: list[dict] = []
    for rel in ("Atmospherics/reactions.yml", "_Funkystation/Atmospherics/reactions.yml", "_Starlight/Atmospherics/reactions.yml"):
        p = protos / rel
        if not p.exists():
            continue
        for row in yaml.load(p.read_text(encoding="utf-8-sig"), Loader=_YAML_LOADER) or []:
            if row.get("type") == "gasReaction":
                reactions_raw.append(row)

    reactions: list[dict] = []
    produced_by: dict[str, list[str]] = {g: [] for g in GAS_ORDER}
    consumed_by: dict[str, list[str]] = {g: [] for g in GAS_ORDER}

    for row in sorted(reactions_raw, key=lambda r: (-int(r.get("priority", 0)), r["id"])):
        rid = row["id"]
        info = REACTION_INFO.get(rid, {})
        min_req_raw = row.get("minimumRequirements")
        min_reqs: list[list] = []
        if isinstance(min_req_raw, list):
            for idx, val in enumerate(min_req_raw):
                if val and idx < len(GAS_ORDER):
                    min_reqs.append([GAS_ORDER[idx], float(val)])
        elif isinstance(min_req_raw, dict):
            for gid, val in min_req_raw.items():
                if val:
                    min_reqs.append([gid, float(val)])
        inputs = list(info.get("inputs", []))
        outputs = list(info.get("outputs", []))
        for g in inputs:
            if g in consumed_by and rid not in consumed_by[g]:
                consumed_by[g].append(rid)
        for g in outputs:
            if g in produced_by and rid not in produced_by[g]:
                produced_by[g].append(rid)
        reactions.append({
            "id": rid,
            "name": info.get("name", re.sub(r"([a-z])([A-Z])", r"\1 \2", rid)),
            "priority": int(row.get("priority", 0)),
            "minTempK": float(row["minimumTemperature"]) if row.get("minimumTemperature") is not None else None,
            "maxTempK": float(row["maximumTemperature"]) if row.get("maximumTemperature") is not None else None,
            "minRequirements": min_reqs,
            "inputs": inputs,
            "outputs": outputs,
            "energy": info.get("energy", "neutral"),
            "summary": info.get("summary", ""),
            "tips": info.get("tips", ""),
        })

    gases: list[dict] = []
    for index, gid in enumerate(GAS_ORDER):
        raw = gases_raw[gid]
        color = str(raw.get("color", "#cccccc"))
        abbr_key = raw.get("abbreviation", "")
        note = GAS_NOTES.get(gid, {})
        gases.append({
            "id": gid,
            "index": index,
            "name": _pretty_gas_name(gid, raw.get("name"), strings),
            "abbr": strings.get(abbr_key, gid),
            "color": color,
            "ink": _readable(color),
            "molarHeatCapacity": float(raw.get("molarHeatCapacity", 20)),
            "heatCapacityRatio": float(raw.get("heatCapacityRatio", 1.4)),
            "molarMass": float(raw.get("molarMass", 28)),
            "reagent": raw.get("reagent"),
            "condenserRatio": CONSTANTS["condenserMultiplier"] if raw.get("reagent") else None,
            "isFuel": bool(raw.get("isFuel", False)),
            "isOxidizer": bool(raw.get("isOxidizer", False)),
            "isModerator": bool(raw.get("isModerator", False)),
            "role": note.get("role", "Gas"),
            "effects": note.get("effects", ""),
            "producedBy": produced_by[gid],
            "consumedBy": consumed_by[gid],
        })

    # 3. RPD pieces (all 32 from _Starlight/RCD/rpd.yml)
    rpd_rows = yaml.load((protos / "_Starlight/RCD/rpd.yml").read_text(encoding="utf-8-sig"), Loader=_YAML_LOADER) or []
    rpd: list[dict] = []
    for row in rpd_rows:
        rid = row["id"]
        guide = RPD_GUIDES.get(rid, {"name": rid, "what": "", "when": ""})
        sp_raw = row.get("sprite")
        sprite_path: Path | None = None
        if isinstance(sp_raw, str):
            rel = sp_raw.lstrip("/").removeprefix("Textures/")
            sprite_path = textures / rel
        elif isinstance(sp_raw, dict) and sp_raw.get("sprite") and sp_raw.get("state"):
            sprite_path = textures / sp_raw["sprite"] / f"{sp_raw['state']}.png"
        img_url = ""
        if sprite_path and sprite_path.exists():
            img_url = sprite_fn(sprite_path) if sprite_fn else str(sprite_path.relative_to(textures))
        rpd.append({
            "id": rid,
            "name": guide["name"],
            "proto": row.get("prototype", rid),
            "mirror": row.get("mirrorPrototype"),
            "category": row.get("category", "Piping"),
            "cost": int(row.get("cost", 1)),
            "hasLayers": bool(row.get("hasLayers", False)),
            "img": img_url,
            "what": guide["what"],
            "when": guide["when"],
        })

    lessons: list[dict] = []
    if lessons_path and lessons_path.exists():
        lessons = json.loads(lessons_path.read_text(encoding="utf-8"))

    return {
        "constants": CONSTANTS,
        "gases": gases,
        "reactions": reactions,
        "rpdCategories": [{"id": cid, "name": cname} for cid, cname in RPD_CATEGORIES],
        "rpd": rpd,
        "lessons": lessons,
    }


if __name__ == "__main__":
    import os
    res = Path(os.environ.get("SS14_RESOURCES", "E:/Games/Starlight-SS14/server/Resources"))
    data = load_atmos(res)
    print(f"OK: {len(data['gases'])} gases, {len(data['reactions'])} reactions, {len(data['rpd'])} RPD pieces")
    missing_img = [r["id"] for r in data["rpd"] if not r["img"]]
    if missing_img:
        print("MISSING RPD IMAGES:", missing_img)
    missing_rxn = [r["id"] for r in data["reactions"] if not r["summary"]]
    if missing_rxn:
        print("MISSING RXN INFO:", missing_rxn)
