const fs = require("node:fs");
const path = require("node:path");
const output = path.join(__dirname, "..", "public");
fs.mkdirSync(output, { recursive: true });
for (const file of ["index.html", "styles.css", "core.js", "archive-format.js", "cloud.js", "app.js"]) {
  fs.copyFileSync(path.join(__dirname, "..", file), path.join(output, file));
}
console.log("Static app copied to public/");
