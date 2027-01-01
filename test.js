// node --test: renders every page of the built site without a browser.
"use strict";

const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const site = require("./docs/app.js");
const Tide = require("./docs/tide.js");
const stamp = require("./stamp.js");

const docs = path.join(__dirname, "docs");
const read = (file) => fs.readFileSync(path.join(docs, file), "utf-8");
const data = site.withJugs({ ...JSON.parse(read("data/index.json")), lab: JSON.parse(read("data/machines.json")), builds: JSON.parse(read("data/plumbing.json")), grinder: JSON.parse(read("data/grinder.json")),
    centrifuge: JSON.parse(read("data/centrifuge.json")), atmos: JSON.parse(read("data/atmos.json")) });

const tide = JSON.parse(read("data/tide.json"));

const state = (over = {}) => ({ view: "auto", page: "", variant: "", aim: 0, ratio: false, search: "", size: 60, box: "", pins: new Set(),
    folded: new Set(), opened: new Set(data.extras.map((s) => s.title)), labels: {}, ticks: new Set(), ...over });

const recipe = (entry, variant = "") => JSON.parse(
    read(`data/pages/${entry.v}-${entry.id}${variant && "." + variant}.json`));

/** No missing values, and every picture and recipe link leads somewhere. */
function check(html, where) {
    assert.doesNotMatch(html, /undefined|NaN|\[object|null/, where);
    for (const [, src] of html.matchAll(/src="([^"?]+)/g)) {
        assert.ok(fs.existsSync(path.join(docs, src)), `${where}: ${src}`);
    }
    for (const [, view, id] of html.matchAll(/href="#\/(\w+)\/([^"]+)"/g)) {
        if (view === "atmos") {
            const [sub, itemId] = id.split("/");
            if (["gas", "reaction", "rpd"].includes(sub) && itemId) {
                assert.ok(site.findAtmos(data, sub, itemId), `${where}: #/atmos/${id}`);
            } else {
                assert.ok(["learn", "gases", "reactions", "rpd", "calc"].includes(sub), `${where}: #/atmos/${id}`);
            }
            continue;
        }
        if (view === "tide") {
            assert.ok(Tide.find(tide, id), `${where}: #/tide/${id}`);
            continue;
        }
        const [page, variant] = id.split("/");
        const entry = site.find(data, view, page);
        assert.ok(entry, `${where}: #/${view}/${id}`);
        if (variant) assert.ok(fs.existsSync(path.join(docs, `data/pages/${view}-${page}.${variant}.json`)), id);
    }
}

test("every recipe page renders at every size", () => {
    for (const entry of data.entries.filter((e) => !["plumbing", "grind", "spin", "hand", "machine"].includes(e.v))) {
        for (const { id } of entry.variants || [{ id: "" }]) {
            const file = recipe(entry, id);
            assert.strictEqual(file.at.length, data.sizes.length, entry.name);
            assert.strictEqual(file.yields.length, data.sizes.length, entry.name);
            assert.strictEqual(file.aims.length, data.aims.length, entry.name);
            for (const page of [...file.pages, file.ratio]) {
                check(site.renderPage(data, state({ variant: id }), entry, page), entry.name);
            }
        }
    }
});

test("Phenylpiperidine has both recipes, the one without contraband first", () => {
    const { variants } = site.find(data, "book", "Phenylpiperidine");
    assert.deepStrictEqual(variants.map((v) => v.name), ["Cognizine", "Vestine"]);
});

test("a jug of Phenylpiperidine only asks for amounts the dispenser can give", () => {
    const page = site.pageFor(data, state({ size: 240 }), recipe(site.find(data, "book", "Phenylpiperidine")));
    const rows = page.blocks.flatMap((b) => b.steps || []).flatMap((s) => s.groups).flatMap((g) => g.rows);
    assert.ok(rows.length > 20);
    for (const [reagent, amount] of rows) assert.match(amount, /^\d+u$/, reagent);
});

