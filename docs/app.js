"use strict";

const LABEL_LIMIT = 50; // The hand labeler refuses a longer paste.

const INBOX = "https://cheat-chem-feedback.pages.dev/messages";
const BUILDS = "https://cheat-chem-feedback.pages.dev/builds";
const NOT_POSSIBLE = "Not possible with plumbing"; // The section of what no plumbing machine can make.
const AIMS = [30, 60, 120, 240]; // The amounts chemists usually make.

const esc = (words) => String(words).replace(/[&<>"]/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

const sizeIndex = (data, size) => Math.max(0, Math.min(data.sizes.length - 1, Math.floor(size / 5) - 1));

/** The size to show: the container's, or the one that makes the closest to the amount asked for. */
function shownIndex(data, state, yields) {
    if (!state.aim) return sizeIndex(data, state.size);
    const off = (i) => Math.abs(yields[i] - state.aim);
    return yields.reduce((best, _, i) => (off(i) < off(best) ? i : best), 0);
}

const pageFor = (data, state, file) => (state.ratio ? file.ratio
    : file.pages[file.at[shownIndex(data, state, file.yields)]]);

/** What a report says about where the reader was. */
function feedbackContext(data, state, entry) {
    const amount = state.ratio ? "ratios" : state.aim ? `make ${state.aim}u` : `${state.size}u container`;
    const variant = entry && (entry.variants || []).find((v) => v.id === state.variant);
    return (entry ? `Recipe: ${entry.name}${variant ? ` (${variant.name})` : ""}, ${amount}\n` : "")
        + `Game files: ${data.version.date} (${data.version.commit})`;
}

/** A blueprint's address is a number with a bit for each medicine it makes, so any pick has a page and a link. */
const find = (data, view, id) => (view === "blueprint" ? blueprintEntry(data, id)
    : data.entries.find((e) => e.v === view && e.id === id));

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
        return data.views.map((view) => [view.name, all.filter((e) => (e.v === "blueprint" ? "plumbing" : e.v) === view.v && rank(e, wanted) !== null)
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
        const made = e.yields[shownIndex(data, state, e.yields)];
        side = made ? made + "u" : "too small";
        small = !made;
    } else if (e.v === "grind" && e.yield) {
        side = e.yield;
    }
    const on = state.page === e.v + "/" + e.id ? " on" : "";
    return `<a class="tile${on}${small ? " small" : ""}" style="--c:${e.ink}" href="#/${e.v}/${e.id}" `
        + `title="${esc(e.desc || e.under)}"><span class="icon"><img src="${e.img}" alt=""></span>`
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
    if (block.build) return buildCard(data, block);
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

/** From a recipe to its plumbing build and back. */
function otherWay(data, entry) {
    const other = entry.v === "plumbing" ? pageOf(data, entry.k)
        : data.entries.find((e) => e.v === "plumbing" && e.k === entry.k && e.section !== NOT_POSSIBLE);
    return other ? `<a class="other" href="#/${other.v}/${other.id}">Make it ${entry.v === "plumbing" ? "by hand"
        : "with plumbing"}</a>` : "";
}

/** Everything about one chemical, mix or item at the chosen size. */
function renderPage(data, state, entry, page) {
    const pinned = state.pins.has(entry.v + ":" + entry.k);
    const label = state.labels[entry.v + ":" + entry.k] || entry.label || "";
    const first = (entry.doses ? doseCard(entry) : entry.good ? note("head", entry.good) : "")
        + (entry.od ? note("warn", `Overdose from ${entry.od}u in the body`) : "");
    const hideLabel = entry.v === "blueprint" || entry.v === "grind";
    const fromGrinder = entry.v === "auto" || entry.v === "book" ? fromGrinderCard(data, entry) : "";
    return `<div class="title" style="--c:${entry.ink}"><img src="${entry.img}" alt="">`
        + `<div><h1>${esc(entry.name)}</h1><div class="head">${page.sub}</div></div>`
        + (entry.v === "blueprint" ? "" : `<button data-pin class="${pinned ? "pinned" : ""}" title="${pinned ? "Remove from" : "Keep in"} favourites">`
        + `${pinned ? "★" : "☆"}</button>`) + `<button data-close title="Close this page">✕</button></div>`
        + (entry.variants ? `<div class="variants"><span class="dim">Recipe with</span>${entry.variants.map((v) =>
            `<a href="#/${entry.v}/${entry.id}${v.id && "/" + v.id}" class="${v.id === state.variant ? "on" : ""}">`
            + `${esc(v.name)}</a>`).join("")}</div>` : "")
        + `<div class="blocks">${first}${page.blocks.map((b) => renderBlock(data, state, entry, b)).join("")}`
        + fromGrinder
        + otherWay(data, entry)
        + (entry.desc ? note("dim", entry.desc) : "") + "</div>"
        + (hideLabel ? "" : `<div class="labeler" style="--c:${entry.ink}"><span class="head">Label</span>`
        + `<span class="dim" id="count">${label.length}/${LABEL_LIMIT}</span>`
        + `<button data-reset ${state.labels[entry.v + ":" + entry.k] ? "" : "hidden"}>Reset</button>`
        + `<button data-copy-label>Copy label</button>`
        + `<input id="label" maxlength="${LABEL_LIMIT}" value="${esc(label)}" aria-label="Text for the hand labeler"></div>`)
        + "<button class=\"report\" data-feedback>Something wrong with this recipe?</button>";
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
        view: "auto", page: "", variant: "", aim: stored("aim", 0), ratio: stored("ratio", false), search: "", size: stored("size", 60), box: stored("box", ""),
        pins: new Set(stored("pins", [])), folded: new Set(stored("folded", [])),
        opened: new Set(stored("opened", [])), labels: stored("labels", {}), ticks: new Set(),
    };
    const files = new Map();
    let data, entry = null, shown = null, asked = 0, toasting;
    let communityBuilds = null, communityLoading = false;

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
            const makes = (sum.makes || []).map((id) => (data.reagents[id] ? data.reagents[id][0] : id));
            const top = (sum.makes || [])[0];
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

    function drawList() {
        byId("list").innerHTML = state.view === "extras" ? renderExtras(data, state)
            : state.view === "learn" && !state.search.trim() ? renderLearn(data) : renderList(data, state);
        if (state.view === "learn" && !state.search.trim()) loadCommunityBuilds();
    }

    function drawChrome() {
        byId("tabs").innerHTML = data.views.map((v) => `<a href="#/${v.v}" class="${v.v === state.view
            && !state.search ? "on" : ""}"><img src="${v.img}" alt="">${esc(v.name)}</a>`).join("");
        const tab = byId("tabs").querySelector(".on");
        if (tab) byId("tabs").scrollLeft = tab.offsetLeft - (byId("tabs").clientWidth - tab.offsetWidth) / 2;
        for (const id of ["strip", "aims"]) byId(id).hidden = state.view === "learn" && !entry; // Nothing to measure there.
        const bySize = !state.aim && !state.ratio;
        const same = data.containers.filter((c) => c.size === state.size);
        const chosen = same.find((c) => c.name === state.box) || same[0];
        byId("containers").innerHTML = data.containers.map((c) => {
            const name = c.name[0].toUpperCase() + c.name.slice(1);
            return `<button class="${bySize && c === chosen ? "on" : ""}" data-size="${c.size}" data-box="${c.name}" `
                + `title="${name}, ${c.size}u"><img src="${c.img}" alt="">${c.size}u<small>${name}</small></button>`;
        }).join("");
        byId("aims").innerHTML = `<span class="dim">Or make about</span>`
            + AIMS.map((aim) => `<button data-aim="${aim}" class="${state.aim === aim ? "on" : ""}">${aim}u</button>`)
                .join("") + `<button data-ratio class="${state.ratio ? "on" : ""}" `
            + `title="Each step in parts, for any amount">Ratios</button>`;
        if (document.activeElement !== byId("amount")) byId("amount").value = state.size;
    }

    async function drawPage() {
        const panel = byId("panel");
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
        const path = `data/pages/${wanted.v}-${wanted.id}${state.variant && "." + state.variant}.json`;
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
        show(pageFor(data, state, file));
    }

    function draw() {
        drawChrome();
        drawList();
        drawPage();
    }

    function route() {
        const [, view, id, variant] = location.hash.split("/");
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
        const hit = event.target.closest("[data-size],[data-fold],[data-tick],[data-pin],[data-close],"
            + "[data-copy],[data-copy-label],[data-reset],[data-aim],[data-ratio],[data-feedback],[data-news],"
            + "[data-send],[data-sandbox]");
        if (!hit) return;
        const { size, box, fold, tick, copy: words, ink, aim, send } = hit.dataset;
        if (aim || "ratio" in hit.dataset) {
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
            if (state.view === "extras") toggle(state.opened, fold, "opened");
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
        const { id, value } = event.target;
        if (id === "search") {
            state.search = value;
            if (entry && matchMedia("(max-width: 1000px)").matches) location.hash = "#/" + state.view;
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

    byId("tabs").addEventListener("click", () => {
        state.search = byId("search").value = "";
        draw();
    });

    document.addEventListener("keydown", (event) => {
        if (document.querySelector("dialog[open]")) return;
        if (event.key === "Escape") {
            state.search = byId("search").value = "";
            draw();
        } else if (event.key === "Enter" && event.target.id === "search" && state.view !== "extras") {
            const first = sections(data, state)[0];
            if (first) location.hash = `#/${first[1][0].v}/${first[1][0].id}`;
        }
    });

    window.addEventListener("hashchange", route);

    Promise.all(["index", "plumbing", "grinder"].map((file) => fetch(`data/${file}.json`, { cache: "no-cache" }).then((reply) => reply.json()))).then(([index, builds, grinder]) => {
        data = { ...index, builds, grinder };
        byId("version").textContent = `Starlight game files of ${data.version.date} (${data.version.commit})`;
        route();
    }).catch(() => {
        byId("list").innerHTML = '<p class="warn">Could not load the recipes. Reload the page.</p>';
    });
}

if (typeof document !== "undefined") start();
else module.exports = { blueprintPlan, colouredLabel, feedbackContext, find, fromGrinderCard, grinderPage, pageFor, pageOf, plumbingPage, renderLearn, sandboxBuild, sandboxLink, renderExtras, renderList, renderPage, sizeIndex };
