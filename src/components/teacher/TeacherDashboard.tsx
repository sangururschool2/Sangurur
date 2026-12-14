import React, { useMemo, useState, useEffect } from 'react';
import {
  Cohort,
  CohortLevel,
  CohortClass,
  Learner,
  DailyRegister,
  UnderstandingLevel,
  StudentReaction,
  BOOTCAMP_RATING_OPTIONS,
  EDUCATION_LEVEL_BANDS,
  classifyEducationLevel,
} from '../../types';
import { TeacherTab } from '../common/Sidebar';
import {
  computeCohortAttendanceStats,
  pickDefaultComparisonPair,
  computeCohortComparison,
  matchesHolidayKeyword,
  isLearnerInCohort,
  doesRegisterBelongToCohort,
  sortCohortsChronologically,
  getCohortTrainingWindow,
} from '../../utils/cohortUtils';
import {
  groupDuplicateSchools,
  formatCleanSchoolName,
} from '../../utils/learnerMatchUtils';
import {
  computeGenderCounts,
  normalizeGenderCategory,
} from '../../utils/weeklyReportSummaryUtils';
import { mergeDuplicateSchoolsInFirestore } from '../../services/dataService';
import { formatRegisterTopicsDisplay } from '../../utils/syllabusCoverageUtils';
import { generateStudentReactionsPDF } from '../../services/pdfReportGenerator';
import { exportStudentReactionsToExcel } from '../../services/excelService';
import { ResponsiveModal } from '../common/ResponsiveUI';
import {
  Users,
  UserCheck,
  Clock,
  UserX,
  ShieldAlert,
  ClipboardList,
  ArrowUpRight,
  PlusCircle,
  FileSpreadsheet,
  CheckCircle2,
  AlertTriangle,
  GraduationCap,
  School,
  Trophy,
  Award,
  Star,
  TrendingUp,
  TrendingDown,
  Minus,
  BarChart3,
  CalendarRange,
  GitMerge,
  Loader2,
  Download,
  ClipboardCheck,
} from 'lucide-react';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  Cell,
  Legend,
} from 'recharts';

interface TeacherDashboardProps {
  cohorts: Cohort[];
  cohortLevels?: CohortLevel[];
  cohortClasses?: CohortClass[];
  learners: Learner[];
  registers: DailyRegister[];
  studentReactions?: StudentReaction[];
  currentTeacherId?: string;
  currentTeacherName?: string;
  currentTeacherRole?: string;
  onRefresh?: () => Promise<void> | void;
  onNavigate: (tab: TeacherTab) => void;
  onVerifyRegister: (regId: string) => Promise<void> | void;
  onSelectGradeFilter?: (levelFilter: string) => void;
  onSelectSchoolFilter?: (schoolFilter: string) => void;
  onSelectGenderFilter?: (genderFilter: string) => void;
  onOpenCohortRegistry?: (cohortId: string) => void;
  onOpenCohortRegister?: (cohortId: string) => void;
}

