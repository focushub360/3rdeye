// services/autoSendCharts.js
import sharp from 'sharp';

const esc = (s) =>
  String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

const svgToPngBase64 = async (svg) => {
  try {
    const buf = await sharp(Buffer.from(svg, 'utf8')).png({ compressionLevel: 7 }).toBuffer();
    return buf.toString('base64');
  } catch (err) {
    console.warn('[AUTOSEND CHART] SVG->PNG failed:', err.message);
    return '';
  }
};

export async function renderDonutChartPng({ title = 'Overall Inspection Trend', directOk = 0, reworkAccepted = 0, rework = 0, rejected = 0 }) {
  const total = Math.max(0, directOk + reworkAccepted + rework + rejected);
  const w = 640;
  const h = 360;
  const cx = 190;
  const cy = 195;
  const rOut = 105;
  const rIn = 64;

  const slices = [
    { label: 'Direct Ok', value: directOk, color: '#16A34A' },
    { label: 'Rework Accepted', value: reworkAccepted, color: '#2563EB' },
    { label: 'Rework', value: rework, color: '#F59E0B' },
    { label: 'Rejected', value: rejected, color: '#DC2626' }
  ];

  let pathsSvg = '';
  if (total <= 0) {
    pathsSvg = `<circle cx="${cx}" cy="${cy}" r="${(rOut + rIn) / 2}" fill="none" stroke="#E5E7EB" stroke-width="${rOut - rIn}"/>`;
  } else {
    let startAngle = -Math.PI / 2;
    const rMid = (rOut + rIn) / 2;
    const sw = rOut - rIn;
    for (const s of slices) {
      if (s.value <= 0) continue;
      const frac = s.value / total;
      if (frac >= 0.9999) {
        pathsSvg += `<circle cx="${cx}" cy="${cy}" r="${rMid}" fill="none" stroke="${s.color}" stroke-width="${sw}"/>`;
      } else {
        const endAngle = startAngle + frac * Math.PI * 2;
        const x1 = cx + rMid * Math.cos(startAngle);
        const y1 = cy + rMid * Math.sin(startAngle);
        const x2 = cx + rMid * Math.cos(endAngle);
        const y2 = cy + rMid * Math.sin(endAngle);
        const large = frac > 0.5 ? 1 : 0;
        pathsSvg += `<path d="M ${x1.toFixed(2)} ${y1.toFixed(2)} A ${rMid} ${rMid} 0 ${large} 1 ${x2.toFixed(2)} ${y2.toFixed(2)}" fill="none" stroke="${s.color}" stroke-width="${sw}"/>`;
        startAngle = endAngle;
      }
    }
  }

  let legendSvg = '';
  slices.forEach((s, idx) => {
    const ly = 115 + idx * 44;
    const pct = total > 0 ? ((s.value / total) * 100).toFixed(1) : '0.0';
    legendSvg += `
      <rect x="360" y="${ly - 11}" width="14" height="14" rx="3" fill="${s.color}"/>
      <text x="382" y="${ly}" font-family="sans-serif" font-size="14" font-weight="600" fill="#1F2937">${esc(s.label)}</text>
      <text x="382" y="${ly + 16}" font-family="sans-serif" font-size="12" fill="#6B7280">${s.value} (${pct}%)</text>
    `;
  });

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
    <rect width="${w}" height="${h}" fill="#FFFFFF" stroke="#E5E7EB" stroke-width="1"/>
    <text x="${w / 2}" y="34" text-anchor="middle" font-family="sans-serif" font-size="17" font-weight="700" fill="#0F2C67">${esc(title)}</text>
    ${pathsSvg}
    <text x="${cx}" y="${cy - 4}" text-anchor="middle" font-family="sans-serif" font-size="24" font-weight="700" fill="#111827">${total}</text>
    <text x="${cx}" y="${cy + 16}" text-anchor="middle" font-family="sans-serif" font-size="12" fill="#6B7280">Total Checked</text>
    ${legendSvg}
  </svg>`;

  return svgToPngBase64(svg);
}

export async function renderDayTrendChartPng({ title = '', dailyTotals = {} }) {
  const w = 780;
  const h = 300;
  const padL = 50;
  const padR = 20;
  const padT = 42;
  const padB = 42;
  const plotW = w - padL - padR;
  const plotH = h - padT - padB;

  const days = Array.from({ length: 31 }, (_, i) => i + 1);
  const vals = days.map((d) => Number(dailyTotals?.[d] || 0));
  const maxVal = Math.max(1, ...vals);

  const pts = days.map((d, idx) => {
    const x = padL + (idx / 30) * plotW;
    const y = padT + plotH - (vals[idx] / maxVal) * plotH;
    return { d, v: vals[idx], x, y };
  });

  const polyline = pts.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
  const dots = pts.map((p) => `
    <circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="3.5" fill="#DC2626"/>
    ${p.v > 0 ? `<text x="${p.x.toFixed(1)}" y="${(p.y - 7).toFixed(1)}" text-anchor="middle" font-family="sans-serif" font-size="10" font-weight="700" fill="#991B1B">${p.v}</text>` : ''}
    <text x="${p.x.toFixed(1)}" y="${h - 14}" text-anchor="middle" font-family="sans-serif" font-size="10" fill="#4B5563">${p.d}</text>
  `).join('');

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
    <rect width="${w}" height="${h}" fill="#FFFFFF" stroke="#E5E7EB" stroke-width="1"/>
    <text x="${w / 2}" y="24" text-anchor="middle" font-family="sans-serif" font-size="14" font-weight="700" fill="#0F2C67">${esc(title)} — Day wise Trend</text>
    <line x1="${padL}" y1="${padT}" x2="${padL}" y2="${padT + plotH}" stroke="#9CA3AF" stroke-width="1"/>
    <line x1="${padL}" y1="${padT + plotH}" x2="${padL + plotW}" y2="${padT + plotH}" stroke="#9CA3AF" stroke-width="1"/>
    <polyline fill="none" stroke="#DC2626" stroke-width="2.5" points="${polyline}"/>
    ${dots}
  </svg>`;

  return svgToPngBase64(svg);
}

