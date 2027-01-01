"""Graytider's chem: everything that can be made without ever getting into chemistry.

LOOT says where the ingredients are found without a job's access. What each thing gives is read from the game, and every
amount in the recipes of GOOD_STUFF is worked out by mixing them the way the game does, so none is typed in by hand.
"""
from __future__ import annotations

import json
import math
from fractions import Fraction
from pathlib import Path

from PIL import Image, ImageColor

import chem
import grinder
import items
from chem import MAX_ITERATIONS, ROOM_TEMP, Solver
from entities import Entities

MICROWAVE = 373.15  # What a microwave heats food and drinks up to, at most.
HANDS = {"Stir", "Shake", "Centrifuge"}  # A spoon or pen, an MRE flask and the paper centrifuge.

# Where a tider finds things. Each place: how it is said, its picture, and what it has that chemistry can use.
# The vending machines are the ones with no access lock. "grow" is for seeds, which give the plant's own amounts.
PLACES = {
    "nanomed": ("NanoMed Civilian", "Structures/Machines/VendingMachines/medical.rsi/off-civilian.png",
                "The public medicine machine. The small one on the wall has the inaprovaline too."),
    "autodrobe": ("AutoDrobe", "Structures/Machines/VendingMachines/theater.rsi/off.png", "The costume machine, by the theater."),
    "condiments": ("Condiment station", "Structures/Machines/VendingMachines/condiments.rsi/off.png", "By the bar or the kitchen counter."),
    "servitor": ("MegaSeed Servitor", "Structures/Machines/VendingMachines/seeds.rsi/off.png",
                 "The seed machine with no lock. You grow the rest."),
    "drinks": ("Drink machines", "Structures/Machines/VendingMachines/cola.rsi/off.png", "Any hallway."),
    "coffee": ("Solar's Best Hot Drinks", "Structures/Machines/VendingMachines/coffee.rsi/off.png", "Any hallway."),
    "vendomat": ("Vendomat", "Structures/Machines/VendingMachines/vendomat.rsi/off.png", "Near tool storage, and the YouTool has cable too."),
    "maint": ("Maintenance lockers", "Structures/Storage/closet.rsi/generic.png", "Pure luck. Open every single one."),
    "closets": ("Emergency and tool closets", "Structures/Storage/closet.rsi/emergency_door.png", "On the walls of every hallway."),
    "kitchen": ("Chef's closet", "Structures/Storage/closet.rsi/generic.png", "In the kitchen. Ask the chef, or be quick."),
    "tanks": ("Tanks, sinks and toilets", "Structures/Storage/tanks.rsi/watertank-2.png", "Everywhere. Free. Mostly clean."),
    "cisterns": ("Toilet cisterns", "Structures/Furniture/toilet.rsi/disposal.png", "Pry the lid off with a crowbar. People hide things."),
    "you": ("Yourself", "Mobs/Species/Human/parts.rsi/torso_m.png", "A syringe from the NanoMed and a brave face."),
}
LOOT = {
    "nanomed": ["ChemistryBottleInaprovaline", "ChemistryBottleEpinephrine", "PillTricordrazine", "PillIron", "PillCopper",
                "PillPotassiumIodide"],
    "autodrobe": ["FoodPoppy"],
    "condiments": ["FoodCondimentPacketSalt", "FoodCondimentPacketSugar", "FoodCondimentPacketPepper", "FoodCondimentPacketKetchup",
                   "FoodCondimentPacketMustard", "FoodCondimentPacketSoy", "FoodCondimentPacketHotsauce", "FoodCondimentPacketColdsauce",
                   "FoodCondimentPacketBbq", "FoodCondimentPacketAstrotame", "FoodCondimentPacketHorseradish", "FoodCondimentPacketCornoil"],
    "drinks": ["DrinkColaCan", "DrinkIcedTeaCan", "DrinkSolDryCan", "DrinkSodaWaterCan", "DrinkSpaceMountainWindCan", "DrinkEnergyDrinkCan",
               "DrinkLemonLimeCan", "DrinkStarkistCan"],
    "coffee": ["DrinkHotCoffee", "DrinkTeacup", "DrinkGreenTea", "DrinkHotCoco"],
    "vendomat": ["PowerCellSmallPrinted", "CableApcStack1"],
    "maint": ["Flare", "SheetGlass1", "SheetSteel1", "SheetPlastic1", "MaterialCloth1", "MaterialWoodPlank1", "MaterialCardboard1",
              "SheetPlasteel1", "PowerCellMedium", "PillNitrogen10", "PillHydrogen10", "PillDylovene", "DrinkSpaceLube", "DrinkSpaceGlue",
              "SoapNT", "Soap", "PlushieLizard", "PlushieLizardInversed", "PlushieBee", "PlasticBanana", "DrinkMopwataBottleRandom"],
    "closets": ["PillDexalin"],
    "kitchen": ["ReagentContainerSugar", "ReagentContainerFlour", "DrinkMilkCarton", "DrinkSoyMilkCarton", "FoodCondimentBottleEnzyme"],
    "tanks": ["WaterTankFull", "WeldingFuelTankFull", "ToiletDirtyWaterFilled"],
    "cisterns": ["ChemistryBottleUnstableMutagen"],
}
# What to plant: the seed packet and what grows from it.
SEEDS = {
    "AloeSeeds": "FoodAloe", "AmbrosiaVulgarisSeeds": "FoodAmbrosiaVulgaris", "AppleSeeds": "FoodApple", "BananaSeeds": "FoodBanana",
    "BerrySeeds": "FoodBerries", "CarrotSeeds": "FoodCarrot", "CherrySeeds": "FoodCherry", "ChiliSeeds": "FoodChiliPepper",
    "CinnamonSeeds": "FoodCinnamonStick", "CornSeeds": "FoodCorn", "GalaxythistleSeeds": "FoodGalaxythistle", "GarlicSeeds": "FoodGarlic",
    "GrapeSeeds": "FoodGrape", "LemonSeeds": "FoodLemon", "LimeSeeds": "FoodLime", "LingzhiSeeds": "FoodLingzhi", "MintSeeds": "FoodMintLeaf",
    "OatSeeds": "OatBushel", "OrangeSeeds": "FoodOrange", "PeaSeeds": "FoodPeaPod", "PineappleSeeds": "FoodPineapple",
    "PoppySeeds": "FoodPoppy", "PumpkinSeeds": "FoodPumpkin", "ResinferaSeeds": "FoodResinfera", "RiceSeeds": "RiceBushel",
    "SoybeanSeeds": "FoodSoybeans", "SugarcaneSeeds": "Sugarcane", "TomatoSeeds": "FoodTomato", "WatermelonSeeds": "FoodWatermelon",
    "WheatSeeds": "WheatBushel",
}
BLOOD = 15  # What the free syringe draws.

