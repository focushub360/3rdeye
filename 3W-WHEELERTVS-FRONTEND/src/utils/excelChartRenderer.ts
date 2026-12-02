/**
 * Renders crisp high-DPI PNG chart images via offscreen HTML5 Canvas
 * for embedding into ExcelJS (.xlsx) workbooks.
 */

function canvasToBase64Png(canvas: HTMLCanvasElement): string {
  const dataUrl = canvas.toDataURL('image/png');
  return dataUrl.replace(/^data:image\/png;base64,/, '');
}

export function renderDonutChartPng(opts: {
  title: string;
  directOk: number;
  reworkAccepted: number;
  rework: number;
  rejected: number;
}): string {
  const w = 520;
  const h = 280;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = '#d1d5db';
  ctx.lineWidth = 2;
  ctx.strokeRect(1, 1, w - 2, h - 2);

  // Title
  ctx.fillStyle = '#111827';
  ctx.font = 'bold 16px Arial';
  ctx.textAlign = 'center';
  ctx.fillText(opts.title, w / 2, 26);

  const slices = [
    { label: 'Direct Ok', value: opts.directOk, color: '#22c55e' },
    { label: 'Rework Accepted', value: opts.reworkAccepted, color: '#3b82f6' },
    { label: 'Rework', value: opts.rework, color: '#f59e0b' },
    { label: 'Rejected', value: opts.rejected, color: '#ef4444' }
  ];
  const total = slices.reduce((s, x) => s + x.value, 0);

  const cx = 155;
  const cy = 155;
  const outerR = 88;
  const innerR = 52;

  if (total > 0) {
    let startAngle = -Math.PI / 2;
    for (const s of slices) {
      if (s.value <= 0) continue;
      const angle = (s.value / total) * Math.PI * 2;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.arc(cx, cy, outerR, startAngle, startAngle + angle);
      ctx.closePath();
      ctx.fillStyle = s.color;
      ctx.fill();
      startAngle += angle;
    }
  } else {
    ctx.beginPath();
    ctx.arc(cx, cy, outerR, 0, Math.PI * 2);
    ctx.fillStyle = '#e5e7eb';
    ctx.fill();
  }

  // Donut hole
  ctx.beginPath();
  ctx.arc(cx, cy, innerR, 0, Math.PI * 2);
  ctx.fillStyle = '#ffffff';
  ctx.fill();

  // Center text
  const accepted = opts.directOk + opts.reworkAccepted;
  ctx.fillStyle = '#111827';
  ctx.font = 'bold 24px Arial';
  ctx.textAlign = 'center';
  ctx.fillText(accepted.toLocaleString(), cx, cy + 4);
  ctx.fillStyle = '#6b7280';
  ctx.font = 'bold 10px Arial';
  ctx.fillText('ACCEPTED', cx, cy + 20);

  // Legend
  let ly = 86;
  const lx = 285;
  for (const s of slices) {
    ctx.fillStyle = s.color;
    ctx.fillRect(lx, ly - 10, 12, 12);
    ctx.fillStyle = '#1f2937';
    ctx.font = '13px Arial';
    ctx.textAlign = 'left';
    const pct = total > 0 ? ((s.value / total) * 100).toFixed(1) : '0.0';
    ctx.fillText(`${s.label}: ${s.value.toLocaleString()} (${pct}%)`, lx + 20, ly);
    ly += 34;
  }

  return canvasToBase64Png(canvas);
}

