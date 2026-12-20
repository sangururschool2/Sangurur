import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import { getSchoolLogoDataUrl } from './logoAsset';

export interface ChartCategoryPoint {
  label: string;
  value: number;
  color: string;
  secondaryNote?: string;
}

export interface ChartTrendPoint {
  date: string;
  label: string;
  present: number;
  late: number;
  absentOrExcused: number;
  total: number;
}

export interface ChartGroupedPoint {
  label: string;
  fullName?: string;
  registered: number;
  attended: number;
  ratePct: number;
}

export type ChartSpec =
  | {
      id: string;
      kind: 'vertical_bar';
      title: string;
      subtitle: string;
      unitLabel: string;
      items: ChartCategoryPoint[];
    }
  | {
      id: string;
      kind: 'horizontal_bar';
      title: string;
      subtitle: string;
      unitLabel: string;
      items: ChartCategoryPoint[];
    }
  | {
      id: 'daily_trend';
      kind: 'daily_trend';
      title: string;
      subtitle: string;
      points: ChartTrendPoint[];
    }
  | {
      id: 'cohort_comparison';
      kind: 'grouped_bar';
      title: string;
      subtitle: string;
      points: ChartGroupedPoint[];
    };

export interface VisualReportKpiSummary {
  scopeLabel: string;
  periodLabel: string;
  totalLearners: number;
  maleCount: number;
  femaleCount: number;
  totalCohorts: number;
  activeCohorts: number;
  distinctSchools: number;
  totalRegisterEntries: number;
  attendanceRatePct: number;
  studentReactionsCount: number;
}

function roundRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

function truncateLabel(text: string, maxChars: number): string {
  const clean = String(text || '').trim();
  if (clean.length <= maxChars) return clean;
  return `${clean.slice(0, Math.max(1, maxChars - 1))}…`;
}

function niceAxisMax(rawMax: number): number {
  if (rawMax <= 0) return 5;
  if (rawMax <= 5) return 5;
  if (rawMax <= 10) return 10;
  const magnitude = Math.pow(10, Math.floor(Math.log10(rawMax)));
  const fraction = rawMax / magnitude;
  let niceFraction = 1;
  if (fraction <= 1.2) niceFraction = 1.2;
  else if (fraction <= 1.5) niceFraction = 1.5;
  else if (fraction <= 2) niceFraction = 2;
  else if (fraction <= 2.5) niceFraction = 2.5;
  else if (fraction <= 3) niceFraction = 3;
  else if (fraction <= 4) niceFraction = 4;
  else if (fraction <= 5) niceFraction = 5;
  else if (fraction <= 6) niceFraction = 6;
  else if (fraction <= 8) niceFraction = 8;
  else niceFraction = 10;
  return Math.ceil(niceFraction * magnitude);
}

function drawCanvasHeader(
  ctx: CanvasRenderingContext2D,
  width: number,
  title: string,
  subtitle: string,
  scopeLabel: string
): number {
  // Subtle top brand bar
  ctx.fillStyle = '#0f766e';
  ctx.fillRect(0, 0, width, 12);
  ctx.fillStyle = '#1e3a8a';
  ctx.fillRect(0, 12, width, 4);

  // School attribution
  ctx.fillStyle = '#0f766e';
  ctx.font = 'bold 20px "Plus Jakarta Sans", system-ui, -apple-system, sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText('SANGURUR COMPREHENSIVE SCHOOL  •  SDLR VISUAL ANALYTICS', 64, 58);

  // Scope on top right
  ctx.fillStyle = '#475569';
  ctx.font = '600 18px "Plus Jakarta Sans", system-ui, -apple-system, sans-serif';
  ctx.textAlign = 'right';
  ctx.fillText(scopeLabel, width - 64, 58);

  // Chart Title
  ctx.fillStyle = '#0f172a';
  ctx.font = '800 34px "Plus Jakarta Sans", system-ui, -apple-system, sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText(title, 64, 108);

  // Subtitle
  ctx.fillStyle = '#64748b';
  ctx.font = '500 20px "Plus Jakarta Sans", system-ui, -apple-system, sans-serif';
  ctx.fillText(subtitle, 64, 140);

  // Hairline divider
  ctx.strokeStyle = '#e2e8f0';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(64, 162);
  ctx.lineTo(width - 64, 162);
  ctx.stroke();

  return 192;
}