# The tools, all handmade or from a machine with no lock: what they are made of is from the crafting graphs.
TOOLS = [
    {"id": "MortarAndPestleMakeshift", "does": "Grinds", "how": "5 wood planks, then carve it with any blade.",
     "note": "Holds 30u, one thing at a time, 6 seconds each.", "parts": [["MaterialWoodPlank1", 5], ["KnifePlastic", 1]]},
    {"id": "HandheldJuicerMakeshift", "does": "Juices", "how": "4 wood planks and 2 plastic, then a blade.",
     "note": "Holds 30u. For fruit, and for plushies, if you are that kind of person.",
     "parts": [["MaterialWoodPlank1", 4], ["SheetPlastic1", 2], ["KnifePlastic", 1]]},
    {"id": "HandheldMixerPaperCentrifuge", "does": "Spins", "how": "2 metal rods, 15 cable, 2 vials and 2 sheets of paper.",
     "note": "Holds 30u, 10 seconds a go. The vials are the hard part: look on the tables around medbay and in maintenance.",
     "parts": [["PartRodMetal1", 2], ["CableApcStack1", 15], ["ChemistryEmptyVial", 2], ["Paper", 2]]},
    {"id": "KitchenMicrowave", "does": "Heats", "how": "Any microwave. Every station has a few outside the kitchen.",
     "note": "Put the open container in and run it. It stops at about 373 K.", "parts": []},
    {"id": "SpoonPlastic", "does": "Stirs", "how": "Plastic spoon from the condiment station. A pen works too.",
     "note": "Use it on the container. That's all there is to it.", "parts": []},
    {"id": "DrinkMREFlask", "does": "Shakes", "how": "MRE flask from the Sustenance Vendor.",
     "note": "It comes full of water, 60u. Empty it first, unless you need the water.", "parts": []},
    {"id": "ChemistryEmptyBottle01", "does": "Holds 30u", "how": "Box of bottles, three in every NanoMed Civilian.",
     "note": "Need a bigger one? Buckets hold 360u, and nobody locks the janitor's.", "parts": []},
]

