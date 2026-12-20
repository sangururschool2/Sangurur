import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import ExcelJS from 'exceljs';
import { getSchoolLogoDataUrl } from './logoAsset';
import { AprilAugustComparativeReport } from '../utils/aprilAugustComparativeUtils';

export type ComparativeChartId =
  | 'overview_enrollment'
  | 'learner_retention'
  | 'understanding_shift'
  | 'learning_areas_covered'
  | 'support_needed_areas'
  | 'education_levels'
  | 'top_schools';

export const COMPARATIVE_CHART_TITLES: Record<ComparativeChartId, string> = {
  overview_enrollment: 'April vs. August Enrollment & Attendance Comparison',
  learner_retention: 'Learner Retention & Continuity (April to August)',
  understanding_shift: 'Learner Understanding Distribution (April vs. August)',
  learning_areas_covered: 'All Learning Areas Covered (April vs. August Sessions)',
  support_needed_areas: 'Learning Areas Where Students Needed More Support',
  education_levels: 'Attendance by Education Level (April vs. August)',
  top_schools: 'Top Participating Schools (April vs. August)',
};

const COLOR_APRIL = '#2563eb'; // Royal Blue
const COLOR_AUGUST = '#059669'; // Deep Emerald
const COLOR_RETURNING = '#0f766e'; // Teal
const COLOR_APRIL_ONLY = '#94a3b8'; // Slate
const COLOR_SUPPORT_HIGH = '#e11d48'; // Crimson
const COLOR_SUPPORT_FAIR = '#d97706'; // Amber

function roundRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const radius = Math.min(r, Math.max(0, w / 2), Math.max(0, h / 2));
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

function truncateText(text: string, maxChars: number): string {
  const clean = String(text || '').trim();
  if (clean.length <= maxChars) return clean;
  return `${clean.slice(0, Math.max(1, maxChars - 1))}…`;
}

function niceAxisMax(rawMax: number): number {
  if (rawMax <= 0) return 5;
  if (rawMax <= 5) return 5;
  if (rawMax <= 10) return 10;
  const mag = Math.pow(10, Math.floor(Math.log10(rawMax)));
  const frac = rawMax / mag;
  let nice = 1;
  if (frac <= 1.2) nice = 1.2;
  else if (frac <= 1.5) nice = 1.5;
  else if (frac <= 2) nice = 2;
  else if (frac <= 2.5) nice = 2.5;
  else if (frac <= 3) nice = 3;
  else if (frac <= 4) nice = 4;
  else if (frac <= 5) nice = 5;
  else if (frac <= 6) nice = 6;
  else if (frac <= 8) nice = 8;
  else nice = 10;
  return Math.ceil(nice * mag);
}

function drawCanvasFrame(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  title: string,
  subtitle: string
): number {
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, height);

  ctx.fillStyle = '#0f766e';
  ctx.fillRect(0, 0, width, 12);
  ctx.fillStyle = '#1e3a8a';
  ctx.fillRect(0, 12, width, 4);

  ctx.fillStyle = '#0f766e';
  ctx.font = 'bold 20px "Plus Jakarta Sans", system-ui, -apple-system, sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText('SANGURUR COMPREHENSIVE SCHOOL  •  APRIL TO AUGUST COMPARATIVE ANALYTICS', 64, 56);

  ctx.fillStyle = '#475569';
  ctx.font = '600 17px "Plus Jakarta Sans", system-ui, -apple-system, sans-serif';
  ctx.textAlign = 'right';
  ctx.fillText('Nov/Dec Bootcamp Excluded', width - 64, 56);

  ctx.fillStyle = '#0f172a';
  ctx.font = '800 33px "Plus Jakarta Sans", system-ui, -apple-system, sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText(title, 64, 106);

  ctx.fillStyle = '#64748b';
  ctx.font = '500 19px "Plus Jakarta Sans", system-ui, -apple-system, sans-serif';
  ctx.fillText(subtitle, 64, 138);

  ctx.strokeStyle = '#e2e8f0';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(64, 158);
  ctx.lineTo(width - 64, 158);
  ctx.stroke();

  // Footer
  ctx.fillStyle = '#94a3b8';
  ctx.font = '500 15px "Plus Jakarta Sans", system-ui, -apple-system, sans-serif';
  ctx.textAlign = 'left';
  const genTime = new Date().toLocaleString('en-KE', { timeZone: 'Africa/Nairobi' });
  ctx.fillText(`Generated ${genTime} (EAT)  •  Think, Code, Change the World`, 64, height - 30);

  return 184;
}

function drawLegend(
  ctx: CanvasRenderingContext2D,
  startX: number,
  y: number,
  items: Array<{ label: string; color: string }>
) {
  let x = startX;
  items.forEach((it) => {
    ctx.fillStyle = it.color;
    roundRectPath(ctx, x, y, 20, 20, 5);
    ctx.fill();
    ctx.fillStyle = '#334155';
    ctx.font = '700 18px "Plus Jakarta Sans", system-ui, -apple-system, sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText(it.label, x + 28, y + 17);
    x += ctx.measureText(it.label).width + 62;
  });
}

function drawEmptyState(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  topY: number,
  message: string
) {
  ctx.fillStyle = '#f8fafc';
  roundRectPath(ctx, 80, topY + 40, width - 160, height - topY - 110, 18);
  ctx.fill();
  ctx.strokeStyle = '#cbd5e1';
  ctx.lineWidth = 2;
  ctx.stroke();

  ctx.fillStyle = '#475569';
  ctx.font = '600 23px "Plus Jakarta Sans", system-ui, -apple-system, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(message, width / 2, (topY + height - 40) / 2);
}