function drawEmptyCanvasMessage(
  ctx: CanvasRenderingContext2D,
  width: number,
  topY: number,
  height: number,
  message: string
) {
  ctx.fillStyle = '#f8fafc';
  roundRectPath(ctx, 80, topY + 40, width - 160, height - topY - 120, 18);
  ctx.fill();
  ctx.strokeStyle = '#cbd5e1';
  ctx.lineWidth = 2;
  ctx.stroke();

  ctx.fillStyle = '#475569';
  ctx.font = '600 24px "Plus Jakarta Sans", system-ui, -apple-system, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(message, width / 2, (topY + height - 40) / 2);
}

export function renderChartSpecToDataUrl(spec: ChartSpec, scopeLabel: string): string {
  const width = 1600;
  const height = 880;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';

  // White canvas background
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, height);

  const plotTop = drawCanvasHeader(ctx, width, spec.title, spec.subtitle, scopeLabel);
  const footerY = height - 34;

  // Footer note
  ctx.fillStyle = '#94a3b8';
  ctx.font = '500 16px "Plus Jakarta Sans", system-ui, -apple-system, sans-serif';
  ctx.textAlign = 'left';
  const genTime = new Date().toLocaleString('en-KE', { timeZone: 'Africa/Nairobi' });
  ctx.fillText(`Generated ${genTime} (EAT)  •  Think, Code, Change the World`, 64, footerY);

  if (spec.kind === 'vertical_bar') {
    const items = spec.items;
    const total = items.reduce((sum, i) => sum + i.value, 0);
    if (items.length === 0 || total === 0) {
      drawEmptyCanvasMessage(
        ctx,
        width,
        plotTop,
        height,
        'No recorded entries available for this chart under the selected filter.'
      );
      return canvas.toDataURL('image/png');
    }

    const chartLeft = 116;
    const chartRight = width - 72;
    const chartTop = plotTop + 34;
    const chartBottom = height - 135;
    const chartWidth = chartRight - chartLeft;
    const chartHeight = chartBottom - chartTop;
    const maxVal = niceAxisMax(Math.max(...items.map((i) => i.value), 1));

    // Horizontal grid lines
    const ticks = 5;
    for (let t = 0; t <= ticks; t++) {
      const ratio = t / ticks;
      const y = chartBottom - ratio * chartHeight;
      const tickVal = Math.round(ratio * maxVal);

      ctx.strokeStyle = t === 0 ? '#94a3b8' : '#e2e8f0';
      ctx.lineWidth = t === 0 ? 2 : 1.5;
      ctx.beginPath();
      ctx.moveTo(chartLeft, y);
      ctx.lineTo(chartRight, y);
      ctx.stroke();

      ctx.fillStyle = '#64748b';
      ctx.font = '600 18px "Plus Jakarta Sans", system-ui, -apple-system, sans-serif';
      ctx.textAlign = 'right';
      ctx.fillText(String(tickVal), chartLeft - 14, y + 6);
    }

    const slotWidth = chartWidth / items.length;
    const barWidth = Math.min(130, slotWidth * 0.56);

    items.forEach((item, idx) => {
      const centerX = chartLeft + slotWidth * idx + slotWidth / 2;
      const x = centerX - barWidth / 2;
      const barH = (item.value / maxVal) * chartHeight;
      const y = chartBottom - barH;
      const pct = total > 0 ? Math.round((item.value / total) * 100) : 0;

      if (barH > 0) {
        ctx.fillStyle = item.color;
        roundRectPath(ctx, x, y, barWidth, Math.max(barH, 4), 10);
        ctx.fill();
      }

      // Value & percentage above bar
      ctx.fillStyle = '#0f172a';
      ctx.font = '800 22px "Plus Jakarta Sans", system-ui, -apple-system, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(`${item.value} (${pct}%)`, centerX, Math.max(chartTop - 8, y - 12));

      // X-axis category label
      ctx.fillStyle = '#1e293b';
      ctx.font = '700 20px "Plus Jakarta Sans", system-ui, -apple-system, sans-serif';
      ctx.fillText(truncateLabel(item.label, 18), centerX, chartBottom + 36);

      if (item.secondaryNote) {
        ctx.fillStyle = '#64748b';
        ctx.font = '500 16px "Plus Jakarta Sans", system-ui, -apple-system, sans-serif';
        ctx.fillText(truncateLabel(item.secondaryNote, 20), centerX, chartBottom + 62);
      }
    });
  } else if (spec.kind === 'horizontal_bar') {
    const items = spec.items.slice(0, 10);
    const total = items.reduce((sum, i) => sum + i.value, 0);
    if (items.length === 0 || total === 0) {
      drawEmptyCanvasMessage(
        ctx,
        width,
        plotTop,
        height,
        'No records available to plot for this breakdown yet.'
      );
      return canvas.toDataURL('image/png');
    }

    const chartLeft = 410;
    const chartRight = width - 170;
    const chartTop = plotTop + 16;
    const chartBottom = height - 96;
    const chartWidth = chartRight - chartLeft;
    const chartHeight = chartBottom - chartTop;
    const maxVal = niceAxisMax(Math.max(...items.map((i) => i.value), 1));

    const ticks = 4;
    for (let t = 0; t <= ticks; t++) {
      const ratio = t / ticks;
      const x = chartLeft + ratio * chartWidth;
      const tickVal = Math.round(ratio * maxVal);

      ctx.strokeStyle = t === 0 ? '#94a3b8' : '#e2e8f0';
      ctx.lineWidth = t === 0 ? 2 : 1.5;
      ctx.beginPath();
      ctx.moveTo(x, chartTop);
      ctx.lineTo(x, chartBottom);
      ctx.stroke();

      ctx.fillStyle = '#64748b';
      ctx.font = '600 17px "Plus Jakarta Sans", system-ui, -apple-system, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(String(tickVal), x, chartBottom + 28);
    }

    const rowHeight = chartHeight / items.length;
    const barH = Math.min(36, rowHeight * 0.58);

    items.forEach((item, idx) => {
      const centerY = chartTop + rowHeight * idx + rowHeight / 2;
      const y = centerY - barH / 2;
      const barW = (item.value / maxVal) * chartWidth;
      const pct = total > 0 ? Math.round((item.value / total) * 100) : 0;

      // Label on left
      ctx.fillStyle = '#0f172a';
      ctx.font = '700 20px "Plus Jakarta Sans", system-ui, -apple-system, sans-serif';
      ctx.textAlign = 'right';
      ctx.fillText(truncateLabel(item.label, 30), chartLeft - 18, centerY + 7);

      // Bar
      ctx.fillStyle = item.color;
      roundRectPath(ctx, chartLeft, y, Math.max(barW, 6), barH, 8);
      ctx.fill();

      // Count + percentage on right
      ctx.fillStyle = '#0f172a';
      ctx.font = '700 19px "Plus Jakarta Sans", system-ui, -apple-system, sans-serif';
      ctx.textAlign = 'left';
      ctx.fillText(`${item.value} (${pct}%)`, chartLeft + Math.max(barW, 6) + 14, centerY + 7);
    });
  } else if (spec.kind === 'daily_trend') {
    const pts = spec.points;
    if (pts.length === 0) {
      drawEmptyCanvasMessage(
        ctx,
        width,
        plotTop,
        height,
        'No session attendance logs recorded yet for daily trend analysis.'
      );
      return canvas.toDataURL('image/png');
    }

    // Legend row
    const legendItems = [
      { label: 'Present', color: '#059669' },
      { label: 'Late', color: '#d97706' },
      { label: 'Absent / Excused', color: '#e11d48' },
    ];
    let lx = 64;
    legendItems.forEach((leg) => {
      ctx.fillStyle = leg.color;
      roundRectPath(ctx, lx, plotTop + 4, 20, 20, 5);
      ctx.fill();
      ctx.fillStyle = '#334155';
      ctx.font = '700 19px "Plus Jakarta Sans", system-ui, -apple-system, sans-serif';
      ctx.textAlign = 'left';
      ctx.fillText(leg.label, lx + 28, plotTop + 21);
      lx += ctx.measureText(leg.label).width + 64;
    });

    const chartLeft = 112;
    const chartRight = width - 72;
    const chartTop = plotTop + 58;
    const chartBottom = height - 130;
    const chartWidth = chartRight - chartLeft;
    const chartHeight = chartBottom - chartTop;
    const maxVal = niceAxisMax(Math.max(...pts.map((p) => p.total), 1));

    const ticks = 5;
    for (let t = 0; t <= ticks; t++) {
      const ratio = t / ticks;
      const y = chartBottom - ratio * chartHeight;
      ctx.strokeStyle = t === 0 ? '#94a3b8' : '#e2e8f0';
      ctx.lineWidth = t === 0 ? 2 : 1.5;
      ctx.beginPath();
      ctx.moveTo(chartLeft, y);
      ctx.lineTo(chartRight, y);
      ctx.stroke();

      ctx.fillStyle = '#64748b';
      ctx.font = '600 18px "Plus Jakarta Sans", system-ui, -apple-system, sans-serif';
      ctx.textAlign = 'right';
      ctx.fillText(String(Math.round(ratio * maxVal)), chartLeft - 14, y + 6);
    }

    const slotWidth = chartWidth / pts.length;
    const barWidth = Math.min(72, Math.max(18, slotWidth * 0.54));
    const labelStep = pts.length > 16 ? Math.ceil(pts.length / 12) : 1;

    pts.forEach((p, idx) => {
      const centerX = chartLeft + slotWidth * idx + slotWidth / 2;
      const x = centerX - barWidth / 2;

      const hPresent = (p.present / maxVal) * chartHeight;
      const hLate = (p.late / maxVal) * chartHeight;
      const hAbs = (p.absentOrExcused / maxVal) * chartHeight;

      let curBottom = chartBottom;
      if (hPresent > 0) {
        ctx.fillStyle = '#059669';
        ctx.fillRect(x, curBottom - hPresent, barWidth, hPresent);
        curBottom -= hPresent;
      }
      if (hLate > 0) {
        ctx.fillStyle = '#d97706';
        ctx.fillRect(x, curBottom - hLate, barWidth, hLate);
        curBottom -= hLate;
      }
      if (hAbs > 0) {
        ctx.fillStyle = '#e11d48';
        ctx.fillRect(x, curBottom - hAbs, barWidth, hAbs);
        curBottom -= hAbs;
      }

      if (p.total > 0 && pts.length <= 24) {
        ctx.fillStyle = '#0f172a';
        ctx.font = '700 17px "Plus Jakarta Sans", system-ui, -apple-system, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(String(p.total), centerX, Math.max(chartTop - 6, curBottom - 10));
      }

      if (idx % labelStep === 0 || idx === pts.length - 1) {
        ctx.fillStyle = '#334155';
        ctx.font = '600 17px "Plus Jakarta Sans", system-ui, -apple-system, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(p.label, centerX, chartBottom + 32);
      }
    });
  } else if (spec.kind === 'grouped_bar') {
    const pts = spec.points;
    if (pts.length === 0) {
      drawEmptyCanvasMessage(
        ctx,
        width,
        plotTop,
        height,
        'Create at least one cohort to visualize registered vs. attended counts.'
      );
      return canvas.toDataURL('image/png');
    }

    // Legend
    const legendItems = [
      { label: 'Registered Learners', color: '#94a3b8' },
      { label: 'Attended Learners (Present/Late)', color: '#059669' },
    ];
    let lx = 64;
    legendItems.forEach((leg) => {
      ctx.fillStyle = leg.color;
      roundRectPath(ctx, lx, plotTop + 4, 20, 20, 5);
      ctx.fill();
      ctx.fillStyle = '#334155';
      ctx.font = '700 19px "Plus Jakarta Sans", system-ui, -apple-system, sans-serif';
      ctx.textAlign = 'left';
      ctx.fillText(leg.label, lx + 28, plotTop + 21);
      lx += ctx.measureText(leg.label).width + 64;
    });

    const chartLeft = 112;
    const chartRight = width - 72;
    const chartTop = plotTop + 58;
    const chartBottom = height - 135;
    const chartWidth = chartRight - chartLeft;
    const chartHeight = chartBottom - chartTop;
    const maxVal = niceAxisMax(Math.max(...pts.flatMap((p) => [p.registered, p.attended]), 1));

    const ticks = 5;
    for (let t = 0; t <= ticks; t++) {
      const ratio = t / ticks;
      const y = chartBottom - ratio * chartHeight;
      ctx.strokeStyle = t === 0 ? '#94a3b8' : '#e2e8f0';
      ctx.lineWidth = t === 0 ? 2 : 1.5;
      ctx.beginPath();
      ctx.moveTo(chartLeft, y);
      ctx.lineTo(chartRight, y);
      ctx.stroke();

      ctx.fillStyle = '#64748b';
      ctx.font = '600 18px "Plus Jakarta Sans", system-ui, -apple-system, sans-serif';
      ctx.textAlign = 'right';
      ctx.fillText(String(Math.round(ratio * maxVal)), chartLeft - 14, y + 6);
    }

    const slotWidth = chartWidth / pts.length;
    const singleBarW = Math.min(72, Math.max(20, slotWidth * 0.28));
    const gap = Math.max(8, singleBarW * 0.2);

    pts.forEach((p, idx) => {
      const centerX = chartLeft + slotWidth * idx + slotWidth / 2;
      const regX = centerX - singleBarW - gap / 2;
      const attX = centerX + gap / 2;
      const regH = (p.registered / maxVal) * chartHeight;
      const attH = (p.attended / maxVal) * chartHeight;

      if (regH > 0) {
        ctx.fillStyle = '#94a3b8';
        roundRectPath(ctx, regX, chartBottom - regH, singleBarW, Math.max(regH, 4), 8);
        ctx.fill();
      }
      if (attH > 0) {
        ctx.fillStyle = '#059669';
        roundRectPath(ctx, attX, chartBottom - attH, singleBarW, Math.max(attH, 4), 8);
        ctx.fill();
      }

      ctx.fillStyle = '#475569';
      ctx.font = '700 18px "Plus Jakarta Sans", system-ui, -apple-system, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(String(p.registered), regX + singleBarW / 2, Math.max(chartTop - 6, chartBottom - regH - 10));

      ctx.fillStyle = '#065f46';
      ctx.font = '800 18px "Plus Jakarta Sans", system-ui, -apple-system, sans-serif';
      ctx.fillText(String(p.attended), attX + singleBarW / 2, Math.max(chartTop - 6, chartBottom - attH - 10));

      ctx.fillStyle = '#0f172a';
      ctx.font = '700 19px "Plus Jakarta Sans", system-ui, -apple-system, sans-serif';
      ctx.fillText(truncateLabel(p.label, 18), centerX, chartBottom + 34);

      ctx.fillStyle = '#0f766e';
      ctx.font = '700 16px "Plus Jakarta Sans", system-ui, -apple-system, sans-serif';
      ctx.fillText(`${p.ratePct}% rate`, centerX, chartBottom + 60);
    });
  }

  return canvas.toDataURL('image/png');
}

