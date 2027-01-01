"""The Machines tab and the jug mixing guide: every machine that chemistry and plumbing use, what it does and how you get one.

What a machine is built from, where its board is printed and what it costs with the RPLD are read from the game. The rest is
written here, and the numbers in it are the ones the sandbox's engine runs with.
"""
from __future__ import annotations

import re
from pathlib import Path

import chem
import grinder
from chem import ROOM_TEMP, Solver
from entities import Entities

BY_HAND, HEAT, MAKE, MOVE = "Mixing and packing", "Heating and taking apart", "Plumbing: make and sort", "Plumbing: store and move"
SECTIONS = [BY_HAND, HEAT, MAKE, MOVE]
STATIONS = 28  # In the rotation on 26 December 2026. ON_MAP says how many have the machine when the round starts.
ON_MAP = {"ChemDispenser": 28, "BoozeDispenser": 28, "SodaDispenser": 28, "CoffeeDispenser": 22, "ChemMaster": 28, "ChemMaster1k": 0,
          "KitchenReagentGrinder": 28, "ReagentGrinderIndustrial": 1, "ChemistryHotplate": 28, "MachineCentrifuge": 27,
          "MachineElectrolysisUnit": 26, "BaseGasCondenser": 26, "KitchenMicrowave": 28, "PlumbingSmartDispenser": 23}
_PLUMBERS = "_Starlight/Structures/Piping/Plumbing/plumbers.rsi/"
_VENDING = "Structures/Machines/VendingMachines/"