export function renderDayTrendChartPng(opts: {
  title: string;
  dailyTotals: Record<number, number>;
}): string {
  const w = 680;
  const h = 230;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = '#9ca3af';
  ctx.lineWidth = 1.5;
  ctx.strokeRect(1, 1, w - 2, h - 2);

  // Header
  ctx.fillStyle = '#111827';
  ctx.font = 'bold 13px Arial';
  ctx.textAlign = 'left';
  ctx.fillText(`${opts.title} — Day wise Trend`, 16, 22);
  ctx.fillStyle = '#1d4ed8';
  ctx.textAlign = 'right';
  ctx.fillText('UOM: No of defects', w - 16, 22);

  const padL = 44;
  const padR = 18;
  const padT = 36;
  const padB = 38;
  const plotW = w - padL - padR;
  const plotH = h - padT - padB;

  const days = Array.from({ length: 31 }, (_, i) => i + 1);
  const vals = days.map(d => Number(opts.dailyTotals?.[d] || 0));
  const maxVal = Math.max(...vals, 5);

  // Axes
  ctx.strokeStyle = '#111827';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(padL, padT);
  ctx.lineTo(padL, padT + plotH);
  ctx.lineTo(padL + plotW, padT + plotH);
  ctx.stroke();

  // Y-axis ticks
  ctx.fillStyle = '#374151';
  ctx.font = '10px Arial';
  ctx.textAlign = 'right';
  for (let i = 0; i <= 4; i++) {
    const v = Math.round((maxVal * i) / 4);
    const y = padT + plotH - (i / 4) * plotH;
    ctx.fillText(String(v), padL - 6, y + 3);
  }

  // Line
  const pts = vals.map((v, idx) => ({
    x: padL + (idx / 30) * plotW,
    y: padT + plotH - (v / maxVal) * plotH,
    v,
    d: idx + 1
  }));

  ctx.strokeStyle = '#ef4444';
  ctx.lineWidth = 2.2;
  ctx.beginPath();
  pts.forEach((p, idx) => {
    if (idx === 0) ctx.moveTo(p.x, p.y);
    else ctx.lineTo(p.x, p.y);
  });
  ctx.stroke();

  // Dots + labels + X-axis
  for (const p of pts) {
    ctx.fillStyle = '#111827';
    ctx.beginPath();
    ctx.arc(p.x, p.y, 2.5, 0, Math.PI * 2);
    ctx.fill();

    if (p.v > 0) {
      ctx.font = 'bold 10px Arial';
      ctx.textAlign = 'center';
      ctx.fillText(String(p.v), p.x, p.y - 7);
    }

    ctx.fillStyle = '#374151';
    ctx.font = '10px Arial';
    ctx.textAlign = 'center';
    ctx.fillText(String(p.d), p.x, padT + plotH + 14);
  }

  ctx.fillStyle = '#111827';
  ctx.font = 'bold 11px Arial';
  ctx.textAlign = 'center';
  ctx.fillText('Day wise Trend', padL + plotW / 2, h - 6);

  return canvasToBase64Png(canvas);
}

export function renderParetoChartPng(opts: {
  title: string;
  monthLabel: string;
  topDefects: Array<{ name: string; qty: number }>;
}): string {
  const w = 680;
  const h = 230;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = '#9ca3af';
  ctx.lineWidth = 1.5;
  ctx.strokeRect(1, 1, w - 2, h - 2);

  ctx.fillStyle = '#374151';
  ctx.font = 'bold 14px Arial';
  ctx.textAlign = 'center';
  ctx.fillText(`Top Defect Pareto (${opts.title}) - ${opts.monthLabel}`, w / 2, 24);

  const padL = 40;
  const padR = 16;
  const padT = 40;
  const padB = 48;
  const plotW = w - padL - padR;
  const plotH = h - padT - padB;

  const list = (opts.topDefects || []).slice(0, 10);
  const maxVal = Math.max(...list.map(t => t.qty), 5);

  ctx.strokeStyle = '#111827';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(padL, padT);
  ctx.lineTo(padL, padT + plotH);
  ctx.lineTo(padL + plotW, padT + plotH);
  ctx.stroke();

  if (list.length === 0) {
    ctx.fillStyle = '#6b7280';
    ctx.font = '12px Arial';
    ctx.fillText('No defects recorded in this period', w / 2, padT + plotH / 2);
    return canvasToBase64Png(canvas);
  }

  const slotW = plotW / list.length;
  const barW = Math.min(34, slotW * 0.55);

  list.forEach((item, idx) => {
    const x = padL + idx * slotW + (slotW - barW) / 2;
    const barH = (item.qty / maxVal) * plotH;
    const y = padT + plotH - barH;

    ctx.fillStyle = '#ef4444';
    ctx.fillRect(x, y, barW, barH);

    ctx.fillStyle = '#111827';
    ctx.font = 'bold 11px Arial';
    ctx.textAlign = 'center';
    ctx.fillText(String(item.qty), x + barW / 2, y - 5);

    ctx.fillStyle = '#374151';
    ctx.font = '9.5px Arial';
    const shortName = item.name.length > 12 ? `${item.name.slice(0, 11)}…` : item.name;
    ctx.fillText(shortName, x + barW / 2, padT + plotH + 14);
  });

  return canvasToBase64Png(canvas);
}

