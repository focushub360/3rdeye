import * as XLSX from 'xlsx-js-style';

export interface AttendanceExcelInput {
  startDate: string;
  endDate: string;
  inspectors: any[];
  logs: any[];
  perfUsers: any[];
}

const formatHoursMinutes = (hoursDecimal: number): string => {
  const totalMins = Math.round(Math.max(0, hoursDecimal) * 60);
  return `${Math.floor(totalMins / 60)}h ${totalMins % 60}m`;
};

const formatOtWithDays = (hoursDecimal: number): string => {
  const totalMins = Math.round(Math.max(0, hoursDecimal) * 60);
  const h = Math.floor(totalMins / 60);
  const m = totalMins % 60;
  const days = Math.floor(totalMins / (8 * 60));
  return days > 0 ? `${h}h ${m}m (${days}d)` : `${h}h ${m}m`;
};

const getOtHours = (rec: any): number => {
  const hrs = Number(rec?.workingHours || 0);
  if (hrs <= 0) return 0;
  const startTime = rec?.shiftStartTime || rec?.shift?.startTime;
  const endTime = rec?.shiftEndTime || rec?.shift?.endTime;
  let shiftHours = 8;
  if (typeof startTime === 'string' && typeof endTime === 'string' && startTime.includes(':') && endTime.includes(':')) {
    const [sh, sm] = startTime.split(':').map(Number);
    const [eh, em] = endTime.split(':').map(Number);
    if (!Number.isNaN(sh) && !Number.isNaN(sm) && !Number.isNaN(eh) && !Number.isNaN(em)) {
      let sMins = sh * 60 + sm;
      let eMins = eh * 60 + em;
      if (eMins <= sMins) eMins += 24 * 60;
      shiftHours = (eMins - sMins) / 60;
    }
  }
  return Math.max(0, hrs - shiftHours);
};

const formatDisplayDate = (dateStr: string): string => {
  if (!dateStr) return '-';
  const parts = dateStr.split('-');
  if (parts.length < 3) return dateStr;
  return `${parts[2]}/${parts[1]}/${parts[0]}`;
};

