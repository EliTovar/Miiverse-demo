const { execFileSync } = require('node:child_process');
const { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } = require('node:fs');
const path = require('node:path');

const VENDOR = path.join(__dirname, 'vendor');
const SOURCE = path.join(VENDOR, 'public');
const RUNTIME = path.join(__dirname, 'runtime');
const UPSTREAM = 'https://github.com/AnonymousUser98/mii-creator.git';
const REVISION = 'd0fded9b77858c4ae1eca3aad4f808c365e33055';
const requiredFiles = ['index.html', 'popup.html', 'dist/main.js', 'dist/worker.js', 'dist/helper.js', 'dist/popup.js', 'FFLResHigh.dat'];

function hasPackage(directory) {
  return requiredFiles.every(file => existsSync(path.join(directory, file)));
}

function downloadPackage() {
  if (existsSync(SOURCE)) {
    throw new Error('El paquete en vendor/public está incompleto.');
  }

  mkdirSync(VENDOR, { recursive: true });
  const checkout = mkdtempSync(path.join(VENDOR, '.upstream-'));
  try {
    console.log('Descargando la versión fijada de Mii Creator…');
    const git = (...args) => execFileSync('git', ['-C', checkout, ...args], { stdio: 'inherit' });
    git('init', '--quiet');
    git('fetch', '--quiet', '--depth=1', UPSTREAM, REVISION);
    git('-c', 'core.autocrlf=false', 'checkout', '--quiet', '--detach', REVISION);
    const downloaded = path.join(checkout, 'public');
    if (!hasPackage(downloaded)) throw new Error('El repositorio de origen no contiene el paquete esperado.');
    renameSync(downloaded, SOURCE);
  } finally {
    rmSync(checkout, { recursive: true, force: true });
  }
}

try {
  if (!hasPackage(SOURCE)) downloadPackage();
} catch (error) {
  console.error(`${error.message} Consulta tools/mii-creator/README.md para instalar el paquete manualmente.`);
  process.exit(1);
}

cpSync(SOURCE, RUNTIME, { recursive: true });

const contentPolicy = [
  "default-src 'self' blob: data:",
  "script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval' blob:",
  "style-src 'self' 'unsafe-inline'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ');

for (const file of ['index.html', 'popup.html']) {
  const html = readFileSync(path.join(SOURCE, file), 'utf8')
    .replace('<head>', `<head>\n    <meta http-equiv="Content-Security-Policy" content="${contentPolicy}" />`)
    .replaceAll('="/assets/', '="assets/');
  writeFileSync(path.join(RUNTIME, file), html);
}

for (const file of ['dist/main.js', 'dist/worker.js', 'dist/helper.js', 'dist/popup.js']) {
  // El bundle publicado presupone que /dist y /assets están en la raíz del sitio.
  let script = readFileSync(path.join(SOURCE, file), 'utf8')
    .replaceAll('new URL(import.meta.url).origin + "/dist/three.js"', 'new URL("./three.js", import.meta.url).href')
    .replace('var root = "/";', 'var root = new URL("../", import.meta.url).href;')
    .replace('setRoot(root2.origin + "/");', 'setRoot(new URL("../", import.meta.url).href);')
    .replaceAll('root2.origin + "/dist/" + path', 'new URL(path, import.meta.url).href')
    .replaceAll('return "/dist/" + path;', 'return new URL(path, import.meta.url).href;')
    .replace('root2.origin + "/assets/audio/miiSelector.zip"', 'new URL("../assets/audio/miiSelector.zip", import.meta.url).href')
    .replace('url(/assets/fonts/NTLG.woff2)', 'url(./assets/fonts/NTLG.woff2)')
    .replace('"/FFLResHigh.dat"', '"./FFLResHigh.dat"')
    // El sitio compilado es anterior a las comprobaciones al cargar el rostro y el audio.
    .replace('facelineColor: this.charModel.facelineColor,', 'facelineColor: this.charModel?.facelineColor ?? null,')
    .replace('if (mm2.editGainNode === undefined)', 'if (!mm2.editGainNode || !mm2.mainGainNode)')
    // GitHub Pages sirve FFLResHigh.dat comprimido: su Content-Length es el tamaño
    // comprimido y no alcanza para los datos reales ("offset is out of bounds").
    // Se ignora y se lee el archivo completo.
    .replaceAll('const contentLength = resource.headers.get("Content-Length");', 'const contentLength = null;');
  if (file === 'dist/main.js') {
    const start = script.indexOf('async function Library(highlightMiiId) {');
    const end = script.indexOf('\nvar miiQRConversionWarning', start);
    if (start === -1 || end === -1) throw new Error('El paquete de Mii Creator cambió. Revisa el menú de integración.');
    const menu = readFileSync(path.join(__dirname, 'creator-menu.js'), 'utf8');
    const renderer = readFileSync(path.join(__dirname, 'creator-model.js'), 'utf8');
    script = script.slice(0, start) + menu + '\n' + renderer + script.slice(end);
    script = script.replace('if (searchParams.has("data")) {', 'if (searchParams.has("miiverse-renderer")) {\n      startMiiverseModelRenderer();\n    } else if (searchParams.has("data")) {');
    script = script.replace('callback: () => miiCreateDialog()\n  });\n  const genderMaleButton', 'callback: () => {}\n  });\n  const genderMaleButton');
    script = script.replace(
      'await import_localforage7.default.setItem(await newMiiId(), m2);\n        await pushToServer();',
      'await saveMiiverseMii(m2);',
    );
    script = script.replace('assignMaterial(bodyM, "m");', 'await assignMaterial(bodyM, "m");')
      .replace('assignMaterial(bodyF, "f");', 'await assignMaterial(bodyF, "f");');
  }
  writeFileSync(path.join(RUNTIME, file), script);
}

const creatorStyle = readFileSync(path.join(__dirname, 'creator-menu.css'), 'utf8');
writeFileSync(path.join(RUNTIME, 'dist', 'main.css'), readFileSync(path.join(SOURCE, 'dist', 'main.css'), 'utf8') + '\n' + creatorStyle);

console.log('Mii Creator preparado para el frontend local.');
