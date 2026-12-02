function calledName(literal) {
  const match = /^([A-Za-z_$][\w$]*)\s*\(/.exec(String(literal || "").trim());
  return match ? match[1] : "";
}

function photoshopHint(fn) {
  const lines = [
    "This function is ExtendScript and does not run in UXP. Remove evalScript and call the function from the panel script.",
    "Photoshop DOM calls are asynchronous. Changes to the document belong inside executeAsModal.",
    "",
    "const { app, core } = require(\"photoshop\");",
    "const name = await core.executeAsModal(async () => {",
    "  const doc = app.activeDocument;",
    "  return doc ? doc.name : \"\";",
    "}, { commandName: \"" + fn.name + "\" });"
  ];
  if (/executeAction\s*\(/.test(fn.source)) {
    lines.push("", "executeAction has no direct equivalent. Rewrite the descriptors with batchPlay.");
  }
  lines.push("", "Previous function body:", fn.source);
  return lines.join("\n");
}

function suggestEval(literal, functions, host) {
  const name = calledName(literal);
  const fn = functions.find((item) => item.name === name);
  if (!fn) {
    if (host.dom === "photoshop" && /app\.activeDocument|app\.documents/.test(literal || "")) {
      return photoshopHint({ name: "migratedCall", source: literal });
    }
    return "";
  }

  if (host.dom === "photoshop" && /\bapp\b/.test(fn.source)) return photoshopHint(fn);

  if (!/\bapp\b/.test(fn.source)) {
    return [
      "This function does not touch the host DOM. Move it into the panel script and delete the evalScript call.",
      "",
      fn.source
    ].join("\n");
  }

  return [
    "This function depends on host objects. Rewrite it against the " + host.label + " UXP DOM.",
    "Until that host publishes its API, rewrite this part by hand.",
    "",
    fn.source
  ].join("\n");
}

module.exports = { suggestEval };
