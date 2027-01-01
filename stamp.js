// node stamp.js: marks the script and style in each page with their contents, so browsers never pair a new page
// with an old copy of either.
"use strict";

const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const docs = path.join(__dirname, "docs");
const read = (file) => fs.readFileSync(path.join(docs, file), "utf-8").replace(/\r/g, "");

// The script loads Graytider's chem itself, so it holds those two marks and is stamped before the pages.
const PAGES = ["app.js", "index.html", "inbox.html"];
const stamped = (page) => read(page).replace(/(app\.js|inbox\.js|style\.css|tide\.js|tide\.css)\?v=\w+"/g, (_, file) =>
    `${file}?v=${crypto.createHash("sha256").update(read(file)).digest("hex").slice(0, 8)}"`);

if (require.main === module) {
    for (const page of PAGES) fs.writeFileSync(path.join(docs, page), stamped(page));
} else module.exports = { PAGES, read, stamped };