BRUISES, TROUBLE = "Keeps you standing", "Makes you a problem"
# The ones worth the walk. Each step is its words and what it does to the pot:
#   ("add", thing, count) grinds or pours things in, ("juice", thing, count) juices them, ("put", chemical, amount) pours some
#   of it, ("spin",), ("stir",), ("heat", kelvin) and ("other",) to start a second pot, ("join",) to pour it into the first.
GOOD_STUFF = [
    {"id": "poppy", "title": "Poppy paste", "makes": "Bicaridine", "section": BRUISES, "tools": ["MortarAndPestleMakeshift"],
     "why": "Cuts, bruises, toolbox-shaped dents.",
     "grab": [("FoodPoppy", 1, "autodrobe")],
     "steps": [("Get the poppy out of the AutoDrobe. It's with the costumes.", ()),
               ("Grind it. Drink it.", ("add", "FoodPoppy", 1))],
     "tip": "Only one poppy per machine. The seed machine sells poppy seeds if you have the patience."},
    {"id": "tricord", "title": "Double the cure-all", "makes": "Tricordrazine", "section": BRUISES, "tools": ["MortarAndPestleMakeshift"],
     "why": "Heals a bit of everything. The one to carry.",
     "grab": [("ChemistryBottleInaprovaline", 1, "nanomed"), ("PillDylovene", 1, "maint")],
     "steps": [("Grind the dylovene pill.", ("add", "PillDylovene", 1)),
               ("Pour in 20u from the inaprovaline bottle. Done.", ("put", "Inaprovaline", 20))],
     "tip": "No dylovene pill? The NanoMed has tricordrazine pills, already made. Make your own dylovene below."},
    {"id": "dylovene", "title": "Banana antidote", "makes": "Dylovene", "section": BRUISES,
     "tools": ["HandheldJuicerMakeshift", "HandheldMixerPaperCentrifuge", "MortarAndPestleMakeshift"],
     "why": "Poison, toxins, whatever that burger was.",
     "grab": [("FoodBanana", 2, "servitor"), ("SheetGlass1", 1, "maint"), ("PillNitrogen10", 1, "maint")],
     "steps": [("Juice 2 bananas.", ("juice", "FoodBanana", 2)),
               ("Spin the juice. It splits into sugar and potassium.", ("spin",)),
               ("Grind 1 glass and add it.", ("add", "SheetGlass1", 1)),
               ("Grind the nitrogen pill and add it.", ("add", "PillNitrogen10", 1))],
     "tip": "The sugar left in it does nothing bad."},
    {"id": "kelotane", "title": "Rag and glass burn mix", "makes": "Kelotane", "section": BRUISES,
     "tools": ["MortarAndPestleMakeshift", "HandheldMixerPaperCentrifuge"], "why": "Burns. Welder accidents. Not reading the sign.",
     "grab": [("MaterialCloth1", 1, "maint"), ("Water", 20, "tanks"), ("SheetGlass1", 1, "maint")],
     "steps": [("Grind 1 cloth into fiber.", ("add", "MaterialCloth1", 1)),
               ("Add 20u of water. That's a full 30u.", ("put", "Water", 20)),
               ("Spin it. Cloth and water come out as carbon and sugar.", ("spin",)),
               ("Grind 1 glass and add it.", ("add", "SheetGlass1", 1))],
     "tip": "In a hurry? The NanoMed sells aloe cream."},
    {"id": "bicar", "title": "Stretched bicaridine", "makes": "Bicaridine", "section": BRUISES,
     "tools": ["MortarAndPestleMakeshift", "HandheldMixerPaperCentrifuge"], "why": "When somebody already took the poppy.",
     "grab": [("MaterialCloth1", 1, "maint"), ("Water", 20, "tanks"), ("ChemistryBottleInaprovaline", 1, "nanomed")],
     "steps": [("Grind 1 cloth into fiber.", ("add", "MaterialCloth1", 1)),
               ("Add 20u of water and spin it.", ("put", "Water", 20), ("spin",)),
               ("Pour in 6u of inaprovaline. Use 5u and 1u.", ("put", "Inaprovaline", 6))],
     "tip": "One bottle does five of these."},
    {"id": "saline", "title": "Salt water", "makes": "Saline", "section": BRUISES, "tools": [],
     "why": "Tops your blood back up after the bleeding stops.",
     "grab": [("FoodCondimentPacketSalt", 5, "condiments"), ("Water", 20, "tanks")],
     "steps": [("Put 20u of water in a bottle.", ("put", "Water", 20)),
               ("Empty 5 salt packets into it.", ("add", "FoodCondimentPacketSalt", 5))],
     "tip": "It doesn't stop the bleeding. Gauze does, same machine as the bottles."},
    {"id": "aloe", "title": "Aloe mash", "makes": "Dermaline", "section": BRUISES, "tools": ["MortarAndPestleMakeshift"],
     "why": "The good burn medicine, off a plant.",
     "grab": [("AloeSeeds", 1, "servitor")],
     "steps": [("Plant the aloe. Soil is 10 wood planks and a mushroom off the maintenance floor.", ()),
               ("Water it, wait, pick it.", ()), ("Grind what you picked.", ("grow", "AloeSeeds", 5))],
     "tip": "That's from 5 aloe, straight off a new plant. Feed the plant and each one gives more."},
    {"id": "smoke", "title": "Smoke bomb", "makes": "", "what": "A cloud of smoke", "section": TROUBLE,
     "tools": ["HandheldJuicerMakeshift", "HandheldMixerPaperCentrifuge", "MortarAndPestleMakeshift"],
     "why": "Nobody saw anything.", "bang": "Smoke",
     "grab": [("FoodBanana", 2, "servitor"), ("SheetPlastic1", 2, "maint")],
     "steps": [("Juice 2 bananas and spin the juice. That's your sugar and potassium.", ("juice", "FoodBanana", 2), ("spin",)),
               ("Grind 2 plastic somewhere else. That's the phosphorus.", ("other",), ("add", "SheetPlastic1", 2)),
               ("Pour one into the other when you want the smoke. It starts at once.", ("join",))],
     "tip": "Whatever else is in the pot ends up in the cloud, and in everyone who breathes it."},
    {"id": "bang", "title": "Banana bomb", "makes": "", "what": "An explosion", "section": TROUBLE,
     "tools": ["HandheldJuicerMakeshift", "HandheldMixerPaperCentrifuge"], "why": "Potassium meets water.", "bang": "PotassiumExplosion",
     "grab": [("FoodBanana", 3, "servitor"), ("Water", 15, "tanks")],
     "steps": [("Juice 3 bananas and spin the juice.", ("juice", "FoodBanana", 3), ("spin",)),
               ("Put 15u of water in something else.", ("other",), ("put", "Water", 15)),
               ("Pour them together. Not while you're holding it.", ("join",))],
     "tip": "Know the station's rules before you blow up a hallway. Being a tider isn't a reason."},
    {"id": "lube", "title": "Hallway ice rink", "makes": "SpaceLube", "section": TROUBLE, "tools": ["MortarAndPestleMakeshift", "KitchenMicrowave"],
     "why": "For people who run in the corridors.",
     "grab": [("PillIron", 1, "nanomed"), ("SheetGlass1", 1, "maint"), ("Flare", 2, "maint"), ("Water", 10, "tanks")],
     "steps": [("Grind the iron pill and 1 glass.", ("add", "PillIron", 1), ("add", "SheetGlass1", 1)),
               ("Microwave it. Iron and silicon only join up when they're hot.", ("heat", 340)),
               ("Add 10u of water.", ("put", "Water", 10)),
               ("Grind 2 flares, one at a time, and add them. You want their oxygen.", ("add", "Flare", 1), ("add", "Flare", 1))],
     "tip": "It's dirty and it still slips. Space lube tubes turn up in maintenance lockers, 60u each, so check first."},
    {"id": "napalm", "title": "Bad idea", "makes": "Napalm", "section": TROUBLE,
     "tools": ["HandheldMixerPaperCentrifuge", "MortarAndPestleMakeshift"], "why": "It burns. That's the whole pitch.",
     "grab": [("WeldingFuel", 45, "tanks"), ("SheetPlastic1", 3, "maint")],
     "steps": [("Spin 30u of welding fuel. Half of it turns into ethanol.", ("put", "WeldingFuel", 30), ("spin",)),
               ("Add 15u more welding fuel.", ("put", "WeldingFuel", 15)),
               ("Grind 3 plastic for the oil and add it.", ("add", "SheetPlastic1", 3))],
     "tip": "Keep it away from the welder you're holding."},
    {"id": "cleaner", "title": "Janitor's best friend", "makes": "SpaceCleaner", "section": TROUBLE, "tools": ["MortarAndPestleMakeshift", "KitchenMicrowave"],
     "why": "Cleans blood. No questions asked.",
     "grab": [("PillHydrogen10", 3, "maint"), ("PillNitrogen10", 1, "maint"), ("Water", 40, "tanks")],
     "steps": [("Grind 3 hydrogen pills and 1 nitrogen pill.", ("add", "PillHydrogen10", 3), ("add", "PillNitrogen10", 1)),
               ("Microwave it until it turns into ammonia, right at the top of what a microwave does.", ("heat", 371)),
               ("Add 40u of water.", ("put", "Water", 40))],
     "tip": "Bring a bucket: it makes more than a bottle holds."},
]
# Nothing to mix: open the machine and take it.
SHELF = [
    ("ChemistryBottleInaprovaline", "nanomed", "3 bottles. Keeps you breathing in crit."),
    ("ChemistryBottleEpinephrine", "nanomed", "3 bottles. Gets you up out of crit."),
    ("PillTricordrazine", "nanomed", "2 canisters. A bit of everything."),
    ("Brutepack", "nanomed", "For bruises and cuts, used straight on the body."),
    ("AloeCream", "nanomed", "For burns, same way."),
    ("PillDexalin", "closets", "For when the air is gone."),
]
SECTIONS = ["Patch-up", "Poisons and worse", "Bangs, smoke and mess", "Drinks", "Food and things", "Plant food", "Parts for other recipes"]
_SECTION_OF = {"Medicine": "Patch-up", "Toxins": "Poisons and worse", "Narcotics": "Poisons and worse", "Botanical": "Plant food",
               "Drinks": "Drinks", "Foods": "Food and things"}
