"""What a reaction can leave in the world: the "Items" tab, one picture tile and recipe page each."""
_FOOD = "Objects/Consumable/Food/"
_INGREDIENTS = _FOOD + "ingredients.rsi/"
_GRENADES = "Objects/Weapons/Grenades/"
_SOAP = "Objects/Specific/Janitorial/soap.rsi/"
_CANISTER = "Structures/Storage/canister.rsi/"

# section: {reaction id: (name, picture under Textures)}
SECTIONS = {
    "Materials": {
        "PlasticSheet": ("Plastic sheet", "Objects/Materials/Sheets/other.rsi/plastic.png"),
        "SolidifyGold": ("Gold bar", "Objects/Materials/ingots.rsi/gold.png"),
        "SolidifySilver": ("Silver bar", "Objects/Materials/ingots.rsi/silver.png"),
        "Gunpowder": ("Gunpowder", "Objects/Misc/reagent_fillings.rsi/powderpile.png"),
        "CrushedPhosphorus": ("Crushed phosphorus", "_Starlight/Objects/Materials/phosphorus.rsi/phosphorus.png"),
        "CreateCrystals": ("Crystal shard", "Objects/Materials/Shards/crystal.rsi/shard1.png"),
        "PhenylpiperidineSolidification": ("Phenylpiperidine crystal",
                                           "_Mono/Objects/Misc/phenylpiperidine.rsi/icon.png"),
        "ChangelingBloodBreakdown": ("Tendons", "Objects/Misc/fleshkudzu.rsi/kudzu_11.png"),
    },
    "Blasts, smoke and gas": {
        "Flash": ("Flash bang", _GRENADES + "flashbang.rsi/icon.png"),
        "Smoke": ("Smoke", _GRENADES + "smoke.rsi/icon.png"),
        "OrangeSmoke": ("Orange slime smoke", "Effects/chemsmoke.rsi/chemsmoke_white.png"),
        "Foam": ("Foam", "Effects/foam.rsi/foam.png"),
        "BlueFoam": ("Blue slime foam", "Effects/foam.rsi/m_foam.png"),
        "IronMetalFoam": ("Iron metal foam wall", "Effects/foam.rsi/iron_foam.png"),
        "AluminiumMetalFoam": ("Aluminium metal foam wall", "Effects/foam.rsi/metal_foam.png"),
        "UraniumEmpExplosion": ("EMP pulse", _GRENADES + "empgrenade.rsi/icon.png"),
        "PotassiumExplosion": ("Potassium explosion", _GRENADES + "grenade.rsi/icon.png"),
        "ChlorineTrifluoride": ("Chlorine trifluoride blast", _GRENADES + "pyrogrenade.rsi/icon.png"),
        "WehHewExplosion": ("Weh and hew explosion", _GRENADES + "syndgrenade.rsi/icon.png"),
        "CaninaseFelinaseReaction": ("Caninase and felinase explosion", _GRENADES + "syndgrenade.rsi/icon.png"),
        "PhenylpiperidineIncompatibility": ("Phenylpiperidine explosion", _GRENADES + "grenade.rsi/icon.png"),
        "Phlogiston": ("Plasma gas and phlogiston", _CANISTER + "orange.png"),
        "Fresium": ("Nitrogen gas and fresium", _CANISTER + "red.png"),
        "FlashFreezeIce": ("Frezon gas and ice", _CANISTER + "frezon.png"),
        "SapBoiling": ("Water vapour and syrup", _CANISTER + "water_vapor.png"),
    },
    "Food": {
        "Meatification": ("Raw meat", _FOOD + "meat.rsi/plain.png"),
        "CreateMeatball": ("Meatball", _FOOD + "meat.rsi/meatball.png"),
        "HowTheSausageIsMade": ("Raw sausage", "_Starlight/Objects/Consumable/Food/organmeats.rsi/sausage-raw.png"),
        "CreateTofu": ("Tofu", _INGREDIENTS + "tofu.png"),
        "CreateButter": ("Butter", _INGREDIENTS + "butter.png"),
        "Curdling": ("Cheese wheel", _INGREDIENTS + "cheesewheel.png"),
        "ChevreCurdling": ("Chevre log", _INGREDIENTS + "chevrelog.png"),
        "CreateChocolate": ("Chocolate bar", _FOOD + "snacks.rsi/chocolatebar-open.png"),
        "CreateDough": ("Dough", _INGREDIENTS + "dough.png"),
        "CreateCornmealDough": ("Cornmeal dough", _INGREDIENTS + "cornmealdough.png"),
        "CreateTortillaDough": ("Tortilla dough", _INGREDIENTS + "tortilladough.png"),
        "CreateDoughCotton": ("Cotton dough", _INGREDIENTS + "cotton-dough.png"),
        "CreatePieDough": ("Pie dough", _INGREDIENTS + "dough-pie.png"),
        "CreateCakeBatter": ("Cake batter", _INGREDIENTS + "cakebatter.png"),
        "CreateVeganCakeBatter": ("Vegan cake batter", _INGREDIENTS + "cakebatter.png"),
        "CreateMothBatter": ("Cotton batter", "_Starlight/Objects/Consumable/Food/Custcake.rsi/mothbatter.png"),
    },
    "Soap": {
        "CreateSoapRegular": ("Soap", _SOAP + "soap-4.png"),
        "CreateSoapNT": ("NT soap", _SOAP + "nt-4.png"),
        "CreateSoapDeluxe": ("Deluxe soap", _SOAP + "deluxe-4.png"),
        "CreateSoapBlood": ("Homemade soap", _SOAP + "gibs-4.png"),
        "CreateSoapSyndie": ("Syndicate soap", _SOAP + "syndie-4.png"),
        "CreateSoapOmega": ("Omega soap", _SOAP + "omega-4.png"),
    },
    "Toys and swords": {
        "CreateLizardPlushie": ("Lizard plushie", "Objects/Fun/Plushies/lizard.rsi/icon.png"),
        "CreateInversedLizardPlushie": ("Drazil plushie",
                                        "Objects/Fun/Plushies/lizard.rsi/plushie_lizard_inversed.png"),
        "CreateLizardSword": ("Emerald lizitar sword",
                              "_Starlight/Objects/Weapons/Melee/emerald_lizitar.rsi/icon.png"),
        "CreateInversedLizardSword": ("Amethyst lizitar sword",
                                      "_Starlight/Objects/Weapons/Melee/amethyst_lizitar.rsi/icon.png"),
    },
}
MADE = {reaction: name for things in SECTIONS.values() for reaction, (name, _) in things.items()}
PICTURES = {reaction: picture for things in SECTIONS.values() for reaction, (_, picture) in things.items()}
SECTION_OF = {reaction: title for title, things in SECTIONS.items() for reaction in things}