function drawPdfHeader(
  doc: jsPDF,
  title: string,
  subtitle: string,
  logoDataUrl: string | null
): number {
  const pageWidth = doc.internal.pageSize.getWidth();
  const rightMargin = pageWidth - 14;

  doc.setFillColor(15, 118, 110);
  doc.rect(0, 0, pageWidth, 6, 'F');
  doc.setFillColor(30, 58, 138);
  doc.rect(0, 6, pageWidth, 2, 'F');

  if (logoDataUrl) {
    doc.addImage(logoDataUrl, 'PNG', 14, 10, 15, 15);
  }

  const textStartX = logoDataUrl ? 33 : 14;
  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.text('SANGURUR COMPREHENSIVE SCHOOL  —  SDLR VISUALIZED CHART REPORT', textStartX, 16);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(71, 85, 105);
  doc.text(subtitle, textStartX, 22);

  const genDate = `Generated: ${new Date().toLocaleString('en-KE', { timeZone: 'Africa/Nairobi' })} (EAT)`;
  doc.text(genDate, rightMargin, 22, { align: 'right' });

  doc.setDrawColor(203, 213, 225);
  doc.setLineWidth(0.4);
  doc.line(14, 27, rightMargin, 27);

  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11.5);
  doc.text(title, 14, 34);

  return 38;
}

