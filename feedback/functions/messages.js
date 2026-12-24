// Anyone can POST a message. Reading (GET), marking (PATCH) and deleting (DELETE) need the owner's key.
const HOUR = 3600 * 1000;
const PER_SENDER = 6; // Messages an hour.
const PER_HOUR = 200; // From everyone together.
const ORIGINS = ["https://mmacedok.github.io", "http://localhost:8000"];

const headersFor = (request) => {
    const origin = request.headers.get("Origin");
    return {
        "Access-Control-Allow-Origin": ORIGINS.includes(origin) ? origin : ORIGINS[0],
        "Access-Control-Allow-Methods": "GET, POST, PATCH, DELETE",
        "Access-Control-Allow-Headers": "Authorization, Content-Type",
        "Access-Control-Max-Age": "86400",
        "Cache-Control": "no-store",
        Vary: "Origin",
    };
};

async function hash(words) {
    const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(words));
    return [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Compares hashes, so that the time it takes says nothing about the key. */
async function isOwner(request, env) {
    const given = (request.headers.get("Authorization") || "").replace(/^Bearer /, "");
    return !!env.OWNER_KEY && await hash(given) === await hash(env.OWNER_KEY);
}

async function send(request, env) {
    const { words, context } = await request.json().catch(() => ({}));
    if (typeof words !== "string" || typeof context !== "string" || !words.trim()) return [400, "Nothing written"];
    if (words.length > 1500 || context.length > 400) return [413, "Too long"];
    const now = Date.now();
    const who = await hash(env.OWNER_KEY + request.headers.get("CF-Connecting-IP"));
    await env.DB.prepare("DELETE FROM senders WHERE at < ?").bind(now - HOUR).run();
    const { mine, all } = await env.DB.prepare("SELECT COUNT(*) AS 'all', COALESCE(SUM(who = ?), 0) AS mine FROM senders")
        .bind(who).first();
    if (mine >= PER_SENDER || all >= PER_HOUR) return [429, "Too many messages"];
    await env.DB.batch([
        env.DB.prepare("INSERT INTO senders (who, at) VALUES (?, ?)").bind(who, now),
        env.DB.prepare("INSERT INTO messages (at, words, context) VALUES (?, ?, ?)")
            .bind(now, words.trim(), context),
    ]);
    return [201, "Saved"];
}

async function answer(request, env) {
    if (request.method === "POST") return send(request, env);
    if (!await isOwner(request, env)) return [401, "Wrong key"];
    if (request.method === "GET") {
        return [200, (await env.DB.prepare("SELECT * FROM messages ORDER BY done, id DESC LIMIT 500").all()).results];
    }
    const { id, done } = await request.json().catch(() => ({}));
    if (!Number.isInteger(id)) return [400, "Which message?"];
    if (request.method === "PATCH") {
        await env.DB.prepare("UPDATE messages SET done = ? WHERE id = ?").bind(done ? 1 : 0, id).run();
    } else if (request.method === "DELETE") {
        await env.DB.prepare("DELETE FROM messages WHERE id = ?").bind(id).run();
    } else return [405, "Not allowed"];
    return [200, "Done"];
}

export async function onRequest({ request, env }) {
    const headers = headersFor(request);
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers });
    const [status, body] = await answer(request, env);
    return Response.json(body, { status, headers });
}
