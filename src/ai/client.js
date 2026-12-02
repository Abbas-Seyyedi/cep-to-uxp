const SYSTEM = [
  "You rewrite one CEP call into UXP. Return one JSON object and no other text.",
  "Schema:",
  "{",
  "  \"status\": \"patched\" or \"blocked\",",
  "  \"confidence\": \"high\" or \"medium\" or \"low\",",
  "  \"summary\": \"one sentence\",",
  "  \"edits\": [ { \"file\": \"relative/path.js\", \"search\": \"exact existing source\", \"replace\": \"new source\" } ]",
  "}",
  "status patched requires one or more edits. search must occur exactly once in that file and must be copied from the source, not from line-number prefixes.",
  "Do not edit any file that is not listed in editableFiles.",
  "Do not use evalScript, CSInterface, window.cep, ExtendScript, JSX loading, require(\"fs\"), or child_process.",
  "Do not invent a host API. If you are not sure the method exists, return status blocked and edits [].",
  "Photoshop document changes belong inside executeAsModal.",
  "UXP file access uses require(\"uxp\").storage.localFileSystem and is asynchronous."
].join("\n");

function parseAiResult(content) {
  let text = String(content || "").trim();
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  if (fenced) text = fenced[1].trim();
  const parsed = JSON.parse(text);
  if (parsed.status !== "patched" && parsed.status !== "blocked") {
    throw new Error("AI status must be patched or blocked.");
  }
  if (!Array.isArray(parsed.edits)) parsed.edits = [];
  if (parsed.status === "patched" && parsed.edits.length === 0) {
    throw new Error("AI marked the item patched but returned no edits.");
  }
  return {
    status: parsed.status,
    confidence: parsed.confidence || "medium",
    summary: String(parsed.summary || ""),
    edits: parsed.edits
  };
}

function isAnthropic(baseUrl) {
  return /api\.anthropic\.com/i.test(String(baseUrl || ""));
}

function chatEndpoint(baseUrl) {
  const root = String(baseUrl || "https://api.openai.com/v1").replace(/\/+$/, "");
  return root.endsWith("/chat/completions") ? root : root + "/chat/completions";
}

function anthropicEndpoint(baseUrl) {
  const root = String(baseUrl || "https://api.anthropic.com").replace(/\/+$/, "");
  if (root.endsWith("/messages")) return root;
  if (root.endsWith("/v1")) return root + "/messages";
  return root + "/v1/messages";
}

function anthropicMessages(messages) {
  const system = messages.filter((message) => message.role === "system").map((message) => message.content).join("\n\n");
  const chat = messages.filter((message) => message.role !== "system").map((message) => ({
    role: message.role === "assistant" ? "assistant" : "user",
    content: String(message.content || "")
  }));
  return {
    system,
    messages: chat.length ? chat : [{ role: "user", content: "Reply with JSON." }]
  };
}

function messageText(payload) {
  if (payload && Array.isArray(payload.content)) {
    const text = payload.content
      .filter((block) => block && block.type === "text" && block.text)
      .map((block) => block.text)
      .join("\n")
      .trim();
    if (text) return text;
  }
  const openai = payload && payload.choices && payload.choices[0] && payload.choices[0].message && payload.choices[0].message.content;
  return openai || "";
}

function chatWarning(baseUrl) {
  if (/deapi\.ai/i.test(String(baseUrl || ""))) {
    return "deAPI does not serve language models. It can generate images, audio, and video, but /chat/completions is out of scope. Use a chat API such as OpenAI, OpenRouter, Groq, Together, or a local model.";
  }
  return "";
}

function systemPrompt(extraInstructions) {
  const extra = String(extraInstructions || "").trim().slice(0, 2000);
  if (!extra) return SYSTEM;
  return SYSTEM + "\n\nExtra instructions from the user. Follow them unless they conflict with the JSON schema or the ban on invented APIs:\n" + extra;
}

function wait(ms, signal) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    if (signal) {
      signal.addEventListener("abort", () => {
        clearTimeout(timer);
        reject(new Error("Cancelled."));
      }, { once: true });
    }
  });
}

