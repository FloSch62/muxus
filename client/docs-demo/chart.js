// The chart the sample shell draws, sent the way a program on the host would
// send it: a PNG in kitty graphics escapes.
const ROLLOUT = 0.46;

/** p95 in ms: noisy and slow, then faster once the new release takes over. */
function latency(t) {
  const noise = Math.sin(t * 61) * 5 + Math.sin(t * 143 + 1) * 4 + Math.sin(t * 27) * 6;
  const after = 1 / (1 + Math.exp(-(t - ROLLOUT - 0.05) * 60));
  return (186 + noise * 1.5) * (1 - after) + (92 + noise * 0.6) * after;
}

/** Drawn at twice the size it is shown at, so the labels stay sharp and readable. */
function draw(release, width, height) {
  const canvas = document.createElement('canvas');
  canvas.width = width * 2;
  canvas.height = height * 2;
  const g = canvas.getContext('2d');
  g.scale(2, 2);
  const plot = { left: 50, right: width - 14, top: 36, bottom: height - 26 };
  const x = t => plot.left + t * (plot.right - plot.left);
  const y = ms => plot.bottom - ms / 240 * (plot.bottom - plot.top);
  const text = (value, left, top, color, align = 'left', weight = 500) => {
    g.font = weight + " 11.5px 'Inter Variable', sans-serif";
    g.textAlign = align;
    g.fillStyle = color;
    g.fillText(value, left, top);
  };

  g.fillStyle = '#17181c';
  g.fillRect(0, 0, width, height);
  text('edge, p95 latency', 12, 21, '#f0f1f5', 'left', 600);
  for (const ms of [0, 60, 120, 180, 240]) {
    g.fillStyle = '#ffffff14';
    g.fillRect(plot.left, Math.round(y(ms)), plot.right - plot.left, 1);
    text(ms + (ms ? '' : ' ms'), plot.left - 7, y(ms) + 4, '#8d919f', 'right');
  }
  const times = width < 440 ? ['09:30', '09:40', '09:50'] : ['09:30', '09:35', '09:40', '09:45', '09:50'];
  times.forEach((time, i, all) => {
    text(time, x(i / (all.length - 1)), height - 8, '#8d919f', i === 0 ? 'left' : i === all.length - 1 ? 'right' : 'center');
  });

  const line = new Path2D();
  for (let i = 0; i <= 480; i++) line.lineTo(x(i / 480), y(latency(i / 480)));
  const area = new Path2D(line);
  area.lineTo(x(1), y(0));
  area.lineTo(x(0), y(0));
  g.fillStyle = '#56b6f726';
  g.fill(area);
  g.strokeStyle = '#56b6f7';
  g.lineWidth = 2;
  g.lineJoin = 'round';
  g.stroke(line);

  g.strokeStyle = '#f0f1f5a0';
  g.lineWidth = 1;
  g.setLineDash([3, 3]);
  g.stroke(new Path2D('M' + x(ROLLOUT) + ' ' + plot.top + 'V' + plot.bottom));
  text(release + ' rolled out', x(ROLLOUT) + 7, plot.top + 11, '#f0f1f5');
  return canvas.toDataURL('image/png').split(',')[1];
}

export function chart(release, size) {
  const columns = Math.min(76, Math.max(6, size.cols - 3), Math.max(6, (size.rows - 5) * 5));
  const rows = Math.round(columns / 4.9);
  const parts = draw(release, columns * 8.4, rows * 17).match(/.{1,4096}/g);
  return parts.map((part, i) => {
    const head = i ? '' : 'a=T,f=100,q=2,c=' + columns + ',r=' + rows + ',';
    return '\x1b_G' + head + 'm=' + (i < parts.length - 1 ? 1 : 0) + ';' + part + '\x1b\\';
  }).join('');
}
