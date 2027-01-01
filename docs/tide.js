"use strict";

/* Graytider's chem. Loaded with its style and its data the first time someone goes in, so the rest of the site never waits for it. */
const Tide = (() => {
    const esc = (words) => String(words).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
    const big = (words) => words[0].toUpperCase() + words.slice(1);
    const u = (amount) => `${Math.round(amount * 100) / 100}u`;
    const first = (words) => (words.match(/^.*?[.!?](?= |$)/) || [words])[0];
    const HOW = { Stir: ["SpoonPlastic", "Stir it with a spoon or a pen."], Shake: ["DrinkMREFlask", "Shake it in an MRE flask."],
        Centrifuge: ["HandheldMixerPaperCentrifuge", "Spin it in the paper centrifuge. 30u at most."] };
    const USE = { grind: "grind it", juice: "juice it", pour: "pour it", grow: "grind what grows", draw: "draw your own" };

    const picture = (tide, name, words, scale = 2) => {
        const [src, width, height] = tide.den[name];
        return `<img class="scrawl" src="${src}" alt="${esc(words)}" style="width:${width * scale}px">`;
    };
    const name = (tide, reagent) => tide.reagents[reagent][0];
    const thing = (tide, id) => tide.things[id];
    const many = (words, count) => (count > 1 && /(banana|pill|packet|flare)$/.test(words) ? words + "s" : words);
    const from = (tide, place) => (place === "servitor" ? "Grow it. Seeds from the MegaSeed Servitor" : tide.places[place][0]);
    const drop = (tide, reagent) => `<img src="${tide.reagents[reagent][2]}" alt="">`;

    /** What a recipe ends up as, in a few words. */
    const result = (tide, recipe) => (recipe.makes ? `${u(recipe.gives.find(([r]) => r === recipe.makes)[1])} of ${name(tide, recipe.makes).toLowerCase()}` : recipe.what);

    const face = (tide, recipe) => (recipe.makes ? tide.reagents[recipe.makes][2] : tide.things[recipe.grab[0][0]][1]);

    /** Everything a search can hit in a recipe: its name, what it does and every ingredient. */
    const words = (tide, r) => [r.name || r.title, r.about, r.why, r.does, r.makes && name(tide, r.makes), r.what,
        ...(r.need || []).map(([k]) => name(tide, k)), ...(r.products || []).map(([k]) => name(tide, k)),
        ...(r.grab || []).map(([k]) => (tide.things[k] ? tide.things[k][0] : name(tide, k)))].filter(Boolean).join(" ").toLowerCase();

    const matches = (tide, wanted) => {
        const has = (r) => words(tide, r).includes(wanted);
        const near = (r) => ((r.name || r.title).toLowerCase().includes(wanted) ? 0 : 1);
        return { good: tide.good.filter(has), rest: tide.rest.filter(has).sort((a, b) => near(a) - near(b)) };
    };

    const card = (tide, recipe, on) => `<a class="scrap${on === recipe.id ? " on" : ""}" href="#/tide/${recipe.id}">`
        + `<img src="${face(tide, recipe)}" alt=""><span><b>${esc(recipe.title)}</b>`
        + `<strong>${esc(result(tide, recipe))}</strong><small>${esc(recipe.why)}</small></span></a>`;

    const line = (tide, r, on) => `<a class="chip${on === r.id ? " on" : ""}" href="#/tide/${r.id}">`
        + `<img src="${r.img || tide.reagents[r.products[0][0]][2]}" alt="" loading="lazy"><span>${esc(big(r.name))}</span>`
        + marks(tide, r) + "</a>";

    /** The tools a recipe asks for, and whether something has to be grown. */
    const marks = (tide, r) => `<i>${[r.how && HOW[r.how][0], r.heat && "KitchenMicrowave"].filter(Boolean)
        .map((id) => `<img src="${tide.things[id][1]}" alt="${esc(tide.things[id][0])}" title="${esc(big(tide.things[id][0]))}">`).join("")}</i>`;

    function list(tide, state) {
        const wanted = state.search.trim().toLowerCase(), on = state.tideId;
        if (wanted) {
            const { good, rest } = matches(tide, wanted);
            return `<div class="den">${good.length + rest.length ? "" : `<p class="dim">Nobody down here knows about "${esc(wanted)}".</p>`}`
                + `<div class="scraps">${good.map((r) => card(tide, r, on)).join("")}</div>`
                + `<div class="chips">${rest.map((r) => line(tide, r, on)).join("")}</div></div>`;
        }
        return `<div class="den"><div class="tunnel" role="img" aria-label="A maintenance tunnel with its door boarded up, a crossed-out Chem sign, and somebody's stash on the floor"></div>`
            + `<div class="board"><h1>${picture(tide, "title", "Graytider's chem", 3)}</h1>`
            + `<p>Chem won't let you in. Fine. Here are ${tide.rest.length} things you can make from lockers, vending machines and plants, `
            + `with no ID, no dispenser and no ChemMaster.</p></div>`
            + tide.goodSections.map((title, i) => (i ? "" : `<h2>${picture(tide, "good", "The good stuff")}</h2>`) + `<h3>${esc(title)}</h3>`
                + `<div class="scraps">${tide.good.filter((r) => r.section === title).map((r) => card(tide, r, on)).join("")}</div>`).join("")
            + `<h2>${picture(tide, "shelf", "Just take it")}</h2><p class="dim">No mixing. These machines and closets have no lock.</p><div class="shelf">`
            + tide.shelf.map(([id, place, note]) => `<div><img src="${tide.things[id][1]}" alt=""><span><b>${esc(big(tide.things[id][0]))}</b>`
                + `<small>${esc(note)}</small><small class="at">${esc(tide.places[place][0])}</small></span></div>`).join("") + "</div>"
            + `<h2>${picture(tide, "tools", "Build your own lab")}</h2><div class="tools">`
            + tide.tools.map(({ id, does, how, note, parts }) => `<div class="tool"><img src="${tide.things[id][1]}" alt=""><div><b>${esc(big(tide.things[id][0]))}</b> `
                + `<em>${esc(does)}</em><p>${esc(how)}</p>`
                + (parts.length ? `<p class="parts">${parts.map(([part, count]) => `<span><img src="${tide.things[part][1]}" alt="">${count > 1 ? "×" + count : ""}</span>`).join("")}</p>` : "")
                + `<small>${esc(note)}</small></div></div>`).join("") + "</div>"
            + `<h2>${picture(tide, "raid", "Where to look")}</h2><div class="raid">`
            + Object.entries(tide.places).map(([place, [called, img, note]]) => `<div><img src="${img}" alt=""><span><b>${esc(called)}</b><small>${esc(note)}</small>`
                + `<small class="haul">${(tide.loot[place] || []).map((id) => `<img src="${tide.things[id][1]}" alt="${esc(tide.things[id][0])}" title="${esc(big(tide.things[id][0]))}" loading="lazy">`).join("")}</small></span></div>`).join("") + "</div>"
            + `<h2>${picture(tide, "rest", "Everything else")}</h2><p class="dim">Useful or not, it can be done. A little picture on the right means it needs that tool.</p>`
            + tide.sections.map((title) => {
                const found = tide.rest.filter((r) => r.section === title), open = !state.opened.has("tide:" + title);
                return `<button class="crate" data-fold="tide:${esc(title)}" aria-expanded="${open}"><span>${open ? "▾" : "▸"}</span>${esc(title)}<small>${found.length}</small></button>`
                    + (open ? `<div class="chips">${found.map((r) => line(tide, r, on)).join("")}</div>` : "");
            }).join("") + `</div>`;
    }

    /** Where an ingredient comes from: lying around, or made with another of these recipes. */
    function source(tide, reagent) {
        const ways = (tide.sources[reagent] || []).map(({ how, item, u: amount, place, with: rest }) => {
            const [called, img] = thing(tide, item);
            return `<li><img src="${img}" alt=""><span><b>${esc(big(called))}</b>: ${USE[how]}, ${u(amount)}${how === "pour" ? " in it" : how === "draw" ? " a go" : " each"}.`
                + ` <small>${esc(from(tide, place))}${rest.length ? `. Comes with ${rest.map((r) => esc(name(tide, r).toLowerCase())).join(", ")}` : ""}</small></span></li>`;
        });
        const made = tide.madeBy[reagent];
        if (made) ways.push(`<li><img src="${tide.reagents[reagent][2]}" alt=""><span><a href="#/tide/${made}">Make it</a> <small>${tide.sources[reagent] ? "if you can't find any" : "nobody leaves it lying around"}</small></span></li>`);
        return `<ul>${ways.join("")}</ul>`;
    }

    const top = (img, title, under) => `<div class="tape"></div><div class="name"><img src="${img}" alt=""><div><h1>${esc(title)}</h1><p>${esc(under)}</p></div>`
        + `<a class="shut" href="#/tide" title="Close this page" aria-label="Close this page">✕</a></div>`;

    const steps = (tide, all) => `<ol class="do">${all.map(([words, pot], i) => `<li><img src="${tide.den[i + 1][0]}" alt="${i + 1}"><div>${esc(words)}`
        + (pot && pot.length ? `<small>In it: ${pot.map(([r, a]) => `${u(a)} ${esc(name(tide, r).toLowerCase())}`).join(", ")}</small>` : "") + "</div></li>").join("")}</ol>`;

    function goodPage(tide, recipe) {
        const grab = recipe.grab.map(([id, count, place]) => {
            const found = thing(tide, id), called = found ? found[0] : name(tide, id).toLowerCase();
            return `<li><img src="${found ? found[1] : tide.reagents[id][2]}" alt=""><span><b>${found ? `${count} ${esc(many(called, count))}` : `${count}u ${esc(called)}`}</b> <small>${esc(from(tide, place))}</small></span></li>`;
        }).join("");
        const extra = recipe.gives.filter(([r]) => r !== recipe.makes);
        return top(face(tide, recipe), recipe.title, `Makes ${result(tide, recipe).replace(/^An? /, (a) => a.toLowerCase())}`)
            + `<p class="why">${esc(recipe.why)}</p>`
            + (recipe.does ? `<p>${esc(first(recipe.does))}${/[.!?]$/.test(first(recipe.does)) ? "" : "."}${recipe.od ? ` <b class="od">Overdose from ${recipe.od}u.</b>` : ""}</p>` : "")
            + `<h2>Grab</h2><ul class="grab">${grab}${recipe.tools.map((id) => `<li><img src="${tide.things[id][1]}" alt=""><span><b>${esc(big(tide.things[id][0]))}</b> <small>${esc(tide.tools.find((tool) => tool.id === id).how)}</small></span></li>`).join("")}</ul>`
            + `<h2>Do</h2>${steps(tide, recipe.steps.map(([words, pot], i) => [words, i === recipe.steps.length - 1 ? [] : pot]))}`
            + (recipe.gives.length ? `<h2>You get</h2><ul class="grab">${recipe.gives.filter(([r]) => r === recipe.makes).map(([r, a]) => `<li>${drop(tide, r)}<span><b>${u(a)} ${esc(name(tide, r).toLowerCase())}</b></span></li>`).join("")}</ul>`
                + (extra.length ? `<p class="dim">Mixed in with it: ${extra.map(([r, a]) => `${u(a)} ${esc(name(tide, r).toLowerCase())}`).join(", ")}.</p>` : "") : "")
            + `<p class="tip">${esc(recipe.tip)}</p>`;
    }

    function restPage(tide, recipe) {
        const parts = (n) => `${Math.round(n * 100) / 100} part${n === 1 ? "" : "s"}`;
        const need = [...recipe.need, ...(recipe.with || []).filter((k) => !recipe.need.some(([r]) => r === k)).map((k) => [k, 0])];
        const thingMade = !recipe.products.length;
        const todo = [[need.length === 1 ? `Get ${name(tide, need[0][0]).toLowerCase()} in a container.`
            : `Mix ${need.map(([r, n]) => (n ? `${thingMade ? u(n) : Math.round(n * 100) / 100} ${name(tide, r).toLowerCase()}` : `a little ${name(tide, r).toLowerCase()}`)).join(" + ")}${thingMade ? "" : ", in parts"}.`]];
        if (recipe.heat) todo.push([`Microwave it. It has to reach ${recipe.heat} K.`]);
        if (recipe.how) todo.push([HOW[recipe.how][1]]);
        todo.push([recipe.section.startsWith("Bangs") && thingMade ? "Be somewhere else." : thingMade ? "Pick it up. It pops out of the container." : "Done."]);
        return top(recipe.img || tide.reagents[recipe.products[0][0]][2], big(recipe.name), recipe.about ? first(recipe.about) : recipe.section)
            + `<h2>What goes in</h2>${need.map(([r, n]) => `<div class="part"><div>${drop(tide, r)}<b>${esc(name(tide, r))}</b><span>${n ? (thingMade ? u(n) : parts(n)) : "a little"}</span></div>${source(tide, r)}</div>`).join("")}`
            + `<h2>Do</h2>${steps(tide, todo)}`
            + (recipe.products.length ? `<h2>You get</h2><ul class="grab">${recipe.products.map(([r, n]) => `<li>${drop(tide, r)}<span><b>${esc(name(tide, r))}</b> <small>${parts(n)}</small></span></li>`).join("")}</ul>` : "")
            + (recipe.page ? `<p><a href="#/${recipe.page}">How the chemists do it</a></p>` : "");
    }

    const find = (tide, id) => tide.good.find((r) => r.id === id) || tide.rest.find((r) => r.id === id) || null;
    const page = (tide, recipe) => `<div class="slip">${recipe.title ? goodPage(tide, recipe) : restPage(tide, recipe)}`
        + `<button class="report" data-feedback>Something wrong with this recipe?</button></div>`;
    return { list, page, find, matches };
})();

if (typeof module !== "undefined") module.exports = Tide;
else window.Tide = Tide;
