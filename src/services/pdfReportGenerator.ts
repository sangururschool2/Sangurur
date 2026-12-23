import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import {
  DailyRegister,
  Cohort,
  Learner,
  WeeklyTimetableEntry,
  StudentReaction,
  BOOTCAMP_RATING_OPTIONS,
} from '../types';
import { getSchoolLogoDataUrl } from './logoAsset';
import {
  ReportLookupContext,
  buildCohortLookup,
  buildLearnerLookup,
  findCohortForRegister,
  findLearnerForRegister,
  resolveReportAreaOfStudy,
  resolveReportLearnerLevel,
  resolveReportLearnerName,
} from '../utils/reportFieldUtils';
import { computeWeeklyReportSummary } from '../utils/weeklyReportSummaryUtils';
import { formatRegisterTopicsDisplay } from '../utils/syllabusCoverageUtils';
import { formatCleanSchoolName } from '../utils/learnerMatchUtils';
import { buildPersonalizedCertificatePdfBytes } from './certificatePdfService';

export type PdfReportContext = ReportLookupContext;

interface HeaderOptions {
  doc: jsPDF;
  title: string;
  cohortName?: string;
  period?: string;
  logoDataUrl?: string | null;
}

function drawSchoolHeader({ doc, title, cohortName, period, logoDataUrl }: HeaderOptions): number {
  const pageWidth = doc.internal.pageSize.getWidth();
  const rightMargin = pageWidth - 14;

  // Primary brand bar
  doc.setFillColor(15, 118, 110); // #0f766e Forest Green
  doc.rect(0, 0, pageWidth, 7, 'F');

  // Secondary accent bar
  doc.setFillColor(30, 58, 138); // #1e3a8a Navy Blue
  doc.rect(0, 7, pageWidth, 2.5, 'F');

  // Official Unmodified School Logo (1:1 aspect ratio, clean white background)
  if (logoDataUrl) {
    doc.addImage(logoDataUrl, 'PNG', 14, 12, 19, 19);
  }

  const centerX = logoDataUrl && pageWidth <= 220 ? pageWidth / 2 + 9 : pageWidth / 2;

  doc.setTextColor(15, 23, 42); // slate-900
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(15.5);
  doc.text('SANGURUR COMPREHENSIVE SCHOOL', centerX, 19, { align: 'center' });

  doc.setTextColor(15, 118, 110);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.text('MOTTO: THINK, CODE, CHANGE THE WORLD', centerX, 25, { align: 'center' });

  doc.setTextColor(71, 85, 105);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.text('SANGURUR DIGITAL LEARNER REGISTER (SDLR) - OFFICIAL REPORT', centerX, 30, { align: 'center' });

  // Divider
  doc.setDrawColor(203, 213, 225);
  doc.setLineWidth(0.5);
  doc.line(14, 34, rightMargin, 34);

  // Report Specific Header
  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.text(title.toUpperCase(), 14, 42);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(71, 85, 105);

  const leftDetails = [
    cohortName ? `Cohort: ${cohortName}` : 'All Cohorts',
    period ? `Reporting Period: ${period}` : `Date: ${new Date().toLocaleDateString('en-KE', { timeZone: 'Africa/Nairobi' })}`,
  ];
  doc.text(leftDetails.join(' | '), 14, 48);

  const genDate = `Generated: ${new Date().toLocaleString('en-KE', { timeZone: 'Africa/Nairobi' })} (EAT)`;
  doc.text(genDate, rightMargin, 48, { align: 'right' });

  return 53;
}

function drawSchoolFooter(doc: jsPDF) {
  const pageCount = (doc as any).internal.getNumberOfPages();
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const rightMargin = pageWidth - 14;
  const lineY = pageHeight - 13;
  const textY = pageHeight - 7;

  for (let i = 1; i <= pageCount; i++) {
    doc.setPage(i);
    doc.setDrawColor(226, 232, 240);
    doc.line(14, lineY, rightMargin, lineY);
    doc.setFontSize(8);
    doc.setTextColor(100, 116, 139);
    doc.text('Sangurur Comprehensive School • Think, Code, Change the World • Sangurur Digital Learner Register (SDLR)', 14, textY);
    doc.text(`Page ${i} of ${pageCount}`, rightMargin, textY, { align: 'right' });
  }
}

// 1. Daily Attendance Report
export async function generateDailyAttendancePDF(
  registers: DailyRegister[],
  cohort: Cohort,
  dateStr: string,
  context?: PdfReportContext
) {
  const logoDataUrl = await getSchoolLogoDataUrl();
  const doc = new jsPDF({ orientation: 'landscape' });
  const learnerMap = buildLearnerLookup(context?.learners);
  const cohortMap = buildCohortLookup(context?.cohorts);
  const startY = drawSchoolHeader({
    doc,
    title: 'Daily Attendance & Learning Report',
    cohortName: `${cohort.name} (${cohort.code})`,
    period: dateStr,
    logoDataUrl,
  });

  const presentCount = registers.filter(r => r.status === 'present').length;
  const lateCount = registers.filter(r => r.status === 'late').length;
  const absentCount = registers.filter(r => r.status === 'absent').length;
  const excusedCount = registers.filter(r => r.status === 'excused').length;
  const total = registers.length;

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.text(
    `Summary: Total: ${total} | Present: ${presentCount} | Late: ${lateCount} | Absent: ${absentCount} | Excused: ${excusedCount}`,
    14,
    startY
  );

  const tableData = registers.map((r, idx) => {
    const lr = findLearnerForRegister(r, learnerMap);
    const regCohort = findCohortForRegister(r, cohortMap, cohort);
    return [
      idx + 1,
      resolveReportLearnerName(r, lr),
      r.learnerId,
      lr?.grade || '—',
      lr?.schoolName ? formatCleanSchoolName(lr.schoolName) : '—',
      resolveReportLearnerLevel(r, lr, regCohort, context),
      r.status.toUpperCase(),
      r.timestamp ? new Date(r.timestamp).toLocaleTimeString('en-KE', { timeZone: 'Africa/Nairobi', hour: '2-digit', minute: '2-digit' }) : '—',
      resolveReportAreaOfStudy(r, regCohort, context, lr),
      r.didStudy === false
        ? `DID NOT STUDY (${r.nonStudyReason || 'No study'})`
        : formatRegisterTopicsDisplay(r),
      r.didStudy === false
        ? 'N/A'
        : r.understandingLevel
        ? r.understandingLevel.toUpperCase().replace('_', ' ')
        : '—',
      r.verificationStatus === 'verified' ? 'Verified' : r.verificationStatus === 'corrected' ? 'Corrected' : 'Pending',
    ];
  });

  autoTable(doc, {
    startY: startY + 4,
    head: [['#', 'Learner Name', 'Digital ID', 'Grade', 'Student School', 'Level', 'Status', 'Time', 'Area of Study', 'Topic Covered', 'Understanding', 'Review']],
    body: tableData,
    theme: 'grid',
    headStyles: { fillColor: [15, 118, 110], textColor: [255, 255, 255], fontStyle: 'bold' },
    styles: { fontSize: 6.8, cellPadding: 1.9 },
  });

  drawSchoolFooter(doc);
  doc.save(`SDLR_Daily_Attendance_${cohort.code}_${dateStr}.pdf`);
}