function drawPdfFooter(doc: jsPDF) {
  const pageCount = (doc as any).internal.getNumberOfPages();
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const rightMargin = pageWidth - 14;

  for (let i = 1; i <= pageCount; i++) {
    doc.setPage(i);
    doc.setDrawColor(226, 232, 240);
    doc.line(14, pageHeight - 11, rightMargin, pageHeight - 11);
    doc.setFontSize(7.5);
    doc.setTextColor(100, 116, 139);
    doc.text(
      'Sangurur Comprehensive School • Think, Code, Change the World • Sangurur Digital Learner Register (SDLR)',
      14,
      pageHeight - 6
    );
    doc.text(`Page ${i} of ${pageCount}`, rightMargin, pageHeight - 6, { align: 'right' });
  }
}

function buildSummaryTableForSpec(spec: ChartSpec): { head: string[][]; body: (string | number)[][] } {
  if (spec.kind === 'vertical_bar' || spec.kind === 'horizontal_bar') {
    const total = spec.items.reduce((s, item) => s + item.value, 0);
    return {
      head: [['Category', spec.unitLabel, 'Share (%)', 'Notes']],
      body:
        spec.items.length > 0
          ? spec.items.slice(0, 10).map((item) => [
              item.label,
              item.value,
              total > 0 ? `${Math.round((item.value / total) * 100)}%` : '0%',
              item.secondaryNote || '—',
            ])
          : [['No data recorded', 0, '0%', '—']],
    };
  }
  if (spec.kind === 'daily_trend') {
    return {
      head: [['Session Date', 'Present', 'Late', 'Absent / Excused', 'Total Logged']],
      body:
        spec.points.length > 0
          ? spec.points.slice(-12).map((p) => [p.date, p.present, p.late, p.absentOrExcused, p.total])
          : [['No session dates logged yet', 0, 0, 0, 0]],
    };
  }
  return {
    head: [['Cohort', 'Registered', 'Attended (Present/Late)', 'Attendance Rate']],
    body:
      spec.points.length > 0
        ? spec.points.map((p) => [p.fullName || p.label, p.registered, p.attended, `${p.ratePct}%`])
        : [['No cohorts configured yet', 0, 0, '0%']],
  };
}

