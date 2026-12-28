// Anyone can list (GET) or publish (POST) plumbing builds. Deleting (DELETE) needs the owner's key.
const HOUR = 3600 * 1000;
const PER_SENDER = 10; // Builds an hour.
const PER_HOUR = 200; // From everyone together.
const ORIGINS = ["https://mmacedok.github.io", "http://localhost:8000", "http://localhost:5173"];
const ALPHABET = "abcdefghijklmnopqrstuvwxyz0123456789";

const headersFor = (request) => {
    const origin = request.headers.get("Origin");
    return {
        "Access-Control-Allow-Origin": ORIGINS.includes(origin) ? origin : ORIGINS[0],
        "Access-Control-Allow-Methods": "GET, POST, DELETE",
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

function makeId(len = 8) {
    const bytes = new Uint8Array(len);
    crypto.getRandomValues(bytes);
    let out = "";
    for (const b of bytes) out += ALPHABET[b % ALPHABET.length];
    return out;
}

const isPosInt = (v) => Number.isInteger(v) && v > 0;
const isNonNegInt = (v) => Number.isInteger(v) && v >= 0;

function validSummary(s) {
    if (!s || typeof s !== "object" || Array.isArray(s)) return null;
    if (!isPosInt(s.charges) || !isPosInt(s.rplds) || !isPosInt(s.maxCharges)) return null;
    if (!isPosInt(s.width) || !isPosInt(s.height) || !isPosInt(s.pieces)) return null;
    if (!isNonNegInt(s.machines) || !isNonNegInt(s.ducts)) return null;
    if (typeof s.verified !== "boolean") return null;
    if (!Array.isArray(s.parts) || !Array.isArray(s.makes) || !Array.isArray(s.inputs) || !Array.isArray(s.synths)) {
        return null;
    }
    const clean = {
        charges: s.charges,
        rplds: s.rplds,
        maxCharges: s.maxCharges,
        width: s.width,
        height: s.height,
        pieces: s.pieces,
        machines: s.machines,
        ducts: s.ducts,
        parts: s.parts,
        makes: s.makes,
        inputs: s.inputs,
        synths: s.synths,
        verified: s.verified,
    };
    const raw = JSON.stringify(clean);
    return raw.length <= 6000 ? raw : null;
}

function rowToBuild(row) {
    let summary = null;
    try {
        summary = JSON.parse(row.summary);
    } catch {
        summary = {};
    }
    return {
        id: row.id,
        at: row.at,
        title: row.title,
        author: row.author,
        note: row.note,
        parentId: row.parent_id || null,
        parentTitle: row.parent_title || null,
        encoded: row.encoded,
        summary,
    };
}

async function listOrGet(request, env) {
    const url = new URL(request.url);
    const id = url.searchParams.get("id");
    if (id !== null) {
        if (!/^[a-z0-9]{6,16}$/.test(id)) return [400, "Bad build id"];
        const row = await env.DB.prepare(
            "SELECT id, at, title, author, note, parent_id, parent_title, encoded, summary FROM builds WHERE id = ?",
        ).bind(id).first();
        return row ? [200, rowToBuild(row)] : [404, "Build not found"];
    }
    const { results } = await env.DB.prepare(
        "SELECT id, at, title, author, note, parent_id, parent_title, encoded, summary FROM builds ORDER BY at DESC LIMIT 200",
    ).all();
    return [200, results.map(rowToBuild)];
}

async function publish(request, env) {
    const body = await request.json().catch(() => null);
    if (!body || typeof body !== "object") return [400, "Invalid JSON"];
    const title = typeof body.title === "string" ? body.title.trim() : "";
    if (!title || title.length > 80) return [400, "Title must be 1 to 80 characters"];
    const author = typeof body.author === "string" && body.author.trim() ? body.author.trim() : "Anonymous";
    if (author.length > 40) return [400, "Author must be at most 40 characters"];
    const note = typeof body.note === "string" ? body.note.trim() : "";
    if (note.length > 500) return [400, "Note must be at most 500 characters"];
    const encoded = typeof body.encoded === "string" ? body.encoded : "";
    if (!/^[A-Za-z0-9_-]{8,32000}$/.test(encoded)) return [400, "Invalid build data"];
    const summaryJson = validSummary(body.summary);
    if (!summaryJson) return [400, "Invalid build summary"];
    const parentId = body.parentId == null ? null : String(body.parentId);
    if (parentId !== null && !/^[a-z0-9]{6,16}$/.test(parentId)) return [400, "Invalid parentId"];
    const parentTitle = body.parentTitle == null ? null : String(body.parentTitle).trim();
    if (parentTitle !== null && parentTitle.length > 80) return [400, "Invalid parentTitle"];

    const now = Date.now();
    const who = await hash("build:" + env.OWNER_KEY + request.headers.get("CF-Connecting-IP"));
    await env.DB.prepare("DELETE FROM senders WHERE at < ?").bind(now - HOUR).run();
    const { mine, all } = await env.DB.prepare("SELECT COUNT(*) AS 'all', COALESCE(SUM(who = ?), 0) AS mine FROM senders")
        .bind(who).first();
    if (mine >= PER_SENDER || all >= PER_HOUR) return [429, "Too many builds published recently"];

    const id = makeId(8);
    await env.DB.batch([
        env.DB.prepare("INSERT INTO senders (who, at) VALUES (?, ?)").bind(who, now),
        env.DB.prepare(
            "INSERT INTO builds (id, at, title, author, note, parent_id, parent_title, encoded, summary) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
        ).bind(id, now, title, author, note, parentId, parentTitle, encoded, summaryJson),
    ]);
    return [201, {
        id,
        at: now,
        title,
        author,
        note,
        parentId,
        parentTitle,
        encoded,
        summary: JSON.parse(summaryJson),
    }];
}

async function remove(request, env) {
    if (!await isOwner(request, env)) return [401, "Wrong key"];
    const { id } = await request.json().catch(() => ({}));
    if (typeof id !== "string" || !id.trim()) return [400, "Which build?"];
    await env.DB.prepare("DELETE FROM builds WHERE id = ?").bind(id.trim()).run();
    return [200, "Deleted"];
}

async function answer(request, env) {
    if (request.method === "GET") return listOrGet(request, env);
    if (request.method === "POST") return publish(request, env);
    if (request.method === "DELETE") return remove(request, env);
    return [405, "Not allowed"];
}

export async function onRequest({ request, env }) {
    const headers = headersFor(request);
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers });
    const [status, body] = await answer(request, env);
    return Response.json(body, { status, headers });
}
