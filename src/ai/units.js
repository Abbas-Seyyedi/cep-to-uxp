const acorn = require("acorn");

const MAX_CHUNK = 9000;
const MAX_DEPTH = 8;

const HOST_MARKERS = /\bapp\s*\.\s*(project|activeDocument|documents|activeSequence|open|doScript|executeCommand|enableQE|setSDKEventMessage|beginUndoGroup|endUndoGroup|sourceMonitor|encoder|getWorkspaces)\b|\bqe\s*\.|\$\s*\.\s*(writeln|write|evalFile|fileName|sleep|os|global|getenv|level|hiresTimer)\b|\bnew\s+(File|Folder|ActionDescriptor|ActionReference|ActionList|Socket|ExternalObject)\s*\(|\b(File|Folder)\s*\.\s*(temp|desktop|myDocuments|userData|appData|fs|current|encode|decode|selectDialog|openDialog|saveDialog)\b|\b(executeAction|executeActionGet|charIDToTypeID|stringIDToTypeID|BridgeTalk|ProjectItemType|TrackItemType)\b|\bTime\s*\(\s*\)|\bnew\s+Time\s*\(/;

const CEP_MARKERS = /\bevalScript\s*\(|\bwindow\s*\.\s*cep\b|\bcep\s*\.\s*(fs|process|util|encoding)\b|__adobe_cep__|\bCSInterface\b|\bgetSystemPath\s*\(|\bSystemPath\s*\.|\brequire\s*\(\s*["'](fs|os|path|child_process|crypto|http|https|net|util|stream|zlib|events|buffer|url|querystring|readline|worker_threads|fs\/promises|node:[a-z/_]+)["']\s*\)|\bprocess\s*\.\s*(platform|env|cwd|argv|execPath|versions)\b|\b__dirname\b|\b__filename\b|\bcep_node\b|\bVulcanInterface\b|\bcsi\s*\.\s*\w+\s*\(/;

function preprocessHost(text) {
  return text.replace(/^([ \t]*)(#(?:include|includepath|target|targetengine|strict|script)\b[^\r\n]*)/gm, "$1// $2");
}

function parse(text) {
  const base = { ecmaVersion: "latest", allowHashBang: true, allowReturnOutsideFunction: true, allowAwaitOutsideFunction: false, locations: false };
  try {
    return { ast: acorn.parse(text, { ...base, sourceType: "script" }), sourceType: "script" };
  } catch (scriptError) {
    try {
      return { ast: acorn.parse(text, { ...base, sourceType: "module" }), sourceType: "module" };
    } catch (moduleError) {
      const error = new Error(scriptError.message);
      error.pos = scriptError.pos;
      throw error;
    }
  }
}

function parseAs(text, sourceType) {
  return acorn.parse(text, {
    ecmaVersion: "latest",
    allowHashBang: true,
    allowReturnOutsideFunction: true,
    sourceType
  });
}

function isFunction(node) {
  return Boolean(node) && (node.type === "FunctionDeclaration" || node.type === "FunctionExpression" || node.type === "ArrowFunctionExpression");
}

function walk(node, visit, parent) {
  if (!node || typeof node.type !== "string") return;
  visit(node, parent);
  for (const key of Object.keys(node)) {
    if (key === "type" || key === "start" || key === "end") continue;
    const value = node[key];
    if (Array.isArray(value)) {
      for (const child of value) walk(child, visit, node);
    } else if (value && typeof value.type === "string") {
      walk(value, visit, node);
    }
  }
}

function propertyName(key) {
  if (!key) return "";
  if (key.type === "Identifier") return key.name;
  if (key.type === "Literal") return String(key.value);
  return "";
}

function namedFunctions(ast) {
  const list = [];
  walk(ast, (node, parent) => {
    if (!isFunction(node)) return;
    let name = node.id ? node.id.name : "";
    let insertAt = node.start;
    if (parent && parent.type === "VariableDeclarator" && parent.init === node && parent.id.type === "Identifier") {
      name = name || parent.id.name;
    } else if (parent && parent.type === "AssignmentExpression" && parent.right === node) {
      if (!name && parent.left.type === "Identifier") name = parent.left.name;
      if (!name && parent.left.type === "MemberExpression") name = propertyName(parent.left.property);
    } else if (parent && (parent.type === "Property" || parent.type === "MethodDefinition") && parent.value === node) {
      if (parent.kind === "get" || parent.kind === "set" || parent.kind === "constructor") return;
      name = name || propertyName(parent.key);
      if (parent.method || parent.type === "MethodDefinition") insertAt = parent.static ? parent.key.start : parent.start;
    }
    if (!name) return;
    list.push({ name, node, insertAt, method: Boolean(parent && (parent.method || parent.type === "MethodDefinition")) });
  });
  return list;
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function callPattern(names) {
  if (!names.length) return null;
  const sorted = [...names].sort((a, b) => b.length - a.length).map(escapeRegExp);
  return new RegExp("(^|[^\\w$.])(" + sorted.join("|") + ")\\s*\\(|\\.\\s*(" + sorted.join("|") + ")\\s*\\(");
}

function asyncPrepass(text) {
  const { ast, sourceType } = parse(text);
  const functions = namedFunctions(ast).filter((entry) => !entry.node.generator);
  const marked = new Set();
  for (const entry of functions) {
    if (HOST_MARKERS.test(text.slice(entry.node.start, entry.node.end))) marked.add(entry);
  }
  for (let round = 0; round < 50; round += 1) {
    const names = [...new Set([...marked].map((entry) => entry.name))];
    const pattern = callPattern(names);
    if (!pattern) break;
    let added = false;
    for (const entry of functions) {
      if (marked.has(entry)) continue;
      if (pattern.test(text.slice(entry.node.body.start, entry.node.body.end))) {
        marked.add(entry);
        added = true;
      }
    }
    if (!added) break;
  }

  const inserts = [...marked].filter((entry) => !entry.node.async).map((entry) => entry.insertAt);
  const unique = [...new Set(inserts)].sort((a, b) => b - a);
  let output = text;
  for (const at of unique) output = output.slice(0, at) + "async " + output.slice(at);
  try {
    parseAs(output, sourceType);
  } catch (err) {
    return { text, asyncNames: [], sourceType, changed: false };
  }
  const asyncNames = [...new Set([...marked].map((entry) => entry.name))].sort();
  return { text: output, asyncNames, sourceType, changed: unique.length > 0 };
}

function innerBody(node) {
  if (!node) return null;
  switch (node.type) {
    case "FunctionDeclaration":
    case "FunctionExpression":
    case "ArrowFunctionExpression":
      return node.body && node.body.type === "BlockStatement" ? { body: node.body.body, fn: node } : null;
    case "ExpressionStatement":
      return innerBody(node.expression);
    case "UnaryExpression":
    case "AwaitExpression":
      return innerBody(node.argument);
    case "ReturnStatement":
      return innerBody(node.argument);
    case "AssignmentExpression":
      return innerBody(node.right);
    case "VariableDeclaration":
      return node.declarations.length === 1 ? innerBody(node.declarations[0].init) : largest(node.declarations.map((item) => item.init));
    case "SequenceExpression":
      return largest(node.expressions);
    case "CallExpression":
    case "NewExpression": {
      const callee = node.callee && node.callee.type === "MemberExpression" ? node.callee.object : node.callee;
      if (isFunction(callee)) return innerBody(callee);
      return largest(node.arguments.filter(isFunction));
    }
    case "ExportNamedDeclaration":
    case "ExportDefaultDeclaration":
      return innerBody(node.declaration);
    case "BlockStatement":
      return { body: node.body, fn: null };
    case "TryStatement":
      return innerBody(node.block);
    case "IfStatement":
      return node.consequent && node.consequent.type === "BlockStatement" && !node.alternate ? innerBody(node.consequent) : null;
    default:
      return null;
  }
}

function largest(nodes) {
  const sorted = nodes.filter(Boolean).sort((a, b) => (b.end - b.start) - (a.end - a.start));
  for (const node of sorted) {
    const inner = innerBody(node);
    if (inner) return inner;
  }
  return null;
}

function plan(nodes, depth, context, max) {
  const chunks = [];
  let current = [];
  let currentSize = 0;

  function flush() {
    if (!current.length) return;
    chunks.push({ start: current[0].start, end: current[current.length - 1].end, context });
    current = [];
    currentSize = 0;
  }

  for (const node of nodes) {
    const size = node.end - node.start;
    if (size > max) {
      flush();
      const inner = depth < MAX_DEPTH ? innerBody(node) : null;
      if (inner && inner.body.length) {
        const fn = inner.fn;
        const nextContext = fn ? { async: Boolean(fn.async), generator: Boolean(fn.generator), insideFunction: true } : context;
        chunks.push(...plan(inner.body, depth + 1, nextContext, max));
      } else {
        chunks.push({ start: node.start, end: node.end, context, oversize: true });
      }
      continue;
    }
    if (currentSize + size > max) flush();
    current.push(node);
    currentSize += size;
  }
  flush();
  return chunks;
}

function lineAt(text, offset) {
  let line = 1;
  for (let i = 0; i < offset && i < text.length; i += 1) {
    if (text.charCodeAt(i) === 10) line += 1;
  }
  return line;
}

function looksMinified(text) {
  if (text.length < 20000) return false;
  const lines = text.split("\n");
  const longLines = lines.filter((line) => line.length > 1000).length;
  return longLines > 0 && text.length / lines.length > 250;
}

function chunkFile(text, options = {}) {
  const max = options.max || MAX_CHUNK;
  const role = options.role || "ui";
  const extraNames = options.callNames || [];
  const { ast, sourceType } = parse(text);
  const pattern = callPattern(extraNames);
  const topContext = { async: sourceType === "module", generator: false, insideFunction: false };
  const all = plan(ast.body, 0, topContext, max);
  const chunks = [];
  for (const chunk of all) {
    const code = text.slice(chunk.start, chunk.end);
    const needsWork = CEP_MARKERS.test(code) || (role === "host" && HOST_MARKERS.test(code)) || Boolean(pattern && pattern.test(code));
    if (!needsWork) continue;
    chunks.push({
      ...chunk,
      code,
      startLine: lineAt(text, chunk.start),
      endLine: lineAt(text, chunk.end)
    });
  }
  return { chunks, sourceType, minified: looksMinified(text) };
}

module.exports = {
  HOST_MARKERS,
  CEP_MARKERS,
  MAX_CHUNK,
  preprocessHost,
  parse,
  parseAs,
  asyncPrepass,
  chunkFile,
  looksMinified,
  lineAt
};
