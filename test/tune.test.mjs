import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  recommend,
  memoryPlan,
  normalize,
  distances,
  parseProperties,
  mergeProperties,
  javaFor,
} from '../site/js/tune.js';
import { TEXT } from '../site/js/i18n.js';

const flagsOf = (r) => r.flags.map((f) => f.flag);

test('small friends server on a dedicated PC gets Aikar flags with Xms = Xmx', () => {
  const r = recommend({ server: 'paper', version: '1.21', ramTotal: 16, shared: false, os: 'linux', players: 5 });
  assert.equal(r.memory.heap, 3);
  assert.equal(r.memory.initial, 3);
  const f = flagsOf(r);
  assert.ok(f.includes('-Xms3G') && f.includes('-Xmx3G'));
  assert.ok(f.includes('-XX:+UseG1GC'));
  assert.ok(f.includes('-XX:+AlwaysPreTouch'));
  assert.ok(f.includes('-XX:G1HeapRegionSize=8M'));
  assert.equal(r.java, 21);
});

test('12 GB heap and more switches to the large Aikar variant', () => {
  const r = recommend({ server: 'forge', version: '1.20', ramTotal: 32, shared: false, os: 'linux', players: 10, mods: 400 });
  assert.ok(r.memory.heap >= 12, `heap ${r.memory.heap}`);
  const f = flagsOf(r);
  for (const want of ['-XX:G1NewSizePercent=40', '-XX:G1MaxNewSizePercent=50', '-XX:G1HeapRegionSize=16M', '-XX:G1ReservePercent=15', '-XX:InitiatingHeapOccupancyPercent=20']) {
    assert.ok(f.includes(want), want);
  }
});

test('shared PC starts smaller and skips AlwaysPreTouch', () => {
  const r = recommend({ server: 'fabric', version: '26', ramTotal: 32, shared: true, players: 4, mods: 80 });
  assert.ok(r.memory.initial < r.memory.heap);
  assert.ok(!flagsOf(r).includes('-XX:+AlwaysPreTouch'));
});

test('not enough RAM is reported, never a negative heap', () => {
  const r = recommend({ server: 'forge', ramTotal: 8, shared: true, os: 'windows', players: 5, mods: 200 });
  assert.equal(r.memory.status, 'too-small');
  assert.ok(r.memory.heap >= 1);
  assert.equal(r.notes[0].key, 'nTooSmall');
});

test('heap never goes past what the PC can give', () => {
  for (const ram of [4, 6, 8, 12, 16, 24, 32, 64]) {
    for (const server of ['vanilla', 'paper', 'fabric', 'forge', 'plexus']) {
      const m = memoryPlan(normalize({ server, ramTotal: ram, players: 20, mods: 150, shared: false }));
      if (m.status !== 'too-small') assert.ok(m.heap <= m.available, `${server} ${ram}`);
      assert.ok(m.heap <= 24);
    }
  }
});

test('Java version follows Minecraft, and Plexus always needs 25', () => {
  assert.equal(javaFor(normalize({ server: 'vanilla', version: '1.20' })), 17);
  assert.equal(javaFor(normalize({ server: 'vanilla', version: '26' })), 25);
  assert.equal(javaFor(normalize({ server: 'plexus', version: '1.20' })), 25);
});

test('ZGC: generational flag only before Java 23', () => {
  const j21 = flagsOf(recommend({ server: 'paper', version: '1.21', gc: 'zgc', ramTotal: 64, shared: false, players: 60 }));
  assert.ok(j21.includes('-XX:+UseZGC') && j21.includes('-XX:+ZGenerational'));
  assert.ok(!j21.includes('-XX:+UseG1GC'));
  const j25 = flagsOf(recommend({ server: 'paper', version: '26', gc: 'zgc', ramTotal: 64, shared: false, players: 60 }));
  assert.ok(j25.includes('-XX:+UseZGC') && !j25.includes('-XX:+ZGenerational'));
  const j17 = flagsOf(recommend({ server: 'paper', version: '1.20', gc: 'zgc', ramTotal: 64, players: 60 }));
  assert.ok(j17.includes('-XX:+UseG1GC'), 'falls back to G1 on Java 17');
});

test('compact object headers only on Java 25', () => {
  assert.ok(flagsOf(recommend({ version: '26', compactHeaders: true })).includes('-XX:+UseCompactObjectHeaders'));
  assert.ok(!flagsOf(recommend({ version: '1.21', compactHeaders: true })).includes('-XX:+UseCompactObjectHeaders'));
});

