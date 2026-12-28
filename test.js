// node --test: renders every page of the built site without a browser.
"use strict";

const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const site = require("./docs/app.js");
const stamp = require("./stamp.js");

const docs = path.join(__dirname, "docs");
const read = (file) => fs.readFileSync(path.join(docs, file), "utf-8");
const data = { ...JSON.parse(read("data/index.json")), builds: JSON.parse(read("data/plumbing.json")), grinder: JSON.parse(read("data/grinder.json")), atmos: JSON.parse(read("data/atmos.json")) };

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
        const [page, variant] = id.split("/");
        const entry = site.find(data, view, page);
        assert.ok(entry, `${where}: #/${view}/${id}`);
        if (variant) assert.ok(fs.existsSync(path.join(docs, `data/pages/${view}-${page}.${variant}.json`)), id);
    }
}

test("every recipe page renders at every size", () => {
    for (const entry of data.entries.filter((e) => !["plumbing", "grind"].includes(e.v))) {
        for (const { id } of entry.variants || [{ id: "" }]) {
            const file = recipe(entry, id);
            assert.strictEqual(file.at.length, data.sizes.length, entry.name);
            assert.strictEqual(file.yields.length, data.sizes.length, entry.name);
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

test("asking for an amount makes that amount", () => {
    const file = recipe(site.find(data, "auto", "Bicaridine"));
    for (const aim of [30, 60, 120, 240]) assert.strictEqual(site.pageFor(data, state({ aim }), file).sub, `${aim}u`);
    assert.strictEqual(site.pageFor(data, state({ ratio: true }), file), file.ratio);
});

test("feedback says which recipe it is about", () => {
    const entry = site.find(data, "book", "Phenylpiperidine");
    assert.match(site.feedbackContext(data, state({ aim: 120 }), entry), /Phenylpiperidine \(Cognizine\), make 120u/);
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

test("nothing from the builder's computer is published", () => {
    for (const file of fs.readdirSync(docs, { recursive: true })) {
        if (/\.(json|js|html|css)$/.test(file)) assert.doesNotMatch(read(file), /[A-Z]:\\\\?(SS14|Users|AI )/, file);
    }
});