function drawVerticalGroupedBars(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  plotTop: number,
  points: Array<{ label: string; a: number; b: number; suffix?: string }>,
  legendA: string,
  legendB: string,
  colorA: string,
  colorB: string
) {
  drawLegend(ctx, 64, plotTop + 4, [
    { label: legendA, color: colorA },
    { label: legendB, color: colorB },
  ]);

  const maxRaw = Math.max(...points.flatMap((p) => [p.a, p.b]), 1);
  const maxVal = niceAxisMax(maxRaw);
  const chartLeft = 112;
  const chartRight = width - 72;
  const chartTop = plotTop + 60;
  const chartBottom = height - 122;
  const chartW = chartRight - chartLeft;
  const chartH = chartBottom - chartTop;

  for (let t = 0; t <= 5; t++) {
    const ratio = t / 5;
    const y = chartBottom - ratio * chartH;
    ctx.strokeStyle = t === 0 ? '#94a3b8' : '#e2e8f0';
    ctx.lineWidth = t === 0 ? 2 : 1.5;
    ctx.beginPath();
    ctx.moveTo(chartLeft, y);
    ctx.lineTo(chartRight, y);
    ctx.stroke();

    ctx.fillStyle = '#64748b';
    ctx.font = '600 17px "Plus Jakarta Sans", system-ui, -apple-system, sans-serif';
    ctx.textAlign = 'right';
    ctx.fillText(String(Math.round(ratio * maxVal)), chartLeft - 14, y + 6);
  }

  const slotW = chartW / Math.max(points.length, 1);
  const barW = Math.min(72, Math.max(22, slotW * 0.28));
  const gap = Math.max(8, barW * 0.18);

  points.forEach((p, idx) => {
    const cx = chartLeft + slotW * idx + slotW / 2;
    const xA = cx - barW - gap / 2;
    const xB = cx + gap / 2;
    const hA = (p.a / maxVal) * chartH;
    const hB = (p.b / maxVal) * chartH;

    if (p.a > 0) {
      ctx.fillStyle = colorA;
      roundRectPath(ctx, xA, chartBottom - hA, barW, Math.max(hA, 4), 8);
      ctx.fill();
    }
    if (p.b > 0) {
      ctx.fillStyle = colorB;
      roundRectPath(ctx, xB, chartBottom - hB, barW, Math.max(hB, 4), 8);
      ctx.fill();
    }

    ctx.fillStyle = '#1e3a8a';
    ctx.font = '800 18px "Plus Jakarta Sans", system-ui, -apple-system, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(`${p.a}${p.suffix || ''}`, xA + barW / 2, Math.max(chartTop - 8, chartBottom - hA - 10));

    ctx.fillStyle = '#065f46';
    ctx.fillText(`${p.b}${p.suffix || ''}`, xB + barW / 2, Math.max(chartTop - 8, chartBottom - hB - 10));

    ctx.fillStyle = '#0f172a';
    ctx.font = '700 18px "Plus Jakarta Sans", system-ui, -apple-system, sans-serif';
    ctx.fillText(truncateText(p.label, 18), cx, chartBottom + 36);
  });
}

function drawHorizontalGroupedBars(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  plotTop: number,
  points: Array<{ label: string; a: number; b: number; note?: string }>,
  legendA: string,
  legendB: string,
  colorA: string,
  colorB: string,
  stacked = false
) {
  drawLegend(ctx, 64, plotTop + 4, [
    { label: legendA, color: colorA },
    { label: legendB, color: colorB },
  ]);

  const rows = points.slice(0, 10);
  const maxRaw = stacked
    ? Math.max(...rows.map((r) => r.a + r.b), 1)
    : Math.max(...rows.flatMap((r) => [r.a, r.b]), 1);
  const maxVal = niceAxisMax(maxRaw);

  const chartLeft = 430;
  const chartRight = width - 175;
  const chartTop = plotTop + 52;
  const chartBottom = height - 88;
  const chartW = chartRight - chartLeft;
  const chartH = chartBottom - chartTop;

  for (let t = 0; t <= 4; t++) {
    const ratio = t / 4;
    const x = chartLeft + ratio * chartW;
    ctx.strokeStyle = t === 0 ? '#94a3b8' : '#e2e8f0';
    ctx.lineWidth = t === 0 ? 2 : 1.5;
    ctx.beginPath();
    ctx.moveTo(x, chartTop);
    ctx.lineTo(x, chartBottom);
    ctx.stroke();

    ctx.fillStyle = '#64748b';
    ctx.font = '600 16px "Plus Jakarta Sans", system-ui, -apple-system, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(String(Math.round(ratio * maxVal)), x, chartBottom + 26);
  }

  const rowH = chartH / Math.max(rows.length, 1);

  rows.forEach((r, idx) => {
    const cy = chartTop + rowH * idx + rowH / 2;

    ctx.fillStyle = '#0f172a';
    ctx.font = '700 19px "Plus Jakarta Sans", system-ui, -apple-system, sans-serif';
    ctx.textAlign = 'right';
    ctx.fillText(truncateText(r.label, 34), chartLeft - 18, cy + 6);

    if (stacked) {
      const barH = Math.min(34, rowH * 0.56);
      const y = cy - barH / 2;
      const wA = (r.a / maxVal) * chartW;
      const wB = (r.b / maxVal) * chartW;

      if (r.a > 0) {
        ctx.fillStyle = colorA;
        roundRectPath(ctx, chartLeft, y, Math.max(wA, 4), barH, 6);
        ctx.fill();
      }
      if (r.b > 0) {
        ctx.fillStyle = colorB;
        roundRectPath(ctx, chartLeft + wA, y, Math.max(wB, 4), barH, 6);
        ctx.fill();
      }

      const endX = chartLeft + wA + wB + 12;
      ctx.fillStyle = '#0f172a';
      ctx.font = '700 17px "Plus Jakarta Sans", system-ui, -apple-system, sans-serif';
      ctx.textAlign = 'left';
      ctx.fillText(r.note || `${r.a + r.b} total`, endX, cy + 6);
    } else {
      const singleH = Math.min(18, rowH * 0.3);
      const yA = cy - singleH - 2;
      const yB = cy + 2;
      const wA = (r.a / maxVal) * chartW;
      const wB = (r.b / maxVal) * chartW;

      if (r.a > 0) {
        ctx.fillStyle = colorA;
        roundRectPath(ctx, chartLeft, yA, Math.max(wA, 4), singleH, 4);
        ctx.fill();
      }
      if (r.b > 0) {
        ctx.fillStyle = colorB;
        roundRectPath(ctx, chartLeft, yB, Math.max(wB, 4), singleH, 4);
        ctx.fill();
      }

      ctx.fillStyle = '#334155';
      ctx.font = '700 16px "Plus Jakarta Sans", system-ui, -apple-system, sans-serif';
      ctx.textAlign = 'left';
      ctx.fillText(`Apr ${r.a} · Aug ${r.b}`, chartLeft + Math.max(wA, wB) + 12, cy + 5);
    }
  });
}

