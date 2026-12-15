// The tuning rules. Pure functions with no DOM, so the tests run them in Node.
//
// recommend(input) turns what the server owner told us (RAM, players, mods, server type, version) into:
//   memory      heap size and how it was worked out
//   flags       the JVM options, each with the reason key the page explains it with
//   properties  server.properties keys we suggest, with the vanilla default beside them
//   files       start scripts (run.bat / start.sh) or Forge's user_jvm_args.txt
//   notes       warnings and tips, as { level, key, params }
// Reason and note keys are looked up in i18n.js, so every rule here has text in both languages.

/** Minecraft version ranges. java is the Java feature version Mojang's launcher metadata asks for. */
export const VERSIONS = [
  { id: '1.20', label: '1.20 – 1.20.4', java: 17, pauseWhenEmpty: false },
  { id: '1.21', label: '1.20.5 – 1.21.1', java: 21, pauseWhenEmpty: false },
  { id: '1.21.2', label: '1.21.2 – 1.21.11', java: 21, pauseWhenEmpty: true },
  { id: '26', label: '26.1 – 26.3', java: 25, pauseWhenEmpty: true },
];

/**
 * Server software. base is the heap (GB) the server needs with no players and no mods; perMod and perPlayer are
 * added on top. These are rules of thumb from common hosting advice, not measurements, and the page says so.
 */
export const SERVERS = {
  vanilla: { modded: false, base: 1.5, perPlayer: 0.1, jar: 'server.jar' },
  paper: { modded: false, base: 1.5, perPlayer: 0.1, jar: 'paper.jar' },
  fabric: { modded: true, base: 1.5, perPlayer: 0.15, jar: 'fabric-server-launch.jar' },
  forge: { modded: true, base: 2.5, perPlayer: 0.15, jvmArgsFile: true },
  plexus: { modded: true, base: 2.5, perPlayer: 0.15, jar: 'plexusmodloader-server.jar', java: 25 },
};

export const PER_MOD_GB = 0.017;
/** Heap at or above this uses Aikar's "more than 12G" variant. */
export const LARGE_HEAP_GB = 12;

/** Vanilla defaults of the keys we may suggest. */
export const DEFAULTS = {
  'view-distance': '10',
  'simulation-distance': '10',
  'max-players': '20',
  'network-compression-threshold': '256',
  'max-tick-time': '60000',
  'allow-flight': 'false',
  'spawn-protection': '16',
  'entity-broadcast-range-percentage': '100',
  'pause-when-empty-seconds': '60',
  'online-mode': 'true',
};

export const DEFAULT_INPUT = {
  server: 'paper',
  version: '26',
  ramTotal: 16,
  shared: true,
  os: 'windows',
  players: 6,
  mods: 0,
  cpu: 'mid',
  network: 'internet',
  audience: 'friends',
  gc: 'g1',
  compactHeaders: false,
  jar: '',
};

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const num = (v, fallback) => (Number.isFinite(Number(v)) && String(v).trim() !== '' ? Number(v) : fallback);

/** Fills in missing fields and keeps numbers in sensible ranges. */
export function normalize(raw = {}) {
  const input = { ...DEFAULT_INPUT, ...raw };
  if (!SERVERS[input.server]) input.server = DEFAULT_INPUT.server;
  if (!VERSIONS.some((v) => v.id === input.version)) input.version = DEFAULT_INPUT.version;
  input.ramTotal = clamp(num(input.ramTotal, DEFAULT_INPUT.ramTotal), 1, 1024);
  input.players = Math.round(clamp(num(input.players, DEFAULT_INPUT.players), 1, 1000));
  input.mods = SERVERS[input.server].modded ? Math.round(clamp(num(input.mods, 0), 0, 2000)) : 0;
  if (!['low', 'mid', 'high'].includes(input.cpu)) input.cpu = 'mid';
  if (!['windows', 'linux'].includes(input.os)) input.os = 'windows';
  if (!['internet', 'lan'].includes(input.network)) input.network = 'internet';
  if (!['friends', 'public'].includes(input.audience)) input.audience = 'friends';
  if (!['g1', 'zgc'].includes(input.gc)) input.gc = 'g1';
  input.shared = Boolean(input.shared);
  input.compactHeaders = Boolean(input.compactHeaders);
  input.jar = String(input.jar || '').trim();
  return input;
}

