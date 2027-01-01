"use strict";

const LABEL_LIMIT = 50; // The hand labeler refuses a longer paste.

const INBOX = "https://cheat-chem-feedback.pages.dev/messages";
const BUILDS = "https://cheat-chem-feedback.pages.dev/builds";
const NOT_POSSIBLE = "Not possible with plumbing"; // The section of what no plumbing machine can make.

const esc = (words) => String(words).replace(/[&<>"]/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

const sizeIndex = (data, size) => Math.max(0, Math.min(data.sizes.length - 1, Math.floor(size / 5) - 1));

/** What to show from a list with one thing for each container size and another for each amount to make. Those make the
 *  amount or more, never less. */
const shownAt = (data, state, bySize, byAim) => (state.aim ? byAim[Math.max(0, data.aims.indexOf(state.aim))]
    : bySize[sizeIndex(data, state.size)]);

const pageFor = (data, state, file) => (state.ratio ? file.ratio : file.pages[shownAt(data, state, file.at, file.aims)]);

/** What a report says about where the reader was. */
function feedbackContext(data, state, entry) {
    const amount = state.ratio ? "ratios" : state.aim ? `make at least ${state.aim}u` : `${state.size}u container`;
    if (state.dept === "tide") {
        return `Graytider's chem${state.tideId ? `: ${state.tideId}` : ""}\nGame files: ${data.version.date} (${data.version.commit})`;
    }
    if (state.dept === "atmos") {
        const tab = ATMOS_TABS.find(([id]) => id === state.atmosView);
        return `Atmos: ${state.atmosItem ? state.atmosItem.name : tab[1]}\n`
            + `Game files: ${data.version.date} (${data.version.commit})`;
    }
    const variant = entry && (entry.variants || []).find((v) => v.id === state.variant);
    return (entry ? `Recipe: ${entry.name}${variant ? ` (${variant.name})` : ""}, ${amount}\n` : "")
        + `Game files: ${data.version.date} (${data.version.commit})`;
}

/** A blueprint's address is a number with a bit for each medicine it makes, so any pick has a page and a link. */
const find = (data, view, id) => (view === "blueprint" ? blueprintEntry(data, id)
    : data.entries.find((e) => e.v === view && e.id === id));

/** Everything the dispenser makes in one beaker can be poured by hand too: the same recipes, listed once more. */
const withJugs = (data) => ({ ...data, entries: [...data.entries, ...data.entries.filter((e) => e.v === "auto").map((e) => ({ ...e, v: "hand", variants: undefined }))] });

/** The page that tells how to make a reagent, if there is one. */
const pageOf = (data, reagent) => data.entries.find((e) => e.k === reagent && e.v === "auto")
    || data.entries.find((e) => e.k === reagent && e.v === "book");

/** The label with the game's colour tag, which counts towards the labeler's limit. What does not fit goes in this
 *  order: the closing tag, the spaces around |, the middle parts, and only then the end of the text. */
function colouredLabel(words, ink, limit = LABEL_LIMIT) {
    const tag = "[color=#" + [1, 3, 5].map((i) => Math.round(parseInt(ink.slice(i, i + 2), 16) / 17).toString(16))
        .join("") + "]";
    const parts = words.split("|").map((part) => part.trim());
    const tries = [words + "[/color]", words, parts.join("|")];
    if (parts.length > 2) tries.push(parts[0] + "|" + parts[parts.length - 1]);
    const fits = tries.find((text) => (tag + text).length <= limit);
    return fits === undefined ? (tag + tries[tries.length - 1]).slice(0, limit) : tag + fits;
}

/** How well an entry matches: name start, name, what it is good for, side effects. */
function rank(entry, wanted) {
    const name = entry.name.toLowerCase();
    if (name.startsWith(wanted)) return 0;
    if (name.includes(wanted) || entry.k.toLowerCase().includes(wanted)) return 1;
    const at = entry.about.findIndex((words) => words.toLowerCase().includes(wanted));
    return at < 0 ? null : 2 + at;
}

/** The sections of the list: [title, entries], in the order shown. */
function sections(data, state) {
    const byName = data.entries.filter((e) => !e.hidden).sort((a, b) => a.name.localeCompare(b.name));
    const blueprints = ["0", ...data.builds.sets.map((s) => s.id)].map((id) => blueprintEntry(data, id));
    const wanted = state.search.trim().toLowerCase();
    if (wanted) {
        const all = [...blueprints, ...byName];
        // Jug recipes are the dispenser's, so they only come up in their own tab.
        return data.views.filter((view) => (view.v === "hand") === (state.view === "hand")).map((view) => [view.name, all.filter((e) => (e.v === "blueprint" ? "plumbing" : e.v) === view.v && rank(e, wanted) !== null)
            .sort((a, b) => rank(a, wanted) - rank(b, wanted))]).filter(([, found]) => found.length);
    }
    const mine = [...(state.view === "plumbing" ? blueprints : []), ...byName.filter((e) => e.v === state.view)];
    const pinned = (e) => state.pins.has(e.v + ":" + e.k);
    return [["Favourites", mine.filter(pinned)], ...data.order[state.view].map(
        (title) => [title, mine.filter((e) => !pinned(e) && e.section === title)])].filter(([, found]) => found.length);
}

function banner(data, title, count, open) {
    const style = data.styles[title] || { colour: "#d4d4d4", decor: [] };
    return `<button class="banner" style="--c:${style.colour}" data-fold="${esc(title)}" aria-expanded="${open}">`
        + `<span class="fold">${open ? "▾" : "▸"}</span>`
        + (style.badge ? `<img class="badge" src="${style.badge}" alt="">` : "")
        + `<h2>${esc(title)}</h2><span class="count">${count}</span>`
        + `<span class="decor">${style.decor.map((d) => `<img src="${d}" alt="">`).join("")}</span></button>`;
}

function tile(data, state, e) {
    let side = "", small = false;
    if (e.yields && !state.ratio) {
        const made = shownAt(data, state, e.yields, e.aims);
        side = made ? made + "u" : "too small";
        small = !made;
    } else if (e.v === "grind" && e.yield) {
        side = e.yield;
    }
    const on = state.page === e.v + "/" + e.id ? " on" : "";
    return `<a class="tile${on}${small ? " small" : ""}" style="--c:${e.ink}" href="#/${e.v}/${e.id}" `
        + `title="${esc(e.desc || e.under)}"><span class="icon"><img src="${e.img}" alt="" loading="lazy"></span>`
        + `<span class="words"><b>${esc(e.name)}</b><small>${esc(e.under)}</small></span>`
        + `<span class="side">${side}</span></a>`;
}

function renderList(data, state) {
    const searching = state.search.trim() !== "";
    const found = sections(data, state);
    if (!found.length) return `<p class="dim">Nothing matches "${esc(state.search.trim())}".</p>`;
    return found.map(([title, entries]) => {
        const open = searching || !state.folded.has(title);
        return banner(data, title, entries.length, open)
            + (open ? `<div class="tiles">${entries.map((e) => tile(data, state, e)).join("")}</div>` : "");
    }).join("");
}

/** The curiosities: sections start folded, and a search opens every one that has a match. */
function renderExtras(data, state) {
    const wanted = state.search.trim().toLowerCase();
    return data.extras.map(({ title, cards }) => {
        const found = cards.filter((card) => card.replace(/<.*?>/g, " ").toLowerCase().includes(wanted));
        if (!found.length) return "";
        const open = wanted !== "" || state.opened.has(title);
        return banner(data, title, found.length, open)
            + (open ? found.map((card) => `<div class="extra">${card}</div>`).join("") : "");
    }).join("") || `<p class="dim">Nothing matches "${esc(state.search.trim())}".</p>`;
}

/** The way into the sandbox: its lessons in order, and an empty floor. */
const renderLearn = (data) => `<div class="learn"><div class="card hero"><img src="sandbox.webp" alt="A build running in the sandbox, with every chemical on its way"><div><h1>Build &amp; Learn</h1>`
    + `<p>Build plumbing right here, with the game's own machines and rules, and watch every chemical flow. `
    + `It works on a phone too, and nothing you do can blow up the station.</p>`
    + `<div class="choices"><a class="main" href="build/#l=${data.lessons[0].id}">Start with the first lesson</a>`
    + `<a href="build/#community">Community builds</a>`
    + `<a href="build/">Open the sandbox</a></div></div></div>`
    + `<div class="tiles">${data.lessons.map(({ id, title, brief }, i) => `<a class="tile lesson" style="--c:#5999ff" href="build/#l=${id}">`
        + `<span class="icon">${i + 1}</span><span class="words"><b>${esc(title)}</b><small>${esc(brief)}</small></span></a>`).join("")}</div>`
    + `<div id="community-builds"></div>`
    + `<p class="dim">The medicine lessons use builds and recipes by Waiter, from "Big Fred's complete guide to plumbing". `
    + `<a href="build/credits.html">Everyone who made this possible</a></p></div>`;

function reagentRow(data, entry, [reagent, amount, presses], under = "") {
    const [name, ink, img] = data.reagents[reagent];
    const page = pageOf(data, reagent);
    const shown = page && page !== entry ? `<a class="name" href="#/${page.v}/${page.id}">${esc(name)}</a>`
        : `<span class="name">${esc(name)}</span>`;
    return `<div class="row" style="--c:${ink}"><img src="${img}" alt="">${shown}`
        + (presses && presses.includes("+") ? `<span class="presses">${presses}</span>` : "")
        + `<span class="qty">${amount}</span></div>` + (under ? `<div class="dim">${esc(under)}</div>` : "");
}

const note = (kind, words) => `<p class="${kind}">${esc(words[0].toUpperCase() + words.slice(1))}</p>`;

function stepCard(data, state, entry, step, number) {
    const [reagentName, ink] = data.reagents[step.r];
    const page = step.title ? null : pageOf(data, step.r);
    const title = step.title || reagentName;
    const key = entry.v + "/" + entry.id + "/" + number;
    const done = state.ticks.has(key);
    const shown = page && page !== entry ? `<a class="name" href="#/${page.v}/${page.id}">${esc(title)}</a>`
        : `<span class="name">${esc(title)}</span>`;
    return `<div class="card"><div class="step-title" style="--c:${ink}">`
        + `<button class="tick${done ? " done" : ""}" data-tick="${key}" title="Mark this step as done">`
        + `${done ? "✓" : number}</button>${shown}<span>${step.a}</span></div>`
        + step.groups.map((group) => `<div class="group">${group.h}</div>`
            + group.rows.map((r) => reagentRow(data, entry, r)).join("")).join("")
        + step.before.map(([kind, words]) => note(kind, words)).join("")
        + step.notes.map((words) => note("warn", words)).join("")
        + `<button class="copy" data-copy="${esc(title)}" data-ink="${ink}">Copy label</button></div>`;
}

function renderBlock(data, state, entry, block) {
    if (block.raw) return block.raw;
    if (block.build) return buildCard(data, block);
    if (block.spin) return spinPicture(block.spin);
    if (block.vials) return vialsCard(data, block);
    if (block.drops) {
        const { name, href, img, count } = block.drops;
        return `<div class="card"><div class="head">Drops</div><div class="row" style="--c:var(--gold)"><img src="${img}" alt="">`
            + `<a class="name" href="${href}">${esc(name)}</a><span class="qty">${count}</span></div></div>`;
    }
    if (block.sandbox) return '<button class="main" data-sandbox>Try it in the sandbox</button>';
    if ("pick" in block) return pickCard(data, block.pick);
    if (block.list) {
        return `<div class="card"><div class="head">${esc(block.list)}</div>`
            + `<ol>${block.items.map((words) => `<li>${esc(words)}</li>`).join("")}</ol>${note("dim", block.after)}</div>`;
    }
    if (block.note) return note(block.k, block.note);
    if (block.steps) {
        return `<div class="steps">${block.steps.map((s, i) => stepCard(data, state, entry, s, i + 1)).join("")}</div>`;
    }
    if (block.boxes) {
        return `<div class="boxes">${block.boxes.map((box) => `<div class="card"><div class="head">${box.h}</div>`
            + `<div class="mix">${box.mix.map(([ink, share]) => `<i style="flex:${share};background:${ink}"></i>`)
                .join("")}</div>`
            + box.rows.map((r, i) => reagentRow(data, entry, r, box.under[i])).join("")
            + box.before.map(([kind, words]) => note(kind, words)).join("") + "</div>").join("")}</div>`;
    }
    return `<div class="card"><div class="head">${block.card}</div>`
        + (block.text ? `<div>${esc(block.text)}</div>` : "")
        + block.rows.map((r, i) => reagentRow(data, entry, r, block.under && block.under[i])).join("") + "</div>";
}

/** What 1u of a chemical heals and hurts. */
const doseCard = (entry) => `<div class="card doses"><div class="head">What 1u does`
    + ` <span class="dim">over ${entry.lasts}s</span></div>` + entry.doses.map((dose) =>
        `<div class="group ${dose.k}">${esc(dose.h)}</div>` + dose.rows.map(([words, amount]) =>
            `<div class="row"><span class="name">${esc(words)}</span><span class="qty">${esc(amount)}</span></div>`)
            .join("")).join("")
    + (new Set(entry.doses.map((dose) => dose.k)).size < entry.doses.length
        ? '<div class="dim">Lines that apply at the same time add up.</div>' : "") + "</div>";

// ---------------------------------------------------------------- plumbing. Made here: there are thousands of blueprints.

const medicinesOf = (builds, id) => builds.groups.medicines.filter((_, i) => id >> i & 1);
const counted = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
const units = (amount) => `${Math.round(amount * 100) / 100}u`;

function blueprintEntry(data, id) {
    if (!/^\d+$/.test(id) || Number(id) >= 2 ** data.builds.groups.medicines.length) return undefined;
    const made = medicinesOf(data.builds, id);
    const name = id === "0" ? "Pick your medicines" : (data.builds.sets.find((s) => s.id === id) || { name: "Blueprint" }).name;
    const names = made.map((m) => data.reagents[m][0]);
    return { v: "blueprint", k: id, id, name, under: names.join(", ") || "The smallest build for it", about: [names.join(", "), "blueprint"],
        section: "Blueprints", ink: made.length ? data.reagents[made[0]][1] : "#5999ff", img: data.views.find((v) => v.v === "plumbing").img };
}

/** The build for a pick of medicines, or why there is none. */
function blueprintPlan({ plans, groups, holds }, id) {
    const picked = medicinesOf({ groups }, id);
    if (!picked.length) return { why: "Pick what you want to make. You get the smallest build that makes all of it." };
    if (picked.length === 1) return { plan: plans[picked[0]] };
    if (picked.length > holds.filter) {
        return { why: `An inline filter lets through ${holds.filter} chemicals at most. Take ${picked.length - holds.filter} out.` };
    }
    const found = groups.builds[id];
    if (!found) return { why: "No build for these worked every time in the simulator. Take one out." };
    return { plan: { ...found, reactors: found.reactors.map((i) => groups.reactors[i]) } };
}

/** What goes into each reactor for the amount wanted. A reactor only starts once it has everything it asked for. */
function batchesOf(plan, targets, size) {
    const wanted = Object.fromEntries(targets.map((t) => [t, size])), stays = {}, batches = {};
    for (const reactor of [...plan.reactors].reverse()) { // Each comes after the ones that make its ingredients.
        const times = batches[reactor.makes] = Math.ceil(wanted[reactor.makes] / reactor.gives - 1e-9);
        const kept = Object.fromEntries(reactor.keeps);
        for (const [reagent, asked] of reactor.needs) {
            const stay = kept[reagent] || 0;
            wanted[reagent] = (wanted[reagent] || 0) + (asked - stay) * times + stay;
            if (stay) stays[reagent] = (stays[reagent] || 0) + stay;
        }
    }
    return { batches, wanted, stays };
}

/** Everything the page says about a build. Machines are numbered like in the picture. */
function buildPage(data, plan, targets, size) {
    const { shapes, where, effects, holds } = data.builds;
    const name = (reagent) => data.reagents[reagent][0];
    const { reactors, synthesizers, byHand } = plan;
    const loop = reactors.some((r) => r.needs.some(([asked]) => reactors.some((other) => other.makes === asked)));
    const { batches, wanted, stays } = batchesOf(plan, targets, size);
    const first = synthesizers.length + byHand.length + 1;
    const everything = targets.map(name).join(", ");
    const heat = (r) => `Temperature: ${r.kelvin ? r.kelvin + " K" : "leave as it is"}`;
    const machines = [
        ...synthesizers.map((r) => ({ makes: r, is: "Synthesizer", tip: [`Set it to ${name(r)}`] })),
        ...byHand.map((r) => ({ makes: r, is: "Input", tip: [`Pour ${name(r)} into it`] })),
        ...reactors.map((r) => ({ makes: r.makes, is: "Reactor", tip: [...r.needs.map(([asked, amount]) => `${name(asked)}: ${amount}u`), heat(r)] })),
        ...(loop ? [{ makes: targets.length === 1 ? targets[0] : null, is: "Inline filter", tip: [`Add only ${everything}`] }] : []),
        { makes: null, is: "Smart dispenser", tip: [`Fills with ${everything}`] }];
    const single = targets.length === 1, times = batches[targets[0]];
    const makes = single ? times * reactors.find((r) => r.makes === targets[0]).gives : size;
    const each = single ? "" : " of each";
    const shape = [synthesizers.length, byHand.length, reactors.length, Number(loop)].join("-");
    const notes = Object.keys(effects).filter((e) => reactors.some((r) => r.effects.includes(e))).map((e) => effects[e]);
    if (makes > holds.dispenser) notes.push(`The smart dispenser holds ${holds.dispenser}u of a chemical: empty it as it fills.`);
    const need = [[synthesizers.length, "synthesizer"], [byHand.length, "input"], [reactors.length, "reactor"],
        [Number(loop), "inline filter"], [1, "smart dispenser"]].filter(([n]) => n).map(([n, word]) => counted(n, word)).join(", ");
    const blocks = [...notes.map((words) => ({ note: words, k: "alert" })),
        { build: need, shape, img: `img/plumbing-${shape}.png`, machines, size: shapes[shape].size, at: shapes[shape].machines },
        { boxes: reactors.map((r, i) => ({ h: `Reactor ${first + i}: ${name(r.makes)}`,
            mix: r.needs.map(([asked, amount]) => [data.reagents[asked][1], amount]),
            rows: r.needs.map(([asked, amount]) => [asked, `${amount}u`]), under: [],
            before: [["head", heat(r)], ["dim", `Makes ${r.gives}u a batch`]] })) }];
    if (byHand.length) {
        blocks.push({ card: `Bring by hand, for ${units(makes)}${each}`, rows: byHand.map((r) => [r, units(wanted[r])]),
            under: byHand.map((r) => where[r] + (stays[r] ? ` ${units(stays[r])} of it stays in the reactor and is never used up.` : "")
                + (wanted[r] > holds.input ? ` An input holds ${holds.input}u, so refill it.` : "")) });
    }
    const seconds = plan.seconds < 90 ? `${plan.seconds} seconds` : `${Math.round(plan.seconds / 60)} minutes`;
    blocks.push({ sandbox: true }, { list: "How to put it together", items: [
        "Copy the picture. A white square or an arrow is where two pieces are joined: turn each one so that it joins there. Dark ends join nothing. Red arrows go into a machine and blue ones come out.",
        synthesizers.length && "Pick the chemical in each synthesizer.",
        loop && `Add only ${everything} to the inline filter. It is the only way out: all the rest goes round until a reactor takes it.`,
        `Set ${reactors.length > 1 ? "each reactor" : "the reactor"}: the chemicals, the amounts and the temperature.`,
        byHand.length && "Pour what you brought into its input.",
    ].filter(Boolean), after: `Tested in the simulator: the first 60u${each} take about ${seconds}.` });
    return { sub: single ? `${units(makes)} in ${times} batch${times === 1 ? "" : "es"}` : shapes[shape].size.join(" x ") + " tiles", blocks };
}

/** A build the way the sandbox reads it, set up and with its inputs full. */
function sandboxBuild(data, entry) {
    const { plans, shapes } = data.builds, targets = entry.v === "plumbing" ? [entry.k] : medicinesOf(data.builds, entry.id);
    const plan = entry.v === "plumbing" ? plans[entry.k] : blueprintPlan(data.builds, entry.id).plan;
    const { machines, shape } = buildPage(data, plan, targets, 60).blocks.find((b) => b.build);
    const { machines: at, pieces } = shapes[shape];
    const room = 293.15, top = Math.max(...pieces.map(([, , y]) => y)), cents = (list) => list.map(([id, u]) => [id, Math.round(u * 100)]);
    const settings = [...plan.synthesizers.map((id) => ({ sy: { on: true, id } })),
        ...plan.byHand.map((id) => ({ s: { input: { contents: cents([[id, data.builds.holds.input]]), temperature: room } } })),
        ...plan.reactors.map((r) => ({ re: { on: true, t: r.kelvin || room, ids: cents(r.needs) } })), { f: { on: true, ids: targets } }];
    return pieces.map(([p, x, y, r]) => {
        const number = at.findIndex(([mx, my]) => mx === x && top - my === y);
        return { p, x, y, r, ...(number >= 0 && machines[number].is !== "Smart dispenser" ? settings[number] : {}) };
    });
}

/** The address that carries a build: deflated JSON, as in the sandbox's own links. */
async function sandboxLink(build) {
    const packed = await new Response(new Blob([JSON.stringify(build)]).stream().pipeThrough(new CompressionStream("deflate-raw"))).arrayBuffer();
    const text = btoa(String.fromCharCode(...new Uint8Array(packed)));
    return "build/#b=" + text.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** The page of a chemical's build or of a blueprint. An amount to make counts like a container of that size. */
function plumbingPage(data, state, entry) {
    const size = state.aim || state.size;
    if (entry.v === "plumbing") {
        const plan = data.builds.plans[entry.k];
        return plan ? buildPage(data, plan, [entry.k], size)
            : { sub: NOT_POSSIBLE, blocks: [{ note: data.builds.notPossible, k: "warn" }] };
    }
    const picked = medicinesOf(data.builds, entry.id), { plan, why } = blueprintPlan(data.builds, entry.id);
    const page = plan ? buildPage(data, plan, picked, size) : { sub: counted(picked.length, "medicine") + " picked", blocks: [{ note: why, k: "dim" }] };
    return { ...page, blocks: [{ pick: Number(entry.id) }, ...page.blocks] };
}

const pickCard = (data, picked) => `<div class="card"><div class="head">What do you want to make?</div><div class="picks">`
    + data.builds.groups.medicines.map((m, i) => `<a href="#/blueprint/${picked ^ (1 << i)}" class="${picked >> i & 1 ? "on" : ""}" `
        + `style="--c:${data.reagents[m][1]}">${esc(data.reagents[m][0])}</a>`).join("") + "</div></div>";

/** The picture of a build. Each machine in it tells how to set it, and the list under it has the same numbers. */
function buildCard(data, { build, img, machines, size, at }) {
    const named = ({ is, makes }) => is + (makes ? ": " + data.reagents[makes][0] : "");
    return `<div class="card"><div class="head">Machines you need</div><div class="dim">${esc(build)}</div>`
        + `<div class="build" style="--w:${size[0]};--h:${size[1]}"><img src="${img}" alt="The build, with its machines numbered">`
        + machines.map((machine, i) => `<button style="--x:${at[i][0]};--y:${at[i][1]}" aria-label="${esc(named(machine))}" `
            + `data-tip="${esc([`${i + 1}. ${named(machine)}`, ...machine.tip].join("\n"))}"></button>`).join("") + "</div>"
        + `<div class="dim">White squares and arrows show where pieces are joined. Point at a machine, or tap it, to see how to set it.</div>`
        + `<ol>${machines.map(({ makes, is }) => {
            if (!makes) return `<li>${esc(is)}</li>`;
            const [name, ink, beaker] = data.reagents[makes];
            return `<li><div class="row" style="--c:${ink}"><img src="${beaker}" alt=""><span class="name">${esc(name)}</span>`
                + `<span class="qty">${esc(is)}</span></div></li>`;
        }).join("")}</ol></div>`;
}

/** What a grindable/juiceable item yields per item (or per 1 in a stack). */
function grinderPage(data, state, entry) {
    const item = data.grinder[entry.k];
    const size = state.aim || state.size;
    const unit = item.s ? "per 1" : "per item";
    const modes = [["Grind", item.g], ["Juice", item.j]].filter(([, list]) => list && list.length);
    const boxes = modes.map(([label, list]) => {
        const total = list.reduce((sum, [, a]) => sum + a, 0);
        const before = [];
        if (!state.ratio) {
            if (state.aim) {
                const n = Math.max(1, Math.ceil(size / total - 1e-6));
                before.push(["dim", `${label} ${n} for at least ${size}u (${units(total * n)} total).`]);
            } else if (total > size) {
                before.push(["warn", `Needs a container that holds at least ${Math.ceil(total)}u.`]);
            } else {
                const fits = Math.floor(size / total + 1e-6);
                if (fits > 1) before.push(["dim", `Fits ${fits} in a ${size}u container (${units(total * fits)} total).`]);
            }
        }
        return {
            h: `${label} (${unit})`,
            mix: list.map(([r, a]) => [data.reagents[r][1], a]),
            rows: list.map(([r, a]) => [r, units(a)]),
            under: [],
            before,
        };
    });
    const blocks = [{ boxes }];
    if (item.p) blocks.push({ note: "Base amounts. Grown produce from botany scales with potency.", k: "dim" });
    const totals = modes.map(([label, list]) => [label, units(list.reduce((sum, [, a]) => sum + a, 0))]);
    const sub = totals.length === 1 ? `${totals[0][0]} — ${totals[0][1]} each`
        : totals.map(([label, qty]) => `${label} ${qty}`).join(" · ");
    return { sub, blocks };
}

/** What goes in a vial, the centrifuge, and what comes out. With an amount to make, how many vials each result takes. */
function spinPage(data, state, entry) {
    const recipe = data.centrifuge[entry.k];
    const parts = (list) => list.map(([r, a]) => [r, `${a} part${a === 1 ? "" : "s"}`]);
    const blocks = [], catalysts = recipe.with || [];
    if (recipe.bang) blocks.push({ note: "It explodes when the spin ends. Stand clear, and keep it out of a busy lab.", k: "alert" });
    if (state.ratio) {
        blocks.push({ card: "Put in", rows: [...parts(recipe.need), ...catalysts.map((r) => [r, "a little"])],
            under: [...recipe.need.map(() => ""), ...catalysts.map(() => "It only has to be there, and it stays in the vial.")] },
        { card: "Comes out", rows: parts(recipe.products) });
        return { sub: "in parts, for any amount", blocks };
    }
    const holds = !state.aim && state.size < 30 ? 15 : 30; // A mini vial only when that is the size picked.
    const vial = recipe.vials[holds], inside = vial.in.filter(([r]) => !catalysts.includes(r));
    const out = vial.out.reduce((sum, [, a]) => sum + a, 0), kept = vial.left.reduce((sum, [, a]) => sum + a, 0);
    const spills = Math.max(0, out + kept - holds), share = (out + kept - spills) / (out + kept);
    blocks.push({ spin: { into: mixOf(data, vial.in), out: mixOf(data, [...vial.out, ...vial.left]),
        full: vial.in.reduce((sum, [, a]) => sum + a, 0) / holds, after: Math.min(1, (out + kept) / holds) } });
    blocks.push({ card: holds === 15 ? "Put in a mini vial" : "Put in a vial", rows: vial.in.map(([r, a]) => [r, units(a)]),
        under: vial.in.map(([r]) => (catalysts.includes(r) ? "It only has to be there, and it stays in the vial." : "")) });
    blocks.push({ card: "Comes out", rows: vial.out.map(([r, a]) => [r, units(a * share)]) });
    if (recipe.drops) {
        const [name, href, img] = recipe.drops, times = Math.floor(vial.times + 1e-9);
        if (times) blocks.push({ drops: { name, href, img, count: times } });
    }
    if (spills > 0.005) blocks.push({ note: `It makes ${units(out + kept)}, more than the vial holds: ${units(spills)} of it ends up on the floor.`, k: "warn" });
    if (state.aim) {
        blocks.push({ vials: vial.out.map(([r, a]) => {
            const count = Math.ceil(state.aim / (a * share) - 1e-9);
            return [r, count, units(count * a * share), inside.map(([k, u]) => `${units(count * u)} of ${data.reagents[k][0]}`).join(" and ")];
        }), aim: state.aim });
    }
    blocks.push({ note: "The tabletop centrifuge takes one vial or mini vial at a time and spins for 10 seconds. Beakers and jugs don't fit. "
        + "No centrifuge? The paper one you make by hand holds 30u and does the same.", k: "dim" });
    return { sub: `${holds === 15 ? "one mini vial" : "one vial"}, ${units(inside.reduce((sum, [, a]) => sum + a, 0))} in`, blocks };
}

const JUG = { holds: 240, least: 5, most: 120, set: [5, 10, 15, 30, 60, 120] }; // What a jug holds and pours, from the game's files.

/** An amount in as few pours as it takes, each one that a jug can do. None for less than the smallest pour. */
function poursOf(amount) {
    if (amount < JUG.least) return [];
    const pours = Array(Math.floor(amount / JUG.most)).fill(JUG.most), rest = Math.round((amount % JUG.most) * 100) / 100;
    if (rest >= JUG.least) pours.push(rest);
    else if (rest) pours.splice(-1, 1, JUG.most / 2, JUG.most / 2 + rest);
    return pours;
}

/** A dispenser recipe done with jugs: the same amounts in the same order, each as pours. */
function handPage(data, state, entry, page) {
    const card = page.blocks.find((b) => b.card);
    if (state.ratio || !card) return page;
    const again = page.blocks.filter((b) => b.k === "alert");
    const rows = card.rows.map(([r, a]) => [r, parseFloat(a)]), small = rows.filter(([, a]) => a < JUG.least);
    const needed = new Map();
    for (const [r, a] of rows) needed.set(r, (needed.get(r) || 0) + a);
    const held = page.blocks.map((b) => b.note && b.note.match(/holds (\d+)u or more/)).find(Boolean);
    const custom = rows.some(([, a]) => poursOf(a).some((p) => !JUG.set.includes(p)));
    const blocks = [...again];
    if (held) blocks.push({ note: `Mix it in an empty ${Number(held[1]) <= JUG.holds ? "jug" : "container"} that holds ${held[1]}u or more${Number(held[1]) > JUG.holds ? ". That's more than a jug, so use a bluespace beaker or pick a smaller amount" : ""}.`, k: "dim" });
    blocks.push({ card: "Pour in, in this order", rows: rows.map(([r, a]) => [r, units(a)]),
        under: rows.map(([, a]) => {
            const pours = poursOf(a);
            return pours.length > 1 ? `${counted(pours.length, "pour")}: ${pours.map(units).join(" + ")}` : "";
        }) });
    if (small.length) blocks.push({ note: `A jug pours ${JUG.least}u at least, so this size is too small for it. Pick a bigger one, or measure the small parts with a beaker.`, k: "warn" });
    else if (custom) blocks.push({ note: "For an amount that isn't in the menu, right-click the jug, open Set Transfer Amount and press Custom.", k: "dim" });
    const stock = data.lab.stock;
    const short = [...needed].some(([r, a]) => Math.ceil(a * (again.length ? 2 : 1) / JUG.holds) > (stock[r] || 0));
    blocks.push({ card: "Jugs to take", rows: [...needed].map(([r, a]) => [r, counted(Math.ceil(a * (again.length ? 2 : 1) / JUG.holds), "jug")]),
        under: [...needed].map(([r, a]) => (Math.ceil(a * (again.length ? 2 : 1) / JUG.holds) > (stock[r] || 0) ? `The ChemVend only has ${stock[r] || 0}` : "")) });
    if (!short) blocks.push({ note: "The ChemVend has all of them when the round starts.", k: "dim" });
    return { sub: `${page.sub}, by hand`, blocks };
}

/** How to mix with jugs, above the recipes. */
const renderHand = (data) => {
    const { stock } = data.lab, jugs = Object.entries(stock).filter(([r]) => r);
    const steps = [
        ["Get the jugs", `The ChemVend in chemistry has ${jugs.reduce((sum, [, n]) => sum + n, 0)} full jugs, ${JUG.holds}u each, and ${stock[""]} empty ones. The chemist's locker has more empty ones, in boxes.`],
        ["Put an empty jug down", "On a table or on the floor, somewhere you can stay next to. This is the one you mix in."],
        ["Set how much you pour", `Hold a full jug, right-click it and open Set Transfer Amount. Pick ${JUG.set.slice(0, -1).join(", ")} or ${JUG.set.at(-1)}u, or press Custom and type any amount from ${JUG.least} to ${JUG.most}.`],
        ["Click the empty jug", "One click is one pour. Go in the order the recipe says: in another order some parts can react with each other first."],
        ["That's it", "It reacts the moment the last part goes in. Use the hand labeler on it, or nobody will know what it is."],
    ];
    return `<div class="card hand"><div class="head">Mix it yourself, no machines</div>`
        + `<p>No dispenser, no power, no waiting in line. A jug moves up to ${JUG.most}u with one click, so a full jug of medicine takes a few seconds.</p>`
        + `<ol>${steps.map(([head, words]) => `<li><b>${head}.</b> ${esc(words)}</li>`).join("")}</ol>`
        + `<div class="head">When the recipe wants more than pouring</div>`
        + `<ul><li><b>Stir:</b> use a spoon on the container, or a pen. The chemist's locker has a bar spoon.</li>`
        + `<li><b>Shake:</b> pour it in a shaker and use it in your hand.</li>`
        + `<li><b>Heat:</b> jugs don't fit on the hotplate. Pour into a beaker first.</li>`
        + `<li><b>Spin:</b> only vials go in the centrifuge, 30u each.</li>`
        + `<li><b>Pills:</b> the ChemMaster takes beakers, not jugs.</li></ul>`
        + `<p class="dim">Longer recipes work the same way: make each step of a <a href="#/book">Step by step</a> recipe in its own jug, then pour them together. `
        + `Want to try it first? <a href="build/">The sandbox</a> has jugs too. No chem access at all? That's <a href="#/tide">Graytider's chem</a>.</p></div>`;
};

/** What a machine does, how to get one, and the recipes it's for. */
function machinePage(data, entry) {
    const { does, notes, get, uses } = data.lab.pages[entry.k];
    const card = (head, inside) => `<div class="card"><div class="head">${head}</div>${inside}</div>`;
    const lines = (list) => list.map((words) => `<p>${esc(words)}</p>`).join("");
    const points = (list) => `<ul>${list.map((words) => `<li>${esc(words)}</li>`).join("")}</ul>`;
    const made = get.some((words) => words.startsWith("Made with the RPLD"));
    return { sub: esc(entry.under), blocks: [
        { raw: card("What it does", lines(does)) },
        { raw: card("How to get one", points(get) + (made ? '<p class="dim">The RPLD is in the chemist\'s locker, and cargo can order one.</p>' : "")) },
        ...(notes.length ? [{ raw: card("Good to know", points(notes)) }] : []),
        ...(uses ? [{ raw: card("What it's for", (uses.say ? `<p>${esc(uses.say)}</p>` : "")
            + (uses.split ? `<div class="splits">${uses.split.map(([from, into]) => `<span>${esc(from)}</span><span>→ ${esc(into)}</span>`).join("")}</div>` : "")
            + (uses.links ? `<div class="links">${uses.links.map(([name, href]) => `<a href="${href}">${esc(name)}</a>`).join("")}</div>` : "")) }] : []),
        { raw: '<div class="choices"><a class="main" href="build/">Try it in the sandbox</a></div>' },
    ] };
}

/** The colour of a mix, the way the game blends it: by how much there is of each. */
function mixOf(data, list) {
    const total = list.reduce((sum, [, a]) => sum + a, 0);
    const channel = (i) => Math.round(list.reduce((sum, [r, a]) => sum + parseInt(data.reagents[r][2].match(/beaker-(\w{6})/)[1].slice(i, i + 2), 16) * a, 0) / total);
    return `#${[0, 2, 4].map((i) => channel(i).toString(16).padStart(2, "0")).join("")}`;
}

/** The vial before, the machine at work and the vial after, in the game's own sprites. */
const spinPicture = ({ into, out, full, after }) => {
    const glass = (colour, share, words) => `<span class="vial" role="img" aria-label="${words}"><i class="liquid" `
        + `style="--ink:${colour};--fill:url(img/vial-fill-${Math.max(1, Math.round(share * 6))}.png)"></i></span>`;
    return `<div class="spin">${glass(into, full, "The vial before")}<span class="arrow">→</span>`
        + `<span class="centrifuge" role="img" aria-label="The centrifuge, spinning"></span><span class="arrow">→</span>`
        + `${glass(out, after, "The vial after")}</div>`;
};

/** How many vials make the amount asked for, for each thing that comes out. */
const vialsCard = (data, { vials, aim }) => `<div class="card"><div class="head">For at least ${aim}u</div>`
    + vials.map(([r, count, made, from]) => reagentRow(data, null, [r, counted(count, "vial")], `${made} from ${from}`)).join("") + "</div>";

/** What the centrifuge has to do with a chemical: what it comes out of, and what it turns into. */
function fromCentrifugeCard(data, entry) {
    const from = [], into = [];
    for (const e of data.entries) {
        if (e.v !== "spin") continue;
        const { in: inside, out } = data.centrifuge[e.k].vials[30];
        const made = out.find(([r]) => r === entry.k);
        if (made) from.push([e, made[1]]);
        else if (inside.some(([r]) => r === entry.k) && !(data.centrifuge[e.k].with || []).includes(entry.k)) into.push(e);
    }
    if (!from.length && !into.length) return "";
    from.sort((a, b) => b[1] - a[1] || a[0].name.localeCompare(b[0].name));
    const row = (e, words, amount) => `<div class="row" style="--c:${e.ink}"><img src="${e.img}" alt="">`
        + `<a class="name" href="#/spin/${e.id}">${esc(words)}</a><span class="qty">${amount}</span></div>`;
    const shown = from.slice(0, 6), rest = from.length - shown.length;
    return `<div class="card"><div class="head">In the centrifuge</div>`
        + (into.length ? `<div class="group">Spin it to get</div>${into.map((e) => row(e, e.under, "")).join("")}` : "")
        + (from.length ? `<div class="group">Comes out of a vial of</div>${shown.map(([e, a]) => row(e, e.name, units(a))).join("")}` : "")
        + (rest ? `<div class="dim">And ${rest} more: search for it in Centrifuge</div>` : "") + `</div>`;
}

/** Items that can be ground or juiced to obtain a chemical. */
function fromGrinderCard(data, entry) {
    if (!data.grinder) return "";
    const hits = [];
    for (const e of data.entries) {
        if (e.v !== "grind") continue;
        const item = data.grinder[e.k];
        if (!item) continue;
        for (const [mode, list] of [["Grind", item.g], ["Juice", item.j]]) {
            if (!list) continue;
            const found = list.find(([r]) => r === entry.k);
            if (!found) continue;
            const total = list.reduce((sum, [, a]) => sum + a, 0);
            hits.push({ e, mode, amt: found[1], purity: total ? found[1] / total : 0 });
        }
    }
    if (!hits.length) return "";
    hits.sort((a, b) => b.purity - a.purity || b.amt - a.amt || a.e.name.localeCompare(b.e.name));
    const shown = hits.slice(0, 8), rest = hits.length - shown.length;
    return `<div class="card"><div class="head">From the grinder</div>`
        + shown.map(({ e, mode, amt }) => `<div class="row" style="--c:${e.ink}"><img src="${e.img}" alt="">`
            + `<a class="name" href="#/grind/${e.id}">${esc(e.name)}</a>`
            + `<span class="presses">${mode}</span><span class="qty">${units(amt)}</span></div>`).join("")
        + (rest ? `<div class="dim">+ ${rest} more — search in Grinder</div>` : "")
        + `</div>`;
}

/** Starlight gases that condense into this chemical in a Gas Condenser. */
function fromAtmosCard(data, entry) {
    if (!data.atmos || !data.atmos.gases) return "";
    const hits = data.atmos.gases.filter((g) => g.reagent === entry.k);
    if (!hits.length) return "";
    const { condenserMultiplier: ratio, canisterMoles } = data.atmos.constants;
    return `<div class="card"><div class="head">From Atmos (Gas Condenser)</div>`
        + hits.map((g) => `<div class="row" style="--c:${esc(g.ink)}">`
            + swatch(g)
            + `<a class="name" href="#/atmos/gas/${esc(g.id)}">${esc(g.name)}</a>`
            + `<span class="presses">${ratio}u per mole · ${Math.round(canisterMoles * ratio)}u per canister</span></div>`).join("")
        + `</div>`;
}

// ---------------------------------------------------------------- atmos. Reference, calculators & sandbox.

const ATMOS_TABS = [
    ["learn", "Build & Learn", "rpd"],
    ["gases", "Gases", "canister"],
    ["reactions", "Reactions", "fire"],
    ["rpd", "RPD & Devices", "filter"],
    ["calc", "Calculators", "mixer"],
];

/** The tab that lists each kind of page. */
const ATMOS_TAB_OF = { gas: "gases", reaction: "reactions", rpd: "rpd" };

/** Community builds come from strangers: whatever isn't a list of words becomes an empty one. */
const wordList = (value) => (Array.isArray(value) ? value.filter((word) => typeof word === "string") : []);

const atmosTabs = (data) => ATMOS_TABS.map(([id, name, icon]) => ({
    v: id,
    name,
    img: (data.atmos && data.atmos.icons && data.atmos.icons[icon]) || "",
}));

const kelvinToC = (k) => `${Math.round((k - 273.15) * 10) / 10} °C`;
const fmtTempWindow = (minK, maxK) => {
    if (minK != null && maxK != null) return `${minK}–${maxK} K (${kelvinToC(minK)} to ${kelvinToC(maxK)})`;
    if (minK != null) return `≥ ${minK} K (≥ ${kelvinToC(minK)})`;
    if (maxK != null) return `≤ ${maxK} K (≤ ${kelvinToC(maxK)})`;
    return "Any temperature";
};
const shortTemp = (minK, maxK) => {
    if (minK != null && maxK != null) return `${Math.round(minK)}–${Math.round(maxK)} K`;
    return minK != null ? `≥ ${Math.round(minK)} K` : maxK != null ? `≤ ${Math.round(maxK)} K` : "Any temperature";
};

function findAtmos(data, kind, id) {
    if (!data.atmos || !id) return undefined;
    if (kind === "gas") return data.atmos.gases.find((g) => g.id === id);
    if (kind === "reaction") return data.atmos.reactions.find((r) => r.id === id);
    if (kind === "rpd") return data.atmos.rpd.find((r) => r.id === id);
    return undefined;
}

function gasChip(data, gasId) {
    const g = data.atmos.gases.find((x) => x.id === gasId);
    if (!g) return `<span class="atmos-tag">${esc(gasId)}</span>`;
    return `<a class="atmos-tag" style="--c:${esc(g.ink)}" href="#/atmos/gas/${esc(g.id)}">`
        + `<i style="background:${esc(g.color)}"></i>${esc(g.name)}</a>`;
}

function renderAtmosLearn(data, state = { folded: new Set() }) {
    const lessons = (data.atmos && data.atmos.lessons) || [];
    const firstId = lessons.length ? lessons[0].id : "meet-air";
    const rpdIcon = (data.atmos && data.atmos.icons && data.atmos.icons.rpd) || "";
    const parts = [];
    for (const lesson of lessons) {
        const key = lesson.part || "Lessons";
        let group = parts.find((p) => p[0] === key);
        if (!group) parts.push((group = [key, []]));
        group[1].push(lesson);
    }
    return `<div class="learn"><div class="card hero">`
        + (rpdIcon ? `<img class="atmos-hero-img" src="${esc(rpdIcon)}" alt="RPD pipe dispenser">` : "")
        + `<div><h1>Build &amp; Learn Atmos</h1>`
        + `<p>Never touched Atmospherics? Start from zero: what breathable air is, how the distro and waste pipes work, how to fix a broken room, and how to make Tritium, Frezon and liquids for Chemistry. It works on a phone too.</p>`
        + `<div class="choices"><a class="main" href="atmos/#l=${esc(firstId)}">Start with the first lesson</a>`
        + `<a href="atmos/#community">Community builds</a>`
        + `<a href="atmos/">Open Atmos sandbox</a></div></div></div>`
        + parts.map(([part, list]) => atmosGroup(data, state, part, list, (l) =>
            `<a class="tile lesson" style="--c:#48b8d8" href="atmos/#l=${esc(l.id)}">`
                + `<span class="icon">${lessons.indexOf(l) + 1}</span><span class="words"><b>${esc(l.title)}</b><small>${esc(l.brief)}</small></span></a>`)).join("")
        + `<div id="atmos-community-builds"></div>`
        + `<p class="dim">Runs on Starlight's own rules: 22 gases, 26 reactions and 32 RPD pieces. `
        + `<a href="atmos/credits.html">Credits and licences</a></p></div>`;
}

/** A titled group of tiles that folds away when its title is pressed. */
function atmosGroup(data, state, title, list, tileOf, open = !state.folded.has(title)) {
    return banner(data, title, list.length, open) + (open ? `<div class="tiles">${list.map(tileOf).join("")}</div>` : "");
}

/** A square in the gas's colour with its formula, or its first letters when it has none. */
function swatch(gas, size = "") {
    const { abbr, color } = gas;
    const short = abbr.length <= 4 ? abbr : abbr.includes("-") ? abbr.split("-").map((word) => word[0]).join("") : abbr.slice(0, 3);
    const [r, g, b] = [1, 3, 5].map((at) => parseInt(color.slice(at, at + 2), 16));
    const dark = r * 0.3 + g * 0.59 + b * 0.11 < 110;
    return `<span class="gas-swatch${size && " " + size}${dark ? " dark" : ""}" style="background:${esc(color)}">${esc(short)}</span>`;
}

/** What a reaction is recognised by: a flame when it burns, otherwise the gas it makes. */
function reactionIcon(data, reaction, size = "") {
    const { icons } = data.atmos;
    if (/Fire$/.test(reaction.id) || !reaction.outputs.length) {
        return `<img src="${esc(reaction.outputs.length ? icons.fire : icons.metalHydrogen)}" alt="">`;
    }
    return swatch(findAtmos(data, "gas", reaction.outputs[0]), size);
}

const gasName = (data, id) => (findAtmos(data, "gas", id) || { name: id }).name;

/** One of the reference tabs, or everything that matches the search. */
function renderAtmosList(data, state) {
    const { atmos } = data;
    const q = state.search.trim().toLowerCase();
    const match = (...fields) => !q || fields.some((f) => String(f || "").toLowerCase().includes(q));
    const names = (ids) => ids.map((id) => gasName(data, id)).join(" + ");
    const atmosTile = (kind, item, ink, icon, lines, side = "") =>
        `<a class="tile${state.page === `atmos/${kind}/${item.id}` ? " on" : ""}" style="--c:${esc(ink)}" href="#/atmos/${kind}/${esc(item.id)}">`
        + `<span class="icon">${icon}</span><span class="words"><b>${esc(item.name)}</b>${lines.map((line) => `<small>${esc(line)}</small>`).join("")}</span>`
        + `<span class="side">${esc(side)}</span></a>`;
    const groups = [];

    if (q || state.atmosView === "gases") {
        const tileOf = (g) => atmosTile("gas", g, g.ink, swatch(g), [g.effects.split(/[.:] /)[0]]);
        for (const role of new Set(atmos.gases.map((g) => g.role))) {
            groups.push([role, atmos.gases.filter((g) => g.role === role && match(g.name, g.id, g.abbr, g.role, g.effects, g.reagent)), tileOf]);
        }
    }
    if (q || state.atmosView === "reactions") {
        for (const [kind, title, ink] of [["exothermic", "Give heat", "#ff9f88"], ["endothermic", "Take heat", "#48b8d8"], ["neutral", "No heat", "#c5c5d2"]]) {
            groups.push([title, atmos.reactions.filter((r) => r.energy === kind
                && match(r.name, r.id, r.summary, r.tips, names([...r.inputs, ...r.needs]), names(r.outputs))),
            (r) => atmosTile("reaction", r, ink, reactionIcon(data, r),
                [`${names(r.inputs)} → ${names(r.outputs) || "Metal hydrogen"}`, shortTemp(r.minTempK, r.maxTempK)])]);
        }
    }
    if (q || state.atmosView === "rpd") {
        for (const cat of atmos.rpdCategories) {
            groups.push([cat.name, atmos.rpd.filter((r) => r.category === cat.id && match(r.name, r.id, r.proto, r.what, r.when)),
                (r) => atmosTile("rpd", r, "#48b8d8", `<img src="${esc(r.img)}" alt="">`, [r.what], `${r.cost} ch`)]);
        }
    }
    return groups.map(([title, list, tileOf]) => (list.length ? atmosGroup(data, state, title, list, tileOf, q !== "" || !state.folded.has(title)) : "")).join("")
        || `<p class="dim">Nothing matches "${esc(state.search.trim())}".</p>`;
}

function renderAtmosPage(data, kind, item) {
    const closeBtn = `<button data-close-atmos title="Close this page">✕</button>`;
    if (kind === "gas") {
        const flags = [
            item.isFuel && `<span class="atmos-tag fuel">Fuel</span>`,
            item.isOxidizer && `<span class="atmos-tag oxidizer">Oxidizer</span>`,
            item.isModerator && `<span class="atmos-tag moderator">Reaction stopper</span>`,
        ].filter(Boolean).join("");
        const chemPage = item.reagent ? pageOf(data, item.reagent) : undefined;
        const rxnList = (ids, none) => ids.length
            ? `<div class="atmos-tags">${ids.map((id) => {
                const rxn = findAtmos(data, "reaction", id);
                return rxn ? `<a class="atmos-tag" href="#/atmos/reaction/${esc(rxn.id)}">${esc(rxn.name)}</a>` : "";
            }).join("")}</div>`
            : `<span class="dim">${none}</span>`;
        const { canisterMoles, condenserVolume } = data.atmos.constants;
        return `<div class="title" style="--c:${esc(item.ink)}">`
            + swatch(item, "big")
            + `<div><h1>${esc(item.name)}</h1><div class="head">${esc(item.role)}</div></div>${closeBtn}</div>`
            + `<div class="blocks">`
            + (flags ? `<div class="atmos-tags">${flags}</div>` : "")
            + `<div class="card"><div class="head">What it's for</div><p>${esc(item.effects)}</p></div>`
            + `<div class="atmos-stats">`
            + `<div class="atmos-stat"><small>Heat it holds</small><b>${item.molarHeatCapacity} J/mol·K</b></div>`
            + `<div class="atmos-stat"><small>Molar mass</small><b>${item.molarMass} g/mol</b></div>`
            + `<div class="atmos-stat"><small>Heat capacity ratio (γ)</small><b>${item.heatCapacityRatio}</b></div>`
            + `</div>`
            + (item.reagent ? `<div class="card"><div class="head">Gas Condenser (Atmos → Chem)</div>`
                + `<p>Condenses into <b>${esc(item.reagent)}</b> at <b>${item.condenserRatio}u per mole</b>. A full canister is about ${Math.round(canisterMoles * item.condenserRatio)}u, and the condenser's tank holds ${condenserVolume}u.</p>`
                + (chemPage ? `<a class="other" href="#/${chemPage.v}/${chemPage.id}">Open ${esc(chemPage.name)} in Chem</a>` : "")
                + `</div>` : "")
            + `<div class="card"><div class="head">Made by</div>${rxnList(item.producedBy, "No reaction")}</div>`
            + `<div class="card"><div class="head">Used in</div>${rxnList(item.usedIn, "No reaction")}</div>`
            + `<a class="other" href="atmos/">Test in the Atmos sandbox</a></div>`;
    }
    if (kind === "reaction") {
        const energyLabel = { exothermic: "Gives heat", endothermic: "Takes heat", neutral: "No heat" }[item.energy];
        const ink = item.energy === "exothermic" ? "#ff9f88" : item.energy === "endothermic" ? "#48b8d8" : "#d4d4dc";
        return `<div class="title" style="--c:${ink}">`
            + reactionIcon(data, item, "big")
            + `<div><h1>${esc(item.name)}</h1><div class="head">${esc(fmtTempWindow(item.minTempK, item.maxTempK))}</div></div>${closeBtn}</div>`
            + `<div class="blocks">`
            + `<div class="atmos-tags"><span class="atmos-tag ${esc(item.energy)}">${esc(energyLabel)}</span>`
            + `</div>`
            + `<div class="card"><div class="head">Inputs</div><div class="atmos-tags">${item.inputs.map((g) => gasChip(data, g)).join("") }</div></div>`
            + (item.needs.length ? `<div class="card"><div class="head">Has to be there, isn't used up</div><div class="atmos-tags">${item.needs.map((g) => gasChip(data, g)).join("")}</div></div>` : "")
            + `<div class="card"><div class="head">Outputs</div><div class="atmos-tags">${item.outputs.map((g) => gasChip(data, g)).join("") || `<span class="dim">A bar of metal hydrogen</span>`}</div></div>`
            + (item.minRequirements.length ? `<div class="card"><div class="head">Least you need</div>`
                + item.minRequirements.map(([g, amt]) => `<div class="row">${gasChip(data, g)}<span class="qty">${amt} mol</span></div>`).join("")
                + `</div>` : "")
            + `<div class="card"><div class="head">How it works</div><p>${esc(item.summary)}</p></div>`
            + (item.tips ? `<div class="alert"><b>Tip:</b> ${esc(item.tips)}</div>` : "")
            + `<a class="other" href="atmos/">Try it in the Atmos sandbox</a></div>`;
    }
    const cat = data.atmos.rpdCategories.find((c) => c.id === item.category);
    return `<div class="title" style="--c:#48b8d8">`
        + (item.img ? `<img src="${esc(item.img)}" alt="">` : "")
        + `<div><h1>${esc(item.name)}</h1><div class="head">${esc(cat ? cat.name : item.category)} · ${item.cost} RPD charge${item.cost === 1 ? "" : "s"}</div></div>${closeBtn}</div>`
        + `<div class="blocks">`
        + `<div class="atmos-tags"><span class="atmos-tag">${item.hasLayers ? "Goes on any of the 5 pipe layers" : item.id === "PipeManifold" ? "Joins all 5 layers" : "Has no pipe layer"}</span>`
        + `</div>`
        + `<div class="card"><div class="head">What it does</div><p>${esc(item.what)}</p></div>`
        + `<div class="card"><div class="head">When to use it</div><p>${esc(item.when)}</p></div>`
        + `<a class="other" href="atmos/">Build with it in the Atmos sandbox</a></div>`;
}

const CALC_START = { pvP: 101.325, pvV: 2500, pvT: 293.15, pvN: 103.93, pvSolve: "N", mixPct: 21, mixTa: 293.15, mixTb: 293.15, condMol: 2769.36, condU: 480 };
const MIXES = { distro: ["Air 21/79", 21], trit: ["Tritium burn 99/1", 99], bz: ["BZ 50/50", 50] };

/** The three answers of the calculators, as the lines each box shows. */
function atmosAnswers(data, c) {
    const { R, canisterMoles, cellVolume, condenserMultiplier: ratio, oneAtm } = data.atmos.constants;
    const least = (v) => Math.max(1e-6, v);
    const pv = {
        P: () => { const v = (c.pvN * R * c.pvT) / least(c.pvV); return `<b>${v.toFixed(2)} kPa</b> (${(v / oneAtm).toFixed(2)} atm)`; },
        V: () => { const v = (c.pvN * R * c.pvT) / least(c.pvP); return `<b>${v.toFixed(1)} L</b> (${(v / cellVolume).toFixed(2)} tiles)`; },
        T: () => { const v = (c.pvP * c.pvV) / (R * least(c.pvN)); return `<b>${v.toFixed(2)} K</b> (${kelvinToC(v)})`; },
        N: () => `<b>${((c.pvP * c.pvV) / (R * least(c.pvT))).toFixed(2)} mol</b>`,
    }[c.pvSolve]();
    // A Volumetric Mixer shares out pressure, so for the same setting a gas twice as hot gives half the moles.
    const a = Math.max(0, Math.min(100, c.mixPct)), [hotA, hotB] = [a * least(c.mixTa), (100 - a) * least(c.mixTb)];
    const [molA, molB] = [a / least(c.mixTa), (100 - a) / least(c.mixTb)];
    const setTo = (100 * hotA) / (hotA + hotB), wouldBe = (100 * molA) / (molA + molB);
    const cans = (moles) => `${(moles / canisterMoles).toFixed(2)} canisters`;
    return {
        pv: [pv],
        mix: [`<b>Molar Mixer:</b> set ${a.toFixed(1)}% and ${(100 - a).toFixed(1)}%. Always exact.`,
            `<b>Volumetric Mixer:</b> set ${setTo.toFixed(1)}% and ${(100 - setTo).toFixed(1)}%.`,
            `<span class="dim">Set to ${a.toFixed(1)}%, a Volumetric Mixer would give you ${wouldBe.toFixed(1)}% of gas A.</span>`],
        cond: [`${c.condMol.toFixed(1)} mol → <b>${(c.condMol * ratio).toFixed(1)}u</b> (${cans(c.condMol)})`,
            `${c.condU.toFixed(1)}u ← <b>${(c.condU / ratio).toFixed(1)} mol</b> (${cans(c.condU / ratio)})`],
    };
}

function renderAtmosCalc(data, calc = CALC_START) {
    const { canisterVolume, cellVolume, condenserMultiplier, condenserVolume, pipeVolume } = data.atmos.constants;
    const answers = atmosAnswers(data, calc);
    const field = (key, label) => `<label class="calc-field">${label}<input type="number" step="any" inputmode="decimal" data-calc="${key}" value="${calc[key]}"></label>`;
    const box = (id) => `<div class="calc-out" id="calc-${id}-out">${answers[id].map((line) => `<span>${line}</span>`).join("")}</div>`;
    const solves = { P: ["Pressure", "Pressure (kPa)"], V: ["Volume", "Volume (L)"], T: ["Temperature", "Temperature (K)"], N: ["Moles", "Moles"] };
    return `<div class="calc-grid">`
        + `<section class="card calc-card"><h2>How much gas is that?</h2>`
        + `<p class="dim">Pick what you want to know and fill in the rest (PV = nRT).</p>`
        + `<div class="calc-presets">${Object.entries(solves).map(([k, [name]]) =>
            `<button data-pv-solve="${k}" class="${calc.pvSolve === k ? "main" : ""}" aria-pressed="${calc.pvSolve === k}">${name}</button>`).join("")}</div>`
        + `<div class="calc-fields">${Object.entries(solves).filter(([k]) => k !== calc.pvSolve).map(([k, [, label]]) => field(`pv${k}`, label)).join("")}</div>`
        + (calc.pvSolve === "V" ? "" : `<div class="calc-presets"><button data-pv-v="${cellVolume}">One tile (${cellVolume} L)</button>`
            + `<button data-pv-v="${canisterVolume}">Canister (${canisterVolume} L)</button><button data-pv-v="${pipeVolume}">One pipe (${pipeVolume} L)</button></div>`)
        + box("pv") + `</section>`

        + `<section class="card calc-card"><h2>What to set the mixer to</h2>`
        + `<p class="dim">A Volumetric Mixer gives less of the hotter gas. Tell it both temperatures and it can still be exact.</p>`
        + `<div class="calc-presets">${Object.entries(MIXES).map(([id, [name]]) => `<button data-mix-preset="${id}">${name}</button>`).join("")}</div>`
        + `<div class="calc-fields">${field("mixPct", "Gas A you want (%)")}${field("mixTa", "Gas A (K)")}${field("mixTb", "Gas B (K)")}</div>`
        + box("mix") + `</section>`

        + `<section class="card calc-card"><h2>Gas to liquid</h2>`
        + `<p class="dim">A Gas Condenser makes ${condenserMultiplier}u from each mole of any gas. Its tank holds ${condenserVolume}u.</p>`
        + `<div class="calc-fields">${field("condMol", "Gas you have (mol)")}${field("condU", "Liquid you want (u)")}</div>`
        + box("cond") + `</section></div>`;
}

/** The first screen: which department to open. */
function renderHome(data) {
    const count = (view) => data.entries.filter((e) => e.v === view && e.section !== NOT_POSSIBLE).length;
    const { gases, reactions, rpd, lessons, icons } = data.atmos;
    const door = (dept, href, img, name, what, lines) => `<a class="door ${dept}" href="${href}">`
        + `<img src="${esc(img)}" alt=""><h2>${name}</h2><p>${what}</p>`
        + `<ul>${lines.map((line) => `<li>${line}</li>`).join("")}</ul><span class="open">Open ${name}</span></a>`;
    return `<div class="home"><h1>What are you working on?</h1><div class="doors">`
        + door("chem", "#/auto", data.views[0].img, "Chem", "Medicines, mixes and plumbing.", [
            "Recipes for any beaker size", `Plumbing for ${count("plumbing")} chemicals`,
            `${data.lessons.length} plumbing lessons and a sandbox`, `${count("grind")} items to grind or juice`])
        + door("atmos", "#/atmos/learn", icons.rpd, "Atmos", "Air, pipes and gases.", [
            `${lessons.length} lessons from zero and a sandbox`, `${gases.length} gases and ${reactions.length} reactions`,
            `${rpd.length} RPD pieces explained`, "Gas, mixer and condenser calculators"])
        + door("tide", "#/tide", "img/clothing-mask-gas-icon.png", "Graytider's chem", "For everyone chem won't let in.", [
            `${data.tide[0]} mixes worth the walk`, `${data.tide[1]} things you can make with no access`,
            "Your own lab from planks and paper", "Where to find all of it"])
        + `</div></div>`;
}

/** From a recipe to its plumbing build and back. */
function otherWay(data, entry) {
    const other = entry.v === "plumbing" ? pageOf(data, entry.k)
        : data.entries.find((e) => e.v === "plumbing" && e.k === entry.k && e.section !== NOT_POSSIBLE);
    const jugs = entry.v === "auto" ? `<a class="other" href="#/hand/${entry.id}">Mix it in jugs</a>`
        : entry.v === "hand" ? `<a class="other" href="#/auto/${entry.id}">Use the dispenser</a>` : "";
    return (other ? `<a class="other" href="#/${other.v}/${other.id}">Make it ${entry.v === "plumbing" ? "by hand"
        : "with plumbing"}</a>` : "") + jugs;
}

/** Everything about one chemical, mix or item at the chosen size. */
function renderPage(data, state, entry, page) {
    const pinned = state.pins.has(entry.v + ":" + entry.k);
    const label = state.labels[entry.v + ":" + entry.k] || entry.label || "";
    const first = (entry.doses ? doseCard(entry) : entry.good ? note("head", entry.good) : "")
        + (entry.od ? note("warn", `Overdose from ${entry.od}u in the body`) : "");
    const hideLabel = ["blueprint", "grind", "spin", "machine"].includes(entry.v);
    const fromGrinder = entry.v === "auto" || entry.v === "book" ? fromGrinderCard(data, entry) : "";
    const fromCentrifuge = entry.v === "auto" || entry.v === "book" ? fromCentrifugeCard(data, entry) : "";
    const fromAtmos = entry.v === "auto" || entry.v === "book" ? fromAtmosCard(data, entry) : "";
    return `<div class="title" style="--c:${entry.ink}"><img src="${entry.img}" alt="">`
        + `<div><h1>${esc(entry.name)}</h1><div class="head">${page.sub}</div></div>`
        + (entry.v === "blueprint" ? "" : `<button data-pin class="${pinned ? "pinned" : ""}" title="${pinned ? "Remove from" : "Keep in"} favourites">`
        + `${pinned ? "★" : "☆"}</button>`) + `<button data-close title="Close this page">✕</button></div>`
        + (entry.variants ? `<div class="variants"><span class="dim">Recipe with</span>${entry.variants.map((v) =>
            `<a href="#/${entry.v}/${entry.id}${v.id && "/" + v.id}" class="${v.id === state.variant ? "on" : ""}">`
            + `${esc(v.name)}</a>`).join("")}</div>` : "")
        + `<div class="blocks">${first}${page.blocks.map((b) => renderBlock(data, state, entry, b)).join("")}`
        + fromGrinder
        + fromCentrifuge
        + fromAtmos
        + otherWay(data, entry)
        + (entry.desc ? note("dim", entry.desc) : "") + "</div>"
        + (hideLabel ? "" : `<div class="labeler" style="--c:${entry.ink}"><span class="head">Label</span>`
        + `<span class="dim" id="count">${label.length}/${LABEL_LIMIT}</span>`
        + `<button data-reset ${state.labels[entry.v + ":" + entry.k] ? "" : "hidden"}>Reset</button>`
        + `<button data-copy-label>Copy label</button>`
        + `<input id="label" maxlength="${LABEL_LIMIT}" value="${esc(label)}" aria-label="Text for the hand labeler"></div>`)
        + `<button class="report" data-feedback>Something wrong with this ${entry.v === "machine" ? "page" : "recipe"}?</button>`;
}

function start() {
    const byId = (id) => document.getElementById(id);
    const stored = (key, fallback) => {
        try {
            return JSON.parse(localStorage.getItem("chembook." + key)) ?? fallback;
        } catch {
            return fallback; // Storage can be blocked: the page works without remembering.
        }
    };
    const keep = (key, value) => {
        try {
            localStorage.setItem("chembook." + key, JSON.stringify(value));
        } catch { /* Same. */ }
    };
    const state = {
        dept: "home", atmosView: "learn", atmosKind: "", atmosItem: null,
        calc: { ...CALC_START },
        view: "auto", page: "", variant: "", aim: stored("aim", 0), ratio: stored("ratio", false), search: "", size: stored("size", 60), box: stored("box", ""),
        pins: new Set(stored("pins", [])), folded: new Set(stored("folded", [])),
        opened: new Set(stored("opened", [])), labels: stored("labels", {}), ticks: new Set(),
    };
    const files = new Map();
    let data, entry = null, shown = null, asked = 0, toasting;
    let tide = null, tideAsked = null, labAsked = null;
    let communityBuilds = null, communityLoading = false;
    let atmosBuilds = null, atmosBuildsLoading = false;

    function renderCommunityBuilds(box) {
        if (!box || communityBuilds === null) return;
        const head = `<div class="community-head"><h2>Community builds</h2>`
            + `<a href="build/#community">Browse &amp; publish in the sandbox</a></div>`;
        if (!communityBuilds.length) {
            box.innerHTML = head + `<p class="dim">No community builds yet — build one in the sandbox and hit Publish!</p>`;
            return;
        }
        const cards = communityBuilds.slice(0, 12).map((b) => {
            const sum = b.summary || {};
            const made = wordList(sum.makes);
            const makes = made.map((id) => (data.reagents[id] ? data.reagents[id][0] : id));
            const top = made[0];
            const ink = top && data.reagents[top] ? data.reagents[top][1] : "#5999ff";
            const rpld = sum.rplds === 1 ? "RPLD" : "RPLDs";
            const sub = [`by ${b.author || "Anonymous"}`, makes.join(", "), `${sum.width || 0}×${sum.height || 0}`]
                .filter(Boolean).join(" · ");
            return `<a class="tile" style="--c:${ink}" href="build/#s=${esc(b.id)}">`
                + `<span class="icon"><img src="img/_starlight-objects-tools-rpld-icon.png" alt=""></span>`
                + `<span class="words"><b>${esc(b.title)}</b><small>${esc(sub)}</small></span>`
                + `<span class="side">${esc(sum.charges || 0)} ch<br><small class="dim">${esc(sum.rplds || 0)} ${rpld}</small></span></a>`;
        }).join("");
        box.innerHTML = head + `<div class="tiles">${cards}</div>`;
    }

    function loadCommunityBuilds() {
        const box = byId("community-builds");
        if (!box) return;
        if (communityBuilds !== null) return renderCommunityBuilds(box);
        if (communityLoading) return;
        communityLoading = true;
        fetch(BUILDS, { cache: "no-store" })
            .then((reply) => (reply.ok ? reply.json() : Promise.reject(reply.status)))
            .then((rows) => {
                communityBuilds = Array.isArray(rows) ? rows : [];
                renderCommunityBuilds(byId("community-builds"));
            })
            .catch(() => { /* Quietly hide when offline. */ })
            .finally(() => { communityLoading = false; });
    }

    function renderAtmosCommunityBuilds(box) {
        if (!box || atmosBuilds === null) return;
        const head = `<div class="community-head"><h2>Community Atmos builds</h2>`
            + `<a href="atmos/#community">Browse &amp; publish in the sandbox</a></div>`;
        if (!atmosBuilds.length) {
            box.innerHTML = head + `<p class="dim">No community Atmos builds yet — build one in the sandbox and hit Publish!</p>`;
            return;
        }
        const cards = atmosBuilds.slice(0, 12).map((b) => {
            const sum = b.summary || {};
            const makes = wordList(sum.makes).map((id) => gasName(data, id)).join(", ");
            const rpd = sum.rpds === 1 ? "RPD" : "RPDs";
            const sub = [`by ${b.author || "Anonymous"}`, makes, `${sum.width || 0}×${sum.height || 0}`]
                .filter(Boolean).join(" · ");
            return `<a class="tile" style="--c:#48b8d8" href="atmos/#s=${esc(b.id)}">`
                + `<span class="icon"><img src="${esc(data.atmos.icons.rpd)}" alt=""></span>`
                + `<span class="words"><b>${esc(b.title)}</b><small>${esc(sub)}</small></span>`
                + `<span class="side">${esc(sum.charges || 0)} ch<br><small class="dim">${esc(sum.rpds || 0)} ${rpd}</small></span></a>`;
        }).join("");
        box.innerHTML = head + `<div class="tiles">${cards}</div>`;
    }

    function loadAtmosBuilds() {
        const box = byId("atmos-community-builds");
        if (!box) return;
        if (atmosBuilds !== null) return renderAtmosCommunityBuilds(box);
        if (atmosBuildsLoading) return;
        atmosBuildsLoading = true;
        fetch(`${BUILDS}?kind=atmos`, { cache: "no-store" })
            .then((reply) => (reply.ok ? reply.json() : Promise.reject(reply.status)))
            .then((rows) => {
                atmosBuilds = Array.isArray(rows) ? rows : [];
                renderAtmosCommunityBuilds(byId("atmos-community-builds"));
            })
            .catch(() => { /* Quietly hide when offline. */ })
            .finally(() => { atmosBuildsLoading = false; });
    }

    function drawList() {
        if (state.dept === "home") {
            byId("list").innerHTML = renderHome(data);
            return;
        }
        if (state.dept === "tide") {
            byId("list").innerHTML = tide ? window.Tide.list(tide, state) : '<p class="dim">Prying the door open...</p>';
            return;
        }
        if (state.dept === "atmos") {
            byId("list").innerHTML = state.atmosView === "calc" && !state.search.trim() ? renderAtmosCalc(data, state.calc)
                : state.atmosView === "learn" && !state.search.trim() ? renderAtmosLearn(data, state)
                : renderAtmosList(data, state);
            if (state.atmosView === "learn" && !state.search.trim()) loadAtmosBuilds();
            return;
        }
        if (state.view === "hand" && !data.lab) return needLab();
        byId("list").innerHTML = state.view === "extras" ? renderExtras(data, state)
            : state.view === "hand" && !state.search.trim() ? renderHand(data) + renderList(data, state)
            : state.view === "learn" && !state.search.trim() ? renderLearn(data) : renderList(data, state);
        if (state.view === "learn" && !state.search.trim()) loadCommunityBuilds();
    }

    function drawChrome() {
        const isAtmos = state.dept === "atmos", isHome = state.dept === "home", isTide = state.dept === "tide";
        document.body.classList.toggle("dept-atmos", isAtmos);
        document.body.classList.toggle("dept-tide", isTide);
        for (const a of document.querySelectorAll("#depts a")) {
            a.classList.toggle("on", a.dataset.dept === state.dept);
        }
        byId("search").hidden = isHome;
        byId("tabs").hidden = isHome || isTide;
        byId("search").placeholder = isAtmos
            ? "Search Atmos: oxygen, frezon, tritium, scrubber, manifold..." : isTide ? "Search the stash: burns, banana, flare, smoke..."
            : "Search: bicaridine, burns, plasteel, grenade...";
        if (isAtmos) {
            byId("tabs").innerHTML = atmosTabs(data).map((v) => `<a href="#/atmos/${v.v}" class="${v.v === state.atmosView
                && !state.search ? "on" : ""}"><img src="${esc(v.img)}" alt="">${esc(v.name)}</a>`).join("");
        } else {
            byId("tabs").innerHTML = data.views.map((v) => `<a href="#/${v.v}" class="${v.v === state.view
                && !state.search ? "on" : ""}"><img src="${v.img}" alt="">${esc(v.name)}</a>`).join("");
        }
        const tab = byId("tabs").querySelector(".on");
        if (tab) byId("tabs").scrollLeft = tab.offsetLeft - (byId("tabs").clientWidth - tab.offsetWidth) / 2;
        for (const id of ["strip", "aims"]) byId(id).hidden = isHome || isAtmos || isTide || (entry ? entry.v === "machine" : ["learn", "machine"].includes(state.view)); // Nothing to measure there.
        const bySize = !state.aim && !state.ratio;
        const same = data.containers.filter((c) => c.size === state.size);
        const chosen = same.find((c) => c.name === state.box) || same[0];
        byId("containers").innerHTML = data.containers.map((c) => {
            const name = c.name[0].toUpperCase() + c.name.slice(1);
            return `<button class="${bySize && c === chosen ? "on" : ""}" data-size="${c.size}" data-box="${c.name}" `
                + `title="${name}, ${c.size}u"><img src="${c.img}" alt="">${c.size}u<small>${name}</small></button>`;
        }).join("");
        byId("aims").innerHTML = `<span class="dim">Or make at least</span>`
            + data.aims.map((aim) => `<button data-aim="${aim}" class="${state.aim === aim ? "on" : ""}">${aim}u</button>`)
                .join("") + `<button data-ratio class="${state.ratio ? "on" : ""}" `
            + `title="Each step in parts, for any amount">Ratios</button>`;
        if (document.activeElement !== byId("amount")) byId("amount").value = state.size;
    }

    async function drawPage() {
        const panel = byId("panel");
        if (state.dept === "tide") {
            const recipe = tide && window.Tide.find(tide, state.tideId);
            panel.hidden = !recipe;
            document.body.classList.toggle("paged", !!recipe);
            if (!recipe) return;
            panel.innerHTML = window.Tide.page(tide, recipe);
            panel.scrollTop = 0;
            return;
        }
        if (state.dept === "atmos") {
            panel.hidden = !state.atmosItem;
            document.body.classList.toggle("paged", !!state.atmosItem);
            if (!state.atmosItem) return;
            hideTip();
            panel.innerHTML = renderAtmosPage(data, state.atmosKind, state.atmosItem);
            panel.scrollTop = 0;
            return;
        }
        panel.hidden = !entry;
        document.body.classList.toggle("paged", !!entry);
        if (!entry) return;
        const wanted = entry, request = ++asked;
        const show = (page) => {
            const place = shown === wanted || shown && shown.v === "blueprint" && wanted.v === "blueprint" ? panel.scrollTop : 0;
            hideTip();
            panel.innerHTML = renderPage(data, state, wanted, page);
            panel.scrollTop = place;
            shown = wanted;
        };
        if (wanted.v === "plumbing" || wanted.v === "blueprint") return show(plumbingPage(data, state, wanted));
        if (wanted.v === "grind") return show(grinderPage(data, state, wanted));
        if (wanted.v === "spin") return show(spinPage(data, state, wanted));
        if (["hand", "machine"].includes(wanted.v) && !data.lab) return needLab();
        if (wanted.v === "machine") return show(machinePage(data, wanted));
        const path = `data/pages/${wanted.v === "hand" ? "auto" : wanted.v}-${wanted.id}${state.variant && "." + state.variant}.json`;
        try {
            if (!files.has(path)) {
                const reply = await fetch(path, { cache: "no-cache" });
                if (!reply.ok) throw new Error(reply.status);
                files.set(path, await reply.json());
            }
        } catch {
            if (request === asked) panel.innerHTML = '<p class="warn">Could not load this recipe. Reload the page.</p>';
            return;
        }
        if (request !== asked) return; // Another page or size was picked meanwhile.
        const file = files.get(path);
        const page = pageFor(data, state, file);
        show(wanted.v === "hand" ? handPage(data, state, wanted, page) : page);
    }

    function draw() {
        drawChrome();
        drawList();
        drawPage();
    }

    /** What the machines and jug pages say loads the first time one of them is opened. */
    function needLab() {
        labAsked ??= fetch("data/machines.json", { cache: "no-cache" }).then((reply) => reply.json()).then((found) => {
            data.lab = found;
            draw();
        }, () => {
            labAsked = null;
            byId("list").innerHTML = '<p class="warn">Could not load this page. Reload it.</p>';
        });
    }

    /** Graytider's chem has its own style, script and data. They load the first time it is opened. */
    function openTide() {
        const part = (tag, attributes) => new Promise((done, fail) => {
            document.head.append(Object.assign(document.createElement(tag), attributes, { onload: done, onerror: fail }));
        });
        tideAsked ??= Promise.all([part("link", { rel: "stylesheet", href: "tide.css?v=d226d358" }), part("script", { src: "tide.js?v=9aa3671f" }),
            fetch("data/tide.json", { cache: "no-cache" }).then((reply) => reply.json())]).then(([, , found]) => { tide = found; });
        tideAsked.then(() => {
            if (state.dept !== "tide") return;
            draw();
            if (state.tideId && matchMedia("(max-width: 1000px)").matches) byId("depts").scrollIntoView();
        }, () => {
            tideAsked = null;
            if (state.dept === "tide") byId("list").innerHTML = '<p class="warn">The door is stuck. Reload the page.</p>';
        });
    }

    function route() {
        const [, view, id, variant] = location.hash.split("/");
        if (view === "tide") {
            state.dept = "tide";
            state.tideId = id || "";
            entry = state.atmosItem = null;
            state.atmosKind = state.page = "";
            if (!tide) draw();
            return openTide();
        }
        if (view === "atmos") {
            state.dept = "atmos";
            entry = null;
            state.atmosKind = "";
            state.atmosItem = null;
            if (id === "gas" || id === "reaction" || id === "rpd") {
                state.atmosView = ATMOS_TAB_OF[id];
                state.atmosKind = id;
                state.atmosItem = findAtmos(data, id, variant) || null;
                state.page = state.atmosItem ? `atmos/${id}/${state.atmosItem.id}` : "";
            } else {
                state.atmosView = ["learn", "gases", "reactions", "rpd", "calc"].includes(id) ? id : "learn";
                state.page = "";
            }
            draw();
            if (state.atmosItem && matchMedia("(max-width: 1000px)").matches) byId("tabs").scrollIntoView();
            return;
        }
        state.dept = view ? "chem" : "home";
        state.atmosKind = "";
        state.atmosItem = null;
        if (view === "try") { // #/try/<page>, a short link to a build in the sandbox. Chem Solver uses it.
            const build = find(data, id, variant);
            if (build) return void sandboxLink(sandboxBuild(data, build)).then((link) => location.replace(link));
        }
        const known = view === "blueprint" || data.views.some((v) => v.v === view) ? view : "auto";
        const list = known === "blueprint" ? "plumbing" : known;
        entry = id ? find(data, known, id) || null : null;
        state.variant = entry && (entry.variants || []).some((v) => v.id === variant) ? variant : "";
        state.page = entry ? entry.v + "/" + entry.id : "";
        // A link to another kind of page leaves the list where the player was browsing.
        if (!entry) state.view = list;
        else if (!shown && !entry.hidden) state.view = list;
        draw();
        if (entry && matchMedia("(max-width: 1000px)").matches) byId("tabs").scrollIntoView();
    }

    /** Shows amounts by container (no arguments), for an amount to make, or as ratios. */
    function aimFor(aim = 0, ratio = false) {
        keep("aim", state.aim = aim);
        keep("ratio", state.ratio = ratio);
    }

    function resize(size, box) {
        aimFor();
        state.size = Math.max(5, Math.min(1200, size));
        keep("size", state.size);
        if (box !== undefined) keep("box", state.box = box);
        draw();
    }

    function say(message) {
        const toast = byId("toast");
        toast.textContent = message;
        toast.hidden = false;
        clearTimeout(toasting);
        toasting = setTimeout(() => { toast.hidden = true; }, 3500);
    }

    /** Opens the feedback form, about the open recipe if there is one. */
    function askFeedback() {
        const dialog = byId("feedback");
        byId("feedback-context").textContent = feedbackContext(data, state, entry);
        byId("feedback-problem").textContent = "";
        dialog.showModal();
    }

    /** Keeps what was written until it is known to be saved. */
    async function sendFeedback(button) {
        const box = byId("feedback-words"), problem = byId("feedback-problem");
        if (!box.value.trim()) return box.focus();
        button.disabled = true;
        button.textContent = "Sending...";
        problem.textContent = "";
        try {
            const reply = await fetch(INBOX, { method: "POST", headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ words: box.value, context: byId("feedback-context").textContent }) });
            if (reply.status === 429) problem.textContent = "That is a lot of feedback! Try again in an hour.";
            else if (!reply.ok) throw new Error(reply.status);
            else {
                box.value = "";
                byId("feedback").close();
                say("Sent. Thank you!");
            }
        } catch {
            problem.textContent = "It could not be sent. Your text is still here: try again.";
        }
        button.disabled = false;
        button.textContent = "Send";
    }

    function copy(words, ink) {
        if (!words.trim()) return say("The label is empty.");
        navigator.clipboard.writeText(colouredLabel(words, ink)).then(
            () => say(`Copied "${words}" in colour. In the hand labeler press Ctrl+A, then Ctrl+V.`),
            () => say("The browser did not allow copying."));
    }

    function toggle(set, value, key) {
        if (!set.delete(value)) set.add(value);
        if (key) keep(key, [...set]);
    }

    const tip = byId("tip");
    const hideTip = () => { tip.hidden = true; };

    /** How to set a machine of a build, next to it and inside the window. */
    function showTip(event) {
        const spot = event.target.closest("[data-tip]");
        if (!spot) return hideTip();
        const [title, ...lines] = spot.dataset.tip.split("\n");
        tip.innerHTML = `<b>${esc(title)}</b>` + lines.map((line) => `<div>${esc(line)}</div>`).join("");
        tip.hidden = false;
        const machine = spot.getBoundingClientRect(), own = tip.getBoundingClientRect();
        const left = Math.min(machine.left, innerWidth - own.width - 8);
        const top = machine.bottom + own.height + 8 > innerHeight ? machine.top - own.height - 4 : machine.bottom + 4;
        tip.style.left = `${Math.max(8, left)}px`;
        tip.style.top = `${Math.max(8, top)}px`;
    }
    for (const kind of ["mouseover", "focusin", "click"]) document.addEventListener(kind, showTip);
    document.addEventListener("scroll", hideTip, true);

    document.addEventListener("click", (event) => {
        const hit = event.target.closest("[data-size],[data-fold],[data-tick],[data-pin],[data-close],[data-close-atmos],"
            + "[data-copy],[data-copy-label],[data-reset],[data-aim],[data-ratio],[data-feedback],[data-news],"
            + "[data-send],[data-sandbox],[data-pv-solve],[data-pv-v],[data-mix-preset]");
        if (!hit) return;
        const { size, box, fold, tick, copy: words, ink, aim, send, pvSolve, pvV, mixPreset } = hit.dataset;
        if (pvSolve) { state.calc.pvSolve = pvSolve; drawList(); }
        else if (pvV) { state.calc.pvV = Number(pvV); drawList(); }
        else if (mixPreset) {
            state.calc.mixPct = MIXES[mixPreset][1];
            drawList();
        } else if ("closeAtmos" in hit.dataset) location.hash = "#/atmos/" + state.atmosView;
        else if (aim || "ratio" in hit.dataset) {
            // A second click goes back to the container.
            if (aim) aimFor(state.aim === Number(aim) ? 0 : Number(aim));
            else aimFor(0, !state.ratio);
            draw();
        } else if ("sandbox" in hit.dataset) sandboxLink(sandboxBuild(data, entry)).then((link) => { location.href = link; });
        else if ("feedback" in hit.dataset) askFeedback();
        else if ("news" in hit.dataset) byId("news").showModal();
        else if (send === "close") byId("feedback").close();
        else if (send) sendFeedback(hit);
        else if (size) resize(Number(size), box);
        else if (fold) {
            if (state.view === "extras" || state.dept === "tide") toggle(state.opened, fold, "opened");
            else toggle(state.folded, fold, "folded");
            drawList();
        } else if (tick) {
            toggle(state.ticks, tick);
            drawPage();
        } else if ("pin" in hit.dataset) {
            toggle(state.pins, entry.v + ":" + entry.k, "pins");
            drawList();
            drawPage();
        } else if ("close" in hit.dataset) location.hash = "#/" + state.view;
        else if (words) copy(words, ink);
        else if ("copyLabel" in hit.dataset) copy(byId("label").value, entry.ink);
        else {
            delete state.labels[entry.v + ":" + entry.k];
            keep("labels", state.labels);
            drawPage();
        }
    });

    document.addEventListener("input", (event) => {
        const { id, value, dataset } = event.target;
        if (dataset && dataset.calc) {
            const num = Number(value);
            if (Number.isFinite(num)) {
                state.calc[dataset.calc] = num;
                for (const [id, lines] of Object.entries(atmosAnswers(data, state.calc))) {
                    byId(`calc-${id}-out`).innerHTML = lines.map((line) => `<span>${line}</span>`).join("");
                }
            }
        } else if (id === "search") {
            state.search = value;
            if (state.dept === "tide") {
                if (state.tideId && matchMedia("(max-width: 1000px)").matches) location.hash = "#/tide";
            } else if (entry && matchMedia("(max-width: 1000px)").matches) location.hash = "#/" + state.view;
            drawChrome();
            drawList();
        } else if (id === "amount" && Number(value) >= 5) {
            resize(Number(value), state.box);
        } else if (id === "label") {
            const key = entry.v + ":" + entry.k;
            if (value.trim() && value !== entry.label) state.labels[key] = value;
            else delete state.labels[key];
            keep("labels", state.labels);
            byId("count").textContent = `${value.length}/${LABEL_LIMIT}`;
            byId("panel").querySelector("[data-reset]").hidden = !state.labels[key];
        }
    });

    byId("depts").addEventListener("click", () => {
        state.search = byId("search").value = "";
    });

    byId("tabs").addEventListener("click", () => {
        state.search = byId("search").value = "";
        draw();
    });

    document.addEventListener("keydown", (event) => {
        if (document.querySelector("dialog[open]")) return;
        if (event.key === "Escape") {
            state.search = byId("search").value = "";
            draw();
        } else if (event.key === "Enter" && event.target.id === "search" && state.dept === "tide") {
            const first = tide && state.search.trim() && byId("list").querySelector("a.scrap, a.chip");
            if (first) location.hash = first.getAttribute("href");
        } else if (event.key === "Enter" && event.target.id === "search" && state.dept === "atmos") {
            const first = state.search.trim() && byId("list").querySelector("a.tile");
            if (first) location.hash = first.getAttribute("href");
        } else if (event.key === "Enter" && event.target.id === "search" && state.dept === "chem" && state.view !== "extras") {
            const first = sections(data, state)[0];
            if (first) location.hash = `#/${first[1][0].v}/${first[1][0].id}`;
        }
    });

    window.addEventListener("hashchange", route);

    Promise.all(["index", "plumbing", "grinder", "centrifuge", "atmos"].map((file) => fetch(`data/${file}.json`, { cache: "no-cache" }).then((reply) => reply.json()))).then(([index, builds, grinder, centrifuge, atmos]) => {
        data = withJugs({ ...index, builds, grinder, centrifuge, atmos });
        byId("version").textContent = `Starlight game files of ${data.version.date} (${data.version.commit})`;
        route();
    }).catch(() => {
        byId("list").innerHTML = '<p class="warn">Could not load the data. Reload the page.</p>';
    });
}

if (typeof document !== "undefined") start();
else module.exports = { ATMOS_TAB_OF, ATMOS_TABS, atmosAnswers, atmosTabs, CALC_START, blueprintPlan, colouredLabel, feedbackContext, find, findAtmos, fromAtmosCard, fromCentrifugeCard, fromGrinderCard, grinderPage, pageFor, pageOf, plumbingPage, renderAtmosCalc, renderAtmosLearn, renderAtmosList, renderAtmosPage, renderLearn, sandboxBuild, sandboxLink, renderExtras, renderHand, renderHome, renderList, handPage, machinePage, poursOf, withJugs, renderPage, sizeIndex, spinPage };
