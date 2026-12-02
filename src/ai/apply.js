const fs = require("fs");
const path = require("path");

function countOccurrences(text, search) {
  let count = 0;
  let from = 0;
  while (from <= text.length) {
    const index = text.indexOf(search, from);
    if (index === -1) return count;
    count += 1;
    from = index + search.length;
  }
  return count;
}

function insideProject(root, relativeFile) {
  const resolved = path.resolve(root, relativeFile);
  const relative = path.relative(root, resolved);
  if (!relative || relative.startsWith("..") || path.isAbsolute(relative)) {
    throw new Error("Edit path is outside the project: " + relativeFile);
  }
  return resolved;
}

function applyEdits(root, edits, editableFiles) {
  const allowed = new Set((editableFiles || []).map((file) => file.replace(/\\/g, "/")));
  if (!Array.isArray(edits) || !edits.length) {
    throw new Error("The AI result did not include an edit.");
  }
  for (const edit of edits) {
    const relativeFile = String(edit.file || "").replace(/\\/g, "/");
    if (!allowed.has(relativeFile)) throw new Error("Edit is not allowed in " + relativeFile);
    if (/(^|\/)(manifest\.json|cep-compat\.js|bootstrap\.js|migration-report\.html)$/i.test(relativeFile)) {
      throw new Error("Edit is not allowed in " + relativeFile);
    }
    if (typeof edit.search !== "string" || !edit.search) throw new Error("Edit is missing the exact search text.");
    if (typeof edit.replace !== "string") throw new Error("Edit is missing replacement text.");
    const full = insideProject(root, relativeFile);
    const text = fs.readFileSync(full, "utf8");
    const found = countOccurrences(text, edit.search);
    if (found !== 1) throw new Error("Search text matched " + found + " times in " + relativeFile);
    fs.writeFileSync(full, text.replace(edit.search, edit.replace), "utf8");
  }
}

module.exports = { applyEdits };