// 2. Weekly Summarized Report (Attendance, What Was Taught & Level of Understanding)
export async function generateWeeklyAttendancePDF(
  registers: DailyRegister[],
  cohort: Cohort,
  weekLabel: string,
  context?: PdfReportContext
) {
  const logoDataUrl = await getSchoolLogoDataUrl();
  const doc = new jsPDF({ orientation: 'landscape' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const learnerMap = buildLearnerLookup(context?.learners);
  const cohortMap = buildCohortLookup(context?.cohorts);
  const summary = computeWeeklyReportSummary(registers, {
    ...context,
    fallbackCohort: cohort,
  });
  const ov = summary.overview;

  const startY = drawSchoolHeader({
    doc,
    title: 'Weekly Summary Report: Teaching, Attendance & Understanding',
    cohortName: `${cohort.name} (${cohort.code})`,
    period: weekLabel,
    logoDataUrl,
  });

  // Executive Summary Box
  const boxWidth = pageWidth - 28;
  doc.setFillColor(240, 253, 250); // teal-50
  doc.setDrawColor(153, 246, 228); // teal-200
  doc.roundedRect(14, startY, boxWidth, 18, 2, 2, 'FD');

  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.text(
    `ATTENDANCE & ENROLLMENT SUMMARY:  Learners Reached: ${ov.uniqueLearnersCount} (Male: ${ov.maleLearnersCount}, Female: ${ov.femaleLearnersCount})  |  Days Logged: ${ov.distinctDatesCount}  |  Total Entries: ${ov.totalEntries}  |  Present: ${ov.presentCount}  |  Late: ${ov.lateCount}  |  Absent: ${ov.absentCount}  |  Excused: ${ov.excusedCount}  |  Rate: ${ov.attendanceRatePct}%`,
    17,
    startY + 6.5
  );

  doc.setTextColor(30, 58, 138);
  doc.text(
    `TEACHING & UNDERSTANDING SUMMARY:  Topics Taught: ${ov.topicsTaughtCount} (${ov.areasOfStudyCount} Areas)  |  Overall Understanding: ${ov.overallUnderstandingLabel} (${ov.positivePct}% Positive)  |  Excellent: ${ov.excellentCount} (${ov.excellentPct}%)  |  Good: ${ov.goodCount} (${ov.goodPct}%)  |  Fair: ${ov.fairCount} (${ov.fairPct}%)  |  Needs Support: ${ov.needsSupportCount} (${ov.needsSupportPct}%)`,
    17,
    startY + 13.5
  );
  doc.setTextColor(15, 23, 42);

  // Section 1: Summary of What Was Taught & Level of Understanding
  let currentY = startY + 24;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.text('1. SUMMARY OF WHAT WAS TAUGHT & LEVEL OF UNDERSTANDING', 14, currentY);

  const taughtRows = summary.taughtTopics.map((t, idx) => [
    idx + 1,
    t.level,
    t.areaOfStudy,
    t.topicTaught,
    t.dateRangeLabel,
    t.learnerCount,
    t.didStudy ? t.excellentCount : '—',
    t.didStudy ? t.goodCount : '—',
    t.didStudy ? t.fairCount : '—',
    t.didStudy ? t.needsSupportCount : '—',
    t.didStudy
      ? t.positivePct !== null
        ? `${t.dominantUnderstanding} (${t.positivePct}%)`
        : t.dominantUnderstanding
      : 'No Study',
  ]);

  autoTable(doc, {
    startY: currentY + 3,
    head: [
      [
        '#',
        'Level',
        'Area of Study',
        'What Was Taught (Topic)',
        'Date(s)',
        'Learners',
        'Excellent',
        'Good',
        'Fair',
        'Needs Support',
        'Overall Understanding',
      ],
    ],
    body:
      taughtRows.length > 0
        ? taughtRows
        : [['—', '—', '—', 'No lessons or register records found for this week.', '—', 0, 0, 0, 0, 0, '—']],
    theme: 'grid',
    headStyles: { fillColor: [15, 118, 110], textColor: [255, 255, 255], fontStyle: 'bold' },
    styles: { fontSize: 7.5, cellPadding: 2.2 },
  });

  // Section 2: Summarized Weekly Learner Progress
  const afterTable1Y = ((doc as any).lastAutoTable?.finalY || currentY + 30) + 8;
  const pageHeight = doc.internal.pageSize.getHeight();
  if (afterTable1Y > pageHeight - 35) {
    doc.addPage();
    currentY = 18;
  } else {
    currentY = afterTable1Y;
  }

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.setTextColor(15, 23, 42);
  doc.text('2. LEARNER WEEKLY SUMMARY (WHAT EACH LEARNER WAS TAUGHT & UNDERSTANDING)', 14, currentY);

  const learnerRows = summary.learnerSummaries.map((l, idx) => [
    idx + 1,
    l.learnerName,
    l.digitalId,
    l.gender,
    l.level,
    `${l.presentOrLateCount}/${l.totalEntries}`,
    l.areasTaught.length > 0 ? l.areasTaught.join(', ') : '—',
    l.topicsTaught.length > 0 ? l.topicsTaught.join('; ') : '—',
    l.positivePct !== null ? `${l.overallUnderstanding} (${l.positivePct}%)` : l.overallUnderstanding,
    l.supportNotes,
  ]);

  autoTable(doc, {
    startY: currentY + 3,
    head: [
      [
        '#',
        'Learner Name',
        'Digital ID',
        'Gender',
        'Level',
        'Attended',
        'Area(s) of Study',
        'Topics Taught',
        'Level of Understanding',
        'Support / Notes',
      ],
    ],
    body:
      learnerRows.length > 0
        ? learnerRows
        : [['—', 'No learner records in selected week.', '—', '—', '—', '0/0', '—', '—', '—', '—']],
    theme: 'grid',
    headStyles: { fillColor: [30, 58, 138], textColor: [255, 255, 255], fontStyle: 'bold' },
    styles: { fontSize: 7.2, cellPadding: 2 },
  });

  // Section 3: Detailed Daily Register Appendix
  const afterTable2Y = ((doc as any).lastAutoTable?.finalY || currentY + 30) + 8;
  if (afterTable2Y > pageHeight - 35) {
    doc.addPage();
    currentY = 18;
  } else {
    currentY = afterTable2Y;
  }

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.setTextColor(15, 23, 42);
  doc.text('3. DETAILED DAILY REGISTER ENTRIES', 14, currentY);

  const tableData = registers.map((r, idx) => {
    const lr = findLearnerForRegister(r, learnerMap);
    const regCohort = findCohortForRegister(r, cohortMap, cohort);
    return [
      idx + 1,
      r.date,
      resolveReportLearnerName(r, lr),
      r.learnerId,
      resolveReportLearnerLevel(r, lr, regCohort, context),
      r.status.toUpperCase(),
      resolveReportAreaOfStudy(r, regCohort, context, lr),
      r.didStudy === false
        ? `DID NOT STUDY (${r.nonStudyReason || 'No study'})`
        : formatRegisterTopicsDisplay(r),
      r.didStudy === false ? 'N/A' : r.understandingLevel?.toUpperCase().replace('_', ' ') || '—',
    ];
  });

  autoTable(doc, {
    startY: currentY + 3,
    head: [['#', 'Date', 'Learner Name', 'Digital ID', 'Level', 'Attendance', 'Area of Study', 'Topic Covered', 'Understanding']],
    body: tableData,
    theme: 'grid',
    headStyles: { fillColor: [71, 85, 105], textColor: [255, 255, 255] },
    styles: { fontSize: 7.2, cellPadding: 2 },
  });

  drawSchoolFooter(doc);
  doc.save(`SDLR_Weekly_Summary_${cohort.code}_${weekLabel.replace(/\s+/g, '_')}.pdf`);
}

// 3. Monthly Attendance Report
export async function generateMonthlyAttendancePDF(
  registers: DailyRegister[],
  cohort: Cohort,
  monthLabel: string,
  context?: PdfReportContext
) {
  const logoDataUrl = await getSchoolLogoDataUrl();
  const doc = new jsPDF({ orientation: 'landscape' });
  const learnerMap = buildLearnerLookup(context?.learners);
  const cohortMap = buildCohortLookup(context?.cohorts);
  const startY = drawSchoolHeader({
    doc,
    title: 'Monthly Attendance & Activity Register',
    cohortName: `${cohort.name} (${cohort.code})`,
    period: monthLabel,
    logoDataUrl,
  });

  const tableData = registers.map((r, idx) => {
    const lr = findLearnerForRegister(r, learnerMap);
    const regCohort = findCohortForRegister(r, cohortMap, cohort);
    return [
      idx + 1,
      r.date,
      resolveReportLearnerName(r, lr),
      r.learnerId,
      resolveReportLearnerLevel(r, lr, regCohort, context),
      r.status.toUpperCase(),
      resolveReportAreaOfStudy(r, regCohort, context, lr),
      r.didStudy === false
        ? `DID NOT STUDY (${r.nonStudyReason || 'No study'})`
        : formatRegisterTopicsDisplay(r),
      r.didStudy === false
        ? 'N/A'
        : r.understandingLevel
        ? r.understandingLevel.toUpperCase().replace('_', ' ')
        : '—',
    ];
  });

  autoTable(doc, {
    startY,
    head: [['#', 'Date', 'Learner Name', 'Digital ID', 'Level', 'Status', 'Area of Study', 'Topic Covered', 'Understanding']],
    body: tableData,
    theme: 'grid',
    headStyles: { fillColor: [15, 118, 110], textColor: [255, 255, 255] },
    styles: { fontSize: 7.5, cellPadding: 2.2 },
  });

  drawSchoolFooter(doc);
  doc.save(`SDLR_Monthly_${cohort.code}_${monthLabel.replace(/\s+/g, '_')}.pdf`);
}

// 4. Individual Learner Attendance Report
export async function generateIndividualAttendancePDF(
  registers: DailyRegister[],
  learner: Learner,
  cohortName: string,
  context?: PdfReportContext
) {
  const logoDataUrl = await getSchoolLogoDataUrl();
  const doc = new jsPDF({ orientation: 'landscape' });
  const cohortMap = buildCohortLookup(context?.cohorts);
  const startY = drawSchoolHeader({
    doc,
    title: 'Individual Learner Attendance Profile',
    cohortName,
    period: `All Sessions (${registers.length} Recorded)`,
    logoDataUrl,
  });

  const firstRegCohort = registers[0] ? findCohortForRegister(registers[0], cohortMap) : null;
  const summaryLevel = resolveReportLearnerLevel(registers[0] || null, learner, firstRegCohort, context);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.text(
    `Learner: ${learner.fullName} (Digital ID: ${learner.digitalId || learner.learnerId}) | Level: ${summaryLevel}`,
    14,
    startY
  );

  const presentCount = registers.filter(r => r.status === 'present').length;
  const lateCount = registers.filter(r => r.status === 'late').length;
  const attendanceRate = registers.length > 0 ? Math.round(((presentCount + lateCount) / registers.length) * 100) : 0;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.text(`Attendance Rate: ${attendanceRate}% | Present: ${presentCount} | Late: ${lateCount} | Excused/Absent: ${registers.length - presentCount - lateCount}`, 14, startY + 5);

  const tableData = registers.map((r, idx) => {
    const regCohort = findCohortForRegister(r, cohortMap);
    return [
      idx + 1,
      r.date,
      resolveReportLearnerName(r, learner),
      resolveReportLearnerLevel(r, learner, regCohort, context),
      r.status.toUpperCase(),
      resolveReportAreaOfStudy(r, regCohort, context, learner),
      r.didStudy === false
        ? `DID NOT STUDY (${r.nonStudyReason || 'No study'})`
        : formatRegisterTopicsDisplay(r),
      r.didStudy === false
        ? 'N/A'
        : r.understandingLevel
        ? r.understandingLevel.toUpperCase().replace('_', ' ')
        : '—',
      r.reflectionLearned ? (r.reflectionLearned.slice(0, 60) + (r.reflectionLearned.length > 60 ? '...' : '')) : '—',
    ];
  });

  autoTable(doc, {
    startY: startY + 8,
    head: [['#', 'Date', 'Learner Name', 'Level', 'Status', 'Area of Study', 'Topic Studied', 'Understanding', 'Learner Reflection']],
    body: tableData,
    theme: 'grid',
    headStyles: { fillColor: [15, 118, 110] },
    styles: { fontSize: 7.5, cellPadding: 2.2 },
  });

  drawSchoolFooter(doc);
  doc.save(`SDLR_Learner_${learner.digitalId || learner.learnerId}_Attendance.pdf`);
}

// 5. Cohort Attendance Report
export async function generateCohortAttendancePDF(
  registers: DailyRegister[],
  cohort: Cohort,
  context?: PdfReportContext
) {
  const logoDataUrl = await getSchoolLogoDataUrl();
  const doc = new jsPDF({ orientation: 'landscape' });
  const learnerMap = buildLearnerLookup(context?.learners);
  const cohortMap = buildCohortLookup(context?.cohorts);
  const startY = drawSchoolHeader({
    doc,
    title: 'Cohort Master Attendance Dossier',
    cohortName: `${cohort.name} (${cohort.code})`,
    period: cohort.startDate && cohort.endDate ? `${cohort.startDate} to ${cohort.endDate}` : 'All Dates',
    logoDataUrl,
  });

  const tableData = registers.map((r, idx) => {
    const lr = findLearnerForRegister(r, learnerMap);
    const regCohort = findCohortForRegister(r, cohortMap, cohort);
    return [
      idx + 1,
      r.date,
      resolveReportLearnerName(r, lr),
      r.learnerId,
      lr?.grade || '—',
      lr?.schoolName ? formatCleanSchoolName(lr.schoolName) : '—',
      resolveReportLearnerLevel(r, lr, regCohort, context),
      r.status.toUpperCase(),
      resolveReportAreaOfStudy(r, regCohort, context, lr),
      r.didStudy === false
        ? `DID NOT STUDY (${r.nonStudyReason || 'No study'})`
        : formatRegisterTopicsDisplay(r),
      r.verificationStatus === 'verified' ? 'Verified' : r.verificationStatus === 'corrected' ? 'Corrected' : 'Pending',
    ];
  });

  autoTable(doc, {
    startY,
    head: [['#', 'Date', 'Learner Name', 'Digital ID', 'Grade', 'Student School', 'Level', 'Status', 'Area of Study', 'Topic Covered', 'Audit State']],
    body: tableData,
    theme: 'grid',
    headStyles: { fillColor: [30, 58, 138] },
    styles: { fontSize: 6.9, cellPadding: 1.9 },
  });

  drawSchoolFooter(doc);
  doc.save(`SDLR_Cohort_${cohort.code}_Master_Attendance.pdf`);
}

// 6. Curriculum Coverage Report
export async function generateCurriculumCoveragePDF(
  cohort: Cohort,
  topicsCoveredCount: number,
  totalTopics: number,
  registers: DailyRegister[],
  context?: PdfReportContext
) {
  const logoDataUrl = await getSchoolLogoDataUrl();
  const doc = new jsPDF({ orientation: 'landscape' });
  const learnerMap = buildLearnerLookup(context?.learners);
  const cohortMap = buildCohortLookup(context?.cohorts);
  const startY = drawSchoolHeader({
    doc,
    title: 'Curriculum Progression & Coverage Audit',
    cohortName: `${cohort.name} (${cohort.code})`,
    period: 'Current Academic Term',
    logoDataUrl,
  });

  const percent = totalTopics > 0 ? Math.round((topicsCoveredCount / totalTopics) * 100) : 0;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.text(`Programme / Area: ${cohort.programme} | Level: ${cohort.learningLevel || 'All Levels'}`, 14, startY);
  doc.text(`Curriculum Progress: ${topicsCoveredCount} of ${totalTopics} topics covered (${percent}%)`, 14, startY + 6);

  const tableData = registers
    .filter((r) => {
      if (r.didStudy === false) return false;
      if (r.topicTitle || r.learningAreaTitle || (r.coveredTopics && r.coveredTopics.length > 0)) return true;
      const lr = findLearnerForRegister(r, learnerMap);
      const regCohort = findCohortForRegister(r, cohortMap, cohort);
      return resolveReportAreaOfStudy(r, regCohort, context, lr) !== '—';
    })
    .map((r, idx) => {
      const lr = findLearnerForRegister(r, learnerMap);
      const regCohort = findCohortForRegister(r, cohortMap, cohort);
      return [
        idx + 1,
        r.date,
        resolveReportLearnerName(r, lr),
        r.learnerId,
        resolveReportLearnerLevel(r, lr, regCohort, context),
        resolveReportAreaOfStudy(r, regCohort, context, lr),
        formatRegisterTopicsDisplay(r),
        r.understandingLevel ? r.understandingLevel.toUpperCase().replace('_', ' ') : '—',
      ];
    });

  autoTable(doc, {
    startY: startY + 11,
    head: [['#', 'Date', 'Learner Name', 'Digital ID', 'Level', 'Area of Study', 'Topic Covered', 'Understanding']],
    body: tableData.length > 0 ? tableData : [['—', '—', 'No learner topic logs recorded yet', '—', '—', '—', '—', '—']],
    theme: 'grid',
    headStyles: { fillColor: [15, 118, 110] },
    styles: { fontSize: 7.5, cellPadding: 2.2 },
  });

  drawSchoolFooter(doc);
  doc.save(`SDLR_Curriculum_Coverage_${cohort.code}.pdf`);
}

// 7. Learner Understanding Report
export async function generateLearnerUnderstandingPDF(
  registers: DailyRegister[],
  cohort: Cohort,
  context?: PdfReportContext
) {
  const logoDataUrl = await getSchoolLogoDataUrl();
  const doc = new jsPDF({ orientation: 'landscape' });
  const learnerMap = buildLearnerLookup(context?.learners);
  const cohortMap = buildCohortLookup(context?.cohorts);
  const startY = drawSchoolHeader({
    doc,
    title: 'Comprehensive Learner Understanding Assessment',
    cohortName: `${cohort.name} (${cohort.code})`,
    period: 'Cumulative Data',
    logoDataUrl,
  });

  const excCount = registers.filter(r => r.understandingLevel === 'excellent').length;
  const goodCount = registers.filter(r => r.understandingLevel === 'good').length;
  const fairCount = registers.filter(r => r.understandingLevel === 'fair').length;
  const supportCount = registers.filter(r => r.understandingLevel === 'needs_support').length;
  const total = registers.filter(r => r.understandingLevel).length;

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.text(
    `Total Assessments: ${total} | Excellent: ${excCount} | Good: ${goodCount} | Fair: ${fairCount} | Needs Support: ${supportCount}`,
    14,
    startY
  );

  const tableData = registers.filter(r => r.understandingLevel).map((r, idx) => {
    const lr = findLearnerForRegister(r, learnerMap);
    const regCohort = findCohortForRegister(r, cohortMap, cohort);
    return [
      idx + 1,
      r.date,
      resolveReportLearnerName(r, lr),
      r.learnerId,
      resolveReportLearnerLevel(r, lr, regCohort, context),
      resolveReportAreaOfStudy(r, regCohort, context, lr),
      formatRegisterTopicsDisplay(r),
      r.understandingLevel ? r.understandingLevel.toUpperCase().replace('_', ' ') : '—',
      r.reflectionDifficult || 'None logged',
    ];
  });

  autoTable(doc, {
    startY: startY + 5,
    head: [['#', 'Date', 'Learner Name', 'Digital ID', 'Level', 'Area of Study', 'Topic', 'Understanding', 'Reported Difficulties']],
    body: tableData,
    theme: 'grid',
    headStyles: { fillColor: [15, 118, 110] },
    styles: { fontSize: 7.5, cellPadding: 2.2 },
  });

  drawSchoolFooter(doc);
  doc.save(`SDLR_Understanding_Report_${cohort.code}.pdf`);
}

// 8. Individual Learner Progress Report
export async function generateIndividualProgressPDF(
  learner: Learner,
  registers: DailyRegister[],
  cohortName: string,
  context?: PdfReportContext
) {
  const logoDataUrl = await getSchoolLogoDataUrl();
  const doc = new jsPDF({ orientation: 'landscape' });
  const cohortMap = buildCohortLookup(context?.cohorts);
  const startY = drawSchoolHeader({
    doc,
    title: 'Individual Academic & Practical Progress Dossier',
    cohortName,
    period: 'All Records',
    logoDataUrl,
  });

  const firstRegCohort = registers[0] ? findCohortForRegister(registers[0], cohortMap) : null;
  const summaryLevel = resolveReportLearnerLevel(registers[0] || null, learner, firstRegCohort, context);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.text(
    `Learner: ${learner.fullName} | Digital ID: ${learner.digitalId || learner.learnerId} | Level: ${summaryLevel}`,
    14,
    startY
  );

  const tableData = registers.map((r, idx) => {
    const regCohort = findCohortForRegister(r, cohortMap);
    return [
      idx + 1,
      r.date,
      resolveReportLearnerName(r, learner),
      resolveReportLearnerLevel(r, learner, regCohort, context),
      resolveReportAreaOfStudy(r, regCohort, context, learner),
      r.didStudy === false
        ? `DID NOT STUDY (${r.nonStudyReason || 'No study'})`
        : formatRegisterTopicsDisplay(r),
      r.status.toUpperCase(),
      r.didStudy === false
        ? 'N/A'
        : r.understandingLevel
        ? r.understandingLevel.toUpperCase().replace('_', ' ')
        : '—',
      r.reflectionLearned ? (r.reflectionLearned.slice(0, 50) + (r.reflectionLearned.length > 50 ? '...' : '')) : '—',
      r.teacherNote ? r.teacherNote.slice(0, 35) : '—',
    ];
  });

  autoTable(doc, {
    startY: startY + 6,
    head: [['#', 'Date', 'Learner Name', 'Level', 'Area of Study', 'Topic', 'Status', 'Understanding', 'Learner Reflection', 'Teacher Note']],
    body: tableData,
    theme: 'grid',
    headStyles: { fillColor: [30, 58, 138] },
    styles: { fontSize: 7.5, cellPadding: 2.2 },
  });

  drawSchoolFooter(doc);
  doc.save(`SDLR_Progress_${learner.digitalId || learner.learnerId}.pdf`);
}

// 9. Learners Requiring Additional Support Report
export async function generateSupportNeededPDF(
  registers: DailyRegister[],
  cohort: Cohort,
  context?: PdfReportContext
) {
  const logoDataUrl = await getSchoolLogoDataUrl();
  const doc = new jsPDF({ orientation: 'landscape' });
  const learnerMap = buildLearnerLookup(context?.learners);
  const cohortMap = buildCohortLookup(context?.cohorts);
  const startY = drawSchoolHeader({
    doc,
    title: 'Pedagogical Intervention: Learners Requiring Support',
    cohortName: `${cohort.name} (${cohort.code})`,
    period: 'Active Academic Watchlist',
    logoDataUrl,
  });

  const supportRegisters = registers.filter(r => r.understandingLevel === 'needs_support' || r.understandingLevel === 'fair');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.setTextColor(185, 28, 28);
  doc.text(`Action Required: ${supportRegisters.length} entries flagged with difficulty or needing guidance.`, 14, startY);
  doc.setTextColor(15, 23, 42);

  const tableData = supportRegisters.map((r, idx) => {
    const lr = findLearnerForRegister(r, learnerMap);
    const regCohort = findCohortForRegister(r, cohortMap, cohort);
    return [
      idx + 1,
      r.date,
      resolveReportLearnerName(r, lr),
      r.learnerId,
      resolveReportLearnerLevel(r, lr, regCohort, context),
      resolveReportAreaOfStudy(r, regCohort, context, lr),
      formatRegisterTopicsDisplay(r),
      r.understandingLevel === 'needs_support' ? 'CRITICAL - NEEDS HELP' : 'FAIR - PRACTICE NEEDED',
      r.reflectionDifficult || r.reflectionTeacherExplain || 'Student flagged topic for teacher review.',
    ];
  });

  autoTable(doc, {
    startY: startY + 5,
    head: [['#', 'Date', 'Learner Name', 'Digital ID', 'Level', 'Area of Study', 'Topic Flagged', 'Assessment', 'Identified Challenge']],
    body: tableData.length > 0 ? tableData : [['—', '—', 'No intervention alerts found', '—', '—', '—', '—', '—', 'All learners performing well']],
    theme: 'grid',
    headStyles: { fillColor: [185, 28, 28], textColor: [255, 255, 255] },
    styles: { fontSize: 7.5, cellPadding: 2.2 },
  });

  drawSchoolFooter(doc);
  doc.save(`SDLR_Intervention_List_${cohort.code}.pdf`);
}

// 10. Printable Multi-Learner Credential & Login Slips
export async function generatePrintableLoginSlipsPDF(
  learners: Learner[],
  cohortName: string,
  defaultPasswordMap: Record<string, string> = {}
) {
  const logoDataUrl = await getSchoolLogoDataUrl();
  const doc = new jsPDF();
  const pageWidth = 210;
  const slipHeight = 65;
  const slipMargin = 12;

  let currentY = 15;
  let slipsOnPage = 0;

  learners.forEach((learner) => {
    if (slipsOnPage >= 4) {
      doc.addPage();
      currentY = 15;
      slipsOnPage = 0;
    }

    const digitalId = learner.digitalId || learner.learnerId || learner.username;
    const initialPass = defaultPasswordMap[learner.id] || learner.initialPassword || '123456789';

    // Card border
    doc.setDrawColor(15, 118, 110);
    doc.setLineWidth(0.6);
    doc.roundedRect(slipMargin, currentY, pageWidth - slipMargin * 2, slipHeight, 3, 3, 'S');

    // School header strip
    doc.setFillColor(15, 118, 110);
    doc.rect(slipMargin, currentY, pageWidth - slipMargin * 2, 8.5, 'F');
    doc.setTextColor(255, 255, 255);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.text('SANGURUR COMPREHENSIVE SCHOOL • THINK, CODE, CHANGE THE WORLD', slipMargin + 5, currentY + 5.8);
    doc.text('OFFICIAL LEARNER DIGITAL ID & ACCESS SLIP', pageWidth - slipMargin - 5, currentY + 5.8, { align: 'right' });

    // Unmodified Official Logo on Clean White Background
    if (logoDataUrl) {
      doc.addImage(logoDataUrl, 'PNG', slipMargin + 4, currentY + 10, 13, 13);
    }

    const textStartX = logoDataUrl ? slipMargin + 20 : slipMargin + 6;

    // Learner Info
    doc.setTextColor(15, 23, 42);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10.5);
    doc.text(`LEARNER: ${learner.fullName.toUpperCase()}`, textStartX, currentY + 15.5);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(71, 85, 105);
    doc.text(`Status: ACTIVE  |  Assigned Cohort: ${cohortName}  |  Requires Password Change`, textStartX, currentY + 20.5);

    // Credentials Box
    doc.setFillColor(241, 245, 249);
    doc.roundedRect(slipMargin + 6, currentY + 25, 114, 23, 2, 2, 'F');
    doc.setDrawColor(203, 213, 225);
    doc.roundedRect(slipMargin + 6, currentY + 25, 114, 23, 2, 2, 'S');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8);
    doc.setTextColor(30, 58, 138);
    doc.text('DIGITAL ID (USERNAME):', slipMargin + 9, currentY + 33);
    doc.setFont('courier', 'bold');
    doc.setFontSize(10);
    doc.setTextColor(15, 23, 42);
    doc.text(digitalId, slipMargin + 52, currentY + 33);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8);
    doc.setTextColor(30, 58, 138);
    doc.text('DEFAULT PASSWORD:', slipMargin + 9, currentY + 42);
    doc.setFont('courier', 'bold');
    doc.setFontSize(10);
    doc.setTextColor(185, 28, 28);
    doc.text(initialPass, slipMargin + 52, currentY + 42);

    // Instructions Box
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.5);
    doc.setTextColor(15, 118, 110);
    doc.text('MANDATORY FIRST-LOGIN INSTRUCTIONS:', slipMargin + 124, currentY + 28.5);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7);
    doc.setTextColor(71, 85, 105);
    doc.text('1. Login with your Digital ID and default password (123456789).', slipMargin + 124, currentY + 33.5);
    doc.text('2. You are immediately prompted to create a new private password.', slipMargin + 124, currentY + 38.5);
    doc.text('3. The default password becomes permanently invalid after this.', slipMargin + 124, currentY + 43.5);
    doc.text('4. Select your assigned cohort to load your curriculum register.', slipMargin + 124, currentY + 48.5);

    if (slipsOnPage < 3) {
      doc.setDrawColor(203, 213, 225);
      doc.setLineDashPattern([2, 2], 0);
      doc.line(slipMargin, currentY + slipHeight + 3, pageWidth - slipMargin, currentY + slipHeight + 3);
      doc.setLineDashPattern([], 0);
    }

    currentY += slipHeight + 6;
    slipsOnPage++;
  });

  doc.save(`SDLR_DigitalID_Slips_${cohortName.replace(/\s+/g, '_')}.pdf`);
}