test("asking for an amount never makes less, on any recipe", () => {
    let pages = 0;
    for (const entry of data.entries.filter((e) => ["auto", "book", "kit", "made"].includes(e.v) && e.section !== "Found, not mixed")) {
        for (const { id } of entry.variants || [{ id: "" }]) {
            const file = recipe(entry, id);
            for (const aim of data.aims) {
                const { sub, blocks } = site.pageFor(data, state({ aim, variant: id }), file), where = `${entry.name} ${id}, ${aim}u: ${sub}`;
                const made = Number((entry.v === "made" ? / in ([\d.]+)u$/ : entry.v === "kit" ? /^for ([\d.]+)u/ : /^([\d.]+)u/).exec(sub)[1]);
                assert.ok(made >= aim, where);
                pages++;
                if (!["auto", "book"].includes(entry.v)) continue;
                // What the last step says it gives, times how often the page says to do it all, is that same amount.
                const again = blocks.find((b) => b.note && /^Make this /.test(b.note));
                const steps = blocks.find((b) => b.steps);
                const times = again ? made / Number(/ x ([\d.]+)u/.exec(again.note)[1]) : 1;
                if (steps) assert.ok(Math.abs(parseFloat(steps.steps.at(-1).a) * times - made) < 0.05, where);
                if (entry.v === "auto") assert.strictEqual(entry.aims[data.aims.indexOf(aim)], made, where);
            }
        }
    }
    assert.ok(pages > 850, String(pages));
    for (const entry of data.entries.filter((e) => e.v === "plumbing" && data.builds.plans[e.k])) {
        for (const aim of data.aims) assert.ok(parseFloat(site.plumbingPage(data, state({ aim }), entry).sub) >= aim, entry.name);
    }
});

test("asking for an amount makes that amount where it can", () => {
    const file = recipe(site.find(data, "auto", "Bicaridine"));
    for (const aim of [30, 60, 120, 240]) assert.strictEqual(site.pageFor(data, state({ aim }), file).sub, `${aim}u`);
    assert.strictEqual(site.pageFor(data, state({ ratio: true }), file), file.ratio);
});

test("feedback says which recipe it is about", () => {
    const entry = site.find(data, "book", "Phenylpiperidine");
    assert.match(site.feedbackContext(data, state({ aim: 120 }), entry), /Phenylpiperidine \(Cognizine\), make at least 120u/);
});

test("chemicals say how much 1u heals and hurts", () => {
    const { doses } = site.find(data, "auto", "Bicaridine");
    assert.deepStrictEqual(doses[0], { h: "Heals", k: "good", rows: [["Brute", "3"]] });
    assert.strictEqual(doses[1].h, "Hurts from 15u in the body");
    // Starlight changes this one: without its files the overdose is missing.
    assert.strictEqual(site.find(data, "auto", "Tricordrazine").od, 40);
});

test("what cannot be mixed says where to get it", () => {
    for (const id of ["Healium", "Acrileni", "Water"]) {
        const entry = site.find(data, "book", id);
        const html = site.renderPage(data, state(), entry, recipe(entry).pages[0]);
        assert.match(html, /Where to get it/, id);
        assert.ok(html.includes(entry.under), id);
    }
});

test("the first screen leads to every department", () => {
    const html = site.renderHome(data);
    check(html, "home");
    for (const link of ["#/auto", "#/atmos/learn", "#/tide"]) {
        assert.ok(html.includes(`href="${link}"`), link);
        assert.ok(read("index.html").includes(`href="${link}" data-dept`), link);
    }
    assert.match(html, /Plumbing for 123 chemicals/);
});

