# CEP to UXP

Early release. This Windows app turns an Adobe CEP extension into a UXP project.

Version 1.0.0 builds the project shell: manifest, panel files, and a migration report you can load in UXP Developer Tool. Rewriting ExtendScript and other CEP host calls is still in development. Try that part only as an experiment, and check the result yourself.

## Download

[CEP to UXP 1.0.0 for Windows](https://github.com/Abbas-Seyyedi/cep-to-uxp/releases/tag/v1.0.0)

Unzip `CEP-to-UXP-1.0.0-windows.zip` and keep the folder as it is. Double-click `CEP to UXP.exe`. Node.js is not required.

## Convert a panel

1. Click Browse and select the project folder. The app checks it before converting. A Bolt or Vite source folder is not the installed extension: conversion uses the built CEP inside it (`dist\cep`, the folder with `CSXS\manifest.xml`). A `.zxp` file is that built folder packaged for install. If the project has not been built, conversion stops and says so.
2. Leave the save location as the suggested `Name-uxp` folder, or pick another empty folder.
3. Leave **Use AI after convert** off. Click Convert.
4. Click Open output folder. In UXP Developer Tool, click Add Plugin, select that folder, then Load & Watch. Test the panel in the host app.

The original CEP folder is not modified. Converting again into the same output folder replaces the previous result. A folder that already contains unrelated files is left alone.

## What this release does

Working now:

- Finds CEP source, a built extension, or an extracted ZXP
- Writes a UXP project shell and a report of calls that still need work

Still in development:

- Porting ExtendScript, `evalScript`, `cep.fs`, and Node calls
- An optional ChatGPT or Claude pass. It sends your source to the API you choose. A ChatGPT Plus subscription is not an API key. Save a key only if you want to try this, then click Test connection before Convert.

## Build from source

Node.js 18 or newer:

```powershell
npm install
npm start
npm test
npm run pack
```

`npm run pack` writes `release\win-unpacked\CEP to UXP.exe`.

## License

[MIT](LICENSE)
