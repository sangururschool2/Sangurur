import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import ExcelJS from 'exceljs';
import * as XLSX from 'xlsx';
import {
  Cohort,
  CohortClass,
  CohortLevel,
  DailyRegister,
  Learner,
} from '../types';
import { getSchoolLogoArrayBuffer, getSchoolLogoDataUrl } from './logoAsset';
import {
  doesRegisterBelongToCohort,
  isLearnerInCohort,
  sortCohortsChronologically,
} from '../utils/cohortUtils';
import {
  formatCleanSchoolName,
  isCohortNovDec,
  normalizeGradeLookup,
  normalizeSchoolLookup,
} from '../utils/learnerMatchUtils';
import { resolveReportLearnerLevel } from '../utils/reportFieldUtils';

export type AttendanceListGroupBy = 'grade' | 'school' | 'none';
export type AttendanceListSortBy = 'grade_school_name' | 'grade_name' | 'school_grade_name';

export interface AttendanceListFilterParams {
  cohorts: Cohort[];
  cohortLevels?: CohortLevel[];
  cohortClasses?: CohortClass[];
  learners: Learner[];
  registers: DailyRegister[];
  cohortId: string; // specific cohort ID or 'all'
  gradeKey?: string; // normalized gradeKey or 'all'
  schoolKey?: string; // normalized schoolKey or 'all'
  specificDate?: string; // YYYY-MM-DD or '' for all sessions
  groupBy?: AttendanceListGroupBy;
  sortBy?: AttendanceListSortBy;
  includeSignatureColumn?: boolean;
}

export interface AttendanceListRow {
  learner: Learner;
  digitalId: string;
  fullName: string;
  gender: string;
  gradeKey: string;
  gradeLabel: string;
  gradeOrder: number;
  schoolKey: string;
  schoolName: string;
  levelLabel: string;
  cohortLabel: string;
  presentCount: number;
  lateCount: number;
  absentCount: number;
  excusedCount: number;
  totalLogged: number;
  attendanceRatePct: number;
  attendedAny: boolean;
  dateStatus: string; // used when specificDate is set
  dateNote: string;
}

export interface AttendanceListGradeSummary {
  gradeKey: string;
  gradeLabel: string;
  gradeOrder: number;
  learnersCount: number;
  maleCount: number;
  femaleCount: number;
  schoolsCount: number;
  attendedLearnersCount: number;
  presentCount: number;
  lateCount: number;
  absentCount: number;
  excusedCount: number;
  totalLogged: number;
  attendanceRatePct: number;
  rows: AttendanceListRow[];
}

export interface AttendanceListSchoolSummary {
  schoolKey: string;
  schoolName: string;
  learnersCount: number;
  gradesCount: number;
  gradesLabel: string;
  attendedLearnersCount: number;
  presentCount: number;
  lateCount: number;
  absentCount: number;
  excusedCount: number;
  totalLogged: number;
  attendanceRatePct: number;
  rows: AttendanceListRow[];
}

export interface AttendanceListDataset {
  cohortLabel: string;
  cohortCode: string;
  periodLabel: string;
  selectedGradeLabel: string;
  selectedSchoolLabel: string;
  specificDate: string;
  totalLearners: number;
  attendedLearners: number;
  maleCount: number;
  femaleCount: number;
  distinctGradesCount: number;
  distinctSchoolsCount: number;
  totalPresent: number;
  totalLate: number;
  totalAbsent: number;
  totalExcused: number;
  totalLogged: number;
  overallAttendanceRatePct: number;
  availableGrades: Array<{ key: string; label: string; order: number; count: number }>;
  availableSchools: Array<{ key: string; label: string; count: number }>;
  availableDatesDesc: string[];
  rows: AttendanceListRow[];
  gradeGroups: AttendanceListGradeSummary[];
  schoolGroups: AttendanceListSchoolSummary[];
}

export function pickDefaultAttendanceCohortId(cohorts: Cohort[]): string {
  if (cohorts.length === 0) return 'all';
  const ordered = sortCohortsChronologically(cohorts);
  const novDec = ordered.find((c) => isCohortNovDec(c));
  if (novDec) return novDec.id;
  return ordered[ordered.length - 1].id;
}

function getGradeDisplayInfo(rawGrade?: string | null): {
  key: string;
  label: string;
  order: number;
} {
  const norm = normalizeGradeLookup(rawGrade);
  if (!norm) {
    return { key: 'unspecified', label: 'Unspecified Grade', order: 999 };
  }
  if (norm === 'playgroup') {
    return { key: norm, label: 'Play Group', order: 0 };
  }
  if (norm === 'pp1') {
    return { key: norm, label: 'PP1', order: 1 };
  }
  if (norm === 'pp2') {
    return { key: norm, label: 'PP2', order: 2 };
  }
  const gradeMatch = norm.match(/^grade\s+(\d+)$/);
  if (gradeMatch) {
    const num = Number(gradeMatch[1]);
    return { key: norm, label: `Grade ${num}`, order: 10 + num };
  }
  const formMatch = norm.match(/^form\s+(\d+)$/);
  if (formMatch) {
    const num = Number(formMatch[1]);
    return { key: norm, label: `Form ${num}`, order: 40 + num };
  }
  const titled = norm
    .split(' ')
    .map((w) => (w ? w[0].toUpperCase() + w.slice(1) : ''))
    .join(' ');
  return { key: norm, label: titled, order: 100 };
}

function normalizeGenderDisplay(gender?: string | null): string {
  const g = String(gender || '').trim().toLowerCase();
  if (g === 'male' || g === 'm' || g === 'boy') return 'Male';
  if (g === 'female' || g === 'f' || g === 'girl') return 'Female';
  if (g === 'other') return 'Other';
  return '—';
}