/** The Java feature version the server must run on. */
export function javaFor(input) {
  const version = VERSIONS.find((v) => v.id === input.version);
  return Math.max(version.java, SERVERS[input.server].java || 0);
}

/** Works out the heap. All sizes are GB. */
export function memoryPlan(input) {
  const server = SERVERS[input.server];
  const need = server.base + input.mods * PER_MOD_GB + input.players * server.perPlayer;
  // Memory the JVM uses outside the heap: code cache, metaspace (grows with mods), threads, GC structures.
  const native = 1 + input.mods * 0.004 + (input.gc === 'zgc' ? 1 : 0);
  // What the OS (and, on a shared PC, the game and its launcher) keep for themselves.
  // The game client needs more beside a modded server, because the client runs the same mods.
  const game = input.shared ? (server.modded ? 6 : 4) : 0;
  const reserve = (input.os === 'windows' ? 2.5 : 1.5) + game;
  const available = Math.floor(input.ramTotal - reserve - native);
  const wanted = Math.max(2, Math.ceil(need * 1.2));
  // More heap than needed only makes each GC pause longer; 24 GB covers the biggest modpacks.
  const capped = Math.min(wanted, 24);
  let heap = Math.min(capped, available);
  let status = 'ok';
  if (available < 2) {
    status = 'too-small';
    heap = Math.max(1, available);
  } else if (available < Math.ceil(need)) {
    status = 'tight';
  } else if (heap < capped) {
    status = 'limited';
  }
  heap = Math.max(1, heap);
  // A shared PC gives back what the server is not using, so it starts smaller and grows.
  const initial = input.shared ? Math.max(1, Math.min(heap, Math.ceil(heap / 2))) : heap;
  return {
    need: Math.round(need * 10) / 10,
    native: Math.round(native * 10) / 10,
    reserve,
    game,
    available,
    wanted,
    heap,
    initial,
    total: Math.round((heap + native) * 10) / 10,
    status,
  };
}

/** The JVM options, in the order they go on the command line. */
export function jvmFlags(input, memory, java) {
  const flags = [];
  const add = (flag, why) => flags.push({ flag, why });
  add(`-Xms${memory.initial}G`, input.shared ? 'fXmsShared' : 'fXms');
  add(`-Xmx${memory.heap}G`, 'fXmx');
  const preTouch = !input.shared;
  if (input.gc === 'zgc' && java >= 21) {
    add('-XX:+UseZGC', 'fZgc');
    // Generational ZGC is opt-in on Java 21 and the only mode from Java 23; Java 24 ignores the flag with a warning.
    if (java < 23) add('-XX:+ZGenerational', 'fZgen');
    if (preTouch) add('-XX:+AlwaysPreTouch', 'fPreTouch');
    add('-XX:+DisableExplicitGC', 'fExplicitGc');
    add('-XX:+PerfDisableSharedMem', 'fPerf');
  } else {
    // Aikar's flags, as PaperMC's docs publish them. Values in brackets change at 12 GB and more.
    const large = memory.heap >= LARGE_HEAP_GB;
    add('-XX:+UseG1GC', 'fG1');
    add('-XX:+ParallelRefProcEnabled', 'fAikar');
    add('-XX:MaxGCPauseMillis=200', 'fPause');
    add('-XX:+UnlockExperimentalVMOptions', 'fUnlock');
    add('-XX:+DisableExplicitGC', 'fExplicitGc');
    if (preTouch) add('-XX:+AlwaysPreTouch', 'fPreTouch');
    add(`-XX:G1NewSizePercent=${large ? 40 : 30}`, 'fNew');
    add(`-XX:G1MaxNewSizePercent=${large ? 50 : 40}`, 'fNew');
    add(`-XX:G1HeapRegionSize=${large ? 16 : 8}M`, 'fRegion');
    add(`-XX:G1ReservePercent=${large ? 15 : 20}`, 'fAikar');
    add('-XX:G1HeapWastePercent=5', 'fAikar');
    add('-XX:G1MixedGCCountTarget=4', 'fAikar');
    add(`-XX:InitiatingHeapOccupancyPercent=${large ? 20 : 15}`, 'fIhop');
    add('-XX:G1MixedGCLiveThresholdPercent=90', 'fAikar');
    add('-XX:G1RSetUpdatingPauseTimePercent=5', 'fAikar');
    add('-XX:SurvivorRatio=32', 'fAikar');
    add('-XX:+PerfDisableSharedMem', 'fPerf');
    add('-XX:MaxTenuringThreshold=1', 'fAikar');
    add('-Dusing.aikars.flags=https://mcflags.emc.gs', 'fMarker');
    add('-Daikars.new.flags=true', 'fMarker');
  }
  if (input.compactHeaders && java >= 25) add('-XX:+UseCompactObjectHeaders', 'fCompact');
  // Plexus's own installer writes this into run.bat and run.sh (Java 23+ warns about sun.misc.Unsafe otherwise).
  if (input.server === 'plexus') add('--sun-misc-unsafe-memory-access=allow', 'fUnsafe');
  return flags;
}

