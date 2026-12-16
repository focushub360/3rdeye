import PptxGenJS from 'pptxgenjs';
import {
  renderDayTrendChartPng,
  renderParetoChartPng,
  renderUnitEfficiencyChartPng,
  renderInspectorEfficiencyChartPng,
  isTvsBiwFormTitle,
  calcEfficiencyPct
} from './excelChartRenderer';

export interface DefectTrackPptForm {
  id: string;
  title: string;
  tenantName?: string;
  isChildForm?: boolean;
  dailyTotals: Record<number, number>;
  topDefects: Array<{ name: string; qty: number }>;
  dailyEfficiency?: Array<{
    date: string;
    total: number;
    dispatched: number;
    biwDirectOk?: number;
    tvsBiwDirectOk?: number;
    tvsBiwRework?: number;
    tvsBiwRejected?: number;
    rejected: number;
    directOk: number;
  }>;
  inspectors?: Array<{ name: string; total: number; directOk: number }>;
}

export interface PptSlidePreview {
  title: string;
  subtitle?: string;
  kind: 'cover' | 'defect' | 'efficiency';
  locations?: string[];
  topChartDataUrl?: string;
  bottomChartDataUrl?: string;
  paretoNote?: string;
}

const loadPublicImageAsDataUrl = async (url: string): Promise<string | null> => {
  try {
    if (typeof window === 'undefined' || typeof fetch !== 'function') return null;
    const absUrl = url.startsWith('http')
      ? url
      : `${window.location.origin}${url.startsWith('/') ? url : `/${url}`}`;
    const res = await fetch(absUrl);
    if (!res.ok) return null;
    const blob = await res.blob();
    return await new Promise<string | null>((resolve) => {
      const reader = new FileReader();
      reader.onloadend = () => resolve(typeof reader.result === 'string' ? reader.result : null);
      reader.onerror = () => resolve(null);
      reader.readAsDataURL(blob);
    });
  } catch {
    return null;
  }
};

const formatDuplicateChildTitle = (
  rawTitle: string,
  tenantName: string | undefined,
  isDuplicate: boolean,
  isChild: boolean
): string => {
  const base = String(rawTitle || '').trim();
  const tenant = String(tenantName || '').trim();
  if (!tenant || (!isDuplicate && !isChild)) return base;
  const lowTitle = base.toLowerCase();
  const lowTenant = tenant.toLowerCase();
  if (lowTitle.includes(`(${lowTenant})`) || lowTitle.endsWith(` ${lowTenant}`) || lowTitle === lowTenant) {
    return base;
  }
  return `${base} (${tenant})`;
};

