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
    "pipeVolume": 100.0,
    "canisterVolume": 1500.0,
    "canisterMoles": 2769.36,  # Every filled canister: 4500 kPa at 20 °C.
    "condenserVolume": 480.0,
    "condenserMultiplier": 0.2137,
    "rpdMaxCharges": 90,
}

# What each gas is for, and what breathing it does (from its reagent's metabolism).
GAS_NOTES: dict[str, dict[str, str]] = {
    "Oxygen": {
        "role": "Breathable air",
        "effects": "What most of the crew breathes: 21% of normal air. Poisons Vox. Feeds every fire.",
    },
    "Nitrogen": {
        "role": "Breathable air",
        "effects": "The other 79% of normal air. Vox and slimes breathe it. Makes Frezon production possible, and lets Frezon cool things down.",
    },
    "CarbonDioxide": {
        "role": "Waste",
        "effects": "What people breathe out and what a normal plasma fire leaves. Poisons and suffocates in high amounts, so scrubbers take it out. Plants breathe it. Used to make Pluoxium.",
    },
    "Plasma": {
        "role": "Fuel",
        "effects": "Toxic, and burns above 100 °C as soon as there is oxygen. Burned with a lot of oxygen it becomes Tritium. Also used to make BZ.",
    },
    "Tritium": {
        "role": "Fuel",
        "effects": "Radioactive to breathe. Made by burning Plasma with more than 32 times as much oxygen. Burns into Water Vapor with a lot of heat. Used for Frezon, Nitrium, Hyper-Noblium, Pluoxium and Ulnitranium.",
    },
    "WaterVapor": {
        "role": "Waste",
        "effects": "What Tritium and Hydrogen fires leave. Condenses into plain water. Used to make ZXA.",
    },
    "Ammonia": {
        "role": "For making other gases",
        "effects": "Burns the lungs of most species. Made from Nitrogen and Hydrogen above 590 K. As a liquid it feeds plants, so Botany likes it.",
    },
    "NitrousOxide": {
        "role": "Medical and stimulant",
        "effects": "Laughing gas. Puts people to sleep, and poisons them at high amounts. Used to make BZ, Ulnitranium and ZXA. Breaks down above 850 K.",
    },
    "Frezon": {
        "role": "Cooling and stopping",
        "effects": "The best coolant on the station: with Nitrogen around, it takes a lot of heat out of a mix. Breathing it makes you drunk and see rainbows, and slowly damages cells. Used to make Healium.",
    },
    "BZ": {
        "role": "For making other gases",
        "effects": "Makes you see rainbows and fall asleep, and damages cells a little. Needed for Healium, Nitrium, ZXA and metal hydrogen.",
    },
    "Healium": {
        "role": "Medical and stimulant",
        "effects": "Heals brute, burn and toxin damage and slows bleeding while you breathe it, but also puts you to sleep. Condenses into liquid Healium for Chemistry.",
    },
    "Nitrium": {
        "role": "Medical and stimulant",
        "effects": "Makes you 25% to 60% faster and keeps you awake while you breathe it. Too much suffocates you. Falls apart below 343 K when oxygen is around.",
    },
    "Pluoxium": {
        "role": "Medical and stimulant",
        "effects": "Counts as 8 times as much oxygen, both in the lungs and in a fire. Made from cold Carbon Dioxide and Oxygen.",
    },
    "Hydrogen": {
        "role": "Fuel",
        "effects": "Burns like Tritium, without the radiation. A portable Electrolyzer splits Water Vapor into Hydrogen and Oxygen. Used for Ammonia, Proto-Nitrate and metal hydrogen.",
    },
    "HyperNoblium": {
        "role": "Cooling and stopping",
        "effects": "With 5 mol or more in a mix above 20 K, almost no reaction happens. Plasma and Tritium fires still burn. Takes more energy to heat than any other gas.",
    },
    "ProtoNitrate": {
        "role": "For making other gases",
        "effects": "Made in extreme heat, between 5,000 and 10,000 K. Turns BZ into Helium, Plasma and Nitrogen.",
    },
    "Zauker": {
        "role": "Rare",
        "effects": "Tears you apart if you breathe it. Made between 50,000 and 75,000 K, and falls apart when it touches Nitrogen.",
    },
    "Halon": {
        "role": "Cooling and stopping",
        "effects": "Above 100 °C, every mole eats up 20 mol of oxygen, which starves a fire. A portable Electrolyzer makes it from BZ.",
    },
    "Helium": {
        "role": "Rare",
        "effects": "Doesn't react with anything. A by-product of turning BZ with Proto-Nitrate.",
    },
    "AntiNoblium": {
        "role": "Rare",
        "effects": "Takes almost no energy to heat or cool. A portable Electrolyzer makes it from Hyper-Noblium colder than 150 K.",
    },
    "Ulnitranium": {
        "role": "For making other gases",
        "effects": "Only on Starlight. For Vox and slimes it counts as 8 times as much Nitrogen in the lungs. Can replace Pluoxium when making Proto-Nitrate.",
    },
    "ZXA": {
        "role": "Rare",
        "effects": "Only on Starlight. Close to BZ: rainbows, laughing and sleep. Unlike BZ, it heals a little cell damage.",
    },
}

