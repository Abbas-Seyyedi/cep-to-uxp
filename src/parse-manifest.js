function decodeXml(value) {
  return String(value)
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, "\"")
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

function attr(source, name) {
  const match = new RegExp(name + "\\s*=\\s*\"([^\"]*)\"", "i").exec(source || "");
  return match ? decodeXml(match[1]) : "";
}

function block(source, tag) {
  const match = new RegExp("<" + tag + "\\b[^>]*>([\\s\\S]*?)</" + tag + ">", "i").exec(source || "");
  return match ? match[1] : "";
}

function readSize(geometry, tag) {
  const section = block(geometry, tag);
  if (!section) return null;
  const height = /<Height>\s*(\d+)\s*<\/Height>/i.exec(section);
  const width = /<Width>\s*(\d+)\s*<\/Width>/i.exec(section);
  if (!height || !width) return null;
  return { width: Number(width[1]), height: Number(height[1]) };
}

function semver(value) {
  const match = String(value || "").match(/(\d+)(?:\.(\d+))?(?:\.(\d+))?/);
  if (!match) return "1.0.0";
  return match[1] + "." + (match[2] || "0") + "." + (match[3] || "0");
}

function parseManifest(xml) {
  const source = String(xml).replace(/^\uFEFF/, "");
  const root = /<ExtensionManifest\b([^>]*)>/i.exec(source);
  if (!root) {
    throw new Error("ExtensionManifest was not found in manifest.xml.");
  }

  const hosts = [...source.matchAll(/<Host\b([^>]*)\/?>/gi)].map((match) => ({
    name: attr(match[1], "Name"),
    version: attr(match[1], "Version")
  })).filter((host) => host.name);

  const dispatch = block(source, "DispatchInfoList") || source;
  const extensions = [...dispatch.matchAll(/<Extension\b([^>]*)>([\s\S]*?)<\/Extension>/gi)].map((match) => {
    const body = match[2];
    const geometry = block(body, "Geometry");
    const parameters = [...body.matchAll(/<Parameter>\s*([\s\S]*?)\s*<\/Parameter>/gi)].map((item) => item[1].trim());
    return {
      id: attr(match[1], "Id"),
      version: attr(match[1], "Version"),
      mainPath: block(body, "MainPath").trim().replace(/^\.\//, ""),
      scriptPath: block(body, "ScriptPath").trim().replace(/^\.\//, ""),
      type: block(body, "Type").trim() || "Panel",
      menu: block(body, "Menu").trim(),
      size: readSize(geometry, "Size"),
      minSize: readSize(geometry, "MinSize"),
      maxSize: readSize(geometry, "MaxSize"),
      nodejs: parameters.some((parameter) => parameter.includes("--enable-nodejs"))
    };
  }).filter((extension) => extension.id);

  return {
    bundleId: attr(root[1], "ExtensionBundleId"),
    bundleVersion: semver(attr(root[1], "ExtensionBundleVersion")),
    bundleName: attr(root[1], "ExtensionBundleName"),
    hosts,
    extensions,
    nodejs: extensions.some((extension) => extension.nodejs)
  };
}

module.exports = { parseManifest, semver };
