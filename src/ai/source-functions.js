const fs = require("fs");
const path = require("path");
const units = require("./units");

const SKIP_FILE = /(^|\/)(json2|samples)\.[tj]sx?$/i;
const SKIP_DIR = new Set(["node_modules", "lib", ".git"]);
const MAX_FUNCTION = 14000;

function skipString(text, index) {
  const quote = text[index];
  let i = index + 1;
  while (i < text.length) {
    if (text[i] === "\\") {
      i += 2;
      continue;
    }
    if (quote === "`" && text[i] === "$" && text[i + 1] === "{") {
      i += 2;
      let depth = 1;
      while (i < text.length && depth > 0) {
        if (text[i] === "\"" || text[i] === "'" || text[i] === "`") {
          i = skipString(text, i);
          continue;
        }
        if (text[i] === "{") depth += 1;
        else if (text[i] === "}") depth -= 1;
        i += 1;
      }
      continue;
    }
    if (text[i] === quote) return i + 1;
    i += 1;
  }
  return i;
}

function skipComment(text, index) {
  if (text[index] !== "/") return index;
  if (text[index + 1] === "/") {
    const next = text.indexOf("\n", index);
    return next < 0 ? text.length : next + 1;
  }
  if (text[index + 1] === "*") {
    const next = text.indexOf("*/", index + 2);
    return next < 0 ? text.length : next + 2;
  }
  return index;
}

function matchBrace(text, open) {
  let depth = 1;
  let i = open + 1;
  while (i < text.length && depth > 0) {
    if (text[i] === "\"" || text[i] === "'" || text[i] === "`") {
      i = skipString(text, i);
      continue;
    }
    const comment = skipComment(text, i);
    if (comment !== i) {
      i = comment;
      continue;
    }
    if (text[i] === "{") depth += 1;
    else if (text[i] === "}") depth -= 1;
    i += 1;
  }
  return depth === 0 ? i : -1;
}

function findFunctionEnd(text, from, isFunctionKeyword) {
  let i = from;
  let paren = 0;
  let bracket = 0;
  let brace = 0;
  let arrow = false;
  while (i < text.length) {
    if (text[i] === "\"" || text[i] === "'" || text[i] === "`") {
      i = skipString(text, i);
      continue;
    }
    const comment = skipComment(text, i);
    if (comment !== i) {
      i = comment;
      continue;
    }
    const c = text[i];
    if (c === "(") paren += 1;
    else if (c === ")") paren = Math.max(0, paren - 1);
    else if (c === "[") bracket += 1;
    else if (c === "]") bracket = Math.max(0, bracket - 1);
    else if (c === "{") {
      if (paren <= 0 && bracket <= 0 && brace === 0 && (arrow || isFunctionKeyword)) return matchBrace(text, i);
      brace += 1;
    } else if (c === "}") {
      brace -= 1;
    } else if (c === "=" && text[i + 1] === ">" && paren <= 0 && bracket <= 0 && brace <= 0) {
      arrow = true;
      i += 2;
      while (text[i] === " " || text[i] === "\t" || text[i] === "\n" || text[i] === "\r") i += 1;
      if (text[i] === "{") return matchBrace(text, i);
      let depthParen = 0;
      let depthBrace = 0;
      while (i < text.length) {
        if (text[i] === "\"" || text[i] === "'" || text[i] === "`") {
          i = skipString(text, i);
          continue;
        }
        if (text[i] === "(") depthParen += 1;
        else if (text[i] === ")") depthParen -= 1;
        else if (text[i] === "{") depthBrace += 1;
        else if (text[i] === "}") depthBrace -= 1;
        else if (text[i] === ";" && depthParen <= 0 && depthBrace <= 0) return i + 1;
        else if (text[i] === "\n" && depthParen <= 0 && depthBrace <= 0) return i;
        i += 1;
      }
      return text.length;
    } else if (c === ";" && paren <= 0 && bracket <= 0 && brace <= 0 && !isFunctionKeyword) {
      return -1;
    }
    i += 1;
  }
  return -1;
}

function lineAt(text, offset) {
  return units.lineAt(text, offset);
}

