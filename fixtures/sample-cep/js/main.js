var csInterface = new CSInterface();

function run() {
  csInterface.evalScript("getDocName()", function (result) {
    document.getElementById("result").textContent = result;
  });
  var script = "getDocName()";
  csInterface.evalScript(script, function () {});
  window.cep.util.openURLInDefaultBrowser("https://developer.adobe.com/uxp/");
  var file = window.cep.fs.readFile("C:/temp/notes.txt");
  csInterface.resizeContent(400, 300);
  return file;
}