function buildCohortDisplayMap(cohorts: Cohort[]): Map<string, Cohort> {
  const map = new Map<string, Cohort>();
  for (const c of cohorts) {
    if (c.id) map.set(c.id.trim().toLowerCase(), c);
    if (c.code) map.set(c.code.trim().toLowerCase(), c);
    if (c.name) map.set(c.name.trim().toLowerCase(), c);
  }
  return map;
}

function resolveLearnerCohortLabel(
  learner: Learner,
  selectedCohort: Cohort | null,
  cohortMap: Map<string, Cohort>
): string {
  if (selectedCohort) {
    return selectedCohort.code || selectedCohort.name;
  }
  const labels: string[] = [];
  const seen = new Set<string>();
  for (const id of learner.assignedCohortIds || []) {
    const key = String(id || '').trim().toLowerCase();
    if (!key) continue;
    const found = cohortMap.get(key);
    const label = found ? found.code || found.name : String(id).trim();
    if (label && !seen.has(label.toLowerCase())) {
      seen.add(label.toLowerCase());
      labels.push(label);
    }
  }
  return labels.join(', ') || 'Unassigned';
}

function getSafeSchoolName(raw?: string | null): { key: string; name: string } {
  const trimmed = String(raw || '').trim();
  if (!trimmed) {
    return { key: 'unspecified', name: 'Unspecified School' };
  }
  const key = normalizeSchoolLookup(trimmed) || trimmed.toLowerCase();
  const clean = formatCleanSchoolName(trimmed);
  return { key, name: clean };
}

function registerMatchesLearner(reg: DailyRegister, learner: Learner): boolean {
  if (reg.learnerDocId && learner.id && reg.learnerDocId === learner.id) {
    return true;
  }
  const regLid = String(reg.learnerId || '').trim().toLowerCase();
  if (!regLid) return false;
  return Boolean(
    (learner.digitalId && learner.digitalId.trim().toLowerCase() === regLid) ||
    (learner.learnerId && learner.learnerId.trim().toLowerCase() === regLid) ||
    (learner.username && learner.username.trim().toLowerCase() === regLid)
  );
}

function sanitizeFileSegment(raw: string): string {
  return raw
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_|_$/g, '')
    .slice(0, 60) || 'cohort';
}

function sanitizeSheetName(raw: string, usedNames: Set<string>): string {
  const base =
    raw
      .replace(/[\\/?*[\]:]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 28) || 'Grade';
  let candidate = base;
  let counter = 2;
  while (usedNames.has(candidate.toLowerCase())) {
    const suffix = `_${counter}`;
    candidate = `${base.slice(0, 31 - suffix.length)}${suffix}`;
    counter += 1;
  }
  usedNames.add(candidate.toLowerCase());
  return candidate;
}

