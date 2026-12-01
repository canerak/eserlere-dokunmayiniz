// Draws the tutanak as a 1080 by 1350 picture (a 4:5 post): typed report on paper, the last moment of the
// recording clipped on as evidence, and a stamp.

const W = 1080, H = 1350, INK = '#1d1b18', PAPER = '#f2eee6', RED = '#b3332b';
const TYPE = '"American Typewriter", "Courier New", Courier, monospace';
const MAX_ROWS = 5, TOP = 250, BOTTOM = 250;   // BOTTOM keeps room for the stamp and the signature line

function wrap(ctx, text, width) {
  const out = [];
  let line = '';
  for (const word of text.split(' ')) {
    const next = line ? line + ' ' + word : word;
    if (ctx.measureText(next).width > width && line) { out.push(line); line = word; } else line = next;
  }
  if (line) out.push(line);
  return out;
}

function spaced(ctx, text, x, y, gap) {
  let cx = x - (ctx.measureText(text).width + gap * (text.length - 1)) / 2;
  for (const ch of text) { ctx.fillText(ch, cx, y); cx += ctx.measureText(ch).width + gap; }
}

/** `report` from reportLines, `photo` a canvas or image of the last moment (may be null). Returns a canvas. */
export function drawReport(report, photo) {
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const g = c.getContext('2d');
  g.fillStyle = PAPER; g.fillRect(0, 0, W, H);
  g.fillStyle = INK; g.textBaseline = 'alphabetic'; g.textAlign = 'left';

  g.font = `bold 66px ${TYPE}`; spaced(g, report.title, W / 2, 132, 18);
  g.font = `30px ${TYPE}`; g.textAlign = 'center'; g.fillText(report.subtitle, W / 2, 182); g.textAlign = 'left';
  g.fillRect(90, 210, W - 180, 2);

  // the text is laid out first; the photo gets the height that is left, up to 500
  const rows = report.lines.filter((l) => l.includes(': ') && /dokunuş/.test(l));
  const head = report.lines.filter((l) => !rows.includes(l) && l);
  const shown = rows.slice(0, MAX_ROWS), more = rows.length - shown.length;
  g.font = `26px ${TYPE}`;
  const closing = wrap(g, report.closing, W - 180);
  const textHeight = 56 + head.length * 44 + 12 + (shown.length + (more > 0 ? 1 : 0)) * 44 + 20 + closing.length * 38;
  const room = Math.max(200, Math.min(500, H - BOTTOM - TOP - textHeight - 68));

  let y = TOP;
  if (photo && photo.width) {
    // the photo is held slightly askew like a print clipped to the file
    const k = Math.min(760 / photo.width, room / photo.height), pw = photo.width * k, ph = photo.height * k;
    g.save();
    g.translate(W / 2, y + ph / 2 + 14); g.rotate(-0.02);
    g.shadowColor = 'rgba(0,0,0,.22)'; g.shadowBlur = 18; g.shadowOffsetY = 6;
    g.fillStyle = '#fff'; g.fillRect(-pw / 2 - 14, -ph / 2 - 14, pw + 28, ph + 28);
    g.shadowColor = 'transparent';
    g.drawImage(photo, -pw / 2, -ph / 2, pw, ph);
    g.restore();
    y += ph + 28 + 40;
    g.fillStyle = INK; g.font = `24px ${TYPE}`; g.fillText('Ek-1: Olay anı', 90, y); y += 56;
  }

  g.font = `30px ${TYPE}`;
  for (const l of head) { g.fillText(l, 90, y); y += 44; }
  y += 12;
  shown.forEach((l, i) => { g.fillText(`${i + 1}. ${l}`, 90, y); y += 44; });
  if (more > 0) { g.fillText(`   ve ${more} eser daha`, 90, y); y += 44; }

  y += 20;
  g.font = `26px ${TYPE}`;
  for (const l of closing) { g.fillText(l, 90, y); y += 38; }

  g.font = `24px ${TYPE}`;
  g.fillText('Tanzim eden: Bekçi', 90, H - 90);
  g.textAlign = 'right'; g.fillText('İmza: ________', W - 90, H - 90); g.textAlign = 'left';

  // the stamp, sized to its word, below the text and clear of the signature line
  const touched = /toplam \d+ kez/.test(report.closing), word = touched ? 'DOKUNULDU' : 'TEMİZ';
  g.font = `bold 46px ${TYPE}`;
  const sw = g.measureText(word).width + 64, sh = 100;
  g.save();
  g.translate(W - 90 - sw / 2 - 16, Math.min(H - 175 - sh / 2, y + 30 + sh / 2)); g.rotate(-0.12); g.globalAlpha = 0.82;
  g.strokeStyle = RED; g.fillStyle = RED; g.lineWidth = 6;
  g.strokeRect(-sw / 2, -sh / 2, sw, sh); g.lineWidth = 2; g.strokeRect(-sw / 2 + 10, -sh / 2 + 10, sw - 20, sh - 20);
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText(word, 0, 3);
  g.restore();
  return c;
}