export async function buildDefectTrackPpt(opts: {
  forms: DefectTrackPptForm[];
  monthLabel: string;
  periodLabel: string;
  previewOnly?: boolean;
}): Promise<{ base64: string; slides: PptSlidePreview[] }> {
  const previewOnly = Boolean(opts.previewOnly);
  const pptx = previewOnly ? null : new PptxGenJS();
  if (pptx) {
    pptx.layout = 'LAYOUT_16x9';
    pptx.author = 'Focus Engineering';
    pptx.title = `Defect Track - ${opts.monthLabel}`;
  }

  const [focusLogoData, tvsLogoData] = pptx
    ? await Promise.all([
        loadPublicImageAsDataUrl('/focus-logo.png'),
        loadPublicImageAsDataUrl('/tvs-logo.png')
      ])
    : [null, null];

  const getFocusLogoOpts = (pos: { x: number; y: number; w: number; h: number }) =>
    focusLogoData ? { data: focusLogoData, ...pos } : { path: '/focus-logo.png', ...pos };
  const getTvsLogoOpts = (pos: { x: number; y: number; w: number; h: number }) =>
    tvsLogoData ? { data: tvsLogoData, ...pos } : { path: '/tvs-logo.png', ...pos };

  const slidesMeta: PptSlidePreview[] = [];
  const PPT_SLIDE_ORDER: RegExp[] = [
    /(?:chassis.*(?:biw.*n604|n604.*biw)|n604.*biw)(?!.*saify)(?!.*paint)/i,
    /chassis.*n603(?!.*saify)(?!.*paint)/i,
    /torque\s*rod\s*link\s*assy/i,
    /pt\s*mount\s*cradd?le\s*assy/i,
    /rear\s*torque\s*rod\s*assy/i,
    /bracket\s*intermediate/i,
    /lb\s*(?:bef|before)\s*paint/i,
    /(?:lb|la)\s*(?:aft|after)\s*paint/i,
    /(?:chassis\s*)?n604.*saify/i,
    /(?:chassis\s*)?n603.*saify/i
  ];
  const getFormOrderRank = (title: string): number => {
    const t = String(title || '').trim();
    const idx = PPT_SLIDE_ORDER.findIndex(rx => rx.test(t));
    return idx === -1 ? PPT_SLIDE_ORDER.length : idx;
  };
  const titleCounts = new Map<string, number>();
  for (const f of opts.forms || []) {
    const key = String(f.title || '').trim().toLowerCase();
    titleCounts.set(key, (titleCounts.get(key) || 0) + 1);
  }
  const forms = [...(opts.forms || [])]
    .map((f) => {
      const key = String(f.title || '').trim().toLowerCase();
      const displayTitle = formatDuplicateChildTitle(
        f.title,
        f.tenantName,
        (titleCounts.get(key) || 0) > 1,
        Boolean(f.isChildForm)
      );
      return { ...f, title: displayTitle };
    })
    .sort((a, b) => {
      const diff = getFormOrderRank(a.title) - getFormOrderRank(b.title);
      return diff !== 0 ? diff : String(a.title || '').localeCompare(String(b.title || ''));
    });

  // =========================================================================
  // SLIDE 1: TVS & Focus Engineering Cover Slide
  // =========================================================================
  if (pptx) {
    const s1 = pptx.addSlide();
    s1.background = { color: '004A98' };

    // Bottom red & white accent bands (wave-style footer)
    s1.addShape('rect', { x: 0, y: 4.85, w: 10, h: 0.14, fill: { color: 'E11D48' }, line: { color: 'E11D48' } });
    s1.addShape('rect', { x: 0, y: 4.99, w: 10, h: 0.64, fill: { color: 'FFFFFF' }, line: { color: 'FFFFFF' } });

    // Top-left Focus Engineering logo (with crisp white badge backdrop on dark blue)
    s1.addShape('roundRect', { x: 0.35, y: 0.25, w: 1.32, h: 0.88, rectRadius: 0.08, fill: { color: 'FFFFFF' }, line: { color: 'FFFFFF' } });
    s1.addImage(getFocusLogoOpts({ x: 0.45, y: 0.31, w: 1.12, h: 0.76 }));

    // Top-right TVS logo (with crisp white badge backdrop on dark blue)
    s1.addShape('roundRect', { x: 8.55, y: 0.25, w: 1.1, h: 0.88, rectRadius: 0.08, fill: { color: 'FFFFFF' }, line: { color: 'FFFFFF' } });
    s1.addImage(getTvsLogoOpts({ x: 8.7, y: 0.3, w: 0.8, h: 0.78 }));

    // Location heading
    s1.addText('Location :', {
      x: 3.1, y: 0.55, w: 4.2, h: 0.55,
      fontFace: 'Georgia', fontSize: 24, italic: true, bold: true,
      color: 'E11D48'
    });

    const makeBullet = (f: DefectTrackPptForm) => ({
      text: `➢   ${f.title}`,
      options: {
        breakLine: true,
        fontFace: 'Georgia',
        fontSize: forms.length > 8 ? 13 : 16,
        italic: true,
        bold: true,
        color: 'FFFFFF',
        paraSpaceAfter: forms.length > 8 ? 5 : 8
      }
    });

    if (forms.length > 6) {
      const mid = Math.ceil(forms.length / 2);
      const leftBullets = forms.slice(0, mid).map(makeBullet);
      const rightBullets = forms.slice(mid).map(makeBullet);
      s1.addText(leftBullets as any, { x: 0.65, y: 1.32, w: 4.35, h: 3.35, valign: 'top', wrap: true, shrinkText: true });
      s1.addText(rightBullets as any, { x: 5.1, y: 1.32, w: 4.35, h: 3.35, valign: 'top', wrap: true, shrinkText: true });
    } else if (forms.length > 0) {
      const locBullets = forms.map(makeBullet);
      s1.addText(locBullets as any, { x: 2.6, y: 1.35, w: 6.8, h: 3.3, valign: 'top', wrap: true, shrinkText: true });
    }
  }

  slidesMeta.push({
    kind: 'cover',
    title: 'Location :',
    locations: forms.map(f => f.title)
  });

  const addSlideChrome = (slide: any, headerTitle: string) => {
    slide.background = { color: 'FFFFFF' };
    slide.addImage(getTvsLogoOpts({ x: 0.25, y: 0.06, w: 0.48, h: 0.48 }));
    slide.addImage(getFocusLogoOpts({ x: 9.0, y: 0.08, w: 0.66, h: 0.44 }));
    slide.addText(headerTitle, {
      x: 0.85, y: 0.12, w: 8.0, h: 0.42,
      fontFace: 'Arial', fontSize: 14.5, bold: true, color: '0F2C67', wrap: true, shrinkText: true
    });
    slide.addShape('rect', { x: 0.85, y: 0.56, w: 8.0, h: 0.03, fill: { color: 'E11D48' }, line: { color: 'E11D48' } });
    // Footer
    slide.addShape('rect', { x: 0.3, y: 5.18, w: 9.4, h: 0.02, fill: { color: '0F2C67' }, line: { color: '0F2C67' } });
    slide.addText('Classification: Internal', {
      x: 0.3, y: 5.23, w: 3.0, h: 0.28,
      fontFace: 'Arial', fontSize: 9, color: '1E3A8A'
    });
  };

  // =========================================================================
  // PER-FORM SLIDES (2 Slides per form: Defect Tracking + Efficiency Tracker)
  // =========================================================================
  const safeChart = (fn: () => string) => {
    try { return fn(); } catch { return ''; }
  };

  for (const f of forms) {
    // --- Slide A: Defect Tracking ---
    const titleA = `${f.title} defect tracking ${opts.monthLabel}`;
    const trendB64 = safeChart(() => renderDayTrendChartPng({
      title: f.title,
      dailyTotals: f.dailyTotals || {}
    }));
    const paretoB64 = safeChart(() => renderParetoChartPng({
      title: f.title,
      monthLabel: opts.monthLabel,
      topDefects: f.topDefects || []
    }));

    const top3 = (f.topDefects || []).slice(0, 3).map(t => t?.name || 'Defect');
    const paretoNote = top3.length > 0
      ? `Top Pareto (${opts.periodLabel})\n\n- ${top3.join(', ')} are the major defects.`
      : `Top Pareto (${opts.periodLabel})\n\n- No major defects recorded in this period.`;

    if (pptx) {
      const sa = pptx.addSlide();
      addSlideChrome(sa, titleA);

      const dayLabels = Array.from({ length: 31 }, (_, i) => String(i + 1));
      const dayValues = dayLabels.map(d => Number(f.dailyTotals?.[Number(d)] || 0));
      sa.addChart(
        pptx.ChartType.line,
        [{ name: 'Defects', labels: dayLabels, values: dayValues }],
        {
          x: 0.3,
          y: 0.68,
          w: 6.45,
          h: 2.25,
          showTitle: true,
          title: `${f.title} — Day wise Trend`,
          titleFontSize: 10,
          chartColors: ['DC2626'],
          showLegend: false,
          showValue: true,
          dataLabelFontSize: 8,
          valAxisMinVal: 0,
          valGridLine: { style: 'none' }
        }
      );

      sa.addShape('rect', { x: 6.85, y: 0.72, w: 0.02, h: 2.2, fill: { color: '9CA3AF' }, line: { color: '9CA3AF' } });
      sa.addText(paretoNote, {
        x: 7.0, y: 0.8, w: 2.7, h: 2.0,
        fontFace: 'Arial', fontSize: 11.5, color: '111827', valign: 'top'
      });

      const paretoItems = (f.topDefects || []).slice(0, 10);
      if (paretoItems.length > 0) {
        sa.addChart(
          pptx.ChartType.bar,
          [{ name: 'Defects', labels: paretoItems.map(p => String(p?.name || 'Defect').slice(0, 22)), values: paretoItems.map(p => Number(p?.qty || 0)) }],
          {
            x: 0.3,
            y: 3.0,
            w: 9.4,
            h: 2.1,
            barDir: 'col',
            showTitle: true,
            title: `Top Defect Pareto (${f.title}) - ${opts.monthLabel}`,
            titleFontSize: 10,
            chartColors: ['DC2626'],
            showLegend: false,
            showValue: true,
            dataLabelFontSize: 8,
            catAxisLabelFontSize: 8,
            valAxisMinVal: 0,
            valGridLine: { style: 'none' }
          }
        );
      } else {
        sa.addText('No defects recorded in this period.', {
          x: 0.3, y: 3.6, w: 9.4, h: 0.6,
          fontFace: 'Arial', fontSize: 11, color: '6B7280', align: 'center'
        });
      }
    }

    slidesMeta.push({
      kind: 'defect',
      title: titleA,
      topChartDataUrl: trendB64 ? `data:image/png;base64,${trendB64}` : undefined,
      bottomChartDataUrl: paretoB64 ? `data:image/png;base64,${paretoB64}` : undefined,
      paretoNote
    });

    // --- Slide B: Efficiency Tracker ---
    const titleB = `${f.title} Efficiency Tracker ${opts.monthLabel}`;
    const unitEffB64 = safeChart(() => renderUnitEfficiencyChartPng({
      title: f.title,
      dailyEfficiency: f.dailyEfficiency || []
    }));
    const inspEffB64 = safeChart(() => renderInspectorEfficiencyChartPng({
      title: f.title,
      dailyEfficiency: f.dailyEfficiency || [],
      inspectors: f.inspectors || []
    }));

    if (pptx) {
      const sb = pptx.addSlide();
      addSlideChrome(sb, titleB);

      const effDays = f.dailyEfficiency || [];
      if (effDays.length > 0) {
        const labels = effDays.map(d => String(d?.date || ''));
        const totVals = effDays.map(d => Number(d?.total || 0));
        const dispPctVals = effDays.map(d => (d?.total > 0 ? Math.round((Number(d.dispatched || 0) / d.total) * 100) : 0));
        const dirPctVals = effDays.map(d => (d?.total > 0 ? Math.round((Number(d.directOk || 0) / d.total) * 100) : 0));
        const rejPctVals = effDays.map(d => (d?.total > 0 ? Math.round((Number(d.rejected || 0) / d.total) * 100) : 0));

        // Top Chart: Unit Efficiency % (Total Inspection Bar + Dispatch %, Direct Pass %, Rejection % Lines)
        sb.addChart(
          [
            {
              type: pptx.ChartType.bar,
              data: [{ name: 'Total Inspection', labels, values: totVals }],
              options: {
                barDir: 'col',
                chartColors: ['9CA3AF'],
                showValue: true,
                dataLabelPosition: 'ctr',
                dataLabelFontSize: 8
              }
            },
            {
              type: pptx.ChartType.line,
              data: [
                { name: 'Dispatch %', labels, values: dispPctVals },
                { name: 'Direct Pass %', labels, values: dirPctVals },
                { name: 'Rejection %', labels, values: rejPctVals }
              ],
              options: {
                chartColors: ['3B82F6', '65A30D', 'B91C1C'],
                secondaryValAxis: true,
                secondaryCatAxis: true,
                showValue: true,
                dataLabelFontSize: 8,
                dataLabelFormatCode: '0"%"',
                valLabelFormatCode: '0"%"',
                dataTableFormatCode: '0"%"'
              }
            }
          ],
          {
            x: 0.3,
            y: 0.65,
            w: 9.4,
            h: 2.16,
            showTitle: true,
            title: `${f.title} Unit Efficiency %`,
            titleFontSize: 10,
            showLegend: true,
            legendPos: 'b',
            valAxes: [
              { valAxisMinVal: 0, valGridLine: { style: 'none' }, valAxisLabelFontSize: 8 },
              { secondaryValAxis: true, valAxisMinVal: 0, valAxisMaxVal: 100, valAxisLabelFormatCode: '0"%"', valAxisLabelFontSize: 8, valGridLine: { style: 'none' } }
            ],
            catAxes: [
              { catAxisLabelFontSize: 8 },
              { secondaryCatAxis: true, catAxisHidden: true }
            ]
          }
        );

        // Bottom Box: BIW / TVS-Reviewed Efficiency % (Total Inspection & Direct OK bars + Efficiency % Line + Editable Table)
        const isTvs603604 = isTvsBiwFormTitle(f.title);
        const chartDays = effDays.slice(-14);
        const chartLabels = chartDays.map(d => String(d?.date || ''));
        const chartTotVals = chartDays.map(d => Number(d?.total || 0));
        const chartOkVals = chartDays.map(d =>
          isTvs603604 ? Number(d?.tvsBiwDirectOk ?? d?.biwDirectOk ?? 0) : Number(d?.biwDirectOk ?? 0)
        );
        const chartRewVals = chartDays.map(d => Number(d?.tvsBiwRework ?? 0));
        const chartRejVals = chartDays.map(d => Number(d?.tvsBiwRejected ?? 0));
        const chartEffPcts = chartDays.map((d, i) => calcEfficiencyPct(chartOkVals[i], Number(d?.total || 0)));

        const sumTot = chartTotVals.reduce((a, b) => a + b, 0);
        const sumOk = chartOkVals.reduce((a, b) => a + b, 0);
        const sumRew = chartRewVals.reduce((a, b) => a + b, 0);
        const sumRej = chartRejVals.reduce((a, b) => a + b, 0);
        const totalEffPct = calcEfficiencyPct(sumOk, sumTot);

        sb.addChart(
          [
            {
              type: pptx.ChartType.bar,
              data: [
                { name: 'Total Inspection', labels: chartLabels, values: chartTotVals },
                { name: isTvs603604 ? 'TVS BIW Direct OK' : 'BIW Direct ok', labels: chartLabels, values: chartOkVals }
              ],
              options: {
                barDir: 'col',
                barGrouping: 'clustered',
                chartColors: ['9CA3AF', '60A5FA'],
                showValue: true,
                dataLabelFontSize: 7.5
              }
            },
            {
              type: pptx.ChartType.line,
              data: [{ name: 'Efficiency %', labels: chartLabels, values: chartEffPcts }],
              options: {
                chartColors: ['1E3A8A'],
                secondaryValAxis: true,
                secondaryCatAxis: true,
                showValue: true,
                dataLabelFontSize: 7.5,
                dataLabelFormatCode: '0"%"',
                valLabelFormatCode: '0"%"'
              }
            }
          ],
          {
            x: 1.45,
            y: 2.86,
            w: 8.25,
            h: isTvs603604 ? 1.22 : 1.44,
            showTitle: true,
            title: isTvs603604 ? `${f.title} — TVS BIW Efficiency %` : `${f.title} Efficiency %`,
            titleFontSize: 10,
            showLegend: false,
            valAxes: [
              { valAxisMinVal: 0, valAxisLabelFontSize: 8, valGridLine: { style: 'none' } },
              { secondaryValAxis: true, valAxisMinVal: 0, valAxisMaxVal: 100, valAxisLabelFormatCode: '0"%"', valAxisLabelFontSize: 7.5, valGridLine: { style: 'none' } }
            ],
            catAxes: [
              { catAxisLabelPos: 'none' },
              { secondaryCatAxis: true, catAxisHidden: true }
            ]
          }
        );

        const tblBorder = { pt: 0.5, color: 'D1D5DB' };
        const labelColW = 1.45;
        const dataColCount = isTvs603604 ? chartDays.length + 1 : chartDays.length;
        const tblW = (9.4 - labelColW) / Math.max(dataColCount, 1);
        const colW = [labelColW, ...Array.from({ length: dataColCount }, () => tblW)];
        const tblRows: any[][] = [
          [
            { text: 'Date', options: { bold: true, fontSize: 7, fill: { color: 'F3F4F6' }, align: 'left', border: tblBorder } },
            ...chartLabels.map(l => ({ text: l, options: { bold: true, fontSize: 6.5, fill: { color: 'F3F4F6' }, align: 'center', border: tblBorder } })),
            ...(isTvs603604 ? [{ text: 'Total', options: { bold: true, fontSize: 7, fill: { color: 'DBEAFE' }, color: '1E3A8A', align: 'center', border: tblBorder } }] : [])
          ],
          [
            { text: 'Total Inspection', options: { bold: true, fontSize: 7, color: '374151', align: 'left', border: tblBorder } },
            ...chartTotVals.map(v => ({ text: String(v), options: { fontSize: 7, align: 'center', border: tblBorder } })),
            ...(isTvs603604 ? [{ text: String(sumTot), options: { bold: true, fontSize: 7, align: 'center', border: tblBorder } }] : [])
          ],
          [
            { text: isTvs603604 ? 'TVS BIW Direct OK' : 'BIW Direct ok', options: { bold: true, fontSize: 7, color: '1D4ED8', align: 'left', border: tblBorder } },
            ...chartOkVals.map(v => ({ text: String(v), options: { fontSize: 7, align: 'center', border: tblBorder } })),
            ...(isTvs603604 ? [{ text: String(sumOk), options: { bold: true, fontSize: 7, color: '1D4ED8', align: 'center', border: tblBorder } }] : [])
          ],
          ...(isTvs603604
            ? [
                [
                  { text: 'TVS BIW Rework', options: { bold: true, fontSize: 7, color: 'B45309', align: 'left', border: tblBorder } },
                  ...chartRewVals.map(v => ({ text: String(v), options: { fontSize: 7, color: 'B45309', align: 'center', border: tblBorder } })),
                  { text: String(sumRew), options: { bold: true, fontSize: 7, color: 'B45309', align: 'center', border: tblBorder } }
                ],
                [
                  { text: 'TVS BIW Reject', options: { bold: true, fontSize: 7, color: 'B91C1C', align: 'left', border: tblBorder } },
                  ...chartRejVals.map(v => ({ text: String(v), options: { fontSize: 7, color: 'B91C1C', align: 'center', border: tblBorder } })),
                  { text: String(sumRej), options: { bold: true, fontSize: 7, color: 'B91C1C', align: 'center', border: tblBorder } }
                ]
              ]
            : []),
          [
            { text: 'Efficiency %', options: { bold: true, fontSize: 7, color: '1E3A8A', fill: { color: 'EFF6FF' }, align: 'left', border: tblBorder } },
            ...chartEffPcts.map(p => ({ text: `${p}%`, options: { bold: true, fontSize: 7, color: '1E3A8A', fill: { color: 'EFF6FF' }, align: 'center', border: tblBorder } })),
            ...(isTvs603604 ? [{ text: `${totalEffPct}%`, options: { bold: true, fontSize: 7, color: '1E3A8A', fill: { color: 'DBEAFE' }, align: 'center', border: tblBorder } }] : [])
          ]
        ];
        sb.addTable(tblRows, {
          x: 0.3,
          y: isTvs603604 ? 4.08 : 4.32,
          w: 9.4,
          colW,
          rowH: isTvs603604 ? 0.175 : 0.19,
          fontFace: 'Arial',
          margin: [1, 1.5, 1, 1.5]
        });
      }
    }

    slidesMeta.push({
      kind: 'efficiency',
      title: titleB,
      topChartDataUrl: unitEffB64 ? `data:image/png;base64,${unitEffB64}` : undefined,
      bottomChartDataUrl: inspEffB64 ? `data:image/png;base64,${inspEffB64}` : undefined
    });
  }

  if (previewOnly || !pptx) {
    return { base64: '', slides: slidesMeta };
  }

  const base64 = (await pptx.write({ outputType: 'base64' })) as string;
  return { base64, slides: slidesMeta };
}
