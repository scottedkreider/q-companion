const fs=require("node:fs"),path=require("node:path"),esbuild=require("esbuild");
const output=path.join(__dirname,"..","public");fs.mkdirSync(output,{recursive:true});
for(const file of ["index.html","styles.css","toy-shop.svg","board.css","board.js","board-image.js","board-ui.js","board-scan.js","core.js","archive-format.js","account-storage.js","backup-queue.js","cloud.js","app.js"])fs.copyFileSync(path.join(__dirname,"..",file),path.join(output,file));
esbuild.buildSync({entryPoints:[path.join(__dirname,"..","auth-client.mjs")],bundle:true,format:"esm",platform:"browser",target:"es2022",outfile:path.join(output,"auth-bundle.js"),define:{__QC_AUTH_URL__:JSON.stringify(process.env.NEON_AUTH_BASE_URL||"")},minify:true});
console.log("Static application and optional auth bundle built.");