function triggerExcelDownload(buffer: ArrayBuffer, filename: string) {
  const blob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function buildAttendanceListDataset(
  params: AttendanceListFilterParams
): AttendanceListDataset {
  const {
    cohorts,
    cohortLevels = [],
    cohortClasses = [],
    learners,
    registers,
    cohortId,
    gradeKey = 'all',
    schoolKey = 'all',
    specificDate = '',
    sortBy = 'grade_school_name',
  } = params;

  const selectedCohort =
    cohortId && cohortId !== 'all'
      ? cohorts.find((c) => c.id === cohortId) || null
      : null;

  const cohortMap = buildCohortDisplayMap(cohorts);

  // Scoped registers for cohort
  const cohortRegisters = selectedCohort
    ? registers.filter((r) => doesRegisterBelongToCohort(r, selectedCohort))
    : registers;

  // All available logged dates in cohort (newest first)
  const dateSet = new Set<string>();
  for (const r of cohortRegisters) {
    if (r.date && /^\d{4}-\d{2}-\d{2}$/.test(r.date)) {
      dateSet.add(r.date);
    }
  }
  const availableDatesDesc = Array.from(dateSet).sort((a, b) => b.localeCompare(a));

  const cleanDate = specificDate && /^\d{4}-\d{2}-\d{2}$/.test(specificDate) ? specificDate : '';
  const activeRegisters = cleanDate
    ? cohortRegisters.filter((r) => r.date === cleanDate)
    : cohortRegisters;

  // Index registers by learnerDocId and lowercase learnerId for fast O(1) lookup
  const regsByDocId = new Map<string, DailyRegister[]>();
  const regsByDigitalId = new Map<string, DailyRegister[]>();
  for (const r of activeRegisters) {
    if (r.learnerDocId) {
      const list = regsByDocId.get(r.learnerDocId) || [];
      list.push(r);
      regsByDocId.set(r.learnerDocId, list);
    }
    const lid = String(r.learnerId || '').trim().toLowerCase();
    if (lid) {
      const list = regsByDigitalId.get(lid) || [];
      list.push(r);
      regsByDigitalId.set(lid, list);
    }
  }

  // Base learner pool: every enrolled learner in the cohort (plus any learner appearing in cohort registers)
  const baseLearnerMap = new Map<string, Learner>();
  const enrolledLearners = selectedCohort
    ? learners.filter((l) => isLearnerInCohort(l, selectedCohort))
    : learners;
  for (const lr of enrolledLearners) {
    baseLearnerMap.set(lr.id, lr);
  }

  // Include learners with registers recorded in this cohort even if their cohort tag wasn't set
  const learnerByIdLookup = new Map<string, Learner>();
  for (const lr of learners) {
    if (lr.id) learnerByIdLookup.set(lr.id, lr);
    if (lr.digitalId) learnerByIdLookup.set(lr.digitalId.trim().toLowerCase(), lr);
    if (lr.learnerId) learnerByIdLookup.set(lr.learnerId.trim().toLowerCase(), lr);
  }
  for (const r of cohortRegisters) {
    const found =
      (r.learnerDocId ? learnerByIdLookup.get(r.learnerDocId) : undefined) ||
      (r.learnerId ? learnerByIdLookup.get(r.learnerId.trim().toLowerCase()) : undefined);
    if (found && !baseLearnerMap.has(found.id)) {
      baseLearnerMap.set(found.id, found);
    }
  }

  const context = {
    learners,
    cohorts,
    levels: cohortLevels,
    classes: cohortClasses,
  };

  // Build rows for all learners in cohort first (for available grade/school facets)
  const allRows: AttendanceListRow[] = [];
  for (const lr of baseLearnerMap.values()) {
    const gradeInfo = getGradeDisplayInfo(lr.grade);
    const schoolInfo = getSafeSchoolName(lr.schoolName);

    // Deduplicate registers matched to this learner
    const matchedRegMap = new Map<string, DailyRegister>();
    const docMatches = regsByDocId.get(lr.id) || [];
    for (const r of docMatches) matchedRegMap.set(r.id || `${r.date}_${r.learnerId}`, r);

    const lidKey = String(lr.digitalId || lr.learnerId || lr.username || '')
      .trim()
      .toLowerCase();
    if (lidKey) {
      const idMatches = regsByDigitalId.get(lidKey) || [];
      for (const r of idMatches) {
        if (registerMatchesLearner(r, lr)) {
          matchedRegMap.set(r.id || `${r.date}_${r.learnerId}`, r);
        }
      }
    }

    const learnerRegs = Array.from(matchedRegMap.values());
    let presentCount = 0;
    let lateCount = 0;
    let absentCount = 0;
    let excusedCount = 0;

    for (const r of learnerRegs) {
      if (r.status === 'present') presentCount += 1;
      else if (r.status === 'late') lateCount += 1;
      else if (r.status === 'absent') absentCount += 1;
      else if (r.status === 'excused') excusedCount += 1;
    }

    const totalLogged = learnerRegs.length;
    const attendedSessions = presentCount + lateCount;
    const attendanceRatePct =
      totalLogged > 0 ? Math.round((attendedSessions / totalLogged) * 100) : 0;

    let dateStatus = 'UNMARKED';
    let dateNote = '';
    if (cleanDate && learnerRegs.length > 0) {
      const latest = learnerRegs[0];
      dateStatus = latest.status.toUpperCase();
      dateNote = latest.didStudy === false
        ? `No study: ${latest.nonStudyReason || 'Recorded'}`
        : latest.teacherNote || '';
    }

    allRows.push({
      learner: lr,
      digitalId: lr.digitalId || lr.learnerId || '—',
      fullName: lr.fullName || '—',
      gender: normalizeGenderDisplay(lr.gender),
      gradeKey: gradeInfo.key,
      gradeLabel: gradeInfo.label,
      gradeOrder: gradeInfo.order,
      schoolKey: schoolInfo.key,
      schoolName: schoolInfo.name,
      levelLabel: resolveReportLearnerLevel(learnerRegs[0] || null, lr, selectedCohort, context),
      cohortLabel: resolveLearnerCohortLabel(lr, selectedCohort, cohortMap),
      presentCount,
      lateCount,
      absentCount,
      excusedCount,
      totalLogged,
      attendanceRatePct,
      attendedAny: attendedSessions > 0,
      dateStatus,
      dateNote,
    });
  }

  // Facets from the cohort's full learner pool
  const gradeFacetMap = new Map<string, { key: string; label: string; order: number; count: number }>();
  const schoolFacetMap = new Map<string, { key: string; label: string; count: number }>();
  for (const row of allRows) {
    const gf = gradeFacetMap.get(row.gradeKey);
    if (gf) gf.count += 1;
    else gradeFacetMap.set(row.gradeKey, { key: row.gradeKey, label: row.gradeLabel, order: row.gradeOrder, count: 1 });

    const sf = schoolFacetMap.get(row.schoolKey);
    if (sf) sf.count += 1;
    else schoolFacetMap.set(row.schoolKey, { key: row.schoolKey, label: row.schoolName, count: 1 });
  }

  const availableGrades = Array.from(gradeFacetMap.values()).sort((a, b) => {
    if (a.order !== b.order) return a.order - b.order;
    return a.label.localeCompare(b.label);
  });

  const availableSchools = Array.from(schoolFacetMap.values()).sort((a, b) => {
    if (b.count !== a.count) return b.count - a.count;
    return a.label.localeCompare(b.label);
  });

  // Apply grade & school filters
  const filteredRows = allRows.filter((row) => {
    if (gradeKey && gradeKey !== 'all' && row.gradeKey !== gradeKey) return false;
    if (schoolKey && schoolKey !== 'all' && row.schoolKey !== schoolKey) return false;
    return true;
  });

  // Sort rows
  const comparator = (a: AttendanceListRow, b: AttendanceListRow): number => {
    if (sortBy === 'school_grade_name') {
      const s = a.schoolName.localeCompare(b.schoolName);
      if (s !== 0) return s;
      if (a.gradeOrder !== b.gradeOrder) return a.gradeOrder - b.gradeOrder;
      const g = a.gradeLabel.localeCompare(b.gradeLabel);
      if (g !== 0) return g;
      return a.fullName.localeCompare(b.fullName);
    }
    if (sortBy === 'grade_name') {
      if (a.gradeOrder !== b.gradeOrder) return a.gradeOrder - b.gradeOrder;
      const g = a.gradeLabel.localeCompare(b.gradeLabel);
      if (g !== 0) return g;
      return a.fullName.localeCompare(b.fullName);
    }
    // Default: grade_school_name
    if (a.gradeOrder !== b.gradeOrder) return a.gradeOrder - b.gradeOrder;
    const g = a.gradeLabel.localeCompare(b.gradeLabel);
    if (g !== 0) return g;
    const s = a.schoolName.localeCompare(b.schoolName);
    if (s !== 0) return s;
    return a.fullName.localeCompare(b.fullName);
  };

  filteredRows.sort(comparator);

  // Build grade groups
  const gradeBucket = new Map<string, AttendanceListRow[]>();
  for (const row of filteredRows) {
    const list = gradeBucket.get(row.gradeKey) || [];
    list.push(row);
    gradeBucket.set(row.gradeKey, list);
  }
  const gradeGroups: AttendanceListGradeSummary[] = Array.from(gradeBucket.entries())
    .map(([key, rows]) => {
      const first = rows[0];
      const schools = new Set(rows.map((r) => r.schoolKey));
      const presentCount = rows.reduce((s, r) => s + r.presentCount, 0);
      const lateCount = rows.reduce((s, r) => s + r.lateCount, 0);
      const absentCount = rows.reduce((s, r) => s + r.absentCount, 0);
      const excusedCount = rows.reduce((s, r) => s + r.excusedCount, 0);
      const totalLogged = rows.reduce((s, r) => s + r.totalLogged, 0);
      const rate = totalLogged > 0 ? Math.round(((presentCount + lateCount) / totalLogged) * 100) : 0;
      return {
        gradeKey: key,
        gradeLabel: first.gradeLabel,
        gradeOrder: first.gradeOrder,
        learnersCount: rows.length,
        maleCount: rows.filter((r) => r.gender === 'Male').length,
        femaleCount: rows.filter((r) => r.gender === 'Female').length,
        schoolsCount: schools.size,
        attendedLearnersCount: rows.filter((r) => r.attendedAny).length,
        presentCount,
        lateCount,
        absentCount,
        excusedCount,
        totalLogged,
        attendanceRatePct: rate,
        rows,
      };
    })
    .sort((a, b) => {
      if (a.gradeOrder !== b.gradeOrder) return a.gradeOrder - b.gradeOrder;
      return a.gradeLabel.localeCompare(b.gradeLabel);
    });

  // Build school groups
  const schoolBucket = new Map<string, AttendanceListRow[]>();
  for (const row of filteredRows) {
    const list = schoolBucket.get(row.schoolKey) || [];
    list.push(row);
    schoolBucket.set(row.schoolKey, list);
  }
  const schoolGroups: AttendanceListSchoolSummary[] = Array.from(schoolBucket.entries())
    .map(([key, rows]) => {
      const sortedRows = [...rows].sort((a, b) => {
        if (a.gradeOrder !== b.gradeOrder) return a.gradeOrder - b.gradeOrder;
        const g = a.gradeLabel.localeCompare(b.gradeLabel);
        if (g !== 0) return g;
        return a.fullName.localeCompare(b.fullName);
      });
      const distinctGrades = Array.from(
        new Map(sortedRows.map((r) => [r.gradeKey, { label: r.gradeLabel, order: r.gradeOrder }])).values()
      ).sort((a, b) => a.order - b.order);
      const presentCount = sortedRows.reduce((s, r) => s + r.presentCount, 0);
      const lateCount = sortedRows.reduce((s, r) => s + r.lateCount, 0);
      const absentCount = sortedRows.reduce((s, r) => s + r.absentCount, 0);
      const excusedCount = sortedRows.reduce((s, r) => s + r.excusedCount, 0);
      const totalLogged = sortedRows.reduce((s, r) => s + r.totalLogged, 0);
      const rate = totalLogged > 0 ? Math.round(((presentCount + lateCount) / totalLogged) * 100) : 0;
      return {
        schoolKey: key,
        schoolName: sortedRows[0].schoolName,
        learnersCount: sortedRows.length,
        gradesCount: distinctGrades.length,
        gradesLabel: distinctGrades.map((g) => g.label).join(', '),
        attendedLearnersCount: sortedRows.filter((r) => r.attendedAny).length,
        presentCount,
        lateCount,
        absentCount,
        excusedCount,
        totalLogged,
        attendanceRatePct: rate,
        rows: sortedRows,
      };
    })
    .sort((a, b) => {
      if (b.learnersCount !== a.learnersCount) return b.learnersCount - a.learnersCount;
      return a.schoolName.localeCompare(b.schoolName);
    });

  const totalPresent = filteredRows.reduce((s, r) => s + r.presentCount, 0);
  const totalLate = filteredRows.reduce((s, r) => s + r.lateCount, 0);
  const totalAbsent = filteredRows.reduce((s, r) => s + r.absentCount, 0);
  const totalExcused = filteredRows.reduce((s, r) => s + r.excusedCount, 0);
  const totalLogged = filteredRows.reduce((s, r) => s + r.totalLogged, 0);
  const overallAttendanceRatePct =
    totalLogged > 0 ? Math.round(((totalPresent + totalLate) / totalLogged) * 100) : 0;

  const periodLabel = cleanDate
    ? `Date: ${cleanDate}`
    : selectedCohort?.startDate && selectedCohort?.endDate
    ? `${selectedCohort.startDate} to ${selectedCohort.endDate}`
    : availableDatesDesc.length > 0
    ? `${availableDatesDesc[availableDatesDesc.length - 1]} to ${availableDatesDesc[0]}`
    : 'All Recorded Sessions';

  const selectedGradeLabel =
    gradeKey && gradeKey !== 'all'
      ? availableGrades.find((g) => g.key === gradeKey)?.label || gradeKey
      : 'All Grades';
  const selectedSchoolLabel =
    schoolKey && schoolKey !== 'all'
      ? availableSchools.find((s) => s.key === schoolKey)?.label || schoolKey
      : 'All Schools';

  return {
    cohortLabel: selectedCohort
      ? `${selectedCohort.name} (${selectedCohort.code})`
      : 'All School Cohorts',
    cohortCode: selectedCohort?.code || 'ALL_COHORTS',
    periodLabel,
    selectedGradeLabel,
    selectedSchoolLabel,
    specificDate: cleanDate,
    totalLearners: filteredRows.length,
    attendedLearners: filteredRows.filter((r) => r.attendedAny).length,
    maleCount: filteredRows.filter((r) => r.gender === 'Male').length,
    femaleCount: filteredRows.filter((r) => r.gender === 'Female').length,
    distinctGradesCount: gradeGroups.length,
    distinctSchoolsCount: schoolGroups.length,
    totalPresent,
    totalLate,
    totalAbsent,
    totalExcused,
    totalLogged,
    overallAttendanceRatePct,
    availableGrades,
    availableSchools,
    availableDatesDesc,
    rows: filteredRows,
    gradeGroups,
    schoolGroups,
  };
}

function drawHeader(
  doc: jsPDF,
  dataset: AttendanceListDataset,
  subtitle: string,
  logoDataUrl: string | null
): number {
  const pageWidth = doc.internal.pageSize.getWidth();
  const rightMargin = pageWidth - 14;

  doc.setFillColor(15, 118, 110);
  doc.rect(0, 0, pageWidth, 6.5, 'F');
  doc.setFillColor(30, 58, 138);
  doc.rect(0, 6.5, pageWidth, 2.2, 'F');

  if (logoDataUrl) {
    doc.addImage(logoDataUrl, 'PNG', 14, 11, 18, 18);
  }

  const centerX = pageWidth / 2;
  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(14.5);
  doc.text('SANGURUR COMPREHENSIVE SCHOOL', centerX, 17.5, { align: 'center' });

  doc.setTextColor(15, 118, 110);
  doc.setFontSize(9.5);
  doc.text('MOTTO: THINK, CODE, CHANGE THE WORLD', centerX, 23, { align: 'center' });

  doc.setTextColor(71, 85, 105);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.text('SANGURUR DIGITAL LEARNER REGISTER (SDLR) — OFFICIAL ATTENDANCE LIST', centerX, 28, {
    align: 'center',
  });

  doc.setDrawColor(203, 213, 225);
  doc.setLineWidth(0.4);
  doc.line(14, 31.5, rightMargin, 31.5);

  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11.5);
  doc.text(subtitle, 14, 38.5);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.2);
  doc.setTextColor(71, 85, 105);
  doc.text(
    `Cohort: ${dataset.cohortLabel} | ${dataset.periodLabel} | Grade Filter: ${dataset.selectedGradeLabel} | School Filter: ${dataset.selectedSchoolLabel}`,
    14,
    43.5
  );
  doc.text(
    `Generated: ${new Date().toLocaleString('en-KE', { timeZone: 'Africa/Nairobi' })} (EAT)`,
    rightMargin,
    38.5,
    { align: 'right' }
  );

  return 48;
}