/** View distance from players, mods and CPU. */
export function distances(input) {
  const p = input.players;
  let view = p <= 4 ? 10 : p <= 10 ? 9 : p <= 20 ? 8 : p <= 40 ? 7 : 6;
  if (input.mods > 250) view -= 2;
  else if (input.mods > 100) view -= 1;
  if (input.cpu === 'low') view -= 2;
  if (input.cpu === 'high') view += 1;
  view = clamp(view, 5, 12);
  const simulation = clamp(Math.min(view - 2, 8), 4, 10);
  return { view, simulation };
}

/** server.properties suggestions. Each row: key, value, default, reason key, params. */
export function serverProperties(input, version) {
  const server = SERVERS[input.server];
  const { view, simulation } = distances(input);
  const rows = [];
  const add = (key, value, why, params = {}) =>
    rows.push({ key, value: String(value), default: DEFAULTS[key], why, params });
  add('view-distance', view, 'pView', { players: input.players });
  add('simulation-distance', simulation, 'pSim');
  add('max-players', input.players, 'pMaxPlayers');
  add('network-compression-threshold', input.network === 'lan' ? -1 : 256, input.network === 'lan' ? 'pCompressLan' : 'pCompress');
  add('max-tick-time', server.modded ? -1 : 60000, server.modded ? 'pTickModded' : 'pTick');
  add('allow-flight', server.modded ? 'true' : 'false', server.modded ? 'pFlightModded' : 'pFlight');
  add('spawn-protection', input.audience === 'friends' ? 0 : 16, input.audience === 'friends' ? 'pSpawnFriends' : 'pSpawn');
  add('entity-broadcast-range-percentage', input.players > 30 ? 75 : 100, input.players > 30 ? 'pEntityMany' : 'pEntity');
  if (version.pauseWhenEmpty) add('pause-when-empty-seconds', 60, server.modded ? 'pPauseModded' : 'pPause');
  add('online-mode', 'true', 'pOnline');
  return rows;
}

function quoteJar(jar) {
  return /\s/.test(jar) ? `"${jar}"` : jar;
}

/** Start scripts, or Forge/NeoForge's user_jvm_args.txt. */
export function files(input, flags, java, versionLabel) {
  const server = SERVERS[input.server];
  const line = flags.map((f) => f.flag);
  const about = `Made with tune.plexusmc.net for Minecraft ${versionLabel}. Needs Java ${java} or newer.`;
  if (server.jvmArgsFile) {
    const text = [
      `# ${about}`,
      '# Forge and NeoForge read this file from run.bat / run.sh. Keep those scripts as the installer wrote them.',
      ...line,
      '',
    ].join('\n');
    return [{ name: 'user_jvm_args.txt', text, kind: 'args' }];
  }
  const jar = quoteJar(input.jar || server.jar);
  const command = ['java', ...line, '-jar', jar, 'nogui'].join(' ');
  const bat = ['@echo off', `rem ${about}`, 'cd /d "%~dp0"', `${command} %*`, 'pause', ''].join('\r\n');
  const sh = ['#!/usr/bin/env sh', `# ${about}`, 'cd "$(dirname "$0")"', `exec ${command} "$@"`, ''].join('\n');
  const both = [
    { name: 'run.bat', text: bat, kind: 'windows' },
    { name: 'start.sh', text: sh, kind: 'linux' },
  ];
  return input.os === 'windows' ? both : both.reverse();
}