export function renderUnitEfficiencyChartPng(opts: {
  title: string;
  dailyEfficiency: Array<{ date: string; total: number; dispatched: number; rejected: number; directOk: number }>;
}): string {
  const w = 1120;
  const h = 290;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, w, h);

  ctx.fillStyle = '#374151';
  ctx.font = 'bold 16px Arial';
  ctx.textAlign = 'center';
  ctx.fillText(`${opts.title} Unit Efficiency %`, w / 2, 24);

  const list = (opts.dailyEfficiency || []).slice(-22);
  const padL = 48;
  const padR = 48;
  const padT = 44;
  const padB = 64;
  const plotW = w - padL - padR;
  const plotH = h - padT - padB;

  if (list.length === 0) {
    ctx.fillStyle = '#6b7280';
    ctx.font = '13px Arial';
    ctx.fillText('No inspection data in this period', w / 2, padT + plotH / 2);
    return canvasToBase64Png(canvas);
  }

  const maxTotal = Math.max(...list.map(d => d.total), 10);

  // Left & Right Axes
  ctx.strokeStyle = '#9ca3af';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(padL, padT);
  ctx.lineTo(padL, padT + plotH);
  ctx.lineTo(padL + plotW, padT + plotH);
  ctx.lineTo(padL + plotW, padT);
  ctx.stroke();

  // Y-axis ticks (Left: count, Right: %)
  ctx.fillStyle = '#4b5563';
  ctx.font = '10px Arial';
  for (let i = 0; i <= 5; i++) {
    const y = padT + plotH - (i / 5) * plotH;
    ctx.textAlign = 'right';
    ctx.fillText(String(Math.round((maxTotal * i) / 5)), padL - 6, y + 3);
    ctx.textAlign = 'left';
    ctx.fillText(`${i * 20}%`, padL + plotW + 6, y + 3);
  }

  const slotW = plotW / list.length;
  const barW = Math.min(28, slotW * 0.45);
  const directPts: Array<{ x: number; y: number; pct: number }> = [];
  const rejPts: Array<{ x: number; y: number; pct: number }> = [];

  list.forEach((d, idx) => {
    const cx = padL + idx * slotW + slotW / 2;
    const barH = (d.total / maxTotal) * plotH;
    const by = padT + plotH - barH;

    // Grey Total Inspection bar
    ctx.fillStyle = '#9ca3af';
    ctx.fillRect(cx - barW / 2, by, barW, barH);

    // Count inside/above bar
    ctx.fillStyle = '#111827';
    ctx.font = 'bold 10px Arial';
    ctx.textAlign = 'center';
    ctx.fillText(String(d.total), cx, Math.min(by + 14, padT + plotH - 4));

    const dispPct = d.total > 0 ? Math.round((d.dispatched / d.total) * 100) : 0;
    const dirPct = d.total > 0 ? Math.round((d.directOk / d.total) * 100) : 0;
    const rjPct = d.total > 0 ? Math.round((d.rejected / d.total) * 100) : 0;

    ctx.fillStyle = '#1f2937';
    ctx.font = 'bold 10px Arial';
    ctx.fillText(`${dispPct}%`, cx, by - 6);

    directPts.push({ x: cx, y: padT + plotH - (Math.min(dirPct, 100) / 100) * plotH, pct: dirPct });
    rejPts.push({ x: cx, y: padT + plotH - (Math.min(rjPct, 100) / 100) * plotH, pct: rjPct });

    // Date label
    ctx.save();
    ctx.translate(cx, padT + plotH + 10);
    ctx.rotate(-Math.PI / 6);
    ctx.fillStyle = '#374151';
    ctx.font = '9.5px Arial';
    ctx.textAlign = 'right';
    ctx.fillText(d.date, 0, 0);
    ctx.restore();
  });

  // Direct Pass % Green Line
  ctx.strokeStyle = '#65a30d';
  ctx.lineWidth = 2;
  ctx.beginPath();
  directPts.forEach((p, idx) => (idx === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
  ctx.stroke();
  directPts.forEach(p => {
    ctx.fillStyle = '#ffffff';
    ctx.strokeStyle = '#65a30d';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(p.x, p.y, 3, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#4d7c0f';
    ctx.font = 'bold 9.5px Arial';
    ctx.textAlign = 'center';
    ctx.fillText(`${p.pct}%`, p.x, p.y - 7);
  });

  // Rejection % Red Line
  ctx.strokeStyle = '#b91c1c';
  ctx.lineWidth = 1.8;
  ctx.beginPath();
  rejPts.forEach((p, idx) => (idx === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
  ctx.stroke();
  rejPts.forEach(p => {
    ctx.fillStyle = '#b91c1c';
    ctx.font = 'bold 9px Arial';
    ctx.textAlign = 'center';
    ctx.fillText(`${p.pct}%`, p.x + 10, p.y - 3);
  });

  // Legend
  const legY = h - 10;
  ctx.font = '11px Arial';
  ctx.textAlign = 'left';
  ctx.fillStyle = '#9ca3af'; ctx.fillRect(w / 2 - 210, legY - 9, 14, 9);
  ctx.fillStyle = '#374151'; ctx.fillText('Total Inspection', w / 2 - 190, legY);
  ctx.fillStyle = '#3b82f6'; ctx.fillRect(w / 2 - 80, legY - 9, 14, 9);
  ctx.fillStyle = '#374151'; ctx.fillText('Dispatch %', w / 2 - 60, legY);
  ctx.strokeStyle = '#65a30d'; ctx.lineWidth = 2.5;
  ctx.beginPath(); ctx.moveTo(w / 2 + 20, legY - 4); ctx.lineTo(w / 2 + 38, legY - 4); ctx.stroke();
  ctx.fillStyle = '#374151'; ctx.fillText('Direct Pass %', w / 2 + 44, legY);
  ctx.strokeStyle = '#b91c1c';
  ctx.beginPath(); ctx.moveTo(w / 2 + 135, legY - 4); ctx.lineTo(w / 2 + 153, legY - 4); ctx.stroke();
  ctx.fillStyle = '#374151'; ctx.fillText('Rejection %', w / 2 + 159, legY);

  return canvasToBase64Png(canvas);
}

export function renderInspectorEfficiencyChartPng(opts: {
  title: string;
  inspectors: Array<{ name: string; total: number; directOk: number }>;
}): string {
  const w = 1120;
  const h = 270;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, w, h);

  ctx.fillStyle = '#374151';
  ctx.font = 'bold 16px Arial';
  ctx.textAlign = 'center';
  ctx.fillText(`${opts.title} Inspectors Efficiency %`, w / 2, 24);

  const list = (opts.inspectors || []).filter(i => i.total > 0).slice(0, 12);
  const padL = 48;
  const padR = 48;
  const padT = 42;
  const padB = 52;
  const plotW = w - padL - padR;
  const plotH = h - padT - padB;

  if (list.length === 0) {
    ctx.fillStyle = '#6b7280';
    ctx.font = '13px Arial';
    ctx.fillText('No inspector data in this period', w / 2, padT + plotH / 2);
    return canvasToBase64Png(canvas);
  }

  const maxTotal = Math.max(...list.map(d => Math.max(d.total, d.directOk)), 10);

  ctx.strokeStyle = '#9ca3af';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(padL, padT);
  ctx.lineTo(padL, padT + plotH);
  ctx.lineTo(padL + plotW, padT + plotH);
  ctx.lineTo(padL + plotW, padT);
  ctx.stroke();

  const slotW = plotW / list.length;
  const barW = Math.min(22, slotW * 0.28);
  const effPts: Array<{ x: number; y: number; pct: number }> = [];

  list.forEach((ins, idx) => {
    const cx = padL + idx * slotW + slotW / 2;
    const h1 = (ins.total / maxTotal) * plotH;
    const h2 = (ins.directOk / maxTotal) * plotH;

    // Grey Total Inspection bar
    ctx.fillStyle = '#9ca3af';
    ctx.fillRect(cx - barW - 1, padT + plotH - h1, barW, h1);
    // Blue Direct Ok bar
    ctx.fillStyle = '#60a5fa';
    ctx.fillRect(cx + 1, padT + plotH - h2, barW, h2);

    ctx.fillStyle = '#111827';
    ctx.font = 'bold 9.5px Arial';
    ctx.textAlign = 'center';
    ctx.fillText(String(ins.total), cx - barW / 2 - 1, padT + plotH - h1 - 4);
    ctx.fillText(String(ins.directOk), cx + barW / 2 + 1, padT + plotH - h2 - 4);

    const effPct = ins.total > 0 ? Math.round((ins.directOk / ins.total) * 100) : 0;
    effPts.push({ x: cx, y: padT + plotH - (Math.min(effPct, 100) / 100) * plotH, pct: effPct });

    ctx.fillStyle = '#374151';
    ctx.font = '10px Arial';
    const shortName = ins.name.length > 14 ? `${ins.name.slice(0, 13)}…` : ins.name;
    ctx.fillText(shortName, cx, padT + plotH + 16);
  });

  // Navy Efficiency % line
  ctx.strokeStyle = '#1e3a8a';
  ctx.lineWidth = 2.2;
  ctx.beginPath();
  effPts.forEach((p, idx) => (idx === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
  ctx.stroke();

  effPts.forEach(p => {
    ctx.fillStyle = '#dbeafe';
    ctx.strokeStyle = '#1e3a8a';
    ctx.lineWidth = 1;
    ctx.fillRect(p.x - 16, p.y - 20, 32, 15);
    ctx.strokeRect(p.x - 16, p.y - 20, 32, 15);
    ctx.fillStyle = '#1e3a8a';
    ctx.font = 'bold 9.5px Arial';
    ctx.textAlign = 'center';
    ctx.fillText(`${p.pct}%`, p.x, p.y - 9);
  });

  return canvasToBase64Png(canvas);
}