function drawFooter(doc: jsPDF) {
  const pageCount = (doc as any).internal.getNumberOfPages();
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  for (let i = 1; i <= pageCount; i++) {
    doc.setPage(i);
    doc.setDrawColor(226, 232, 240);
    doc.line(14, pageHeight - 11.5, pageWidth - 14, pageHeight - 11.5);
    doc.setFontSize(7.5);
    doc.setTextColor(100, 116, 139);
    doc.text(
      'Sangurur Comprehensive School • Think, Code, Change the World • Official Attendance List (By Grade & School)',
      14,
      pageHeight - 6.5
    );
    doc.text(`Page ${i} of ${pageCount}`, pageWidth - 14, pageHeight - 6.5, { align: 'right' });
  }
}

export async function generateAttendanceListByGradePDF(
  params: AttendanceListFilterParams
): Promise<void> {
  const dataset = buildAttendanceListDataset(params);
  const logoDataUrl = await getSchoolLogoDataUrl();
  const groupBy = params.groupBy || 'grade';
  const includeSig = Boolean(params.includeSignatureColumn);
  const isSingleDate = Boolean(dataset.specificDate);

  const doc = new jsPDF({ orientation: 'landscape' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();

  const titleLabel =
    groupBy === 'school'
      ? 'COHORT ATTENDANCE LIST GROUPED BY STUDENT SCHOOL & GRADE'
      : 'COHORT ATTENDANCE LIST GROUPED BY GRADE & STUDENT SCHOOL';

  let currentY = drawHeader(doc, dataset, titleLabel, logoDataUrl);

  // Executive KPI Summary Bar
  doc.setFillColor(240, 253, 250);
  doc.setDrawColor(153, 246, 228);
  doc.roundedRect(14, currentY, pageWidth - 28, 12.5, 1.5, 1.5, 'FD');
  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.2);
  doc.text(
    `Total Learners: ${dataset.totalLearners} (Male: ${dataset.maleCount}, Female: ${dataset.femaleCount})   |   Grades: ${dataset.distinctGradesCount}   |   Schools: ${dataset.distinctSchoolsCount}   |   Attended Learners: ${dataset.attendedLearners}   |   Present: ${dataset.totalPresent}   |   Late: ${dataset.totalLate}   |   Absent: ${dataset.totalAbsent}   |   Excused: ${dataset.totalExcused}   |   Rate: ${dataset.overallAttendanceRatePct}%`,
    17,
    currentY + 7.8
  );
  currentY += 17.5;

  // Compact Grade Summary Overview Table
  if (dataset.gradeGroups.length > 0 && groupBy !== 'school') {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.5);
    doc.setTextColor(15, 23, 42);
    doc.text('SUMMARY BY GRADE', 14, currentY);
    autoTable(doc, {
      startY: currentY + 2.5,
      head: [['Grade', 'Learners', 'Male', 'Female', 'Schools', 'Attended', 'Present', 'Late', 'Absent', 'Excused', 'Attendance %']],
      body: dataset.gradeGroups.map((g) => [
        g.gradeLabel,
        g.learnersCount,
        g.maleCount,
        g.femaleCount,
        g.schoolsCount,
        g.attendedLearnersCount,
        g.presentCount,
        g.lateCount,
        g.absentCount,
        g.excusedCount,
        g.totalLogged > 0 ? `${g.attendanceRatePct}%` : '—',
      ]),
      theme: 'grid',
      headStyles: { fillColor: [30, 58, 138], textColor: [255, 255, 255], fontStyle: 'bold' },
      styles: { fontSize: 7.5, cellPadding: 2 },
    });
    currentY = ((doc as any).lastAutoTable?.finalY || currentY + 25) + 7;
  }

  // Table column definitions
  const headCols = isSingleDate
    ? [
        '#',
        'Digital ID',
        'Learner Full Name',
        'Gender',
        'Grade',
        'Student School',
        'Status',
        'Notes / Remark',
        ...(includeSig ? ['Signature'] : []),
      ]
    : [
        '#',
        'Digital ID',
        'Learner Full Name',
        'Gender',
        'Grade',
        'Student School',
        'Present',
        'Late',
        'Absent',
        'Excused',
        'Logged',
        'Rate %',
        ...(includeSig ? ['Signature'] : []),
      ];

  const mapRow = (r: AttendanceListRow, idx: number) =>
    isSingleDate
      ? [
          idx + 1,
          r.digitalId,
          r.fullName,
          r.gender,
          r.gradeLabel,
          r.schoolName,
          r.dateStatus,
          r.dateNote || '—',
          ...(includeSig ? [''] : []),
        ]
      : [
          idx + 1,
          r.digitalId,
          r.fullName,
          r.gender,
          r.gradeLabel,
          r.schoolName,
          r.presentCount,
          r.lateCount,
          r.absentCount,
          r.excusedCount,
          r.totalLogged,
          r.totalLogged > 0 ? `${r.attendanceRatePct}%` : '—',
          ...(includeSig ? [''] : []),
        ];

  const renderGroupTable = (title: string, subtitleRight: string, rows: AttendanceListRow[], headerColor: [number, number, number]) => {
    if (currentY > pageHeight - 36) {
      doc.addPage();
      currentY = 16;
    }
    doc.setFillColor(241, 245, 249);
    doc.rect(14, currentY, pageWidth - 28, 7, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.8);
    doc.setTextColor(15, 23, 42);
    doc.text(title, 17, currentY + 4.8);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.8);
    doc.setTextColor(71, 85, 105);
    doc.text(subtitleRight, pageWidth - 17, currentY + 4.8, { align: 'right' });

    autoTable(doc, {
      startY: currentY + 8,
      head: [headCols],
      body: rows.map(mapRow),
      theme: 'grid',
      headStyles: { fillColor: headerColor, textColor: [255, 255, 255], fontStyle: 'bold' },
      styles: { fontSize: 7.4, cellPadding: 2, overflow: 'linebreak' },
      columnStyles: includeSig
        ? { [headCols.length - 1]: { cellWidth: 26 } }
        : undefined,
      margin: { left: 14, right: 14 },
    });
    currentY = ((doc as any).lastAutoTable?.finalY || currentY + 20) + 6;
  };

  if (dataset.rows.length === 0) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(10);
    doc.setTextColor(100, 116, 139);
    doc.text('No learners match the selected cohort, grade, and school filters.', 14, currentY + 6);
  } else if (groupBy === 'grade') {
    dataset.gradeGroups.forEach((group, i) => {
      const color: [number, number, number] = i % 2 === 0 ? [15, 118, 110] : [30, 58, 138];
      renderGroupTable(
        `${group.gradeLabel.toUpperCase()} (${group.learnersCount} Learner${group.learnersCount === 1 ? '' : 's'})`,
        `${group.schoolsCount} School${group.schoolsCount === 1 ? '' : 's'}  •  Male: ${group.maleCount}, Female: ${group.femaleCount}  •  Attendance: ${group.totalLogged > 0 ? `${group.attendanceRatePct}%` : '—'}`,
        group.rows,
        color
      );
    });
  } else if (groupBy === 'school') {
    dataset.schoolGroups.forEach((group, i) => {
      const color: [number, number, number] = i % 2 === 0 ? [15, 118, 110] : [30, 58, 138];
      renderGroupTable(
        `${group.schoolName.toUpperCase()} (${group.learnersCount} Learner${group.learnersCount === 1 ? '' : 's'})`,
        `Grades: ${group.gradesLabel}  •  Attendance: ${group.totalLogged > 0 ? `${group.attendanceRatePct}%` : '—'}`,
        group.rows,
        color
      );
    });
  } else {
    renderGroupTable(
      `MASTER ATTENDANCE LIST (${dataset.totalLearners} Learners)`,
      `${dataset.distinctGradesCount} Grades  •  ${dataset.distinctSchoolsCount} Schools`,
      dataset.rows,
      [15, 118, 110]
    );
  }

  drawFooter(doc);
  const tag = sanitizeFileSegment(dataset.cohortCode);
  const dateTag = dataset.specificDate ? `_${dataset.specificDate}` : '';
  const gradeTag = params.gradeKey && params.gradeKey !== 'all' ? `_${sanitizeFileSegment(dataset.selectedGradeLabel)}` : '_By_Grade';
  doc.save(`SDLR_Attendance_List_${tag}${gradeTag}${dateTag}.pdf`);
}