_DRINKS = {"drinks.yml", "alcohol.yml", "soda.yml"}  # Most drinks are in no group: the file says it.
_BANGS = {"WehHewExplosion", "PotassiumExplosion", "Smoke", "Napalm", "Phlogiston", "SpaceLube", "SpaceCleaner"}
_NAMES = {"WehHewExplosion": "Weh meets Hew", "PotassiumExplosion": "Potassium bomb", "Smoke": "Smoke"}


def react(solver: Solver, pot: dict[str, Fraction], how: str = "", temp: float = ROOM_TEMP) -> tuple[dict[str, Fraction], list[str]]:
    """What is in the pot once it settles, and the reactions that went off, in order."""
    pot, went = dict(pot), []
    for _ in range(MAX_ITERATIONS):
        for r in solver.reactions:  # Already in the game's order.
            if set(r["mixer"]) - {how} or not r["need"] or not r["min_temp"] <= temp <= r["max_temp"]:
                continue
            if any(k not in pot for k in (*r["need"], *r["catalysts"])):
                continue
            units = min(pot[k] / v for k, v in r["need"].items())
            units = Fraction(math.floor(units)) if r["quantized"] else Fraction(math.floor(units * 100), 100)
            if not units:
                continue
            for k, v in r["need"].items():
                pot[k] -= v * units
                if not pot[k]:
                    del pot[k]
            for k, v in r["products"].items():
                pot[k] = pot.get(k, Fraction(0)) + v * units
            went.append(r["id"])
            break
        else:
            break
    return pot, went