// 11. Single Printable Login Slip PDF
export async function generateSingleLoginSlipPDF(
  learner: Learner,
  cohortName: string,
  initialPassword: string = '123456789'
) {
  const logoDataUrl = await getSchoolLogoDataUrl();
  const doc = new jsPDF({
    orientation: 'landscape',
    unit: 'mm',
    format: [140, 92],
  });

  const digitalId = learner.digitalId || learner.learnerId || learner.username;

  // Header band
  doc.setFillColor(15, 118, 110);
  doc.rect(0, 0, 140, 12, 'F');
  doc.setFillColor(30, 58, 138);
  doc.rect(0, 12, 140, 1.8, 'F');

  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.text('SANGURUR COMPREHENSIVE SCHOOL', 70, 5.8, { align: 'center' });
  doc.setFontSize(7);
  doc.text('MOTTO: THINK, CODE, CHANGE THE WORLD • LEARNER DIGITAL ID ACCESS SLIP', 70, 10, { align: 'center' });

  // Unmodified Official Logo on white area
  if (logoDataUrl) {
    doc.addImage(logoDataUrl, 'PNG', 10, 15.5, 14, 14);
  }

  const infoX = logoDataUrl ? 27 : 10;

  // Learner Name
  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.text(`LEARNER: ${learner.fullName.toUpperCase()}`, infoX, 21.5);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.8);
  doc.setTextColor(71, 85, 105);
  doc.text(`Account Status: ACTIVE  |  Cohort: ${cohortName}`, infoX, 26.8);

  // Credentials Panel
  doc.setFillColor(241, 245, 249);
  doc.roundedRect(10, 32, 120, 25, 2, 2, 'F');
  doc.setDrawColor(203, 213, 225);
  doc.roundedRect(10, 32, 120, 25, 2, 2, 'S');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.setTextColor(30, 58, 138);
  doc.text('DIGITAL ID (LOGIN USERNAME):', 15, 41);
  doc.setFont('courier', 'bold');
  doc.setFontSize(11);
  doc.setTextColor(15, 23, 42);
  doc.text(digitalId, 75, 41);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.setTextColor(30, 58, 138);
  doc.text('DEFAULT PASSWORD:', 15, 51);
  doc.setFont('courier', 'bold');
  doc.setFontSize(11);
  doc.setTextColor(185, 28, 28);
  doc.text(initialPassword, 75, 51);

  // Policy text
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7);
  doc.setTextColor(15, 118, 110);
  doc.text('MANDATORY SECURITY PROTOCOL:', 10, 63);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(6.5);
  doc.setTextColor(71, 85, 105);
  doc.text('• Access SDLR Learner Portal and enter your Digital ID and default password (123456789).', 10, 67.5);
  doc.text('• You will be immediately redirected to create your private password before accessing your register.', 10, 71.5);
  doc.text('• The default password becomes permanently invalid upon completion.', 10, 75.5);

  // Footer bar
  doc.setDrawColor(226, 232, 240);
  doc.line(10, 80, 130, 80);
  doc.setFontSize(6);
  doc.setTextColor(148, 163, 184);
  doc.text('Sangurur Digital Learner Register (SDLR) • Official Security Credential', 70, 85, { align: 'center' });

  doc.save(`SDLR_Slip_${digitalId}.pdf`);
}