export function downloadSingleChartPNG(spec: ChartSpec, scopeLabel: string, filenameBase?: string) {
  const dataUrl = renderChartSpecToDataUrl(spec, scopeLabel);
  if (!dataUrl) return;
  const link = document.createElement('a');
  const safeBase = (filenameBase || `SDLR_Chart_${spec.id}`).replace(/[^a-zA-Z0-9_-]+/g, '_');
  link.href = dataUrl;
  link.download = `${safeBase}.png`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}

export async function downloadSingleChartPDF(spec: ChartSpec, scopeLabel: string, filenameBase?: string) {
  const logoDataUrl = await getSchoolLogoDataUrl();
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const startY = drawPdfHeader(
    doc,
    spec.title,
    `${scopeLabel}  •  ${spec.subtitle}`,
    logoDataUrl
  );

  const imgDataUrl = renderChartSpecToDataUrl(spec, scopeLabel);
  const imgWidth = pageWidth - 28;
  const imgHeight = Math.min(118, imgWidth * (880 / 1600));
  if (imgDataUrl) {
    doc.setDrawColor(226, 232, 240);
    doc.rect(14, startY, imgWidth, imgHeight);
    doc.addImage(imgDataUrl, 'PNG', 14, startY, imgWidth, imgHeight);
  }

  const table = buildSummaryTableForSpec(spec);
  autoTable(doc, {
    startY: startY + imgHeight + 5,
    head: table.head,
    body: table.body,
    theme: 'grid',
    headStyles: { fillColor: [15, 118, 110], textColor: [255, 255, 255], fontStyle: 'bold' },
    styles: { fontSize: 8, cellPadding: 2 },
    margin: { left: 14, right: 14, bottom: 16 },
  });

  drawPdfFooter(doc);
  const safeBase = (filenameBase || `SDLR_Chart_${spec.id}`).replace(/[^a-zA-Z0-9_-]+/g, '_');
  doc.save(`${safeBase}.pdf`);
}