# id: (section, name or "" for the game's, one line, what it does, good to know, picture or "" for the game's)
MACHINES: dict[str, tuple[str, str, str, list[str], list[str], str]] = {
    "ChemDispenser": (BY_HAND, "", "Fills a beaker with basic chemicals", [
        "Put a beaker in, pick an amount, press the chemicals.",
        "It makes iron, carbon, copper, hydrogen, oxygen, sugar, silicon and phosphorus out of power. The other 12 come from the 240u jugs inside it, and those run out."], [
        "Silicon and phosphorus cost 5 charge for each unit, the rest 2, and oxygen is free. A full medium cell has 720, and it charges 5 a second.",
        "It takes vials and beakers. Jugs go in its storage, not in the beaker slot.",
        "With its valve open, pipes draw from the beaker inside. They never draw from a vial."], "Structures/dispensers.rsi/industrial-working.png"),
    "ChemMaster": (BY_HAND, "", "Sorts a beaker and makes pills, patches and bottles", [
        "Put a beaker in and move what you want into its buffer. What you leave behind stays in the beaker, so it also cleans up a dirty mix.",
        "From the buffer it fills bottles, or makes pills of up to 20u and patches of up to 20u."], [
        "Nothing reacts in the buffer. It's the safe place for things that shouldn't meet.",
        "A pill canister and a patch pack hold 10 each.",
        "The buffer holds 10000u, and pipes can fill it: 40u every 2 seconds."], ""),
    "ChemMaster1k": (BY_HAND, "", "The old ChemMaster, for small pills", [
        "The same work as the ChemMaster 4000, with pills and patches of 5u at most."], ["Its buffer holds 500u."], ""),
    "KitchenReagentGrinder": (BY_HAND, "", "Grinds or juices things into a beaker", [
        "Put a beaker in, fill it with up to 6 things, then press Grind or Juice."], [
        "It takes 3.5 seconds.", "A stack counts as one thing, and every sheet in it is ground.",
        "What doesn't fit in the beaker stays as an item, so nothing is lost."], ""),
    "ReagentGrinderIndustrial": (BY_HAND, "", "Grinds whatever falls in it, straight into the pipes", [
        "Throw things in, or send them on a conveyor belt. What comes out goes into the ducts."], [
        "A whole stack gives what one piece gives. Split it first.",
        "What doesn't fit inside is lost, so keep the ducts moving."], ""),
    "BoozeDispenser": (BY_HAND, "", "The bar's dispenser, for alcohol", [
        "Works like the chemical dispenser, with bottles of drinks inside."], ["12 drinks, from ale to wine."], ""),
    "SodaDispenser": (BY_HAND, "", "The bar's dispenser, for everything without alcohol", [
        "Sodas, juice, tea, coffee, cream, sugar and ice, from the bottles inside it."], ["It has no lock of its own, so it's an easy place for sugar and cream if the bar lets you in."], ""),
    "CoffeeDispenser": (BY_HAND, "", "Coffee, tea and what goes in them", ["The café's dispenser, with coffee, tea, green tea, cream, sugar, ice and coffee liqueur. It works like the others."], [], ""),
    "ChemistryHotplate": (HEAT, "", "Heats a beaker", [
        "Put a beaker on it and plug it in. There's no switch: it heats for as long as the beaker is there.",
        "The fuller the beaker, the longer it takes."], [
        "It holds one container. Vials and beakers fit, jugs don't.",
        "Take the beaker off when the mix is done. It doesn't stop by itself."], ""),
    "KitchenMicrowave": (HEAT, "", "The hotplate for people with no chem access", [
        "Put an open container in and run it. It heats what's inside."], ["It stops at about 373 K, so anything hotter needs the hotplate."], ""),
    "MachineCentrifuge": (HEAT, "", "Spins a vial and splits what's in it", [
        "Put a vial or a mini vial in and start it. After 10 seconds what was mixed comes apart."], [
        "Only vials fit. Beakers and jugs don't.", "The paper centrifuge you make by hand does the same with 30u."], ""),
    "MachineElectrolysisUnit": (HEAT, "", "Pulls simple chemicals out of water, salt and others", [
        "Put a beaker or a vial in and start it. It takes 5 seconds."], ["Jugs don't fit."], ""),
    "BaseGasCondenser": (HEAT, "Gas condenser", "Turns gas into liquid", [
        "Connect a gas pipe and it turns the gas into the chemical with the same name: oxygen, nitrogen, plasma, tritium, frezon and the rest.",
        "Take it out with a beaker, or let the ducts draw from it."], [
        "Cold gas condenses faster. Cool it with a freezer first.", "Its tank holds 480u, and things do react in there.", "It uses 10 kW, a lot for one machine."], "Structures/Piping/Atmospherics/condenser.rsi/on.png"),
    "PlumbingSynthesizer": (MAKE, "", "Makes one basic chemical for the ducts, forever", [
        "Pick one of 8: iron, carbon, copper, hydrogen, oxygen, sugar, silicon or phosphorus. It fills up and the ducts draw from it."], [
        "It holds 10u.", "It runs on a power cell that charges 5 a second. Silicon and phosphorus use it up the fastest."], ""),
    "PlumbingReactor": (MAKE, "", "Takes exact amounts from the ducts and mixes them", [
        "Tell it the chemicals, the amounts and the temperature. It waits until it has everything, mixes, and lets the result out."], [
        "It holds 120u going in and 120u coming out.", "It heats or cools by itself, so recipes that need heat work with no hotplate.",
        "It can't stir, shake or spin."], ""),
    "PlumbingFilter": (MAKE, "", "Sends up to 10 chemicals out of its side", [
        "What you picked leaves by the side. Everything else goes straight on."], ["It can be flipped, so the side is where you need it."], ""),
    "PlumbingInlineFilter": (MAKE, "", "Lets only what you picked through", [
        "Put it in a straight duct. It takes up to 10 chemicals off the line, 10u of each, and leaves the rest where it was."], [
        "Put one before a dispenser when a build has a loop, so only the finished medicine gets out."], ""),
    "PlumbingPillPress": (MAKE, "", "Makes pills or patches by itself", [
        "It takes what comes down the duct and presses it into pills or patches of the size you set, and drops them next to it."], [
        "Two more inlets on its sides can mix other things in, by the share you set.", "It holds 20u, so a pill is never more than that."], ""),
    "PlumbingSmartDispenser": (MAKE, "", "Keeps the finished chemicals, ready to take", [
        "It takes in everything that reaches it and keeps up to 240u of each chemical.",
        "Use a labelled bottle on it and it fills with what the label says."], ["It's on the map in most stations, so look before you build one."], ""),
    "PlumbingInput": (MOVE, "", "Where you pour things in by hand", ["Pour a beaker or a jug into it and the ducts take it from there."], ["It holds 100u and connects on all four sides."], ""),
    "PlumbingOutput": (MOVE, "", "Where you take things out by hand", ["It pulls from the ducts. Draw from it with any container."], ["It holds 120u and connects on all four sides."], ""),
    "PlumbingSink": (MOVE, "", "Takes out and pours back in the same place", ["Draw from it like an output, or empty a container into it to send it back down the ducts."], ["120u each way."], ""),
    "PlumbingTank": (MOVE, "", "Holds a lot", ["2400u between one part of a build and the next."], ["Nothing reacts inside it."], ""),
    "PlumbingBuffer": (MOVE, "", "Small tank with separate exits", ["Holds 240u. Each of its exits feeds its own line, and the lines don't mix."], [], ""),
    "PlumbingDuctStraight": (MOVE, "Fluid ducts", "The pipes: straight, bend, T and cross", ["They join machines on the same layer. There are 3 layers, so two lines can cross without mixing."], ["They go under the floor tiles."], ""),
    "PlumbingDuctManifold": (MOVE, "", "Joins the 3 layers", ["Everything on any layer of one side reaches every layer of the other."], [], ""),
    "PlumbingDrain": (MOVE, "", "Sucks up puddles into the ducts", ["Spill next to it, and what was on the floor goes into your pipes."], ["It holds 480u, and things do react in there."], ""),
    "PlumbingDisposal": (MOVE, "", "Destroys what you don't want", ["Connect the leftovers to it. It gets rid of 15u a second."], [], ""),
}
RPLD = {"charges": 45}