export function buildAttendanceReportWorkbook({
  startDate,
  endDate,
  inspectors,
  logs,
  perfUsers
}: AttendanceExcelInput) {
  const wb = XLSX.utils.book_new();
  const norm = (s: any) => String(s || '').replace(/\s+/g, ' ').trim().toLowerCase();

  const perfMap = new Map<string, { score: number | string; category: string }>();
  (perfUsers || []).forEach((r: any) => {
    const score = r.performanceScore ?? r.score ?? 'N/A';
    const category = r.category || r.performanceCategory || '-';
    if (r.name) perfMap.set(norm(r.name), { score, category });
    if (r.username) perfMap.set(norm(r.username), { score, category });
    if (r.userId || r._id) perfMap.set(String(r.userId || r._id), { score, category });
  });

  // Count working days in range (up to today)
  const s = new Date(`${startDate}T00:00:00`);
  const e = new Date(`${endDate}T00:00:00`);
  const today = new Date();
  today.setHours(23, 59, 59, 999);
  let orgWorkingDays = 0;
  for (let d = new Date(s); d <= e && d <= today; d.setDate(d.getDate() + 1)) {
    orgWorkingDays++;
  }
  if (orgWorkingDays === 0) orgWorkingDays = 1;

  // Build user map from inspectors + logs
  const userMap = new Map<string, {
    userId: string;
    name: string;
    username: string;
    vendor: string;
    records: any[];
  }>();

  (inspectors || []).forEach((ins: any) => {
    const fullName = `${ins.firstName || ''} ${ins.lastName || ''}`.trim() || ins.username || 'Unknown';
    const vendor = ins.tenantId?.companyName || ins.tenantId?.name || 'No Vendor';
    userMap.set(norm(fullName), {
      userId: String(ins._id || fullName),
      name: fullName,
      username: ins.username || '',
      vendor,
      records: []
    });
  });

  (logs || []).forEach((log: any) => {
    const name = String(log.inspector || '').trim();
    if (!name) return;
    const key = norm(name);
    if (!userMap.has(key)) {
      userMap.set(key, {
        userId: String(log.userId || name),
        name,
        username: '',
        vendor: log.tenantName || 'No Vendor',
        records: []
      });
    }
    userMap.get(key)!.records.push(log);
  });

  const headers = [
    'S.No',
    'Vendor Name',
    'Name',
    'Shift Allotment',
    'From',
    'To',
    'Org Working Days',
    'Present',
    'Half Day',
    'Absent',
    'Hours',
    'OT Hrs',
    'Performance Score',
    'Performance Tier'
  ];

  const rows: any[][] = [
    [`Attendance & Performance Summary (${formatDisplayDate(startDate)} to ${formatDisplayDate(endDate)})`],
    [],
    headers
  ];

  let totalPresent = 0;
  let totalHalfDay = 0;
  let totalAbsent = 0;
  let totalHoursAll = 0;
  let totalOtAll = 0;

  let idx = 0;
  Array.from(userMap.values())
    .sort((a, b) => a.name.localeCompare(b.name))
    .forEach((u) => {
      idx++;
      let present = 0;
      let halfDay = 0;
      let absent = 0;
      let hoursDec = 0;
      let otDec = 0;
      const shiftCounts: Record<string, number> = {};

      u.records.forEach((rec: any) => {
        hoursDec += Number(rec.workingHours || 0);
        otDec += getOtHours(rec);
        const sName = rec.shiftName || rec.shift?.displayName || rec.shift?.name;
        if (sName && sName !== 'No shift') {
          shiftCounts[sName] = (shiftCounts[sName] || 0) + 1;
        }
        const pStatus = String(rec.presentStatus || rec.status || '').toLowerCase();
        if (rec.isPresent || pStatus === 'present' || pStatus === 'half-day' || pStatus === 'halfday') {
          if (pStatus === 'half-day' || pStatus === 'halfday') halfDay++;
          else present++;
        } else if (pStatus !== 'weekly-off' && pStatus !== 'weekly_off') {
          absent++;
        }
      });

      const topShift = Object.entries(shiftCounts).sort((a, b) => b[1] - a[1])[0]?.[0] || 'No shift';
      const perf = perfMap.get(norm(u.name)) || perfMap.get(norm(u.username)) || perfMap.get(u.userId);
      const scoreVal = perf && perf.score !== undefined && perf.score !== null && perf.score !== 'N/A'
        ? `${perf.score}%`
        : '-';
      const tierVal = perf?.category || '-';

      totalPresent += present;
      totalHalfDay += halfDay;
      totalAbsent += absent;
      totalHoursAll += hoursDec;
      totalOtAll += otDec;

      rows.push([
        idx,
        u.vendor,
        u.name,
        topShift,
        formatDisplayDate(startDate),
        formatDisplayDate(endDate),
        orgWorkingDays,
        present,
        halfDay,
        absent,
        formatHoursMinutes(hoursDec),
        formatOtWithDays(otDec),
        scoreVal,
        tierVal
      ]);
    });

  rows.push([
    '',
    '',
    'TOTAL',
    '',
    '',
    '',
    '',
    totalPresent,
    totalHalfDay,
    totalAbsent,
    formatHoursMinutes(totalHoursAll),
    formatOtWithDays(totalOtAll),
    '',
    ''
  ]);

  const ws = XLSX.utils.aoa_to_sheet(rows);
  ws['!merges'] = [{ s: { r: 0, c: 0 }, e: { r: 0, c: headers.length - 1 } }];
  ws['!cols'] = [
    { wch: 6 },
    { wch: 20 },
    { wch: 22 },
    { wch: 16 },
    { wch: 12 },
    { wch: 12 },
    { wch: 16 },
    { wch: 10 },
    { wch: 10 },
    { wch: 10 },
    { wch: 12 },
    { wch: 16 },
    { wch: 18 },
    { wch: 18 }
  ];

  // Style title and header row
  const titleCell = ws[XLSX.utils.encode_cell({ r: 0, c: 0 })];
  if (titleCell) {
    titleCell.s = {
      font: { bold: true, sz: 13, color: { rgb: '1E3A8A' } },
      alignment: { horizontal: 'left', vertical: 'center' }
    };
  }
  for (let c = 0; c < headers.length; c++) {
    const hCell = ws[XLSX.utils.encode_cell({ r: 2, c })];
    if (hCell) {
      hCell.s = {
        fill: { fgColor: { rgb: '1F2937' } },
        font: { bold: true, color: { rgb: 'FFFFFF' }, sz: 10 },
        alignment: { horizontal: 'center', vertical: 'center' },
        border: {
          top: { style: 'thin', color: { rgb: 'D1D5DB' } },
          bottom: { style: 'thin', color: { rgb: 'D1D5DB' } },
          left: { style: 'thin', color: { rgb: 'D1D5DB' } },
          right: { style: 'thin', color: { rgb: 'D1D5DB' } }
        }
      };
    }
  }

  XLSX.utils.book_append_sheet(wb, ws, 'Attendance Summary');
  return wb;
}
