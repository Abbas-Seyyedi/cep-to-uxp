const fs = require("fs");
const path = require("path");

const PROVIDERS = {
  openai: {
    baseUrl: "https://api.openai.com/v1",
    model: "gpt-5.6-sol"
  },
  claude: {
    baseUrl: "https://api.anthropic.com",
    model: "claude-sonnet-5-5"
  }
};

const DEFAULTS = {
  apiKey: "",
  provider: "openai",
  mode: "full",
  maxSections: 300,
  allowEvalScript: true,
  allowFs: true,
  extraInstructions: ""
};

function settingsFile(userData) {
  return path.join(userData, "settings.json");
}

function cleanMode(value) {
  return value === "calls" ? "calls" : "full";
}

function cleanLimit(value) {
  const number = Math.round(Number(value));
  if (!Number.isFinite(number) || number < 1) return DEFAULTS.maxSections;
  return Math.min(number, 2000);
}

function cleanProvider(value, baseUrl) {
  if (value === "claude" || value === "openai") return value;
  if (/api\.anthropic\.com|api\.piapi\.ai/i.test(String(baseUrl || ""))) return "claude";
  return DEFAULTS.provider;
}

function withEndpoint(settings) {
  const provider = cleanProvider(settings.provider, settings.baseUrl);
  const endpoint = PROVIDERS[provider];
  return {
    apiKey: settings.apiKey,
    provider,
    baseUrl: endpoint.baseUrl,
    model: endpoint.model,
    mode: settings.mode,
    maxSections: settings.maxSections,
    allowEvalScript: settings.allowEvalScript,
    allowFs: settings.allowFs,
    extraInstructions: settings.extraInstructions
  };
}

function readSettings(userData) {
  try {
    const parsed = JSON.parse(fs.readFileSync(settingsFile(userData), "utf8"));
    return withEndpoint({
      apiKey: typeof parsed.apiKey === "string" ? parsed.apiKey : "",
      provider: parsed.provider,
      baseUrl: parsed.baseUrl,
      mode: parsed.mode === undefined ? DEFAULTS.mode : cleanMode(parsed.mode),
      maxSections: parsed.maxSections === undefined ? DEFAULTS.maxSections : cleanLimit(parsed.maxSections),
      allowEvalScript: parsed.allowEvalScript !== false,
      allowFs: parsed.allowFs !== false,
      extraInstructions: typeof parsed.extraInstructions === "string" ? parsed.extraInstructions.slice(0, 2000) : ""
    });
  } catch (error) {
    return withEndpoint({ ...DEFAULTS });
  }
}

function writeSettings(userData, settings) {
  const next = withEndpoint({
    apiKey: String(settings.apiKey || ""),
    provider: settings.provider,
    baseUrl: settings.baseUrl,
    mode: cleanMode(settings.mode),
    maxSections: cleanLimit(settings.maxSections),
    allowEvalScript: settings.allowEvalScript !== false,
    allowFs: settings.allowFs !== false,
    extraInstructions: String(settings.extraInstructions || "").slice(0, 2000)
  });
  fs.mkdirSync(userData, { recursive: true });
  fs.writeFileSync(settingsFile(userData), JSON.stringify(next, null, 2) + "\n", "utf8");
  return next;
}

module.exports = { readSettings, writeSettings, DEFAULTS, PROVIDERS };