class Tide:
    def __init__(self, resources: Path, solver: Solver):
        self.solver, self.textures = solver, resources / "Textures"
        self.entities = Entities(resources)
        self.plants = self._plants()
        self.sources = self._sources()

    # ---------------------------------------------------------- what things give

    def contents(self, eid: str, name: str = "") -> list[list]:
        """What is inside a thing, or in the one of its solutions that has this name."""
        parts = self.entities.parts(eid)
        holders = {**((parts.get("SolutionContainerManager") or {}).get("solutions") or {})}
        if "Solution" in parts:
            holders[parts["Solution"].get("id", "solution")] = parts["Solution"].get("solution") or {}
        totals: dict[str, float] = {}
        for key, holder in holders.items():
            for entry in (holder or {}).get("reagents") or () if not name or key == name else ():
                totals[entry["ReagentId"]] = totals.get(entry["ReagentId"], 0) + float(entry["Quantity"])
        return [[k, v] for k, v in totals.items()]

    def juice(self, eid: str) -> list[list]:
        held = (self.entities.parts(eid).get("Extractable") or {}).get("juiceSolution") or {}
        return [[entry["ReagentId"], float(entry["Quantity"])] for entry in held.get("reagents") or ()]

    def gives(self, eid: str) -> tuple[str, list[list]]:
        """How a thing is used up, and what comes out of it."""
        name = (self.entities.parts(eid).get("Extractable") or {}).get("grindableSolutionName")
        if name and (ground := self.contents(eid, name)):
            return "grind", ground
        if juice := self.juice(eid):
            return "juice", juice
        return "pour", self.contents(eid)

    def _plants(self) -> dict[str, dict[str, float]]:
        """What one fruit of a new plant holds, by seed packet."""
        found = {}
        for seeds, fruit in SEEDS.items():
            plant = self.entities.parts(self.entities.parts(seeds)["Seed"]["plantId"])
            potency = float((plant.get("Plant") or {}).get("potency", 1))
            held = (plant.get("PlantChemicals") or {}).get("chemicals") or {}
            found[seeds] = {}
            for reagent, rule in held.items():
                grown = potency / float(rule["potencyDivisor"]) if rule.get("potencyDivisor") else 0
                found[seeds][reagent] = round(min(float(rule.get("max", 0)), float(rule.get("min", 0)) + grown), 2)
            if fruit not in (plant.get("PlantData") or {}).get("productPrototypes", ()):
                raise ValueError(f"{seeds} does not grow {fruit}")
        return found

    def _sources(self) -> dict[str, list[dict]]:
        """Where each chemical is got without mixing anything: the best of each place, the easiest places first."""
        found: dict[str, list[dict]] = {}

        def add(reagent: str, how: str, eid: str, amount: float, place: str, rest: list[str]) -> None:
            if amount >= 0.5:
                found.setdefault(reagent, []).append({"how": how, "item": eid, "u": round(amount, 2), "place": place, "with": rest})
        for place, things in LOOT.items():
            for eid in things:
                how, out = self.gives(eid)
                if not out:
                    raise ValueError(f"{eid} holds nothing")
                for reagent, amount in out:
                    add(reagent, how, eid, amount, place, [r for r, _ in out if r != reagent])
        add("Blood", "draw", "Syringe", BLOOD, "you", [])
        for seeds, held in self.plants.items():
            juice = dict(self.juice(SEEDS[seeds]))
            for reagent, amount in held.items():
                add(reagent, "grow", seeds, amount, "servitor", [r for r in held if r != reagent])
            for reagent, amount in juice.items():
                add(reagent, "juice", SEEDS[seeds], amount, "servitor", [r for r in juice if r != reagent])
        order = {place: n for n, place in enumerate(["tanks", "nanomed", "autodrobe", "condiments", "drinks", "coffee", "vendomat", "closets", "maint",
                                                    "servitor", "kitchen", "cisterns", "you"])}
        for reagent, ways in found.items():
            ways.sort(key=lambda way: (order[way["place"]], -way["u"] / (1 + len(way["with"]) / 3)))
            best: dict[str, dict] = {}
            for way in ways:  # One thing a place is enough to go by.
                best.setdefault(way["place"], way)
            found[reagent] = list(best.values())[:1 if reagent == "Water" else 3]
        return found

    # ------------------------------------------------------------- what can be made

    def reachable(self) -> list[dict]:
        """Every reaction whose ingredients are found, or made by another one, with the tools a tider has."""
        have, left, done = set(self.sources), [r for r in self.solver.reactions if r["need"]], []
        able = [r for r in left if not set(r["mixer"]) - HANDS and r["min_temp"] <= MICROWAVE and r["max_temp"] >= ROOM_TEMP]
        while True:
            new = [r for r in able if r not in done and have.issuperset((*r["need"], *r["catalysts"]))]
            if not new:
                return done
            done += new
            have.update(p for r in new for p in r["products"])

    def cook(self, recipe: dict) -> tuple[list[dict[str, Fraction]], dict[str, Fraction], list[str]]:
        """Follows a recipe of GOOD_STUFF: what is in the pot after each step, at the end, and the reactions that went off."""
        pots: list[dict[str, Fraction]] = [{}]
        went, after = [], []

        def pour(new) -> None:
            for reagent, amount in new:
                pots[-1][reagent] = pots[-1].get(reagent, Fraction(0)) + Fraction(str(amount))
            settle()

        def settle(how: str = "", temp: float = ROOM_TEMP) -> None:
            pots[-1], seen = react(self.solver, pots[-1], how, temp)
            went.extend(seen)
        for _, *acts in recipe["steps"]:
            for act in filter(None, acts):
                match act:
                    case "add", thing, count:
                        pour([(r, q * count) for r, q in self.gives(thing)[1]])
                    case "juice", thing, count:
                        pour([(r, q * count) for r, q in self.juice(thing)])
                    case "grow", seeds, count:
                        pour([(r, q * count) for r, q in self.plants[seeds].items()])
                    case "put", reagent, amount:
                        pour([(reagent, amount)])
                    case "spin",:
                        if sum(pots[-1].values()) > 30:
                            raise ValueError(f"{recipe['id']}: {float(sum(pots[-1].values()))}u does not fit in the paper centrifuge")
                        settle("Centrifuge")
                    case "heat", kelvin:
                        settle("", kelvin)
                    case "other",:
                        pots.append({})
                    case "join",:
                        pour(list(pots.pop().items()) if len(pots) > 1 else [])
            after.append(dict(pots[-1]))
        return after, pots[-1], went


