// node stamp.js: marks the script and style in index.html with their contents, so browsers never pair a new page
// with an old copy of either.
"use strict";

const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const docs = path.join(__dirname, "docs");
const read = (file) => fs.readFileSync(path.join(docs, file), "utf-8").replace(/\r/g, "");

const stamped = () => read("index.html").replace(/(app\.js|style\.css)(\?v=\w+)?"/g, (_, file) =>
    `${file}?v=${crypto.createHash("sha256").update(read(file)).digest("hex").slice(0, 8)}"`);

if (require.main === module) fs.writeFileSync(path.join(docs, "index.html"), stamped());
else module.exports = { read, stamped };