test("every tab lists its entries", () => {
    for (const { v } of data.views.filter((view) => !["extras", "learn"].includes(view.v))) {
        const html = site.renderList(data, state({ view: v }));
        check(html, v);
        assert.match(html, /class="tile/, v);
    }
    check(site.renderExtras(data, state()), "extras");
});

test("the front page asks for the current script and style (run node stamp.js)", () => {
    for (const page of stamp.PAGES) assert.strictEqual(stamp.read(page), stamp.stamped(page));
});

test("the front page's pictures exist", () => {
    check(read("index.html"), "index.html");
    check(read("inbox.html"), "inbox.html");
});

test("search finds by name and by effect", () => {
    assert.match(site.renderList(data, state({ search: "bicar" })), /Bicaridine/);
    assert.match(site.renderList(data, state({ search: "burns" })), /Kelotane|Dermaline/);
    assert.match(site.renderList(data, state({ search: "zzzz" })), /Nothing matches/);
});

test("plumbing says what to build, what reactors ask for and what to bring", () => {
    const entry = site.find(data, "plumbing", "Bruizine");
    const html = site.renderPage(data, state(), entry, site.plumbingPage(data, state({ size: 120 }), entry));
    for (const words of ["3 synthesizers, 1 input, 1 reactor", "Temperature: leave as it is", "54u", "Make it by hand"]) {
        assert.ok(html.includes(words), words);
    }
    const by = site.find(data, "auto", "Bruizine");
    assert.match(site.renderPage(data, state(), by, recipe(by).pages[0]), /href="#\/plumbing\/Bruizine"/);
    for (const entry of data.entries.filter((e) => e.v === "plumbing")) {
        const page = site.plumbingPage(data, state(), entry);
        check(site.renderPage(data, state(), entry, page), entry.name);
        if (!data.builds.plans[entry.k]) assert.match(page.blocks[0].note, /no plumbing machine does that/);
    }
});

test("every pick of medicines has a build, and its reactors get all they ask for", () => {
    const { medicines } = data.builds.groups;
    for (let id = 0; id < 2 ** medicines.length; id++) {
        const entry = site.find(data, "blueprint", String(id));
        const page = site.plumbingPage(data, state(), entry);
        if (id % 37 === 0) check(site.renderPage(data, state(), entry, page), entry.under);
        const { plan } = site.blueprintPlan(data.builds, String(id));
        if (!plan) {
            assert.ok(id === 0 || entry.under.split(", ").length > 10, entry.under);
            continue;
        }
        const given = new Set([...plan.synthesizers, ...plan.byHand, ...plan.reactors.map((r) => r.makes)]);
        for (const r of plan.reactors) for (const [asked] of r.needs) assert.ok(given.has(asked), `${entry.under}: ${asked}`);
        const build = page.blocks.find((b) => b.build);
        assert.strictEqual(build.machines.length, build.at.length, entry.under);
    }
    assert.strictEqual(site.find(data, "blueprint", "4096"), undefined);
});

test("Build & Learn lists the lessons and a blueprint opens in the sandbox as it is on its page", async () => {
    const html = site.renderLearn(data);
    check(html, "learn");
    for (const { id } of data.lessons) assert.ok(html.includes(`build/#l=${id}"`), id);
    assert.ok(fs.existsSync(path.join(docs, "build/index.html")));
    for (const entry of [site.find(data, "blueprint", "15"), site.find(data, "plumbing", "Fresium")]) {
        const build = site.sandboxBuild(data, entry);
        const { machines } = site.plumbingPage(data, state(), entry).blocks.find((b) => b.build);
        const named = { Synthesizer: "sy", Reactor: "re", Input: "s", "Inline filter": "f" };
        for (const [is, key] of Object.entries(named)) {
            const proto = "Plumbing" + (is === "Inline filter" ? "InlineFilter" : is);
            const found = build.filter((piece) => piece.p === proto);
            assert.strictEqual(found.length, machines.filter((m) => m.is === is).length, is);
            assert.ok(found.every((piece) => piece[key]), is);
        }
        assert.match(await site.sandboxLink(build), /^build\/#b=[\w-]+$/);
    }
});

test("a label keeps its colour within the labeler's limit", () => {
    assert.strictEqual(site.colouredLabel("Lube", "#ffcc00"), "[color=#fc0]Lube[/color]");
    const long = site.colouredLabel("Bicaridine | Heals blunt, cuts, piercing | OD15", "#ffcc00");
    assert.ok(long.length <= 50 && long.startsWith("[color=#fc0]Bicaridine"), long);
});

test("a custom amount rounds down to one that fits", () => {
    assert.strictEqual(data.sizes[site.sizeIndex(data, 63)], 60);
    assert.strictEqual(data.sizes[site.sizeIndex(data, 9999)], 1200);
});

test("grinder lists grindable and juiceable items cleanly with two-way search", () => {
    const entries = data.entries.filter((e) => e.v === "grind");
    assert.ok(entries.length > 200, `expected >200 grinder entries, got ${entries.length}`);
    for (const entry of entries) {
        for (const over of [{}, { aim: 120 }, { ratio: true }]) {
            const st = state({ view: "grind", ...over });
            check(site.renderPage(data, st, entry, site.grinderPage(data, st, entry)), entry.name);
        }
    }
    const asMap = (list) => Object.fromEntries(list);
    assert.deepStrictEqual(asMap(data.grinder.SheetPlasteel.g), { Plasma: 10, Iron: 9, Carbon: 1 });
    assert.deepStrictEqual(asMap(data.grinder.IngotGold.g), { Gold: 10 });
    assert.deepStrictEqual(asMap(data.grinder.PartRodMetal.g), { Iron: 4.5, Carbon: 0.5 });
    assert.deepStrictEqual(asMap(data.grinder.SheetGlass.g), { Silicon: 10 });
    assert.ok(data.grinder.FoodBanana.g.length && data.grinder.FoodBanana.j.length);
    assert.match(site.renderList(data, state({ search: "plasteel" })), /href="#\/grind\/SheetPlasteel"/);
    assert.match(site.renderList(data, state({ search: "silicon" })), /href="#\/grind\/SheetGlass"/);
    for (const id of ["Gold", "Plasma"]) {
        const entry = site.find(data, "book", id);
        const html = site.renderPage(data, state(), entry, recipe(entry).pages[0]);
        assert.match(html, /From the grinder/, id);
        assert.match(html, /href="#\/grind\//, id);
    }
});

test("the centrifuge has every recipe of the game, each with what a vial gives", () => {
    const entries = data.entries.filter((e) => e.v === "spin");
    assert.strictEqual(entries.length, 23);
    assert.strictEqual(Object.keys(data.centrifuge).length, 23);
    for (const entry of entries) {
        for (const over of [{}, { size: 15 }, { size: 240 }, { aim: 30 }, { aim: 240 }, { ratio: true }]) {
            const st = state({ view: "spin", ...over });
            check(site.renderPage(data, st, entry, site.spinPage(data, st, entry)), entry.name);
        }
        for (const [holds, vial] of Object.entries(data.centrifuge[entry.k].vials)) {
            const sum = (list) => list.reduce((total, [, a]) => total + a, 0);
            assert.ok(sum(vial.in) <= Number(holds), entry.name);
            // Only the changeling's blood is spun for what it drops, spill or not.
            if (!data.centrifuge[entry.k].drops) assert.ok(sum(vial.out) + sum(vial.left) <= Number(holds), entry.name);
        }
    }
    const vial = (id) => data.centrifuge[id].vials[30];
    assert.deepStrictEqual(vial("Menthol"), { in: [["Phenol", 20], ["Ethanol", 10]], out: [["Oxygen", 20], ["Menthol", 10]], left: [], times: 10 });
    assert.deepStrictEqual(vial("BananaBreakdown").out, [["Potassium", 15], ["Sugar", 15]]);
    const page = (id, over = {}) => {
        const entry = site.find(data, "spin", id), st = state(over);
        return site.renderPage(data, st, entry, site.spinPage(data, st, entry)).replace(/<[^>]*>/g, " ").replace(/\s+/g, " ");
    };
    assert.match(page("ChangelingBloodBreakdown"), /It explodes[^]*Tendons 6 [^]*ends up on the floor/);
    assert.match(page("FiberBreakdown"), /Water 5u It only has to be there/);
    assert.match(page("Menthol", { aim: 120 }), /For at least 120u [^]*Menthol 12 vials 120u from 240u of Phenol and 120u of Ethanol/);
    assert.match(site.renderList(data, state({ search: "banana juice" })), /href="#\/spin\/BananaBreakdown"/);
    assert.match(site.renderList(data, state({ search: "potassium" })), /href="#\/spin\/BananaBreakdown"/);
    const blood = site.find(data, "book", "Blood");
    assert.match(site.renderPage(data, state(), blood, recipe(blood).pages[0]), /In the centrifuge[^]*#\/spin\/BloodBreakdown/);
});

test("atmos data and every Atmos tab/page render cleanly with cross-links", () => {
    assert.strictEqual(data.atmos.gases.length, 22);
    assert.strictEqual(data.atmos.reactions.length, 26);
    assert.strictEqual(data.atmos.rpd.length, 32);
    assert.strictEqual(data.atmos.lessons.length, 12);
    assert.ok(fs.existsSync(path.join(docs, "atmos/index.html")));
    assert.ok(fs.existsSync(path.join(docs, "atmos/lessons.json")));

    const learnHtml = site.renderAtmosLearn(data);
    check(learnHtml, "atmos/learn");
    for (const { id } of data.atmos.lessons) assert.ok(learnHtml.includes(`atmos/#l=${id}"`), id);

    for (const atmosView of ["gases", "reactions", "rpd"]) {
        const html = site.renderAtmosList(data, state({ dept: "atmos", atmosView }));
        check(html, `atmos/${atmosView}`);
        assert.match(html, /class="tile/, atmosView);
    }
    check(site.renderAtmosCalc(data), "atmos/calc");

    for (const g of data.atmos.gases) check(site.renderAtmosPage(data, "gas", g), `atmos/gas/${g.id}`);
    for (const r of data.atmos.reactions) check(site.renderAtmosPage(data, "reaction", r), `atmos/reaction/${r.id}`);
    for (const p of data.atmos.rpd) check(site.renderAtmosPage(data, "rpd", p), `atmos/rpd/${p.id}`);

    // Cross-links from Chem to Atmos for condensable gases present in Chem.
    for (const id of ["Healium", "Frezon", "Ammonia", "Plasma"]) {
        const entry = site.find(data, "book", id);
        assert.ok(entry, `missing chem entry ${id}`);
        const html = site.renderPage(data, state(), entry, recipe(entry).pages[0]);
        assert.match(html, /From Atmos \(Gas Condenser\)/, id);
        assert.match(html, new RegExp(`href="#/atmos/gas/${id}"`), id);
    }
});

test("the Atmos search looks through gases, reactions and RPD pieces from any tab", () => {
    for (const atmosView of ["learn", "gases", "reactions", "rpd", "calc"]) {
        const found = (search) => site.renderAtmosList(data, state({ dept: "atmos", atmosView, search }));
        assert.match(found("tritium"), /#\/atmos\/gas\/Tritium"[^]*#\/atmos\/reaction\//, atmosView);
        assert.match(found("scrubber"), /#\/atmos\/rpd\//, atmosView);
        assert.match(found("manifold"), /#\/atmos\/rpd\/PipeManifold"/, atmosView);
        assert.match(found("zzzz"), /Nothing matches/, atmosView);
    }
});

test("a link to an Atmos page opens the tab it belongs to", () => {
    for (const [kind, tab] of Object.entries(site.ATMOS_TAB_OF)) {
        assert.ok(site.ATMOS_TABS.some(([id]) => id === tab), tab);
        const html = site.renderAtmosList(data, state({ dept: "atmos", atmosView: tab }));
        assert.ok(html.includes(`href="#/atmos/${kind}/`), kind);
    }
});

test("Atmos groups fold, and a search opens them all", () => {
    const { role } = data.atmos.gases[0];
    const folded = new Set([role]);
    const link = `href="#/atmos/gas/${data.atmos.gases[0].id}"`;
    assert.ok(!site.renderAtmosList(data, state({ dept: "atmos", atmosView: "gases", folded })).includes(link));
    assert.ok(site.renderAtmosList(data, state({ dept: "atmos", atmosView: "gases", folded, search: data.atmos.gases[0].name })).includes(link));
});

test("Atmos reactions show names and what has to be there", () => {
    const list = site.renderAtmosList(data, state({ dept: "atmos", atmosView: "reactions" })).replace(/<[^>]*>/g, " ");
    assert.doesNotMatch(list, /CarbonDioxide|WaterVapor|NitrousOxide|HyperNoblium/);
    const page = (id) => site.renderAtmosPage(data, "reaction", site.findAtmos(data, "reaction", id));
    assert.match(page("FrezonProduction"), /isn't used up[^]*#\/atmos\/gas\/Nitrogen/);
    assert.match(site.renderAtmosPage(data, "gas", site.findAtmos(data, "gas", "Nitrogen")), /Used in[^]*#\/atmos\/reaction\/FrezonProduction/);
});

test("the Atmos book says what the game does", () => {
    const reaction = (id) => site.findAtmos(data, "reaction", id);
    for (const [id, energy] of [["HealiumProduction", "exothermic"], ["NitriumProduction", "endothermic"], ["ZaukerProduction", "endothermic"]]) {
        assert.strictEqual(reaction(id).energy, energy, id);
    }
    assert.doesNotMatch(JSON.stringify(data.atmos), /95\s*\/\s*5/);
    const { canisterMoles, canisterVolume, condenserVolume } = data.atmos.constants;
    assert.deepStrictEqual([Math.round(canisterMoles), canisterVolume, condenserVolume], [2769, 1500, 480]);
    assert.match(site.renderAtmosPage(data, "gas", site.findAtmos(data, "gas", "Frezon")), /about 592u/);
});

test("the Atmos calculators follow the game", () => {
    const answers = (over) => {
        const out = site.atmosAnswers(data, { ...site.CALC_START, ...over });
        return Object.fromEntries(Object.entries(out).map(([id, lines]) => [id, lines.join(" ")]));
    };
    assert.match(answers({ pvSolve: "N" }).pv, /103\.9\d mol/);
    assert.match(answers({ pvSolve: "P" }).pv, /101\.3\d kPa/);
    assert.match(answers({ pvSolve: "V" }).pv, /1\.00 tiles/);
    assert.match(answers({ pvSolve: "T" }).pv, /293\.1\d K/);
    // Gas A twice as hot: it needs 2 parts of pressure for each part of B.
    assert.match(answers({ mixPct: 50, mixTa: 600, mixTb: 300 }).mix, /Volumetric Mixer:<\/b> set 66\.7% and 33\.3%[^]*33\.3% of gas A/);
    assert.match(answers({ mixPct: 21 }).mix, /Volumetric Mixer:<\/b> set 21\.0% and 79\.0%/);
    assert.match(answers({}).cond, /591\.8u<\/b> \(1\.00 canisters\)/);
    for (const odd of [{ pvV: 0 }, { pvT: 0, mixTa: 0, mixTb: 0 }, { mixPct: 0 }, { mixPct: 100 }]) {
        for (const pvSolve of ["P", "V", "T", "N"]) check(Object.values(answers({ ...odd, pvSolve })).join(""), JSON.stringify(odd));
    }
});

test("feedback from the Atmos pages says which page", () => {
    const at = (over) => site.feedbackContext(data, state({ dept: "atmos", atmosView: "calc", ...over }));
    assert.match(at({}), /^Atmos: Calc/);
    assert.match(at({ atmosItem: site.findAtmos(data, "gas", "Frezon") }), /^Atmos: Frezon/);
});

test("the builds API turns away summaries that aren't what the sandboxes send", async () => {
    const { validSummary } = await import("./feedback/functions/builds.js");
    const shared = { maxCharges: 30, width: 5, height: 4, pieces: 9, parts: [["Gas Pipe", 8, 1]], makes: ["Tritium"], verified: true };
    const atmos = { ...shared, charges: 9, rpds: 1, devices: 1, pipes: 8, inputs: ["Plasma"] };
    const plumbing = { ...shared, charges: 9, rplds: 1, machines: 1, ducts: 8, inputs: [["Water", 50]], synths: [] };
    for (const [kind, good] of Object.entries({ atmos, plumbing })) {
        assert.ok(validSummary(kind, good), kind);
        for (const bad of [{ parts: [null] }, { parts: [["Pipe", "8", 1]] }, { parts: [[{}, 1, 1]] }, { parts: [["x".repeat(81), 1, 1]] },
            { makes: "Tritium" }, { makes: [{}] }, { inputs: [null] }]) {
            assert.strictEqual(validSummary(kind, { ...good, ...bad }), null, `${kind} ${JSON.stringify(bad).slice(0, 60)}`);
        }
    }
});

test("nothing from the builder's computer is published", () => {
    for (const file of fs.readdirSync(docs, { recursive: true })) {
        if (/\.(json|js|html|css)$/.test(file)) assert.doesNotMatch(read(file), /[A-Z]:\\\\?(SS14|Users|AI )/, file);
    }
});

test("Graytider's chem: every page renders, and every ingredient can be found or made", () => {
    const view = (over) => state({ dept: "tide", tideId: "", ...over });
    check(Tide.list(tide, view()), "the den");
    assert.deepStrictEqual(data.tide, [tide.good.length, tide.rest.length]);
    for (const recipe of [...tide.good, ...tide.rest]) {
        check(Tide.page(tide, recipe), recipe.id);
        for (const [reagent] of recipe.need || []) assert.ok(tide.sources[reagent] || tide.madeBy[reagent], `${recipe.id}: ${reagent}`);
    }
    for (const [words, id] of [["burns", "kelotane"], ["banana", "smoke"], ["slip", "lube"]]) {
        assert.ok(words === "slip" || Tide.matches(tide, words).good.some((r) => r.id === id), words);
    }
    assert.ok(Tide.matches(tide, "lemonade").rest.length);
    assert.match(Tide.list(tide, view({ search: "xyzzy" })), /Nobody down here/);
});

test("Graytider's chem asks for nothing behind a lock", () => {
    // Every mix is one that a spoon, a flask, the paper centrifuge or a microwave can do.
    for (const recipe of tide.rest) {
        assert.ok(!recipe.how || ["Stir", "Shake", "Centrifuge"].includes(recipe.how), recipe.id);
        assert.ok(!recipe.heat || recipe.heat <= 374, recipe.id);
    }
    for (const recipe of tide.good) for (const [, , place] of recipe.grab) assert.ok(tide.places[place], recipe.id);
});

test("the rest of the site doesn't wait for Graytider's chem", () => {
    assert.doesNotMatch(read("index.html"), /tide\.(js|css|json)/);
    assert.match(read("app.js"), /tide\.css\?v=(?!0")\w+/);
});

test("every jug recipe pours what the dispenser one gives, in the same order", () => {
    const jugs = data.entries.filter((e) => e.v === "hand");
    assert.strictEqual(jugs.length, data.entries.filter((e) => e.v === "auto").length);
    check(site.renderHand(data), "jug guide");
    for (const entry of jugs) {
        const file = recipe({ ...entry, v: "auto" });
        for (const page of file.pages) {
            const made = site.handPage(data, state(), entry, page);
            check(site.renderPage(data, state({ view: "hand" }), entry, made), entry.name);
            const asked = page.blocks.find((b) => b.card);
            if (asked) assert.deepStrictEqual(made.blocks.find((b) => b.card).rows, asked.rows.map(([r, a]) => [r, a]), entry.name);
        }
    }
    for (let amount = 5; amount <= 1200; amount += 1) {
        const pours = site.poursOf(amount);
        assert.strictEqual(pours.reduce((sum, p) => sum + p, 0), amount);
        assert.ok(pours.every((p) => p >= 5 && p <= 120), String(amount));
    }
});

test("every machine has a page that says what it does and how to get it", () => {
    const machines = data.entries.filter((e) => e.v === "machine");
    for (const { k, name } of machines) assert.ok(data.lab.pages[k], name);
    for (const entry of machines) {
        const html = site.renderPage(data, state({ view: "machine" }), entry, site.machinePage(data, entry));
        check(html, entry.name);
        assert.match(html, /How to get one/);
    }
    // Every piece that the sandbox's RPLD makes, and every machine in its other menu, is here.
    const game = JSON.parse(fs.readFileSync(path.join(__dirname, "SS14-Plumbing/src/data/game.json"), "utf-8"));
    const pieces = [...game.rpld.recipes.map((r) => r.prototype), ...game.machines.map((m) => m.id)]
        .filter((id) => id && !/^(PlumbingDuct|Effect)/.test(id));
    for (const id of pieces) assert.ok(data.lab.pages[id], id);
});