export function renderComparativeChartToDataUrl(
  chartId: ComparativeChartId,
  report: AprilAugustComparativeReport
): string {
  const width = 1600;
  const height = 880;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';

  const title = COMPARATIVE_CHART_TITLES[chartId];
  const scopeSub = `${report.april.label} (${report.april.code}) vs. ${report.august.label} (${report.august.code})`;
  const plotTop = drawCanvasFrame(ctx, width, height, title, scopeSub);

  if (chartId === 'overview_enrollment') {
    drawVerticalGroupedBars(
      ctx,
      width,
      height,
      plotTop,
      [
        { label: 'Enrolled', a: report.april.enrolledCount, b: report.august.enrolledCount },
        {
          label: 'Attended (Unique)',
          a: report.april.attendedLearnersCount,
          b: report.august.attendedLearnersCount,
        },
        {
          label: 'Attendance %',
          a: report.april.attendanceRatePct,
          b: report.august.attendanceRatePct,
          suffix: '%',
        },
        {
          label: 'Topics Covered',
          a: report.april.topicsCoveredCount,
          b: report.august.topicsCoveredCount,
        },
        {
          label: 'Mastery %',
          a: report.april.masteryPct,
          b: report.august.masteryPct,
          suffix: '%',
        },
      ],
      report.april.label,
      report.august.label,
      COLOR_APRIL,
      COLOR_AUGUST
    );
  } else if (chartId === 'learner_retention') {
    const items = [
      {
        label: 'Returning (Both)',
        value: report.overlap.returningCount,
        color: COLOR_RETURNING,
        note: `${report.overlap.retentionRatePct}% retention`,
      },
      {
        label: 'New in August',
        value: report.overlap.augustNewCount,
        color: COLOR_AUGUST,
        note: 'First-time August',
      },
      {
        label: 'April Only',
        value: report.overlap.aprilOnlyCount,
        color: COLOR_APRIL_ONLY,
        note: 'Did not return',
      },
    ];
    const total = items.reduce((s, i) => s + i.value, 0);
    if (total === 0) {
      drawEmptyState(ctx, width, height, plotTop, 'No enrolled learners found in April or August cohorts.');
    } else {
      const chartLeft = 140;
      const chartRight = width - 100;
      const chartTop = plotTop + 42;
      const chartBottom = height - 132;
      const chartW = chartRight - chartLeft;
      const chartH = chartBottom - chartTop;
      const maxVal = niceAxisMax(Math.max(...items.map((i) => i.value), 1));

      for (let t = 0; t <= 5; t++) {
        const ratio = t / 5;
        const y = chartBottom - ratio * chartH;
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

      const slotW = chartW / items.length;
      const barW = Math.min(180, slotW * 0.5);

      items.forEach((item, idx) => {
        const cx = chartLeft + slotW * idx + slotW / 2;
        const x = cx - barW / 2;
        const barH = (item.value / maxVal) * chartH;
        const pct = Math.round((item.value / total) * 100);

        if (item.value > 0) {
          ctx.fillStyle = item.color;
          roundRectPath(ctx, x, chartBottom - barH, barW, Math.max(barH, 4), 10);
          ctx.fill();
        }
        ctx.fillStyle = '#0f172a';
        ctx.font = '800 24px "Plus Jakarta Sans", system-ui, -apple-system, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(`${item.value} (${pct}%)`, cx, Math.max(chartTop - 10, chartBottom - barH - 14));

        ctx.font = '700 21px "Plus Jakarta Sans", system-ui, -apple-system, sans-serif';
        ctx.fillText(item.label, cx, chartBottom + 38);

        ctx.fillStyle = '#64748b';
        ctx.font = '500 17px "Plus Jakarta Sans", system-ui, -apple-system, sans-serif';
        ctx.fillText(item.note, cx, chartBottom + 66);
      });
    }
  } else if (chartId === 'understanding_shift') {
    const total = report.april.ratedCount + report.august.ratedCount;
    if (total === 0) {
      drawEmptyState(ctx, width, height, plotTop, 'No understanding ratings submitted yet for April or August.');
    } else {
      drawVerticalGroupedBars(
        ctx,
        width,
        height,
        plotTop,
        report.understandingComparison.map((u) => ({
          label: u.label,
          a: u.aprilCount,
          b: u.augustCount,
        })),
        report.april.label,
        report.august.label,
        COLOR_APRIL,
        COLOR_AUGUST
      );
    }
  } else if (chartId === 'learning_areas_covered') {
    if (report.learningAreas.length === 0) {
      drawEmptyState(ctx, width, height, plotTop, 'No learning areas logged in April or August registers yet.');
    } else {
      drawHorizontalGroupedBars(
        ctx,
        width,
        height,
        plotTop,
        report.learningAreas.slice(0, 10).map((a) => ({
          label: a.areaTitle,
          a: a.aprilEntries,
          b: a.augustEntries,
        })),
        'April Sessions',
        'August Sessions',
        COLOR_APRIL,
        COLOR_AUGUST
      );
    }
  } else if (chartId === 'support_needed_areas') {
    if (report.supportAreas.length === 0) {
      drawEmptyState(ctx, width, height, plotTop, 'No Fair or Needs-Support flags recorded in April or August.');
    } else {
      drawHorizontalGroupedBars(
        ctx,
        width,
        height,
        plotTop,
        report.supportAreas.slice(0, 10).map((a) => ({
          label: a.areaTitle,
          a: a.needsSupportCount,
          b: a.fairCount,
          note: `${a.supportNeedCount} flags (${a.supportNeedPct}%)`,
        })),
        'Needs Support',
        'Fair (Review)',
        COLOR_SUPPORT_HIGH,
        COLOR_SUPPORT_FAIR,
        true
      );
    }
  } else if (chartId === 'education_levels') {
    const activeLevels = report.educationLevels.filter(
      (l) => l.aprilEnrolled > 0 || l.augustEnrolled > 0
    );
    if (activeLevels.length === 0) {
      drawEmptyState(ctx, width, height, plotTop, 'No grade-level breakdown available yet.');
    } else {
      drawVerticalGroupedBars(
        ctx,
        width,
        height,
        plotTop,
        activeLevels.map((l) => ({
          label: l.label.replace(' Primary', ' Pri.').replace(' School', ' Sch.'),
          a: l.aprilEnrolled,
          b: l.augustEnrolled,
        })),
        'April Enrolled',
        'August Enrolled',
        COLOR_APRIL,
        COLOR_AUGUST
      );
    }
  } else if (chartId === 'top_schools') {
    if (report.schools.length === 0) {
      drawEmptyState(ctx, width, height, plotTop, 'No school affiliations recorded yet.');
    } else {
      drawHorizontalGroupedBars(
        ctx,
        width,
        height,
        plotTop,
        report.schools.slice(0, 10).map((s) => ({
          label: s.schoolName,
          a: s.aprilCount,
          b: s.augustCount,
        })),
        'April Learners',
        'August Learners',
        COLOR_APRIL,
        COLOR_AUGUST
      );
    }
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
    doc.addImage(logoDataUrl, 'PNG', 14, 10, 14, 14);
  }
  const textX = logoDataUrl ? 32 : 14;

  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12.5);
  doc.text('SANGURUR COMPREHENSIVE SCHOOL  —  APRIL TO AUGUST COMPARATIVE REPORT', textX, 15.5);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.2);
  doc.setTextColor(71, 85, 105);
  doc.text(subtitle, textX, 21.5);

  const gen = `Generated: ${new Date().toLocaleString('en-KE', { timeZone: 'Africa/Nairobi' })} (EAT)`;
  doc.text(gen, rightMargin, 21.5, { align: 'right' });

  doc.setDrawColor(203, 213, 225);
  doc.setLineWidth(0.35);
  doc.line(14, 26, rightMargin, 26);

  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.text(title, 14, 32.5);

  return 36.5;
}

