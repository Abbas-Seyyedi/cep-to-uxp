#!/usr/bin/env node
"use strict";

const path = require("path");
const { migrate } = require("./migrate");

function help() {
  const sample = path.join("fixtures", "sample-cep");
  const demoOut = path.join("dist", "sample-uxp");
  console.log(`cep2uxp

The desktop app is the way to run this. From the project folder:

  npm start

Command line, for scripts:

  node src/cli.js <cep-folder> --out <output-folder>

Options:
  --out <dir>       UXP project folder. Required, so the CEP folder is left untouched.
  --host <name>     One host only. Example: PS, premierepro, AEFT
  --strategy <mode> auto (default) | native | webview | hybrid
  --report-only     Write the report without creating a plugin
  --help

Example:
  node src/cli.js ${sample} --out ${demoOut}
`);
}

function parseArgs(argv) {
  const args = { _: [] };
  for (let index = 0; index < argv.length; index++) {
    const token = argv[index];
    if (token === "--help" || token === "-h") args.help = true;
    else if (token === "--report-only") args.reportOnly = true;
    else if (token === "--out") args.out = argv[++index];
    else if (token === "--host") args.host = argv[++index];
    else if (token === "--strategy") args.strategy = argv[++index];
    else if (token.startsWith("-")) throw new Error("Unknown option: " + token);
    else args._.push(token);
  }
  return args;
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help || args._.length === 0) {
    help();
    process.exit(args.help ? 0 : 1);
  }
  if (args._.length > 1) throw new Error("Pass one CEP folder.");
  if (!args.out) throw new Error("Pass --out so the original CEP folder is not overwritten.");

  const result = migrate({
    input: args._[0],
    out: args.out,
    host: args.host,
    strategy: args.strategy,
    reportOnly: args.reportOnly
  });

  console.log("cep2uxp " + result.version);
  console.log("Input: " + result.input);
  console.log("Strategy: " + result.strategy.ui + (result.strategy.hybrid ? " + hybrid" : ""));
  for (const reason of result.strategy.reasons) console.log("  - " + reason);
  for (const project of result.projects) {
    console.log("");
    console.log(project.host.label + " -> " + project.dir);
    console.log("  automated " + project.counts.green + " · review " + project.counts.yellow + " · blocked " + project.counts.red);
    console.log("  report: " + path.join(project.dir, "migration-report.html"));
  }
  if (result.reportOnly) console.log("\nReport only. No UXP plugin was created.");
  else console.log("\nIn UXP Developer Tool, click Add Plugin and select the output folder.");
}

try {
  main();
} catch (error) {
  console.error(error.message || error);
  process.exit(1);
}
