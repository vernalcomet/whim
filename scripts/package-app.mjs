import { execFile, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import {
  chmod,
  copyFile,
  cp,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  realpath,
  readlink,
  rename,
  rm,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const projectRoot = resolve(fileURLToPath(new URL('../', import.meta.url)));
const distDir = join(projectRoot, 'dist');
const mediaVersion = '9.1';
const targetArchitecture = process.arch === 'arm64' ? 'arm64' : process.arch === 'x64' ? 'x86_64' : undefined;

const EXCLUDED_DIST_PATTERNS = [
  /^electron\/prototype(?:Main|Html|Layout)\.js(?:\.map)?$/,
  /^electron\/alphaPrototypeMain\.js(?:\.map)?$/,
];

export function resolveOutputApp(rootDir, envOutput = process.env.WHIM_APP_OUTPUT) {
  return envOutput ? resolve(rootDir, envOutput) : join(rootDir, 'build', 'Whim.app');
}

export function shouldCopyDistEntry(relativePath) {
  const normalized = relativePath.replaceAll(sep, '/');
  return !EXCLUDED_DIST_PATTERNS.some((pattern) => pattern.test(normalized));
}

const outputApp = resolveOutputApp(projectRoot);
const resourcesDir = join(outputApp, 'Contents', 'Resources');

async function run(command, args, options = {}) {
  try {
    const { stdout, stderr } = await execFileAsync(command, args, {
      maxBuffer: 16 * 1024 * 1024,
      ...options,
    });
    return { stdout, stderr };
  } catch (error) {
    const detail = error.stderr || error.stdout || error.message;
    throw new Error(`${command} ${args.join(' ')} failed: ${detail}`, { cause: error });
  }
}

function isSystemLibrary(path) {
  return path.startsWith('/System/') || path.startsWith('/usr/lib/');
}

function isOutside(parent, candidate) {
  const relation = relative(parent, candidate);
  return relation === '..' || relation.startsWith(`..${sep}`) || isAbsolute(relation);
}

async function copyProductionDependencies() {
  const modulesRoot = join(projectRoot, 'node_modules');
  const destinationRoot = join(resourcesDir, 'node_modules');
  const { stdout } = await run('npm', ['ls', '--omit=dev', '--parseable', '--all']);
  const packagePaths = stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && line !== projectRoot);
  if (packagePaths.length === 0) return;
  await mkdir(destinationRoot, { recursive: true });
  for (const packagePath of packagePaths) {
    if (isOutside(modulesRoot, packagePath)) {
      throw new Error(`Production dependency is outside the project: ${packagePath}`);
    }
    const relation = relative(modulesRoot, packagePath);
    if (!relation) continue;
    const destination = join(destinationRoot, relation);
    await mkdir(dirname(destination), { recursive: true });
    // Dependencies must not retain links to the development node_modules tree.
    await cp(packagePath, destination, {
      recursive: true,
      force: true,
      dereference: true,
    });
  }
}

async function assertNoExternalSymlinks(root) {
  const entries = await readdir(root, { withFileTypes: true });
  for (const entry of entries) {
    const path = join(root, entry.name);
    if (entry.isSymbolicLink()) {
      const target = await readlink(path);
      const resolvedTarget = isAbsolute(target) ? target : resolve(dirname(path), target);
      if (isOutside(root, resolvedTarget)) {
        throw new Error(`App bundle contains an external symlink: ${path} -> ${target}`);
      }
    } else if (entry.isDirectory()) {
      await assertNoExternalSymlinks(path);
    }
  }
}

/** Return every dependency, including dependencies of universal binaries. */
async function machODependencies(path) {
  const { stdout } = await run('otool', ['-L', path]);
  const dependencies = [];
  for (const line of stdout.split('\n')) {
    const match = /^\s*(\S+)\s+\(compatibility version/.exec(line);
    if (match) dependencies.push(match[1]);
  }
  return dependencies;
}

function escapeXml(value) {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

function setPlistString(xml, key, value) {
  const expression = new RegExp(`(<key>${key}</key>\\s*<string>)[^<]*(</string>)`);
  if (!expression.test(xml)) throw new Error(`Info.plist is missing ${key}.`);
  return xml.replace(expression, `$1${escapeXml(value)}$2`);
}

function addPlistString(xml, key, value) {
  if (xml.includes(`<key>${key}</key>`)) return setPlistString(xml, key, value);
  const rootEnd = /\n<\/dict>\s*<\/plist>\s*$/.exec(xml);
  if (!rootEnd) throw new Error('Info.plist has no root dictionary to update.');
  const entry = `\n\t<key>${key}</key>\n\t<string>${escapeXml(value)}</string>`;
  return `${xml.slice(0, rootEnd.index)}${entry}${xml.slice(rootEnd.index)}`;
}

async function updateAppMetadata(version) {
  const contents = join(outputApp, 'Contents');
  const macosDir = join(contents, 'MacOS');
  const oldExecutable = join(macosDir, 'Electron');
  const newExecutable = join(macosDir, 'Whim');
  if (existsSync(oldExecutable)) await rename(oldExecutable, newExecutable);
  if (!existsSync(newExecutable)) throw new Error('Electron executable was not copied.');

  const plistPath = join(contents, 'Info.plist');
  let plist = await readFile(plistPath, 'utf8');
  plist = setPlistString(plist, 'CFBundleDisplayName', 'Whim');
  plist = setPlistString(plist, 'CFBundleExecutable', 'Whim');
  plist = setPlistString(plist, 'CFBundleIdentifier', 'com.whim.app');
  plist = setPlistString(plist, 'CFBundleName', 'Whim');
  plist = setPlistString(plist, 'CFBundleShortVersionString', version);
  plist = setPlistString(plist, 'CFBundleVersion', version);
  await writeFile(plistPath, plist);
}

async function bundleAppIcon() {
  const iconSource = join(projectRoot, 'assets', 'whim_icon.icon');
  if (!existsSync(iconSource)) {
    throw new Error(`Whim Icon Composer source is missing: ${iconSource}`);
  }

  const temporaryDir = await mkdtemp(join(tmpdir(), 'whim-icon-'));
  try {
    const partialPlist = join(temporaryDir, 'icon.plist');
    // actool emits both the macOS 26+ Assets.car representation and a
    // legacy .icns fallback. Keep the source .icon in the project, not the app.
    const actool = (await run('xcrun', ['-f', 'actool'])).stdout.trim();
    const iconArguments = [
      iconSource,
      '--compile',
      resourcesDir,
      '--output-format',
      'human-readable-text',
      '--notices',
      '--warnings',
      '--errors',
      '--output-partial-info-plist',
      partialPlist,
      '--app-icon',
      'whim_icon',
      '--include-all-app-icons',
      '--enable-on-demand-resources',
      'NO',
      '--development-region',
      'en',
      '--target-device',
      'mac',
      '--minimum-deployment-target',
      '13.0',
      '--platform',
      'macosx',
    ];
    try {
      // Newer actool versions otherwise emit only a small subset of the
      // legacy icon sizes. Older Xcode 26 tools do not know this option.
      await run(actool, [...iconArguments, '--standalone-icon-behavior', 'all']);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (!message.includes("Unknown argument '--standalone-icon-behavior'")) throw error;
      await run(actool, iconArguments);
    }
    for (const filename of ['Assets.car', 'whim_icon.icns']) {
      if (!existsSync(join(resourcesDir, filename))) {
        throw new Error(`actool did not create ${filename}.`);
      }
    }

    const plistPath = join(outputApp, 'Contents', 'Info.plist');
    let plist = await readFile(plistPath, 'utf8');
    plist = setPlistString(plist, 'CFBundleIconFile', 'whim_icon');
    plist = addPlistString(plist, 'CFBundleIconName', 'whim_icon');
    await writeFile(plistPath, plist);
  } finally {
    await rm(temporaryDir, { recursive: true, force: true });
  }
}

async function runElectronInstaller(installScript) {
  await new Promise((resolvePromise, reject) => {
    const child = spawn(process.execPath, [installScript], {
      cwd: projectRoot,
      stdio: 'inherit',
    });
    child.once('error', reject);
    child.once('exit', (code, signal) => {
      if (code === 0) {
        resolvePromise();
      } else if (signal) {
        reject(new Error(`Electron installer exited with signal ${signal}.`));
      } else {
        reject(new Error(`Electron installer exited with code ${code ?? 'unknown'}.`));
      }
    });
  });
}

async function ensureElectronApp() {
  const electronPackageDir = join(projectRoot, 'node_modules', 'electron');
  const electronApp = join(electronPackageDir, 'dist', 'Electron.app');
  if (existsSync(electronApp)) return electronApp;

  // Recent Electron versions do not run a postinstall script, so npm install
  // leaves dist/Electron.app absent until the installer or Electron CLI runs.
  const installScript = join(electronPackageDir, 'install.js');
  if (!existsSync(installScript)) {
    throw new Error('Electron package is missing. Run npm install.');
  }

  console.log('Electron.app is missing; installing Electron runtime...');
  await runElectronInstaller(installScript);
  if (!existsSync(electronApp)) {
    throw new Error(
      'Electron.app is still missing after running Electron installer. Try npx install-electron --no.',
    );
  }
  return electronApp;
}

async function copyCompiledApp(version) {
  const electronApp = await ensureElectronApp();
  await rm(outputApp, { recursive: true, force: true });
  await mkdir(join(outputApp, '..'), { recursive: true });
  await cp(electronApp, outputApp, {
    recursive: true,
    force: true,
    dereference: false,
    verbatimSymlinks: true,
  });
  await updateAppMetadata(version);

  // Copy each top-level compiled entry so Resources retains Electron's own
  // frameworks and resources while gaining Whim's application files.
  for (const entry of await readdir(distDir)) {
    await cp(join(distDir, entry), join(resourcesDir, entry), {
      recursive: true,
      force: true,
      dereference: false,
      filter: (sourcePath) => shouldCopyDistEntry(relative(distDir, sourcePath)),
    });
  }
  await mkdir(join(resourcesDir, 'preload'), { recursive: true });
  await copyFile(join(projectRoot, 'preload', 'bridge.cjs'), join(resourcesDir, 'preload', 'bridge.cjs'));
  await mkdir(join(resourcesDir, 'assets'), { recursive: true });
  await copyFile(join(projectRoot, 'assets', 'whim_logo.svg'), join(resourcesDir, 'assets', 'whim_logo.svg'));
  await writeFile(
    join(resourcesDir, 'app', 'package.json'),
    `${JSON.stringify({ name: 'Whim', version, main: 'main.js', type: 'module' }, null, 2)}\n`,
  );
}

/**
 * Copy the arm64 slices of all non-system dylibs and rewrite their load
 * commands to @loader_path. The resulting media directory is relocatable with
 * the app bundle and does not depend on Homebrew or MacPorts at runtime.
 */
async function bundleMedia(sourcePaths, destinationRoot) {
  const binDir = join(destinationRoot, 'bin');
  const libDir = join(destinationRoot, 'lib');
  await mkdir(binDir, { recursive: true });
  await mkdir(libDir, { recursive: true });

  const records = new Map();
  const aliases = new Map();
  const names = new Map();

  async function registerDependencies(realSource, onDependency) {
    for (const dependency of await machODependencies(realSource)) {
      if (isSystemLibrary(dependency)) continue;
      if (!dependency.startsWith('/')) {
        throw new Error(`Unsupported non-absolute dependency ${dependency} in ${realSource}`);
      }
      const dependencyReal = await realpath(dependency);
      if (dependencyReal === realSource) continue;
      aliases.set(dependency, dependencyReal);
      onDependency?.(dependency);
      await addRecord(dependency);
    }
  }

  async function addRecord(sourcePath) {
    const realSource = await realpath(sourcePath);
    const existing = records.get(realSource);
    if (existing) {
      aliases.set(sourcePath, realSource);
      return existing;
    }
    const name = basename(sourcePath);
    const previous = names.get(name);
    if (previous && previous !== realSource) {
      throw new Error(`Conflicting bundled dylib names for ${name}: ${previous} and ${realSource}`);
    }
    names.set(name, realSource);
    const record = { realSource, name, dependencies: [] };
    records.set(realSource, record);
    aliases.set(sourcePath, realSource);
    aliases.set(realSource, realSource);
    await registerDependencies(realSource, (dependency) => record.dependencies.push(dependency));
    return record;
  }

  const executableRecords = [];
  for (const sourcePath of sourcePaths) {
    const realSource = await realpath(sourcePath);
    const record = { realSource, name: basename(sourcePath) };
    executableRecords.push(record);
    aliases.set(sourcePath, realSource);
    aliases.set(realSource, realSource);
    await registerDependencies(realSource);
  }

  for (const record of records.values()) {
    const destination = join(libDir, record.name);
    const info = await run('lipo', ['-info', record.realSource]);
    if (info.stdout.includes('Architectures in the fat file')) {
      await run('lipo', [record.realSource, '-thin', targetArchitecture, '-output', destination]);
    } else {
      await copyFile(record.realSource, destination);
    }
    await chmod(destination, 0o755);
  }

  function lookup(dependency) {
    const realSource = aliases.get(dependency);
    const record = realSource ? records.get(realSource) : undefined;
    if (!record) throw new Error(`No bundled record for dependency ${dependency}.`);
    return record;
  }

  for (const record of executableRecords) {
    const destination = join(binDir, record.name);
    await copyFile(record.realSource, destination);
    await chmod(destination, 0o755);
    for (const dependency of await machODependencies(destination)) {
      if (isSystemLibrary(dependency)) continue;
      const dependencyRecord = lookup(dependency);
      await run('install_name_tool', [
        '-change',
        dependency,
        `@loader_path/../lib/${dependencyRecord.name}`,
        destination,
      ]);
    }
  }

  for (const record of records.values()) {
    const destination = join(libDir, record.name);
    // Universal inputs can list different dependencies per architecture. Use
    // the extracted target slice's actual load commands for patching.
    for (const dependency of await machODependencies(destination)) {
      if (isSystemLibrary(dependency)) continue;
      if (!dependency.startsWith('/')) {
        throw new Error(`Unsupported dependency ${dependency} in ${destination}.`);
      }
      const dependencyReal = await realpath(dependency);
      if (dependencyReal === record.realSource) continue;
      const dependencyRecord = lookup(dependency);
      await run('install_name_tool', [
        '-change',
        dependency,
        `@loader_path/${dependencyRecord.name}`,
        destination,
      ]);
    }
    await run('install_name_tool', ['-id', `@loader_path/${record.name}`, destination]);
  }

  const bundledFiles = [
    ...executableRecords.map((record) => join(binDir, record.name)),
    ...[...records.values()].map((record) => join(libDir, record.name)),
  ];
  for (const file of bundledFiles) {
    for (const dependency of await machODependencies(file)) {
      if (isSystemLibrary(dependency) || dependency.startsWith('@loader_path/')) continue;
      throw new Error(`External dependency remains in ${file}: ${dependency}`);
    }
  }
  return { records: records.size, files: bundledFiles };
}

async function main() {
  if (!targetArchitecture) {
    throw new Error(`Unsupported packaging architecture: ${process.arch}`);
  }
  if (!existsSync(join(distDir, 'cli', 'main.js'))) {
    throw new Error('Run npm run build before packaging.');
  }
  const packageJson = JSON.parse(await readFile(join(projectRoot, 'package.json'), 'utf8'));
  await copyCompiledApp(packageJson.version);
  await bundleAppIcon();
  await copyProductionDependencies();

  // The manager is used only at packaging time. OpenPGP is dynamically loaded
  // there and is not needed by the standalone app's runtime module graph.
  const { FfmpegSourceManager } = await import(pathToFileURL(join(distDir, 'ffmpeg', 'manager.js')));
  const manager = new FfmpegSourceManager();
  const sourceMedia = await manager.ensureBuilt();
  const destinationMedia = join(resourcesDir, 'ffmpeg-media', mediaVersion);
  await mkdir(destinationMedia, { recursive: true });
  await copyFile(sourceMedia.markerPath, join(destinationMedia, 'build.json'));
  const bundled = await bundleMedia(
    [sourceMedia.ffmpegPath, sourceMedia.ffprobePath],
    destinationMedia,
  );
  await assertNoExternalSymlinks(outputApp);
  const identity = process.env.WHIM_CODESIGN_IDENTITY || '-';
  if (process.env.WHIM_SKIP_CODESIGN !== '1') {
    // install_name_tool invalidates the original signatures. Re-sign every
    // modified Mach-O before asking dyld to load it.
    for (const file of bundled.files) {
      await run('codesign', ['--force', '--sign', identity, file]);
    }
  }

  // Check the bundled executables before signing the app.
  for (const name of ['ffmpeg', 'ffprobe']) {
    const binary = join(destinationMedia, 'bin', name);
    const { stdout } = await run(binary, ['-version']);
    if (!stdout.includes('ffmpeg version') && !stdout.includes('ffprobe version')) {
      throw new Error(`Bundled ${name} did not report its version.`);
    }
  }

  if (process.env.WHIM_SKIP_CODESIGN !== '1') {
    await run('codesign', ['--force', '--deep', '--sign', identity, outputApp]);
  }
  console.log(`Created ${outputApp}`);
  console.log(`Bundled ${bundled.records} FFmpeg dependency libraries for ${targetArchitecture}.`);
  if (identity === '-') console.log('Signed ad hoc; use WHIM_CODESIGN_IDENTITY for distribution signing.');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main();
}