function drawPdfFooter(doc: jsPDF) {
  const pageCount = (doc as any).internal.getNumberOfPages();
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const rightMargin = pageWidth - 14;

  for (let i = 1; i <= pageCount; i++) {
    doc.setPage(i);
    doc.setDrawColor(226, 232, 240);
    doc.line(14, pageHeight - 10.5, rightMargin, pageHeight - 10.5);
    doc.setFontSize(7.4);
    doc.setTextColor(100, 116, 139);
    doc.text(
      'Sangurur Comprehensive School • April–August Comparative Analysis (Nov/Dec Bootcamp Excluded) • SDLR',
      14,
      pageHeight - 5.5
    );
    doc.text(`Page ${i} of ${pageCount}`, rightMargin, pageHeight - 5.5, { align: 'right' });
  }
}

export function downloadComparativeChartPNG(
  chartId: ComparativeChartId,
  report: AprilAugustComparativeReport,
  filenameBase?: string
) {
  const dataUrl = renderComparativeChartToDataUrl(chartId, report);
  if (!dataUrl) return;
  const link = document.createElement('a');
  const safeBase = (filenameBase || `SDLR_Apr_Aug_${chartId}`).replace(/[^a-zA-Z0-9_-]+/g, '_');
  link.href = dataUrl;
  link.download = `${safeBase}.png`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}

export async function downloadComparativeChartPDF(
  chartId: ComparativeChartId,
  report: AprilAugustComparativeReport,
  filenameBase?: string
) {
  const logoDataUrl = await getSchoolLogoDataUrl();
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();

  const startY = drawPdfHeader(
    doc,
    COMPARATIVE_CHART_TITLES[chartId],
    `${report.april.label} vs. ${report.august.label}  •  Nov/Dec Bootcamp Excluded`,
    logoDataUrl
  );

  const imgData = renderComparativeChartToDataUrl(chartId, report);
  const imgW = pageWidth - 28;
  const imgH = Math.min(138, imgW * (880 / 1600));
  if (imgData) {
    doc.setDrawColor(226, 232, 240);
    doc.rect(14, startY, imgW, imgH);
    doc.addImage(imgData, 'PNG', 14, startY, imgW, imgH);
  }

  drawPdfFooter(doc);
  const safeBase = (filenameBase || `SDLR_Apr_Aug_${chartId}`).replace(/[^a-zA-Z0-9_-]+/g, '_');
  doc.save(`${safeBase}.pdf`);
}