// 12. Digital Learner ID Card PDF
export async function generateDigitalIdCardPDF(learner: Learner, cohortName: string) {
  const logoDataUrl = await getSchoolLogoDataUrl();
  const doc = new jsPDF({
    orientation: 'landscape',
    unit: 'mm',
    format: [110, 70],
  });

  const digitalId = learner.digitalId || learner.learnerId || learner.username;

  // Card border & white background
  doc.setFillColor(255, 255, 255);
  doc.rect(0, 0, 110, 70, 'F');
  doc.setDrawColor(15, 118, 110);
  doc.setLineWidth(1.2);
  doc.roundedRect(2, 2, 106, 66, 3, 3, 'S');

  // Official Logo in clean top-left white header
  if (logoDataUrl) {
    doc.addImage(logoDataUrl, 'PNG', 6, 5.5, 15, 15);
  }

  const headX = logoDataUrl ? 24 : 8;
  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.text('SANGURUR COMPREHENSIVE SCHOOL', headX, 11);

  doc.setTextColor(15, 118, 110);
  doc.setFontSize(7.5);
  doc.text('MOTTO: THINK, CODE, CHANGE THE WORLD', headX, 15.5);

  doc.setTextColor(71, 85, 105);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(6.8);
  doc.text('OFFICIAL DIGITAL LEARNER IDENTIFICATION CARD', headX, 19.5);

  doc.setDrawColor(15, 118, 110);
  doc.setLineWidth(0.5);
  doc.line(6, 22.5, 104, 22.5);

  // Learner Name & Details
  doc.setTextColor(100, 116, 139);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(6.5);
  doc.text('LEARNER FULL NAME', 7, 28);

  doc.setTextColor(15, 23, 42);
  doc.setFontSize(11);
  doc.text(learner.fullName.toUpperCase(), 7, 33.5);

  // Digital ID Box
  doc.setFillColor(241, 245, 249);
  doc.setDrawColor(203, 213, 225);
  doc.roundedRect(7, 37, 96, 13, 2, 2, 'FD');

  doc.setTextColor(30, 58, 138);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7);
  doc.text('DIGITAL ID (USERNAME)', 10, 42);
  doc.setFont('courier', 'bold');
  doc.setFontSize(10.5);
  doc.setTextColor(15, 23, 42);
  doc.text(digitalId, 10, 47.5);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7);
  doc.setTextColor(15, 118, 110);
  doc.text(`STATUS: ${learner.status || 'ACTIVE'}`, 100, 44.5, { align: 'right' });

  doc.setTextColor(71, 85, 105);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  doc.text(`Cohort: ${cohortName}`, 7, 56);

  // Bottom bar
  doc.setFillColor(15, 118, 110);
  doc.rect(2, 61, 106, 7, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(6.5);
  doc.text('SANGURUR DIGITAL LEARNER REGISTER (SDLR) • AFRICA/NAIROBI', 55, 65.5, { align: 'center' });

  doc.save(`SDLR_ID_Card_${digitalId}.pdf`);
}

