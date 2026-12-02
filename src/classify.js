function decide(signals, override) {
  const reasons = [];
  let ui = "native";

  if (signals.iframe) {
    ui = "webview";
    reasons.push("The HTML contains an iframe, object, or embed. UXP is not a full browser, so the UI stays in a WebView.");
  }
  if (signals.browserFramework) {
    ui = "webview";
    reasons.push("A browser library such as jQuery, React, or Bootstrap was found. Those usually break in a native UXP panel.");
  }
  if (ui === "native") {
    reasons.push("The interface looks simple. The HTML becomes the UXP panel, with a compatibility layer so CSInterface does not crash on load.");
  }

  let hybrid = Boolean(signals.nodeBuiltin || signals.cepProcess);
  if (hybrid) {
    reasons.push("Node or cep.process was found. UXP has neither. This needs a hybrid plugin or a helper app. This tool does not build that binary.");
  }
  if (signals.nodeFlag && !hybrid) {
    reasons.push("The CEP manifest enables Node, but no direct Node module call was found.");
  }

  if (override === "native" || override === "webview") {
    ui = override;
    reasons.push("The UI strategy was chosen manually.");
  }
  if (override === "hybrid") {
    hybrid = true;
    reasons.push("Hybrid mode was chosen manually.");
  }

  return { ui, hybrid, reasons };
}

module.exports = { decide };