export async function generateAprilAugustComparativePDF(
  report: AprilAugustComparativeReport,
  filenameBase?: string
) {
  const logoDataUrl = await getSchoolLogoDataUrl();
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();

  const excludedNote =
    report.excludedNovDecCohorts.length > 0
      ? `Excluded: ${report.excludedNovDecCohorts.map((c) => c.name).join(', ')}`
      : 'Nov/Dec Bootcamp Excluded';

  // PAGE 1: Executive Summary KPIs, Scope, Key Findings & Recommendations
  let y = drawPdfHeader(
    doc,
    '1. Executive Summary & Comparative Overview (April to August)',
    `${report.april.label} (${report.april.dateRange})  vs.  ${report.august.label} (${report.august.dateRange})  •  ${excludedNote}`,
    logoDataUrl
  );

  autoTable(doc, {
    startY: y,
    head: [
      [
        'Metric',
        `${report.april.label} (Baseline)`,
        `${report.august.label} (Comparison)`,
        'Change / Growth',
      ],
    ],
    body: [
      [
        'Enrolled Learners',
        report.april.enrolledCount,
        report.august.enrolledCount,
        `${report.deltas.enrolledDelta >= 0 ? '+' : ''}${report.deltas.enrolledDelta}${
          report.deltas.enrolledPctChange !== null ? ` (${report.deltas.enrolledPctChange >= 0 ? '+' : ''}${report.deltas.enrolledPctChange}%)` : ''
        }`,
      ],
      [
        'Unique Attended Learners (Present / Late)',
        report.april.attendedLearnersCount,
        report.august.attendedLearnersCount,
        `${report.deltas.attendedDelta >= 0 ? '+' : ''}${report.deltas.attendedDelta}${
          report.deltas.attendedPctChange !== null ? ` (${report.deltas.attendedPctChange >= 0 ? '+' : ''}${report.deltas.attendedPctChange}%)` : ''
        }`,
      ],
      [
        'Attendance Rate (%)',
        `${report.april.attendanceRatePct}%`,
        `${report.august.attendanceRatePct}%`,
        `${report.deltas.attendanceRateDeltaPct >= 0 ? '+' : ''}${report.deltas.attendanceRateDeltaPct} pp`,
      ],
      [
        'Total Register Entries Logged',
        report.april.totalEntries,
        report.august.totalEntries,
        `${report.deltas.entriesDelta >= 0 ? '+' : ''}${report.deltas.entriesDelta}`,
      ],
      [
        'Learning Areas Covered',
        report.april.learningAreasCount,
        report.august.learningAreasCount,
        `${report.deltas.areasDelta >= 0 ? '+' : ''}${report.deltas.areasDelta}`,
      ],
      [
        'Distinct Topics Covered',
        report.april.topicsCoveredCount,
        report.august.topicsCoveredCount,
        `${report.deltas.topicsDelta >= 0 ? '+' : ''}${report.deltas.topicsDelta}`,
      ],
      [
        'Mastery Rate (Excellent + Good)',
        `${report.april.masteryPct}%`,
        `${report.august.masteryPct}%`,
        `${report.deltas.masteryDeltaPct >= 0 ? '+' : ''}${report.deltas.masteryDeltaPct} pp`,
      ],
      [
        'Support Need Rate (Fair + Needs Support)',
        `${report.april.supportNeedPct}%`,
        `${report.august.supportNeedPct}%`,
        `${report.deltas.supportNeedDeltaPct >= 0 ? '+' : ''}${report.deltas.supportNeedDeltaPct} pp`,
      ],
      [
        'Gender Split (Male / Female)',
        `${report.april.maleCount} M / ${report.april.femaleCount} F`,
        `${report.august.maleCount} M / ${report.august.femaleCount} F`,
        '—',
      ],
    ],
    theme: 'grid',
    headStyles: { fillColor: [30, 58, 138], textColor: [255, 255, 255], fontStyle: 'bold' },
    styles: { fontSize: 8.2, cellPadding: 2.1 },
    columnStyles: {
      1: { halign: 'center' },
      2: { halign: 'center' },
      3: { halign: 'center', fontStyle: 'bold' },
    },
    margin: { left: 14, right: 14 },
  });

  y = ((doc as any).lastAutoTable?.finalY || y + 60) + 5;

  // Retention Summary Box
  autoTable(doc, {
    startY: y,
    head: [['Returning (Both April & August)', 'Retention Rate (%)', 'New in August', 'April Only (Did Not Return)', 'Total Unique Learners']],
    body: [
      [
        report.overlap.returningCount,
        `${report.overlap.retentionRatePct}%`,
        report.overlap.augustNewCount,
        report.overlap.aprilOnlyCount,
        report.overlap.totalUniqueLearnersCount,
      ],
    ],
    theme: 'grid',
    headStyles: { fillColor: [15, 118, 110], textColor: [255, 255, 255], fontStyle: 'bold' },
    styles: { fontSize: 8.5, cellPadding: 2.4, halign: 'center', fontStyle: 'bold' },
    margin: { left: 14, right: 14 },
  });

  y = ((doc as any).lastAutoTable?.finalY || y + 18) + 6;

  // Key Analytical Insights & Recommendations
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.setTextColor(15, 23, 42);
  doc.text('Key Analytical Findings', 14, y);
  y += 4.5;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.1);
  doc.setTextColor(51, 65, 85);
  report.insights.slice(0, 5).forEach((line) => {
    const wrapped = doc.splitTextToSize(`• ${line}`, pageWidth - 28);
    doc.text(wrapped, 14, y);
    y += wrapped.length * 3.8 + 1;
  });

  y += 2;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.setTextColor(15, 23, 42);
  doc.text('Recommended Action Plan', 14, y);
  y += 4.5;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.1);
  doc.setTextColor(51, 65, 85);
  report.recommendations.slice(0, 4).forEach((line) => {
    const wrapped = doc.splitTextToSize(`• ${line}`, pageWidth - 28);
    doc.text(wrapped, 14, y);
    y += wrapped.length * 3.8 + 1;
  });

  // PAGE 2: Visual Graphs — Overview & Learner Retention
  const chartPages: Array<{
    pageTitle: string;
    leftChart: ComparativeChartId;
    rightChart: ComparativeChartId;
  }> = [
    {
      pageTitle: '2. Visual Analytics: Enrollment, Attendance & Learner Retention',
      leftChart: 'overview_enrollment',
      rightChart: 'learner_retention',
    },
    {
      pageTitle: '3. Visual Analytics: Understanding Shift & Education Level Comparison',
      leftChart: 'understanding_shift',
      rightChart: 'education_levels',
    },
  ];

  for (const cp of chartPages) {
    doc.addPage('a4', 'landscape');
    const sy = drawPdfHeader(
      doc,
      cp.pageTitle,
      `${report.april.label} vs. ${report.august.label}  •  ${excludedNote}`,
      logoDataUrl
    );
    const halfW = (pageWidth - 34) / 2;
    const imgH = halfW * (880 / 1600);
    const leftImg = renderComparativeChartToDataUrl(cp.leftChart, report);
    const rightImg = renderComparativeChartToDataUrl(cp.rightChart, report);
    if (leftImg) {
      doc.setDrawColor(226, 232, 240);
      doc.rect(14, sy + 2, halfW, imgH);
      doc.addImage(leftImg, 'PNG', 14, sy + 2, halfW, imgH);
    }
    if (rightImg) {
      doc.setDrawColor(226, 232, 240);
      doc.rect(14 + halfW + 6, sy + 2, halfW, imgH);
      doc.addImage(rightImg, 'PNG', 14 + halfW + 6, sy + 2, halfW, imgH);
    }

    // Add concise supporting data table underneath
    if (cp.leftChart === 'understanding_shift') {
      autoTable(doc, {
        startY: sy + imgH + 10,
        head: [['Understanding Level', 'April Count', 'April %', 'August Count', 'August %', 'Change']],
        body: report.understandingComparison.map((u) => [
          u.label,
          u.aprilCount,
          `${u.aprilPct}%`,
          u.augustCount,
          `${u.augustPct}%`,
          `${u.delta >= 0 ? '+' : ''}${u.delta}`,
        ]),
        theme: 'grid',
        headStyles: { fillColor: [30, 58, 138], textColor: [255, 255, 255], fontStyle: 'bold' },
        styles: { fontSize: 8, cellPadding: 2, halign: 'center' },
        columnStyles: { 0: { halign: 'left', fontStyle: 'bold' } },
        margin: { left: 14, right: 14, bottom: 16 },
      });
    } else {
      autoTable(doc, {
        startY: sy + imgH + 10,
        head: [['School Name', 'April Learners', 'August Learners', 'Returning', 'Total Unique', 'Growth']],
        body:
          report.schools.length > 0
            ? report.schools.slice(0, 8).map((s) => [
                s.schoolName,
                s.aprilCount,
                s.augustCount,
                s.returningCount,
                s.totalUniqueCount,
                `${s.delta >= 0 ? '+' : ''}${s.delta}`,
              ])
            : [['No school data available', 0, 0, 0, 0, '0']],
        theme: 'grid',
        headStyles: { fillColor: [15, 118, 110], textColor: [255, 255, 255], fontStyle: 'bold' },
        styles: { fontSize: 7.8, cellPadding: 1.9, halign: 'center' },
        columnStyles: { 0: { halign: 'left', fontStyle: 'bold' } },
        margin: { left: 14, right: 14, bottom: 16 },
      });
    }
  }

  // PAGE 4: All Learning Areas Covered (Graph + Full Table)
  doc.addPage('a4', 'landscape');
  y = drawPdfHeader(
    doc,
    '4. All Learning Areas Covered (April & August)',
    `${report.learningAreas.length} Learning Areas  •  ${report.topics.length} Distinct Topics Covered`,
    logoDataUrl
  );
  const areasImg = renderComparativeChartToDataUrl('learning_areas_covered', report);
  const fullW = pageWidth - 28;
  const fullH = Math.min(82, fullW * (880 / 1600));
  if (areasImg) {
    doc.setDrawColor(226, 232, 240);
    doc.rect(14, y, fullW, fullH);
    doc.addImage(areasImg, 'PNG', 14, y, fullW, fullH);
  }
  autoTable(doc, {
    startY: y + fullH + 4,
    head: [['Learning Area', 'Cohorts', 'Topics Covered', 'Apr Logs', 'Aug Logs', 'Learners', 'Mastery %', 'Support Flags']],
    body:
      report.learningAreas.length > 0
        ? report.learningAreas.map((a) => [
            a.areaTitle,
            a.presence === 'both' ? 'Apr & Aug' : a.presence === 'april' ? 'April Only' : 'August Only',
            a.allTopics.slice(0, 6).join('; ') || '—',
            a.aprilEntries,
            a.augustEntries,
            a.totalUniqueLearners,
            a.ratedCount > 0 ? `${a.masteryPct}%` : '—',
            a.supportNeedCount,
          ])
        : [['No learning areas recorded yet', '—', '—', 0, 0, 0, '—', 0]],
    theme: 'grid',
    headStyles: { fillColor: [15, 118, 110], textColor: [255, 255, 255], fontStyle: 'bold' },
    styles: { fontSize: 7.4, cellPadding: 1.8 },
    columnStyles: {
      2: { cellWidth: 78 },
      3: { halign: 'center' },
      4: { halign: 'center' },
      5: { halign: 'center' },
      6: { halign: 'center' },
      7: { halign: 'center', fontStyle: 'bold' },
    },
    margin: { left: 14, right: 14, bottom: 15 },
  });

  // PAGE 5: Areas Where Students Needed More Support (Graph + Flagged Learners)
  doc.addPage('a4', 'landscape');
  y = drawPdfHeader(
    doc,
    '5. Areas Where Students Needed More Support & Flagged Learners',
    `${report.supportAreas.length} Flagged Areas  •  ${report.supportLearners.length} Learners Requiring Support`,
    logoDataUrl
  );
  const supportImg = renderComparativeChartToDataUrl('support_needed_areas', report);
  if (supportImg) {
    doc.setDrawColor(226, 232, 240);
    doc.rect(14, y, fullW, fullH);
    doc.addImage(supportImg, 'PNG', 14, y, fullW, fullH);
  }
  autoTable(doc, {
    startY: y + fullH + 4,
    head: [['Learner Name', 'ID', 'Grade', 'Status', 'Apr Flags', 'Aug Flags', 'Affected Learning Areas', 'Difficulty Summary']],
    body:
      report.supportLearners.length > 0
        ? report.supportLearners.slice(0, 40).map((s) => [
            s.fullName,
            s.digitalId,
            s.grade,
            s.status,
            s.aprilSupportFlags,
            s.augustSupportFlags,
            s.affectedAreas.slice(0, 3).join(', ') || '—',
            s.difficultyNotes[0] || '—',
          ])
        : [['No learners flagged for support yet', '—', '—', '—', 0, 0, '—', '—']],
    theme: 'grid',
    headStyles: { fillColor: [190, 18, 60], textColor: [255, 255, 255], fontStyle: 'bold' },
    styles: { fontSize: 7.2, cellPadding: 1.7 },
    columnStyles: {
      4: { halign: 'center' },
      5: { halign: 'center' },
      7: { cellWidth: 62 },
    },
    margin: { left: 14, right: 14, bottom: 15 },
  });

  // PAGE 6: Learner-by-Learner Comparative Analysis Matrix
  doc.addPage('a4', 'landscape');
  y = drawPdfHeader(
    doc,
    '6. Learner-by-Learner Comparative Matrix (April to August)',
    `${report.learnerRows.length} Total Unique Learners  •  ${report.overlap.returningCount} Returning  •  ${report.overlap.augustNewCount} New  •  ${report.overlap.aprilOnlyCount} April Only`,
    logoDataUrl
  );
  autoTable(doc, {
    startY: y,
    head: [
      [
        '#',
        'Learner Name',
        'ID',
        'Gender',
        'Level / Grade',
        'Continuity',
        'Apr Att.',
        'Apr Und.',
        'Aug Att.',
        'Aug Und.',
        'Delta',
        'Verdict',
      ],
    ],
    body:
      report.learnerRows.length > 0
        ? report.learnerRows.map((l, idx) => [
            idx + 1,
            l.fullName,
            l.digitalId,
            l.gender === 'Other / Unspecified' ? '—' : l.gender[0],
            `${l.levelLabel} (${l.grade})`,
            l.group === 'returning' ? 'Returning' : l.group === 'august_only' ? 'New Aug' : 'Apr Only',
            l.aprilAttendancePct !== null ? `${l.aprilAttendancePct}% (${l.aprilPresentOrLate}/${l.aprilTotalEntries})` : '—',
            l.aprilUnderstandingLabel,
            l.augustAttendancePct !== null ? `${l.augustAttendancePct}% (${l.augustPresentOrLate}/${l.augustTotalEntries})` : '—',
            l.augustUnderstandingLabel,
            l.attendanceDeltaPct !== null ? `${l.attendanceDeltaPct >= 0 ? '+' : ''}${l.attendanceDeltaPct}%` : '—',
            l.verdict,
          ])
        : [['—', 'No learner records available', '—', '—', '—', '—', '—', '—', '—', '—', '—', '—']],
    theme: 'grid',
    headStyles: { fillColor: [30, 58, 138], textColor: [255, 255, 255], fontStyle: 'bold' },
    styles: { fontSize: 6.9, cellPadding: 1.5 },
    columnStyles: {
      0: { halign: 'center', cellWidth: 8 },
      3: { halign: 'center', cellWidth: 11 },
      6: { halign: 'center' },
      8: { halign: 'center' },
      10: { halign: 'center', fontStyle: 'bold' },
    },
    margin: { left: 14, right: 14, bottom: 15 },
  });

  drawPdfFooter(doc);
  const safeBase = (filenameBase || 'SDLR_April_to_August_Comparative_Report').replace(
    /[^a-zA-Z0-9_-]+/g,
    '_'
  );
  doc.save(`${safeBase}.pdf`);
}

