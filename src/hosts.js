const CEP_HOSTS = {
  PHXS: {
    cep: "PHXS",
    app: "PS",
    label: "Photoshop",
    minVersion: "24.0.0",
    dom: "photoshop",
    maturity: "ga",
    aliases: ["ps", "photoshop", "phxs", "phsp"]
  },
  PHSP: {
    cep: "PHSP",
    app: "PS",
    label: "Photoshop",
    minVersion: "24.0.0",
    dom: "photoshop",
    maturity: "ga",
    aliases: ["ps", "photoshop", "phxs", "phsp"]
  },
  PPRO: {
    cep: "PPRO",
    app: "premierepro",
    label: "Premiere Pro",
    minVersion: "25.6.0",
    dom: "premierepro",
    maturity: "ga",
    aliases: ["ppro", "premiere", "premierepro", "premiere pro"]
  },
  IDSN: {
    cep: "IDSN",
    app: "ID",
    label: "InDesign",
    minVersion: "19.0.0",
    dom: "indesign",
    maturity: "ga",
    aliases: ["id", "idsn", "indesign", "in design"]
  },
  AME: {
    cep: "AME",
    app: "AME",
    label: "Media Encoder",
    minVersion: "25.0.0",
    dom: null,
    maturity: "beta",
    aliases: ["ame", "mediaencoder", "media encoder"]
  },
  AEFT: {
    cep: "AEFT",
    app: "aftereffects",
    label: "After Effects",
    minVersion: "26.0.0",
    dom: null,
    maturity: "pending",
    aliases: ["aeft", "ae", "aftereffects", "after effects"]
  },
  ILST: {
    cep: "ILST",
    app: "AI",
    label: "Illustrator",
    minVersion: "29.0.0",
    dom: null,
    maturity: "pending",
    aliases: ["ilst", "ai", "illustrator"]
  }
};

function resolveHostToken(token) {
  const needle = String(token || "").trim().toLowerCase();
  if (!needle) return null;
  for (const spec of Object.values(CEP_HOSTS)) {
    if (spec.app.toLowerCase() === needle || spec.aliases.includes(needle)) return spec;
  }
  return null;
}

function dedupeHosts(cepHosts) {
  const hosts = [];
  const unknown = [];
  const seen = new Set();
  for (const entry of cepHosts) {
    const code = String(entry.name || "").toUpperCase();
    const spec = CEP_HOSTS[code];
    if (!spec) {
      unknown.push(code || "(empty)");
      continue;
    }
    if (seen.has(spec.app)) continue;
    seen.add(spec.app);
    hosts.push({ ...spec, cepVersion: entry.version || "" });
  }
  return { hosts, unknown };
}

module.exports = { CEP_HOSTS, resolveHostToken, dedupeHosts };