test('modded servers get max-tick-time -1 and allow-flight true', () => {
  const props = Object.fromEntries(recommend({ server: 'forge', mods: 120 }).properties.map((p) => [p.key, p.value]));
  assert.equal(props['max-tick-time'], '-1');
  assert.equal(props['allow-flight'], 'true');
  const vanilla = Object.fromEntries(recommend({ server: 'vanilla' }).properties.map((p) => [p.key, p.value]));
  assert.equal(vanilla['max-tick-time'], '60000');
});

test('pause-when-empty-seconds only where the version has it', () => {
  const has = (version) => recommend({ version }).properties.some((p) => p.key === 'pause-when-empty-seconds');
  assert.equal(has('1.21'), false);
  assert.equal(has('1.21.2'), true);
  assert.equal(has('26'), true);
});

test('view distance shrinks with players, mods and a slow CPU', () => {
  const few = distances(normalize({ server: 'paper', players: 3 }));
  const many = distances(normalize({ server: 'paper', players: 50 }));
  const heavy = distances(normalize({ server: 'forge', players: 3, mods: 300, cpu: 'low' }));
  assert.ok(few.view > many.view);
  assert.ok(heavy.view < few.view);
  assert.ok(heavy.view >= 5 && heavy.simulation >= 4);
  assert.ok(few.simulation <= few.view);
});

test('Forge and NeoForge get user_jvm_args.txt, others get scripts', () => {
  const forge = recommend({ server: 'forge' });
  assert.deepEqual(forge.files.map((f) => f.name), ['user_jvm_args.txt']);
  assert.ok(!forge.files[0].text.includes('-jar'));
  const plexus = recommend({ server: 'plexus', os: 'linux' });
  assert.deepEqual(plexus.files.map((f) => f.name), ['start.sh', 'run.bat']);
  assert.match(plexus.files[0].text, /exec java .* --sun-misc-unsafe-memory-access=allow -jar plexusmodloader-server\.jar nogui/);
  assert.match(plexus.files[1].text, /\r\n/);
  const custom = recommend({ server: 'fabric', jar: 'my server.jar' });
  assert.match(custom.files[0].text, /-jar "my server\.jar" nogui/);
});

test('merging keeps every other line and reports changes', () => {
  const existing = '#Minecraft server properties\r\nmotd=\\uD55C\\uAD6D\r\nview-distance=12\r\nmax-players=6\r\nlevel-seed=123\r\n';
  const rows = recommend({ server: 'paper', players: 6, ramTotal: 16 }).properties;
  const { text, changes } = mergeProperties(existing, rows);
  assert.ok(text.startsWith('#Minecraft server properties\r\nmotd=\\uD55C\\uAD6D\r\n'));
  assert.ok(text.includes('level-seed=123\r\n'));
  assert.ok(!changes.some((c) => c.key === 'max-players'), 'unchanged key not listed');
  const view = changes.find((c) => c.key === 'view-distance');
  assert.equal(view.from, '12');
  assert.ok(changes.some((c) => c.key === 'online-mode' && c.from === null));
  assert.equal(parseProperties(text).get('level-seed'), '123');
  assert.ok(text.endsWith('\r\n'));
});

test('every reason and note key has Korean and English text', () => {
  const keys = new Set();
  const inputs = [];
  for (const server of ['vanilla', 'paper', 'fabric', 'forge', 'plexus'])
    for (const version of ['1.20', '1.21', '1.21.2', '26'])
      for (const gc of ['g1', 'zgc'])
        for (const ramTotal of [4, 16, 64])
          inputs.push({ server, version, gc, ramTotal, compactHeaders: true, audience: 'public', network: 'lan', players: 40, mods: 120, shared: ramTotal === 16 });
  for (const input of inputs) {
    const r = recommend(input);
    r.flags.forEach((f) => keys.add(f.why));
    r.properties.forEach((p) => keys.add(p.why));
    r.notes.forEach((n) => keys.add(n.key));
  }
  for (const k of keys) {
    assert.ok(TEXT.ko[k], `ko ${k}`);
    assert.ok(TEXT.en[k], `en ${k}`);
  }
  assert.deepEqual(Object.keys(TEXT.ko).sort(), Object.keys(TEXT.en).sort());
});