async function chat(options, messages, timeoutMs) {
  const fetchImpl = options.fetchImpl || fetch;
  const anthropic = isAnthropic(options.baseUrl);
  const url = anthropic ? anthropicEndpoint(options.baseUrl) : chatEndpoint(options.baseUrl);
  let jsonMode = !anthropic && options.json !== false;

  async function send() {
    let body;
    let headers;
    if (anthropic) {
      const converted = anthropicMessages(messages);
      body = {
        model: options.model,
        max_tokens: options.maxTokens || 32000,
        messages: converted.messages
      };
      if (converted.system) body.system = converted.system;
      headers = {
        "Content-Type": "application/json",
        "x-api-key": options.apiKey,
        "anthropic-version": "2023-06-01"
      };
    } else {
      body = {
        model: options.model,
        messages
      };
      if (jsonMode) body.response_format = { type: "json_object" };
      headers = {
        "Content-Type": "application/json",
        Authorization: "Bearer " + options.apiKey
      };
    }
    const timeout = AbortSignal.timeout(timeoutMs);
    const response = await fetchImpl(url, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
      signal: options.signal ? AbortSignal.any([options.signal, timeout]) : timeout
    });
    const raw = await response.text();
    if (!response.ok) {
      const error = new Error("AI request failed (" + response.status + "): " + raw.slice(0, 500));
      error.status = response.status;
      error.body = raw.slice(0, 500);
      throw error;
    }
    let payload;
    try {
      payload = JSON.parse(raw);
    } catch (error) {
      throw new Error("The server did not return a chat completion.");
    }
    const content = messageText(payload);
    if (!content) throw new Error("AI response had no message.");
    return content;
  }

  for (let attempt = 0; ; attempt += 1) {
    try {
      return await send();
    } catch (error) {
      if (options.signal && options.signal.aborted) throw new Error("Cancelled.");
      if (jsonMode && error.status === 400 && /response_format|json_object/i.test(error.body || "")) {
        jsonMode = false;
        continue;
      }
      const retryable = error.status === 429 || (error.status >= 500 && error.status < 600) || error.name === "TimeoutError";
      if (!retryable || attempt >= 2) throw error;
      await wait(3000 * (attempt + 1), options.signal);
    }
  }
}

async function complete(options) {
  const messages = [
    { role: "system", content: systemPrompt(options.extraInstructions) },
    { role: "user", content: "Return JSON for this migration task:\n" + JSON.stringify(options.task) }
  ];
  return parseAiResult(await chat(options, messages, 120000));
}

const REWRITE_SYSTEM = [
  "You port one section of an Adobe CEP extension to a UXP plugin. Return one JSON object and no other text.",
  "Schema:",
  "{",
  "  \"status\": \"rewritten\" or \"unchanged\" or \"blocked\",",
  "  \"confidence\": \"high\" or \"medium\" or \"low\",",
  "  \"summary\": \"one or two sentences\",",
  "  \"code\": \"the full replacement for the section\",",
  "  \"usedApis\": [\"every host or UXP method you call, for example ppro.Project.getActiveProject\"]",
  "}",
  "Rules:",
  "- code replaces the whole section, from its first character to its last. It must be complete statements that fit where the section was. Keep every declared name, export, and assignment so the rest of the file still works.",
  "- Keep the original behavior, names, comments that matter, and style. Do not add features. Do not wrap the section in a new function.",
  "- Rewrite every CEP, Node, and ExtendScript call in the section. Leave plain logic untouched.",
  "- Only use host methods listed in hostReference or the cep2uxp runtime in runtimeReference. Never invent a method. If a feature has no UXP equivalent, keep the surrounding logic and throw new Error(\"cep2uxp: <feature> is not available in UXP\") at that point, and mention it in summary.",
  "- await is only legal inside async functions. The task tells you whether the section itself is inside an async function. Functions in asyncFunctions are already async: await their calls when you are inside an async function, otherwise use .then().",
  "- You may add the async keyword to a function that is fully inside the section when it needs await.",
  "- Return status unchanged with code equal to the original when nothing needs to change, and status blocked with code equal to the original when you cannot port it safely.",
  "- Never output evalScript, CSInterface, window.cep, __adobe_cep__, $.evalFile, qe., app.project, #include, or JSX loading.",
  "Before you rewrite, the task may include a preflight. Obey it:",
  "- A folder with cep.config and TypeScript is the development source. The built CEP is the folder that contains CSXS/manifest.xml, often dist/cep. A ZXP is that built folder zipped and signed. Port the built behavior.",
  "- React and other browser UI stay in the WebView. From there, call the host only with cep2uxp.call. Do not require the host module inside the WebView.",
  "- evalTS and evalES are CSInterface.evalScript helpers. Replace them with cep2uxp.call(functionName, [args]) and keep the function names.",
  "- Premiere UXP has no QE DOM. Do not call qe or app.enableQE. Create items by importing a template that already ships with the extension, then edit the timeline with SequenceEditor inside project.lockedAccess and project.executeTransaction.",
  "- Node, cep.fs, and a CEP license framework do not exist in UXP. Use cep2uxp.fs for files. The panel must open even if the license library is gone.",
  "- The result has to be a plugin the user can Add Plugin and load. Do not leave a startup path that still needs CEP."
].join("\n");

