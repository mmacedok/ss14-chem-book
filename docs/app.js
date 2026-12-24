"use strict";

const LABEL_LIMIT = 50; // The hand labeler refuses a longer paste.

const INBOX = "https://cheat-chem-feedback.pages.dev/messages";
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

const find = (data, view, id) => data.entries.find((e) => e.v === view && e.id === id);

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
    const wanted = state.search.trim().toLowerCase();
    if (wanted) {
        return data.views.map((view) => [view.name, byName.filter((e) => e.v === view.v && rank(e, wanted) !== null)
            .sort((a, b) => rank(a, wanted) - rank(b, wanted))]).filter(([, found]) => found.length);
    }
    const mine = byName.filter((e) => e.v === state.view);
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

/** Everything about one chemical, mix or item at the chosen size. */
function renderPage(data, state, entry, page) {
    const pinned = state.pins.has(entry.v + ":" + entry.k);
    const label = state.labels[entry.v + ":" + entry.k] || entry.label;
    const first = (entry.doses ? doseCard(entry) : entry.good ? note("head", entry.good) : "")
        + (entry.od ? note("warn", `Overdose from ${entry.od}u in the body`) : "");
    return `<div class="title" style="--c:${entry.ink}"><img src="${entry.img}" alt="">`
        + `<div><h1>${esc(entry.name)}</h1><div class="head">${page.sub}</div></div>`
        + `<button data-pin class="${pinned ? "pinned" : ""}" title="${pinned ? "Remove from" : "Keep in"} favourites">`
        + `${pinned ? "★" : "☆"}</button><button data-close title="Close this page">✕</button></div>`
        + (entry.variants ? `<div class="variants"><span class="dim">Recipe with</span>${entry.variants.map((v) =>
            `<a href="#/${entry.v}/${entry.id}${v.id && "/" + v.id}" class="${v.id === state.variant ? "on" : ""}">`
            + `${esc(v.name)}</a>`).join("")}</div>` : "")
        + `<div class="blocks">${first}${page.blocks.map((b) => renderBlock(data, state, entry, b)).join("")}`
        + (entry.desc ? note("dim", entry.desc) : "") + "</div>"
        + `<div class="labeler" style="--c:${entry.ink}"><span class="head">Label</span>`
        + `<span class="dim" id="count">${label.length}/${LABEL_LIMIT}</span>`
        + `<button data-reset ${state.labels[entry.v + ":" + entry.k] ? "" : "hidden"}>Reset</button>`
        + `<button data-copy-label>Copy label</button>`
        + `<input id="label" maxlength="${LABEL_LIMIT}" value="${esc(label)}" aria-label="Text for the hand labeler">`
        + "</div><button class=\"report\" data-feedback>Something wrong with this recipe?</button>";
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

    function drawList() {
        byId("list").innerHTML = state.view === "extras" ? renderExtras(data, state) : renderList(data, state);
    }

    function drawChrome() {
        byId("tabs").innerHTML = data.views.map((v) => `<a href="#/${v.v}" class="${v.v === state.view
            && !state.search ? "on" : ""}"><img src="${v.img}" alt="">${v.name}</a>`).join("");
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
        const place = shown === wanted ? panel.scrollTop : 0;
        panel.innerHTML = renderPage(data, state, wanted, pageFor(data, state, file));
        panel.scrollTop = place;
        shown = wanted;
    }

    function draw() {
        drawChrome();
        drawList();
        drawPage();
    }

    function route() {
        const [, view, id, variant] = location.hash.split("/");
        const known = data.views.some((v) => v.v === view) ? view : "auto";
        entry = id ? find(data, known, id) || null : null;
        state.variant = entry && (entry.variants || []).some((v) => v.id === variant) ? variant : "";
        state.page = entry ? entry.v + "/" + entry.id : "";
        // A link to another kind of page leaves the list where the player was browsing.
        if (!entry) state.view = known;
        else if (!shown && !entry.hidden) state.view = entry.v;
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

    document.addEventListener("click", (event) => {
        const hit = event.target.closest("[data-size],[data-fold],[data-tick],[data-pin],[data-close],"
            + "[data-copy],[data-copy-label],[data-reset],[data-aim],[data-ratio],[data-feedback],[data-news],"
            + "[data-send]");
        if (!hit) return;
        const { size, box, fold, tick, copy: words, ink, aim, send } = hit.dataset;
        if (aim || "ratio" in hit.dataset) {
            // A second click goes back to the container.
            if (aim) aimFor(state.aim === Number(aim) ? 0 : Number(aim));
            else aimFor(0, !state.ratio);
            draw();
        } else if ("feedback" in hit.dataset) askFeedback();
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

    fetch("data/index.json", { cache: "no-cache" }).then((reply) => reply.json()).then((index) => {
        data = index;
        byId("version").textContent = `Starlight game files of ${data.version.date} (${data.version.commit})`;
        route();
    }).catch(() => {
        byId("list").innerHTML = '<p class="warn">Could not load the recipes. Reload the page.</p>';
    });
}

if (typeof document !== "undefined") start();
else module.exports = { colouredLabel, feedbackContext, find, pageFor, pageOf, renderExtras, renderList, renderPage, sizeIndex };
