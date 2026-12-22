// node --test: renders every page of the built site without a browser.
"use strict";

const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const site = require("./docs/app.js");

const docs = path.join(__dirname, "docs");
const read = (file) => fs.readFileSync(path.join(docs, file), "utf-8");
const data = JSON.parse(read("data/index.json"));

const state = (over = {}) => ({ view: "auto", page: "", search: "", size: 60, box: "", pins: new Set(),
    folded: new Set(), opened: new Set(data.extras.map((s) => s.title)), labels: {}, ticks: new Set(), ...over });

/** No missing values, and every picture and recipe link leads somewhere. */
function check(html, where) {
    assert.doesNotMatch(html, /undefined|NaN|\[object|null/, where);
    for (const [, src] of html.matchAll(/src="([^"]+)"/g)) {
        assert.ok(fs.existsSync(path.join(docs, src)), `${where}: ${src}`);
    }
    for (const [, view, id] of html.matchAll(/href="#\/(\w+)\/([^"]+)"/g)) {
        assert.ok(site.find(data, view, id), `${where}: #/${view}/${id}`);
    }
}

test("every recipe page renders at every size", () => {
    for (const entry of data.entries) {
        const file = JSON.parse(read(`data/pages/${entry.v}-${entry.id}.json`));
        assert.strictEqual(file.at.length, data.sizes.length, entry.name);
        for (const page of file.pages) check(site.renderPage(data, state(), entry, page), entry.name);
    }
});

test("every tab lists its entries", () => {
    for (const { v } of data.views.filter((view) => view.v !== "extras")) {
        const html = site.renderList(data, state({ view: v }));
        check(html, v);
        assert.match(html, /class="tile/, v);
    }
    check(site.renderExtras(data, state()), "extras");
});

test("search finds by name and by effect", () => {
    assert.match(site.renderList(data, state({ search: "bicar" })), /Bicaridine/);
    assert.match(site.renderList(data, state({ search: "burns" })), /Kelotane|Dermaline/);
    assert.match(site.renderList(data, state({ search: "zzzz" })), /Nothing matches/);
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

test("nothing from the builder's computer is published", () => {
    for (const file of fs.readdirSync(docs, { recursive: true })) {
        if (/\.(json|js|html|css)$/.test(file)) assert.doesNotMatch(read(file), /[A-Z]:\\\\?(SS14|Users|AI )/, file);
    }
});