function extractFunctions(text) {
  const found = [];
  const pattern = /^(?:export\s+)?(?:async\s+)?function\s+([A-Za-z_$][\w$]*)|^(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s+)?(?:function\b|\()/gm;
  let match;
  while ((match = pattern.exec(text))) {
    const name = match[1] || match[2];
    const keyword = Boolean(match[1]) || /\bfunction\b/.test(match[0]);
    const open = text.indexOf("(", match.index);
    const end = open < 0 ? -1 : findFunctionEnd(text, open, keyword);
    if (end < 0 || end <= match.index) continue;
    const code = text.slice(match.index, end);
    if (!code.includes("{") && !code.includes("=>")) continue;
    found.push({
      name,
      code,
      start: match.index,
      end,
      startLine: lineAt(text, match.index),
      endLine: lineAt(text, end),
      isAsync: /^\s*(?:export\s+)?async\b/.test(code) || /=\s*async\b/.test(code)
    });
    if (match.index + match[0].length < end) pattern.lastIndex = end;
  }
  return found;
}

// ExtendScript object shapes that do not mention app.project or qe.
// These are host APIs, so the function is ported instead of being copied through.
const DOM_MARKERS = /\.(?:videoTracks|audioTracks|numTracks|numSequences|numItems|nodeId|treePath|projectItem|components)\b|\.children\s*(?:\.|\[)|\b(?:createBin|deleteBin|moveBin|getMediaPath|getItemAt|getSettings|setInPoint|setOutPoint|overwriteClip|insertClip|getPlayerPosition|getKeys|addKey|setValueAtKey|setTimeVarying|setValue)\s*\(|\b(?:artLayers|layerSets|activeLayer|findMenuCommandId)\b|\.(?:inPoint|outPoint)\b/;

function classify(fn) {
  const qe = /\bqe\b|\benableQE\s*\(/.test(fn.code);
  const template = /importFiles|importSequences|importAdj|\.prproj\b|templatePath|templateCovers/.test(fn.code);
  const withoutQe = fn.code.replace(/\benableQE\s*\(/g, "(").replace(/\bqe\b/g, "dom");
  const otherHost = units.HOST_MARKERS.test(withoutQe) || units.CEP_MARKERS.test(withoutQe) || DOM_MARKERS.test(withoutQe) || template;
  if (qe && otherHost) return "template";
  if (qe) return "qe";
  if (units.HOST_MARKERS.test(fn.code) || units.CEP_MARKERS.test(fn.code) || DOM_MARKERS.test(fn.code)) return "port";
  return "keep";
}

function propagate(functions) {
  const heavy = new Set(functions.filter((fn) => fn.kind !== "keep").map((fn) => fn.name));
  let changed = true;
  while (changed) {
    changed = false;
    for (const fn of functions) {
      if (fn.kind !== "keep") continue;
      for (const name of heavy) {
        if (new RegExp("(?:^|[^\\w$])" + name + "\\s*\\(").test(fn.code)) {
          fn.kind = "port";
          heavy.add(fn.name);
          changed = true;
          break;
        }
      }
    }
  }
}

function skipSpace(text, index) {
  let i = index;
  while (i < text.length) {
    const comment = skipComment(text, i);
    if (comment !== i) {
      i = comment;
      continue;
    }
    if (text[i] === " " || text[i] === "\t" || text[i] === "\n" || text[i] === "\r") {
      i += 1;
      continue;
    }
    break;
  }
  return i;
}

function skipTsType(text, index, mode) {
  let i = index;
  let angle = 0;
  let paren = 0;
  let bracket = 0;
  let brace = 0;
  let last = "";
  while (i < text.length) {
    if (text[i] === "\"" || text[i] === "'" || text[i] === "`") {
      i = skipString(text, i);
      last = "term";
      continue;
    }
    const comment = skipComment(text, i);
    if (comment !== i) {
      i = comment;
      continue;
    }
    const c = text[i];
    const flat = angle === 0 && paren === 0 && bracket === 0 && brace === 0;
    if (c === "<") {
      angle += 1;
      last = "term";
      i += 1;
      continue;
    }
    if (c === ">") {
      angle = Math.max(0, angle - 1);
      last = "term";
      i += 1;
      continue;
    }
    if (c === "(") {
      paren += 1;
      last = "term";
      i += 1;
      continue;
    }
    if (c === ")") {
      if (paren === 0 && flat) return i;
      paren = Math.max(0, paren - 1);
      last = "term";
      i += 1;
      continue;
    }
    if (c === "[") {
      bracket += 1;
      last = "term";
      i += 1;
      continue;
    }
    if (c === "]") {
      bracket = Math.max(0, bracket - 1);
      last = "term";
      i += 1;
      continue;
    }
    if (c === "{") {
      if (flat && last === "term") return i;
      brace += 1;
      last = "term";
      i += 1;
      continue;
    }
    if (c === "}") {
      if (brace === 0) return i;
      brace -= 1;
      last = "term";
      i += 1;
      continue;
    }
    if (flat && c === "=" && text[i + 1] === ">") {
      if (mode === "return" && last === "term") return i;
      i += 2;
      last = "op";
      continue;
    }
    if (flat && (c === "," || c === ";" || (c === "=" && text[i + 1] !== ">"))) return i;
    if (flat && (c === "|" || c === "&" || c === "?" || c === ":")) last = "op";
    else if (!/\s/.test(c)) last = "term";
    i += 1;
  }
  return i;
}

function splitTop(text, separator) {
  const parts = [];
  let start = 0;
  let angle = 0;
  let paren = 0;
  let bracket = 0;
  let brace = 0;
  for (let i = 0; i < text.length; i += 1) {
    if (text[i] === "\"" || text[i] === "'" || text[i] === "`") {
      i = skipString(text, i) - 1;
      continue;
    }
    const comment = skipComment(text, i);
    if (comment !== i) {
      i = comment - 1;
      continue;
    }
    const c = text[i];
    if (c === "<") angle += 1;
    else if (c === ">") angle = Math.max(0, angle - 1);
    else if (c === "(") paren += 1;
    else if (c === ")") paren = Math.max(0, paren - 1);
    else if (c === "[") bracket += 1;
    else if (c === "]") bracket = Math.max(0, bracket - 1);
    else if (c === "{") brace += 1;
    else if (c === "}") brace = Math.max(0, brace - 1);
    else if (c === separator && angle === 0 && paren === 0 && bracket === 0 && brace === 0) {
      parts.push(text.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(text.slice(start));
  return parts;
}

function matchDelim(text, open, openChar, closeChar) {
  let depth = 1;
  let i = open + 1;
  while (i < text.length && depth > 0) {
    if (text[i] === "\"" || text[i] === "'" || text[i] === "`") {
      i = skipString(text, i);
      continue;
    }
    const comment = skipComment(text, i);
    if (comment !== i) {
      i = comment;
      continue;
    }
    if (text[i] === openChar) depth += 1;
    else if (text[i] === closeChar) depth -= 1;
    i += 1;
  }
  return depth === 0 ? i - 1 : -1;
}

function cleanParam(part) {
  let i = skipSpace(part, 0);
  if (i >= part.length) return "";
  let pattern = "";
  if (part[i] === "." && part[i + 1] === "." && part[i + 2] === ".") {
    pattern += "...";
    i = skipSpace(part, i + 3);
  }
  if (pattern === "" && part.startsWith("this", i) && !/[\w$]/.test(part[i + 4] || "")) return null;
  if (part[i] === "{" || part[i] === "[") {
    const close = matchDelim(part, i, part[i], part[i] === "{" ? "}" : "]");
    if (close < 0) return part.trim();
    pattern += part.slice(i, close + 1);
    i = close + 1;
  } else {
    const name = part.slice(i).match(/^[A-Za-z_$][\w$]*/);
    if (!name) return part.trim();
    pattern += name[0];
    i += name[0].length;
  }
  i = skipSpace(part, i);
  if (part[i] === "?") i = skipSpace(part, i + 1);
  if (part[i] === ":") i = skipTsType(part, skipSpace(part, i + 1), "param");
  const rest = part.slice(i).trim();
  return (pattern + (rest ? " " + rest : "")).replace(/\s+/g, " ").trim();
}

function stripParamList(params) {
  const cleaned = [];
  for (const part of splitTop(params, ",")) {
    const item = cleanParam(part);
    if (item) cleaned.push(item);
  }
  return cleaned.join(", ");
}

function stripBody(code) {
  let out = "";
  for (let i = 0; i < code.length; i += 1) {
    if (code[i] === "\"" || code[i] === "'" || code[i] === "`") {
      const next = skipString(code, i);
      out += code.slice(i, next);
      i = next - 1;
      continue;
    }
    const comment = skipComment(code, i);
    if (comment !== i) {
      out += code.slice(i, comment);
      i = comment - 1;
      continue;
    }
    if (code[i] === "(") {
      const close = matchDelim(code, i, "(", ")");
      if (close > 0) {
        const inside = code.slice(i + 1, close);
        let j = skipSpace(code, close + 1);
        const hadReturn = code[j] === ":";
        if (hadReturn) j = skipTsType(code, skipSpace(code, j + 1), "return");
        const after = skipSpace(code, j);
        const arrow = code[after] === "=" && code[after + 1] === ">";
        const header = /(?:function|catch)\s*$/.test(out);
        if (arrow || header) {
          out += "(" + stripParamList(inside) + ")";
          i = (arrow || hadReturn ? after : close + 1) - 1;
          continue;
        }
      }
    }
    if ((code.startsWith(" as ", i) || code.startsWith(" satisfies ", i)) && /[\w$)\]]/.test(out.slice(-1))) {
      const word = code.startsWith(" as ", i) ? 4 : 10;
      i = skipTsType(code, skipSpace(code, i + word), "param") - 1;
      continue;
    }
    if (code[i] === "!" && code[i + 1] !== "=" && /[\w$)\]]/.test(out.slice(-1))) {
      const next = code[i + 1];
      if (!next || next === "." || next === "[" || next === "(" || next === ")" || next === "," || next === ";" || next === "}" || next === "]" || /\s/.test(next)) continue;
    }
    if ((code.startsWith("const ", i) || code.startsWith("let ", i) || code.startsWith("var ", i)) && (i === 0 || /[^\w$]/.test(code[i - 1]))) {
      const keyword = code.startsWith("const ", i) ? "const" : code.startsWith("let ", i) ? "let" : "var";
      let j = skipSpace(code, i + keyword.length);
      const name = code.slice(j).match(/^[A-Za-z_$][\w$]*/);
      if (name) {
        const afterName = skipSpace(code, j + name[0].length);
        if (code[afterName] === ":") {
          const typeEnd = skipTsType(code, skipSpace(code, afterName + 1), "param");
          out += keyword + " " + name[0];
          i = typeEnd - 1;
          continue;
        }
      }
    }
    out += code[i];
  }
  return out;
}

function readExpression(text, index) {
  let i = index;
  let paren = 0;
  let brace = 0;
  let bracket = 0;
  while (i < text.length) {
    if (text[i] === "\"" || text[i] === "'" || text[i] === "`") {
      i = skipString(text, i);
      continue;
    }
    const comment = skipComment(text, i);
    if (comment !== i) {
      i = comment;
      continue;
    }
    const c = text[i];
    if (c === "(") paren += 1;
    else if (c === ")") paren -= 1;
    else if (c === "{") brace += 1;
    else if (c === "}") brace -= 1;
    else if (c === "[") bracket += 1;
    else if (c === "]") bracket -= 1;
    else if ((c === ";" || c === "\n") && paren <= 0 && brace <= 0 && bracket <= 0) {
      return text.slice(index, c === ";" ? i : i).trim();
    }
    i += 1;
  }
  return text.slice(index).trim();
}

function signatureBounds(code) {
  const head = code.match(/^(?:export\s+)?(?:async\s+)?function\s+[A-Za-z_$][\w$]*\s*(?:<[^\n{}]*>\s*)?\(|^(?:export\s+)?(?:const|let|var)\s+[A-Za-z_$][\w$]*(?:\s*:[^=\n]+)?\s*=\s*(?:async\s+)?(?:function\b(?:\s+[A-Za-z_$][\w$]*)?\s*(?:<[^\n{}]*>\s*)?\(|(?:<[^\n{}]*>\s*)?\()/);
  if (!head) return null;
  const open = head.index + head[0].lastIndexOf("(");
  const close = matchDelim(code, open, "(", ")");
  if (close < 0) return null;
  const params = code.slice(open + 1, close);
  let i = skipSpace(code, close + 1);
  if (code[i] === ":") i = skipTsType(code, skipSpace(code, i + 1), "return");
  i = skipSpace(code, i);
  if (code[i] === "=" && code[i + 1] === ">") {
    i = skipSpace(code, i + 2);
    if (code[i] === "{") {
      const end = matchBrace(code, i);
      if (end < 0) return null;
      return { params, body: code.slice(i, end) };
    }
    const expr = readExpression(code, i);
    if (!expr) return null;
    return { params, body: "{ return " + expr + "; }" };
  }
  if (code[i] !== "{") return null;
  const end = matchBrace(code, i);
  if (end < 0) return null;
  return { params, body: code.slice(i, end) };
}

function stripFunction(fn) {
  const bounds = signatureBounds(fn.code);
  if (!bounds) return null;
  const params = stripParamList(bounds.params);
  const body = stripBody(bounds.body);
  const text = (fn.isAsync ? "async " : "") + "function " + fn.name + "(" + params + ") " + body;
  try {
    units.parseAs(text, "script");
    return text;
  } catch (error) {
    return null;
  }
}

function stub(name, reason) {
  return "async function " + name + "() {\n  throw new Error(" + JSON.stringify("cep2uxp: " + reason) + ");\n}";
}

function walkSources(dir, files) {
  if (!fs.existsSync(dir)) return files;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP_DIR.has(entry.name.toLowerCase())) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walkSources(full, files);
    else if (/\.tsx?$/i.test(entry.name) && !entry.name.endsWith(".d.ts") && !SKIP_FILE.test(full.replace(/\\/g, "/"))) {
      files.push(full);
    }
  }
  return files;
}

function listHostSources(root) {
  if (!root) return [];
  const dir = path.join(root, "src", "jsx");
  if (!fs.existsSync(dir)) return [];
  return walkSources(dir, []).sort();
}

function prepareSourceFile(absolute, relative, namespace) {
  const original = fs.readFileSync(absolute, "utf8");
  const functions = extractFunctions(original).map((fn) => ({ ...fn, kind: classify(fn) }));
  for (const fn of functions) {
    if (fn.kind === "keep" && !stripFunction(fn)) fn.kind = "types";
  }
  propagate(functions);
  for (const fn of functions) {
    if (fn.code.length > MAX_FUNCTION && fn.kind !== "qe") fn.kind = "oversize";
  }
  return {
    rel: relative,
    role: "host",
    full: absolute,
    original,
    fromSource: true,
    namespace,
    functions,
    text: original,
    chunks: functions.filter((fn) => fn.kind === "port" || fn.kind === "template" || fn.kind === "types").map((fn) => ({
      start: fn.start,
      end: fn.end,
      code: fn.code,
      startLine: fn.startLine,
      endLine: fn.endLine,
      context: { insideFunction: true, async: true, generator: false },
      functionName: fn.name,
      portKind: fn.kind
    })),
    error: "",
    minified: false,
    asyncNames: functions.map((fn) => fn.name),
    sourceType: "script"
  };
}

function isGeneratedBundle(rel, text) {
  if (units.looksMinified(text)) return true;
  if (text.length > 80000 && /\.(cjs|js|mjs)$/i.test(rel)) return true;
  return false;
}

function registerBlock(namespace, names) {
  const id = namespace || "cep2uxp";
  const lines = [
    "var __cep2uxpHost = typeof $ !== \"undefined\" ? $ : globalThis;",
    "var __cep2uxpNs = __cep2uxpHost[" + JSON.stringify(id) + "] || (__cep2uxpHost[" + JSON.stringify(id) + "] = {});"
  ];
  for (const name of names) {
    lines.push("if (typeof " + name + " === \"function\") __cep2uxpNs[" + JSON.stringify(name) + "] = " + name + ";");
  }
  return lines.join("\n");
}

function assembleSource(file, pieces) {
  const names = file.functions.map((fn) => fn.name);
  const body = pieces.filter(Boolean).join("\n\n");
  return "/* Generated by cep2uxp from " + file.rel + ". Each function was ported on its own. */\n" +
    body + "\n\n" + registerBlock(file.namespace, names) + "\n";
}

module.exports = {
  extractFunctions,
  classify,
  stripFunction,
  stub,
  listHostSources,
  prepareSourceFile,
  isGeneratedBundle,
  assembleSource,
  MAX_FUNCTION
};
