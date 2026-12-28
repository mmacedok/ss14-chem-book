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

/** Starlight gases that condense into this chemical in a Gas Condenser. */
function fromAtmosCard(data, entry) {
    if (!data.atmos || !data.atmos.gases) return "";
    const hits = data.atmos.gases.filter((g) => g.reagent === entry.k);
    if (!hits.length) return "";
    const ratio = data.atmos.constants.condenserMultiplier;
    return `<div class="card"><div class="head">From Atmos (Gas Condenser)</div>`
        + hits.map((g) => `<div class="row" style="--c:${esc(g.ink)}">`
            + `<span class="gas-swatch" style="background:${esc(g.color)}">${esc(g.abbr)}</span>`
            + `<a class="name" href="#/atmos/gas/${esc(g.id)}">${esc(g.name)}</a>`
            + `<span class="presses">${ratio} u/mol · ~400u/can</span></div>`).join("")
        + `</div>`;
}

// ---------------------------------------------------------------- atmos. Reference, calculators & sandbox.

const ATMOS_TABS = [
    ["learn", "Build & Learn", "rpd"],
    ["gases", "Gases", "pipe"],
    ["reactions", "Reactions", "fire"],
    ["rpd", "RPD & Devices", "filter"],
    ["calc", "Calculators", "mixer"],
];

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

function renderAtmosLearn(data) {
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
    let idx = 0;
    return `<div class="learn"><div class="card hero">`
        + (rpdIcon ? `<img class="atmos-hero-img" src="${esc(rpdIcon)}" alt="RPD pipe dispenser">` : "")
        + `<div><h1>Build &amp; Learn Atmos</h1>`
        + `<p>Never touched Atmospherics? Start from zero: learn what breathable air is, how Distro and Waste pipes work across 5 layers, how to fix broken rooms, and how to synthesize Tritium, Frezon, BZ, and liquid reagents.</p>`
        + `<div class="choices"><a class="main" href="atmos/#l=${esc(firstId)}">Start from zero — Lesson 1</a>`
        + `<a href="atmos/#community">Community builds</a>`
        + `<a href="atmos/">Open Atmos sandbox</a></div></div></div>`
        + parts.map(([part, list]) => banner(data, part, list.length, true)
            + `<div class="tiles">${list.map((l) => {
                idx++;
                return `<a class="tile lesson" style="--c:#48b8d8" href="atmos/#l=${esc(l.id)}">`
                    + `<span class="icon">${idx}</span><span class="words"><b>${esc(l.title)}</b><small>${esc(l.brief)}</small></span></a>`;
            }).join("")}</div>`).join("")
        + `<div id="atmos-community-builds"></div>`
        + `<p class="dim">Simulated against Starlight's 22 gases, 26 gas reactions, and 32 RPD pieces. `
        + `<a href="atmos/credits.html">Credits and licences</a></p></div>`;
}

