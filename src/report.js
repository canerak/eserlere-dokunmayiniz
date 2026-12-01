// The "tutanak": while recording, what happened to each frame is counted; when recording stops it is written up
// as a mock official report. Pure: report-card.js draws it.

export const createTally = () => ({ frames: {}, present: {} });

/** One drawn frame's worth of what a frame saw: a finger over it, a pop, a note. A finger arriving is a touch. */
export function observe(t, name, { finger = false, pop = false, note = false }) {
  if (finger && !t.present[name]) bump(t, name, 'touches');
  t.present[name] = finger;
  if (pop) bump(t, name, 'pops');
  if (note) bump(t, name, 'notes');
}

function bump(t, name, key) {
  const f = t.frames[name] || (t.frames[name] = { touches: 0, pops: 0, notes: 0 });
  f[key]++;
}

/** "38 sn", "1 dk 44 sn", "2 dk". */
export function duration(ms) {
  const s = Math.max(1, Math.round(ms / 1000)), m = Math.floor(s / 60), r = s % 60;
  return m ? (r ? `${m} dk ${r} sn` : `${m} dk`) : `${r} sn`;
}

/** The report's text: title, numbered lines and the closing sentence. */
export function reportLines(t, { started, ended, timeZone }) {
  const when = new Intl.DateTimeFormat('tr-TR', { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone }).format(started);
  const rows = Object.entries(t.frames).sort((a, b) => b[1].touches - a[1].touches || b[1].pops - a[1].pops);
  const lines = [`Tarih: ${when}`, `Süre: ${duration(ended - started)}`, `Olay yeri: ${rows.length ? rows.length + ' eser' : 'duvar'}`, ''];
  for (const [name, f] of rows) {
    const parts = [`${f.touches} dokunuş`];
    if (f.pops) parts.push(`${f.pops} patlama`);
    if (f.notes) parts.push(`${f.notes} nota`);
    lines.push(`${name}: ${parts.join(', ')}`);
  }
  const total = rows.reduce((s, [, f]) => s + f.touches, 0);
  const closing = total
    ? `İşbu tutanak, uyarıya rağmen eserlere toplam ${total} kez dokunulduğunu tespit etmek üzere düzenlenmiştir.`
    : 'Kayıt süresince eserlere dokunulmamıştır. Ziyaretçiye teşekkür edilir.';
  return { title: 'TUTANAK', subtitle: 'Eserlere Dokunmayınız!', lines, closing };
}