export const TeacherDashboard: React.FC<TeacherDashboardProps> = ({
  cohorts,
  cohortLevels = [],
  cohortClasses = [],
  learners,
  registers,
  studentReactions = [],
  currentTeacherId = 'teacher_staff',
  currentTeacherName = 'Staff Teacher',
  currentTeacherRole = 'teacher',
  onRefresh,
  onNavigate,
  onVerifyRegister,
  onSelectGradeFilter,
  onSelectSchoolFilter,
  onSelectGenderFilter,
  onOpenCohortRegistry,
  onOpenCohortRegister,
}) => {
  // Nairobi local date
  const nairobiToday = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Nairobi',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());

  const todayRegisters = useMemo(
    () => registers.filter((r) => r.date === nairobiToday),
    [registers, nairobiToday]
  );

  const orderedCohorts = useMemo(() => sortCohortsChronologically(cohorts), [cohorts]);

  const defaultCurrentCohort = useMemo(() => {
    if (orderedCohorts.length === 0) return null;
    const activePool = orderedCohorts.filter((c) => c.status === 'active');
    const pool = activePool.length > 0 ? activePool : orderedCohorts;

    const inDateWindow = (c: Cohort) =>
      Boolean(c.startDate && c.endDate && c.startDate <= nairobiToday && c.endDate >= nairobiToday);
    const hasTodayEntries = (c: Cohort) =>
      todayRegisters.some((r) => doesRegisterBelongToCohort(r, c));

    // 1. Active cohort running today with today's check-ins
    const activeTodayWithEntries = [...pool]
      .reverse()
      .find((c) => inDateWindow(c) && hasTodayEntries(c));
    if (activeTodayWithEntries) return activeTodayWithEntries;

    // 2. Cohort with today's check-ins
    const anyWithTodayEntries = [...pool].reverse().find((c) => hasTodayEntries(c));
    if (anyWithTodayEntries) return anyWithTodayEntries;

    // 3. Active cohort whose date range spans today
    const activeInWindow = [...pool].reverse().find((c) => inDateWindow(c));
    if (activeInWindow) return activeInWindow;

    // 4. Latest active (or overall latest) cohort chronologically (e.g. Nov/Dec Bootcamp)
    return pool[pool.length - 1];
  }, [orderedCohorts, todayRegisters, nairobiToday]);

  const [selectedTodayCohortId, setSelectedTodayCohortId] = useState<string>('');

  useEffect(() => {
    if (orderedCohorts.length === 0) {
      setSelectedTodayCohortId('');
      return;
    }
    setSelectedTodayCohortId((prev) => {
      if (prev && orderedCohorts.some((c) => c.id === prev)) return prev;
      return defaultCurrentCohort?.id || orderedCohorts[orderedCohorts.length - 1].id;
    });
  }, [orderedCohorts, defaultCurrentCohort]);

  const currentTodayCohort = useMemo(
    () => orderedCohorts.find((c) => c.id === selectedTodayCohortId) || defaultCurrentCohort || null,
    [orderedCohorts, selectedTodayCohortId, defaultCurrentCohort]
  );

  // Key stats
  const totalCohorts = cohorts.length;
  const activeCohorts = cohorts.filter((c) => c.status === 'active').length;
  const totalLearners = learners.length;
  const genderStats = useMemo(() => computeGenderCounts(learners), [learners]);
  const cohortGenderMap = useMemo(() => {
    const map = new Map<string, { male: number; female: number }>();
    for (const c of cohorts) {
      const members = learners.filter((l) => isLearnerInCohort(l, c));
      let male = 0;
      let female = 0;
      for (const m of members) {
        const g = normalizeGenderCategory(m.gender);
        if (g === 'male') male++;
        else if (g === 'female') female++;
      }
      map.set(c.id, { male, female });
    }
    return map;
  }, [cohorts, learners]);

  const currentCohortLearners = useMemo(
    () =>
      currentTodayCohort
        ? learners.filter((l) => isLearnerInCohort(l, currentTodayCohort))
        : learners,
    [currentTodayCohort, learners]
  );
  const currentCohortTotalLearners = currentCohortLearners.length;

  const todayCohortRegisters = useMemo(
    () =>
      currentTodayCohort
        ? todayRegisters.filter((r) => doesRegisterBelongToCohort(r, currentTodayCohort))
        : todayRegisters,
    [currentTodayCohort, todayRegisters]
  );

  const presentCount = todayCohortRegisters.filter((r) => r.status === 'present').length;
  const lateCount = todayCohortRegisters.filter((r) => r.status === 'late').length;
  const absentCount = todayCohortRegisters.filter((r) => r.status === 'absent').length;
  const excusedCount = todayCohortRegisters.filter((r) => r.status === 'excused').length;

  const uniquePresentOrLateLearners = new Set(
    todayCohortRegisters
      .filter((r) => r.status === 'present' || r.status === 'late')
      .map((r) => r.learnerDocId || r.learnerId)
  ).size;

  const todayAttendancePct =
    currentCohortTotalLearners > 0
      ? Math.round((uniquePresentOrLateLearners / currentCohortTotalLearners) * 100)
      : 0;

  const pendingReviews = registers.filter((r) => r.verificationStatus === 'pending_verification');
  const learnersRequiringSupport = registers.filter(
    (r) => r.understandingLevel === 'needs_support'
  );

  // Chart data: Attendance Today (for Current Cohort)
  const attendanceChartData = [
    { name: 'Present', count: presentCount, color: '#10b981' },
    { name: 'Late', count: lateCount, color: '#f59e0b' },
    { name: 'Absent', count: absentCount, color: '#ef4444' },
    { name: 'Excused', count: excusedCount, color: '#6366f1' },
  ];

  // Chart data: Understanding Levels across all recent registers
  const understandingCounts = {
    excellent: registers.filter((r) => r.understandingLevel === 'excellent').length,
    good: registers.filter((r) => r.understandingLevel === 'good').length,
    fair: registers.filter((r) => r.understandingLevel === 'fair').length,
    needs_support: registers.filter((r) => r.understandingLevel === 'needs_support').length,
  };

  const understandingChartData = [
    { name: 'Excellent', count: understandingCounts.excellent, color: '#0f766e' },
    { name: 'Good', count: understandingCounts.good, color: '#2563eb' },
    { name: 'Fair', count: understandingCounts.fair, color: '#f59e0b' },
    { name: 'Needs Support', count: understandingCounts.needs_support, color: '#e11d48' },
  ];

  // Learner counts by Grade Tier (Play Group, Lower Primary, Upper Primary, Junior School, Senior School)
  const levelCounts: Record<string, number> = {
    playgroup: 0,
    lower_primary: 0,
    upper_primary: 0,
    junior_school: 0,
    senior_school: 0,
    unspecified: 0,
  };

  learners.forEach((lr) => {
    const primaryCohort = cohorts.find((c) => (lr.assignedCohortIds || []).includes(c.id));
    const tier = classifyEducationLevel(lr.grade, primaryCohort?.learningLevel);
    levelCounts[tier] = (levelCounts[tier] || 0) + 1;
  });

  const bandColors: Record<string, { badge: string; bar: string; border: string; bg: string }> = {
    playgroup: {
      badge: 'bg-pink-100 text-pink-800',
      bar: '#db2777',
      border: 'border-pink-200 hover:border-pink-400',
      bg: 'bg-pink-50/50',
    },
    lower_primary: {
      badge: 'bg-amber-100 text-amber-900',
      bar: '#d97706',
      border: 'border-amber-200 hover:border-amber-400',
      bg: 'bg-amber-50/50',
    },
    upper_primary: {
      badge: 'bg-emerald-100 text-emerald-900',
      bar: '#059669',
      border: 'border-emerald-200 hover:border-emerald-400',
      bg: 'bg-emerald-50/50',
    },
    junior_school: {
      badge: 'bg-blue-100 text-blue-900',
      bar: '#2563eb',
      border: 'border-blue-200 hover:border-blue-400',
      bg: 'bg-blue-50/50',
    },
    senior_school: {
      badge: 'bg-indigo-100 text-indigo-900',
      bar: '#4f46e5',
      border: 'border-indigo-200 hover:border-indigo-400',
      bg: 'bg-indigo-50/50',
    },
  };

  const levelChartData = EDUCATION_LEVEL_BANDS.map((band) => ({
    key: band.key,
    name: band.label,
    shortRange: band.shortRange,
    count: levelCounts[band.key] || 0,
    color: bandColors[band.key].bar,
  }));

  const schoolClusters = useMemo(() => groupDuplicateSchools(learners), [learners]);

  const schoolsBreakdown = useMemo(
    () =>
      schoolClusters.map((c) => ({
        id: c.id,
        name: c.canonicalName,
        count: c.totalCount,
        percentage: c.percentage,
        variantCount: c.variants.length,
        hasDuplicates: c.hasDuplicates,
        variants: c.variants,
      })),
    [schoolClusters]
  );

  const duplicateSchoolClusters = useMemo(
    () => schoolClusters.filter((c) => c.hasDuplicates),
    [schoolClusters]
  );

  const totalDuplicateVariantsToRemove = useMemo(
    () =>
      duplicateSchoolClusters.reduce(
        (sum, c) => sum + Math.max(c.variants.length - 1, c.learnersNeedingUpdate.length > 0 ? 1 : 0),
        0
      ),
    [duplicateSchoolClusters]
  );

  const totalLearnersWithDuplicateSchool = useMemo(
    () => duplicateSchoolClusters.reduce((sum, c) => sum + c.learnersNeedingUpdate.length, 0),
    [duplicateSchoolClusters]
  );

  const distinctSchoolsCount = schoolsBreakdown.length;

  const [showMergeSchoolsModal, setShowMergeSchoolsModal] = useState(false);
  const [canonicalNameOverrides, setCanonicalNameOverrides] = useState<Record<string, string>>({});
  const [mergingSchools, setMergingSchools] = useState(false);
  const [mergeSchoolsError, setMergeSchoolsError] = useState<string | null>(null);
  const [mergeSchoolsSuccess, setMergeSchoolsSuccess] = useState<string | null>(null);

  const openMergeSchoolsModal = () => {
    const initial: Record<string, string> = {};
    duplicateSchoolClusters.forEach((c) => {
      initial[c.id] = c.canonicalName;
    });
    setCanonicalNameOverrides(initial);
    setMergeSchoolsError(null);
    setMergeSchoolsSuccess(null);
    setShowMergeSchoolsModal(true);
  };

  const handleConfirmMergeSchools = async () => {
    setMergingSchools(true);
    setMergeSchoolsError(null);
    try {
      const updates: Array<{ learnerId: string; newSchoolName: string }> = [];
      const summaries: string[] = [];

      for (const cluster of duplicateSchoolClusters) {
        const chosenRaw = canonicalNameOverrides[cluster.id] ?? cluster.canonicalName;
        const chosen = formatCleanSchoolName(chosenRaw);
        const changedVariants: string[] = [];

        for (const v of cluster.variants) {
          if (v.rawName !== chosen) {
            changedVariants.push(`"${v.rawName}"`);
            for (const lid of v.learnerIds) {
              updates.push({ learnerId: lid, newSchoolName: chosen });
            }
          }
        }
        if (changedVariants.length > 0) {
          summaries.push(`${changedVariants.join(', ')} → "${chosen}"`);
        }
      }

      if (updates.length === 0) {
        setShowMergeSchoolsModal(false);
        return;
      }

      const res = await mergeDuplicateSchoolsInFirestore({
        updates,
        mergedGroupSummaries: summaries,
        teacherId: currentTeacherId,
        teacherName: currentTeacherName,
        teacherRole: currentTeacherRole,
      });

      setMergeSchoolsSuccess(
        `Updated ${res.updatedCount} learner record${res.updatedCount === 1 ? '' : 's'} across ${summaries.length} school group${summaries.length === 1 ? '' : 's'}.`
      );
      if (onRefresh) {
        await onRefresh();
      }
      setShowMergeSchoolsModal(false);
    } catch (err: any) {
      setMergeSchoolsError(err?.message || 'Failed to merge duplicate schools in Firestore.');
    } finally {
      setMergingSchools(false);
    }
  };

  const [topUnderstandingFilter, setTopUnderstandingFilter] = useState<'top' | 'excellent' | 'good'>('top');
  const [showAllTopTen, setShowAllTopTen] = useState(false);
  const [showTotalLearnersModal, setShowTotalLearnersModal] = useState(false);
  const [verifyingId, setVerifyingId] = useState<string | null>(null);
  const [verifyError, setVerifyError] = useState<string | null>(null);

  const unassignedLearnersCount = useMemo(
    () => learners.filter((l) => !cohorts.some((c) => isLearnerInCohort(l, c))).length,
    [learners, cohorts]
  );

  // Cohort Comparative Attendance Analytics (April Holiday vs August Holiday & all cohorts)
  const cohortSummaries = useMemo(
    () => computeCohortAttendanceStats(cohorts, learners, registers),
    [cohorts, learners, registers]
  );

  const defaultPair = useMemo(
    () => pickDefaultComparisonPair(cohortSummaries),
    [cohortSummaries]
  );

  const [baselineCohortId, setBaselineCohortId] = useState<string>('');
  const [comparisonCohortId, setComparisonCohortId] = useState<string>('');

  useEffect(() => {
    if (cohortSummaries.length === 0) {
      setBaselineCohortId('');
      setComparisonCohortId('');
      return;
    }
    const validIds = new Set(cohortSummaries.map((s) => s.cohort.id));
    setBaselineCohortId((prev) => (prev && validIds.has(prev) ? prev : defaultPair.baselineId));
    setComparisonCohortId((prev) => (prev && validIds.has(prev) ? prev : defaultPair.comparisonId));
  }, [cohortSummaries, defaultPair]);

  const activeBaselineSummary = useMemo(
    () => cohortSummaries.find((s) => s.cohort.id === baselineCohortId) || cohortSummaries[0] || null,
    [cohortSummaries, baselineCohortId]
  );

  const activeComparisonSummary = useMemo(
    () =>
      cohortSummaries.find((s) => s.cohort.id === comparisonCohortId) ||
      (cohortSummaries.length > 1 ? cohortSummaries[cohortSummaries.length - 1] : null),
    [cohortSummaries, comparisonCohortId]
  );

  const cohortComparison = useMemo(() => {
    if (!activeBaselineSummary || !activeComparisonSummary) return null;
    if (activeBaselineSummary.cohort.id === activeComparisonSummary.cohort.id) return null;
    return computeCohortComparison(activeBaselineSummary, activeComparisonSummary);
  }, [activeBaselineSummary, activeComparisonSummary]);

  const hasAprilAndAugust = useMemo(() => {
    const hasApril = cohortSummaries.some((s) => matchesHolidayKeyword(s.cohort, 'april'));
    const hasAugust = cohortSummaries.some((s) => matchesHolidayKeyword(s.cohort, 'august'));
    return hasApril && hasAugust;
  }, [cohortSummaries]);

  const cohortComparisonChartData = useMemo(
    () =>
      cohortSummaries.map((s) => ({
        name: s.cohort.name.length > 22 ? `${s.cohort.name.slice(0, 20)}…` : s.cohort.name,
        fullName: s.cohort.name,
        code: s.cohort.code,
        attended: s.attendedLearnersCount,
        registered: s.enrolledCount,
      })),
    [cohortSummaries]
  );

  const handleVerifyClick = async (regId: string) => {
    setVerifyError(null);
    setVerifyingId(regId);
    try {
      await onVerifyRegister(regId);
    } catch (err: any) {
      setVerifyError(err?.message || 'Unable to verify student register. Please try again.');
    } finally {
      setVerifyingId(null);
    }
  };

  const topPerformingStudents = useMemo(() => {
    const learnerById = new Map<string, Learner>();
    learners.forEach((l) => learnerById.set(l.id, l));

    const classById = new Map<string, CohortClass>();
    cohortClasses.forEach((c) => classById.set(c.id, c));

    const cohortById = new Map<string, Cohort>();
    cohorts.forEach((c) => cohortById.set(c.id, c));

    const scoreMap: Record<UnderstandingLevel, number> = {
      excellent: 100,
      good: 75,
      fair: 50,
      needs_support: 25,
    };

    interface LearnerAgg {
      learnerDocId: string;
      fullName: string;
      digitalId: string;
      className: string;
      cohortLabel: string;
      totalRated: number;
      excellentCount: number;
      goodCount: number;
      fairCount: number;
      needsSupportCount: number;
      totalScore: number;
      latestDate: string;
      latestLevel: UnderstandingLevel;
      latestTopic: string;
    }

    const aggMap = new Map<string, LearnerAgg>();

    registers.forEach((r) => {
      if (!r.understandingLevel || r.didStudy === false) return;
      const lvl = r.understandingLevel;
      const learner = learnerById.get(r.learnerDocId);
      const cls =
        (r.classId && classById.get(r.classId)) ||
        (learner?.classId && classById.get(learner.classId)) ||
        undefined;
      const coh =
        cohortById.get(r.cohortId) ||
        (learner?.assignedCohortIds?.[0] ? cohortById.get(learner.assignedCohortIds[0]) : undefined);

      const cur = aggMap.get(r.learnerDocId) || {
        learnerDocId: r.learnerDocId,
        fullName: learner?.fullName || r.learnerName,
        digitalId: learner?.digitalId || learner?.learnerId || r.learnerId,
        className: cls?.name || r.className || learner?.className || learner?.grade || 'Enrolled Learner',
        cohortLabel: coh?.name || r.cohortCode || '',
        totalRated: 0,
        excellentCount: 0,
        goodCount: 0,
        fairCount: 0,
        needsSupportCount: 0,
        totalScore: 0,
        latestDate: r.date,
        latestLevel: lvl,
        latestTopic: formatRegisterTopicsDisplay(r) !== '—' ? formatRegisterTopicsDisplay(r) : '',
      };

      cur.totalRated += 1;
      if (lvl === 'excellent') cur.excellentCount += 1;
      else if (lvl === 'good') cur.goodCount += 1;
      else if (lvl === 'fair') cur.fairCount += 1;
      else if (lvl === 'needs_support') cur.needsSupportCount += 1;
      cur.totalScore += scoreMap[lvl];

      if (r.date >= cur.latestDate) {
        cur.latestDate = r.date;
        cur.latestLevel = lvl;
        const formattedTopic = formatRegisterTopicsDisplay(r);
        if (formattedTopic !== '—') cur.latestTopic = formattedTopic;
      }

      aggMap.set(r.learnerDocId, cur);
    });

    const ranked = Array.from(aggMap.values())
      .map((item) => {
        const understandingIndex = Math.round(item.totalScore / item.totalRated);
        const dominantLevel: UnderstandingLevel =
          understandingIndex >= 88
            ? 'excellent'
            : understandingIndex >= 65
            ? 'good'
            : understandingIndex >= 40
            ? 'fair'
            : 'needs_support';
        return {
          ...item,
          understandingIndex,
          dominantLevel,
        };
      })
      .filter((item) => {
        if (topUnderstandingFilter === 'excellent') {
          return item.excellentCount > 0 && item.understandingIndex >= 75;
        }
        if (topUnderstandingFilter === 'good') {
          return item.goodCount > 0 || item.dominantLevel === 'good';
        }
        return item.dominantLevel === 'excellent' || item.dominantLevel === 'good' || item.understandingIndex >= 50;
      })
      .sort((a, b) => {
        if (b.understandingIndex !== a.understandingIndex) {
          return b.understandingIndex - a.understandingIndex;
        }
        if (b.excellentCount !== a.excellentCount) {
          return b.excellentCount - a.excellentCount;
        }
        if (b.totalRated !== a.totalRated) {
          return b.totalRated - a.totalRated;
        }
        if (b.goodCount !== a.goodCount) {
          return b.goodCount - a.goodCount;
        }
        return a.fullName.localeCompare(b.fullName);
      });

    return ranked;
  }, [learners, cohortClasses, cohorts, registers, topUnderstandingFilter]);

  return (
    <div className="space-y-5 sm:space-y-6">
      {/* Top Welcome & Quick Actions */}
      <div className="bg-white rounded-2xl p-4 sm:p-6 border border-slate-200 shadow-xs flex flex-col xl:flex-row xl:items-center justify-between gap-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="px-2.5 py-0.5 text-xs font-bold rounded-full bg-emerald-100 text-emerald-800 border border-emerald-200">
              Teacher & Administrator Overview
            </span>
            <span className="text-sm text-slate-500 font-medium">Sangurur Comprehensive School</span>
          </div>
          <h1 className="text-xl sm:text-2xl font-black text-slate-900 tracking-tight mt-1">
            Academic & Register Operations
          </h1>
          <p className="text-sm text-slate-500">
            Current Local Date: <strong className="text-slate-800 tabular-nums-sdlr">{nairobiToday}</strong> (Africa/Nairobi EAT)
          </p>
        </div>

        {/* Quick action buttons */}
        <div className="grid grid-cols-1 xs:grid-cols-2 sm:flex sm:flex-wrap items-stretch sm:items-center gap-2.5 shrink-0">
          <button
            onClick={() => onNavigate('cohorts')}
            className="min-h-[44px] px-3.5 py-2 bg-emerald-700 hover:bg-emerald-800 text-white rounded-xl text-sm font-bold transition inline-flex items-center justify-center space-x-1.5 shadow-xs cursor-pointer"
          >
            <PlusCircle className="w-4 h-4 shrink-0" />
            <span>New Cohort</span>
          </button>

          <button
            onClick={() => onNavigate('learners')}
            className="min-h-[44px] px-3.5 py-2 bg-blue-700 hover:bg-blue-800 text-white rounded-xl text-sm font-bold transition inline-flex items-center justify-center space-x-1.5 shadow-xs cursor-pointer"
          >
            <Users className="w-4 h-4 shrink-0" />
            <span>Register Learners</span>
          </button>

          <button
            onClick={() => onNavigate('attendance')}
            className="min-h-[44px] px-3.5 py-2 bg-slate-900 hover:bg-slate-800 text-white rounded-xl text-sm font-bold transition inline-flex items-center justify-center space-x-1.5 shadow-xs cursor-pointer"
          >
            <ClipboardList className="w-4 h-4 shrink-0" />
            <span>Attendance Register</span>
          </button>

          <button
            onClick={() => onNavigate('reports')}
            className="min-h-[44px] px-3.5 py-2 bg-white hover:bg-slate-50 border border-slate-300 text-slate-700 rounded-xl text-sm font-bold transition inline-flex items-center justify-center space-x-1.5 shadow-xs cursor-pointer"
          >
            <FileSpreadsheet className="w-4 h-4 shrink-0" />
            <span>Reports Dossier</span>
          </button>

          <button
            type="button"
            onClick={() => {
              const cohortMeta: Cohort = {
                id: 'all',
                name: 'All School Cohorts',
                code: 'SCS-ALL',
                programme: 'All Institutional Programmes',
                description: 'Student Bootcamp Questionnaire Reactions',
                learningLevel: 'All Grades',
                startDate: '',
                endDate: '',
                teacherId: currentTeacherId,
                teacherName: currentTeacherName,
                status: 'active',
                createdAt: '',
              };
              generateStudentReactionsPDF(studentReactions, cohortMeta);
            }}
            className="min-h-[44px] px-3.5 py-2 bg-teal-700 hover:bg-teal-800 text-white rounded-xl text-sm font-bold transition inline-flex items-center justify-center space-x-1.5 shadow-xs cursor-pointer"
          >
            <Download className="w-4 h-4 shrink-0" />
            <span>Download Student Reactions ({studentReactions.length})</span>
          </button>
        </div>
      </div>

      {/* Primary KPI Cards */}
      <div className="grid grid-cols-1 xs:grid-cols-2 sm:grid-cols-3 xl:grid-cols-6 items-start gap-3">
        <div
          onClick={() => onNavigate('cohorts')}
          className="bg-white p-3.5 rounded-2xl border border-slate-200 shadow-xs hover:border-emerald-300 transition cursor-pointer min-w-0 space-y-1"
        >
          <div className="flex items-center justify-between text-slate-600 gap-1">
            <span className="text-xs font-bold uppercase tracking-wider truncate">Total Cohorts</span>
            <Users className="w-4 h-4 text-emerald-600 shrink-0" />
          </div>
          <p className="text-2xl font-black text-slate-900 tabular-nums-sdlr leading-tight">{totalCohorts}</p>
          <p className="text-xs text-emerald-800 font-semibold truncate">
            {cohortClasses.length > 0 || cohortLevels.length > 0
              ? `${activeCohorts} Active • ${cohortLevels.length} Lvl • ${cohortClasses.length} Cls`
              : `${activeCohorts} Active Cohorts`}
          </p>
        </div>

        <div className="bg-white p-3.5 rounded-2xl border border-slate-200 shadow-xs hover:border-blue-400 transition min-w-0 space-y-1.5 text-left">
          <button
            type="button"
            onClick={() => setShowTotalLearnersModal(true)}
            className="w-full text-left cursor-pointer group space-y-1"
          >
            <div className="flex items-center justify-between text-slate-600 gap-1">
              <span className="text-xs font-bold uppercase tracking-wider truncate group-hover:text-blue-700 transition">
                Total Learners
              </span>
              <GraduationCap className="w-4 h-4 text-blue-600 shrink-0" />
            </div>
            <div className="flex items-baseline justify-between gap-2">
              <p className="text-2xl font-black text-slate-900 tabular-nums-sdlr leading-tight">{totalLearners}</p>
              <span className="text-xs font-bold text-blue-700 inline-flex items-center gap-0.5 shrink-0">
                <span>Breakdown</span>
                <ArrowUpRight className="w-3.5 h-3.5" />
              </span>
            </div>
          </button>

          <div className="flex flex-wrap items-center gap-1.5 text-xs font-bold tabular-nums-sdlr">
            <span className="px-2 py-0.5 rounded-md bg-sky-50 border border-sky-200 text-sky-900">
              Male: {genderStats.male}
            </span>
            <span className="px-2 py-0.5 rounded-md bg-pink-50 border border-pink-200 text-pink-900">
              Female: {genderStats.female}
            </span>
          </div>

          {cohortSummaries.length > 0 && (
            <div className="pt-1.5 border-t border-slate-100 flex flex-wrap gap-1">
              {cohortSummaries.slice(0, 3).map((s) => {
                const shortName = (s.cohort.name || s.cohort.code)
                  .replace(/\s*bootcamp$/i, '')
                  .trim();
                return (
                  <button
                    key={s.cohort.id}
                    type="button"
                    onClick={() => {
                      if (onOpenCohortRegistry) onOpenCohortRegistry(s.cohort.id);
                      else onNavigate('learners');
                    }}
                    title={`${s.cohort.name}: ${s.enrolledCount} learners`}
                    className="px-2 py-0.5 rounded-md bg-blue-50 hover:bg-blue-100 text-blue-900 text-xs font-semibold inline-flex items-center gap-1 max-w-full transition cursor-pointer"
                  >
                    <span className="truncate max-w-[96px]">{shortName}</span>
                    <span className="font-black text-blue-800 tabular-nums-sdlr">{s.enrolledCount}</span>
                  </button>
                );
              })}
              {unassignedLearnersCount > 0 && (
                <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 text-xs font-semibold inline-flex items-center gap-1 tabular-nums-sdlr">
                  <span>Unassigned</span>
                  <span className="font-black">{unassignedLearnersCount}</span>
                </span>
              )}
              {cohortSummaries.length > 3 && (
                <button
                  type="button"
                  onClick={() => setShowTotalLearnersModal(true)}
                  className="px-2 py-0.5 rounded-md bg-slate-100 hover:bg-slate-200 text-blue-700 text-xs font-bold cursor-pointer"
                >
                  +{cohortSummaries.length - 3} more
                </button>
              )}
            </div>
          )}
        </div>

        <div
          onClick={() => {
            if (onSelectSchoolFilter) onSelectSchoolFilter('all');
            else onNavigate('learners');
          }}
          className="bg-white p-3.5 rounded-2xl border border-teal-200 shadow-xs hover:border-teal-400 transition cursor-pointer min-w-0 space-y-1"
        >
          <div className="flex items-center justify-between text-teal-800 gap-1">
            <span className="text-xs font-bold uppercase tracking-wider truncate">Schools</span>
            <School className="w-4 h-4 text-teal-600 shrink-0" />
          </div>
          <p className="text-2xl font-black text-slate-900 tabular-nums-sdlr leading-tight">{distinctSchoolsCount}</p>
          <p className="text-xs text-teal-800 font-semibold truncate">
            {distinctSchoolsCount === 1 ? 'Participating School' : 'Schools Represented'}
          </p>
        </div>

        <div
          onClick={() => {
            if (currentTodayCohort && onOpenCohortRegister) {
              onOpenCohortRegister(currentTodayCohort.id);
            } else {
              onNavigate('attendance');
            }
          }}
          className="bg-white p-3.5 rounded-2xl border border-slate-200 shadow-xs hover:border-emerald-300 transition cursor-pointer min-w-0 space-y-1"
          title={
            currentTodayCohort
              ? `Present/Late today in ${currentTodayCohort.name} (${currentCohortTotalLearners} enrolled)`
              : "Today's attendance"
          }
        >
          <div className="flex items-center justify-between text-slate-600 gap-1">
            <span className="text-xs font-bold uppercase tracking-wider truncate">Today's Attendance</span>
            <UserCheck className="w-4 h-4 text-emerald-600 shrink-0" />
          </div>
          <div className="flex items-baseline space-x-1.5 tabular-nums-sdlr">
            <p className="text-2xl font-black text-emerald-700 leading-tight">{uniquePresentOrLateLearners}</p>
            <span className="text-sm font-semibold text-slate-600">/ {currentCohortTotalLearners}</span>
          </div>
          <p className="text-xs text-emerald-800 font-semibold truncate">
            {currentTodayCohort
              ? `${currentTodayCohort.code} • ${todayAttendancePct}% present`
              : 'Unique checked in'}
          </p>
        </div>

        <div
          onClick={() => onNavigate('understanding')}
          className="bg-white p-3.5 rounded-2xl border border-rose-200 shadow-xs hover:border-rose-400 transition cursor-pointer ring-1 ring-rose-100 min-w-0 space-y-1"
        >
          <div className="flex items-center justify-between text-rose-500 gap-1">
            <span className="text-xs font-bold uppercase tracking-wider truncate">Require Support</span>
            <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
          </div>
          <p className="text-2xl font-black text-rose-700 tabular-nums-sdlr leading-tight">{learnersRequiringSupport.length}</p>
          <p className="text-xs text-rose-600 font-semibold truncate">Intervention Alert</p>
        </div>

        <div
          onClick={() => onNavigate('attendance')}
          className="bg-white p-3.5 rounded-2xl border border-amber-200 shadow-xs hover:border-amber-400 transition cursor-pointer min-w-0 space-y-1"
        >
          <div className="flex items-center justify-between text-amber-600 gap-1">
            <span className="text-xs font-bold uppercase tracking-wider truncate">Pending Reviews</span>
            <ClipboardList className="w-4 h-4 text-amber-600 shrink-0" />
          </div>
          <p className="text-2xl font-black text-amber-700 tabular-nums-sdlr leading-tight">{pendingReviews.length}</p>
          <p className="text-xs text-amber-800 font-semibold truncate">Requires Verification</p>
        </div>
      </div>

      {/* Explicit Daily Attendance Status Strip: Current Cohort Present / Late / Absent / Excused */}
      <div className="space-y-2">
        {currentTodayCohort && (() => {
          const cohortWin = getCohortTrainingWindow(currentTodayCohort, nairobiToday);
          return (
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 px-1">
            <div className="flex flex-wrap items-center gap-2 text-xs font-bold text-slate-600">
              <span className="uppercase tracking-wider">Today's Register ({nairobiToday}):</span>
              <span className="px-2 py-0.5 rounded-md bg-emerald-100 text-emerald-900 font-extrabold">
                Current Cohort: {currentTodayCohort.name} ({currentCohortTotalLearners} enrolled)
              </span>
              {cohortWin.hasEnded && (
                <span className="px-2 py-0.5 rounded-md bg-amber-100 text-amber-900 font-bold">
                  Training Ended {cohortWin.endDate} — No Today Register
                </span>
              )}
            </div>
            {orderedCohorts.length > 1 && (
              <div className="flex items-center gap-2 self-start sm:self-auto">
                <label className="text-xs font-bold text-slate-500 whitespace-nowrap">
                  Cohort Scope:
                </label>
                <select
                  value={currentTodayCohort.id}
                  onChange={(e) => setSelectedTodayCohortId(e.target.value)}
                  className="px-2.5 py-1 bg-white border border-slate-300 rounded-lg text-xs font-bold text-slate-800 outline-none focus:ring-2 focus:ring-emerald-600"
                >
                  {orderedCohorts.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} ({c.code})
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>
          );
        })()}

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <div className="bg-emerald-50/70 border border-emerald-200 rounded-xl px-3.5 py-2.5 flex items-center justify-between gap-2">
            <div className="min-w-0">
              <span className="text-xs font-bold uppercase text-emerald-800 block truncate">Present Today</span>
              <span className="text-xl font-black text-emerald-950 tabular-nums-sdlr">{presentCount}</span>
            </div>
            <UserCheck className="w-5 h-5 text-emerald-600 shrink-0" />
          </div>
          <div className="bg-amber-50/70 border border-amber-200 rounded-xl px-3.5 py-2.5 flex items-center justify-between gap-2">
            <div className="min-w-0">
              <span className="text-xs font-bold uppercase text-amber-800 block truncate">Late Today</span>
              <span className="text-xl font-black text-amber-950 tabular-nums-sdlr">{lateCount}</span>
            </div>
            <Clock className="w-5 h-5 text-amber-600 shrink-0" />
          </div>
          <div className="bg-rose-50/70 border border-rose-200 rounded-xl px-3.5 py-2.5 flex items-center justify-between gap-2">
            <div className="min-w-0">
              <span className="text-xs font-bold uppercase text-rose-800 block truncate">Absent Today</span>
              <span className="text-xl font-black text-rose-950 tabular-nums-sdlr">{absentCount}</span>
            </div>
            <UserX className="w-5 h-5 text-rose-600 shrink-0" />
          </div>
          <div className="bg-indigo-50/70 border border-indigo-200 rounded-xl px-3.5 py-2.5 flex items-center justify-between gap-2">
            <div className="min-w-0">
              <span className="text-xs font-bold uppercase text-indigo-800 block truncate">Excused Today</span>
              <span className="text-xl font-black text-indigo-950 tabular-nums-sdlr">{excusedCount}</span>
            </div>
            <ShieldAlert className="w-5 h-5 text-indigo-600 shrink-0" />
          </div>
        </div>
      </div>

      {/* Learner Gender Enrollment Summary: Male vs. Female */}
      <div className="bg-white rounded-2xl p-4 border border-slate-200 shadow-xs space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="flex items-center space-x-2">
              <Users className="w-5 h-5 text-blue-700 shrink-0" />
              <h3 className="font-extrabold text-base text-slate-900">
                Learner Gender Enrollment (Male &amp; Female)
              </h3>
            </div>
            <p className="text-sm text-slate-500 mt-0.5">
              Total registered learners by gender ({genderStats.total} total) — click Male or Female to view those learners.
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('reports')}
            className="min-h-[38px] px-3 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold inline-flex items-center space-x-1.5 self-start sm:self-auto shrink-0 cursor-pointer"
          >
            <FileSpreadsheet className="w-3.5 h-3.5 text-amber-300 shrink-0" />
            <span>Weekly Summary Reports</span>
          </button>
        </div>

        <div className={`grid grid-cols-1 ${genderStats.otherOrUnspecified > 0 ? 'sm:grid-cols-3' : 'sm:grid-cols-2'} gap-3 tabular-nums-sdlr`}>
          <button
            type="button"
            onClick={() => {
              if (onSelectGenderFilter) onSelectGenderFilter('male');
              else onNavigate('learners');
            }}
            className="text-left p-3.5 rounded-xl border border-sky-200 hover:border-sky-400 bg-sky-50/60 hover:bg-sky-50 transition cursor-pointer space-y-2"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-extrabold uppercase tracking-wider text-sky-900">
                Male Learners
              </span>
              <span className="px-2 py-0.5 rounded-md bg-sky-100 text-sky-900 text-xs font-extrabold">
                {genderStats.malePct}% of total
              </span>
            </div>
            <div className="flex items-baseline justify-between gap-2">
              <span className="text-2xl sm:text-3xl font-black text-sky-950">{genderStats.male}</span>
              <span className="text-xs font-bold text-sky-700 inline-flex items-center space-x-1">
                <span>View Male Learners</span>
                <ArrowUpRight className="w-3.5 h-3.5" />
              </span>
            </div>
            <svg
              viewBox="0 0 100 6"
              preserveAspectRatio="none"
              className="h-1.5 w-full rounded-full bg-sky-100 block overflow-hidden"
              aria-label={`Male learners: ${genderStats.malePct}%`}
            >
              <rect x="0" y="0" width={genderStats.malePct} height="6" rx="3" className="fill-sky-600" />
            </svg>
          </button>

          <button
            type="button"
            onClick={() => {
              if (onSelectGenderFilter) onSelectGenderFilter('female');
              else onNavigate('learners');
            }}
            className="text-left p-3.5 rounded-xl border border-pink-200 hover:border-pink-400 bg-pink-50/60 hover:bg-pink-50 transition cursor-pointer space-y-2"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-extrabold uppercase tracking-wider text-pink-900">
                Female Learners
              </span>
              <span className="px-2 py-0.5 rounded-md bg-pink-100 text-pink-900 text-xs font-extrabold">
                {genderStats.femalePct}% of total
              </span>
            </div>
            <div className="flex items-baseline justify-between gap-2">
              <span className="text-2xl sm:text-3xl font-black text-pink-950">{genderStats.female}</span>
              <span className="text-xs font-bold text-pink-700 inline-flex items-center space-x-1">
                <span>View Female Learners</span>
                <ArrowUpRight className="w-3.5 h-3.5" />
              </span>
            </div>
            <svg
              viewBox="0 0 100 6"
              preserveAspectRatio="none"
              className="h-1.5 w-full rounded-full bg-pink-100 block overflow-hidden"
              aria-label={`Female learners: ${genderStats.femalePct}%`}
            >
              <rect x="0" y="0" width={genderStats.femalePct} height="6" rx="3" className="fill-pink-600" />
            </svg>
          </button>

          {genderStats.otherOrUnspecified > 0 && (
            <button
              type="button"
              onClick={() => {
                if (onSelectGenderFilter) onSelectGenderFilter('other');
                else onNavigate('learners');
              }}
              className="text-left p-3.5 rounded-xl border border-slate-200 hover:border-slate-400 bg-slate-50 hover:bg-slate-100/70 transition cursor-pointer space-y-2"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-extrabold uppercase tracking-wider text-slate-700">
                  Other / Unspecified
                </span>
                <span className="px-2 py-0.5 rounded-md bg-slate-200 text-slate-800 text-xs font-extrabold">
                  {genderStats.otherOrUnspecifiedPct}% of total
                </span>
              </div>
              <div className="flex items-baseline justify-between gap-2">
                <span className="text-2xl sm:text-3xl font-black text-slate-900">
                  {genderStats.otherOrUnspecified}
                </span>
                <span className="text-xs font-bold text-slate-600 inline-flex items-center space-x-1">
                  <span>View Records</span>
                  <ArrowUpRight className="w-3.5 h-3.5" />
                </span>
              </div>
              <svg
                viewBox="0 0 100 6"
                preserveAspectRatio="none"
                className="h-1.5 w-full rounded-full bg-slate-200 block overflow-hidden"
                aria-label={`Other or unspecified gender: ${genderStats.otherOrUnspecifiedPct}%`}
              >
                <rect
                  x="0"
                  y="0"
                  width={genderStats.otherOrUnspecifiedPct}
                  height="6"
                  rx="3"
                  className="fill-slate-500"
                />
              </svg>
            </button>
          )}
        </div>
      </div>

      {/* Cohort Comparative Attendance Analysis (e.g. April Holiday vs. August Holiday) */}
      <div className="bg-white rounded-2xl p-4 sm:p-5 border border-slate-200 shadow-xs space-y-5">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <BarChart3 className="w-5 h-5 text-emerald-700 shrink-0" />
              <h3 className="font-extrabold text-base text-slate-900">
                Cohort Comparative Attendance Analysis
              </h3>
              {hasAprilAndAugust && (
                <span className="px-2.5 py-0.5 rounded-md bg-emerald-100 text-emerald-900 text-xs font-bold">
                  April vs. August Holiday Tracked
                </span>
              )}
            </div>
            <p className="text-sm text-slate-500 mt-0.5">
              Compare how many learners attended across holiday cohorts (such as April Holiday vs. August Holiday) and monitor enrollment growth.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {hasAprilAndAugust &&
              (baselineCohortId !== defaultPair.baselineId ||
                comparisonCohortId !== defaultPair.comparisonId) && (
                <button
                  type="button"
                  onClick={() => {
                    setBaselineCohortId(defaultPair.baselineId);
                    setComparisonCohortId(defaultPair.comparisonId);
                  }}
                  className="min-h-[40px] px-3 py-1.5 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 text-emerald-800 rounded-xl text-xs font-bold transition cursor-pointer"
                >
                  Compare April vs. August
                </button>
              )}
            <button
              type="button"
              onClick={() => onNavigate('cohorts')}
              className="min-h-[40px] text-sm font-bold text-emerald-700 hover:text-emerald-800 inline-flex items-center space-x-1 cursor-pointer"
            >
              <span>Manage Cohorts</span>
              <ArrowUpRight className="w-4 h-4" />
            </button>
          </div>
        </div>

        {cohortSummaries.length === 0 ? (
          <div className="p-6 text-center bg-slate-50 rounded-xl border border-slate-200 space-y-2">
            <CalendarRange className="w-8 h-8 text-slate-300 mx-auto" />
            <p className="text-sm font-bold text-slate-800">No cohorts created yet</p>
            <p className="text-xs text-slate-500 max-w-md mx-auto">
              Create holiday cohorts such as April Holiday Bootcamp and August Holiday Bootcamp to maintain separate student registries, attendance registers, and comparative analytics.
            </p>
            <button
              type="button"
              onClick={() => onNavigate('cohorts')}
              className="min-h-[44px] px-4 py-2 bg-emerald-700 hover:bg-emerald-800 text-white rounded-xl text-sm font-bold inline-flex items-center space-x-1.5 transition cursor-pointer"
            >
              <PlusCircle className="w-4 h-4" />
              <span>Set Up Holiday Cohorts</span>
            </button>
          </div>
        ) : (
          <>
            {cohortSummaries.length < 2 ? (
              <div className="p-4 bg-amber-50/80 border border-amber-200 rounded-xl flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="text-sm text-amber-950 space-y-0.5">
                  <p className="font-extrabold">
                    Add a second cohort (e.g. April Holiday or August Holiday) to compare attendance growth
                  </p>
                  <p className="text-xs text-amber-800">
                    Currently tracking <strong>{cohortSummaries[0].cohort.name}</strong> ({cohortSummaries[0].attendedLearnersCount} attended of {cohortSummaries[0].enrolledCount} registered).
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onNavigate('cohorts')}
                  className="min-h-[44px] px-4 py-2 bg-amber-700 hover:bg-amber-800 text-white rounded-xl text-xs font-bold shrink-0 inline-flex items-center justify-center space-x-1.5 transition cursor-pointer"
                >
                  <PlusCircle className="w-4 h-4" />
                  <span>Create Holiday Cohort</span>
                </button>
              </div>
            ) : (
              <div className="space-y-4">
                {/* Cohort Pair Selector */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 bg-slate-50/80 p-3.5 rounded-xl border border-slate-200">
                  <div>
                    <label className="block text-xs font-bold text-slate-600 uppercase tracking-wider mb-1">
                      Cohort A (Baseline Session)
                    </label>
                    <select
                      value={baselineCohortId}
                      onChange={(e) => setBaselineCohortId(e.target.value)}
                      className="w-full min-h-[44px] px-3 py-2 bg-white border border-slate-300 rounded-xl text-sm font-bold text-slate-800 outline-none focus:ring-2 focus:ring-emerald-600"
                    >
                      {cohortSummaries.map((s) => (
                        <option key={s.cohort.id} value={s.cohort.id}>
                          {s.cohort.name} ({s.cohort.code}) — {s.attendedLearnersCount} Attended
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-slate-600 uppercase tracking-wider mb-1">
                      Cohort B (Comparison Session)
                    </label>
                    <select
                      value={comparisonCohortId}
                      onChange={(e) => setComparisonCohortId(e.target.value)}
                      className="w-full min-h-[44px] px-3 py-2 bg-white border border-slate-300 rounded-xl text-sm font-bold text-slate-800 outline-none focus:ring-2 focus:ring-emerald-600"
                    >
                      {cohortSummaries.map((s) => (
                        <option key={s.cohort.id} value={s.cohort.id}>
                          {s.cohort.name} ({s.cohort.code}) — {s.attendedLearnersCount} Attended
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                {/* Growth / Change Verdict Banner */}
                {cohortComparison ? (
                  <div
                    className={`rounded-2xl p-4 sm:p-5 border flex flex-col lg:flex-row lg:items-center justify-between gap-4 ${
                      cohortComparison.trend === 'increased'
                        ? 'bg-emerald-50/70 border-emerald-200'
                        : cohortComparison.trend === 'decreased'
                        ? 'bg-rose-50/70 border-rose-200'
                        : 'bg-slate-50 border-slate-200'
                    }`}
                  >
                    <div className="flex items-start space-x-3.5 min-w-0">
                      <div
                        className={`w-11 h-11 rounded-xl flex items-center justify-center shrink-0 border ${
                          cohortComparison.trend === 'increased'
                            ? 'bg-emerald-100 border-emerald-300 text-emerald-800'
                            : cohortComparison.trend === 'decreased'
                            ? 'bg-rose-100 border-rose-300 text-rose-800'
                            : 'bg-slate-200 border-slate-300 text-slate-700'
                        }`}
                      >
                        {cohortComparison.trend === 'increased' ? (
                          <TrendingUp className="w-6 h-6" />
                        ) : cohortComparison.trend === 'decreased' ? (
                          <TrendingDown className="w-6 h-6" />
                        ) : (
                          <Minus className="w-6 h-6" />
                        )}
                      </div>

                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span
                            className={`px-2.5 py-0.5 rounded-md text-xs font-black uppercase tracking-wider ${
                              cohortComparison.trend === 'increased'
                                ? 'bg-emerald-700 text-white'
                                : cohortComparison.trend === 'decreased'
                                ? 'bg-rose-700 text-white'
                                : 'bg-slate-700 text-white'
                            }`}
                          >
                            {cohortComparison.trend === 'increased'
                              ? 'Attendance Increased'
                              : cohortComparison.trend === 'decreased'
                              ? 'Attendance Decreased'
                              : 'Attendance Unchanged'}
                          </span>
                          <span className="text-xs font-bold text-slate-600">
                            {cohortComparison.baseline.cohort.name} → {cohortComparison.comparison.cohort.name}
                          </span>
                        </div>

                        <p className="text-base sm:text-lg font-black text-slate-900 tabular-nums-sdlr">
                          {cohortComparison.trend === 'increased' ? (
                            <>
                              Attending learners increased by{' '}
                              <span className="text-emerald-800">
                                +{cohortComparison.attendedDelta}{' '}
                                {cohortComparison.attendedDelta === 1 ? 'learner' : 'learners'}
                              </span>
                              {cohortComparison.attendedPctChange !== null && (
                                <span className="text-emerald-700">
                                  {' '}
                                  (+{cohortComparison.attendedPctChange}%)
                                </span>
                              )}
                            </>
                          ) : cohortComparison.trend === 'decreased' ? (
                            <>
                              Attending learners decreased by{' '}
                              <span className="text-rose-800">
                                {Math.abs(cohortComparison.attendedDelta)}{' '}
                                {Math.abs(cohortComparison.attendedDelta) === 1 ? 'learner' : 'learners'}
                              </span>
                              {cohortComparison.attendedPctChange !== null && (
                                <span className="text-rose-700">
                                  {' '}
                                  ({cohortComparison.attendedPctChange}%)
                                </span>
                              )}
                            </>
                          ) : (
                            <>
                              Same number of attending learners ({cohortComparison.comparison.attendedLearnersCount}) in both cohorts
                            </>
                          )}
                        </p>
                      </div>
                    </div>

                    <div className="grid grid-cols-3 gap-2.5 shrink-0 tabular-nums-sdlr">
                      <div className="bg-white/90 px-3 py-2 rounded-xl border border-slate-200/80 text-center">
                        <span className="block text-xs font-bold text-slate-500">Registry Δ</span>
                        <span
                          className={`text-sm font-black ${
                            cohortComparison.enrolledDelta > 0
                              ? 'text-emerald-700'
                              : cohortComparison.enrolledDelta < 0
                              ? 'text-rose-700'
                              : 'text-slate-700'
                          }`}
                        >
                          {cohortComparison.enrolledDelta > 0 ? '+' : ''}
                          {cohortComparison.enrolledDelta}
                        </span>
                      </div>
                      <div className="bg-white/90 px-3 py-2 rounded-xl border border-slate-200/80 text-center">
                        <span className="block text-xs font-bold text-slate-500">Check-ins Δ</span>
                        <span
                          className={`text-sm font-black ${
                            cohortComparison.entriesDelta > 0
                              ? 'text-emerald-700'
                              : cohortComparison.entriesDelta < 0
                              ? 'text-rose-700'
                              : 'text-slate-700'
                          }`}
                        >
                          {cohortComparison.entriesDelta > 0 ? '+' : ''}
                          {cohortComparison.entriesDelta}
                        </span>
                      </div>
                      <div className="bg-white/90 px-3 py-2 rounded-xl border border-slate-200/80 text-center">
                        <span className="block text-xs font-bold text-slate-500">Rate Δ</span>
                        <span
                          className={`text-sm font-black ${
                            cohortComparison.rateDelta > 0
                              ? 'text-emerald-700'
                              : cohortComparison.rateDelta < 0
                              ? 'text-rose-700'
                              : 'text-slate-700'
                          }`}
                        >
                          {cohortComparison.rateDelta > 0 ? '+' : ''}
                          {cohortComparison.rateDelta}%
                        </span>
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-600">
                    Select two different cohorts above to calculate attendance growth between sessions.
                  </div>
                )}

                {/* Side-by-Side Comparison Cards (Cohort A vs Cohort B) */}
                {cohortComparison && (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {[
                      {
                        label: 'Baseline Cohort',
                        summary: cohortComparison.baseline,
                        accent: 'border-blue-200 bg-blue-50/40',
                        badge: 'bg-blue-100 text-blue-900',
                      },
                      {
                        label: 'Comparison Cohort',
                        summary: cohortComparison.comparison,
                        accent: 'border-emerald-200 bg-emerald-50/40',
                        badge: 'bg-emerald-100 text-emerald-900',
                      },
                    ].map(({ label, summary, accent, badge }) => (
                      <div
                        key={`${label}_${summary.cohort.id}`}
                        className={`rounded-2xl border p-4 space-y-3 ${accent}`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <span className={`px-2 py-0.5 rounded-md text-xs font-extrabold uppercase ${badge}`}>
                              {label} • {summary.cohort.code}
                            </span>
                            <h4 className="font-extrabold text-slate-900 text-base mt-1.5 truncate">
                              {summary.cohort.name}
                            </h4>
                            <p className="text-xs text-slate-500 tabular-nums-sdlr">
                              {summary.cohort.startDate && summary.cohort.endDate
                                ? `${summary.cohort.startDate} to ${summary.cohort.endDate}`
                                : 'Active Cohort Session'}
                              {summary.distinctDatesCount > 0
                                ? ` • ${summary.distinctDatesCount} register date${summary.distinctDatesCount === 1 ? '' : 's'} logged`
                                : ''}
                            </p>
                          </div>
                          <div className="text-right shrink-0 tabular-nums-sdlr">
                            <span className="text-xs font-bold text-slate-500 block">Attendance Rate</span>
                            <span className="text-lg font-black text-slate-900">{summary.attendanceRate}%</span>
                          </div>
                        </div>

                        <div className="grid grid-cols-3 gap-2 tabular-nums-sdlr">
                          <div className="bg-white rounded-xl p-2.5 border border-slate-200">
                            <span className="text-xs font-semibold text-slate-500 block">Attended</span>
                            <strong className="text-xl font-black text-emerald-700">
                              {summary.attendedLearnersCount}
                            </strong>
                          </div>
                          <div className="bg-white rounded-xl p-2.5 border border-slate-200">
                            <span className="text-xs font-semibold text-slate-500 block">Registry</span>
                            <strong className="text-xl font-black text-slate-900">
                              {summary.enrolledCount}
                            </strong>
                          </div>
                          <div className="bg-white rounded-xl p-2.5 border border-slate-200">
                            <span className="text-xs font-semibold text-slate-500 block">Check-ins</span>
                            <strong className="text-xl font-black text-blue-700">
                              {summary.presentOrLateEntriesCount}
                            </strong>
                          </div>
                        </div>

                        <div className="grid grid-cols-2 gap-2 pt-1">
                          <button
                            type="button"
                            onClick={() => {
                              if (onOpenCohortRegistry) onOpenCohortRegistry(summary.cohort.id);
                              else onNavigate('learners');
                            }}
                            className="min-h-[40px] px-3 py-2 bg-white hover:bg-slate-100 border border-slate-300 text-slate-800 rounded-xl text-xs font-bold transition inline-flex items-center justify-center space-x-1 cursor-pointer"
                          >
                            <Users className="w-3.5 h-3.5 text-blue-700 shrink-0" />
                            <span>Student Registry</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              if (onOpenCohortRegister) onOpenCohortRegister(summary.cohort.id);
                              else onNavigate('attendance');
                            }}
                            className="min-h-[40px] px-3 py-2 bg-slate-900 hover:bg-slate-800 text-white rounded-xl text-xs font-bold transition inline-flex items-center justify-center space-x-1 cursor-pointer"
                          >
                            <ClipboardList className="w-3.5 h-3.5 text-emerald-300 shrink-0" />
                            <span>Cohort Register</span>
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* Multi-Cohort Chart + Chronological Table */}
            <div className="grid grid-cols-1 xl:grid-cols-5 gap-4 pt-1">
              <div className="xl:col-span-2 bg-slate-50/70 rounded-xl border border-slate-200 p-3.5 space-y-2 min-w-0">
                <div className="flex items-center justify-between gap-2">
                  <h4 className="text-sm font-extrabold text-slate-800">
                    Registered vs. Attended by Cohort
                  </h4>
                  <span className="text-xs font-semibold text-slate-500 tabular-nums-sdlr">
                    {cohortSummaries.length} Cohort{cohortSummaries.length === 1 ? '' : 's'}
                  </span>
                </div>
                <div className="h-44 sm:h-48 w-full min-w-0">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={cohortComparisonChartData} margin={{ top: 8, right: 8, left: -14, bottom: 8 }}>
                      <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e2e8f0" />
                      <XAxis
                        dataKey="code"
                        tick={{ fontSize: 10 }}
                        interval={0}
                        tickFormatter={(val) =>
                          String(val).length > 10 ? `${String(val).slice(0, 9)}…` : String(val)
                        }
                      />
                      <YAxis allowDecimals={false} tick={{ fontSize: 11 }} width={34} />
                      <Tooltip
                        formatter={(val: any, name: any) => [
                          `${val} Learners`,
                          name === 'attended' ? 'Attended (Present/Late)' : 'Registered in Cohort',
                        ]}
                        labelFormatter={(label, payload) => payload?.[0]?.payload?.fullName || String(label)}
                        contentStyle={{ borderRadius: '0.75rem', fontSize: '13px' }}
                      />
                      <Legend
                        formatter={(value) =>
                          value === 'attended' ? 'Attended Learners' : 'Registered Learners'
                        }
                        wrapperStyle={{ fontSize: '12px' }}
                      />
                      <Bar dataKey="registered" fill="#94a3b8" radius={[5, 5, 0, 0]} />
                      <Bar dataKey="attended" fill="#059669" radius={[5, 5, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </div>

              <div className="xl:col-span-3 border border-slate-200 rounded-xl overflow-hidden min-w-0">
                <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-2">
                  <span className="text-sm font-extrabold text-slate-800">
                    All Cohort Registries &amp; Attendance Progression
                  </span>
                  <span className="text-xs text-slate-500">Chronological Order</span>
                </div>

                {/* Mobile Cards */}
                <div className="md:hidden divide-y divide-slate-100">
                  {cohortSummaries.map((s, idx) => {
                    const prev = idx > 0 ? cohortSummaries[idx - 1] : null;
                    const stepDelta = prev
                      ? s.attendedLearnersCount - prev.attendedLearnersCount
                      : null;
                    return (
                      <div key={s.cohort.id} className="p-3.5 space-y-2.5 bg-white">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <span className="text-xs font-mono font-bold text-emerald-800 bg-emerald-50 px-2 py-0.5 rounded">
                              {s.cohort.code}
                            </span>
                            <p className="font-extrabold text-slate-900 text-sm mt-1 break-words">
                              {s.cohort.name}
                            </p>
                          </div>
                          {stepDelta !== null && (
                            <span
                              className={`px-2 py-0.5 rounded-md text-xs font-extrabold tabular-nums-sdlr shrink-0 ${
                                stepDelta > 0
                                  ? 'bg-emerald-100 text-emerald-800'
                                  : stepDelta < 0
                                  ? 'bg-rose-100 text-rose-800'
                                  : 'bg-slate-100 text-slate-600'
                              }`}
                            >
                              {stepDelta > 0 ? `+${stepDelta}` : stepDelta === 0 ? '0' : stepDelta} vs prev
                            </span>
                          )}
                        </div>

                        <div className="grid grid-cols-3 gap-2 text-xs tabular-nums-sdlr bg-slate-50 p-2.5 rounded-lg">
                          <div>
                            <span className="text-slate-500 block">Registered</span>
                            <strong className="text-slate-900">{s.enrolledCount}</strong>
                          </div>
                          <div>
                            <span className="text-slate-500 block">Attended</span>
                            <strong className="text-emerald-700">{s.attendedLearnersCount}</strong>
                          </div>
                          <div>
                            <span className="text-slate-500 block">Rate</span>
                            <strong className="text-blue-700">{s.attendanceRate}%</strong>
                          </div>
                        </div>

                        <div className="grid grid-cols-2 gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              if (onOpenCohortRegistry) onOpenCohortRegistry(s.cohort.id);
                              else onNavigate('learners');
                            }}
                            className="min-h-[40px] px-2.5 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-800 rounded-lg text-xs font-bold cursor-pointer"
                          >
                            Registry ({s.enrolledCount})
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              if (onOpenCohortRegister) onOpenCohortRegister(s.cohort.id);
                              else onNavigate('attendance');
                            }}
                            className="min-h-[40px] px-2.5 py-1.5 bg-emerald-700 hover:bg-emerald-800 text-white rounded-lg text-xs font-bold cursor-pointer"
                          >
                            Register ({s.totalEntriesCount})
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>

                {/* Desktop Table */}
                <div className="hidden md:block sdlr-scroll-x">
                  <table className="w-full min-w-[680px] text-left text-sm">
                    <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 text-xs uppercase font-bold">
                      <tr>
                        <th className="py-2.5 px-3">Cohort</th>
                        <th className="py-2.5 px-3 text-right">Registered</th>
                        <th className="py-2.5 px-3 text-right">Attended</th>
                        <th className="py-2.5 px-3 text-right">Rate</th>
                        <th className="py-2.5 px-3 text-right">Trend</th>
                        <th className="py-2.5 px-3 text-right">Open Workspace</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 text-slate-700 tabular-nums-sdlr">
                      {cohortSummaries.map((s, idx) => {
                        const prev = idx > 0 ? cohortSummaries[idx - 1] : null;
                        const stepDelta = prev
                          ? s.attendedLearnersCount - prev.attendedLearnersCount
                          : null;
                        return (
                          <tr key={s.cohort.id} className="hover:bg-slate-50/80">
                            <td className="py-2.5 px-3">
                              <strong className="text-slate-900 block">{s.cohort.name}</strong>
                              <span className="text-xs font-mono text-slate-500">{s.cohort.code}</span>
                            </td>
                            <td className="py-2.5 px-3 text-right font-bold text-slate-800">
                              {s.enrolledCount}
                            </td>
                            <td className="py-2.5 px-3 text-right font-black text-emerald-700">
                              {s.attendedLearnersCount}
                            </td>
                            <td className="py-2.5 px-3 text-right font-bold text-blue-700">
                              {s.attendanceRate}%
                            </td>
                            <td className="py-2.5 px-3 text-right">
                              {stepDelta === null ? (
                                <span className="text-xs text-slate-400">Baseline</span>
                              ) : stepDelta > 0 ? (
                                <span className="inline-flex items-center space-x-0.5 px-2 py-0.5 rounded-md bg-emerald-100 text-emerald-800 text-xs font-extrabold">
                                  <TrendingUp className="w-3 h-3" />
                                  <span>+{stepDelta}</span>
                                </span>
                              ) : stepDelta < 0 ? (
                                <span className="inline-flex items-center space-x-0.5 px-2 py-0.5 rounded-md bg-rose-100 text-rose-800 text-xs font-extrabold">
                                  <TrendingDown className="w-3 h-3" />
                                  <span>{stepDelta}</span>
                                </span>
                              ) : (
                                <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-600 text-xs font-bold">
                                  0
                                </span>
                              )}
                            </td>
                            <td className="py-2.5 px-3 text-right whitespace-nowrap space-x-1.5">
                              <button
                                type="button"
                                onClick={() => {
                                  if (onOpenCohortRegistry) onOpenCohortRegistry(s.cohort.id);
                                  else onNavigate('learners');
                                }}
                                className="px-2.5 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-800 rounded-lg text-xs font-bold transition cursor-pointer"
                              >
                                Student Registry
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  if (onOpenCohortRegister) onOpenCohortRegister(s.cohort.id);
                                  else onNavigate('attendance');
                                }}
                                className="px-2.5 py-1.5 bg-emerald-700 hover:bg-emerald-800 text-white rounded-lg text-xs font-bold transition cursor-pointer"
                              >
                                Register
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          </>
        )}
      </div>

      {/* Student Bootcamp Reactions & Questionnaire Feedback Summary */}
      <div className="bg-white rounded-2xl p-4 sm:p-5 border border-teal-200 shadow-xs space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <ClipboardCheck className="w-5 h-5 text-teal-700 shrink-0" />
              <h3 className="font-extrabold text-base text-slate-900">
                Student Bootcamp Reactions &amp; Questionnaire Responses
              </h3>
              <span className="px-2.5 py-0.5 rounded-full bg-teal-100 text-teal-900 text-xs font-extrabold tabular-nums-sdlr">
                {studentReactions.length} {studentReactions.length === 1 ? 'Response' : 'Responses'}
              </span>
            </div>
            <p className="text-sm text-slate-500 mt-0.5">
              Learner reflections on how the bootcamp was, how they felt, and confirmed student details (full names, grade, age, school).
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                const cohortMeta: Cohort = {
                  id: 'all',
                  name: 'All School Cohorts',
                  code: 'SCS-ALL',
                  programme: 'All Institutional Programmes',
                  description: 'Student Bootcamp Questionnaire Reactions',
                  learningLevel: 'All Grades',
                  startDate: '',
                  endDate: '',
                  teacherId: currentTeacherId,
                  teacherName: currentTeacherName,
                  status: 'active',
                  createdAt: '',
                };
                generateStudentReactionsPDF(studentReactions, cohortMeta);
              }}
              className="min-h-[42px] px-4 py-2 bg-teal-700 hover:bg-teal-800 text-white rounded-xl text-xs sm:text-sm font-bold inline-flex items-center space-x-1.5 shadow-xs transition cursor-pointer"
            >
              <Download className="w-4 h-4 shrink-0" />
              <span>Download Student Reactions (PDF)</span>
            </button>

            <button
              type="button"
              onClick={() => {
                const cohortMeta: Cohort = {
                  id: 'all',
                  name: 'All School Cohorts',
                  code: 'SCS-ALL',
                  programme: 'All Institutional Programmes',
                  description: 'Student Bootcamp Questionnaire Reactions',
                  learningLevel: 'All Grades',
                  startDate: '',
                  endDate: '',
                  teacherId: currentTeacherId,
                  teacherName: currentTeacherName,
                  status: 'active',
                  createdAt: '',
                };
                exportStudentReactionsToExcel(
                  studentReactions,
                  cohortMeta,
                  `SDLR_Student_Reactions_${nairobiToday}`
                );
              }}
              className="min-h-[42px] px-3.5 py-2 bg-white hover:bg-slate-50 border border-slate-300 text-slate-800 rounded-xl text-xs sm:text-sm font-bold inline-flex items-center space-x-1.5 transition cursor-pointer"
            >
              <FileSpreadsheet className="w-4 h-4 text-emerald-700 shrink-0" />
              <span>Export Excel (.xlsx)</span>
            </button>
          </div>
        </div>

        {studentReactions.length === 0 ? (
          <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 text-xs sm:text-sm text-slate-600">
            No student questionnaire reactions have been submitted yet. Learners can complete the Bootcamp Questionnaire from their student portal.
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
            {studentReactions.slice(0, 3).map((reaction) => {
              const ratingLabel =
                BOOTCAMP_RATING_OPTIONS.find((o) => o.value === reaction.bootcampRating)?.label ||
                reaction.bootcampRating;
              return (
                <div
                  key={reaction.id}
                  className="p-3.5 rounded-xl border border-slate-200 bg-slate-50/70 space-y-2"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="font-extrabold text-sm text-slate-900 truncate">
                        {reaction.fullName}
                      </p>
                      <p className="text-xs text-slate-500 truncate">
                        {reaction.grade} &bull; Age {reaction.age} &bull; {reaction.schoolName}
                      </p>
                    </div>
                    <span className="px-2 py-0.5 rounded-md bg-teal-100 text-teal-900 text-xs font-extrabold shrink-0">
                      {ratingLabel}
                    </span>
                  </div>
                  <p className="text-xs text-slate-700 line-clamp-2">
                    <strong>How it was:</strong> {reaction.howBootcampWas}
                  </p>
                  <p className="text-xs text-slate-700 line-clamp-2">
                    <strong>How they felt:</strong> {reaction.howLearnerFelt}
                  </p>
                  {reaction.feelingTags?.length > 0 && (
                    <div className="flex flex-wrap gap-1 pt-0.5">
                      {reaction.feelingTags.slice(0, 4).map((tag) => (
                        <span
                          key={tag}
                          className="px-2 py-0.5 rounded-md bg-blue-50 border border-blue-200 text-blue-800 text-[11px] font-bold"
                        >
                          {tag}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Learners by Grade Level: Play Group, Lower Primary, Upper Primary, Junior School, Senior School */}
      <div className="bg-white rounded-2xl p-4 border border-slate-200 shadow-xs space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <GraduationCap className="w-5 h-5 text-emerald-700 shrink-0" />
              <h3 className="font-extrabold text-base text-slate-900">
                Learners by Grade & Education Level
              </h3>
              {distinctSchoolsCount > 0 && (
                <span className="px-2.5 py-0.5 rounded-full bg-slate-100 text-slate-700 text-xs font-bold inline-flex items-center space-x-1">
                  <School className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                  <span>
                    {distinctSchoolsCount} {distinctSchoolsCount === 1 ? 'School' : 'Schools'} Represented
                  </span>
                </span>
              )}
            </div>
            <p className="text-sm text-slate-500 mt-0.5">
              Distribution across Play Group, Lower Primary, Upper Primary, Junior School, and Senior School — click any level to filter learners.
            </p>
          </div>

          <button
            type="button"
            onClick={() => {
              if (onSelectGradeFilter) onSelectGradeFilter('all');
              else onNavigate('learners');
            }}
            className="min-h-[40px] text-sm font-bold text-emerald-700 hover:text-emerald-800 inline-flex items-center space-x-1 self-start sm:self-auto shrink-0 cursor-pointer"
          >
            <span>Filter by School & Grade</span>
            <ArrowUpRight className="w-4 h-4" />
          </button>
        </div>

        <div className="grid grid-cols-1 xs:grid-cols-2 sm:grid-cols-3 xl:grid-cols-5 gap-3">
          {levelChartData.map((tier) => {
            const style = bandColors[tier.key];
            const pct = totalLearners > 0 ? Math.round((tier.count / totalLearners) * 100) : 0;
            return (
              <button
                key={tier.key}
                type="button"
                onClick={() => {
                  if (onSelectGradeFilter) onSelectGradeFilter(`level:${tier.key}`);
                  else onNavigate('learners');
                }}
                className={`text-left p-3 rounded-xl border ${style.border} ${style.bg} transition cursor-pointer space-y-1 min-w-0`}
              >
                <div className="flex items-center justify-between gap-1">
                  <span className={`px-2 py-0.5 rounded-md text-xs font-extrabold uppercase truncate ${style.badge}`}>
                    {tier.name}
                  </span>
                  <span className="text-xs font-bold text-slate-500 tabular-nums-sdlr shrink-0">{pct}%</span>
                </div>
                <div className="flex items-baseline justify-between gap-2 pt-0.5">
                  <p className="text-xl font-black text-slate-900 tabular-nums-sdlr leading-tight">{tier.count}</p>
                  <p className="text-xs text-slate-500 font-medium truncate">{tier.shortRange}</p>
                </div>
              </button>
            );
          })}
        </div>

        {levelCounts.unspecified > 0 && (
          <p className="text-xs text-slate-500">
            * {levelCounts.unspecified} learner{levelCounts.unspecified === 1 ? '' : 's'} currently have no specific grade recorded.
          </p>
        )}
      </div>

      {/* Participating Schools Breakdown */}
      <div className="bg-white rounded-2xl p-4 border border-slate-200 shadow-xs space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="flex items-center space-x-2">
              <School className="w-5 h-5 text-teal-700 shrink-0" />
              <h3 className="font-extrabold text-base text-slate-900">
                Learners by Participating School ({distinctSchoolsCount}{' '}
                {distinctSchoolsCount === 1 ? 'School' : 'Schools'})
              </h3>
            </div>
            <p className="text-sm text-slate-500 mt-0.5">
              Similar and misspelled school names are automatically grouped into one school — click any school to view its students.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto shrink-0">
            {duplicateSchoolClusters.length > 0 && (
              <button
                type="button"
                onClick={openMergeSchoolsModal}
                className="min-h-[38px] px-3 py-1.5 rounded-xl bg-amber-50 hover:bg-amber-100 border border-amber-300 text-amber-900 text-xs font-extrabold inline-flex items-center space-x-1.5 transition cursor-pointer"
                title="Permanently replace duplicate school spellings in the database"
              >
                <GitMerge className="w-3.5 h-3.5 shrink-0" />
                <span>
                  Clean Up {totalDuplicateVariantsToRemove}{' '}
                  {totalDuplicateVariantsToRemove === 1 ? 'Duplicate' : 'Duplicates'}
                </span>
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                if (onSelectSchoolFilter) onSelectSchoolFilter('all');
                else onNavigate('learners');
              }}
              className="min-h-[40px] text-sm font-bold text-teal-700 hover:text-teal-800 inline-flex items-center space-x-1 shrink-0 cursor-pointer"
            >
              <span>View All Schools</span>
              <ArrowUpRight className="w-4 h-4" />
            </button>
          </div>
        </div>

        {mergeSchoolsSuccess && (
          <div className="p-2.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900 text-xs font-semibold flex items-center justify-between gap-2">
            <span className="inline-flex items-center space-x-1.5">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
              <span>{mergeSchoolsSuccess}</span>
            </span>
            <button
              type="button"
              onClick={() => setMergeSchoolsSuccess(null)}
              className="text-emerald-700 hover:text-emerald-900 font-bold cursor-pointer"
            >
              Dismiss
            </button>
          </div>
        )}

        {schoolsBreakdown.length === 0 ? (
          <div className="p-4 text-center text-sm text-slate-500 bg-slate-50 rounded-xl border border-slate-200">
            No learners registered yet. Register learners to view participating school counts.
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
            {schoolsBreakdown.map((school) => (
              <button
                key={school.id}
                type="button"
                onClick={() => {
                  if (onSelectSchoolFilter) onSelectSchoolFilter(school.name);
                  else onNavigate('learners');
                }}
                className="text-left p-3 rounded-xl border border-slate-200 hover:border-teal-400 bg-slate-50/60 hover:bg-teal-50/40 transition cursor-pointer space-y-1.5 min-w-0"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <span className="text-sm font-extrabold text-slate-900 leading-snug line-clamp-2 block">
                      {school.name}
                    </span>
                    {school.variantCount > 1 && (
                      <span className="text-[11px] font-semibold text-amber-700">
                        Includes {school.variantCount} merged spellings
                      </span>
                    )}
                  </div>
                  <span className="px-2 py-0.5 rounded-md bg-teal-100 text-teal-900 text-xs font-extrabold shrink-0 tabular-nums-sdlr">
                    {school.count} {school.count === 1 ? 'Learner' : 'Learners'}
                  </span>
                </div>
                <div className="space-y-1">
                  <div className="flex items-center justify-between text-xs text-slate-500 font-semibold">
                    <span>Share of Enrollment</span>
                    <span className="text-slate-700 font-bold tabular-nums-sdlr">{school.percentage}%</span>
                  </div>
                  <svg
                    viewBox="0 0 100 6"
                    preserveAspectRatio="none"
                    className="h-1.5 w-full rounded-full bg-slate-200 block overflow-hidden"
                    aria-label={`${school.name}: ${school.percentage}%`}
                  >
                    <rect
                      x="0"
                      y="0"
                      width={school.percentage}
                      height="6"
                      rx="3"
                      className="fill-teal-600"
                    />
                  </svg>
                </div>
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Analytics Charts Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 sm:gap-5">
        {/* Chart 1: Today's Attendance Breakdown */}
        <div className="bg-white rounded-2xl p-4 border border-slate-200 shadow-xs space-y-2 min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0">
              <h3 className="font-extrabold text-base text-slate-900">
                Today's Attendance Status Breakdown
              </h3>
              <p className="text-sm text-slate-500">
                {currentTodayCohort
                  ? `${currentTodayCohort.name} (${currentTodayCohort.code}) • ${nairobiToday}`
                  : `Live attendance for ${nairobiToday}`}
              </p>
            </div>
            <span className="text-sm font-bold text-slate-600 tabular-nums-sdlr shrink-0">Total: {todayCohortRegisters.length}</span>
          </div>

          <div className="h-44 sm:h-48 w-full pt-1 min-w-0">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={attendanceChartData} margin={{ top: 8, right: 8, left: -12, bottom: 4 }}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#f1f5f9" />
                <XAxis
                  dataKey="name"
                  tick={{ fontSize: 10 }}
                  interval={0}
                  tickFormatter={(val) =>
                    String(val).length > 11 ? `${String(val).slice(0, 10)}…` : String(val)
                  }
                />
                <YAxis allowDecimals={false} tick={{ fontSize: 11 }} width={36} />
                <Tooltip
                  formatter={(val: any) => [`${val} Learners`, 'Count']}
                  contentStyle={{ borderRadius: '0.75rem', fontSize: '13px' }}
                />
                <Bar dataKey="count" radius={[6, 6, 0, 0]}>
                  {attendanceChartData.map((entry, index) => (
                    <Cell key={`cell-${index}`} fill={entry.color} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* Chart 2: Cumulative Understanding Distribution */}
        <div className="bg-white rounded-2xl p-4 border border-slate-200 shadow-xs space-y-2 min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0">
              <h3 className="font-extrabold text-base text-slate-900">
                Learner Understanding Distribution
              </h3>
              <p className="text-sm text-slate-500">
                Self-reported ratings on covered curriculum topics
              </p>
            </div>
            <button
              onClick={() => onNavigate('understanding')}
              className="min-h-[40px] text-sm font-bold text-emerald-700 hover:text-emerald-800 inline-flex items-center space-x-1 shrink-0 cursor-pointer"
            >
              <span>Full Analytics</span>
              <ArrowUpRight className="w-4 h-4" />
            </button>
          </div>

          <div className="h-44 sm:h-48 w-full pt-1 min-w-0">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={understandingChartData} margin={{ top: 8, right: 8, left: -12, bottom: 4 }}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#f1f5f9" />
                <XAxis
                  dataKey="name"
                  tick={{ fontSize: 10 }}
                  interval={0}
                  tickFormatter={(val) =>
                    String(val).length > 11 ? `${String(val).slice(0, 10)}…` : String(val)
                  }
                />
                <YAxis allowDecimals={false} tick={{ fontSize: 11 }} width={36} />
                <Tooltip
                  formatter={(val: any) => [`${val} Responses`, 'Total']}
                  contentStyle={{ borderRadius: '0.75rem', fontSize: '13px' }}
                />
                <Bar dataKey="count" radius={[6, 6, 0, 0]}>
                  {understandingChartData.map((entry, index) => (
                    <Cell key={`cell-${index}`} fill={entry.color} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* Top Performing Students by Level of Understanding */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
        <div className="p-4 sm:p-5 border-b border-slate-200 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex items-start space-x-3 min-w-0">
            <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-600 shrink-0">
              <Trophy className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h3 className="font-extrabold text-base text-slate-900">
                Top Performing Students (By Level of Understanding)
              </h3>
              <p className="text-sm text-slate-500 mt-0.5">
                Ranked by average understanding score across logged lessons (Excellent 100%, Good 75%, Fair 50%) and session consistency.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <div className="inline-flex rounded-xl bg-slate-100 p-1 text-sm font-bold">
              {(
                [
                  { id: 'top', label: 'All Top' },
                  { id: 'excellent', label: 'Excellent' },
                  { id: 'good', label: 'Good' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setTopUnderstandingFilter(opt.id)}
                  className={`min-h-[36px] px-3 py-1 rounded-lg transition cursor-pointer ${
                    topUnderstandingFilter === opt.id
                      ? 'bg-white text-slate-900 shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => onNavigate('understanding')}
              className="min-h-[40px] text-sm font-bold text-emerald-700 hover:text-emerald-800 inline-flex items-center space-x-1 ml-1 cursor-pointer"
            >
              <span>Full Analytics</span>
              <ArrowUpRight className="w-4 h-4" />
            </button>
          </div>
        </div>

        {topPerformingStudents.length === 0 ? (
          <div className="p-4 sm:p-5 text-center text-sm text-slate-500 space-y-1">
            <Award className="w-6 h-6 text-slate-300 mx-auto" />
            <p className="font-bold text-slate-700">No rated student understanding submissions yet</p>
            <p>
              Once learners submit daily registers with their lesson understanding ratings, top performers will appear here automatically.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {(showAllTopTen
              ? topPerformingStudents.slice(0, 10)
              : topPerformingStudents.slice(0, 5)
            ).map((student, idx) => {
              const rank = idx + 1;
              const isTopThree = rank <= 3;
              const levelLabel =
                student.dominantLevel === 'excellent'
                  ? 'Excellent Understanding'
                  : student.dominantLevel === 'good'
                  ? 'Good Understanding'
                  : 'Fair Understanding';
              const barFillClass =
                student.dominantLevel === 'excellent'
                  ? 'fill-emerald-600'
                  : student.dominantLevel === 'good'
                  ? 'fill-blue-600'
                  : 'fill-amber-500';
              const rankStyle =
                rank === 1
                  ? 'bg-amber-100 text-amber-900 border-amber-300'
                  : rank === 2
                  ? 'bg-slate-200 text-slate-800 border-slate-300'
                  : rank === 3
                  ? 'bg-orange-100 text-orange-900 border-orange-300'
                  : 'bg-slate-50 text-slate-600 border-slate-200';

              return (
                <div
                  key={student.learnerDocId}
                  className="p-4 hover:bg-slate-50/80 transition flex flex-col md:flex-row md:items-center justify-between gap-3 sm:gap-4"
                >
                  <div className="flex items-start sm:items-center space-x-3.5 min-w-0">
                    <div
                      className={`w-9 h-9 rounded-xl border flex items-center justify-center font-black text-sm shrink-0 tabular-nums-sdlr ${rankStyle}`}
                    >
                      {isTopThree ? <Star className="w-3.5 h-3.5 mr-0.5 fill-current" /> : null}
                      <span>{rank}</span>
                    </div>

                    <div className="min-w-0 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="text-base font-extrabold text-slate-900 truncate">
                          {student.fullName}
                        </p>
                        <span className="font-mono text-xs font-bold text-blue-700 break-all">
                          {student.digitalId}
                        </span>
                      </div>
                      <p className="text-xs sm:text-sm text-slate-500 truncate">
                        {student.className}
                        {student.cohortLabel ? ` • ${student.cohortLabel}` : ''}
                        {student.latestTopic ? ` • Latest: ${student.latestTopic}` : ''}
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-col sm:flex-row sm:items-center justify-between md:justify-end gap-3 sm:gap-6 shrink-0">
                    <div className="text-sm text-slate-600 flex items-center space-x-4 tabular-nums-sdlr">
                      <div>
                        <span className="block text-xs font-bold uppercase text-slate-600">
                          Excellent
                        </span>
                        <strong className="text-emerald-700">{student.excellentCount}</strong>
                      </div>
                      <div>
                        <span className="block text-xs font-bold uppercase text-slate-600">
                          Good
                        </span>
                        <strong className="text-blue-700">{student.goodCount}</strong>
                      </div>
                      <div>
                        <span className="block text-xs font-bold uppercase text-slate-600">
                          Sessions
                        </span>
                        <strong className="text-slate-800">{student.totalRated}</strong>
                      </div>
                    </div>

                    <div className="w-full sm:w-36 space-y-1">
                      <div className="flex items-center justify-between text-sm tabular-nums-sdlr">
                        <span className="font-bold text-slate-700 truncate">{levelLabel.split(' ')[0]}</span>
                        <span className="font-black text-slate-900">{student.understandingIndex}%</span>
                      </div>
                      <svg
                        viewBox="0 0 100 8"
                        preserveAspectRatio="none"
                        className="h-2 w-full rounded-full bg-slate-100 block overflow-hidden"
                        aria-label={`Understanding score ${student.understandingIndex}%`}
                      >
                        <rect
                          x="0"
                          y="0"
                          width={student.understandingIndex}
                          height="8"
                          rx="4"
                          className={barFillClass}
                        />
                      </svg>
                    </div>
                  </div>
                </div>
              );
            })}

            {topPerformingStudents.length > 5 && (
              <div className="px-4 sm:px-5 py-3 bg-slate-50/70 flex flex-wrap items-center justify-between gap-2 text-sm">
                <span className="text-slate-500 tabular-nums-sdlr">
                  Showing top {Math.min(showAllTopTen ? 10 : 5, topPerformingStudents.length)} of{' '}
                  {topPerformingStudents.length} ranked students
                </span>
                <button
                  type="button"
                  onClick={() => setShowAllTopTen((prev) => !prev)}
                  className="min-h-[40px] px-2 font-bold text-emerald-700 hover:underline cursor-pointer"
                >
                  {showAllTopTen ? 'Show Top 5' : 'Show Top 10'}
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Pending Reviews & Interventions Section */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 sm:gap-6">
        {/* Pending Verification Submissions */}
        <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden min-w-0">
          <div className="p-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center space-x-2 min-w-0">
              <ClipboardList className="w-4 h-4 text-amber-600 shrink-0" />
              <h3 className="text-base font-extrabold text-slate-900">
                Pending Verification ({pendingReviews.length})
              </h3>
            </div>
            <button
              onClick={() => onNavigate('attendance')}
              className="min-h-[40px] text-sm font-bold text-emerald-700 hover:underline shrink-0 cursor-pointer"
            >
              Open Register
            </button>
          </div>

          {verifyError && (
            <div className="mx-4 mt-3 p-2.5 bg-rose-50 border border-rose-200 rounded-xl text-xs text-rose-800 flex items-center justify-between gap-2">
              <span className="break-words">{verifyError}</span>
              <button
                type="button"
                onClick={() => setVerifyError(null)}
                className="min-h-[36px] px-2 font-bold text-rose-600 hover:text-rose-800 shrink-0 cursor-pointer"
              >
                Dismiss
              </button>
            </div>
          )}

          <div className="divide-y divide-slate-100 max-h-72 overflow-y-auto">
            {pendingReviews.length === 0 ? (
              <div className="p-4 text-center text-sm text-slate-500">
                <CheckCircle2 className="w-5 h-5 text-emerald-600 mx-auto mb-1" />
                All learner self-submitted registers have been verified!
              </div>
            ) : (
              pendingReviews.slice(0, 5).map((r) => (
                <div key={r.id} className="p-3.5 flex flex-col xs:flex-row xs:items-center justify-between gap-2.5 hover:bg-slate-50">
                  <div className="space-y-0.5 min-w-0">
                    <p className="text-sm font-bold text-slate-900 truncate">{r.learnerName}</p>
                    <p className="text-xs text-slate-500 break-words tabular-nums-sdlr">
                      ID: {r.learnerId} • Cohort: {r.cohortCode} • Date: {r.date}
                    </p>
                    <p className="text-xs text-emerald-700 font-medium break-words">
                      Topic: {formatRegisterTopicsDisplay(r) !== '—' ? formatRegisterTopicsDisplay(r) : 'General Lesson'}
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={verifyingId === r.id}
                    onClick={() => handleVerifyClick(r.id)}
                    className="w-full xs:w-auto min-h-[44px] py-2 px-4 bg-emerald-100 hover:bg-emerald-200 disabled:opacity-50 text-emerald-800 font-bold rounded-xl text-sm transition shrink-0 cursor-pointer"
                  >
                    {verifyingId === r.id ? 'Verifying...' : 'Verify'}
                  </button>
                </div>
              ))
            )}
          </div>
        </div>

        {/* Learners Requiring Support Intervention */}
        <div className="bg-white rounded-2xl border border-rose-200 shadow-xs overflow-hidden min-w-0">
          <div className="px-4 py-3 border-b border-rose-200 bg-rose-50/50 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center space-x-2 min-w-0">
              <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
              <h3 className="text-base font-extrabold text-rose-950">
                Support Alert Watchlist ({learnersRequiringSupport.length})
              </h3>
            </div>
            <button
              onClick={() => onNavigate('understanding')}
              className="min-h-[40px] text-sm font-bold text-rose-700 hover:underline shrink-0 cursor-pointer"
            >
              Intervention Details
            </button>
          </div>

          <div className="divide-y divide-slate-100 max-h-72 overflow-y-auto">
            {learnersRequiringSupport.length === 0 ? (
              <div className="p-4 text-center text-sm text-slate-500">
                <CheckCircle2 className="w-5 h-5 text-emerald-600 mx-auto mb-1" />
                No learners currently flagged for urgent support.
              </div>
            ) : (
              learnersRequiringSupport.slice(0, 5).map((r) => (
                <div key={r.id} className="p-3.5 hover:bg-rose-50/30 space-y-1">
                  <div className="flex flex-wrap justify-between items-start gap-2">
                    <span className="text-sm font-bold text-slate-900">{r.learnerName}</span>
                    <span className="text-xs font-bold text-rose-700 bg-rose-100 px-2.5 py-0.5 rounded-full shrink-0">
                      Needs Support
                    </span>
                  </div>
                  <p className="text-xs text-slate-600 break-words">
                    Topic: <strong>{formatRegisterTopicsDisplay(r)}</strong> ({r.date})
                  </p>
                  {r.reflectionDifficult && (
                    <p className="text-xs text-slate-500 italic bg-slate-50 p-2 rounded-md break-words">
                      "{r.reflectionDifficult}"
                    </p>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      {/* Total Learners & Cohort Enrollment Breakdown Modal */}
      <ResponsiveModal
        open={showTotalLearnersModal}
        onClose={() => setShowTotalLearnersModal(false)}
        title="Total Learners Across Cohorts"
        subtitle={`${totalLearners} total unique learners enrolled across ${cohortSummaries.length} cohort${cohortSummaries.length === 1 ? '' : 's'}`}
        icon={<GraduationCap className="w-5 h-5" />}
        headerVariant="blue"
        maxWidthClass="max-w-2xl"
        footer={
          <div className="flex flex-col-reverse sm:flex-row sm:items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => setShowTotalLearnersModal(false)}
              className="w-full sm:w-auto min-h-[44px] px-4 py-2 bg-white hover:bg-slate-100 border border-slate-300 text-slate-700 rounded-xl text-sm font-bold transition cursor-pointer"
            >
              Close
            </button>
            <button
              type="button"
              onClick={() => {
                setShowTotalLearnersModal(false);
                if (onOpenCohortRegistry) onOpenCohortRegistry('all');
                else onNavigate('learners');
              }}
              className="w-full sm:w-auto min-h-[44px] px-4 py-2 bg-blue-700 hover:bg-blue-800 text-white rounded-xl text-sm font-bold inline-flex items-center justify-center space-x-1.5 transition cursor-pointer"
            >
              <Users className="w-4 h-4" />
              <span>Open Full Learner Registry ({totalLearners})</span>
            </button>
          </div>
        }
      >
        <div className="p-4 sm:p-5 space-y-4">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 tabular-nums-sdlr">
            <div className="bg-blue-50/70 border border-blue-200 rounded-xl p-3.5">
              <span className="text-xs font-bold uppercase text-blue-800 block">Total Learners</span>
              <span className="text-2xl font-black text-slate-900">{totalLearners}</span>
              <span className="block text-xs text-blue-700 mt-0.5">Unique registered</span>
            </div>
            <div className="bg-sky-50/70 border border-sky-200 rounded-xl p-3.5">
              <span className="text-xs font-bold uppercase text-sky-900 block">Male</span>
              <span className="text-2xl font-black text-sky-950">{genderStats.male}</span>
              <span className="block text-xs text-sky-700 mt-0.5">{genderStats.malePct}% of total</span>
            </div>
            <div className="bg-pink-50/70 border border-pink-200 rounded-xl p-3.5">
              <span className="text-xs font-bold uppercase text-pink-900 block">Female</span>
              <span className="text-2xl font-black text-pink-950">{genderStats.female}</span>
              <span className="block text-xs text-pink-700 mt-0.5">{genderStats.femalePct}% of total</span>
            </div>
            <div className="bg-emerald-50/70 border border-emerald-200 rounded-xl p-3.5">
              <span className="text-xs font-bold uppercase text-emerald-800 block">Cohorts</span>
              <span className="text-2xl font-black text-slate-900">{cohortSummaries.length}</span>
              <span className="block text-xs text-emerald-700 mt-0.5">{activeCohorts} active • {unassignedLearnersCount} unassigned</span>
            </div>
          </div>

          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <h4 className="text-sm font-extrabold text-slate-900">
                Learners by Cohort
              </h4>
              <span className="text-xs text-slate-500">
                Click any cohort to view its Student Registry
              </span>
            </div>

            {cohortSummaries.length === 0 ? (
              <div className="p-6 text-center bg-slate-50 rounded-xl border border-slate-200 text-sm text-slate-500">
                No cohorts have been created yet. Create cohorts such as April Holiday or August Holiday to segment learner enrollment.
              </div>
            ) : (
              <div className="space-y-2.5">
                {cohortSummaries.map((s) => {
                  const pct =
                    totalLearners > 0
                      ? Math.min(100, Math.round((s.enrolledCount / totalLearners) * 100))
                      : 0;
                  const cGender = cohortGenderMap.get(s.cohort.id) || { male: 0, female: 0 };
                  return (
                    <div
                      key={s.cohort.id}
                      className="p-3.5 rounded-xl border border-slate-200 bg-white hover:border-blue-300 transition space-y-2.5"
                    >
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="px-2 py-0.5 rounded-md bg-blue-100 text-blue-900 text-xs font-extrabold uppercase">
                              {s.cohort.code}
                            </span>
                            <span
                              className={`px-2 py-0.5 rounded-full text-xs font-bold uppercase ${
                                s.cohort.status === 'active'
                                  ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                  : 'bg-slate-100 text-slate-700 border border-slate-200'
                              }`}
                            >
                              {s.cohort.status}
                            </span>
                            <span className="px-2 py-0.5 rounded-md bg-sky-50 text-sky-900 text-xs font-bold tabular-nums-sdlr">
                              M: {cGender.male}
                            </span>
                            <span className="px-2 py-0.5 rounded-md bg-pink-50 text-pink-900 text-xs font-bold tabular-nums-sdlr">
                              F: {cGender.female}
                            </span>
                          </div>
                          <p className="font-extrabold text-slate-900 text-sm mt-1 break-words">
                            {s.cohort.name}
                          </p>
                        </div>

                        <div className="flex items-center justify-between sm:justify-end gap-3 shrink-0 tabular-nums-sdlr">
                          <div className="text-left sm:text-right">
                            <span className="text-xl font-black text-blue-700 block leading-none">
                              {s.enrolledCount}
                            </span>
                            <span className="text-xs font-semibold text-slate-600">
                              {s.enrolledCount === 1 ? 'learner' : 'learners'} ({pct}%) •{' '}
                              {s.attendedLearnersCount} attended
                            </span>
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              setShowTotalLearnersModal(false);
                              if (onOpenCohortRegistry) onOpenCohortRegistry(s.cohort.id);
                              else onNavigate('learners');
                            }}
                            className="min-h-[40px] px-3 py-1.5 bg-slate-100 hover:bg-blue-50 hover:text-blue-800 border border-slate-200 rounded-xl text-xs font-bold transition cursor-pointer"
                          >
                            View Registry
                          </button>
                        </div>
                      </div>

                      <svg
                        viewBox="0 0 100 5"
                        preserveAspectRatio="none"
                        className="h-1.5 w-full rounded-full bg-slate-100 block overflow-hidden"
                        aria-label={`${s.cohort.name}: ${s.enrolledCount} learners`}
                      >
                        <rect
                          x="0"
                          y="0"
                          width={pct}
                          height="5"
                          rx="2.5"
                          className="fill-blue-600"
                        />
                      </svg>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </ResponsiveModal>

      {/* Merge Duplicate Schools Modal */}
      <ResponsiveModal
        open={showMergeSchoolsModal}
        onClose={() => {
          if (!mergingSchools) setShowMergeSchoolsModal(false);
        }}
        title="Merge Duplicate Schools"
        subtitle={`Permanently standardize ${totalLearnersWithDuplicateSchool} learner record${
          totalLearnersWithDuplicateSchool === 1 ? '' : 's'
        } across ${duplicateSchoolClusters.length} school group${
          duplicateSchoolClusters.length === 1 ? '' : 's'
        }`}
        maxWidthClass="max-w-2xl"
      >
        <div className="space-y-4">
          <p className="text-sm text-slate-600">
            Each group below contains duplicate or misspelled names for the same school. Confirm or edit the single school name to keep, then save to update all matching learner records permanently.
          </p>

          {mergeSchoolsError && (
            <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-semibold flex items-start space-x-2">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{mergeSchoolsError}</span>
            </div>
          )}

          <div className="space-y-3 max-h-[55vh] overflow-y-auto pr-1">
            {duplicateSchoolClusters.map((cluster) => {
              const selectedName = canonicalNameOverrides[cluster.id] ?? cluster.canonicalName;
              return (
                <div
                  key={cluster.id}
                  className="p-3.5 rounded-xl border border-slate-200 bg-slate-50/70 space-y-2.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-bold uppercase tracking-wide text-slate-500">
                      Duplicate Spellings ({cluster.variants.length})
                    </span>
                    <span className="text-xs font-extrabold text-teal-800 bg-teal-100 px-2 py-0.5 rounded-md tabular-nums-sdlr">
                      {cluster.totalCount} total {cluster.totalCount === 1 ? 'learner' : 'learners'}
                    </span>
                  </div>

                  <div className="flex flex-wrap gap-1.5">
                    {cluster.variants.map((v) => (
                      <button
                        key={v.rawName}
                        type="button"
                        onClick={() =>
                          setCanonicalNameOverrides((prev) => ({
                            ...prev,
                            [cluster.id]: formatCleanSchoolName(v.rawName),
                          }))
                        }
                        className={`px-2.5 py-1 rounded-lg text-xs font-semibold border transition cursor-pointer ${
                          v.rawName === selectedName
                            ? 'bg-teal-700 text-white border-teal-700'
                            : 'bg-white text-slate-700 border-slate-300 hover:border-teal-400'
                        }`}
                        title="Click to use this spelling as the kept name"
                      >
                        {v.rawName}{' '}
                        <span className={v.rawName === selectedName ? 'text-teal-100' : 'text-slate-400'}>
                          ({v.count})
                        </span>
                      </button>
                    ))}
                  </div>

                  <div className="space-y-1">
                    <label className="block text-xs font-bold text-slate-700">
                      Keep this single school name:
                    </label>
                    <input
                      type="text"
                      value={selectedName}
                      maxLength={128}
                      onChange={(e) =>
                        setCanonicalNameOverrides((prev) => ({
                          ...prev,
                          [cluster.id]: e.target.value,
                        }))
                      }
                      className="w-full px-3 py-2 text-sm font-semibold text-slate-900 bg-white border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-teal-500"
                    />
                  </div>
                </div>
              );
            })}
          </div>

          <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2 pt-2 border-t border-slate-200">
            <button
              type="button"
              disabled={mergingSchools}
              onClick={() => setShowMergeSchoolsModal(false)}
              className="min-h-[42px] px-4 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-sm font-bold cursor-pointer disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={mergingSchools}
              onClick={handleConfirmMergeSchools}
              className="min-h-[42px] px-4 py-2 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-sm font-extrabold inline-flex items-center justify-center space-x-2 cursor-pointer disabled:opacity-60"
            >
              {mergingSchools ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Saving Merged Schools...</span>
                </>
              ) : (
                <>
                  <GitMerge className="w-4 h-4" />
                  <span>Merge &amp; Save to Database</span>
                </>
              )}
            </button>
          </div>
        </div>
      </ResponsiveModal>
    </div>
  );
};