def _tile(textures: Path, credit, name: str, tint: str = "", dim: float = 1) -> Image.Image:
    credit(textures / name)
    image = Image.open(textures / name).convert("RGBA").crop((0, 0, 32, 32))
    if tint or dim != 1:
        r, g, b = ImageColor.getrgb(tint or "#fff")
        image = Image.merge("RGBA", [band.point(lambda v, c=c: int(v * c / 255 * dim)) for band, c in
                                     zip(image.split()[:3], (r, g, b))] + [image.split()[3]])
    return image


def scrawl(textures: Path, credit, words: str, colour: str) -> Image.Image:
    """Words in the game's own crayon letters, set close like someone in a hurry."""
    marks = {"'": None, "!": "exclamationmark", "?": "questionmark"}
    letters, x = [], 0
    for n, c in enumerate(words.lower()):
        if c == " ":
            x += 9
        elif c == "'":  # Crayons have no apostrophe: a short stroke does.
            mark = Image.new("RGBA", (2, 4), colour)
            letters.append((mark, x, 8))
            x += 4
        else:
            mark = _tile(textures, credit, f"Effects/crayondecals.rsi/{marks.get(c, c)}.png", colour)
            box = mark.getbbox()
            letters.append((mark.crop((box[0], 0, box[2], 32)), x, (0, 1, -1, 0, 1)[n % 5]))
            x += box[2] - box[0] + 2
    image = Image.new("RGBA", (x, 34))
    for mark, left, drop in letters:
        image.alpha_composite(mark, (left, max(0, 1 + drop)))
    return image.crop((0, *image.getbbox()[1:2], x, image.getbbox()[3]))