function addBrandedExcelBanner(
  sheet: ExcelJS.Worksheet,
  logoBuffer: ArrayBuffer | null,
  lastColLetter: string,
  title: string,
  metaLine: string
) {
  sheet.getRow(1).height = 20;
  sheet.getRow(2).height = 17;
  sheet.getRow(3).height = 17;
  sheet.getRow(4).height = 15;
  sheet.getRow(5).height = 8;

  if (logoBuffer) {
    const imageId = sheet.workbook.addImage({ buffer: logoBuffer, extension: 'png' });
    sheet.addImage(imageId, {
      tl: { col: 0.1, row: 0.1 },
      ext: { width: 64, height: 64 },
    });
  }

  sheet.mergeCells(`B1:${lastColLetter}1`);
  sheet.getCell('B1').value = 'SANGURUR COMPREHENSIVE SCHOOL';
  sheet.getCell('B1').font = { name: 'Lato', size: 13.5, bold: true, color: { argb: 'FF0F172A' } };

  sheet.mergeCells(`B2:${lastColLetter}2`);
  sheet.getCell('B2').value = 'MOTTO: THINK, CODE, CHANGE THE WORLD';
  sheet.getCell('B2').font = { name: 'Lato', size: 9.5, bold: true, color: { argb: 'FF0F766E' } };

  sheet.mergeCells(`B3:${lastColLetter}3`);
  sheet.getCell('B3').value = title;
  sheet.getCell('B3').font = { name: 'Lato', size: 10, bold: true, color: { argb: 'FF1E3A8A' } };

  sheet.mergeCells(`B4:${lastColLetter}4`);
  sheet.getCell('B4').value = metaLine;
  sheet.getCell('B4').font = { name: 'Lato', size: 8.5, color: { argb: 'FF475569' } };
}