function renderAtmosList(data, state) {
    const atmos = data.atmos;
    const q = state.search.trim().toLowerCase();
    const match = (...fields) => !q || fields.some((f) => String(f || "").toLowerCase().includes(q));
    if (state.atmosView === "gases") {
        const groups = [];
        for (const g of atmos.gases) {
            if (!match(g.name, g.id, g.abbr, g.role, g.effects, g.reagent)) continue;
            let grp = groups.find((x) => x[0] === g.role);
            if (!grp) groups.push((grp = [g.role, []]));
            grp[1].push(g);
        }
        return groups.map(([role, list]) => banner(data, role, list.length, true)
            + `<div class="tiles">${list.map((g) => {
                const on = state.page === `atmos/gas/${g.id}` ? " on" : "";
                const flags = [g.isFuel && "Fuel", g.isOxidizer && "Oxidizer", g.isModerator && "Stopper"].filter(Boolean).join(" · ");
                return `<a class="tile${on}" style="--c:${esc(g.ink)}" href="#/atmos/gas/${esc(g.id)}">`
                    + `<span class="icon"><span class="gas-swatch" style="background:${esc(g.color)}">${esc(g.abbr)}</span></span>`
                    + `<span class="words"><b>${esc(g.name)}</b><small>${esc(flags || g.role)}</small></span>`
                    + `<span class="side">${g.molarMass} g</span></a>`;
            }).join("")}</div>`).join("") || `<p class="dim">Nothing matches "${esc(state.search.trim())}".</p>`;
    }
    if (state.atmosView === "reactions") {
        const list = atmos.reactions.filter((r) => match(r.name, r.id, r.summary, r.tips, r.inputs.join(" "), r.outputs.join(" ")));
        if (!list.length) return `<p class="dim">Nothing matches "${esc(state.search.trim())}".</p>`;
        const energyOrder = [["exothermic", "Exothermic (gives heat)"], ["endothermic", "Endothermic (absorbs heat)"], ["neutral", "Thermal / Decomposition"]];
        return energyOrder.map(([kind, title]) => {
            const sub = list.filter((r) => r.energy === kind);
            if (!sub.length) return "";
            return banner(data, title, sub.length, true)
                + `<div class="tiles">${sub.map((r) => {
                    const ink = kind === "exothermic" ? "#ff9f88" : kind === "endothermic" ? "#48b8d8" : "#c5c5d2";
                    const on = state.page === `atmos/reaction/${r.id}` ? " on" : "";
                    const formula = `${r.inputs.join(" + ") || "?"} → ${r.outputs.join(" + ") || "Solid"}`;
                    return `<a class="tile${on}" style="--c:${ink}" href="#/atmos/reaction/${esc(r.id)}">`
                        + `<span class="icon"><img src="${esc(atmos.icons[kind === "endothermic" ? "freezer" : "fire"])}" alt=""></span>`
                        + `<span class="words"><b>${esc(r.name)}</b><small>${esc(formula)}</small></span>`
                        + `<span class="side">${r.maxTempK != null && r.minTempK == null ? `≤${Math.round(r.maxTempK)}K` : r.minTempK != null ? `≥${Math.round(r.minTempK)}K` : "Any"}</span></a>`;
                }).join("")}</div>`;
        }).join("");
    }
    if (state.atmosView === "rpd") {
        return atmos.rpdCategories.map((cat) => {
            const list = atmos.rpd.filter((r) => r.category === cat.id && match(r.name, r.id, r.proto, r.what, r.when));
            if (!list.length) return "";
            return banner(data, cat.name, list.length, true)
                + `<div class="tiles">${list.map((r) => {
                    const on = state.page === `atmos/rpd/${r.id}` ? " on" : "";
                    return `<a class="tile${on}" style="--c:#48b8d8" href="#/atmos/rpd/${esc(r.id)}">`
                        + `<span class="icon">${r.img ? `<img src="${esc(r.img)}" alt="">` : ""}</span>`
                        + `<span class="words"><b>${esc(r.name)}</b><small>${esc(r.what)}</small></span>`
                        + `<span class="side">${r.cost} ch</span></a>`;
                }).join("")}</div>`;
        }).join("") || `<p class="dim">Nothing matches "${esc(state.search.trim())}".</p>`;
    }
    return "";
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
        const rxnList = (ids) => ids.length
            ? `<div class="atmos-tags">${ids.map((id) => {
                const rxn = findAtmos(data, "reaction", id);
                return rxn ? `<a class="atmos-tag" href="#/atmos/reaction/${esc(rxn.id)}">${esc(rxn.name)}</a>` : "";
            }).join("")}</div>`
            : `<span class="dim">None</span>`;
        const canMol = (15000 * 1000) / (data.atmos.constants.R * data.atmos.constants.t20c);
        const canU = Math.round(canMol * item.condenserRatio);
        return `<div class="title" style="--c:${esc(item.ink)}">`
            + `<span class="gas-swatch big" style="background:${esc(item.color)}">${esc(item.abbr)}</span>`
            + `<div><h1>${esc(item.name)}</h1><div class="head">${esc(item.role)}</div></div>${closeBtn}</div>`
            + `<div class="blocks">`
            + (flags ? `<div class="atmos-tags">${flags}</div>` : "")
            + `<div class="card"><div class="head">Breathing &amp; safety</div><p>${esc(item.effects)}</p></div>`
            + `<div class="atmos-stats">`
            + `<div class="atmos-stat"><small>Molar heat capacity</small><b>${item.molarHeatCapacity} J/mol·K</b></div>`
            + `<div class="atmos-stat"><small>Molar mass</small><b>${item.molarMass} g/mol</b></div>`
            + `<div class="atmos-stat"><small>Heat cap. ratio (γ)</small><b>${item.heatCapacityRatio}</b></div>`
            + `<div class="atmos-stat"><small>Enum index</small><b>#${item.index}</b></div></div>`
            + (item.reagent ? `<div class="card"><div class="head">Gas Condenser (Atmos → Chem)</div>`
                + `<p>Condenses into <b>${esc(item.reagent)}</b> at <b>${item.condenserRatio} u/mol</b> (~${canU}u per standard 15 MPa canister at 20 °C).</p>`
                + (chemPage ? `<a class="other" href="#/${chemPage.v}/${chemPage.id}">Open ${esc(chemPage.name)} in Chem</a>` : "")
                + `</div>` : "")
            + `<div class="card"><div class="head">Produced by</div>${rxnList(item.producedBy)}</div>`
            + `<div class="card"><div class="head">Consumed by</div>${rxnList(item.consumedBy)}</div>`
            + `<a class="other" href="atmos/">Test in the Atmos sandbox</a></div>`;
    }
    if (kind === "reaction") {
        const energyLabel = item.energy === "exothermic" ? "Exothermic (releases heat)"
            : item.energy === "endothermic" ? "Endothermic (absorbs heat)" : "Neutral / Decomposition";
        const ink = item.energy === "exothermic" ? "#ff9f88" : item.energy === "endothermic" ? "#48b8d8" : "#d4d4dc";
        return `<div class="title" style="--c:${ink}">`
            + `<img src="${esc(data.atmos.icons[item.energy === "endothermic" ? "freezer" : "fire"])}" alt="">`
            + `<div><h1>${esc(item.name)}</h1><div class="head">${esc(fmtTempWindow(item.minTempK, item.maxTempK))}</div></div>${closeBtn}</div>`
            + `<div class="blocks">`
            + `<div class="atmos-tags"><span class="atmos-tag ${esc(item.energy)}">${esc(energyLabel)}</span>`
            + `<span class="atmos-tag">Priority ${item.priority}</span></div>`
            + `<div class="card"><div class="head">Inputs</div><div class="atmos-tags">${item.inputs.map((g) => gasChip(data, g)).join("") || `<span class="dim">None</span>`}</div></div>`
            + `<div class="card"><div class="head">Outputs</div><div class="atmos-tags">${item.outputs.map((g) => gasChip(data, g)).join("") || `<span class="dim">Solid product</span>`}</div></div>`
            + (item.minRequirements.length ? `<div class="card"><div class="head">Minimum moles required</div>`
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
        + `<div class="atmos-tags"><span class="atmos-tag">${item.hasLayers ? "Supports 5 pipe layers" : "Fixed / joins all layers"}</span>`
        + `<span class="atmos-tag">${esc(item.proto)}</span></div>`
        + `<div class="card"><div class="head">What it does</div><p>${esc(item.what)}</p></div>`
        + `<div class="card"><div class="head">When to use it</div><p>${esc(item.when)}</p></div>`
        + `<a class="other" href="atmos/">Build with it in the Atmos sandbox</a></div>`;
}

function renderAtmosCalc(data, calc) {
    const R = data.atmos.constants.R;
    const c = calc || { pvP: 101.325, pvV: 2500, pvT: 293.15, pvN: 103.96, pvSolve: "n",
        mixPct: 21, mixPa: 2000, mixTa: 293.15, mixPb: 800, mixTb: 293.15,
        condMol: 1871.71, condU: 400 };
    const pvN = (c.pvP * c.pvV) / (R * Math.max(0.1, c.pvT));
    const pvP = (c.pvN * R * c.pvT) / Math.max(0.1, c.pvV);
    const pvT = (c.pvP * c.pvV) / (R * Math.max(1e-6, c.pvN));
    const pvV = (c.pvN * R * c.pvT) / Math.max(1e-6, c.pvP);
    const pvOut = c.pvSolve === "P" ? `Pressure = <b>${pvP.toFixed(2)} kPa</b> (${(pvP / 101.325).toFixed(2)} atm)`
        : c.pvSolve === "V" ? `Volume = <b>${pvV.toFixed(1)} L</b> (${(pvV / 2500).toFixed(2)} tiles)`
        : c.pvSolve === "T" ? `Temperature = <b>${pvT.toFixed(2)} K</b> (${kelvinToC(pvT)})`
        : `Moles = <b>${pvN.toFixed(2)} mol</b>`;

    const fA = Math.max(0.01, Math.min(99.99, c.mixPct)) / 100;
    const fB = 1 - fA;
    // Density proportional to P / T; Volumetric mixer needs Va/Vb = (fA/(Pa/Ta)) / (fB/(Pb/Tb)).
    const dA = Math.max(0.01, c.mixPa) / Math.max(0.1, c.mixTa);
    const dB = Math.max(0.01, c.mixPb) / Math.max(0.1, c.mixTb);
    const volA = ((fA / dA) / ((fA / dA) + (fB / dB))) * 100;
    const volB = 100 - volA;
    const naiveMolarPctA = ((fA * dA) / ((fA * dA) + (fB * dB))) * 100;

    const ratio = data.atmos.constants.condenserMultiplier;
    const canMol = (15000 * 1000) / (R * data.atmos.constants.t20c);
    const outU = c.condMol * ratio;
    const needMol = c.condU / ratio;

    return `<div class="calc-grid">`
        + `<section class="card calc-card"><h2>Ideal Gas Law (PV = nRT)</h2>`
        + `<p class="dim">Solve any variable using Starlight's exact gas constant R = ${R}.</p>`
        + `<div class="calc-presets">`
        + `<button data-pv-v="2500">1 Tile (2500 L)</button>`
        + `<button data-pv-v="1000">Canister (1000 L)</button>`
        + `<button data-pv-v="70">1 Pipe (70 L)</button></div>`
        + `<div class="calc-fields">`
        + `<label class="calc-field">Pressure (kPa)<input type="number" step="any" data-calc="pvP" value="${c.pvP}"></label>`
        + `<label class="calc-field">Volume (L)<input type="number" step="any" data-calc="pvV" value="${c.pvV}"></label>`
        + `<label class="calc-field">Temp (K)<input type="number" step="any" data-calc="pvT" value="${c.pvT}"></label>`
        + `<label class="calc-field">Moles (mol)<input type="number" step="any" data-calc="pvN" value="${c.pvN}"></label></div>`
        + `<div class="calc-presets">`
        + [["P", "Solve P"], ["V", "Solve V"], ["T", "Solve T"], ["n", "Solve n"]].map(([k, lbl]) =>
            `<button data-pv-solve="${k}" class="${c.pvSolve === k ? "main" : ""}">${lbl}</button>`).join("")
        + `</div><div class="calc-out" id="calc-pv-out"><span>${pvOut}</span></div></section>`

        + `<section class="card calc-card"><h2>Mixer Ratio: Volumetric vs Molar</h2>`
        + `<p class="dim">When inputs have different pressures or temperatures, a Volumetric Mixer skews the ratio!</p>`
        + `<div class="calc-presets">`
        + `<button data-mix-preset="distro">Distro 21/79</button>`
        + `<button data-mix-preset="trit">Tritium Burn 99/1</button>`
        + `<button data-mix-preset="bz">BZ 60/40</button></div>`
        + `<div class="calc-fields">`
        + `<label class="calc-field">Target Gas A %<input type="number" step="any" data-calc="mixPct" value="${c.mixPct}"></label>`
        + `<label class="calc-field">Input A kPa<input type="number" step="any" data-calc="mixPa" value="${c.mixPa}"></label>`
        + `<label class="calc-field">Input A K<input type="number" step="any" data-calc="mixTa" value="${c.mixTa}"></label>`
        + `<label class="calc-field">Input B kPa<input type="number" step="any" data-calc="mixPb" value="${c.mixPb}"></label>`
        + `<label class="calc-field">Input B K<input type="number" step="any" data-calc="mixTb" value="${c.mixTb}"></label></div>`
        + `<div class="calc-out" id="calc-mix-out">`
        + `<span><b>Molar Mixer:</b> ${c.mixPct.toFixed(1)}% A / ${(100 - c.mixPct).toFixed(1)}% B (always exact!)</span>`
        + `<span><b>Volumetric Mixer:</b> set ${volA.toFixed(1)}% A / ${volB.toFixed(1)}% B</span>`
        + `<span class="dim">A naive Volumetric Mixer set to ${c.mixPct.toFixed(1)}% would actually give ${naiveMolarPctA.toFixed(1)}% A by moles.</span></div></section>`

        + `<section class="card calc-card"><h2>Gas Condenser Yield</h2>`
        + `<p class="dim">Exact Starlight ratio: <b>${ratio} u</b> of reagent per mole of gas.</p>`
        + `<div class="calc-fields">`
        + `<label class="calc-field">Gas moles (mol)<input type="number" step="any" data-calc="condMol" value="${c.condMol}"></label>`
        + `<label class="calc-field">Target reagent (u)<input type="number" step="any" data-calc="condU" value="${c.condU}"></label></div>`
        + `<div class="calc-out" id="calc-cond-out">`
        + `<span>${c.condMol.toFixed(1)} mol → <b>${outU.toFixed(1)}u</b> reagent (${(c.condMol / canMol).toFixed(2)} full canisters)</span>`
        + `<span>${c.condU.toFixed(1)}u reagent ← <b>${needMol.toFixed(1)} mol</b> gas (${(needMol / canMol).toFixed(2)} full canisters)</span></div></section>`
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
        + fromAtmos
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
        dept: "chem", atmosView: "learn", atmosKind: "", atmosItem: null,
        calc: { pvP: 101.325, pvV: 2500, pvT: 293.15, pvN: 103.96, pvSolve: "n",
            mixPct: 21, mixPa: 2000, mixTa: 293.15, mixPb: 800, mixTb: 293.15,
            condMol: 1871.71, condU: 400 },
        view: "auto", page: "", variant: "", aim: stored("aim", 0), ratio: stored("ratio", false), search: "", size: stored("size", 60), box: stored("box", ""),
        pins: new Set(stored("pins", [])), folded: new Set(stored("folded", [])),
        opened: new Set(stored("opened", [])), labels: stored("labels", {}), ticks: new Set(),
    };
    const files = new Map();
    let data, entry = null, shown = null, asked = 0, toasting;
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
            const makes = (sum.makes || []).join(", ");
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
        if (state.dept === "atmos") {
            byId("list").innerHTML = state.atmosView === "calc" ? renderAtmosCalc(data, state.calc)
                : state.atmosView === "learn" && !state.search.trim() ? renderAtmosLearn(data)
                : renderAtmosList(data, state);
            if (state.atmosView === "learn" && !state.search.trim()) loadAtmosBuilds();
            return;
        }
        byId("list").innerHTML = state.view === "extras" ? renderExtras(data, state)
            : state.view === "learn" && !state.search.trim() ? renderLearn(data) : renderList(data, state);
        if (state.view === "learn" && !state.search.trim()) loadCommunityBuilds();
    }

    function drawChrome() {
        const isAtmos = state.dept === "atmos";
        document.body.classList.toggle("dept-atmos", isAtmos);
        for (const a of document.querySelectorAll("#depts a")) {
            a.classList.toggle("on", a.dataset.dept === state.dept);
        }
        byId("search").placeholder = isAtmos
            ? "Search Atmos: oxygen, frezon, tritium, scrubber, manifold..."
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
        for (const id of ["strip", "aims"]) byId(id).hidden = isAtmos || (state.view === "learn" && !entry); // Nothing to measure there.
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
        if (view === "atmos") {
            state.dept = "atmos";
            entry = null;
            state.atmosKind = "";
            state.atmosItem = null;
            if (id === "gas" || id === "reaction" || id === "rpd") {
                state.atmosView = id === "rpd" ? "rpd" : id + "s";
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
        state.dept = "chem";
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
            if (mixPreset === "distro") Object.assign(state.calc, { mixPct: 21, mixPa: 2000, mixTa: 293.15, mixPb: 800, mixTb: 293.15 });
            else if (mixPreset === "trit") Object.assign(state.calc, { mixPct: 99, mixPa: 1500, mixTa: 293.15, mixPb: 1500, mixTb: 293.15 });
            else if (mixPreset === "bz") Object.assign(state.calc, { mixPct: 60, mixPa: 1000, mixTa: 293.15, mixPb: 1000, mixTb: 293.15 });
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
        const { id, value, dataset } = event.target;
        if (dataset && dataset.calc) {
            const num = Number(value);
            if (Number.isFinite(num)) {
                state.calc[dataset.calc] = num;
                const R = data.atmos.constants.R;
                const ratio = data.atmos.constants.condenserMultiplier;
                const c = state.calc;
                if (byId("calc-pv-out")) {
                    const out = c.pvSolve === "P" ? `Pressure = <b>${((c.pvN * R * c.pvT) / Math.max(0.1, c.pvV)).toFixed(2)} kPa</b> (${(((c.pvN * R * c.pvT) / Math.max(0.1, c.pvV)) / 101.325).toFixed(2)} atm)`
                        : c.pvSolve === "V" ? `Volume = <b>${((c.pvN * R * c.pvT) / Math.max(1e-6, c.pvP)).toFixed(1)} L</b> (${(((c.pvN * R * c.pvT) / Math.max(1e-6, c.pvP)) / 2500).toFixed(2)} tiles)`
                        : c.pvSolve === "T" ? `Temperature = <b>${((c.pvP * c.pvV) / (R * Math.max(1e-6, c.pvN))).toFixed(2)} K</b> (${kelvinToC((c.pvP * c.pvV) / (R * Math.max(1e-6, c.pvN)))})`
                        : `Moles = <b>${((c.pvP * c.pvV) / (R * Math.max(0.1, c.pvT))).toFixed(2)} mol</b>`;
                    byId("calc-pv-out").innerHTML = `<span>${out}</span>`;
                }
                if (byId("calc-mix-out")) {
                    const fA = Math.max(0.01, Math.min(99.99, c.mixPct)) / 100, fB = 1 - fA;
                    const dA = Math.max(0.01, c.mixPa) / Math.max(0.1, c.mixTa), dB = Math.max(0.01, c.mixPb) / Math.max(0.1, c.mixTb);
                    const volA = ((fA / dA) / ((fA / dA) + (fB / dB))) * 100;
                    const naiveA = ((fA * dA) / ((fA * dA) + (fB * dB))) * 100;
                    byId("calc-mix-out").innerHTML = `<span><b>Molar Mixer:</b> ${c.mixPct.toFixed(1)}% A / ${(100 - c.mixPct).toFixed(1)}% B (always exact!)</span>`
                        + `<span><b>Volumetric Mixer:</b> set ${volA.toFixed(1)}% A / ${(100 - volA).toFixed(1)}% B</span>`
                        + `<span class="dim">A naive Volumetric Mixer set to ${c.mixPct.toFixed(1)}% would actually give ${naiveA.toFixed(1)}% A by moles.</span>`;
                }
                if (byId("calc-cond-out")) {
                    const canMol = (15000 * 1000) / (R * data.atmos.constants.t20c);
                    byId("calc-cond-out").innerHTML = `<span>${c.condMol.toFixed(1)} mol → <b>${(c.condMol * ratio).toFixed(1)}u</b> reagent (${(c.condMol / canMol).toFixed(2)} full canisters)</span>`
                        + `<span>${c.condU.toFixed(1)}u reagent ← <b>${(c.condU / ratio).toFixed(1)} mol</b> gas (${((c.condU / ratio) / canMol).toFixed(2)} full canisters)</span>`;
                }
            }
        } else if (id === "search") {
            state.search = value;
            if (entry && matchMedia("(max-width: 1000px)").matches) location.hash = "#/" + state.view;
            if (state.dept === "atmos" && state.atmosView === "learn" && value.trim()) state.atmosView = "gases";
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
        } else if (event.key === "Enter" && event.target.id === "search" && state.dept === "chem" && state.view !== "extras") {
            const first = sections(data, state)[0];
            if (first) location.hash = `#/${first[1][0].v}/${first[1][0].id}`;
        }
    });

    window.addEventListener("hashchange", route);

    Promise.all(["index", "plumbing", "grinder", "atmos"].map((file) => fetch(`data/${file}.json`, { cache: "no-cache" }).then((reply) => reply.json()))).then(([index, builds, grinder, atmos]) => {
        data = { ...index, builds, grinder, atmos };
        byId("version").textContent = `Starlight game files of ${data.version.date} (${data.version.commit})`;
        route();
    }).catch(() => {
        byId("list").innerHTML = '<p class="warn">Could not load the data. Reload the page.</p>';
    });
}

if (typeof document !== "undefined") start();
else module.exports = { ATMOS_TABS, atmosTabs, blueprintPlan, colouredLabel, feedbackContext, find, findAtmos, fromAtmosCard, fromGrinderCard, grinderPage, pageFor, pageOf, plumbingPage, renderAtmosCalc, renderAtmosLearn, renderAtmosList, renderAtmosPage, renderLearn, sandboxBuild, sandboxLink, renderExtras, renderList, renderPage, sizeIndex };
