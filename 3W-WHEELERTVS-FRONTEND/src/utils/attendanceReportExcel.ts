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

  // Build date list from startDate to endDate
  const s = new Date(`${startDate}T00:00:00`);
  const e = new Date(`${endDate}T00:00:00`);
  const today = new Date();
  today.setHours(23, 59, 59, 999);
  const dateCols: Array<{ iso: string; label: string; isFuture: boolean }> = [];
  for (let d = new Date(s); d <= e; d.setDate(d.getDate() + 1)) {
    const yyyy = d.getFullYear();
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const dd = String(d.getDate()).padStart(2, '0');
    dateCols.push({
      iso: `${yyyy}-${mm}-${dd}`,
      label: `${dd}/${mm}`,
      isFuture: d.getTime() > today.getTime()
    });
  }
  const orgWorkingDays = Math.max(1, dateCols.filter(d => !d.isFuture).length);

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

  const calendarHeaders = [
    'S.No',
    'Vendor Name',
    'Name',
    'Shift',
    ...dateCols.map(d => d.label),
    'Present',
    'Half Day',
    'Absent',
    'Hours',
    'OT Hrs'
  ];
  const calendarRows: any[][] = [
    [`Attendance Calendar (${formatDisplayDate(startDate)} to ${formatDisplayDate(endDate)})`],
    [],
    calendarHeaders
  ];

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
      const byDate = new Map<string, any>();

      u.records.forEach((rec: any) => {
        const dKey = String(rec.date || rec.dateString || '').slice(0, 10);
        if (dKey) byDate.set(dKey, rec);
        hoursDec += Number(rec.workingHours ?? rec.hours ?? 0);
        otDec += getOtHours({ ...rec, workingHours: rec.workingHours ?? rec.hours ?? 0 });
        const sName = rec.shiftName || rec.shift?.displayName || rec.shift?.name || (typeof rec.shift === 'string' && rec.shift !== 'N/A' ? rec.shift : '');
        if (sName && sName !== 'No shift') {
          shiftCounts[sName] = (shiftCounts[sName] || 0) + 1;
        }
      });

      const dayCodes: string[] = [];
      dateCols.forEach((dc) => {
        if (dc.isFuture) {
          dayCodes.push('-');
          return;
        }
        const rec = byDate.get(dc.iso);
        if (rec) {
          const pStatus = String(rec.presentStatus || rec.status || '').toLowerCase();
          if (rec.isPresent || pStatus === 'present' || pStatus === 'half-day' || pStatus === 'halfday') {
            if (pStatus === 'half-day' || pStatus === 'halfday') {
              halfDay++;
              dayCodes.push('HA');
            } else {
              present++;
              dayCodes.push('P');
            }
          } else if (pStatus === 'weekly-off' || pStatus === 'weekly_off') {
            dayCodes.push('WO');
          } else {
            absent++;
            dayCodes.push('A');
          }
        } else {
          absent++;
          dayCodes.push('A');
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

      calendarRows.push([
        idx,
        u.vendor,
        u.name,
        topShift,
        ...dayCodes,
        present,
        halfDay,
        absent,
        formatHoursMinutes(hoursDec),
        formatOtWithDays(otDec)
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

  // Sheet 0: Dashboard (KPI Summary)
  const dashRows: any[][] = [
    [`Attendance & Performance Dashboard (${formatDisplayDate(startDate)} to ${formatDisplayDate(endDate)})`],
    [],
    ['Metric', 'Value'],
    ['Total Staff', rows.length],
    ['Total Present Days', totalPresent],
    ['Total Half Days', totalHalfDay],
    ['Total Absent Days', totalAbsent],
    ['Total Working Hours', formatHoursMinutes(totalHoursAll)],
    ['Total OT Hours', formatOtWithDays(totalOtAll)]
  ];
  const wsDash = XLSX.utils.aoa_to_sheet(dashRows);
  wsDash['!merges'] = [{ s: { r: 0, c: 0 }, e: { r: 0, c: 1 } }];
  wsDash['!cols'] = [{ wch: 28 }, { wch: 22 }];
  // Sheet 0 (First Tab): "<Month> month attendance" (Detailed Daily Attendance matching screenshot)
  const formatTime12h = (raw: any, fallbackStr?: any): string => {
    if (raw) {
      const dt = new Date(raw);
      if (!Number.isNaN(dt.getTime())) {
        return dt.toLocaleTimeString('en-US', {
          timeZone: 'Asia/Kolkata',
          hour: 'numeric',
          minute: '2-digit',
          hour12: true
        });
      }
    }
    if (fallbackStr && typeof fallbackStr === 'string') {
      return fallbackStr.replace(/:\d{2}\s*(am|pm)/i, (_, ap) => ` ${ap.toUpperCase()}`);
    }
    return '-';
  };

  const getShiftMultiplier = (hrs: number): number | string => {
    if (hrs >= 15) return 2;
    if (hrs >= 11.5) return 1.5;
    if (hrs >= 4) return 1;
    if (hrs > 0) return 0.5;
    return 0;
  };

  const endD = new Date(`${endDate || startDate}T00:00:00`);
  const monthTitle = Number.isNaN(endD.getTime())
    ? 'Monthly'
    : endD.toLocaleDateString('en-US', { month: 'long' });
  const detailSheetName = `${monthTitle} month attendance`.slice(0, 31);

  const detailHeaders = [
    'Employee',
    'Date',
    'Date and Day',
    'Day',
    'Session #',
    'Check In Time',
    'Check Out Time',
    'Session Hours',
    'Total Working Hours',
    '1 / 1.5 / 2 - Shift',
    'Office Location',
    'Shift',
    'Status',
    'Absentees',
    'Substitute'
  ];

  // Group logs by ISO date (YYYY-MM-DD)
  const logsByDate = new Map<string, any[]>();
  (logs || []).forEach((log: any) => {
    const iso = String(log.date || log.dateString || '').slice(0, 10);
    if (!iso) return;
    if (!logsByDate.has(iso)) logsByDate.set(iso, []);
    logsByDate.get(iso)!.push(log);
  });

  const detailRows: any[][] = [detailHeaders];
  const detailMerges: Array<{ s: { r: number; c: number }; e: { r: number; c: number } }> = [];

  const allInspectorsList = Array.from(userMap.values());
  const sortedIsos = Array.from(logsByDate.keys()).sort((a, b) => a.localeCompare(b));

  sortedIsos.forEach((iso) => {
    const dayLogs = logsByDate.get(iso) || [];
    if (dayLogs.length === 0) return;

    const dObj = new Date(`${iso}T00:00:00`);
    const parts = iso.split('-');
    const ddmmyyyy = parts.length === 3 ? `${parts[2]}-${parts[1]}-${parts[0]}` : iso;
    const dateAndDay = Number.isNaN(dObj.getTime())
      ? iso
      : dObj.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
    const dayName = Number.isNaN(dObj.getTime())
      ? '-'
      : dObj.toLocaleDateString('en-US', { weekday: 'long' });

    const presentNormSet = new Set(dayLogs.map((l: any) => norm(l.inspector || l.name)));
    const absenteesText = allInspectorsList
      .filter((u) => !presentNormSet.has(norm(u.name)))
      .map((u) => (u.vendor && u.vendor !== 'No Vendor' ? `${u.name} (${u.vendor})` : u.name))
      .join('\n') || '-';

    // Sort within the day by check-in time descending (Night -> Afternoon -> Morning)
    const sortedDayLogs = [...dayLogs].sort((a, b) => {
      const ta = a.rawCheckInTime ? new Date(a.rawCheckInTime).getTime() : 0;
      const tb = b.rawCheckInTime ? new Date(b.rawCheckInTime).getTime() : 0;
      return tb - ta;
    });

    const startRowIdx = detailRows.length;
    sortedDayLogs.forEach((log: any, lIdx: number) => {
      const empName = String(log.inspector || log.name || 'Unknown').trim();
      const uInfo = userMap.get(norm(empName));
      const hrs = Number(log.workingHours ?? log.hours ?? 0);
      const rawStatus = String(log.presentStatus || log.status || '').toLowerCase();
      const statusLabel = rawStatus === 'half-day' || rawStatus === 'halfday' || (hrs > 0 && hrs < 4)
        ? 'Half Day'
        : rawStatus === 'absent'
          ? 'Absent'
          : 'Full Day Present';

      const shiftVal = (log.shift && log.shift !== 'N/A' && log.shift !== 'Standard Shift')
        ? log.shift
        : (log.shiftName || 'General Shift');
      const officeLoc = log.location || log.tenant || log.tenantName || uInfo?.vendor || '-';

      detailRows.push([
        empName,
        ddmmyyyy,
        dateAndDay,
        dayName,
        '--',
        formatTime12h(log.rawCheckInTime || log.checkInTime, log.checkIn),
        formatTime12h(log.rawCheckOutTime || log.checkOutTime, log.checkOut),
        formatHoursMinutes(hrs),
        formatHoursMinutes(hrs),
        getShiftMultiplier(hrs),
        officeLoc,
        shiftVal,
        statusLabel,
        lIdx === 0 ? absenteesText : '',
        lIdx === 0 ? '-' : ''
      ]);
    });
    const endRowIdx = detailRows.length - 1;
    if (endRowIdx > startRowIdx) {
      detailMerges.push({ s: { r: startRowIdx, c: 13 }, e: { r: endRowIdx, c: 13 } });
      detailMerges.push({ s: { r: startRowIdx, c: 14 }, e: { r: endRowIdx, c: 14 } });
    }
  });

  const wsDetail = XLSX.utils.aoa_to_sheet(detailRows);
  if (detailMerges.length > 0) wsDetail['!merges'] = detailMerges;
  wsDetail['!cols'] = [
    { wch: 20 }, // Employee
    { wch: 13 }, // Date
    { wch: 28 }, // Date and Day
    { wch: 12 }, // Day
    { wch: 10 }, // Session #
    { wch: 13 }, // Check In Time
    { wch: 14 }, // Check Out Time
    { wch: 13 }, // Session Hours
    { wch: 18 }, // Total Working Hours
    { wch: 17 }, // 1 / 1.5 / 2 - Shift
    { wch: 20 }, // Office Location
    { wch: 16 }, // Shift
    { wch: 18 }, // Status
    { wch: 30 }, // Absentees
    { wch: 12 }  // Substitute
  ];
  for (let c = 0; c < detailHeaders.length; c++) {
    const hCell = wsDetail[XLSX.utils.encode_cell({ r: 0, c })];
    if (hCell) {
      hCell.s = {
        fill: { fgColor: { rgb: '1F4E78' } },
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
  for (let r = 1; r < detailRows.length; r++) {
    for (let c = 0; c < detailHeaders.length; c++) {
      const cell = wsDetail[XLSX.utils.encode_cell({ r, c })];
      if (cell) {
        cell.s = {
          font: { sz: 10 },
          alignment: {
            horizontal: c === 9 || c === 4 || c === 13 || c === 14 ? 'center' : 'left',
            vertical: 'center',
            wrapText: c === 13
          },
          border: {
            top: { style: 'thin', color: { rgb: 'E5E7EB' } },
            bottom: { style: 'thin', color: { rgb: 'E5E7EB' } },
            left: { style: 'thin', color: { rgb: 'E5E7EB' } },
            right: { style: 'thin', color: { rgb: 'E5E7EB' } }
          }
        };
      }
    }
  }
  XLSX.utils.book_append_sheet(wb, wsDetail, detailSheetName);

  XLSX.utils.book_append_sheet(wb, wsDash, 'Dashboard');

  XLSX.utils.book_append_sheet(wb, ws, 'Attendance Summary');

  // Sheet 2: Attendance Calendar (Day-by-Day P/HA/A/WO + OT Hrs)
  calendarRows.push([
    '',
    '',
    'TOTAL',
    '',
    ...dateCols.map(() => ''),
    totalPresent,
    totalHalfDay,
    totalAbsent,
    formatHoursMinutes(totalHoursAll),
    formatOtWithDays(totalOtAll)
  ]);
  const wsCal = XLSX.utils.aoa_to_sheet(calendarRows);
  wsCal['!merges'] = [{ s: { r: 0, c: 0 }, e: { r: 0, c: Math.max(0, calendarHeaders.length - 1) } }];
  wsCal['!cols'] = [
    { wch: 6 },
    { wch: 16 },
    { wch: 22 },
    { wch: 14 },
    ...dateCols.map(() => ({ wch: 7 })),
    { wch: 9 },
    { wch: 9 },
    { wch: 9 },
    { wch: 11 },
    { wch: 15 }
  ];
  const calTitle = wsCal[XLSX.utils.encode_cell({ r: 0, c: 0 })];
  if (calTitle) {
    calTitle.s = {
      font: { bold: true, sz: 13, color: { rgb: '1E3A8A' } },
      alignment: { horizontal: 'left', vertical: 'center' }
    };
  }
  for (let c = 0; c < calendarHeaders.length; c++) {
    const hCell = wsCal[XLSX.utils.encode_cell({ r: 2, c })];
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
  // Color-code day cells (P, HA, A, WO)
  const codeColorMap: Record<string, { bg: string; fg: string }> = {
    P: { bg: 'D1FAE5', fg: '065F46' },
    HA: { bg: 'FEF3C7', fg: '92400E' },
    A: { bg: 'FEE2E2', fg: '991B1B' },
    WO: { bg: 'E5E7EB', fg: '374151' }
  };
  for (let r = 3; r < calendarRows.length - 1; r++) {
    for (let dcIdx = 0; dcIdx < dateCols.length; dcIdx++) {
      const c = 4 + dcIdx;
      const cell = wsCal[XLSX.utils.encode_cell({ r, c })];
      const pal = cell ? codeColorMap[String(cell.v)] : undefined;
      if (cell && pal) {
        cell.s = {
          fill: { fgColor: { rgb: pal.bg } },
          font: { bold: true, color: { rgb: pal.fg }, sz: 10 },
          alignment: { horizontal: 'center', vertical: 'center' }
        };
      }
    }
  }
  XLSX.utils.book_append_sheet(wb, wsCal, 'Attendance Calendar');

  return wb;
}
