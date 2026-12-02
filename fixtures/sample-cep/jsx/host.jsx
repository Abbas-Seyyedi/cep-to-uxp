function getDocName() {
  if (!app.documents.length) {
    return "";
  }
  return app.activeDocument.name;
}