// 13. Bootcamp / Programme Certificate of Participation PDF
export async function generateBootcampCertificatePDF(
  learner: Learner,
  cohort: Cohort,
  _issueDate?: string,
  options?: {
    schoolName?: string;
    institutionName?: string;
    institutionMotto?: string;
  }
) {
  const digitalId = learner.digitalId || learner.learnerId || learner.username || learner.id;
  const pdfBytes = await buildPersonalizedCertificatePdfBytes(learner, cohort, options);
  const blob = new Blob([pdfBytes.buffer as ArrayBuffer], { type: 'application/pdf' });
  const blobUrl = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = blobUrl;
  anchor.download = `SDLR_Certificate_${digitalId}_${cohort.code}.pdf`;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  setTimeout(() => URL.revokeObjectURL(blobUrl), 5000);
}

// 14. Weekly Holiday / Term Timetable PDF
export async function generateWeeklyTimetablePDF(
  entries: WeeklyTimetableEntry[],
  cohort: Cohort,
  programmeTerm: string
) {
  const logoDataUrl = await getSchoolLogoDataUrl();
  const doc = new jsPDF();
  const startY = drawSchoolHeader({
    doc,
    title: `Weekly Learning Timetable — ${programmeTerm}`,
    cohortName: `${cohort.name} (${cohort.code})`,
    period: `${entries.length} Scheduled Week${entries.length === 1 ? '' : 's'}`,
    logoDataUrl,
  });

  const rows: (string | number)[][] = [];
  entries.forEach((week) => {
    if (!week.topics || week.topics.length === 0) {
      rows.push([
        `Week ${week.weekNumber}\n${week.startDate} to ${week.endDate}`,
        '—',
        week.weekLabel,
        week.weeklyTheme || '—',
        '—',
        '—',
      ]);
    } else {
      week.topics.forEach((slot) => {
        rows.push([
          `Week ${week.weekNumber}\n${week.startDate} to ${week.endDate}`,
          `${slot.dayOfWeek}\n${slot.timeSlot}`,
          slot.topicTitle,
          slot.learningArea || week.weeklyTheme,
          slot.practicalActivity || '—',
          slot.facilitator || cohort.teacherName || 'Staff',
        ]);
      });
    }
  });

  autoTable(doc, {
    startY,
    head: [['Week & Dates', 'Day & Time', 'Scheduled Topic', 'Learning Area / Theme', 'Practical Activity', 'Facilitator']],
    body: rows.length > 0 ? rows : [['—', '—', 'No weekly timetable entries scheduled yet', '—', '—', '—']],
    theme: 'grid',
    headStyles: { fillColor: [15, 118, 110], textColor: [255, 255, 255], fontStyle: 'bold' },
    styles: { fontSize: 7.8, cellPadding: 2.3 },
    columnStyles: {
      0: { cellWidth: 28 },
      1: { cellWidth: 24 },
      2: { cellWidth: 40 },
      3: { cellWidth: 30 },
      4: { cellWidth: 40 },
      5: { cellWidth: 20 },
    },
  });

  drawSchoolFooter(doc);
  const safeTerm = programmeTerm.replace(/[^a-zA-Z0-9_-]/g, '_');
  doc.save(`SDLR_Weekly_Timetable_${cohort.code}_${safeTerm}.pdf`);
}