export async function exportAttendanceListByGradeToExcel(
  params: AttendanceListFilterParams
): Promise<void> {
  const dataset = buildAttendanceListDataset(params);
  const logoBuffer = await getSchoolLogoArrayBuffer();
  const includeSig = Boolean(params.includeSignatureColumn);
  const isSingleDate = Boolean(dataset.specificDate);

  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'Sangurur Comprehensive School - SDLR';
  workbook.created = new Date();

  const usedSheetNames = new Set<string>();
  const metaLine = `Cohort: ${dataset.cohortLabel} • ${dataset.periodLabel} • Learners: ${dataset.totalLearners} • Grades: ${dataset.distinctGradesCount} • Schools: ${dataset.distinctSchoolsCount} • Generated: ${new Date().toLocaleString('en-KE', { timeZone: 'Africa/Nairobi' })} (EAT)`;

  // Sheet 1: Summary by Grade
  const gradeSheet = workbook.addWorksheet(sanitizeSheetName('Summary_By_Grade', usedSheetNames));
  addBrandedExcelBanner(
    gradeSheet,
    logoBuffer,
    'K',
    'ATTENDANCE SUMMARY BY GRADE',
    metaLine
  );
  const gradeHeader = gradeSheet.getRow(6);
  gradeHeader.values = [
    'Grade',
    'Learners Enrolled',
    'Male',
    'Female',
    'Schools Represented',
    'Learners Attended',
    'Present Entries',
    'Late Entries',
    'Absent Entries',
    'Excused Entries',
    'Attendance Rate (%)',
  ];
  gradeHeader.height = 22;
  gradeHeader.eachCell((cell) => {
    cell.font = { name: 'Lato', size: 9.5, bold: true, color: { argb: 'FFFFFFFF' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E3A8A' } };
    cell.alignment = { vertical: 'middle', horizontal: 'left' };
  });
  dataset.gradeGroups.forEach((g) => {
    const r = gradeSheet.addRow([
      g.gradeLabel,
      g.learnersCount,
      g.maleCount,
      g.femaleCount,
      g.schoolsCount,
      g.attendedLearnersCount,
      g.presentCount,
      g.lateCount,
      g.absentCount,
      g.excusedCount,
      g.totalLogged > 0 ? g.attendanceRatePct : '—',
    ]);
    r.font = { name: 'Lato', size: 9.5 };
  });
  gradeSheet.columns = [
    { width: 20 }, { width: 16 }, { width: 10 }, { width: 10 }, { width: 18 },
    { width: 16 }, { width: 15 }, { width: 13 }, { width: 14 }, { width: 15 }, { width: 18 },
  ];

  // Sheet 2: Summary by School
  const schoolSheet = workbook.addWorksheet(sanitizeSheetName('Summary_By_School', usedSheetNames));
  addBrandedExcelBanner(
    schoolSheet,
    logoBuffer,
    'J',
    'ATTENDANCE SUMMARY BY STUDENT SCHOOL',
    metaLine
  );
  const schoolHeader = schoolSheet.getRow(6);
  schoolHeader.values = [
    'Student School',
    'Learners Enrolled',
    'Grades Count',
    'Grades Represented',
    'Learners Attended',
    'Present',
    'Late',
    'Absent',
    'Excused',
    'Attendance Rate (%)',
  ];
  schoolHeader.height = 22;
  schoolHeader.eachCell((cell) => {
    cell.font = { name: 'Lato', size: 9.5, bold: true, color: { argb: 'FFFFFFFF' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F766E' } };
    cell.alignment = { vertical: 'middle', horizontal: 'left' };
  });
  dataset.schoolGroups.forEach((s) => {
    const r = schoolSheet.addRow([
      s.schoolName,
      s.learnersCount,
      s.gradesCount,
      s.gradesLabel,
      s.attendedLearnersCount,
      s.presentCount,
      s.lateCount,
      s.absentCount,
      s.excusedCount,
      s.totalLogged > 0 ? s.attendanceRatePct : '—',
    ]);
    r.font = { name: 'Lato', size: 9.5 };
  });
  schoolSheet.columns = [
    { width: 32 }, { width: 16 }, { width: 13 }, { width: 30 }, { width: 16 },
    { width: 10 }, { width: 10 }, { width: 10 }, { width: 10 }, { width: 18 },
  ];

  const listHeaders = isSingleDate
    ? [
        '#', 'Digital ID', 'Learner Full Name', 'Gender', 'Grade', 'Student School',
        'Cohort', 'Status', 'Notes / Remark', ...(includeSig ? ['Signature'] : []),
      ]
    : [
        '#', 'Digital ID', 'Learner Full Name', 'Gender', 'Grade', 'Student School',
        'Level', 'Cohort', 'Present', 'Late', 'Absent', 'Excused', 'Sessions Logged', 'Attendance Rate (%)',
        ...(includeSig ? ['Signature'] : []),
      ];

  const populateListSheet = (
    sheet: ExcelJS.Worksheet,
    title: string,
    rows: AttendanceListRow[],
    headerArgb: string
  ) => {
    const lastColLetter = String.fromCharCode(64 + listHeaders.length);
    addBrandedExcelBanner(sheet, logoBuffer, lastColLetter, title, metaLine);
    const hr = sheet.getRow(6);
    hr.values = listHeaders;
    hr.height = 22;
    hr.eachCell((cell) => {
      cell.font = { name: 'Lato', size: 9.5, bold: true, color: { argb: 'FFFFFFFF' } };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: headerArgb } };
      cell.alignment = { vertical: 'middle', horizontal: 'left' };
    });
    rows.forEach((r, idx) => {
      const vals = isSingleDate
        ? [
            idx + 1, r.digitalId, r.fullName, r.gender, r.gradeLabel, r.schoolName,
            r.cohortLabel, r.dateStatus, r.dateNote || '', ...(includeSig ? [''] : []),
          ]
        : [
            idx + 1, r.digitalId, r.fullName, r.gender, r.gradeLabel, r.schoolName,
            r.levelLabel, r.cohortLabel, r.presentCount, r.lateCount, r.absentCount,
            r.excusedCount, r.totalLogged, r.totalLogged > 0 ? r.attendanceRatePct : '—',
            ...(includeSig ? [''] : []),
          ];
      const added = sheet.addRow(vals);
      added.font = { name: 'Lato', size: 9.5 };
    });
    sheet.columns = isSingleDate
      ? [
          { width: 6 }, { width: 18 }, { width: 28 }, { width: 10 }, { width: 14 },
          { width: 30 }, { width: 16 }, { width: 14 }, { width: 28 },
          ...(includeSig ? [{ width: 20 }] : []),
        ]
      : [
          { width: 6 }, { width: 18 }, { width: 28 }, { width: 10 }, { width: 14 },
          { width: 30 }, { width: 22 }, { width: 16 }, { width: 10 }, { width: 9 },
          { width: 9 }, { width: 10 }, { width: 15 }, { width: 18 },
          ...(includeSig ? [{ width: 20 }] : []),
        ];
  };

  // Sheet 3: Master Attendance List (sorted by Grade -> School -> Name)
  const masterSheet = workbook.addWorksheet(sanitizeSheetName('Master_Attendance_List', usedSheetNames));
  populateListSheet(
    masterSheet,
    `MASTER ATTENDANCE LIST — ${dataset.cohortLabel}`,
    dataset.rows,
    'FF0F766E'
  );

  // Per-Grade Sheets (up to 18 tabs to keep workbook fast & clean)
  dataset.gradeGroups.slice(0, 18).forEach((g) => {
    const tabName = sanitizeSheetName(g.gradeLabel, usedSheetNames);
    const gs = workbook.addWorksheet(tabName);
    populateListSheet(
      gs,
      `${g.gradeLabel.toUpperCase()} ATTENDANCE LIST — ${dataset.cohortLabel}`,
      g.rows,
      'FF1E3A8A'
    );
  });

  const buffer = await workbook.xlsx.writeBuffer();
  const tag = sanitizeFileSegment(dataset.cohortCode);
  const dateTag = dataset.specificDate ? `_${dataset.specificDate}` : '';
  const gradeTag = params.gradeKey && params.gradeKey !== 'all' ? `_${sanitizeFileSegment(dataset.selectedGradeLabel)}` : '_By_Grade';
  triggerExcelDownload(buffer as ArrayBuffer, `SDLR_Attendance_List_${tag}${gradeTag}${dateTag}.xlsx`);
}

export function exportAttendanceListByGradeToCSV(
  params: AttendanceListFilterParams
): void {
  const dataset = buildAttendanceListDataset(params);
  const isSingleDate = Boolean(dataset.specificDate);

  const csvRows = dataset.rows.map((r, idx) =>
    isSingleDate
      ? {
          No: idx + 1,
          'Digital ID': r.digitalId,
          'Learner Full Name': r.fullName,
          Gender: r.gender,
          Grade: r.gradeLabel,
          'Student School': r.schoolName,
          Cohort: r.cohortLabel,
          Date: dataset.specificDate,
          Status: r.dateStatus,
          Notes: r.dateNote || '',
        }
      : {
          No: idx + 1,
          'Digital ID': r.digitalId,
          'Learner Full Name': r.fullName,
          Gender: r.gender,
          Grade: r.gradeLabel,
          'Student School': r.schoolName,
          Level: r.levelLabel,
          Cohort: r.cohortLabel,
          Present: r.presentCount,
          Late: r.lateCount,
          Absent: r.absentCount,
          Excused: r.excusedCount,
          'Sessions Logged': r.totalLogged,
          'Attendance Rate (%)': r.totalLogged > 0 ? r.attendanceRatePct : '',
        }
  );

  const ws = XLSX.utils.json_to_sheet(csvRows);
  const csv = XLSX.utils.sheet_to_csv(ws);
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const link = document.createElement('a');
  const url = URL.createObjectURL(blob);
  const tag = sanitizeFileSegment(dataset.cohortCode);
  const dateTag = dataset.specificDate ? `_${dataset.specificDate}` : '';
  const gradeTag = params.gradeKey && params.gradeKey !== 'all' ? `_${sanitizeFileSegment(dataset.selectedGradeLabel)}` : '_By_Grade';
  link.setAttribute('href', url);
  link.setAttribute('download', `SDLR_Attendance_List_${tag}${gradeTag}${dateTag}.csv`);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