def draw(textures: Path, folder: Path, credit) -> dict[str, str]:
    """The pictures of the den, put together from the game's sprites: a maintenance tunnel with its door boarded up."""
    def tile(name: str, tint: str = "", dim: float = 1) -> Image.Image:
        return _tile(textures, credit, name, tint, dim)
    wide, high = 26, 5
    scene = Image.new("RGBA", (wide * 32, high * 32), "#0c0b0a")
    for x in range(wide):
        scene.alpha_composite(tile("Structures/Walls/solid.rsi/full.png", dim=0.62), (x * 32, 0))
        scene.alpha_composite(tile("Structures/Walls/solid.rsi/full.png", dim=0.8), (x * 32, 32))
        for y in range(2, high):
            worn = (x * 7 + y * 3) % 11
            floor = "Tiles/plating_damaged.png" if worn == 4 else "Tiles/grating_maint.png" if y == 3 else "Tiles/plating.png"
            scene.alpha_composite(tile(floor, dim=0.72), (x * 32, y * 32))
            if worn in (1, 6, 9):
                scene.alpha_composite(tile(f"Decals/dirty.rsi/{('dirtheavy', 'dirt', 'rust')[worn % 3]}.png"), (x * 32, y * 32))
    door = wide // 2
    put = lambda name, x, y, tint="", dim=1.0: scene.alpha_composite(tile(name, tint, dim), (round(x * 32), round(y * 32)))
    for x in (door - 1, door):
        put("Structures/Doors/Airlocks/Standard/maint.rsi/closed.png", x, 1)
    put("Structures/barricades.rsi/barricade.png", door - 1, 1.05)
    put("Structures/barricades.rsi/barricade.png", door, 0.9)
    put("Structures/barricades.rsi/barricade.png", door - 0.5, 1.3)
    put("Structures/Wallmounts/signs.rsi/chem.png", door + 1.6, 0.85)
    put("Effects/crayondecals.rsi/nay.png", door + 1.6, 0.85, "#ff3b30")
    for name, x, y, tint in (
            ("Structures/Storage/closet.rsi/generic.png", door - 6.1, 1.35, ""), ("Structures/Storage/closet.rsi/generic.png", door - 5.1, 1.35, ""),
            ("Structures/Storage/tanks.rsi/watertank-2.png", door + 4.4, 1.5, ""), ("Structures/Machines/microwave.rsi/mw0.png", door - 3.6, 1.55, ""),
            ("Structures/Hydroponics/misc.rsi/soil.png", door + 6, 2, ""), ("Objects/Specific/Hydroponics/poppy.rsi/harvest.png", door + 6, 1.85, ""),
            ("Clothing/Uniforms/Jumpsuit/color.rsi/icon.png", door - 1.9, 2.4, "#9a9a9a"), ("Clothing/Mask/gas.rsi/icon.png", door - 1.1, 2.3, ""),
            ("Clothing/Hands/Gloves/Color/yellow.rsi/icon.png", door - 0.2, 2.6, ""), ("Objects/Tools/Toolboxes/toolbox_blue.rsi/icon.png", door + 1, 2.35, ""),
            ("Objects/Specific/Janitorial/soap.rsi/soap-4.png", door + 2.2, 2.75, ""),
            ("Objects/Specific/Kitchen/mortar_and_pestle.rsi/makeshift_icon.png", door - 3.2, 2.4, ""),
            ("Objects/Misc/fire_extinguisher.rsi/fire_extinguisher_closed.png", door + 3.1, 2.2, ""),
            ("Objects/Misc/flare.rsi/icon.png", door - 4.4, 2.6, "")):
        put(name, x, y, tint)
    for name, x, y, tint in (("toolbox", door - 8, 0.7, "#8fd0ff"), ("skull", door + 8.2, 0.7, "#ff8a7a"), ("arrow", door - 2.1, 0.6, "#ffd34d"),
                             ("face", door + 3.3, 0.5, "#b6f08a"), ("revolution", door - 10.4, 0.6, "#ff8a7a"), ("prolizard", door + 10.2, 0.6, "#8fe3a0"),
                             ("peace", door + 6.2, 0.45, "#ffd34d")):
        put(f"Effects/crayondecals.rsi/{name}.png", x, y, tint)
    pictures = {"scene": scene, "title": scrawl(textures, credit, "Graytider's chem", "#ffd34d"),
                "good": scrawl(textures, credit, "The good stuff", "#ff9a6b"), "tools": scrawl(textures, credit, "Build your own lab", "#8fd0ff"),
                "shelf": scrawl(textures, credit, "Just take it", "#b6f08a"), "raid": scrawl(textures, credit, "Where to look", "#ffd34d"),
                "rest": scrawl(textures, credit, "Everything else", "#ff8a7a")}
    dirt = Image.new("RGBA", (64, 64), "#15120f")  # The floor behind the whole page, nearly black.
    for x, y in ((0, 0), (32, 0), (0, 32), (32, 32)):
        dirt.alpha_composite(tile("Tiles/plating.png", dim=0.3), (x, y))
    pictures["dirt"] = dirt
    pictures |= {str(n): tile(f"Effects/crayondecals.rsi/{n}.png", "#c8321e") for n in range(1, 7)}
    found = {}
    for name, image in pictures.items():
        box = image.getbbox() if name.isdigit() else (0, 0, *image.size)
        image.crop(box).save(folder / f"tide-{name}.png", optimize=True)
        found[name] = [f"img/tide-{name}.png", box[2] - box[0], box[3] - box[1]]
    return found


