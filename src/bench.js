// "Ölç": turn the parts of the pipeline on one after another and time each, so a slow phone shows where it is slow.

export const PHASES = [
  { name: 'yalnız çizim', hand: false, seg: false, clip: false, rec: false },
  { name: '+ el takibi', hand: true, seg: false, clip: false, rec: false },
  { name: '+ kişi maskesi', hand: true, seg: true, clip: false, rec: false },
  { name: '+ klip oynarken', hand: true, seg: true, clip: true, rec: false },
  { name: '+ kayıt', hand: true, seg: true, clip: true, rec: true },
];

/**
 * @param apply  async (phase | null): switch the app to a phase; null puts it back as it was
 * @param sample (): {frames, elapsed, loopMs, handMs, segMs} since the previous call
 * @param wait   async (ms)
 */
export async function runBench({ apply, sample, wait, phaseMs = 4000, onPhase }) {
  const rows = [];
  try {
    for (const phase of PHASES) {
      if (onPhase) onPhase(phase.name);
      await apply(phase);
      await wait(600);          // let the phase settle,
      sample();                 // and throw that part away
      await wait(phaseMs);
      const s = sample();
      rows.push({ name: phase.name, fps: s.elapsed > 0 ? s.frames / (s.elapsed / 1000) : 0, loopMs: s.loopMs, handMs: s.handMs, segMs: s.segMs });
    }
  } finally {
    await apply(null);
  }
  return rows;
}

export function formatBench(rows, info) {
  const pad = (v, n) => String(v).padStart(n);
  const lines = [info, '', 'aşama              kare/sn  döngü ms   el ms  maske ms'];
  for (const r of rows) {
    lines.push(r.name.padEnd(17) + pad(Math.round(r.fps), 8) + pad(r.loopMs.toFixed(1), 10) + pad(r.handMs.toFixed(1), 8) + pad(r.segMs.toFixed(1), 10));
  }
  return lines.join('\n');
}
