export type TimePeriodKey =
  | 'all'
  | 'today'
  | 'yesterday'
  | 'last7'
  | 'last30'
  | 'last60'
  | 'last90'
  | 'this_month'
  | 'last_month'
  | 'month_wise'
  | 'cycle_24'
  | 'single_day'
  | 'custom';

export const TIME_PERIOD_OPTIONS: Array<{ value: TimePeriodKey; label: string }> = [
  { value: 'today', label: 'Today' },
  { value: 'yesterday', label: 'Yesterday' },
  { value: 'last7', label: 'Last 7 Days' },
  { value: 'last30', label: 'Last 30 Days' },
  { value: 'last60', label: 'Last 60 Days' },
  { value: 'last90', label: 'Last 90 Days' },
  { value: 'this_month', label: 'This Month' },
  { value: 'last_month', label: 'Last Month' },
  { value: 'month_wise', label: 'Month Wise (1st to End)' },
  { value: 'cycle_24', label: '24th to 24th (Cycle)' },
  { value: 'single_day', label: 'Particular Date (Single Day)' },
  { value: 'custom', label: 'Custom Date Range' },
  { value: 'all', label: 'All Time' }
];

const IST_TZ = 'Asia/Kolkata';

/** Return YYYY-MM-DD in IST for a Date (or current instant). */
export function getIstIsoDate(date: Date = new Date()): string {
  return date.toLocaleDateString('en-CA', { timeZone: IST_TZ });
}

/** Return 1st and last day (28/29/30/31) ISO bounds for a YYYY-MM or YYYY-MM-DD string. */
export function getMonthBoundsIso(monthOrDateIso?: string): {
  monthIso: string;
  startIso: string;
  endIso: string;
} {
  const fallbackMonth = getIstIsoDate().slice(0, 7);
  const m = /^(\d{4})-(\d{2})/.exec(String(monthOrDateIso || '').trim());
  const yr = m ? Number(m[1]) : Number(fallbackMonth.slice(0, 4));
  const mo = m ? Number(m[2]) : Number(fallbackMonth.slice(5, 7));
  const monthIso = `${yr}-${String(mo).padStart(2, '0')}`;
  const startIso = `${monthIso}-01`;
  const lastDayDate = new Date(Date.UTC(yr, mo, 0));
  const endIso = lastDayDate.toISOString().slice(0, 10);
  return { monthIso, startIso, endIso };
}

/** Shift an ISO YYYY-MM-DD date string by deltaDays using UTC arithmetic. */
export function shiftIsoDate(iso: string, deltaDays: number): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || '').trim());
  if (!m) return iso;
  const dt = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + deltaDays));
  return dt.toISOString().slice(0, 10);
}

/** Format YYYY-MM-DD as DD-MM-YYYY for Indian plant readability. */
export function formatIsoToDisplay(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || '').trim());
  if (!m) return iso || '—';
  return `${m[3]}-${m[2]}-${m[1]}`;
}

export interface ISTTimeWindowBounds {
  period: TimePeriodKey;
  label: string;
  startIso: string;
  endIso: string;
  startDisplay: string;
  endDisplay: string;
  rangeLabel: string;
  dayCount: number | null;
}

/**
 * Compute exact IST calendar boundaries and formatted labels for any selected time period.
 */