def load_tide(resources: Path, guide, beakers, sprite, readable, slug, folder: Path, credit) -> dict:
    """Everything the page needs. The pictures go through the same door as the rest of the site's, credits and all."""
    tide = Tide(resources, guide.solver)
    solver, entities, textures = guide.solver, tide.entities, tide.textures
    things: dict[str, list] = {}

    def thing(eid: str) -> str:
        if eid not in things:
            path, tint = grinder._sprite_for(entities.parts(eid), textures)
            if eid == "Flare":  # Drawn in two halves in the game: its item picture has both.
                path = path.with_name("icon.png")
            things[eid] = [str(entities.field(eid, "name")).removeprefix("packet of "), sprite(path, tint)]
            if eid.startswith("Pill"):
                things[eid][0] = f"{guide.name(tide.contents(eid)[0][0]).lower()} pill"
            elif eid.startswith(("ChemistryBottle", "FoodCondimentPacket", "ReagentContainer")):
                things[eid][0] = guide.name(tide.contents(eid)[0][0]).lower() + {"C": " bottle", "F": " packet", "R": " bag"}[eid[0]]
        return eid

    def amounts(pot) -> list[list]:
        return [[k, round(float(v), 2)] for k, v in sorted(pot.items(), key=lambda part: -part[1]) if v > Fraction(1, 100)]
    for tool in TOOLS:
        thing(tool["id"])
        for part, _ in tool["parts"]:
            thing(part)
    used: set[str] = set()
    good = []
    for recipe in GOOD_STUFF:
        after, pot, went = tide.cook(recipe)
        if recipe["makes"] and recipe["makes"] not in pot:
            raise ValueError(f"{recipe['id']} makes no {recipe['makes']}: {amounts(pot)}")
        if recipe.get("bang") and recipe["bang"] not in went:
            raise ValueError(f"{recipe['id']} does nothing: {went}")
        for what, _, place in recipe["grab"]:
            if what in entities.docs:
                thing(what)
            else:
                used.add(what)
        used.update(pot, *after)
        row = {k: recipe[k] for k in ("id", "title", "makes", "section", "why", "tools", "tip", "grab") } | {
            "steps": [[words, amounts(pot_now)] for (words, *_), pot_now in zip(recipe["steps"], after)],
            "gives": amounts({} if recipe.get("bang") else pot)}
        if recipe["makes"]:
            fact = guide.facts.reagents[recipe["makes"]]
            row |= {"does": fact.short, "od": fact.overdose}
        else:
            row["what"] = recipe["what"]
        good.append(row)

    rest = []
    for r in tide.reachable():
        main = next(iter(r["products"]), "")
        row = {"id": slug(r["id"]), "need": [[k, float(v)] for k, v in r["need"].items()],
               "products": [[k, float(v)] for k, v in r["products"].items()]}
        used.update(r["need"], r["products"], r["catalysts"])
        if r["catalysts"]:
            row["with"] = sorted(r["catalysts"])
        if r["mixer"]:
            row["how"] = r["mixer"][0]
        if r["min_temp"] > ROOM_TEMP:
            row["heat"] = math.ceil(r["min_temp"])
        if r["id"] in items.MADE:
            row |= {"name": items.MADE[r["id"]], "section": "Food and things", "img": sprite(textures / items.PICTURES[r["id"]]),
                    "page": f"made/{slug(r['id'])}"}
        elif main:
            fact = guide.facts.reagents.get(main)
            row |= {"name": guide.name(main), "section": "Drinks" if solver.groups[main][1] in _DRINKS else _SECTION_OF.get(solver.groups[main][0], SECTIONS[-1]),
                    "about": fact.short if fact else ""}
            if "Centrifuge" in r["mixer"]:
                row |= {"name": f"Spun {guide.name(next(iter(r['need'])))}", "section": SECTIONS[-1], "page": f"spin/{slug(r['id'])}",
                        "about": "Splits into " + ", ".join(guide.name(k) for k in r["products"])}
                row["img"] = beakers(guide.colour(next(iter(r["need"]))))
            elif view := next((v for v, known in (("auto", guide.automatic), ("book", guide.stepped)) if main in known), ""):
                row["page"] = f"{view}/{slug(main)}"
        if r["id"] in _BANGS:
            row["section"] = "Bangs, smoke and mess"
        row["name"] = _NAMES.get(r["id"], row.get("name", r["id"]))
        rest.append(row)
    rest.sort(key=lambda row: (SECTIONS.index(row["section"]), row["name"].lower()))
    for ways in tide.sources.values():
        for way in ways:
            thing(way["item"])
    for eid, _, _ in SHELF:
        thing(eid)
    needed = {k for row in rest for k, _ in row["need"]} | {k for row in rest for k in row.get("with", ())}
    used |= {r for k in needed for way in tide.sources.get(k, ()) for r in way["with"]}
    made_by: dict[str, str] = {}
    for row in sorted(rest, key=lambda row: row.get("how") == "Centrifuge"):
        for k, _ in row["products"]:
            made_by.setdefault(k, row["id"])
    sprite(textures / "Clothing/Mask/gas.rsi/icon.png")  # The way in, on the first screen and at the top of every page.
    return {
        "good": good, "rest": rest, "sections": SECTIONS, "goodSections": [BRUISES, TROUBLE], "things": things, "tools": TOOLS,
        "places": {k: [name, sprite(textures / img), note] for k, (name, img, note) in PLACES.items()},
        "loot": {place: [thing(e) for e in things_] for place, things_ in LOOT.items()},
        "sources": {k: tide.sources[k] for k in sorted(needed) if k in tide.sources}, "madeBy": made_by,
        # Its own list, so that the rest of the site does not load what only this page names.
        "reagents": {r: [guide.name(r), readable(guide.colour(r)), beakers(guide.colour(r))] for r in sorted(used)},
        "shelf": [[thing(e), place, note] for e, place, note in SHELF],
        "den": draw(textures, folder, credit),
    }


if __name__ == "__main__":
    game, _ = chem.load_game_bundle()
    found = Tide(chem.RESOURCES, game)
    for good in GOOD_STUFF:
        after, pot, went = found.cook(good)
        print(good["id"], {k: round(float(v), 2) for k, v in pot.items()}, went)
    print(len(found.reachable()), "reactions")
    for reagent, ways in found.sources.items():
        print(reagent, [(w["how"], w["item"], w["u"], w["place"]) for w in ways])
