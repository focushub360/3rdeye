import PptxGenJS from 'pptxgenjs';
import {
  renderDayTrendChartPng,
  renderParetoChartPng,
  renderUnitEfficiencyChartPng,
  renderInspectorEfficiencyChartPng
} from './excelChartRenderer';

export interface DefectTrackPptForm {
  id: string;
  title: string;
  dailyTotals: Record<number, number>;
  topDefects: Array<{ name: string; qty: number }>;
  dailyEfficiency?: Array<{ date: string; total: number; dispatched: number; biwDirectOk?: number; rejected: number; directOk: number }>;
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

  const slidesMeta: PptSlidePreview[] = [];
  const PPT_SLIDE_ORDER: RegExp[] = [
    /chassis.*n604.*biw|chassis.*biw.*n604|n604.*biw/i,
    /chassis.*n603(?!.*saify)(?!.*paint)/i,
    /^torque\s*rod\s*link\s*assy/i,
    /pt\s*mount\s*cradd?le\s*assy/i,
    /rear\s*torque\s*rod\s*assy/i,
    /bracket\s*intermediate/i,
    /lb\s*(bef|before)\s*paint/i,
    /(lb|la)\s*(aft|after)\s*paint/i,
    /n604.*saify/i,
    /n603.*saify/i
  ];
  const getFormOrderRank = (title: string): number => {
    const t = String(title || '').trim();
    const idx = PPT_SLIDE_ORDER.findIndex(rx => rx.test(t));
    return idx === -1 ? PPT_SLIDE_ORDER.length : idx;
  };
  const forms = [...(opts.forms || [])].sort(
    (a, b) => getFormOrderRank(a.title) - getFormOrderRank(b.title)
  );

  // =========================================================================
  // SLIDE 1: TVS Location Cover Slide
  // =========================================================================
  if (pptx) {
    const s1 = pptx.addSlide();
    s1.background = { color: '004A98' };

    // Bottom red & white accent bands (wave-style footer)
    s1.addShape('rect', { x: 0, y: 4.85, w: 10, h: 0.14, fill: { color: 'E11D48' }, line: { color: 'E11D48' } });
    s1.addShape('rect', { x: 0, y: 4.99, w: 10, h: 0.64, fill: { color: 'FFFFFF' }, line: { color: 'FFFFFF' } });

    // Top-right TVS logo
    s1.addImage({ path: '/tvs-logo.png', x: 7.3, y: 0.35, w: 2.3, h: 0.65 });

    // Location heading
    s1.addText('Location :', {
      x: 3.1, y: 1.05, w: 5.5, h: 0.55,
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
      s1.addText(leftBullets as any, { x: 0.7, y: 1.65, w: 4.3, h: 3.05, valign: 'top', wrap: true, shrinkText: true });
      s1.addText(rightBullets as any, { x: 5.1, y: 1.65, w: 4.3, h: 3.05, valign: 'top', wrap: true, shrinkText: true });
    } else if (forms.length > 0) {
      const locBullets = forms.map(makeBullet);
      s1.addText(locBullets as any, { x: 3.1, y: 1.7, w: 6.3, h: 3.0, valign: 'top', wrap: true, shrinkText: true });
    }
  }

  slidesMeta.push({
    kind: 'cover',
    title: 'Location :',
    locations: forms.map(f => f.title)
  });

  const addSlideChrome = (slide: any, headerTitle: string) => {
    slide.background = { color: 'FFFFFF' };
    slide.addImage({ path: '/tvs-logo.png', x: 0.25, y: 0.1, w: 1.55, h: 0.44 });
    slide.addText(headerTitle, {
      x: 1.9, y: 0.14, w: 7.4, h: 0.42,
      fontFace: 'Arial', fontSize: 15, bold: true, color: '0F2C67', wrap: true, shrinkText: true
    });
    slide.addShape('rect', { x: 1.9, y: 0.56, w: 7.8, h: 0.03, fill: { color: 'E11D48' }, line: { color: 'E11D48' } });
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
            h: 2.22,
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

        // Bottom Chart: BIW Efficiency % (2-bar Total Inspection & BIW Direct ok + editable Table with explicit %!)
        const chartDays = effDays.slice(-14);
        const chartLabels = chartDays.map(d => String(d?.date || ''));
        const chartTotVals = chartDays.map(d => Number(d?.total || 0));
        const chartBiwVals = chartDays.map(d => Number(d?.biwDirectOk ?? 0));
        const chartEffPcts = chartDays.map(d => (d?.total > 0 ? Math.round((Number(d?.biwDirectOk ?? 0) / d.total) * 100) : 0));

        sb.addChart(
          pptx.ChartType.bar,
          [
            { name: 'Total Inspection', labels: chartLabels, values: chartTotVals },
            { name: 'BIW Direct ok', labels: chartLabels, values: chartBiwVals }
          ],
          {
            x: 1.35,
            y: 2.88,
            w: 8.35,
            h: 1.46,
            barDir: 'col',
            barGrouping: 'clustered',
            showTitle: true,
            title: `${f.title} Efficiency %`,
            titleFontSize: 10,
            chartColors: ['9CA3AF', '60A5FA'],
            showLegend: false,
            showValue: true,
            dataLabelFontSize: 7.5,
            catAxisLabelPos: 'none',
            valAxisMinVal: 0,
            valAxisLabelFontSize: 8,
            valGridLine: { style: 'none' }
          }
        );

        const tblBorder = { pt: 0.5, color: 'D1D5DB' };
        const labelColW = 1.3;
        const tblW = 8.1 / Math.max(chartDays.length, 1);
        const colW = [labelColW, ...chartDays.map(() => tblW)];
        const tblRows: any[][] = [
          [
            { text: 'Date', options: { bold: true, fontSize: 7.5, fill: { color: 'F3F4F6' }, align: 'left', border: tblBorder } },
            ...chartLabels.map(l => ({ text: l, options: { bold: true, fontSize: 7, fill: { color: 'F3F4F6' }, align: 'center', border: tblBorder } }))
          ],
          [
            { text: 'Total Inspection', options: { bold: true, fontSize: 7.5, color: '374151', align: 'left', border: tblBorder } },
            ...chartTotVals.map(v => ({ text: String(v), options: { fontSize: 7.5, align: 'center', border: tblBorder } }))
          ],
          [
            { text: 'BIW Direct ok', options: { bold: true, fontSize: 7.5, color: '1D4ED8', align: 'left', border: tblBorder } },
            ...chartBiwVals.map(v => ({ text: String(v), options: { fontSize: 7.5, align: 'center', border: tblBorder } }))
          ],
          [
            { text: 'Efficiency %', options: { bold: true, fontSize: 7.5, color: '1E3A8A', fill: { color: 'EFF6FF' }, align: 'left', border: tblBorder } },
            ...chartEffPcts.map(p => ({ text: `${p}%`, options: { bold: true, fontSize: 7.5, color: '1E3A8A', fill: { color: 'EFF6FF' }, align: 'center', border: tblBorder } }))
          ]
        ];
        sb.addTable(tblRows, {
          x: 0.3,
          y: 4.35,
          w: 9.4,
          colW,
          rowH: 0.19,
          fontFace: 'Arial',
          margin: [1, 2, 1, 2]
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