function extractJsonObject(text) {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try {
    return JSON.parse(text.slice(start, end + 1));
  } catch (error) {
    return null;
  }
}

function parseRewriteResult(content, original) {
  const text = String(content || "").trim();
  let parsed = null;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/);
    if (fenced) {
      try { parsed = JSON.parse(fenced[1].trim()); } catch (inner) { parsed = null; }
    }
    if (!parsed) parsed = extractJsonObject(text);
  }
  if (!parsed || typeof parsed !== "object") throw new Error("AI did not return JSON.");
  const status = ["rewritten", "unchanged", "blocked"].includes(parsed.status) ? parsed.status : "";
  if (!status) throw new Error("AI status must be rewritten, unchanged, or blocked.");
  let code = typeof parsed.code === "string" ? parsed.code : "";
  const fencedCode = code.match(/^\s*```[a-z]*\s*\n([\s\S]*?)\n?```\s*$/i);
  if (fencedCode) code = fencedCode[1];
  if (status === "rewritten" && !code.trim()) throw new Error("AI marked the section rewritten but returned no code.");
  return {
    status,
    confidence: ["high", "medium", "low"].includes(parsed.confidence) ? parsed.confidence : "medium",
    summary: String(parsed.summary || "").slice(0, 600),
    code: status === "rewritten" ? code : original,
    usedApis: Array.isArray(parsed.usedApis) ? parsed.usedApis.map(String).slice(0, 80) : []
  };
}

async function completeRewrite(options) {
  let system = REWRITE_SYSTEM;
  const extra = String(options.extraInstructions || "").trim().slice(0, 2000);
  if (extra) system += "\n\nExtra instructions from the user. Follow them unless they conflict with the JSON schema or the ban on invented APIs:\n" + extra;
  const messages = [
    { role: "system", content: system },
    { role: "user", content: "Port this section. Task:\n" + JSON.stringify(options.task) }
  ];
  if (options.previous) {
    messages.push({ role: "assistant", content: JSON.stringify(options.previous.result) });
    messages.push({ role: "user", content: "That code was rejected: " + options.previous.error + "\nFix it and return the full JSON again." });
  }
  return parseRewriteResult(await chat(options, messages, 240000), options.task.section.code);
}

async function testConnection(options) {
  const warning = chatWarning(options.baseUrl);
  if (warning) {
    const error = new Error(warning);
    error.local = true;
    throw error;
  }
  const content = await chat({
    ...options,
    json: false,
    maxTokens: isAnthropic(options.baseUrl) ? 1024 : 16
  }, [{ role: "user", content: "Reply with the single word pong." }], 30000);
  if (!content) throw new Error("The server answered, but not with a chat message. This tool needs a language model.");
  return { reply: String(content).trim().slice(0, 80) };
}

module.exports = { complete, completeRewrite, parseAiResult, parseRewriteResult, testConnection, chatWarning, SYSTEM, REWRITE_SYSTEM };