export function getISTTimeWindowBounds(
  period: TimePeriodKey = 'all',
  customStart?: string,
  customEnd?: string
): ISTTimeWindowBounds {
  const todayIso = getIstIsoDate();
  const [yr, mo, dy] = todayIso.split('-').map(Number);
  const optionLabel = TIME_PERIOD_OPTIONS.find(o => o.value === period)?.label || String(period);

  if (period === 'all') {
    return {
      period,
      label: optionLabel,
      startIso: '',
      endIso: '',
      startDisplay: 'All',
      endDisplay: formatIsoToDisplay(todayIso),
      rangeLabel: `All Historical Data (up to ${formatIsoToDisplay(todayIso)})`,
      dayCount: null
    };
  }

  let startIso = todayIso;
  let endIso = todayIso;

  if (period === 'today') {
    startIso = todayIso;
    endIso = todayIso;
  } else if (period === 'yesterday') {
    startIso = shiftIsoDate(todayIso, -1);
    endIso = startIso;
  } else if (period === 'last7') {
    startIso = shiftIsoDate(todayIso, -7);
    endIso = todayIso;
  } else if (period === 'last30') {
    startIso = shiftIsoDate(todayIso, -30);
    endIso = todayIso;
  } else if (period === 'last60') {
    startIso = shiftIsoDate(todayIso, -60);
    endIso = todayIso;
  } else if (period === 'last90') {
    startIso = shiftIsoDate(todayIso, -90);
    endIso = todayIso;
  } else if (period === 'this_month') {
    startIso = `${yr}-${String(mo).padStart(2, '0')}-01`;
    endIso = todayIso;
  } else if (period === 'last_month') {
    const firstPrev = new Date(Date.UTC(yr, mo - 2, 1));
    const lastPrev = new Date(Date.UTC(yr, mo - 1, 0));
    startIso = firstPrev.toISOString().slice(0, 10);
    endIso = lastPrev.toISOString().slice(0, 10);
  } else if (period === 'month_wise') {
    const mbStart = getMonthBoundsIso(customStart || customEnd);
    const mbEnd = getMonthBoundsIso(customEnd || customStart);
    startIso = mbStart.startIso <= mbEnd.startIso ? mbStart.startIso : mbEnd.startIso;
    endIso = mbStart.endIso >= mbEnd.endIso ? mbStart.endIso : mbEnd.endIso;
  } else if (period === 'cycle_24') {
    const cycleStart = dy <= 24
      ? new Date(Date.UTC(yr, mo - 2, 24))
      : new Date(Date.UTC(yr, mo - 1, 24));
    startIso = cycleStart.toISOString().slice(0, 10);
    endIso = todayIso;
  } else if (period === 'single_day') {
    const picked = (customStart || customEnd || todayIso).slice(0, 10);
    startIso = picked;
    endIso = picked;
  } else if (period === 'custom') {
    startIso = (customStart || todayIso).slice(0, 10);
    endIso = (customEnd || customStart || todayIso).slice(0, 10);
    if (endIso < startIso) {
      const tmp = startIso;
      startIso = endIso;
      endIso = tmp;
    }
  }

  const startMs = Date.parse(`${startIso}T00:00:00Z`);
  const endMs = Date.parse(`${endIso}T00:00:00Z`);
  const dayCount = (!Number.isNaN(startMs) && !Number.isNaN(endMs))
    ? Math.max(1, Math.round((endMs - startMs) / 86400000) + 1)
    : 1;

  const startDisplay = formatIsoToDisplay(startIso);
  const endDisplay = formatIsoToDisplay(endIso);
  const rangeText = startIso === endIso
    ? `${startDisplay} (1 day)`
    : `${startDisplay} to ${endDisplay} (${dayCount} days)`;

  return {
    period,
    label: optionLabel,
    startIso,
    endIso,
    startDisplay,
    endDisplay,
    rangeLabel: rangeText,
    dayCount
  };
}

export function formatWindowSummary(
  period: TimePeriodKey,
  customStart?: string,
  customEnd?: string
): string {
  const b = getISTTimeWindowBounds(period, customStart, customEnd);
  if (period === 'all') return `${b.label} • ${b.rangeLabel}`;
  return b.startIso === b.endIso
    ? `${b.label} • ${b.startDisplay}`
    : `${b.label} • ${b.startDisplay} to ${b.endDisplay}`;
}

export function mapDashboardRangeToModal(
  dateRange: string,
  customStartDate?: string,
  customEndDate?: string
): TimePeriodKey {
  if (dateRange === '1d' || dateRange === 'today') return 'today';
  if (dateRange === 'yesterday') return 'yesterday';
  if (dateRange === '7d') return 'last7';
  if (dateRange === '30d') return 'last30';
  if (dateRange === '60d') return 'last60';
  if (dateRange === '90d') return 'last90';
  if (dateRange === 'this_month') return 'this_month';
  if (dateRange === 'last_month') return 'last_month';
  if (dateRange === 'cycle_24') return 'cycle_24';
  if (dateRange === 'custom') {
    if (customStartDate && customEndDate && customStartDate === customEndDate) {
      return 'single_day';
    }
    return 'custom';
  }
  return 'all';
}

export function mapModalRangeToDashboard(period: TimePeriodKey): string {
  if (period === 'today') return 'today';
  if (period === 'yesterday') return 'yesterday';
  if (period === 'last7') return '7d';
  if (period === 'last30') return '30d';
  if (period === 'last60') return '60d';
  if (period === 'last90') return '90d';
  if (period === 'this_month') return 'this_month';
  if (period === 'last_month') return 'last_month';
  if (period === 'cycle_24') return 'cycle_24';
  if (period === 'single_day' || period === 'custom' || period === 'month_wise') return 'custom';
  return 'all';
}
