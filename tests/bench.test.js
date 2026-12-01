import test from 'node:test';
import assert from 'node:assert/strict';
import { PHASES, runBench, formatBench } from '../src/bench.js';

function fakeHooks() {
  const log = [];
  let n = 0;
  return {
    log,
    apply: async (p) => { log.push(p ? 'apply:' + p.name : 'restore'); },
    wait: async (ms) => { log.push('wait:' + ms); },
    // every sample reports 100 frames in 4 s, numbered so the warm-up one can be told apart
    sample: () => { n++; log.push('sample:' + n); return { frames: 100, elapsed: 4000, loopMs: n, handMs: 5, segMs: 7 }; },
  };
}

test('each phase is switched on, warmed up, then measured, and the app is restored at the end', async () => {
  const h = fakeHooks();
  await runBench({ ...h, phaseMs: 4000 });
  assert.deepEqual(h.log.slice(0, 5), ['apply:' + PHASES[0].name, 'wait:600', 'sample:1', 'wait:4000', 'sample:2']);
  assert.equal(h.log.at(-1), 'restore');
  assert.equal(h.log.filter((l) => l.startsWith('apply:')).length, PHASES.length);
});

test('the numbers come from the measured sample, not the warm-up one', async () => {
  const rows = await runBench({ ...fakeHooks(), phaseMs: 4000 });
  assert.equal(rows.length, PHASES.length);
  assert.equal(rows[0].loopMs, 2);
  assert.equal(rows[0].fps, 25);
  assert.equal(rows[3].name, PHASES[3].name);
});

test('the app is restored even when a phase fails', async () => {
  const h = fakeHooks();
  h.sample = () => { throw new Error('camera gone'); };
  await assert.rejects(runBench({ ...h, phaseMs: 10 }), /camera gone/);
  assert.equal(h.log.at(-1), 'restore');
});

test('the table lists every phase with its frame rate', () => {
  const text = formatBench([{ name: 'a', fps: 29.6, loopMs: 12.34, handMs: 8, segMs: 0 }], '720x1280');
  assert.match(text, /720x1280/);
  assert.match(text, /a\s+30\s+12\.3/);
});