// 15. Student Bootcamp Reactions / Questionnaire Report PDF
export async function generateStudentReactionsPDF(
  reactions: StudentReaction[],
  cohort: Cohort
) {
  const logoDataUrl = await getSchoolLogoDataUrl();
  const doc = new jsPDF({ orientation: 'landscape' });
  const pageWidth = doc.internal.pageSize.getWidth();

  const startY = drawSchoolHeader({
    doc,
    title: 'Student Bootcamp Reactions & Questionnaire Report',
    cohortName: `${cohort.name} (${cohort.code})`,
    period: `${reactions.length} Student Reaction${reactions.length === 1 ? '' : 's'}`,
    logoDataUrl,
  });

  const ratingLabelMap = new Map(
    BOOTCAMP_RATING_OPTIONS.map((opt) => [opt.value, opt.label])
  );
  const ratingCounts = {
    amazing: reactions.filter((r) => r.bootcampRating === 'amazing').length,
    very_good: reactions.filter((r) => r.bootcampRating === 'very_good').length,
    good: reactions.filter((r) => r.bootcampRating === 'good').length,
    fair: reactions.filter((r) => r.bootcampRating === 'fair').length,
    challenging: reactions.filter((r) => r.bootcampRating === 'challenging').length,
  };

  const feelingCounter = new Map<string, number>();
  reactions.forEach((r) => {
    (r.feelingTags || []).forEach((tag) => {
      feelingCounter.set(tag, (feelingCounter.get(tag) || 0) + 1);
    });
  });
  const topFeelings = Array.from(feelingCounter.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([tag, count]) => `${tag} (${count})`)
    .join(', ');

  const boxWidth = pageWidth - 28;
  doc.setFillColor(240, 253, 250);
  doc.setDrawColor(153, 246, 228);
  doc.roundedRect(14, startY, boxWidth, 16, 2, 2, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.setTextColor(15, 23, 42);
  doc.text(
    `REACTIONS SUMMARY: Total Responses: ${reactions.length}  |  Amazing: ${ratingCounts.amazing}  |  Very Good: ${ratingCounts.very_good}  |  Good: ${ratingCounts.good}  |  Fair: ${ratingCounts.fair}  |  Challenging: ${ratingCounts.challenging}`,
    17,
    startY + 6
  );
  doc.setTextColor(30, 58, 138);
  doc.text(
    `TOP STUDENT FEELINGS: ${topFeelings || 'No responses recorded yet'}`,
    17,
    startY + 12.5
  );
  doc.setTextColor(15, 23, 42);

  const tableRows = reactions.map((r, idx) => {
    const ratingLabel = ratingLabelMap.get(r.bootcampRating) || r.bootcampRating;
    const howBootcampText = r.learnedHighlight
      ? `${r.howBootcampWas}\nHighlight: ${r.learnedHighlight}`
      : r.howBootcampWas;
    const feelingsText = `${
      r.feelingTags?.length ? `[${r.feelingTags.join(', ')}]\n` : ''
    }${r.howLearnerFelt}`;
    const submittedDate = (r.updatedAt || r.submittedAt || '').slice(0, 10) || '—';
    return [
      idx + 1,
      r.fullName || '—',
      r.grade || '—',
      r.age ? String(r.age) : '—',
      r.schoolName || '—',
      r.cohortCode || r.cohortName || '—',
      ratingLabel,
      howBootcampText,
      feelingsText,
      submittedDate,
    ];
  });

  autoTable(doc, {
    startY: startY + 21,
    head: [
      [
        '#',
        'Full Names',
        'Grade',
        'Age',
        'School',
        'Cohort',
        'Rating',
        'How the Bootcamp Was',
        'How Learner Felt',
        'Date',
      ],
    ],
    body:
      tableRows.length > 0
        ? tableRows
        : [['—', 'No student reactions submitted yet', '—', '—', '—', '—', '—', '—', '—', '—']],
    theme: 'grid',
    headStyles: { fillColor: [15, 118, 110], textColor: [255, 255, 255], fontStyle: 'bold' },
    styles: { fontSize: 7.4, cellPadding: 2.2, overflow: 'linebreak' },
    columnStyles: {
      0: { cellWidth: 8 },
      1: { cellWidth: 30 },
      2: { cellWidth: 16 },
      3: { cellWidth: 10 },
      4: { cellWidth: 28 },
      5: { cellWidth: 20 },
      6: { cellWidth: 18 },
      7: { cellWidth: 62 },
      8: { cellWidth: 60 },
      9: { cellWidth: 17 },
    },
  });

  drawSchoolFooter(doc);
  doc.save(`SDLR_Student_Reactions_${cohort.code || 'ALL'}.pdf`);
}

