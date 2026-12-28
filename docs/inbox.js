"use strict";

const INBOX = "https://cheat-chem-feedback.pages.dev/messages";
const BUILDS = "https://cheat-chem-feedback.pages.dev/builds";
const KIND_META = {
    plumbing: { label: "Plumbing", dir: "build", tool: "RPLD" },
    atmos: { label: "Atmos", dir: "atmos", tool: "RPD" },
    botany: { label: "Botany", dir: "botany", tool: "Trays" },
};
const byId = (id) => document.getElementById(id);
let key = localStorage.getItem("chembook.key") || "";

async function ask(url, method, body) {
    const reply = await fetch(url, { method, body: body && JSON.stringify(body),
        headers: { Authorization: `Bearer ${key}`, ...(body && { "Content-Type": "application/json" }) } });
    if (!reply.ok) throw new Error(reply.status === 401 ? "That key does not open the inbox." : "It did not work. Try again.");
    return reply.json();
}

function button(words, action) {
    const made = document.createElement("button");
    made.textContent = words;
    made.addEventListener("click", async () => {
        made.disabled = true;
        try {
            await action(made);
        } catch (problem) {
            byId("status").textContent = problem.message;
        }
        made.disabled = false;
    });
    return made;
}

function card(message) {
    const made = document.createElement("article");
    made.className = "card message" + (message.done ? " done" : "");
    // Written by strangers: always as text, never as markup.
    for (const [kind, words] of [["dim", new Date(message.at).toLocaleString()], ["words", message.words],
        ["dim", message.context]]) {
        const line = document.createElement("div");
        line.className = kind;
        line.textContent = words;
        made.append(line);
    }
    const choices = document.createElement("div");
    choices.className = "choices";
    choices.append(button("Delete", async (self) => {
        // The first press only asks.
        if (self.textContent === "Delete") {
            self.textContent = "Delete for good?";
            return;
        }
        await ask(INBOX, "DELETE", { id: message.id });
        await show();
    }), button(message.done ? "Not done" : "Done", async () => {
        await ask(INBOX, "PATCH", { id: message.id, done: !message.done });
        await show();
    }));
    made.append(choices);
    return made;
}

function buildCard(build) {
    const made = document.createElement("article");
    made.className = "card message";
    const kind = build.kind || "plumbing";
    const km = KIND_META[kind] || KIND_META.plumbing;
    const sum = build.summary || {};
    const title = document.createElement("div");
    title.className = "head";
    const badge = document.createElement("span");
    badge.className = `dept-badge ${kind}`;
    badge.textContent = km.label;
    title.append(badge, document.createTextNode(` ${build.title} — by ${build.author || "Anonymous"}`));
    const meta = document.createElement("div");
    meta.className = "dim";
    if (kind === "botany") {
        meta.textContent = [
            new Date(build.at).toLocaleString(),
            sum.speciesName && `Species: ${sum.speciesName}`,
            sum.potency != null && `Potency ${sum.potency}`,
            sum.yield != null && `Yield ${sum.yield}`,
        ].filter(Boolean).join(" · ");
    } else {
        const count = kind === "atmos" ? (sum.rpds || 0) : (sum.rplds || 0);
        const makes = Array.isArray(sum.makes) ? sum.makes.join(", ") : "";
        meta.textContent = [
            new Date(build.at).toLocaleString(),
            `${sum.charges || 0} charges (${count} ${km.tool}${count === 1 ? "" : "s"})`,
            `${sum.width || 0}x${sum.height || 0}`,
            makes && `Makes: ${makes}`,
        ].filter(Boolean).join(" · ");
    }
    made.append(title, meta);
    if (build.note) {
        const note = document.createElement("div");
        note.className = "words";
        note.textContent = build.note;
        made.append(note);
    }
    const choices = document.createElement("div");
    choices.className = "choices";
    const open = document.createElement("a");
    open.href = `${km.dir}/#s=${encodeURIComponent(build.id)}`;
    open.textContent = `Open in ${km.label} sandbox`;
    choices.append(open, button("Delete", async (self) => {
        if (self.textContent === "Delete") {
            self.textContent = "Delete for good?";
            return;
        }
        await ask(BUILDS, "DELETE", { id: build.id });
        await show();
    }));
    made.append(choices);
    return made;
}

async function show() {
    byId("login").hidden = !!key;
    byId("logout").hidden = !key;
    byId("builds-heading").hidden = !key;
    byId("messages").replaceChildren();
    byId("builds").replaceChildren();
    byId("status").textContent = key ? "Loading..." : "";
    byId("builds-status").textContent = "";
    if (!key) return;
    try {
        const [messages, builds] = await Promise.all([ask(INBOX, "GET"), ask(`${BUILDS}?kind=all`, "GET")]);
        localStorage.setItem("chembook.key", key);
        const open = messages.filter((m) => !m.done).length;
        byId("status").textContent = messages.length ? `${open} to read, ${messages.length - open} done` : "Nothing yet.";
        byId("messages").replaceChildren(...messages.map(card));
        byId("builds-status").textContent = builds.length ? `${builds.length} published build${builds.length === 1 ? "" : "s"}` : "No published builds yet.";
        byId("builds").replaceChildren(...builds.map(buildCard));
    } catch (problem) {
        if (problem.message.startsWith("That key")) {
            forget();
            byId("login").hidden = false;
            byId("logout").hidden = true;
            byId("builds-heading").hidden = true;
        }
        byId("status").textContent = problem.message;
    }
}

function forget() {
    key = "";
    localStorage.removeItem("chembook.key");
}

byId("login").addEventListener("submit", (event) => {
    event.preventDefault();
    key = byId("key").value.trim();
    byId("key").value = "";
    show();
});
byId("logout").addEventListener("click", () => {
    forget();
    show();
});
show();