export async function renderParetoChartPng({ title = '', monthLabel = '', topDefects = [] }) {
  const items = (topDefects || []).slice(0, 10);
  const w = 940;
  const h = 300;
  const padL = 48;
  const padR = 24;
  const padT = 40;
  const padB = 78;
  const plotW = w - padL - padR;
  const plotH = h - padT - padB;

  if (items.length === 0) {
    const svgEmpty = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
      <rect width="${w}" height="${h}" fill="#FFFFFF" stroke="#E5E7EB" stroke-width="1"/>
      <text x="${w / 2}" y="26" text-anchor="middle" font-family="sans-serif" font-size="14" font-weight="700" fill="#0F2C67">${esc(`Top Defect Pareto (${title}) - ${monthLabel}`)}</text>
      <text x="${w / 2}" y="${h / 2 + 10}" text-anchor="middle" font-family="sans-serif" font-size="14" fill="#6B7280">No defects recorded in this period.</text>
    </svg>`;
    return svgToPngBase64(svgEmpty);
  }

  const maxV = Math.max(1, ...items.map((it) => Number(it.qty ?? it.total ?? 0)));
  const slotW = plotW / items.length;
  const barW = Math.min(48, slotW * 0.62);

  let barsSvg = '';
  items.forEach((it, idx) => {
    const val = Number(it.qty ?? it.total ?? 0);
    const bh = (val / maxV) * plotH;
    const x = padL + idx * slotW + (slotW - barW) / 2;
    const y = padT + plotH - bh;
    const lbl = String(it.name || 'Defect').slice(0, 18);
    const cx = x + barW / 2;
    barsSvg += `
      <rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${barW.toFixed(1)}" height="${bh.toFixed(1)}" rx="3" fill="#DC2626"/>
      <text x="${cx.toFixed(1)}" y="${(y - 5).toFixed(1)}" text-anchor="middle" font-family="sans-serif" font-size="11" font-weight="700" fill="#991B1B">${val}</text>
      <text x="${cx.toFixed(1)}" y="${padT + plotH + 16}" text-anchor="end" transform="rotate(-22 ${cx.toFixed(1)} ${padT + plotH + 16})" font-family="sans-serif" font-size="10" fill="#1F2937">${esc(lbl)}</text>
    `;
  });

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
    <rect width="${w}" height="${h}" fill="#FFFFFF" stroke="#E5E7EB" stroke-width="1"/>
    <text x="${w / 2}" y="24" text-anchor="middle" font-family="sans-serif" font-size="14" font-weight="700" fill="#0F2C67">${esc(`Top Defect Pareto (${title}) - ${monthLabel}`)}</text>
    <line x1="${padL}" y1="${padT}" x2="${padL}" y2="${padT + plotH}" stroke="#9CA3AF" stroke-width="1"/>
    <line x1="${padL}" y1="${padT + plotH}" x2="${padL + plotW}" y2="${padT + plotH}" stroke="#9CA3AF" stroke-width="1"/>
    ${barsSvg}
  </svg>`;

  return svgToPngBase64(svg);
}

export async function renderUnitEfficiencyChartPng({ title = '', dailyEfficiency = [] }) {
  const days = (dailyEfficiency || []).slice(-16);
  const w = 880;
  const h = 300;
  const padL = 52;
  const padR = 48;
  const padT = 42;
  const padB = 64;
  const plotW = w - padL - padR;
  const plotH = h - padT - padB;

  if (days.length === 0) {
    const svgEmpty = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
      <rect width="${w}" height="${h}" fill="#FFFFFF" stroke="#E5E7EB" stroke-width="1"/>
      <text x="${w / 2}" y="26" text-anchor="middle" font-family="sans-serif" font-size="14" font-weight="700" fill="#0F2C67">${esc(`${title} Unit Efficiency %`)}</text>
      <text x="${w / 2}" y="${h / 2}" text-anchor="middle" font-family="sans-serif" font-size="13" fill="#6B7280">No inspection data for this period.</text>
    </svg>`;
    return svgToPngBase64(svgEmpty);
  }

  const maxTot = Math.max(1, ...days.map((d) => Number(d.total || 0)));
  const slotW = plotW / days.length;
  const barW = Math.min(34, slotW * 0.58);

  const dispPts = [];
  const dirPts = [];
  const rejPts = [];
  let barsSvg = '';

  days.forEach((d, idx) => {
    const tot = Number(d.total || 0);
    const bh = (tot / maxTot) * plotH;
    const cx = padL + idx * slotW + slotW / 2;
    const x = cx - barW / 2;
    const y = padT + plotH - bh;

    const dispPct = tot > 0 ? Math.round((Number(d.dispatched || 0) / tot) * 100) : 0;
    const dirPct = tot > 0 ? Math.round((Number(d.directOk || 0) / tot) * 100) : 0;
    const rejPct = tot > 0 ? Math.round((Number(d.rejected || 0) / tot) * 100) : 0;

    dispPts.push(`${cx.toFixed(1)},${(padT + plotH - (dispPct / 100) * plotH).toFixed(1)}`);
    dirPts.push(`${cx.toFixed(1)},${(padT + plotH - (dirPct / 100) * plotH).toFixed(1)}`);
    rejPts.push(`${cx.toFixed(1)},${(padT + plotH - (rejPct / 100) * plotH).toFixed(1)}`);

    barsSvg += `
      <rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${barW.toFixed(1)}" height="${bh.toFixed(1)}" rx="2" fill="#CBD5E1"/>
      <text x="${cx.toFixed(1)}" y="${Math.max(padT + 12, y + 14).toFixed(1)}" text-anchor="middle" font-family="sans-serif" font-size="10" font-weight="700" fill="#1F2937">${tot}</text>
      <text x="${cx.toFixed(1)}" y="${padT + plotH + 16}" text-anchor="middle" font-family="sans-serif" font-size="9.5" fill="#4B5563">${esc(String(d.date || '').slice(0, 5))}</text>
    `;
  });

  const legend = `
    <rect x="210" y="${h - 22}" width="12" height="10" fill="#CBD5E1"/><text x="226" y="${h - 13}" font-family="sans-serif" font-size="11" fill="#374151">Total Insp</text>
    <line x1="310" y1="${h - 17}" x2="330" y2="${h - 17}" stroke="#2563EB" stroke-width="2.5"/><text x="335" y="${h - 13}" font-family="sans-serif" font-size="11" fill="#2563EB">Dispatch %</text>
    <line x1="430" y1="${h - 17}" x2="450" y2="${h - 17}" stroke="#65A30D" stroke-width="2.5"/><text x="455" y="${h - 13}" font-family="sans-serif" font-size="11" fill="#65A30D">Direct Pass %</text>
    <line x1="565" y1="${h - 17}" x2="585" y2="${h - 17}" stroke="#B91C1C" stroke-width="2.5"/><text x="590" y="${h - 13}" font-family="sans-serif" font-size="11" fill="#B91C1C">Rejection %</text>
  `;

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
    <rect width="${w}" height="${h}" fill="#FFFFFF" stroke="#E5E7EB" stroke-width="1"/>
    <text x="${w / 2}" y="24" text-anchor="middle" font-family="sans-serif" font-size="14" font-weight="700" fill="#0F2C67">${esc(`${title} Unit Efficiency %`)}</text>
    <line x1="${padL}" y1="${padT}" x2="${padL}" y2="${padT + plotH}" stroke="#9CA3AF" stroke-width="1"/>
    <line x1="${padL}" y1="${padT + plotH}" x2="${padL + plotW}" y2="${padT + plotH}" stroke="#9CA3AF" stroke-width="1"/>
    <line x1="${padL + plotW}" y1="${padT}" x2="${padL + plotW}" y2="${padT + plotH}" stroke="#9CA3AF" stroke-width="1"/>
    ${barsSvg}
    <polyline fill="none" stroke="#2563EB" stroke-width="2.5" points="${dispPts.join(' ')}"/>
    <polyline fill="none" stroke="#65A30D" stroke-width="2.5" points="${dirPts.join(' ')}"/>
    <polyline fill="none" stroke="#B91C1C" stroke-width="2.5" points="${rejPts.join(' ')}"/>
    ${legend}
  </svg>`;

  return svgToPngBase64(svg);
}

export async function renderInspectorEfficiencyChartPng({ title = '', inspectors = [] }) {
  const list = (inspectors || []).filter((i) => Number(i.total || 0) > 0).slice(0, 12);
  const w = 780;
  const h = 300;
  const padL = 48;
  const padR = 20;
  const padT = 42;
  const padB = 72;
  const plotW = w - padL - padR;
  const plotH = h - padT - padB;

  if (list.length === 0) {
    const svgEmpty = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
      <rect width="${w}" height="${h}" fill="#FFFFFF" stroke="#E5E7EB" stroke-width="1"/>
      <text x="${w / 2}" y="26" text-anchor="middle" font-family="sans-serif" font-size="14" font-weight="700" fill="#0F2C67">${esc(`${title} — Inspector Pass Rate %`)}</text>
      <text x="${w / 2}" y="${h / 2}" text-anchor="middle" font-family="sans-serif" font-size="13" fill="#6B7280">No inspector records in this period.</text>
    </svg>`;
    return svgToPngBase64(svgEmpty);
  }

  const slotW = plotW / list.length;
  const barW = Math.min(40, slotW * 0.58);
  let barsSvg = '';

  list.forEach((ins, idx) => {
    const tot = Number(ins.total || 0);
    const pct = tot > 0 ? Math.round((Number(ins.directOk || 0) / tot) * 100) : 0;
    const bh = (pct / 100) * plotH;
    const cx = padL + idx * slotW + slotW / 2;
    const x = cx - barW / 2;
    const y = padT + plotH - bh;
    const lbl = String(ins.name || 'User').slice(0, 16);
    barsSvg += `
      <rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${barW.toFixed(1)}" height="${bh.toFixed(1)}" rx="3" fill="#2563EB"/>
      <text x="${cx.toFixed(1)}" y="${(y - 5).toFixed(1)}" text-anchor="middle" font-family="sans-serif" font-size="10.5" font-weight="700" fill="#1E3A8A">${pct}%</text>
      <text x="${cx.toFixed(1)}" y="${padT + plotH + 16}" text-anchor="end" transform="rotate(-22 ${cx.toFixed(1)} ${padT + plotH + 16})" font-family="sans-serif" font-size="9.5" fill="#1F2937">${esc(lbl)}</text>
    `;
  });

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
    <rect width="${w}" height="${h}" fill="#FFFFFF" stroke="#E5E7EB" stroke-width="1"/>
    <text x="${w / 2}" y="24" text-anchor="middle" font-family="sans-serif" font-size="14" font-weight="700" fill="#0F2C67">${esc(`${title} — Inspector Pass Rate %`)}</text>
    <line x1="${padL}" y1="${padT}" x2="${padL}" y2="${padT + plotH}" stroke="#9CA3AF" stroke-width="1"/>
    <line x1="${padL}" y1="${padT + plotH}" x2="${padL + plotW}" y2="${padT + plotH}" stroke="#9CA3AF" stroke-width="1"/>
    ${barsSvg}
  </svg>`;

  return svgToPngBase64(svg);
}
