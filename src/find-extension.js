const fs = require("fs");
const path = require("path");
const { inspect, formatReport } = require("./preflight");

function findExtension(root) {
  const start = path.resolve(root);
  if (!fs.existsSync(start) || !fs.statSync(start).isDirectory()) {
    throw new Error("Input folder was not found:\n" + start);
  }
  const preflight = inspect(start);
  if (!preflight.extensionRoot) {
    const error = new Error(formatReport(preflight));
    error.preflight = preflight;
    throw error;
  }
  return {
    root: preflight.extensionRoot,
    others: preflight.otherExtensions,
    preflight
  };
}

module.exports = { findExtension };
