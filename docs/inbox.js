"use strict";

const INBOX = "https://cheat-chem-feedback.pages.dev/messages";
const byId = (id) => document.getElementById(id);
let key = localStorage.getItem("chembook.key") || "";

async function ask(method, body) {
    const reply = await fetch(INBOX, { method, body: body && JSON.stringify(body),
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
        await ask("DELETE", { id: message.id });
        await show();
    }), button(message.done ? "Not done" : "Done", async () => {
        await ask("PATCH", { id: message.id, done: !message.done });
        await show();
    }));
    made.append(choices);
    return made;
}

async function show() {
    byId("login").hidden = !!key;
    byId("logout").hidden = !key;
    byId("messages").replaceChildren();
    byId("status").textContent = key ? "Loading..." : "";
    if (!key) return;
    try {
        const messages = await ask("GET");
        localStorage.setItem("chembook.key", key);
        const open = messages.filter((m) => !m.done).length;
        byId("status").textContent = messages.length ? `${open} to read, ${messages.length - open} done` : "Nothing yet.";
        byId("messages").replaceChildren(...messages.map(card));
    } catch (problem) {
        if (problem.message.startsWith("That key")) {
            forget();
            byId("login").hidden = false;
            byId("logout").hidden = true;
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
