const ELIGIBLE_KINDS = new Set(["evalScript", "fs"]);

const HOST_GUIDES = {
  photoshop: [
    "Module: const { app, core } = require(\"photoshop\");",
    "Read app.activeDocument only inside an async function.",
    "Any change to the document must run inside core.executeAsModal(async () => {}, { commandName }).",
    "executeAction and ActionDescriptor become batchPlay from the photoshop action API. Do not emit ExtendScript.",
    "Do not load or eval a JSX file."
  ].join("\n"),
  premierepro: [
    "Module: const ppro = require(\"premierepro\");",
    "Premiere UXP calls are async. ExtendScript paths such as app.project.activeSequence are not valid unless the UXP DOM documents that exact path.",
    "A known entry point is ppro.Project.getActiveProject().",
    "If you are not sure the method exists, return status blocked. Do not invent a Premiere API."
  ].join("\n"),
  indesign: [
    "Module: const { app } = require(\"indesign\");",
    "Calls are async. Do not run ExtendScript.",
    "If you are not sure the method exists, return status blocked."
  ].join("\n")
};

const FILE_GUIDE = [
  "UXP file access is require(\"uxp\").storage.localFileSystem.",
  "getDataFolder(), getPluginFolder(), and getTemporaryFolder() need no user prompt.",
  "Any other path needs getFileForOpening or getFolderForOpening, then createPersistentToken if you must reopen it later.",
  "The API is async and does not return { err, data }.",
  "An absolute path cannot be opened silently."
].join("\n");

function isEligible(item, scope) {
  const allowEval = !scope || scope.evalScript !== false;
  const allowFs = !scope || scope.fs !== false;
  if (item.kind === "evalScript" && !allowEval) return false;
  if (item.kind === "fs" && !allowFs) return false;
  return ELIGIBLE_KINDS.has(item.kind) && item.file && !item.dynamic && (item.status === "yellow" || item.status === "red");
}

function guideFor(host) {
  return HOST_GUIDES[host.dom] || HOST_GUIDES[host.app] || [
    "This host has no stable public UXP DOM in this tool.",
    "Return status blocked unless the edit only replaces a CEP utility with require(\"uxp\").storage or require(\"uxp\").shell.",
    "Do not invent a host API."
  ].join("\n");
}

module.exports = { isEligible, guideFor, FILE_GUIDE, ELIGIBLE_KINDS };