# What each reaction does, as its C# (Content.Server/**/Atmos/Reactions) does it. `needs` has to be there but isn't used up.
REACTION_INFO: dict[str, dict] = {
    "PlasmaCombinedFire": {
        "name": "Plasma Fire",
        "inputs": ["Plasma", "Oxygen", "Pluoxium"],
        "outputs": ["CarbonDioxide", "Tritium"],
        "energy": "exothermic",
        "summary": "Plasma burns with Oxygen or Pluoxium above 100 °C. With up to 32 times as much oxygen as plasma it only makes CO₂. From there up to 96 times, more and more of it becomes Tritium instead.",
        "tips": "For Tritium, mix 99% O₂ with 1% Plasma, light it, and scrub the Tritium out before it burns too. 95% O₂ is only 19 to 1, so it makes none.",
    },
    "TritiumCombinedFire": {
        "name": "Tritium Fire",
        "inputs": ["Tritium", "Oxygen", "Pluoxium"],
        "outputs": ["WaterVapor"],
        "energy": "exothermic",
        "summary": "Tritium burns with Oxygen or Pluoxium above 100 °C into Water Vapor. It gives far more heat than the same amount of Plasma.",
        "tips": "This is how you reach the extreme temperatures that Proto-Nitrate and Zauker need.",
    },
    "HydrogenCombinedFire": {
        "name": "Hydrogen Fire",
        "inputs": ["Hydrogen", "Oxygen", "Pluoxium"],
        "outputs": ["WaterVapor"],
        "energy": "exothermic",
        "summary": "Hydrogen burns with Oxygen or Pluoxium above 100 °C into Water Vapor.",
        "tips": "Unlike the other two fires, Hyper-Noblium stops this one.",
    },
    "FrezonProduction": {
        "name": "Frezon Production",
        "inputs": ["Oxygen", "Tritium"],
        "outputs": ["Frezon", "Nitrogen"],
        "needs": ["Nitrogen"],
        "energy": "neutral",
        "summary": "Below 73.15 K, 50 parts Oxygen and 1 part Tritium become Frezon, as long as there is Nitrogen around: about a tenth of the oxygen. It works best right at 73.15 K. The colder it gets, the more of it turns into Nitrogen instead.",
        "tips": "A normal Freezer at its minimum, 73.15 K, is exactly right. Filter the Frezon out, because it reacts with the Nitrogen.",
    },
    "FrezonCoolant": {
        "name": "Frezon Coolant",
        "inputs": ["Frezon", "Nitrogen"],
        "outputs": ["NitrousOxide"],
        "energy": "endothermic",
        "summary": "Above 23.15 K, 1 part Frezon and 5 parts Nitrogen become Nitrous Oxide and take a huge amount of heat with them. The hotter the mix, the more each mole cools, up to 10 times.",
        "tips": "Good for stopping a fire or cooling a chamber. Don't keep Frezon and Nitrogen in the same pipe unless you want that.",
    },
    "AmmoniaOxygenReaction": {
        "name": "Ammonia Oxidation",
        "inputs": ["Ammonia", "Oxygen"],
        "outputs": ["NitrousOxide", "WaterVapor"],
        "energy": "neutral",
        "summary": "Above 323 K (50 °C), 1 Ammonia and 1 Oxygen slowly become 0.5 Nitrous Oxide and 1.5 Water Vapor.",
        "tips": "Fastest with about half Ammonia and half Oxygen and nothing else in the mix.",
    },
    "AmmoniaProduction": {
        "name": "Ammonia Synthesis",
        "inputs": ["Nitrogen", "Hydrogen"],
        "outputs": ["Ammonia"],
        "energy": "exothermic",
        "summary": "Above 590 K (317 °C), 1 Nitrogen and 3 Hydrogen become 2 Ammonia, until both sides balance out.",
        "tips": "A normal Heater reaches 593 K, just enough. High pressure helps. Much more heat doesn't: it pushes the balance back. Keep filtering the Ammonia out so it never stops.",
    },
    "AmmoniaDecay": {
        "name": "Ammonia Decay",
        "inputs": ["Ammonia"],
        "outputs": ["Nitrogen", "Hydrogen"],
        "energy": "endothermic",
        "summary": "The way back: above 590 K, when there is too much Ammonia for the temperature, 2 Ammonia become 1 Nitrogen and 3 Hydrogen.",
        "tips": "Cool the Ammonia as soon as you have filtered it out.",
    },
    "N2ODecomposition": {
        "name": "Nitrous Oxide Decomposition",
        "inputs": ["NitrousOxide"],
        "outputs": ["Nitrogen", "Oxygen"],
        "energy": "neutral",
        "summary": "Above 850 K (577 °C), half of the Nitrous Oxide breaks down every cycle into Nitrogen and half as much Oxygen.",
        "tips": "Remember it when N₂O gets near a fire: it feeds it with oxygen.",
    },
    "bzProduction": {
        "name": "BZ Production",
        "inputs": ["Plasma", "NitrousOxide"],
        "outputs": ["BZ"],
        "energy": "exothermic",
        "summary": "Below 313 K (40 °C), 2 parts Plasma and 1 part Nitrous Oxide become BZ. Low pressure makes it much faster. Above 3 parts Plasma to 1 part N₂O, part of the N₂O is wasted.",
        "tips": "Start with as much N₂O as Plasma, in a large volume at low pressure: a room or many pipes.",
    },
    "HealiumProduction": {
        "name": "Healium Production",
        "inputs": ["Frezon", "BZ"],
        "outputs": ["Healium"],
        "energy": "exothermic",
        "summary": "Between 22 K and 300 K, 11 parts Frezon and 1 part BZ become 12 parts Healium. It warms the mix a little.",
        "tips": "Send the Healium to a Gas Condenser for Chemistry. Keep Nitrogen out, or the Frezon is spent on cooling.",
    },
    "NitriumProduction": {
        "name": "Nitrium Production",
        "inputs": ["Tritium", "Nitrogen", "BZ"],
        "outputs": ["Nitrium"],
        "energy": "endothermic",
        "summary": "Above 1,500 K, 1 Tritium and 1 Nitrogen become 1 Nitrium, with a little BZ. It takes a lot of heat from the mix.",
        "tips": "A Hellfire Heater reaches 1,593 K, just enough. Keep heating, because the reaction cools itself down.",
    },
    "NitriumDecomposition": {
        "name": "Nitrium Decomposition",
        "inputs": ["Nitrium"],
        "outputs": ["Hydrogen", "Nitrogen"],
        "needs": ["Oxygen"],
        "energy": "exothermic",
        "summary": "Below 343 K (70 °C), when there is any Oxygen around, Nitrium breaks down into Hydrogen and Nitrogen.",
        "tips": "Filter all the Oxygen out and it can be stored cold.",
    },
    "PluoxiumProduction": {
        "name": "Pluoxium Production (Tritium)",
        "inputs": ["CarbonDioxide", "Oxygen", "Tritium"],
        "outputs": ["Pluoxium", "Hydrogen"],
        "energy": "exothermic",
        "summary": "Between 50 K and 0 °C, 2 parts Carbon Dioxide and 1 part Oxygen become 2 parts Pluoxium. Each mole costs only 0.01 Tritium.",
        "tips": "A good use for the station's waste CO₂. Up to 5 mol per cycle in each pipe network or tile.",
    },
    "PluoxiumRadiationProduction": {
        "name": "Pluoxium Production (Radiation)",
        "inputs": ["CarbonDioxide", "Oxygen"],
        "outputs": ["Pluoxium"],
        "energy": "exothermic",
        "summary": "The same as above without Tritium, when something radioactive is close enough to the chamber.",
        "tips": "The sandbox has no radiation, so this one can't be tried there.",
    },
    "MetalHydrogenReaction": {
        "name": "Metal Hydrogen",
        "inputs": ["Hydrogen", "BZ"],
        "outputs": [],
        "energy": "neutral",
        "summary": "In a room below 273 K and above 10,000 kPa, 300 mol Hydrogen and 50 mol BZ have a chance to become a bar of metal hydrogen. The colder and denser, the better the chance.",
        "tips": "It doesn't happen inside pipes or canisters.",
    },
    "HyperNobliumProduction": {
        "name": "Hyper-Noblium Production",
        "inputs": ["Nitrogen", "Tritium"],
        "outputs": ["HyperNoblium"],
        "energy": "exothermic",
        "summary": "Between 2.7 K and 15 K, 10 Nitrogen and 5 Tritium become 1 Hyper-Noblium, with an enormous amount of heat. BZ in the mix lowers both the Tritium it needs and the heat it gives.",
        "tips": "Without BZ it heats itself out of its window at once. A Hellfire Freezer reaches 13.15 K.",
    },
    "HalonOxygenAbsorption": {
        "name": "Halon Oxygen Absorption",
        "inputs": ["Halon", "Oxygen"],
        "outputs": ["CarbonDioxide"],
        "energy": "endothermic",
        "summary": "Above 100 °C, 1 Halon removes 20 Oxygen and leaves 2.5 Carbon Dioxide.",
        "tips": "Puts out fires by taking away their oxygen, so the room needs fresh air after it.",
    },
    "ZaukerProduction": {
        "name": "Zauker Production",
        "inputs": ["Nitrium", "HyperNoblium"],
        "outputs": ["Zauker"],
        "energy": "endothermic",
        "summary": "Between 50,000 K and 75,000 K, Nitrium becomes the same amount of Zauker, with a trace of Hyper-Noblium.",
        "tips": "Keep Hyper-Noblium under 5 mol, or it stops the reaction itself.",
    },
    "ZaukerDecomposition": {
        "name": "Zauker Decomposition",
        "inputs": ["Zauker"],
        "outputs": ["Oxygen", "Nitrogen"],
        "needs": ["Nitrogen"],
        "energy": "exothermic",
        "summary": "At any temperature, Zauker that touches Nitrogen breaks down into 30% Oxygen and 70% Nitrogen, up to 20 mol per cycle.",
        "tips": "That makes Nitrogen the way to clean up a Zauker leak.",
    },
    "ProtoNitrateProduction": {
        "name": "Proto-Nitrate Production",
        "inputs": ["Hydrogen", "Pluoxium"],
        "outputs": ["ProtoNitrate"],
        "energy": "exothermic",
        "summary": "Between 5,000 K and 10,000 K, 2 Hydrogen and 0.2 Pluoxium become 2.2 Proto-Nitrate.",
        "tips": "No heater gets that hot. Use the heat of a Tritium fire.",
    },
    "ProtoNitrateAlternateProduction": {
        "name": "Proto-Nitrate Production (Ulnitranium)",
        "inputs": ["Hydrogen", "Ulnitranium"],
        "outputs": ["ProtoNitrate"],
        "energy": "exothermic",
        "summary": "Starlight's other way: the same reaction with Ulnitranium in place of Pluoxium.",
        "tips": "Useful when you have more Nitrous Oxide than Carbon Dioxide.",
    },
    "ProtoNitrateBZConversionReaction": {
        "name": "BZ Conversion",
        "inputs": ["BZ"],
        "outputs": ["Nitrogen", "Helium", "Plasma"],
        "needs": ["ProtoNitrate"],
        "energy": "endothermic",
        "summary": "Between 260 K and 280 K, Proto-Nitrate turns 1 BZ into 1.6 Helium, 0.8 Plasma and 0.4 Nitrogen, and isn't used up.",
        "tips": "The only reaction that makes Helium.",
    },
    "UlnitraniumProduction": {
        "name": "Ulnitranium Production (Tritium)",
        "inputs": ["NitrousOxide", "Nitrogen", "Tritium"],
        "outputs": ["Ulnitranium", "Hydrogen"],
        "energy": "exothermic",
        "summary": "Only on Starlight. Between 50 K and 0 °C, 2 parts Nitrous Oxide and 1 part Nitrogen become 2 parts Ulnitranium. Each mole costs only 0.01 Tritium.",
        "tips": "Works just like Pluoxium: up to 5 mol per cycle in each pipe network or tile.",
    },
    "UlnitraniumRadiationProduction": {
        "name": "Ulnitranium Production (Radiation)",
        "inputs": ["NitrousOxide", "Nitrogen"],
        "outputs": ["Ulnitranium"],
        "energy": "exothermic",
        "summary": "The same as above without Tritium, when something radioactive is close enough to the chamber.",
        "tips": "The sandbox has no radiation, so this one can't be tried there.",
    },
    "ZXAProduction": {
        "name": "ZXA Production",
        "inputs": ["BZ", "NitrousOxide", "WaterVapor"],
        "outputs": ["ZXA"],
        "energy": "exothermic",
        "summary": "Only on Starlight. Below 313 K (40 °C), 1 BZ, 0.44 Nitrous Oxide and 0.33 Water Vapor become 1 ZXA. Low pressure makes it faster. Above 3 parts BZ to 1 part N₂O, part of the N₂O is wasted.",
        "tips": "Start with as much N₂O as BZ, in a large volume at low pressure.",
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
    "PipeStraight": {"name": "Straight Pipe", "what": "Carries gas across one tile, on one of 5 layers.", "when": "For every straight run. Pipes also go under walls."},
    "PipeBend": {"name": "Bend Pipe", "what": "Turns a corner on the same layer.", "when": "To go around things, or to line up with a machine."},
    "PipeTJunction": {"name": "T-Junction", "what": "Joins three sides on the same layer.", "when": "To branch a main pipe into a room."},
    "PipeFourway": {"name": "4-Way Pipe", "what": "Joins all four sides on the same layer.", "when": "Where two pipes should mix. To cross without mixing, use two layers instead."},
    "PipeHalf": {"name": "Half Pipe", "what": "Connects on one side only.", "when": "To close the end of a pipe neatly."},
    "PipeManifold": {"name": "Pipe Manifold", "what": "Joins all 5 layers on its tile.", "when": "To move a pipe to another layer, or to join pipes from different layers."},
    "PressurePump": {"name": "Pressure Pump", "what": "Pushes gas through until the pipe after it reaches the pressure you set, up to 4500 kPa.", "when": "The everyday pump: distro lines, filling canisters, feeding a room."},
    "VolumetricPump": {"name": "Volume Pump", "what": "Moves a fixed volume per second, up to 200 L/s, until the pipe after it reaches 9000 kPa.", "when": "To empty a pipe fast, or to go past the Pressure Pump's 4500 kPa."},
    "ManualValve": {"name": "Manual Valve", "what": "Opens and closes by hand. Needs no power.", "when": "To cut off a line in an emergency, or to keep something closed until you are ready."},
    "SignalValve": {"name": "Signal Valve", "what": "A valve that opens and closes by a signal, from a button or a sensor.", "when": "To control a chamber from a distance."},
    "PressureValve": {"name": "Pneumatic Valve", "what": "Opens when the pipe on its control side has 101 kPa more than its outlet. Gas can go both ways.", "when": "To let one pipe's pressure decide when another one opens, without power."},
    "PressureRegulator": {"name": "Pressure Regulator", "what": "Lets gas out only when its inlet goes over the pressure you set.", "when": "As a safety release, so that a pipe or chamber never goes past a limit."},
    "PassiveGate": {"name": "Passive Gate", "what": "Lets gas flow one way, from more pressure to less. Needs no power.", "when": "To keep gas from flowing back into a tank."},
    "VentGas": {"name": "Air Vent", "what": "Fills a room from its pipe and stops at 101 kPa. Below 50 kPa it locks itself, so a hole in the hull can't drain the pipes.", "when": "One in every room, on the blue distro pipe. To refill an empty room, set the Air Alarm to Fill."},
    "VentScrubber": {"name": "Air Scrubber", "what": "Takes the gases you choose out of the air, or everything when set to siphon.", "when": "One in every room, on the red waste pipe."},
    "DualPortVent": {"name": "Dual-Port Vent", "what": "A vent with two pipes: one it blows from, and one it sucks into.", "when": "Where one machine has to fill and empty the same place, like an airlock."},
    "VentPassive": {"name": "Passive Vent", "what": "Joins a pipe to the air of its tile. Gas goes both ways until the pressures match. Needs no power.", "when": "For simple openings into space or into a chamber."},
    "OutletInjector": {"name": "Outlet Injector", "what": "Blows gas out of its pipe without stopping at 101 kPa. It goes on up to 9000 kPa.", "when": "For burn chambers, and for dumping waste into space."},
    "GasInletSiphon": {"name": "Inlet Siphon", "what": "Sucks in all the air on its tile and the four around it.", "when": "To empty a chamber quickly. It takes everything, so filter it afterwards."},
    "MixerGasVolumetric": {"name": "Volumetric Mixer", "what": "Mixes two gases by the share of pressure each one gives.", "when": "When both gases have the same temperature. If one is hotter, there will be less of it than you asked for."},
    "MixerGasMolar": {"name": "Molar Mixer", "what": "Mixes two gases by moles, whatever their temperature or pressure.", "when": "For exact mixes: 21% oxygen and 79% nitrogen for air, or 99% oxygen and 1% plasma for a Tritium burn."},
    "FilterGas": {"name": "Gas Filter", "what": "Sends the gases you choose out of its side, and everything else straight on.", "when": "To pull one gas out of a mix. A row of filters sorts a whole waste line."},
    "FilterGasInline": {"name": "Inline Gas Filter", "what": "Sits on a pipe that keeps going, and pulls the gases you choose out of its side. The rest stays in the pipe.", "when": "To take a product out of a loop while it goes on reacting."},
    "Radiator": {"name": "Heat Exchanger", "what": "Gas flows through it from one pipe to another and trades heat with the tile it is on, or with space.", "when": "To cool hot gas for free. A row of them in space works best."},
    "RadiatorBend": {"name": "Heat Exchanger Bend", "what": "A Heat Exchanger that turns a corner.", "when": "To fold a long row into a small area."},
    "InlineRadiator": {"name": "Inline Radiator", "what": "A pipe that trades heat with the tile it is on. Unlike the Heat Exchanger, it doesn't separate two pipes.", "when": "To cool or warm a line you already have."},
    "InlineRadiatorBend": {"name": "Inline Radiator Bend", "what": "An Inline Radiator that turns a corner.", "when": "To fold a long row into a small area."},
    "CanisterPort": {"name": "Canister Port", "what": "Joins a gas canister to the pipes.", "when": "Under every canister that feeds or stores something."},
    "GasTankSubfloor": {"name": "Subfloor Tank", "what": "A 750 L tank under the floor, more than 7 pipes' worth, with one connection.", "when": "To store more gas in a line, or to keep its pressure steady."},
    "PipeSensor": {"name": "Pipe Sensor", "what": "Reads the pressure, temperature and gases of the pipe it is on.", "when": "To watch a line from an air alarm or a monitoring console."},
    "AirSensor": {"name": "Air Sensor", "what": "Reads the air on its tile for an Air Alarm.", "when": "In large rooms and chambers, so the alarm knows about every corner."},
    "AirAlarm": {"name": "Air Alarm", "what": "Controls the vents and scrubbers linked to it: Filtering, Filtering (wide), Fill, Panic or None.", "when": "One in every room. In a leak, use Panic until the bad gas is gone, then Fill, then Filtering."},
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
    return re.sub(r"([a-z])([A-Z])", r"\1 \2", gas_id)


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
    used_in: dict[str, list[str]] = {g: [] for g in GAS_ORDER}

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
        needs = list(info.get("needs", []))
        outputs = list(info.get("outputs", []))
        for g in inputs + needs:
            if g in used_in and rid not in used_in[g]:
                used_in[g].append(rid)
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
            "needs": needs,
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
            "usedIn": used_in[gid],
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