export async function exportAprilAugustComparativeToExcel(
  report: AprilAugustComparativeReport,
  filenameBase?: string
) {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Sangurur Comprehensive School - SDLR';
  wb.created = new Date();

  const headerStyle = (row: ExcelJS.Row, bgHex = '0F766E') => {
    row.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 10 };
    row.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: bgHex } };
    row.alignment = { vertical: 'middle', horizontal: 'left' };
    row.height = 22;
  };

  // Sheet 1: Executive Summary
  const s1 = wb.addWorksheet('Executive Summary');
  s1.addRow(['Sangurur Comprehensive School — April to August Comparative Analysis']).font = {
    bold: true,
    size: 14,
    color: { argb: 'FF0F172A' },
  };
  s1.addRow([
    `Scope: ${report.april.label} (${report.april.dateRange}) vs. ${report.august.label} (${report.august.dateRange})`,
  ]);
  s1.addRow([
    `Excluded Cohorts: ${
      report.excludedNovDecCohorts.length > 0
        ? report.excludedNovDecCohorts.map((c) => c.name).join(', ')
        : 'Nov/Dec Bootcamp Excluded'
    }`,
  ]);
  s1.addRow([]);

  const h1 = s1.addRow(['Metric', report.april.label, report.august.label, 'Change / Delta']);
  headerStyle(h1, '1E3A8A');
  const summaryRows: (string | number)[][] = [
    ['Enrolled Learners', report.april.enrolledCount, report.august.enrolledCount, report.deltas.enrolledDelta],
    ['Unique Attended Learners', report.april.attendedLearnersCount, report.august.attendedLearnersCount, report.deltas.attendedDelta],
    ['Attendance Rate (%)', `${report.april.attendanceRatePct}%`, `${report.august.attendanceRatePct}%`, `${report.deltas.attendanceRateDeltaPct} pp`],
    ['Total Register Entries', report.april.totalEntries, report.august.totalEntries, report.deltas.entriesDelta],
    ['Learning Areas Covered', report.april.learningAreasCount, report.august.learningAreasCount, report.deltas.areasDelta],
    ['Distinct Topics Covered', report.april.topicsCoveredCount, report.august.topicsCoveredCount, report.deltas.topicsDelta],
    ['Mastery Rate (Exc+Good)', `${report.april.masteryPct}%`, `${report.august.masteryPct}%`, `${report.deltas.masteryDeltaPct} pp`],
    ['Support Need Rate (Fair+Support)', `${report.april.supportNeedPct}%`, `${report.august.supportNeedPct}%`, `${report.deltas.supportNeedDeltaPct} pp`],
    ['Returning Learners (Both)', report.overlap.returningCount, `${report.overlap.retentionRatePct}% retention`, '—'],
    ['New in August Learners', 0, report.overlap.augustNewCount, `+${report.overlap.augustNewCount}`],
    ['April Only (Did Not Return)', report.overlap.aprilOnlyCount, 0, -report.overlap.aprilOnlyCount],
  ];
  summaryRows.forEach((r) => s1.addRow(r));
  s1.addRow([]);
  const ih = s1.addRow(['Key Analytical Findings']);
  ih.font = { bold: true, size: 11 };
  report.insights.forEach((line) => s1.addRow([line]));
  s1.addRow([]);
  const rh = s1.addRow(['Recommended Action Plan']);
  rh.font = { bold: true, size: 11 };
  report.recommendations.forEach((line) => s1.addRow([line]));
  s1.columns = [{ width: 34 }, { width: 24 }, { width: 24 }, { width: 20 }];

  // Sheet 2: Learner Comparison
  const s2 = wb.addWorksheet('Learner Comparison');
  const h2 = s2.addRow([
    'Digital ID',
    'Full Name',
    'Gender',
    'Grade',
    'Level',
    'School',
    'Continuity Group',
    'Apr Present/Total',
    'Apr Att. %',
    'Apr Understanding',
    'Apr Support Flags',
    'Aug Present/Total',
    'Aug Att. %',
    'Aug Understanding',
    'Aug Support Flags',
    'Att. Delta %',
    'Progression Verdict',
    'Flagged Learning Areas',
  ]);
  headerStyle(h2, '0F766E');
  report.learnerRows.forEach((l) => {
    s2.addRow([
      l.digitalId,
      l.fullName,
      l.gender,
      l.grade,
      l.levelLabel,
      l.schoolName,
      l.group === 'returning' ? 'Returning (Both)' : l.group === 'august_only' ? 'New in August' : 'April Only',
      l.aprilTotalEntries > 0 ? `${l.aprilPresentOrLate}/${l.aprilTotalEntries}` : '—',
      l.aprilAttendancePct !== null ? `${l.aprilAttendancePct}%` : '—',
      l.aprilUnderstandingLabel,
      l.aprilSupportFlags,
      l.augustTotalEntries > 0 ? `${l.augustPresentOrLate}/${l.augustTotalEntries}` : '—',
      l.augustAttendancePct !== null ? `${l.augustAttendancePct}%` : '—',
      l.augustUnderstandingLabel,
      l.augustSupportFlags,
      l.attendanceDeltaPct !== null ? `${l.attendanceDeltaPct}%` : '—',
      l.verdict,
      l.flaggedAreas.join('; '),
    ]);
  });
  s2.columns.forEach((col, idx) => {
    col.width = idx === 1 || idx === 5 || idx === 17 ? 26 : 15;
  });

  // Sheet 3: Learning Areas Covered
  const s3 = wb.addWorksheet('Learning Areas Covered');
  const h3 = s3.addRow([
    'Learning Area',
    'Cohort Presence',
    'April Logs',
    'August Logs',
    'Total Logs',
    'Unique Learners',
    'Excellent',
    'Good',
    'Fair',
    'Needs Support',
    'Mastery %',
    'Support Need %',
    'All Topics Covered',
  ]);
  headerStyle(h3, '0F766E');
  report.learningAreas.forEach((a) => {
    s3.addRow([
      a.areaTitle,
      a.presence === 'both' ? 'April & August' : a.presence === 'april' ? 'April Only' : 'August Only',
      a.aprilEntries,
      a.augustEntries,
      a.totalEntries,
      a.totalUniqueLearners,
      a.excellentCount,
      a.goodCount,
      a.fairCount,
      a.needsSupportCount,
      `${a.masteryPct}%`,
      `${a.supportNeedPct}%`,
      a.allTopics.join('; '),
    ]);
  });
  s3.columns.forEach((col, idx) => {
    col.width = idx === 0 ? 30 : idx === 12 ? 48 : 14;
  });

  // Sheet 4: Topics Covered
  const s4 = wb.addWorksheet('Topics Covered');
  const h4 = s4.addRow([
    'Topic Title',
    'Learning Area',
    'Cohorts',
    'April Logs',
    'August Logs',
    'Unique Learners',
    'Excellent',
    'Good',
    'Fair',
    'Needs Support',
    'Support Need %',
    'Dates Covered',
  ]);
  headerStyle(h4, '1E3A8A');
  report.topics.forEach((t) => {
    s4.addRow([
      t.topicTitle,
      t.learningAreaTitle,
      t.presence === 'both' ? 'Apr & Aug' : t.presence === 'april' ? 'April' : 'August',
      t.aprilEntries,
      t.augustEntries,
      t.uniqueLearners,
      t.excellentCount,
      t.goodCount,
      t.fairCount,
      t.needsSupportCount,
      `${t.supportNeedPct}%`,
      t.dates.join(', '),
    ]);
  });
  s4.columns.forEach((col, idx) => {
    col.width = idx === 0 ? 34 : idx === 1 ? 26 : idx === 11 ? 26 : 13;
  });

  // Sheet 5: Support Needed
  const s5 = wb.addWorksheet('Support Needed');
  const h5 = s5.addRow([
    'Learner Name',
    'Digital ID',
    'Grade',
    'Level',
    'School',
    'Follow-Up Status',
    'Apr Flags',
    'Aug Flags',
    'Total Flags',
    'Latest Understanding',
    'Affected Learning Areas',
    'Affected Topics',
    'Difficulty Notes',
  ]);
  headerStyle(h5, 'BE123C');
  report.supportLearners.forEach((l) => {
    s5.addRow([
      l.fullName,
      l.digitalId,
      l.grade,
      l.levelLabel,
      l.schoolName,
      l.status,
      l.aprilSupportFlags,
      l.augustSupportFlags,
      l.totalSupportFlags,
      l.latestUnderstandingLabel,
      l.affectedAreas.join('; '),
      l.affectedTopics.join('; '),
      l.difficultyNotes.join(' | '),
    ]);
  });
  s5.columns.forEach((col, idx) => {
    col.width = idx === 0 || idx === 4 || idx === 10 || idx === 11 || idx === 12 ? 26 : 15;
  });

  const buffer = await wb.xlsx.writeBuffer();
  const blob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  const safeBase = (filenameBase || 'SDLR_April_to_August_Comparative_Analysis').replace(
    /[^a-zA-Z0-9_-]+/g,
    '_'
  );
  link.href = url;
  link.download = `${safeBase}.xlsx`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export function exportAprilAugustComparativeToCSV(
  report: AprilAugustComparativeReport,
  filenameBase?: string
) {
  const esc = (v: string | number | null | undefined) => {
    const s = String(v ?? '');
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const headers = [
    'Digital ID',
    'Full Name',
    'Gender',
    'Grade',
    'Level',
    'School',
    'Continuity Group',
    'April Present/Total',
    'April Attendance %',
    'April Understanding',
    'April Support Flags',
    'August Present/Total',
    'August Attendance %',
    'August Understanding',
    'August Support Flags',
    'Attendance Delta %',
    'Progression Verdict',
    'Flagged Learning Areas',
  ];
  const rows = report.learnerRows.map((l) => [
    l.digitalId,
    l.fullName,
    l.gender,
    l.grade,
    l.levelLabel,
    l.schoolName,
    l.group === 'returning' ? 'Returning' : l.group === 'august_only' ? 'New in August' : 'April Only',
    l.aprilTotalEntries > 0 ? `${l.aprilPresentOrLate}/${l.aprilTotalEntries}` : '',
    l.aprilAttendancePct !== null ? `${l.aprilAttendancePct}%` : '',
    l.aprilUnderstandingLabel,
    l.aprilSupportFlags,
    l.augustTotalEntries > 0 ? `${l.augustPresentOrLate}/${l.augustTotalEntries}` : '',
    l.augustAttendancePct !== null ? `${l.augustAttendancePct}%` : '',
    l.augustUnderstandingLabel,
    l.augustSupportFlags,
    l.attendanceDeltaPct !== null ? `${l.attendanceDeltaPct}%` : '',
    l.verdict,
    l.flaggedAreas.join('; '),
  ]);
  const csv = [headers, ...rows].map((row) => row.map(esc).join(',')).join('\n');
  const blob = new Blob([`\uFEFF${csv}`], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  const safeBase = (filenameBase || 'SDLR_April_to_August_Comparative_Analysis').replace(
    /[^a-zA-Z0-9_-]+/g,
    '_'
  );
  link.href = url;
  link.download = `${safeBase}.csv`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