/** Warnings and tips. */
export function notes(input, memory, java) {
  const out = [];
  const add = (level, key, params = {}) => out.push({ level, key, params });
  if (memory.status === 'too-small') add('stop', 'nTooSmall', { total: input.ramTotal, reserve: memory.reserve });
  else if (memory.status === 'tight') add('warn', 'nTight', { need: Math.ceil(memory.need), available: memory.available });
  else if (memory.status === 'limited') add('info', 'nLimited', { wanted: memory.wanted, heap: memory.heap });
  add('info', 'nJava', { java });
  if (input.shared) add('info', 'nShared', { game: memory.game });
  if (input.gc === 'zgc' && java < 21) add('warn', 'nZgcOld');
  if (input.gc === 'zgc' && java >= 21) add('info', 'nZgc');
  if (input.compactHeaders && java < 25) add('warn', 'nCompactOld');
  if (SERVERS[input.server].jvmArgsFile) add('info', 'nForgeArgs');
  if (input.server === 'vanilla') add('tip', 'tVanilla');
  if (input.server === 'paper') add('tip', 'tPaper');
  if (input.server === 'fabric') add('tip', 'tFabric');
  if (input.server === 'forge' || input.server === 'plexus') add('tip', 'tForge');
  add('tip', 'tPregen');
  add('tip', 'tSpark');
  if (input.audience === 'public') add('warn', 'nPublic');
  return out;
}

/** Everything the page shows, from the form's values. */
export function recommend(raw) {
  const input = normalize(raw);
  const version = VERSIONS.find((v) => v.id === input.version);
  const java = javaFor(input);
  const memory = memoryPlan(input);
  const flags = jvmFlags(input, memory, java);
  return {
    input,
    version,
    java,
    memory,
    flags,
    properties: serverProperties(input, version),
    files: files(input, flags, java, version.label.replace(' – ', '-')),
    notes: notes(input, memory, java),
  };
}

/* ---------- server.properties merging ---------- */

const KEY_LINE = /^\s*([^#!=:\s][^=:]*?)\s*[=:]\s?(.*)$/;

/** Reads key=value lines. Comments and blank lines are skipped. */
export function parseProperties(text) {
  const map = new Map();
  for (const line of String(text).split(/\r?\n/)) {
    const m = KEY_LINE.exec(line);
    if (m) map.set(m[1].trim(), m[2]);
  }
  return map;
}

/**
 * Applies the suggested rows to an existing server.properties. Every other line (comments, motd, seeds, RCON
 * settings) stays exactly as it was. Keys the file does not have are added at the end.
 * Returns { text, changes: [{ key, from, to }] } where from is null for added keys.
 */
export function mergeProperties(text, rows) {
  const eol = /\r\n/.test(text) ? '\r\n' : '\n';
  const lines = String(text).split(/\r?\n/);
  if (lines.length && lines[lines.length - 1] === '') lines.pop();
  const wanted = new Map(rows.map((r) => [r.key, r.value]));
  const seen = new Set();
  const changes = [];
  const out = lines.map((line) => {
    const m = KEY_LINE.exec(line);
    if (!m) return line;
    const key = m[1].trim();
    if (!wanted.has(key) || seen.has(key)) return line;
    seen.add(key);
    const from = m[2].trim();
    const to = wanted.get(key);
    if (from === to) return line;
    changes.push({ key, from, to });
    return `${key}=${to}`;
  });
  for (const [key, to] of wanted) {
    if (seen.has(key)) continue;
    changes.push({ key, from: null, to });
    out.push(`${key}=${to}`);
  }
  return { text: out.join(eol) + eol, changes };
}

/** Only the suggested keys, for people with no file to paste. */
export function propertiesSnippet(rows) {
  return rows.map((r) => `${r.key}=${r.value}`).join('\n') + '\n';
}