export async function downloadVisualizedDashboardReportPDF(
  specs: ChartSpec[],
  kpiSummary: VisualReportKpiSummary,
  filenameBase?: string
) {
  const logoDataUrl = await getSchoolLogoDataUrl();
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();

  // Page 1: Executive Overview KPIs + First Chart
  let startY = drawPdfHeader(
    doc,
    'Executive Visual Analytics & Chart Report',
    `Scope: ${kpiSummary.scopeLabel}  •  Period: ${kpiSummary.periodLabel}`,
    logoDataUrl
  );

  autoTable(doc, {
    startY,
    head: [
      [
        'Registered Learners',
        'Male / Female',
        'Cohorts (Active)',
        'Participating Schools',
        'Attendance Rate',
        'Register Entries',
        'Student Reactions',
      ],
    ],
    body: [
      [
        kpiSummary.totalLearners,
        `${kpiSummary.maleCount} M / ${kpiSummary.femaleCount} F`,
        `${kpiSummary.totalCohorts} (${kpiSummary.activeCohorts} Active)`,
        kpiSummary.distinctSchools,
        `${kpiSummary.attendanceRatePct}%`,
        kpiSummary.totalRegisterEntries,
        kpiSummary.studentReactionsCount,
      ],
    ],
    theme: 'grid',
    headStyles: { fillColor: [30, 58, 138], textColor: [255, 255, 255], fontStyle: 'bold' },
    styles: { fontSize: 8.5, cellPadding: 2.4, halign: 'center' },
    margin: { left: 14, right: 14 },
  });

  const firstSpec = specs[0];
  if (firstSpec) {
    const afterKpiY = ((doc as any).lastAutoTable?.finalY || startY + 18) + 5;
    const imgWidth = pageWidth - 28;
    const imgHeight = Math.min(112, imgWidth * (880 / 1600));
    const imgDataUrl = renderChartSpecToDataUrl(firstSpec, kpiSummary.scopeLabel);
    if (imgDataUrl) {
      doc.setDrawColor(226, 232, 240);
      doc.rect(14, afterKpiY, imgWidth, imgHeight);
      doc.addImage(imgDataUrl, 'PNG', 14, afterKpiY, imgWidth, imgHeight);
    }
  }

  // Subsequent pages: 1 full-clarity Chart + Data Table per page
  for (let i = 1; i < specs.length; i++) {
    const spec = specs[i];
    doc.addPage('a4', 'landscape');
    startY = drawPdfHeader(
      doc,
      `${i + 1}. ${spec.title}`,
      `${kpiSummary.scopeLabel}  •  ${spec.subtitle}`,
      logoDataUrl
    );

    const imgWidth = pageWidth - 28;
    const imgHeight = Math.min(110, imgWidth * (880 / 1600));
    const imgDataUrl = renderChartSpecToDataUrl(spec, kpiSummary.scopeLabel);
    if (imgDataUrl) {
      doc.setDrawColor(226, 232, 240);
      doc.rect(14, startY, imgWidth, imgHeight);
      doc.addImage(imgDataUrl, 'PNG', 14, startY, imgWidth, imgHeight);
    }

    const table = buildSummaryTableForSpec(spec);
    autoTable(doc, {
      startY: startY + imgHeight + 4,
      head: table.head,
      body: table.body,
      theme: 'grid',
      headStyles: { fillColor: [15, 118, 110], textColor: [255, 255, 255], fontStyle: 'bold' },
      styles: { fontSize: 7.5, cellPadding: 1.8 },
      margin: { left: 14, right: 14, bottom: 16 },
    });
  }

  drawPdfFooter(doc);
  const safeName = (filenameBase || 'SDLR_Visual_Chart_Report').replace(/[^a-zA-Z0-9_-]+/g, '_');
  doc.save(`${safeName}.pdf`);
}