def _stamp(amounts: dict, name) -> str:
    return " + ".join(f"{float(v):g} {name(k).lower()}" for k, v in amounts.items())


def load_lab(resources: Path, guide, sprite, slug) -> tuple[list[dict], dict]:
    """The tiles, and what each page says."""
    entities, solver = Entities(resources), guide.solver
    textures = resources / "Textures"
    yaml, loader = chem._yaml()
    boards: dict[str, str] = {}
    for eid in entities.docs:
        board = entities.parts(eid).get("MachineBoard")
        if board and board.get("prototype") in MACHINES:
            boards[board["prototype"]] = eid
    for eid in MACHINES:  # A filled dispenser has the board of the empty one.
        if board := (entities.parts(eid).get("Machine") or {}).get("board"):
            boards[eid] = board
    packs, studied, costs = {}, {}, {}
    for path in chem._walk_files(resources / "Prototypes", ".yml"):
        raw = path.read_bytes()
        if not re.search(rb"type: (latheRecipePack|technology|rcd|partial latheRecipePack)\b", raw):
            continue
        for doc in yaml.load(raw.decode("utf-8-sig"), Loader=loader) or []:
            match doc.get("type"):
                case "latheRecipePack":
                    packs.update(dict.fromkeys(doc.get("recipes") or (), doc["id"]))
                case "technology":
                    studied.update({recipe: doc["name"] for recipe in doc.get("recipeUnlocks") or ()})
                case "rcd" if doc.get("prototype") in MACHINES:
                    costs[doc["prototype"]] = doc.get("cost", 1)
    strings = chem._load_locale_strings(resources)
    lathe = entities.parts("CircuitImprinter")["Lathe"]
    printed = {*lathe["staticPacks"], *lathe["dynamicPacks"]}

    def build(eid: str) -> list[str]:
        """How to get one, in sentences."""
        if eid in costs or eid.startswith("Plumbing"):
            said = [f"Made with the RPLD, for {costs[eid]} of its {RPLD['charges']} charges."]
            if count := ON_MAP.get(eid):
                said.insert(0, f"{count} of {STATIONS} stations have one when the round starts.")
            return said
        count, board = ON_MAP[eid], boards[eid]
        said = [f"{'Every station has' if count == STATIONS else f'{count} of {STATIONS} stations {"has" if count == 1 else "have"}'} one when the round starts." if count
                else "No station has one when the round starts."]
        needs = entities.parts(board)["MachineBoard"]
        parts = [f"{amount} {str(kind).replace('Cable', 'cable').replace('Manipulator', 'manipulator').replace('Glass', 'glass').replace('Steel', 'steel')}"
                 for kind, amount in (needs.get("stackRequirements") or {}).items()]
        parts += [f"{need['amount']} {entities.field(need['defaultPrototype'], 'name')}" for need in (needs.get("tagRequirements") or {}).values()]
        parts = [part + "s" if part[0] != "1" and part.endswith(("manipulator", "beaker")) else part for part in parts]
        if board not in packs or packs[board] not in printed:
            return [*said, "Its board can't be printed, so look after the one you have."]
        where = "The circuit imprinter prints its board" + (
            f" once science has studied {strings.get(studied[board], studied[board])}." if board in studied else " from the start.")
        return [*said, where, f"To build it: 5 steel for a machine frame, a cable, the board, then {', '.join(parts)}. Finish with a screwdriver."]

    def linked(wanted) -> list[list[str]]:
        """Recipes with a page, by name."""
        found = {}
        for r in wanted:
            for made in r["products"]:
                for view, known in (("auto", guide.automatic), ("book", guide.stepped)):
                    if made in known:
                        found[made] = [guide.name(made), f"#/{view}/{slug(made)}"]
                        break
        return sorted(found.values(), key=lambda pair: pair[0].lower())
    cold = {made for r in solver.reactions if r["min_temp"] <= ROOM_TEMP for made in r["products"]}
    hot = [r for r in solver.reactions if r["min_temp"] > ROOM_TEMP and not r["mixer"] and not cold & set(r["products"])]
    split = [[_stamp(r["need"], guide.name), _stamp(r["products"], guide.name)] for r in solver.reactions if "Electrolysis" in r["mixer"]]
    uses = {
        "ChemDispenser": {"say": f"{len(guide.automatic)} recipes need nothing else.", "links": [["See them all", "#/auto"]]},
        "ChemistryHotplate": {"say": "Recipes that need heat:", "links": linked(hot)},
        "KitchenMicrowave": {"say": "It reaches every one of these:", "links": linked(r for r in hot if r["min_temp"] <= 373)},
        "KitchenReagentGrinder": {"say": "275 things can be ground or juiced.", "links": [["See what comes out of each", "#/grind"]]},
        "ReagentGrinderIndustrial": {"say": "The same things as the small one.", "links": [["See what comes out of each", "#/grind"]]},
        "MachineCentrifuge": {"say": "", "links": [["All the centrifuge recipes", "#/spin"]]},
        "MachineElectrolysisUnit": {"say": "Everything it takes apart:", "split": sorted(split)},
        "BaseGasCondenser": {"say": "", "links": [["The gases, and what each one is good for", "#/atmos/gases"], ["How fast it condenses", "#/atmos/calc"]]},
        "PlumbingReactor": {"say": "", "links": [["What to set in it for each chemical", "#/plumbing"]]},
        "PlumbingSynthesizer": {"say": "", "links": [["Builds that use it", "#/plumbing"]]},
        "PlumbingInlineFilter": {"say": "", "links": [["Builds that use it", "#/plumbing"]]},
    }
    tiles, pages = [], {}
    for eid, (section, called, line, does, notes, picture) in MACHINES.items():
        name = called or str(entities.field(eid, "name"))
        name = name[:1].upper() + name[1:]
        path, tint = (textures / picture, None) if picture else grinder._sprite_for(entities.parts(eid), textures)
        tiles.append({"v": "machine", "k": eid, "id": slug(eid), "name": name, "section": section, "under": line,
                      "about": [line, "machine " + ("RPLD" if eid in costs else "board build")], "img": sprite(path, tint), "ink": {
                          BY_HAND: "#e0b04f", HEAT: "#f08a5d", MAKE: "#6fb1ff", MOVE: "#8fd0c0"}[section]})
        page = pages[eid] = {"does": does, "notes": notes, "get": build(eid)}
        if eid in uses:
            use = dict(uses[eid])
            if eid == "ReagentGrinderIndustrial" or eid == "KitchenReagentGrinder":
                use["count"] = "grind"
            page["uses"] = use
    return tiles, pages


def stock(resources: Path) -> dict[str, int]:
    """The ChemVend's jugs: how many of each chemical."""
    yaml, loader = chem._yaml()
    entities = Entities(resources)
    raw = (resources / "Prototypes/Catalog/VendingMachines/Inventories/chemvend.yml").read_text(encoding="utf-8-sig")
    sold = next(doc for doc in yaml.load(raw, Loader=loader) if doc["id"] == "ChemVendInventory")["startingInventory"]
    found = {"": sold["Jug"]}
    for jug, count in sold.items():
        for entry in ((entities.parts(jug).get("Solution") or {}).get("solution") or {}).get("reagents") or ():
            found[entry["ReagentId"]] = count
            if entry["Quantity"] != 240:
                raise ValueError(f"{jug} holds {entry['Quantity']}u")
    return found
