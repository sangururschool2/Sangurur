import React, { useState, useEffect, useMemo } from 'react';
import { useAuth } from '../../context/AuthContext';
import { auth, db } from '../../services/firebase';
import { collection, doc, getDocs, query, runTransaction, where } from 'firebase/firestore';
import { learnerFetch } from '../../utils/authHeaders';
import {
  Cohort,
  CohortLevel,
  CohortClass,
  CoveredTopicEntry,
  DailyRegister,
  TeacherFeedback,
  WeeklyTimetableEntry,
  SchoolSetting,
  StudentReaction,
  UnderstandingLevel,
  BOOTCAMP_RATING_OPTIONS,
} from '../../types';
import { DailyRegisterModal } from './DailyRegisterModal';
import { CohortSelectModal } from './CohortSelectModal';
import { BootcampQuestionnaireModal } from './BootcampQuestionnaireModal';
import { SchoolLogo } from '../common/SchoolLogo';
import { DigitalIdCardModal } from '../common/DigitalIdCardModal';
import { CertificateModal } from '../common/CertificateModal';
import { generateBootcampCertificatePDF } from '../../services/pdfReportGenerator';
import {
  isLearnerEligibleForGrade6Certificate,
  resolveCertificateLearnerName,
  resolveCertificateSchoolName,
} from '../../utils/certificateUtils';
import {
  CohortMembershipLike,
  getLearnerEducationTier,
  resolveLearnerLevelAndClass,
  retrieveDayTimetableLesson,
} from '../../utils/timetableAlignUtils';
import {
  getCohortTrainingWindow,
  computeLearnerRegisterDaysSummary,
} from '../../utils/cohortUtils';
import {
  computeSyllabusCoverage,
  formatCompactTopicTitle,
  formatRegisterTopicsDisplay,
  getRegisterCoveredTopics,
  normalizeTopicKey,
  SyllabusTopicCoverageItem,
} from '../../utils/syllabusCoverageUtils';
import {
  Calendar,
  CheckCircle2,
  Clock,
  BookOpen,
  TrendingUp,
  Smile,
  Meh,
  Frown,
  MessageSquare,
  Sparkles,
  ChevronRight,
  Layers,
  GraduationCap,
  KeyRound,
  Lock,
  X,
  AlertCircle,
  ChevronDown,
  ChevronUp,
  CreditCard,
  CalendarDays,
  History,
  Edit3,
  PanelLeftClose,
  PanelLeftOpen,
  Eye,
  EyeOff,
  Award,
  Download,
  ClipboardCheck,
  CalendarX2,
  ListChecks,
} from 'lucide-react';

interface LearnerDashboardProps {
  forceOpenCohortSelect?: boolean;
  onCohortSelected?: () => void;
}

export const LearnerDashboard: React.FC<LearnerDashboardProps> = ({
  forceOpenCohortSelect = false,
  onCohortSelected,
}) => {
  const { learnerProfile, learnerToken, changeLearnerPassword } = useAuth();

  const [activeCohort, setActiveCohort] = useState<Cohort | null>(null);
  const [assignedCohorts, setAssignedCohorts] = useState<Cohort[]>([]);
  const [assignedLevels, setAssignedLevels] = useState<CohortLevel[]>([]);
  const [assignedClasses, setAssignedClasses] = useState<CohortClass[]>([]);
  const [assignedMemberships, setAssignedMemberships] = useState<CohortMembershipLike[]>([]);
  const [activeClassId, setActiveClassId] = useState<string>('');
  const [showCohortModal, setShowCohortModal] = useState<boolean>(forceOpenCohortSelect);
  const [showRegisterModal, setShowRegisterModal] = useState<boolean>(false);
  const [registerModalDate, setRegisterModalDate] = useState<string | undefined>(undefined);
  const [showIdCardModal, setShowIdCardModal] = useState<boolean>(false);
  const [showCertificateModal, setShowCertificateModal] = useState<boolean>(false);
  const [downloadingCertPdf, setDownloadingCertPdf] = useState<boolean>(false);
  const [schoolSettings, setSchoolSettings] = useState<Partial<SchoolSetting> | null>(null);
  const [showRoadmap, setShowRoadmap] = useState<boolean>(false);
  const [showAllHistory, setShowAllHistory] = useState<boolean>(false);
  const [syllabusFilter, setSyllabusFilter] = useState<'all' | 'uncovered' | 'covered'>('uncovered');
  const [selectedSyllabusTopicIds, setSelectedSyllabusTopicIds] = useState<string[]>([]);
  const [coverageDate, setCoverageDate] = useState<string>('');
  const [coverageStatus, setCoverageStatus] = useState<'present' | 'late'>('present');
  const [coverageUnderstanding, setCoverageUnderstanding] = useState<UnderstandingLevel>('good');
  const [savingCoverage, setSavingCoverage] = useState<boolean>(false);
  const [coverageError, setCoverageError] = useState<string | null>(null);
  const [coverageSuccess, setCoverageSuccess] = useState<string | null>(null);
  const [editingUnderstandingTopicId, setEditingUnderstandingTopicId] = useState<string | null>(null);
  const [editingUnderstandingLevel, setEditingUnderstandingLevel] = useState<UnderstandingLevel>('good');
  const [editingUnderstandingDate, setEditingUnderstandingDate] = useState<string>('');

  // Change Password modal state
  const [showPasswordModal, setShowPasswordModal] = useState<boolean>(false);
  const [currentPwd, setCurrentPwd] = useState('');
  const [newPwd, setNewPwd] = useState('');
  const [confirmPwd, setConfirmPwd] = useState('');
  const [showPwdFields, setShowPwdFields] = useState(false);
  const [pwdError, setPwdError] = useState<string | null>(null);
  const [pwdSuccess, setPwdSuccess] = useState<string | null>(null);
  const [savingPwd, setSavingPwd] = useState(false);

  const [registers, setRegisters] = useState<DailyRegister[]>([]);
  const [feedbackList, setFeedbackList] = useState<TeacherFeedback[]>([]);
  const [timetableEntries, setTimetableEntries] = useState<WeeklyTimetableEntry[]>([]);
  const [questionnaireResponses, setQuestionnaireResponses] = useState<StudentReaction[]>([]);
  const [showQuestionnaireModal, setShowQuestionnaireModal] = useState<boolean>(false);
  const [showAllWeeksTimetable, setShowAllWeeksTimetable] = useState<boolean>(false);
  const [showAllUnmarkedDays, setShowAllUnmarkedDays] = useState<boolean>(false);
  const [cohortLoadError, setCohortLoadError] = useState<string | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(() => {
    try {
      return localStorage.getItem('sdlr_learner_sidebar_collapsed') === 'true';
    } catch {
      return false;
    }
  });

  const toggleSidebarCollapsed = () => {
    setSidebarCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('sdlr_learner_sidebar_collapsed', String(next));
      } catch {
        // ignore storage restrictions
      }
      return next;
    });
  };

  useEffect(() => {
    if (!showPasswordModal) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setShowPasswordModal(false);
    };
    window.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = prev;
      window.removeEventListener('keydown', onKey);
    };
  }, [showPasswordModal]);

  const nairobiToday = (() => {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Africa/Nairobi',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(new Date());
    const year = parts.find((p) => p.type === 'year')?.value || '2026';
    const month = parts.find((p) => p.type === 'month')?.value || '01';
    const day = parts.find((p) => p.type === 'day')?.value || '01';
    return `${year}-${month}-${day}`;
  })();

  const nairobiYesterday = (() => {
    const [y, m, d] = nairobiToday.split('-').map(Number);
    return new Date(Date.UTC(y, m - 1, d - 1)).toISOString().slice(0, 10);
  })();

  const activeCohortWindow = useMemo(
    () => (activeCohort ? getCohortTrainingWindow(activeCohort, nairobiToday) : null),
    [activeCohort, nairobiToday]
  );
  const cohortHasEnded = Boolean(activeCohortWindow?.hasEnded);
  const registerDaysSummary = useMemo(
    () =>
      activeCohort
        ? computeLearnerRegisterDaysSummary(
            activeCohort,
            registers,
            timetableEntries,
            nairobiToday
          )
        : null,
    [activeCohort, registers, timetableEntries, nairobiToday]
  );
  const defaultPreviousRegDate =
    registerDaysSummary?.unmarkedDays[0]?.date ||
    activeCohortWindow?.defaultPreviousRegisterDate ||
    nairobiYesterday;

  const openRegisterForDate = (targetDate?: string) => {
    setRegisterModalDate(targetDate);
    setShowRegisterModal(true);
  };

  useEffect(() => {
    setSelectedSyllabusTopicIds([]);
    setCoverageError(null);
    setCoverageSuccess(null);
    setEditingUnderstandingTopicId(null);
    if (activeCohortWindow) {
      setCoverageDate(
        activeCohortWindow.hasEnded
          ? activeCohortWindow.defaultPreviousRegisterDate
          : nairobiToday
      );
    }
  }, [activeCohort?.id]);

  const classesInActiveCohort = activeCohort
    ? assignedClasses.filter((c) => c.cohortId === activeCohort.id)
    : [];

  const activeMembership = activeCohort
    ? assignedMemberships.find((m) => m.cohortId === activeCohort.id) || null
    : null;

  const levelResolution = resolveLearnerLevelAndClass({
    learner: learnerProfile,
    membership: activeMembership,
    cohort: activeCohort,
    levels: assignedLevels,
    classes: assignedClasses,
    preferredClassId: activeClassId || null,
  });

  const activeClass: CohortClass | null = levelResolution.resolvedClass;
  const activeLevel: CohortLevel | null = levelResolution.resolvedLevel;
  const certificateEligible = isLearnerEligibleForGrade6Certificate(
    learnerProfile,
    activeCohort,
    activeClass,
    activeLevel
  );
  const institutionName =
    String(schoolSettings?.schoolName || 'Sangurur Comprehensive School').trim() ||
    'Sangurur Comprehensive School';
  const configuredCertificateName = resolveCertificateLearnerName(learnerProfile);
  const configuredCertificateSchool = resolveCertificateSchoolName(learnerProfile, institutionName);

  // Load strictly assigned cohorts, levels, classes, cohort memberships, and school settings via authenticated backend API
  useEffect(() => {
    async function initLearnerCohorts() {
      if (!learnerProfile || (!learnerToken && !auth.currentUser)) return;
      setLoading(true);
      setCohortLoadError(null);
      try {
        const [res, settRes] = await Promise.all([
          learnerFetch('/api/learner/cohorts', learnerToken),
          learnerFetch('/api/learner/settings', learnerToken).catch(() => null),
        ]);
        const data = await res.json();
        if (!res.ok) {
          throw new Error(data.error || 'Could not load assigned cohorts');
        }
        if (settRes && settRes.ok) {
          const settJson = await settRes.json().catch(() => null);
          if (settJson?.settings) {
            setSchoolSettings(settJson.settings);
          }
        }

        const list: Cohort[] = data.cohorts || [];
        const levels: CohortLevel[] = data.levels || [];
        const classes: CohortClass[] = data.classes || [];
        const memberships: CohortMembershipLike[] = data.memberships || [];
        setAssignedCohorts(list);
        setAssignedLevels(levels);
        setAssignedClasses(classes);
        setAssignedMemberships(memberships);

        if (list.length > 0 && !forceOpenCohortSelect) {
          const preferred = list.find((c) => c.status === 'active') || list[0];
          const preferredMem = memberships.find((m) => m.cohortId === preferred.id) || null;
          setActiveCohort(preferred);
          const resolved = resolveLearnerLevelAndClass({
            learner: learnerProfile,
            membership: preferredMem,
            cohort: preferred,
            levels,
            classes,
          });
          if (resolved.resolvedClass && resolved.matchedBy !== 'fallback') {
            setActiveClassId(resolved.resolvedClass.id);
          } else {
            setActiveClassId('');
          }
        } else {
          setShowCohortModal(true);
          setLoading(false);
        }
      } catch (err: any) {
        setCohortLoadError(err.message || 'Error loading assigned cohorts');
        setLoading(false);
      }
    }
    initLearnerCohorts();
  }, [learnerProfile, learnerToken, forceOpenCohortSelect]);

  // Load scoped registers, feedback, and class timetable once cohort/class is selected
  useEffect(() => {
    async function loadData() {
      if (!learnerProfile || (!learnerToken && !auth.currentUser) || !activeCohort) return;
      setLoading(true);
      const classQuery =
        activeClass?.id && levelResolution.matchedBy !== 'fallback'
          ? `&classId=${encodeURIComponent(activeClass.id)}`
          : '';
      try {
        const [regRes, fbRes, ttRes, qRes] = await Promise.all([
          learnerFetch(`/api/learner/registers?cohortId=${encodeURIComponent(activeCohort.id)}`, learnerToken),
          learnerFetch('/api/learner/feedback', learnerToken),
          learnerFetch(`/api/learner/timetable?cohortId=${encodeURIComponent(activeCohort.id)}${classQuery}`, learnerToken),
          learnerFetch('/api/learner/questionnaire', learnerToken).catch(() => null),
        ]);
        const regJson = await regRes.json();
        const fbJson = await fbRes.json();
        const ttJson = ttRes.ok ? await ttRes.json() : { entries: [] };
        const qJson = qRes && qRes.ok ? await qRes.json().catch(() => null) : null;
        if (regRes.ok) setRegisters(regJson.registers || []);
        if (fbRes.ok) setFeedbackList(fbJson.feedback || []);
        setTimetableEntries(ttJson.entries || []);
        if (qJson?.reactions) {
          setQuestionnaireResponses(qJson.reactions);
        } else if ((!qRes || qRes.status === 503) && auth.currentUser?.uid === learnerProfile.id) {
          const snap = await getDocs(
            query(collection(db, 'studentReactions'), where('learnerDocId', '==', learnerProfile.id))
          ).catch(() => null);
          if (snap) {
            const list = snap.docs
              .map((d) => ({ ...d.data(), id: d.id } as StudentReaction))
              .sort((a, b) =>
                String(b.updatedAt || b.submittedAt || '').localeCompare(
                  String(a.updatedAt || a.submittedAt || '')
                )
              );
            setQuestionnaireResponses(list);
          }
        }
      } catch (err) {
        console.error('Error loading learner dashboard data:', err);
      } finally {
        setLoading(false);
      }
    }
    loadData();
  }, [learnerProfile, learnerToken, activeCohort, activeClass?.id]);

  const handlePasswordChangeSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setPwdError(null);
    setPwdSuccess(null);

    const cleanNewPwd = newPwd.trim();
    const cleanConfirmPwd = confirmPwd.trim();

    if (cleanNewPwd === '123456789') {
      setPwdError('New password cannot be the default initial password (123456789).');
      return;
    }
    if (cleanNewPwd.length < 6) {
      setPwdError('New password must be at least 6 characters.');
      return;
    }
    if (cleanNewPwd !== cleanConfirmPwd) {
      setPwdError('New passwords do not match.');
      return;
    }

    setSavingPwd(true);
    try {
      await changeLearnerPassword(cleanNewPwd, currentPwd);
      setPwdSuccess('Password updated successfully.');
      setCurrentPwd('');
      setNewPwd('');
      setConfirmPwd('');
      setTimeout(() => {
        setShowPasswordModal(false);
        setPwdSuccess(null);
      }, 1200);
    } catch (err: any) {
      setPwdError(err.message || 'Could not update password');
    } finally {
      setSavingPwd(false);
    }
  };

  // Check if register already submitted today
  const todaySubmission = registers.find((r) => r.date === nairobiToday);

  // Calculate totals and metrics
  const totalSubmissions = registers.length;
  const presentCount = registers.filter((r) => r.status === 'present').length;
  const lateCount = registers.filter((r) => r.status === 'late').length;

  const excellentCount = registers.filter((r) => r.understandingLevel === 'excellent').length;
  const goodCount = registers.filter((r) => r.understandingLevel === 'good').length;
  const fairCount = registers.filter((r) => r.understandingLevel === 'fair').length;
  const needsSupportCount = registers.filter((r) => r.understandingLevel === 'needs_support').length;

  // Curriculum & Syllabus coverage (resolves class snapshot + timetable aliases + multi-topic coveredTopics[])
  const activeCurriculumSnapshot =
    activeClass?.curriculumSnapshot?.learningAreas?.length
      ? activeClass.curriculumSnapshot
      : activeCohort?.curriculumSnapshot || activeClass?.curriculumSnapshot;

  const syllabusCoverage = useMemo(
    () =>
      computeSyllabusCoverage({
        curriculumSnapshot: activeCurriculumSnapshot,
        timetableEntries,
        registers,
        maxReferenceDate: activeCohortWindow?.maxAllowedRegisterDate || nairobiToday,
      }),
    [
      activeCurriculumSnapshot,
      timetableEntries,
      registers,
      activeCohortWindow?.maxAllowedRegisterDate,
      nairobiToday,
    ]
  );

  const totalCohortTopics = syllabusCoverage.totalCount;
  const coveredTopicIds = useMemo(
    () => new Set(syllabusCoverage.coveredTopics.map((t) => t.topicId)),
    [syllabusCoverage.coveredTopics]
  );
  const uniqueTopicsCovered = syllabusCoverage.coveredCount;
  const progressPercent = syllabusCoverage.coveragePct;

  const openSyllabusChecker = () => {
    setShowRoadmap(true);
    setCoverageError(null);
    if (syllabusCoverage.uncoveredCount > 0) {
      setSyllabusFilter('uncovered');
    } else {
      setSyllabusFilter('all');
    }
    setTimeout(() => {
      const el = document.getElementById('syllabus-coverage-checker');
      if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 60);
  };

  const clampDateToCohortWindow = (candidateDate?: string | null): string => {
    const fallback =
      defaultPreviousRegDate ||
      activeCohortWindow?.maxAllowedRegisterDate ||
      nairobiToday;
    if (!candidateDate || !/^\d{4}-\d{2}-\d{2}$/.test(candidateDate)) {
      return fallback;
    }
    if (activeCohortWindow?.startDate && candidateDate < activeCohortWindow.startDate) {
      return activeCohortWindow.startDate;
    }
    const maxDate = activeCohortWindow?.maxAllowedRegisterDate || nairobiToday;
    if (candidateDate > maxDate) {
      return maxDate;
    }
    return candidateDate;
  };

  const toggleSyllabusTopicSelection = (item: SyllabusTopicCoverageItem) => {
    setCoverageError(null);
    setCoverageSuccess(null);
    setSelectedSyllabusTopicIds((prev) => {
      const exists = prev.includes(item.topicId);
      const next = exists ? prev.filter((id) => id !== item.topicId) : [...prev, item.topicId];
      if (!exists && item.scheduledDate) {
        setCoverageDate((current) => current || clampDateToCohortWindow(item.scheduledDate));
        if (prev.length === 0) {
          setCoverageDate(clampDateToCohortWindow(item.scheduledDate));
        }
      }
      return next;
    });
  };

  const submitSyllabusCoverageUpdate = async (params: {
    topicsToSave: Array<{
      topicId: string;
      topicTitle: string;
      learningAreaId?: string;
      learningAreaTitle?: string;
      moduleId?: string;
      moduleTitle?: string;
      topicDescription?: string;
      understandingLevel?: UnderstandingLevel;
    }>;
    targetDate: string;
    attendanceStatus: 'present' | 'late';
    understanding: UnderstandingLevel;
  }) => {
    if (!activeCohort || !learnerProfile) return false;
    const { topicsToSave, targetDate, attendanceStatus, understanding } = params;

    if (topicsToSave.length === 0) {
      setCoverageError('Please select at least one uncovered topic first.');
      return false;
    }
    if (!targetDate || !/^\d{4}-\d{2}-\d{2}$/.test(targetDate)) {
      setCoverageError('Please select a valid register date.');
      return false;
    }
    if (activeCohortWindow?.startDate && targetDate < activeCohortWindow.startDate) {
      setCoverageError(
        `Selected date (${targetDate}) is before ${activeCohort.name} started on ${activeCohortWindow.startDate}.`
      );
      return false;
    }
    const maxAllowed = activeCohortWindow?.maxAllowedRegisterDate || nairobiToday;
    if (targetDate > maxAllowed) {
      setCoverageError(
        cohortHasEnded
          ? `Training ended on ${activeCohortWindow?.endDate}. Choose a date between ${activeCohortWindow?.startDate || 'start'} and ${activeCohortWindow?.endDate}.`
          : `Selected date (${targetDate}) cannot be after ${nairobiToday}.`
      );
      return false;
    }

    setSavingCoverage(true);
    setCoverageError(null);
    setCoverageSuccess(null);

    try {
      const res = await learnerFetch('/api/learner/syllabus-coverage', learnerToken, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          cohortId: activeCohort.id,
          date: targetDate,
          status: attendanceStatus,
          understandingLevel: understanding,
          topics: topicsToSave,
        }),
      });

      const rawText = await res.text();
      let json: any = {};
      try {
        json = rawText ? JSON.parse(rawText) : {};
      } catch {
        json = { error: `Unexpected server response (HTTP ${res.status})` };
      }

      if (res.status === 503 && auth.currentUser && auth.currentUser.uid === learnerProfile.id) {
        const docId = `reg_${activeCohort.id}_${learnerProfile.id}_${targetDate}`;
        const savedReg = await runTransaction(db, async (tx) => {
          const ref = doc(db, 'dailyRegisters', docId);
          const snap = await tx.get(ref);

          const normalizedIncoming: CoveredTopicEntry[] = topicsToSave.slice(0, 30).map((t) => ({
            topicId: String(t.topicId).slice(0, 128),
            topicTitle: String(t.topicTitle).trim().slice(0, 128),
            ...(t.learningAreaId ? { learningAreaId: String(t.learningAreaId).slice(0, 128) } : {}),
            ...(t.learningAreaTitle ? { learningAreaTitle: String(t.learningAreaTitle).slice(0, 128) } : {}),
            ...(t.moduleId ? { moduleId: String(t.moduleId).slice(0, 128) } : {}),
            ...(t.moduleTitle ? { moduleTitle: String(t.moduleTitle).slice(0, 128) } : {}),
            ...(t.topicDescription ? { topicDescription: String(t.topicDescription).slice(0, 512) } : {}),
            understandingLevel: t.understandingLevel || understanding,
          }));

          if (snap.exists()) {
            const existing = snap.data() as DailyRegister;
            if (existing.status === 'absent' || existing.status === 'excused') {
              throw new Error(
                `A teacher marked you ${existing.status.toUpperCase()} on ${targetDate}. Contact your teacher to update that date.`
              );
            }
            const existingEntries = getRegisterCoveredTopics(existing);
            const mergedMap = new Map<string, CoveredTopicEntry>();
            for (const ex of existingEntries) {
              const key = ex.topicId ? `id:${ex.topicId}` : `title:${normalizeTopicKey(ex.topicTitle)}`;
              mergedMap.set(key, ex);
            }
            for (const inc of normalizedIncoming) {
              const idKey = `id:${inc.topicId}`;
              const titleKey = `title:${normalizeTopicKey(inc.topicTitle)}`;
              let foundKey: string | null = mergedMap.has(idKey) ? idKey : null;
              if (!foundKey) {
                for (const [k, v] of mergedMap.entries()) {
                  if (k === titleKey || normalizeTopicKey(v.topicTitle) === normalizeTopicKey(inc.topicTitle)) {
                    foundKey = k;
                    break;
                  }
                }
              }
              if (foundKey) {
                mergedMap.set(foundKey, { ...mergedMap.get(foundKey)!, ...inc });
              } else if (mergedMap.size < 30) {
                mergedMap.set(idKey, inc);
              }
            }
            const mergedList = Array.from(mergedMap.values()).slice(0, 30);
            const primary = normalizedIncoming[0] || mergedList[0];
            const areas = Array.from(
              new Set(mergedList.map((t) => String(t.learningAreaTitle || '').trim()).filter(Boolean))
            );
            const updatedDoc: Record<string, any> = {
              ...existing,
              status: existing.status === 'present' || existing.status === 'late' ? existing.status : attendanceStatus,
              didStudy: true,
              nonStudyReason: null,
              learningAreaId: existing.learningAreaId || primary.learningAreaId || null,
              learningAreaTitle: areas.length > 0 ? areas.join(', ').slice(0, 128) : existing.learningAreaTitle || null,
              moduleId: existing.moduleId || primary.moduleId || null,
              moduleTitle: existing.moduleTitle || primary.moduleTitle || null,
              topicId: primary.topicId,
              topicTitle: formatCompactTopicTitle(mergedList.map((t) => t.topicTitle)),
              topicDescription: primary.topicDescription || existing.topicDescription || null,
              coveredTopics: mergedList,
              understandingLevel: understanding,
              timestamp: existing.timestamp || new Date().toISOString(),
            };
            tx.set(ref, updatedDoc);
            return updatedDoc as DailyRegister;
          }

          const primary = normalizedIncoming[0];
          const areas = Array.from(
            new Set(normalizedIncoming.map((t) => String(t.learningAreaTitle || '').trim()).filter(Boolean))
          );
          const newDoc: Record<string, any> = {
            id: docId,
            cohortId: activeCohort.id,
            cohortCode: activeCohort.code || 'COHORT',
            levelId: activeLevel?.id || activeClass?.levelId || activeMembership?.levelId || learnerProfile.levelId || null,
            levelName: activeLevel?.name || activeClass?.levelName || activeMembership?.levelName || learnerProfile.levelName || null,
            classId: activeClass?.id || activeMembership?.classId || learnerProfile.classId || null,
            className: activeClass?.name || activeMembership?.className || learnerProfile.className || null,
            learnerDocId: learnerProfile.id,
            learnerId: learnerProfile.digitalId || learnerProfile.learnerId || learnerProfile.username || learnerProfile.id,
            learnerName: learnerProfile.fullName || 'Learner',
            date: targetDate,
            timestamp: new Date().toISOString(),
            status: attendanceStatus,
            didStudy: true,
            nonStudyReason: null,
            verificationStatus: 'pending_verification',
            learningAreaId: primary.learningAreaId || null,
            learningAreaTitle: areas.length > 0 ? areas.join(', ').slice(0, 128) : null,
            moduleId: primary.moduleId || null,
            moduleTitle: primary.moduleTitle || null,
            topicId: primary.topicId,
            topicTitle: formatCompactTopicTitle(normalizedIncoming.map((t) => t.topicTitle)),
            topicDescription: primary.topicDescription || null,
            coveredTopics: normalizedIncoming,
            understandingLevel: understanding,
            reflectionLearned: null,
            reflectionActivity: null,
            reflectionDifficult: null,
            reflectionTeacherExplain: null,
            correctionHistory: [],
          };
          tx.set(ref, newDoc);
          return newDoc as DailyRegister;
        });

        setRegisters((prev) => {
          const filtered = prev.filter((item) => item.id !== savedReg.id);
          return [savedReg, ...filtered].sort((a, b) => (b.date || '').localeCompare(a.date || ''));
        });
        setCoverageSuccess(
          `Saved ${topicsToSave.length} topic(s) as covered with ${understanding.replace('_', ' ')} understanding on ${targetDate}!`
        );
        return true;
      }

      if (!res.ok) {
        throw new Error(json?.error || `Failed to save syllabus coverage (HTTP ${res.status})`);
      }

      const savedReg: DailyRegister | undefined = json.register;
      if (savedReg) {
        setRegisters((prev) => {
          const filtered = prev.filter((item) => item.id !== savedReg.id);
          return [savedReg, ...filtered].sort((a, b) => (b.date || '').localeCompare(a.date || ''));
        });
      }
      setCoverageSuccess(
        json?.message ||
          `Saved ${topicsToSave.length} topic(s) as covered and updated ${targetDate} register!`
      );
      return true;
    } catch (err: any) {
      setCoverageError(err.message || 'Could not update syllabus coverage.');
      return false;
    } finally {
      setSavingCoverage(false);
    }
  };

  const handleSaveSelectedUncoveredTopics = async () => {
    const selectedItems = syllabusCoverage.topics.filter((t) =>
      selectedSyllabusTopicIds.includes(t.topicId)
    );
    const chosenDate = clampDateToCohortWindow(coverageDate);
    const ok = await submitSyllabusCoverageUpdate({
      topicsToSave: selectedItems.map((t) => ({
        topicId: t.topicId,
        topicTitle: t.topicTitle,
        learningAreaId: t.learningAreaId,
        learningAreaTitle: t.learningAreaTitle,
        moduleId: t.moduleId,
        moduleTitle: t.moduleTitle,
        topicDescription: t.topicDescription,
        understandingLevel: coverageUnderstanding,
      })),
      targetDate: chosenDate,
      attendanceStatus: coverageStatus,
      understanding: coverageUnderstanding,
    });
    if (ok) {
      setSelectedSyllabusTopicIds([]);
    }
  };

  const displayedRegisters = showAllHistory ? registers : registers.slice(0, 10);

  return (
    <div className="flex-1 flex flex-col lg:flex-row relative w-full">
      {/* Left Student Welcome & Actions Panel (matching Teacher Navigation sidebar) */}
      <aside
        className={`w-full ${
          sidebarCollapsed ? 'lg:w-20' : 'lg:w-72 xl:w-80'
        } bg-gradient-to-b from-emerald-900 via-emerald-800 to-emerald-950 text-white border-b lg:border-b-0 lg:border-r border-emerald-950/60 shrink-0 flex flex-col justify-between transition-all duration-200 ease-in-out lg:sticky lg:top-16 lg:z-20 lg:h-[calc(100vh-4rem)] lg:overflow-y-auto`}
      >
        <div className={sidebarCollapsed ? 'p-3 lg:px-2 lg:py-4 space-y-3' : 'p-4 space-y-4'}>
          <div
            className={`flex items-center ${
              sidebarCollapsed ? 'justify-between lg:justify-center' : 'justify-between'
            } px-1`}
          >
            <p
              className={`text-xs font-bold tracking-wider text-emerald-200/80 uppercase ${
                sidebarCollapsed ? 'lg:hidden' : ''
              }`}
            >
              Student Portal
            </p>
            <button
              type="button"
              onClick={toggleSidebarCollapsed}
              title={sidebarCollapsed ? 'Expand student sidebar' : 'Collapse student sidebar'}
              aria-label={sidebarCollapsed ? 'Expand student sidebar' : 'Collapse student sidebar'}
              className="min-h-[44px] inline-flex items-center space-x-1.5 px-2.5 py-1.5 rounded-xl text-emerald-100 hover:text-white hover:bg-emerald-700/60 transition-colors text-xs font-semibold cursor-pointer"
            >
              {sidebarCollapsed ? (
                <>
                  <PanelLeftOpen className="w-4 h-4" />
                  <span className="lg:hidden">Expand Details</span>
                </>
              ) : (
                <>
                  <PanelLeftClose className="w-4 h-4" />
                  <span className="lg:hidden">Collapse Details</span>
                </>
              )}
            </button>
          </div>

          {/* Mobile Quick Primary Register Strip when collapsed on <lg */}
          {sidebarCollapsed && (
            <div className="lg:hidden flex flex-wrap items-center gap-2">
              {activeCohort && activeCohort.status === 'active' && (
                cohortHasEnded ? (
                  <button
                    type="button"
                    onClick={() => openRegisterForDate(defaultPreviousRegDate)}
                    className="flex-1 min-h-[44px] py-2 px-3 rounded-xl font-black text-xs sm:text-sm flex items-center justify-center gap-1.5 shadow-sm cursor-pointer bg-amber-400 text-slate-950"
                  >
                    <History className="w-4 h-4 shrink-0" />
                    <span>MARK PREVIOUS REGISTER</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => openRegisterForDate(nairobiToday)}
                    className={`flex-1 min-h-[44px] py-2 px-3 rounded-xl font-black text-xs sm:text-sm flex items-center justify-center gap-1.5 shadow-sm cursor-pointer ${
                      todaySubmission
                        ? 'bg-white text-emerald-900'
                        : 'bg-amber-400 text-slate-950'
                    }`}
                  >
                    <Calendar className="w-4 h-4 shrink-0" />
                    <span>{todaySubmission ? "View Today's Register" : "MARK TODAY'S REGISTER"}</span>
                  </button>
                )
              )}
              <button
                type="button"
                onClick={() => setShowIdCardModal(true)}
                className="min-h-[44px] px-3 py-2 rounded-xl bg-emerald-800/80 border border-white/20 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <CreditCard className="w-4 h-4 text-sky-200" />
                <span>ID Card</span>
              </button>
              {certificateEligible && activeCohort && (
                <button
                  type="button"
                  onClick={() => setShowCertificateModal(true)}
                  className="min-h-[44px] px-3 py-2 rounded-xl bg-amber-400 text-slate-950 text-xs font-black inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Award className="w-4 h-4 shrink-0" />
                  <span>Certificate</span>
                </button>
              )}
            </div>
          )}

          {/* Welcome Box Card (hidden when collapsed) */}
          <div
            className={`${
              sidebarCollapsed ? 'hidden' : 'block'
            } bg-emerald-950/45 border border-emerald-600/40 rounded-2xl p-3.5 sm:p-4 text-white shadow-md relative overflow-hidden space-y-3`}
          >
            <div className="absolute -right-8 -top-8 w-36 h-36 bg-white/10 rounded-full blur-2xl pointer-events-none" />

            <div className="relative z-10 flex items-center space-x-3">
              <div className="bg-white p-1 rounded-xl shadow-xs shrink-0">
                <SchoolLogo className="w-10 h-10 sm:w-11 sm:h-11" />
              </div>
              <div className="min-w-0">
                <div className="inline-flex items-center space-x-1 px-2 py-0.5 bg-white/15 rounded-full text-xs font-semibold ring-1 ring-white/20">
                  <Sparkles className="w-3 h-3 text-amber-300 shrink-0" />
                  <span className="truncate">Sangurur SDLR</span>
                </div>
                <h1 className="text-base sm:text-lg font-black tracking-tight leading-snug mt-1 truncate">
                  Welcome, {learnerProfile?.fullName}!
                </h1>
              </div>
            </div>

            <div className="relative z-10 bg-black/20 border border-white/15 rounded-xl p-3 text-xs sm:text-sm space-y-1.5 text-emerald-100">
              <p className="flex justify-between gap-2">
                <span className="text-emerald-200/80 shrink-0">Digital ID:</span>
                <strong className="text-white font-mono truncate">{learnerProfile?.learnerId}</strong>
              </p>
              <p className="flex justify-between gap-2">
                <span className="text-emerald-200/80 shrink-0">Cohort:</span>
                <strong className="text-white text-right truncate">
                  {activeCohort?.name || 'No Cohort Assigned'}
                  {activeCohort?.code ? ` (${activeCohort.code})` : ''}
                </strong>
              </p>
              {(activeLevel || activeClass || learnerProfile?.levelName || learnerProfile?.className) && (
                <>
                  <p className="flex justify-between gap-2">
                    <span className="text-emerald-200/80 shrink-0">Level:</span>
                    <span className="text-amber-200 font-semibold text-right truncate">
                      {activeLevel?.name || activeClass?.levelName || learnerProfile?.levelName || '—'}
                    </span>
                  </p>
                  <p className="flex justify-between gap-2">
                    <span className="text-emerald-200/80 shrink-0">Class:</span>
                    <strong className="text-white text-right truncate">
                      {activeClass?.name || learnerProfile?.className || '—'}
                    </strong>
                  </p>
                </>
              )}
              <p className="flex justify-between gap-2">
                <span className="text-emerald-200/80 shrink-0">Programme:</span>
                <span className="text-white/95 font-medium text-right truncate">
                  {activeCohort?.programme || '—'}
                </span>
              </p>
              {classesInActiveCohort.length > 1 && (
                <div className="pt-1 border-t border-white/10">
                  <select
                    value={activeClass?.id || ''}
                    onChange={(e) => setActiveClassId(e.target.value)}
                    className="w-full min-h-[40px] px-2.5 py-1.5 bg-black/30 border border-white/20 rounded-lg text-sm sm:text-xs font-semibold text-white outline-none"
                    aria-label="Select class stream"
                  >
                    {classesInActiveCohort.map((cls) => (
                      <option key={cls.id} value={cls.id} className="text-slate-900">
                        {cls.levelName} → {cls.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>

            {/* Prominent Daily Register Action */}
            <div className="relative z-10 pt-1">
              {!activeCohort ? (
                <div className="bg-white/15 border border-white/25 rounded-xl p-3 text-sm text-amber-100">
                  No active cohort is assigned to your account yet. Please contact your class teacher.
                </div>
              ) : activeCohort.status !== 'active' ? (
                <div className="bg-white/15 border border-white/25 rounded-xl p-3 text-sm text-amber-100">
                  This cohort is archived. Daily register submissions are closed.
                </div>
              ) : cohortHasEnded ? (
                <div className="bg-white/15 border border-white/25 rounded-xl p-3 space-y-2.5">
                  <div className="flex items-center space-x-1.5 text-amber-200 text-xs font-bold uppercase tracking-wider">
                    <History className="w-4 h-4 text-amber-300 shrink-0" />
                    <span>Training Ended ({activeCohortWindow?.endDate})</span>
                  </div>
                  <p className="text-xs text-emerald-100 leading-relaxed">
                    There is no register for today ({nairobiToday}). Training ran from{' '}
                    <strong className="text-white">{activeCohortWindow?.startDate || 'start'}</strong> to{' '}
                    <strong className="text-white">{activeCohortWindow?.endDate}</strong> — you can mark or update previous registers.
                  </p>
                  <button
                    type="button"
                    onClick={() => openRegisterForDate(defaultPreviousRegDate)}
                    className="w-full min-h-[46px] py-2.5 px-4 bg-amber-400 hover:bg-amber-300 text-slate-950 font-black rounded-xl shadow-lg transition-all flex items-center justify-center space-x-2 text-sm ring-2 ring-amber-300/40 cursor-pointer"
                  >
                    <History className="w-4 h-4 text-slate-950 shrink-0" />
                    <span>MARK PREVIOUS REGISTER</span>
                    <ChevronRight className="w-4 h-4 shrink-0" />
                  </button>
                </div>
              ) : todaySubmission ? (
                <div className="bg-white/15 border border-white/25 rounded-xl p-3 space-y-2">
                  <div className="flex items-center space-x-1.5 text-emerald-200 text-xs font-bold uppercase tracking-wider">
                    <CheckCircle2 className="w-4 h-4 text-emerald-300 shrink-0" />
                    <span>Register Submitted Today</span>
                  </div>
                  <p className="text-sm font-black text-white">
                    Status: {todaySubmission.status.toUpperCase()}
                    {todaySubmission.didStudy === false ? ' (DID NOT STUDY)' : ''}
                  </p>
                  <p className="text-xs text-emerald-100 line-clamp-2">
                    {todaySubmission.didStudy === false
                      ? `Reason: ${todaySubmission.nonStudyReason || 'Did not study'}`
                      : `Area/Topic: ${todaySubmission.topicTitle || 'Session Recorded'}`}
                  </p>
                  <div className="flex flex-col sm:grid sm:grid-cols-2 lg:flex lg:flex-col gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => openRegisterForDate(nairobiToday)}
                      className="w-full min-h-[44px] text-sm bg-white text-emerald-900 font-bold px-3 py-2 rounded-xl shadow-xs hover:bg-emerald-50 transition text-center cursor-pointer"
                    >
                      View Today’s Register
                    </button>
                    <button
                      type="button"
                      onClick={() => openRegisterForDate(nairobiYesterday)}
                      className="w-full min-h-[44px] text-sm bg-black/25 hover:bg-black/35 text-white border border-white/25 font-bold px-3 py-2 rounded-xl transition flex items-center justify-center space-x-1.5 cursor-pointer"
                    >
                      <History className="w-4 h-4 shrink-0" />
                      <span>Mark Previous Day</span>
                    </button>
                  </div>
                </div>
              ) : (
                <div className="flex flex-col sm:grid sm:grid-cols-2 lg:flex lg:flex-col gap-2">
                  <button
                    type="button"
                    onClick={() => openRegisterForDate(nairobiToday)}
                    className="w-full min-h-[46px] py-3 px-4 bg-amber-400 hover:bg-amber-300 text-slate-950 font-black rounded-xl shadow-lg transition-all flex items-center justify-center space-x-2 text-sm ring-2 ring-amber-300/40 cursor-pointer"
                  >
                    <Calendar className="w-4 h-4 text-slate-950 shrink-0" />
                    <span>MARK TODAY'S REGISTER</span>
                    <ChevronRight className="w-4 h-4 shrink-0" />
                  </button>
                  <button
                    type="button"
                    onClick={() => openRegisterForDate(nairobiYesterday)}
                    className="w-full min-h-[44px] text-sm bg-black/25 hover:bg-black/35 text-white border border-white/25 font-bold px-3 py-2 rounded-xl transition flex items-center justify-center space-x-1.5 cursor-pointer"
                  >
                    <History className="w-4 h-4 text-amber-300 shrink-0" />
                    <span>Mark / Update Previous Day</span>
                  </button>
                </div>
              )}
            </div>
          </div>

          {/* Student Quick Actions Navigation */}
          <nav
            className={
              sidebarCollapsed
                ? 'hidden lg:flex lg:flex-col lg:items-center space-y-2'
                : 'grid grid-cols-1 xs:grid-cols-3 lg:grid-cols-1 gap-1.5 lg:space-y-1 lg:gap-0'
            }
          >
            {sidebarCollapsed && activeCohort && activeCohort.status === 'active' && (
              <button
                type="button"
                onClick={() =>
                  openRegisterForDate(cohortHasEnded ? defaultPreviousRegDate : nairobiToday)
                }
                title={
                  cohortHasEnded
                    ? 'Mark Previous Register'
                    : todaySubmission
                    ? "View Today's Register"
                    : "Mark Today's Register"
                }
                className={`w-11 h-11 rounded-xl flex items-center justify-center transition-all shadow-xs cursor-pointer ${
                  !cohortHasEnded && todaySubmission
                    ? 'bg-white text-emerald-900 hover:bg-emerald-50'
                    : 'bg-amber-400 text-slate-950 hover:bg-amber-300'
                }`}
              >
                {cohortHasEnded ? (
                  <History className="w-5 h-5" />
                ) : todaySubmission ? (
                  <CheckCircle2 className="w-5 h-5" />
                ) : (
                  <Calendar className="w-5 h-5" />
                )}
              </button>
            )}

            {assignedCohorts.length > 0 && (
              <button
                type="button"
                onClick={() => setShowCohortModal(true)}
                title={
                  assignedCohorts.length > 1
                    ? `Switch Cohort (${assignedCohorts.length})`
                    : 'View Cohort Details'
                }
                className={`w-full min-h-[44px] flex items-center ${
                  sidebarCollapsed ? 'lg:w-11 lg:h-11 lg:justify-center lg:px-0' : 'space-x-2.5 px-3 py-2.5'
                } rounded-xl text-left text-xs sm:text-sm font-semibold text-emerald-50 bg-white/5 lg:bg-transparent hover:bg-emerald-700/60 hover:text-white transition-all cursor-pointer`}
              >
                <Layers className="w-4 h-4 text-emerald-200 shrink-0" />
                <span className={`truncate ${sidebarCollapsed ? 'lg:hidden' : ''}`}>
                  {assignedCohorts.length > 1
                    ? `Switch Cohort (${assignedCohorts.length})`
                    : 'Cohort Details'}
                </span>
              </button>
            )}

            <button
              type="button"
              onClick={() => setShowIdCardModal(true)}
              title="My Digital ID Card"
              className={`w-full min-h-[44px] flex items-center ${
                sidebarCollapsed ? 'lg:w-11 lg:h-11 lg:justify-center lg:px-0' : 'space-x-2.5 px-3 py-2.5'
              } rounded-xl text-left text-xs sm:text-sm font-semibold text-emerald-50 bg-white/5 lg:bg-transparent hover:bg-emerald-700/60 hover:text-white transition-all cursor-pointer`}
            >
              <CreditCard className="w-4 h-4 text-sky-200 shrink-0" />
              <span className={`truncate ${sidebarCollapsed ? 'lg:hidden' : ''}`}>
                My Digital ID Card
              </span>
            </button>

            {totalCohortTopics > 0 && (
              <button
                type="button"
                onClick={openSyllabusChecker}
                title="Check Syllabus Coverage"
                className={`w-full min-h-[44px] flex items-center ${
                  sidebarCollapsed ? 'lg:w-11 lg:h-11 lg:justify-center lg:px-0' : 'space-x-2.5 px-3 py-2.5'
                } rounded-xl text-left text-xs sm:text-sm font-semibold text-emerald-50 bg-white/5 lg:bg-transparent hover:bg-emerald-700/60 hover:text-white transition-all cursor-pointer`}
              >
                <ListChecks className="w-4 h-4 text-emerald-200 shrink-0" />
                <span className={`truncate ${sidebarCollapsed ? 'lg:hidden' : ''}`}>
                  Syllabus Coverage
                  {syllabusCoverage.uncoveredCount > 0 ? ` (${syllabusCoverage.uncoveredCount})` : ''}
                </span>
              </button>
            )}

            {certificateEligible && activeCohort && (
              <button
                type="button"
                onClick={() => setShowCertificateModal(true)}
                title="My Completion Certificate"
                className={`w-full min-h-[44px] flex items-center ${
                  sidebarCollapsed ? 'lg:w-11 lg:h-11 lg:justify-center lg:px-0' : 'space-x-2.5 px-3 py-2.5'
                } rounded-xl text-left text-xs sm:text-sm font-semibold text-amber-100 bg-white/5 lg:bg-transparent hover:bg-emerald-700/60 hover:text-white transition-all cursor-pointer`}
              >
                <Award className="w-4 h-4 text-amber-300 shrink-0" />
                <span className={`truncate ${sidebarCollapsed ? 'lg:hidden' : ''}`}>
                  My Certificate
                </span>
              </button>
            )}

            {activeCohort && (
              <button
                type="button"
                onClick={() => setShowQuestionnaireModal(true)}
                title="Bootcamp Questionnaire"
                className={`w-full min-h-[44px] flex items-center ${
                  sidebarCollapsed ? 'lg:w-11 lg:h-11 lg:justify-center lg:px-0' : 'space-x-2.5 px-3 py-2.5'
                } rounded-xl text-left text-xs sm:text-sm font-semibold text-emerald-50 bg-white/5 lg:bg-transparent hover:bg-emerald-700/60 hover:text-white transition-all cursor-pointer`}
              >
                <ClipboardCheck className="w-4 h-4 text-teal-200 shrink-0" />
                <span className={`truncate ${sidebarCollapsed ? 'lg:hidden' : ''}`}>
                  Bootcamp Questionnaire
                </span>
              </button>
            )}

            <button
              type="button"
              onClick={() => setShowPasswordModal(true)}
              title="Change Password"
              className={`w-full min-h-[44px] flex items-center ${
                sidebarCollapsed ? 'lg:w-11 lg:h-11 lg:justify-center lg:px-0' : 'space-x-2.5 px-3 py-2.5'
              } rounded-xl text-left text-xs sm:text-sm font-semibold text-emerald-50 bg-white/5 lg:bg-transparent hover:bg-emerald-700/60 hover:text-white transition-all cursor-pointer`}
            >
              <KeyRound className="w-4 h-4 text-amber-300 shrink-0" />
              <span className={`truncate ${sidebarCollapsed ? 'lg:hidden' : ''}`}>
                Change Password
              </span>
            </button>
          </nav>
        </div>

        {/* Institutional Footer matching Teacher Sidebar */}
        <div
          className={`${
            sidebarCollapsed ? 'hidden lg:flex lg:justify-center lg:px-2' : 'hidden lg:flex space-x-2.5 px-4'
          } py-3 border-t border-emerald-700/60 text-sm text-emerald-100 items-center`}
        >
          <div className="bg-white p-0.5 rounded-lg border border-emerald-600/40 shrink-0">
            <SchoolLogo className={sidebarCollapsed ? 'w-9 h-9' : 'w-10 h-10'} />
          </div>
          <div className={`min-w-0 space-y-0.5 ${sidebarCollapsed ? 'lg:hidden' : ''}`}>
            <p className="text-sm font-bold text-white truncate">Sangurur Comprehensive</p>
            <p className="text-xs text-emerald-200 font-medium">Think, Code, Change the World</p>
            <p className="text-xs text-emerald-300/80">Africa/Nairobi (EAT)</p>
          </div>
        </div>
      </aside>

      {/* Main Student Content Area */}
      <div className="flex-1 min-w-0 p-3 sm:p-5 md:p-6 xl:p-8">
        <div className="w-full max-w-[1600px] mx-auto space-y-5 sm:space-y-6">
        {cohortLoadError && (
          <div className="p-4 bg-rose-50 border border-rose-200 rounded-2xl text-sm text-rose-800 flex items-center space-x-2">
            <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
            <span>{cohortLoadError}</span>
          </div>
        )}

      {/* Grid: 3 Main Cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4 sm:gap-5">
        {/* Card 1: Today's Status & Attendance Rate */}
        <div className="bg-white rounded-2xl p-5 border border-slate-200 shadow-xs space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold uppercase text-slate-600 tracking-wider">
              {cohortHasEnded ? 'Cohort Attendance' : "Today's Attendance"}
            </span>
            <Clock className="w-4 h-4 text-emerald-600" />
          </div>

          <div className="flex items-baseline flex-wrap gap-2">
            <span className="text-2xl font-black text-slate-900">
              {cohortHasEnded
                ? 'ENDED'
                : todaySubmission
                ? todaySubmission.status.toUpperCase()
                : 'PENDING'}
            </span>
            <span className="text-sm text-slate-500 font-medium">
              {cohortHasEnded
                ? `(Ended ${activeCohortWindow?.endDate})`
                : `(${nairobiToday})`}
            </span>
          </div>

          <p className="text-sm text-slate-600">
            {cohortHasEnded
              ? `No register for today (${nairobiToday}) — training ended on ${activeCohortWindow?.endDate}. Mark or update any previous register from ${activeCohortWindow?.startDate || 'start'} to ${activeCohortWindow?.endDate}.`
              : todaySubmission
              ? 'Your attendance has been logged and sent to your teacher for review.'
              : 'Please mark your register for today before class begins.'}
          </p>

          <div className="pt-2 border-t border-slate-100 flex flex-wrap justify-between gap-2 text-sm text-slate-600 font-semibold">
            <span>Marked: {totalSubmissions}</span>
            <span className="text-emerald-700">Present: {presentCount}</span>
            <span className="text-amber-700">Late: {lateCount}</span>
            {registerDaysSummary && (
              <a
                href="#unmarked-register-days"
                className={`font-bold hover:underline ${
                  registerDaysSummary.unmarkedDaysCount > 0 ? 'text-rose-700' : 'text-emerald-700'
                }`}
              >
                Unmarked: {registerDaysSummary.unmarkedDaysCount}
              </a>
            )}
          </div>
        </div>

        {/* Card 2: Curriculum / Syllabus Coverage */}
        <div className="bg-white rounded-2xl p-5 border border-slate-200 shadow-xs space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold uppercase text-slate-600 tracking-wider">
              Syllabus Coverage
            </span>
            <BookOpen className="w-4 h-4 text-blue-600" />
          </div>

          <div className="flex items-baseline flex-wrap gap-2">
            <span className="text-2xl font-black text-slate-900">{progressPercent}%</span>
            <span className="text-sm text-slate-500 font-medium">
              ({uniqueTopicsCovered} of {totalCohortTopics} Topics)
            </span>
            {totalCohortTopics > 0 && (
              <span
                className={`px-2 py-0.5 rounded-full text-xs font-extrabold ${
                  syllabusCoverage.uncoveredCount === 0
                    ? 'bg-emerald-100 text-emerald-800'
                    : 'bg-amber-100 text-amber-900'
                }`}
              >
                {syllabusCoverage.uncoveredCount === 0
                  ? 'All Covered'
                  : `${syllabusCoverage.uncoveredCount} Uncovered`}
              </span>
            )}
          </div>

          <div className="w-full bg-slate-100 h-2.5 rounded-full overflow-hidden">
            <div
              className="bg-gradient-to-r from-emerald-600 to-blue-600 h-full rounded-full transition-all duration-500"
              style={{ width: `${progressPercent}%` }}
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs sm:text-sm text-slate-600 truncate">
              {activeCurriculumSnapshot?.curriculumTitle || 'Class Syllabus'}
            </p>
            {totalCohortTopics > 0 && (
              <button
                type="button"
                onClick={() => {
                  if (showRoadmap) setShowRoadmap(false);
                  else openSyllabusChecker();
                }}
                className="min-h-[36px] px-3 py-1.5 rounded-xl bg-blue-700 hover:bg-blue-800 text-white text-xs font-extrabold shrink-0 inline-flex items-center space-x-1 transition cursor-pointer"
              >
                <ListChecks className="w-3.5 h-3.5" />
                <span>{showRoadmap ? 'Hide Syllabus Check' : 'Check & Update Syllabus'}</span>
              </button>
            )}
          </div>
        </div>

        {/* Card 3: Understanding Level Breakdown */}
        <div className="bg-white rounded-2xl p-4 sm:p-5 border border-slate-200 shadow-xs space-y-3 md:col-span-2 xl:col-span-1">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold uppercase text-slate-600 tracking-wider">
              My Understanding
            </span>
            <TrendingUp className="w-4 h-4 text-teal-600" />
          </div>

          <div className="grid grid-cols-2 xs:grid-cols-4 xl:grid-cols-2 2xl:grid-cols-4 gap-2 pt-1 text-center">
            <div className="bg-emerald-50 border border-emerald-200 p-2 rounded-xl">
              <Smile className="w-4 h-4 text-emerald-600 mx-auto" />
              <span className="block font-black text-emerald-900 text-base mt-0.5 tabular-nums-sdlr">{excellentCount}</span>
              <span className="text-xs text-emerald-700 font-bold block">Excellent</span>
            </div>

            <div className="bg-blue-50 border border-blue-200 p-2 rounded-xl">
              <CheckCircle2 className="w-4 h-4 text-blue-600 mx-auto" />
              <span className="block font-black text-blue-900 text-base mt-0.5 tabular-nums-sdlr">{goodCount}</span>
              <span className="text-xs text-blue-700 font-bold block">Good</span>
            </div>

            <div className="bg-amber-50 border border-amber-200 p-2 rounded-xl">
              <Meh className="w-4 h-4 text-amber-600 mx-auto" />
              <span className="block font-black text-amber-900 text-base mt-0.5 tabular-nums-sdlr">{fairCount}</span>
              <span className="text-xs text-amber-700 font-bold block">Fair</span>
            </div>

            <div className="bg-rose-50 border border-rose-200 p-2 rounded-xl">
              <Frown className="w-4 h-4 text-rose-600 mx-auto" />
              <span className="block font-black text-rose-900 text-base mt-0.5 tabular-nums-sdlr">{needsSupportCount}</span>
              <span className="text-xs text-rose-700 font-bold block">Support</span>
            </div>
          </div>
        </div>
      </div>

      {/* Grade 6+ Learner Certificate Card (Visible only to Grade 6 and upwards) */}
      {certificateEligible && activeCohort && learnerProfile && (
        <div className="bg-gradient-to-r from-emerald-900 via-teal-800 to-blue-900 rounded-2xl p-5 text-white shadow-md border border-emerald-700/60 flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="flex items-start space-x-3.5 min-w-0">
            <div className="w-12 h-12 rounded-2xl bg-amber-400/20 border border-amber-300/40 flex items-center justify-center shrink-0">
              <Award className="w-6 h-6 text-amber-300" />
            </div>
            <div className="min-w-0 space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="px-2.5 py-0.5 rounded-full bg-amber-400 text-slate-950 text-xs font-black uppercase tracking-wide">
                  Official Certificate Ready
                </span>
                {learnerProfile.grade && (
                  <span className="px-2 py-0.5 rounded-full bg-white/15 border border-white/25 text-xs font-bold">
                    {learnerProfile.grade}
                  </span>
                )}
              </div>
              <h3 className="text-base sm:text-lg font-black tracking-tight">
                Certificate of Participation — Digital Skills Development Programme
              </h3>
              <p className="text-xs sm:text-sm text-emerald-100">
                Awarded to <strong className="text-white">{configuredCertificateName}</strong> &bull; of{' '}
                <strong className="text-white">{configuredCertificateSchool}</strong>
              </p>
            </div>
          </div>

          <div className="flex flex-col xs:flex-row items-stretch sm:items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setShowCertificateModal(true)}
              className="min-h-[44px] px-4 py-2 bg-white hover:bg-emerald-50 text-emerald-950 font-bold rounded-xl text-sm inline-flex items-center justify-center space-x-1.5 shadow-xs transition cursor-pointer"
            >
              <Eye className="w-4 h-4 text-emerald-700 shrink-0" />
              <span>View Certificate</span>
            </button>
            <button
              type="button"
              disabled={downloadingCertPdf}
              onClick={async () => {
                setDownloadingCertPdf(true);
                try {
                  await generateBootcampCertificatePDF(learnerProfile, activeCohort, undefined, {
                    schoolName: configuredCertificateSchool,
                    institutionName,
                    institutionMotto: schoolSettings?.schoolMotto || 'THINK, CODE, CHANGE THE WORLD',
                  });
                } finally {
                  setDownloadingCertPdf(false);
                }
              }}
              className="min-h-[44px] px-4 py-2 bg-amber-400 hover:bg-amber-300 disabled:opacity-60 text-slate-950 font-black rounded-xl text-sm inline-flex items-center justify-center space-x-1.5 shadow-sm transition cursor-pointer"
            >
              <Download className="w-4 h-4 shrink-0" />
              <span>{downloadingCertPdf ? 'Downloading...' : 'Download PDF'}</span>
            </button>
          </div>
        </div>
      )}

      {/* Bootcamp Experience & Feelings Questionnaire Card */}
      {activeCohort && learnerProfile && (() => {
        const activeReaction =
          questionnaireResponses.find((r) => r.cohortId === activeCohort.id) || null;
        const ratingLabel = activeReaction
          ? BOOTCAMP_RATING_OPTIONS.find((o) => o.value === activeReaction.bootcampRating)?.label ||
            activeReaction.bootcampRating
          : null;
        return (
          <div className="bg-white rounded-2xl p-5 border border-teal-200 shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div className="flex items-start space-x-3.5 min-w-0">
              <div className="w-12 h-12 rounded-2xl bg-teal-50 border border-teal-200 flex items-center justify-center shrink-0">
                <ClipboardCheck className="w-6 h-6 text-teal-700" />
              </div>
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className={`px-2.5 py-0.5 rounded-full text-xs font-extrabold uppercase tracking-wide ${
                      activeReaction
                        ? 'bg-emerald-100 text-emerald-900 border border-emerald-200'
                        : 'bg-amber-100 text-amber-900 border border-amber-200'
                    }`}
                  >
                    {activeReaction ? 'Questionnaire Submitted' : 'Learner Feedback Needed'}
                  </span>
                  {ratingLabel && (
                    <span className="px-2.5 py-0.5 rounded-full bg-blue-50 text-blue-800 border border-blue-200 text-xs font-bold">
                      Rated: {ratingLabel}
                    </span>
                  )}
                </div>
                <h3 className="text-base sm:text-lg font-black text-slate-900">
                  Bootcamp Experience &amp; Feelings Questionnaire
                </h3>
                {activeReaction ? (
                  <div className="text-xs sm:text-sm text-slate-600 space-y-1">
                    <p className="line-clamp-2">
                      <strong>How it was:</strong> {activeReaction.howBootcampWas}
                    </p>
                    <p className="text-xs text-slate-500">
                      Feelings: {(activeReaction.feelingTags || []).join(', ') || '—'} &bull;{' '}
                      {activeReaction.fullName} ({activeReaction.grade}, Age {activeReaction.age},{' '}
                      {activeReaction.schoolName})
                    </p>
                  </div>
                ) : (
                  <p className="text-xs sm:text-sm text-slate-600">
                    Share how the {activeCohort.name} bootcamp was, how you felt, and enter your full names, grade, age, and school at the end.
                  </p>
                )}
              </div>
            </div>

            <button
              type="button"
              onClick={() => setShowQuestionnaireModal(true)}
              className={`min-h-[44px] px-5 py-2.5 font-black rounded-xl text-sm inline-flex items-center justify-center space-x-2 shadow-xs shrink-0 transition cursor-pointer ${
                activeReaction
                  ? 'bg-slate-900 hover:bg-slate-800 text-white'
                  : 'bg-teal-700 hover:bg-teal-800 text-white'
              }`}
            >
              <ClipboardCheck className="w-4 h-4 shrink-0" />
              <span>{activeReaction ? 'View / Edit Questionnaire' : 'Complete Questionnaire'}</span>
            </button>
          </div>
        );
      })()}

      {/* Days the Learner Did Not Mark the Register */}
      {activeCohort && registerDaysSummary && registerDaysSummary.totalTrainingDays > 0 && (
        <div
          id="unmarked-register-days"
          className={`bg-white rounded-2xl p-5 border shadow-xs space-y-4 ${
            registerDaysSummary.unmarkedDaysCount > 0
              ? 'border-amber-200'
              : 'border-emerald-200'
          }`}
        >
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-start space-x-3 min-w-0">
              <div
                className={`w-11 h-11 rounded-2xl flex items-center justify-center shrink-0 border ${
                  registerDaysSummary.unmarkedDaysCount > 0
                    ? 'bg-amber-50 border-amber-200 text-amber-700'
                    : 'bg-emerald-50 border-emerald-200 text-emerald-700'
                }`}
              >
                {registerDaysSummary.unmarkedDaysCount > 0 ? (
                  <CalendarX2 className="w-5 h-5" />
                ) : (
                  <CheckCircle2 className="w-5 h-5" />
                )}
              </div>
              <div className="min-w-0 space-y-0.5">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="text-base font-extrabold text-slate-900">
                    Days Not Marked in Register
                  </h3>
                  <span
                    className={`px-2.5 py-0.5 rounded-full text-xs font-extrabold tabular-nums-sdlr ${
                      registerDaysSummary.unmarkedDaysCount > 0
                        ? 'bg-rose-100 text-rose-900 border border-rose-200'
                        : 'bg-emerald-100 text-emerald-900 border border-emerald-200'
                    }`}
                  >
                    {registerDaysSummary.unmarkedDaysCount} Unmarked Day
                    {registerDaysSummary.unmarkedDaysCount === 1 ? '' : 's'}
                  </span>
                </div>
                <p className="text-xs sm:text-sm text-slate-600 tabular-nums-sdlr">
                  {activeCohort.name}: {registerDaysSummary.markedDaysCount} of{' '}
                  {registerDaysSummary.totalTrainingDays} training days marked (
                  {registerDaysSummary.startDate} to {registerDaysSummary.endDate})
                </p>
              </div>
            </div>

            {registerDaysSummary.unmarkedDaysCount > 9 && (
              <button
                type="button"
                onClick={() => setShowAllUnmarkedDays((prev) => !prev)}
                className="min-h-[40px] px-3 py-1.5 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-xs font-bold text-slate-700 shrink-0 self-start sm:self-auto cursor-pointer"
              >
                {showAllUnmarkedDays
                  ? 'Show Recent 9'
                  : `Show All ${registerDaysSummary.unmarkedDaysCount} Unmarked Days`}
              </button>
            )}
          </div>

          {registerDaysSummary.unmarkedDaysCount === 0 ? (
            <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-sm text-emerald-900 font-semibold">
              Great job! You have marked your register for all {registerDaysSummary.totalTrainingDays}{' '}
              training days in {activeCohort.name}.
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-2.5">
              {(showAllUnmarkedDays
                ? registerDaysSummary.unmarkedDays
                : registerDaysSummary.unmarkedDays.slice(0, 9)
              ).map((day) => (
                <div
                  key={day.date}
                  className="p-3 rounded-xl border border-amber-200/90 bg-amber-50/40 flex items-center justify-between gap-3"
                >
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex items-center gap-1.5">
                      <span className="text-sm font-black text-slate-900 tabular-nums-sdlr">
                        {day.date}
                      </span>
                      <span className="px-2 py-0.5 rounded-md bg-white border border-amber-200 text-xs font-bold text-amber-900">
                        {day.isToday ? 'Today' : day.shortWeekday}
                      </span>
                    </div>
                    <p className="text-xs text-slate-600 truncate">
                      {day.scheduledTopic
                        ? `${day.scheduledArea ? `${day.scheduledArea}: ` : ''}${day.scheduledTopic}`
                        : `${day.weekday} session • Not marked`}
                    </p>
                  </div>

                  {activeCohort.status === 'active' && (
                    <button
                      type="button"
                      onClick={() => openRegisterForDate(day.date)}
                      className="min-h-[38px] px-3 py-1.5 bg-amber-400 hover:bg-amber-300 text-slate-950 font-extrabold rounded-xl text-xs shrink-0 transition shadow-2xs cursor-pointer"
                    >
                      Mark
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Interactive Syllabus Coverage Check & Update Panel */}
      {showRoadmap && totalCohortTopics > 0 && (() => {
        const filteredSyllabusTopics = syllabusCoverage.topics.filter((t) => {
          if (syllabusFilter === 'uncovered') return !t.isCovered;
          if (syllabusFilter === 'covered') return t.isCovered;
          return true;
        });

        const groupedByArea = new Map<string, SyllabusTopicCoverageItem[]>();
        for (const item of filteredSyllabusTopics) {
          const areaKey = item.learningAreaTitle || 'Syllabus Topics';
          const arr = groupedByArea.get(areaKey) || [];
          arr.push(item);
          groupedByArea.set(areaKey, arr);
        }

        const effectiveCoverageDate = clampDateToCohortWindow(coverageDate);
        const existingRegisterOnCoverageDate = registers.find(
          (r) => r.date === effectiveCoverageDate
        );
        const suggestedDates = Array.from(
          new Set(
            [
              ...syllabusCoverage.topics
                .filter((t) => selectedSyllabusTopicIds.includes(t.topicId) && t.scheduledDate)
                .map((t) => clampDateToCohortWindow(t.scheduledDate)),
              ...(registerDaysSummary?.unmarkedDays.slice(0, 3).map((d) => d.date) || []),
            ].filter(Boolean)
          )
        ).slice(0, 5);

        const understandingOptions: Array<{
          value: UnderstandingLevel;
          label: string;
          activeClass: string;
        }> = [
          {
            value: 'excellent',
            label: 'Excellent',
            activeClass: 'border-emerald-600 bg-emerald-50 text-emerald-900 ring-1 ring-emerald-500',
          },
          {
            value: 'good',
            label: 'Good',
            activeClass: 'border-blue-600 bg-blue-50 text-blue-900 ring-1 ring-blue-500',
          },
          {
            value: 'fair',
            label: 'Fair',
            activeClass: 'border-amber-500 bg-amber-50 text-amber-900 ring-1 ring-amber-400',
          },
          {
            value: 'needs_support',
            label: 'Needs Support',
            activeClass: 'border-rose-600 bg-rose-50 text-rose-900 ring-1 ring-rose-500',
          },
        ];

        return (
          <div
            id="syllabus-coverage-checker"
            className="bg-white rounded-2xl border border-blue-200 shadow-xs p-5 space-y-4"
          >
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 pb-3">
              <div>
                <h3 className="text-base sm:text-lg font-extrabold text-slate-900 flex flex-wrap items-center gap-2">
                  <ListChecks className="w-5 h-5 text-blue-700 shrink-0" />
                  <span>
                    Syllabus Coverage Check &amp; Update —{' '}
                    {activeCurriculumSnapshot?.curriculumTitle || activeCohort?.programme || 'Class Syllabus'}
                  </span>
                </h3>
                <p className="text-xs sm:text-sm text-slate-600 mt-0.5">
                  Check if your syllabus coverage is up to date. If any topics you studied are marked{' '}
                  <strong>Uncovered</strong>, tick them below, choose the register date and your{' '}
                  <strong>Level of Understanding</strong>, and click <strong>Save as Covered</strong> to update that day&apos;s register and your reports.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowRoadmap(false)}
                className="min-h-[38px] px-3 py-1.5 rounded-xl border border-slate-200 text-xs font-bold text-slate-600 hover:bg-slate-50 self-start sm:self-auto cursor-pointer"
              >
                Close
              </button>
            </div>

            {/* Coverage Status Banner */}
            <div
              className={`p-3.5 rounded-xl border flex flex-col sm:flex-row sm:items-center justify-between gap-2 ${
                syllabusCoverage.uncoveredCount === 0
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                  : 'bg-amber-50 border-amber-200 text-amber-950'
              }`}
            >
              <div className="text-sm font-semibold">
                {syllabusCoverage.uncoveredCount === 0 ? (
                  <span>
                    Syllabus coverage is complete! All {syllabusCoverage.totalCount} topics are marked Covered. You can still update your understanding level on any topic below.
                  </span>
                ) : (
                  <span>
                    <strong>{syllabusCoverage.uncoveredCount} uncovered topic(s)</strong> out of{' '}
                    {syllabusCoverage.totalCount}. Tick any topics you have already covered and save them to a register date.
                  </span>
                )}
              </div>
              <span className="px-2.5 py-1 rounded-full bg-white border border-slate-200 text-xs font-black text-slate-900 shrink-0 self-start sm:self-auto">
                {syllabusCoverage.coveredCount}/{syllabusCoverage.totalCount} Covered ({progressPercent}%)
              </span>
            </div>

            {coverageError && (
              <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-sm text-rose-800 flex items-center gap-2">
                <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
                <span>{coverageError}</span>
              </div>
            )}
            {coverageSuccess && (
              <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-xl text-sm text-emerald-900 font-bold flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                <span>{coverageSuccess}</span>
              </div>
            )}

            {/* Filter & Quick Select Controls */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  onClick={() => setSyllabusFilter('uncovered')}
                  className={`min-h-[38px] px-3 py-1.5 rounded-xl text-xs font-extrabold border transition cursor-pointer ${
                    syllabusFilter === 'uncovered'
                      ? 'bg-amber-600 text-white border-amber-600'
                      : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  Uncovered ({syllabusCoverage.uncoveredCount})
                </button>
                <button
                  type="button"
                  onClick={() => setSyllabusFilter('covered')}
                  className={`min-h-[38px] px-3 py-1.5 rounded-xl text-xs font-extrabold border transition cursor-pointer ${
                    syllabusFilter === 'covered'
                      ? 'bg-emerald-700 text-white border-emerald-700'
                      : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  Covered ({syllabusCoverage.coveredCount})
                </button>
                <button
                  type="button"
                  onClick={() => setSyllabusFilter('all')}
                  className={`min-h-[38px] px-3 py-1.5 rounded-xl text-xs font-extrabold border transition cursor-pointer ${
                    syllabusFilter === 'all'
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  All Topics ({syllabusCoverage.totalCount})
                </button>
              </div>

              {syllabusCoverage.uncoveredCount > 0 && activeCohort?.status === 'active' && (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      const allUncoveredIds = syllabusCoverage.uncoveredTopics.map((t) => t.topicId);
                      setSelectedSyllabusTopicIds(allUncoveredIds);
                      const firstWithDate = syllabusCoverage.uncoveredTopics.find((t) => t.scheduledDate);
                      if (firstWithDate?.scheduledDate) {
                        setCoverageDate(clampDateToCohortWindow(firstWithDate.scheduledDate));
                      }
                    }}
                    className="min-h-[36px] px-3 py-1 rounded-lg bg-blue-50 hover:bg-blue-100 text-blue-800 border border-blue-200 text-xs font-bold cursor-pointer"
                  >
                    Select All Uncovered
                  </button>
                  {selectedSyllabusTopicIds.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setSelectedSyllabusTopicIds([])}
                      className="min-h-[36px] px-3 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold cursor-pointer"
                    >
                      Clear ({selectedSyllabusTopicIds.length})
                    </button>
                  )}
                </div>
              )}
            </div>

            {/* Selection Action Bar when topics are ticked */}
            {selectedSyllabusTopicIds.length > 0 && activeCohort?.status === 'active' && (
              <div className="bg-blue-50/80 border-2 border-blue-300 rounded-2xl p-4 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-sm font-black text-blue-950">
                    {selectedSyllabusTopicIds.length} Topic{selectedSyllabusTopicIds.length === 1 ? '' : 's'} Ticked to Save as Covered
                  </p>
                  <span className="text-xs font-bold text-blue-800 bg-white px-2.5 py-1 rounded-lg border border-blue-200">
                    {existingRegisterOnCoverageDate
                      ? `Updates existing ${effectiveCoverageDate} register`
                      : `Creates register & marks ${effectiveCoverageDate}`}
                  </span>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="space-y-2">
                    <label className="block text-xs font-extrabold uppercase text-slate-700">
                      1. Register Date to Update *
                    </label>
                    <input
                      type="date"
                      value={effectiveCoverageDate}
                      min={activeCohortWindow?.startDate || undefined}
                      max={activeCohortWindow?.maxAllowedRegisterDate || nairobiToday}
                      onChange={(e) => setCoverageDate(e.target.value)}
                      className="w-full min-h-[42px] px-3 py-2 bg-white border border-blue-300 rounded-xl text-sm font-bold text-slate-900 outline-none focus:ring-2 focus:ring-blue-600"
                    />
                    {suggestedDates.length > 0 && (
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-xs font-semibold text-slate-600">Quick dates:</span>
                        {suggestedDates.map((d) => (
                          <button
                            key={d}
                            type="button"
                            onClick={() => setCoverageDate(d)}
                            className={`px-2 py-0.5 rounded-md text-xs font-bold border cursor-pointer ${
                              effectiveCoverageDate === d
                                ? 'bg-blue-700 text-white border-blue-700'
                                : 'bg-white text-blue-800 border-blue-200 hover:bg-blue-100'
                            }`}
                          >
                            {d}
                          </button>
                        ))}
                      </div>
                    )}
                    {!existingRegisterOnCoverageDate && (
                      <div className="flex items-center gap-2 pt-1">
                        <span className="text-xs font-bold text-slate-700">Attendance Status:</span>
                        <button
                          type="button"
                          onClick={() => setCoverageStatus('present')}
                          className={`px-2.5 py-1 rounded-lg text-xs font-bold border cursor-pointer ${
                            coverageStatus === 'present'
                              ? 'bg-emerald-700 text-white border-emerald-700'
                              : 'bg-white text-slate-700 border-slate-200'
                          }`}
                        >
                          Present
                        </button>
                        <button
                          type="button"
                          onClick={() => setCoverageStatus('late')}
                          className={`px-2.5 py-1 rounded-lg text-xs font-bold border cursor-pointer ${
                            coverageStatus === 'late'
                              ? 'bg-amber-600 text-white border-amber-600'
                              : 'bg-white text-slate-700 border-slate-200'
                          }`}
                        >
                          Late
                        </button>
                      </div>
                    )}
                  </div>

                  <div className="space-y-2">
                    <label className="block text-xs font-extrabold uppercase text-slate-700">
                      2. Level of Understanding *
                    </label>
                    <div className="grid grid-cols-2 gap-2">
                      {understandingOptions.map((opt) => (
                        <button
                          key={opt.value}
                          type="button"
                          onClick={() => setCoverageUnderstanding(opt.value)}
                          className={`min-h-[42px] px-3 py-2 rounded-xl border-2 text-xs font-extrabold transition cursor-pointer ${
                            coverageUnderstanding === opt.value
                              ? opt.activeClass
                              : 'border-slate-200 bg-white text-slate-700 hover:border-slate-300'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                <div className="flex justify-end">
                  <button
                    type="button"
                    disabled={savingCoverage}
                    onClick={handleSaveSelectedUncoveredTopics}
                    className="min-h-[44px] px-5 py-2.5 bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 text-white font-black rounded-xl text-sm inline-flex items-center space-x-2 shadow-sm transition cursor-pointer"
                  >
                    <CheckCircle2 className="w-4 h-4 shrink-0" />
                    <span>
                      {savingCoverage
                        ? 'Saving to Register & Reports...'
                        : 'Save as Covered & Update Register'}
                    </span>
                  </button>
                </div>
              </div>
            )}

            {/* Topic List Grouped by Learning Area */}
            {filteredSyllabusTopics.length === 0 ? (
              <div className="p-6 text-center bg-slate-50 rounded-xl border border-slate-200 text-sm text-slate-600">
                {syllabusFilter === 'uncovered'
                  ? 'No uncovered topics remaining! Switch to "Covered" or "All Topics" to review covered lessons and understanding levels.'
                  : 'No topics match the selected filter.'}
              </div>
            ) : (
              <div className="space-y-4">
                {Array.from(groupedByArea.entries()).map(([areaTitle, areaTopics], aIdx) => (
                  <div key={areaTitle} className="space-y-2">
                    <h4 className="text-xs sm:text-sm font-extrabold text-emerald-900 uppercase tracking-wider">
                      {aIdx + 1}. {areaTitle} ({areaTopics.length})
                    </h4>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                      {areaTopics.map((item) => {
                        const isChecked = selectedSyllabusTopicIds.includes(item.topicId);
                        const isEditingThis = editingUnderstandingTopicId === item.topicId;
                        const canCheck = !item.isCovered && activeCohort?.status === 'active';
                        return (
                          <div
                            key={item.topicId}
                            className={`rounded-xl border p-3.5 transition space-y-2 ${
                              isChecked
                                ? 'bg-blue-50 border-blue-400 ring-1 ring-blue-400'
                                : item.isCovered
                                ? 'bg-emerald-50/40 border-emerald-200'
                                : 'bg-white border-slate-200 hover:border-blue-300'
                            }`}
                          >
                            <div className="flex items-start justify-between gap-2.5">
                              <label
                                className={`flex items-start gap-2.5 min-w-0 flex-1 ${
                                  canCheck ? 'cursor-pointer' : ''
                                }`}
                              >
                                {!item.isCovered && (
                                  <input
                                    type="checkbox"
                                    disabled={!canCheck}
                                    checked={isChecked}
                                    onChange={() => toggleSyllabusTopicSelection(item)}
                                    className="mt-1 w-4 h-4 rounded border-slate-300 text-blue-700 focus:ring-blue-600 shrink-0 cursor-pointer"
                                  />
                                )}
                                <div className="min-w-0 space-y-0.5">
                                  <p className="text-sm font-bold text-slate-900 leading-snug">
                                    {item.topicTitle}
                                  </p>
                                  <p className="text-xs text-slate-500">
                                    {item.moduleTitle}
                                    {item.scheduledDate
                                      ? ` • Scheduled ${item.scheduledDate}${item.dayOfWeek ? ` (${item.dayOfWeek})` : ''}`
                                      : ''}
                                  </p>
                                  {item.isCovered && item.coveredDates.length > 0 && (
                                    <p className="text-xs font-semibold text-emerald-800">
                                      Covered on {item.coveredDates.join(', ')}
                                    </p>
                                  )}
                                </div>
                              </label>

                              <div className="flex flex-col items-end gap-1 shrink-0">
                                <span
                                  className={`px-2 py-0.5 rounded-full text-xs font-bold ${
                                    item.isCovered
                                      ? 'bg-emerald-100 text-emerald-800'
                                      : 'bg-amber-100 text-amber-900'
                                  }`}
                                >
                                  {item.isCovered ? 'Covered' : 'Uncovered'}
                                </span>
                                {item.isCovered && item.understandingLevel && (
                                  <span className="px-2 py-0.5 rounded-full bg-blue-50 text-blue-800 border border-blue-200 text-[11px] font-bold uppercase">
                                    {item.understandingLevel.replace('_', ' ')}
                                  </span>
                                )}
                              </div>
                            </div>

                            {item.isCovered && activeCohort?.status === 'active' && (
                              <div className="pt-1 border-t border-emerald-200/70">
                                {!isEditingThis ? (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setEditingUnderstandingTopicId(item.topicId);
                                      setEditingUnderstandingLevel(item.understandingLevel || 'good');
                                      setEditingUnderstandingDate(
                                        clampDateToCohortWindow(
                                          item.latestRegisterDate || item.coveredDates[0] || coverageDate
                                        )
                                      );
                                    }}
                                    className="text-xs font-bold text-blue-700 hover:underline inline-flex items-center gap-1 cursor-pointer"
                                  >
                                    <Edit3 className="w-3 h-3" />
                                    <span>Update Understanding Level</span>
                                  </button>
                                ) : (
                                  <div className="bg-white rounded-lg border border-blue-200 p-2.5 space-y-2 mt-1">
                                    <div className="flex flex-wrap items-center justify-between gap-2">
                                      <span className="text-xs font-bold text-slate-700">
                                        Update Understanding ({editingUnderstandingDate})
                                      </span>
                                      {item.coveredDates.length > 1 && (
                                        <select
                                          value={editingUnderstandingDate}
                                          onChange={(e) => setEditingUnderstandingDate(e.target.value)}
                                          className="text-xs font-bold border border-slate-300 rounded-md px-2 py-1"
                                        >
                                          {item.coveredDates.map((d) => (
                                            <option key={d} value={d}>
                                              {d}
                                            </option>
                                          ))}
                                        </select>
                                      )}
                                    </div>
                                    <div className="flex flex-wrap gap-1.5">
                                      {understandingOptions.map((opt) => (
                                        <button
                                          key={opt.value}
                                          type="button"
                                          onClick={() => setEditingUnderstandingLevel(opt.value)}
                                          className={`px-2.5 py-1 rounded-lg border text-xs font-bold cursor-pointer ${
                                            editingUnderstandingLevel === opt.value
                                              ? opt.activeClass
                                              : 'border-slate-200 bg-slate-50 text-slate-700'
                                          }`}
                                        >
                                          {opt.label}
                                        </button>
                                      ))}
                                    </div>
                                    <div className="flex items-center justify-end gap-2">
                                      <button
                                        type="button"
                                        onClick={() => setEditingUnderstandingTopicId(null)}
                                        className="px-2.5 py-1 rounded-lg text-xs font-semibold text-slate-600 hover:bg-slate-100 cursor-pointer"
                                      >
                                        Cancel
                                      </button>
                                      <button
                                        type="button"
                                        disabled={savingCoverage}
                                        onClick={async () => {
                                          const ok = await submitSyllabusCoverageUpdate({
                                            topicsToSave: [
                                              {
                                                topicId: item.topicId,
                                                topicTitle: item.topicTitle,
                                                learningAreaId: item.learningAreaId,
                                                learningAreaTitle: item.learningAreaTitle,
                                                moduleId: item.moduleId,
                                                moduleTitle: item.moduleTitle,
                                                topicDescription: item.topicDescription,
                                                understandingLevel: editingUnderstandingLevel,
                                              },
                                            ],
                                            targetDate: clampDateToCohortWindow(editingUnderstandingDate),
                                            attendanceStatus: 'present',
                                            understanding: editingUnderstandingLevel,
                                          });
                                          if (ok) {
                                            setEditingUnderstandingTopicId(null);
                                          }
                                        }}
                                        className="px-3 py-1 rounded-lg bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 text-white text-xs font-bold cursor-pointer"
                                      >
                                        {savingCoverage ? 'Saving...' : 'Save Level'}
                                      </button>
                                    </div>
                                  </div>
                                )}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        );
      })()}

      {/* My Class Courses Offered */}
      {activeClass && activeClass.coursesOffered && activeClass.coursesOffered.length > 0 && (
        <div className="bg-white rounded-2xl border border-slate-200 shadow-xs p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
            <div>
              <h3 className="text-base font-extrabold text-slate-900 flex items-center space-x-2">
                <GraduationCap className="w-5 h-5 text-blue-700" />
                <span>
                  My Class Courses Offered — {activeClass.name}
                </span>
              </h3>
              <p className="text-sm text-slate-500">
                {activeLevel?.name || activeClass.levelName}
                {activeClass.gradeBand ? ` • ${activeClass.gradeBand}` : ''}
                {activeClass.teacherName ? ` • Facilitator: ${activeClass.teacherName}` : ''}
              </p>
            </div>
            <span className="px-2.5 py-0.5 rounded-full bg-blue-100 text-blue-900 text-xs font-bold">
              {activeClass.coursesOffered.length} Courses Enrolled
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {activeClass.coursesOffered.map((course) => (
              <div
                key={course.id}
                className="p-3.5 rounded-xl border border-slate-200 bg-slate-50/70 space-y-1.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="px-2 py-0.5 rounded bg-blue-50 text-blue-800 border border-blue-200 font-mono font-bold text-xs">
                    {course.code || 'COURSE'}
                  </span>
                  {course.hoursPerWeek && (
                    <span className="text-xs font-semibold text-slate-500">
                      {course.hoursPerWeek}
                    </span>
                  )}
                </div>
                <p className="text-sm font-extrabold text-slate-900 leading-snug">
                  {course.title}
                </p>
                {course.description && (
                  <p className="text-xs text-slate-600 line-clamp-2">
                    {course.description}
                  </p>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Weekly Timetable & Scheduled Topics */}
      {timetableEntries.length > 0 && (() => {
        const timetableRefDate =
          cohortHasEnded && activeCohortWindow?.endDate
            ? activeCohortWindow.endDate
            : nairobiToday;
        const todayAlignment = retrieveDayTimetableLesson({
          entries: timetableEntries,
          dateYmd: timetableRefDate,
        });
        const activeWeek = todayAlignment.matchedWeek || timetableEntries[0];
        const weeksToDisplay = showAllWeeksTimetable ? timetableEntries : [activeWeek];
        const learnerTier = getLearnerEducationTier(
          learnerProfile,
          activeCohort,
          activeClass,
          activeLevel
        );

        return (
          <div className="bg-white rounded-2xl border border-slate-200 shadow-xs p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-100 pb-3">
              <div>
                <h3 className="text-base font-extrabold text-slate-900 flex flex-wrap items-center gap-2">
                  <CalendarDays className="w-5 h-5 text-emerald-700 shrink-0" />
                  <span>
                    Class Weekly Timetable & What Is Taught ({activeWeek.programmeTerm})
                  </span>
                  <span className="px-2 py-0.5 rounded-full bg-blue-100 text-blue-900 text-xs font-bold">
                    {learnerTier.tierLabel}
                    {learnerProfile?.grade ? ` • ${learnerProfile.grade}` : ''}
                  </span>
                </h3>
                <p className="text-sm text-slate-500">
                  Scheduled topics per week for{' '}
                  {activeClass
                    ? `${activeLevel?.name || activeClass.levelName} → ${activeClass.name}`
                    : `${learnerTier.tierLabel} (${activeCohort?.name})`}
                  .
                </p>
              </div>
              {timetableEntries.length > 1 && (
                <button
                  type="button"
                  onClick={() => setShowAllWeeksTimetable((prev) => !prev)}
                  className="text-sm font-bold text-emerald-700 hover:underline flex items-center space-x-1 self-start sm:self-auto"
                >
                  <span>
                    {showAllWeeksTimetable
                      ? 'Show Active Week Only'
                      : `View All ${timetableEntries.length} Weeks`}
                  </span>
                  {showAllWeeksTimetable ? (
                    <ChevronUp className="w-4 h-4" />
                  ) : (
                    <ChevronDown className="w-4 h-4" />
                  )}
                </button>
              )}
            </div>

            {/* Today's / Final Session Auto-Detected Lesson Strip */}
            {todayAlignment.primarySlot && (
              <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div className="space-y-0.5 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="px-2 py-0.5 rounded-full bg-emerald-700 text-white text-xs font-extrabold uppercase">
                      {cohortHasEnded
                        ? `Final ${todayAlignment.weekday} Lesson (${timetableRefDate})`
                        : `${todayAlignment.weekday} Lesson`}
                    </span>
                    <span className="text-xs font-bold text-emerald-900">
                      {todayAlignment.primarySlot.learningArea}
                    </span>
                    {todayAlignment.primarySlot.timeSlot && (
                      <span className="text-xs font-mono text-emerald-700">
                        {todayAlignment.primarySlot.timeSlot}
                      </span>
                    )}
                  </div>
                  <p className="text-sm font-extrabold text-slate-900">
                    {todayAlignment.primarySlot.topicTitle}
                  </p>
                  {todayAlignment.primarySlot.practicalActivity && (
                    <p className="text-xs text-slate-600">
                      Activity: {todayAlignment.primarySlot.practicalActivity}
                    </p>
                  )}
                </div>
                {cohortHasEnded ? (
                  <button
                    type="button"
                    onClick={() => openRegisterForDate(defaultPreviousRegDate)}
                    className="min-h-[40px] px-3.5 py-2 bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold rounded-xl shrink-0 cursor-pointer transition"
                  >
                    Mark / Update Previous Register
                  </button>
                ) : (
                  !todaySubmission && (
                    <button
                      type="button"
                      onClick={() => openRegisterForDate(nairobiToday)}
                      className="min-h-[40px] px-3.5 py-2 bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold rounded-xl shrink-0 cursor-pointer transition"
                    >
                      Mark Register for This Lesson
                    </button>
                  )
                )}
              </div>
            )}

            <div className="space-y-4">
              {weeksToDisplay.map((week) => {
                const isThisWeek = week.startDate <= timetableRefDate && timetableRefDate <= week.endDate;
                return (
                  <div
                    key={week.id}
                    className={`rounded-xl border p-4 space-y-3 ${
                      isThisWeek
                        ? 'border-emerald-300 bg-emerald-50/40'
                        : 'border-slate-200 bg-slate-50/60'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="px-2.5 py-0.5 rounded-full bg-slate-900 text-white text-xs font-black uppercase">
                            Week {week.weekNumber}
                          </span>
                          <span className="text-sm font-semibold text-slate-600">
                            {week.startDate} to {week.endDate}
                          </span>
                          {isThisWeek && (
                            <span className="px-2.5 py-0.5 rounded-full bg-emerald-700 text-white text-xs font-black uppercase">
                              {cohortHasEnded ? 'Final Week' : 'This Week'}
                            </span>
                          )}
                        </div>
                        <h4 className="text-base font-extrabold text-slate-900 mt-1">
                          {week.weekLabel}
                        </h4>
                        {week.weeklyTheme && (
                          <p className="text-sm text-slate-600">{week.weeklyTheme}</p>
                        )}
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 xl:grid-cols-5 gap-2.5">
                      {(week.topics || []).map((slot) => {
                        const isTodaySlot =
                          !cohortHasEnded &&
                          todayAlignment.primarySlot?.id === slot.id &&
                          week.id === activeWeek.id;
                        return (
                          <div
                            key={slot.id}
                            className={`rounded-xl p-3 text-sm space-y-1 shadow-2xs border ${
                              isTodaySlot
                                ? 'bg-emerald-50 border-emerald-400 ring-1 ring-emerald-400'
                                : 'bg-white border-slate-200'
                            }`}
                          >
                            <div className="flex items-center justify-between text-xs font-bold text-emerald-800 uppercase">
                              <span>
                                {slot.dayOfWeek}
                                {isTodaySlot ? ' (Today)' : ''}
                              </span>
                              <span className="font-mono text-slate-500">{slot.timeSlot}</span>
                            </div>
                            <p className="font-bold text-slate-900 leading-snug">{slot.topicTitle}</p>
                            <p className="text-xs text-blue-800 font-semibold">{slot.learningArea}</p>
                            {slot.practicalActivity && (
                              <p className="text-xs text-slate-500 leading-snug">
                                {slot.practicalActivity}
                              </p>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        );
      })()}

      {/* Teacher Guidance / Feedback Section */}
      {feedbackList.length > 0 && (
        <div className="bg-amber-50/70 border border-amber-200 rounded-2xl p-5 space-y-3">
          <div className="flex items-center space-x-2">
            <MessageSquare className="w-4 h-4 text-amber-700" />
            <h3 className="text-base font-extrabold text-amber-950">
              Teacher Feedback & Guidance
            </h3>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {feedbackList.map((fb) => (
              <div
                key={fb.id}
                className="bg-white p-3.5 rounded-xl border border-amber-200 shadow-xs text-sm space-y-1"
              >
                <div className="flex justify-between items-center text-slate-500">
                  <span className="font-bold text-slate-800">{fb.teacherName}</span>
                  <span className="text-xs">
                    {new Date(fb.createdAt).toLocaleDateString('en-KE', { timeZone: 'Africa/Nairobi' })}
                  </span>
                </div>
                <p className="text-slate-700 font-medium">{fb.message}</p>
                {fb.topicTitle && (
                  <p className="text-xs text-emerald-700 font-semibold">
                    Topic: {fb.topicTitle}
                  </p>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Recent Learning Activity Table + Mobile Cards */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
        <div className="p-4 sm:p-5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-base font-extrabold text-slate-900">
              My Learning & Attendance Records ({registers.length})
            </h3>
            <p className="text-xs sm:text-sm text-slate-500">
              History of attendance, topics covered, and self-understanding ratings.
            </p>
          </div>
          {registers.length > 10 && (
            <button
              type="button"
              onClick={() => setShowAllHistory((prev) => !prev)}
              className="min-h-[40px] px-2.5 text-sm font-bold text-emerald-700 hover:underline shrink-0 cursor-pointer"
            >
              {showAllHistory ? 'Show Recent 10' : `Show All (${registers.length})`}
            </button>
          )}
        </div>

        {registers.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-500 space-y-2">
            <GraduationCap className="w-8 h-8 text-slate-300 mx-auto" />
            <p className="font-bold text-slate-700">No registers submitted yet</p>
            <p>
              {cohortHasEnded
                ? `Click "MARK PREVIOUS REGISTER" to log your attendance between ${activeCohortWindow?.startDate || 'start'} and ${activeCohortWindow?.endDate}.`
                : 'Click "MARK TODAY\'S REGISTER" to submit your first session entry!'}
            </p>
          </div>
        ) : (
          <>
            {/* Mobile Card List (< md) */}
            <div className="md:hidden divide-y divide-slate-100">
              {displayedRegisters.map((r) => {
                const canUpdatePreviousDay =
                  activeCohort?.status === 'active' &&
                  r.date < nairobiToday &&
                  r.status !== 'absent' &&
                  r.status !== 'excused';
                return (
                  <div key={r.id} className="p-4 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-extrabold text-slate-900 text-sm tabular-nums-sdlr">
                        {r.date}
                      </span>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span
                          className={`inline-block px-2 py-0.5 rounded-full font-bold uppercase text-xs ${
                            r.status === 'present'
                              ? 'bg-emerald-100 text-emerald-800'
                              : r.status === 'late'
                              ? 'bg-amber-100 text-amber-800'
                              : 'bg-rose-100 text-rose-800'
                          }`}
                        >
                          {r.status}
                        </span>
                        {r.didStudy === false && (
                          <span className="inline-block px-2 py-0.5 rounded-full bg-amber-100 text-amber-900 text-xs font-bold">
                            Did Not Study
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="text-sm text-slate-800">
                      {r.didStudy === false ? (
                        <p className="text-amber-800 font-bold">
                          No Study — {r.nonStudyReason || 'Reason logged'}
                        </p>
                      ) : (
                        <div className="space-y-1">
                          {r.learningAreaTitle && (
                            <span className="inline-block text-xs font-bold uppercase text-emerald-800 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-md">
                              {r.learningAreaTitle}
                            </span>
                          )}
                          <p className="font-semibold text-slate-900">
                            {formatRegisterTopicsDisplay(r)}
                          </p>
                        </div>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div>
                        <span className="text-slate-500 mr-1">Understanding:</span>
                        {r.didStudy === false ? (
                          <span className="font-semibold text-slate-400">N/A</span>
                        ) : (
                          <span className="font-bold text-blue-700 uppercase">
                            {r.understandingLevel ? r.understandingLevel.replace('_', ' ') : '—'}
                          </span>
                        )}
                      </div>
                      <span
                        className={`font-semibold ${
                          r.verificationStatus === 'verified'
                            ? 'text-emerald-700'
                            : r.verificationStatus === 'corrected'
                            ? 'text-blue-700'
                            : 'text-amber-700'
                        }`}
                      >
                        {r.verificationStatus === 'verified'
                          ? 'Verified by Teacher'
                          : r.verificationStatus === 'corrected'
                          ? 'Teacher Corrected'
                          : 'Pending Review'}
                      </span>
                    </div>

                    {r.reflectionLearned && (
                      <p className="text-xs text-slate-600 bg-slate-50 rounded-lg p-2 border border-slate-100">
                        {r.reflectionLearned}
                      </p>
                    )}

                    {canUpdatePreviousDay && (
                      <button
                        type="button"
                        onClick={() => openRegisterForDate(r.date)}
                        className="w-full min-h-[44px] inline-flex items-center justify-center space-x-1.5 px-3 py-2 bg-blue-50 hover:bg-blue-100 text-blue-800 border border-blue-200 rounded-xl text-xs font-bold transition cursor-pointer"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                        <span>{r.topicTitle ? 'Edit Learning' : 'Log Area Learned'}</span>
                      </button>
                    )}
                  </div>
                );
              })}
            </div>

            {/* Desktop Table (>= md) */}
            <div className="hidden md:block sdlr-scroll-x">
              <table className="w-full min-w-[780px] text-left border-collapse text-sm">
                <thead>
                  <tr className="bg-slate-50 text-slate-600 font-bold border-b border-slate-200">
                    <th className="py-3 px-4">Date</th>
                    <th className="py-3 px-4">Attendance</th>
                    <th className="py-3 px-4">Area & Topic Learned</th>
                    <th className="py-3 px-4">Understanding</th>
                    <th className="py-3 px-4">Reflection / Notes</th>
                    <th className="py-3 px-4">Review Status</th>
                    <th className="py-3 px-4 text-right">Previous Day</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-slate-700">
                  {displayedRegisters.map((r) => {
                    const canUpdatePreviousDay =
                      activeCohort?.status === 'active' &&
                      r.date < nairobiToday &&
                      r.status !== 'absent' &&
                      r.status !== 'excused';
                    return (
                      <tr key={r.id} className="hover:bg-slate-50/80 transition">
                        <td className="py-3 px-4 font-semibold text-slate-900 whitespace-nowrap tabular-nums-sdlr">{r.date}</td>
                        <td className="py-3 px-4">
                          <span
                            className={`inline-block px-2 py-0.5 rounded-full font-bold uppercase text-xs ${
                              r.status === 'present'
                                ? 'bg-emerald-100 text-emerald-800'
                                : r.status === 'late'
                                ? 'bg-amber-100 text-amber-800'
                                : 'bg-rose-100 text-rose-800'
                            }`}
                          >
                            {r.status}
                          </span>
                          {r.didStudy === false && (
                            <span className="ml-1 inline-block px-2 py-0.5 rounded-full bg-amber-100 text-amber-900 text-xs font-bold">
                              Did Not Study
                            </span>
                          )}
                        </td>
                        <td className="py-3 px-4 font-medium text-slate-900">
                          {r.didStudy === false ? (
                            <span className="text-amber-800 font-bold">
                              No Study — {r.nonStudyReason || 'Reason logged'}
                            </span>
                          ) : (
                            <div>
                              {r.learningAreaTitle && (
                                <span className="text-xs font-bold uppercase text-emerald-800 bg-emerald-50 border border-emerald-200 px-1.5 py-0.5 rounded-md mr-1.5">
                                  {r.learningAreaTitle}
                                </span>
                              )}
                              <span>{formatRegisterTopicsDisplay(r)}</span>
                            </div>
                          )}
                        </td>
                        <td className="py-3 px-4">
                          {r.didStudy === false ? (
                            <span className="text-xs font-semibold text-slate-400">N/A (No Study)</span>
                          ) : (
                            <span className="font-bold text-blue-700 uppercase">
                              {r.understandingLevel ? r.understandingLevel.replace('_', ' ') : '—'}
                            </span>
                          )}
                        </td>
                        <td className="py-3 px-4 max-w-xs truncate text-slate-600">
                          {r.reflectionLearned || '—'}
                        </td>
                        <td className="py-3 px-4">
                          <span
                            className={`text-xs font-semibold ${
                              r.verificationStatus === 'verified'
                                ? 'text-emerald-700'
                                : r.verificationStatus === 'corrected'
                                ? 'text-blue-700'
                                : 'text-amber-700'
                            }`}
                          >
                            {r.verificationStatus === 'verified'
                              ? 'Verified by Teacher'
                              : r.verificationStatus === 'corrected'
                              ? 'Teacher Corrected'
                              : 'Pending Review'}
                          </span>
                        </td>
                        <td className="py-3 px-4 text-right whitespace-nowrap">
                          {canUpdatePreviousDay ? (
                            <button
                              type="button"
                              onClick={() => openRegisterForDate(r.date)}
                              className="inline-flex items-center space-x-1 px-2.5 py-1 bg-blue-50 hover:bg-blue-100 text-blue-800 border border-blue-200 rounded-lg text-xs font-bold transition cursor-pointer"
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                              <span>{r.topicTitle ? 'Edit Learning' : 'Log Area Learned'}</span>
                            </button>
                          ) : (
                            <span className="text-xs text-slate-400">—</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>

      {/* Cohort Selector Modal */}
      {showCohortModal && (
        <CohortSelectModal
          onClose={activeCohort ? () => setShowCohortModal(false) : undefined}
          onSelected={(cohort, chosenClass) => {
            setActiveCohort(cohort);
            if (chosenClass) {
              setActiveClassId(chosenClass.id);
            } else {
              const chosenMem = assignedMemberships.find((m) => m.cohortId === cohort.id) || null;
              const resolved = resolveLearnerLevelAndClass({
                learner: learnerProfile,
                membership: chosenMem,
                cohort,
                levels: assignedLevels,
                classes: assignedClasses,
              });
              setActiveClassId(
                resolved.resolvedClass && resolved.matchedBy !== 'fallback'
                  ? resolved.resolvedClass.id
                  : ''
              );
            }
            setShowCohortModal(false);
            if (onCohortSelected) onCohortSelected();
          }}
        />
      )}

      {/* Daily Register Modal */}
      {showRegisterModal && activeCohort && learnerProfile && (
        <DailyRegisterModal
          cohort={activeCohort}
          cohortLevel={activeLevel}
          cohortClass={levelResolution.matchedBy !== 'fallback' ? activeClass : null}
          cohortMembership={activeMembership}
          learner={learnerProfile}
          existingSubmission={todaySubmission}
          allRegisters={registers}
          initialDate={registerModalDate}
          onClose={() => setShowRegisterModal(false)}
          onOpenSyllabusChecker={openSyllabusChecker}
          onSuccess={(savedReg) => {
            setRegisters((prev) => {
              const filtered = prev.filter((item) => item.id !== savedReg.id);
              return [savedReg, ...filtered].sort((a, b) =>
                (b.date || '').localeCompare(a.date || '')
              );
            });
            setShowRegisterModal(false);
          }}
        />
      )}

      {/* Voluntary Change Password Modal */}
      {showPasswordModal && (
        <div
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs overflow-y-auto flex items-end sm:items-center justify-center p-2 sm:p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white rounded-2xl max-w-md w-full shadow-2xl border border-slate-200 overflow-hidden flex flex-col max-h-[92dvh] my-auto">
            <div className="bg-emerald-800 px-4 py-3.5 sm:p-5 text-white flex items-center justify-between gap-2 shrink-0">
              <div className="flex items-center space-x-2 min-w-0">
                <KeyRound className="w-5 h-5 text-amber-300 shrink-0" />
                <h3 className="font-extrabold text-base truncate">Update Private Password</h3>
              </div>
              <button
                type="button"
                onClick={() => setShowPasswordModal(false)}
                aria-label="Close password modal"
                className="min-w-[44px] min-h-[44px] -mr-2 inline-flex items-center justify-center rounded-xl text-white/80 hover:text-white hover:bg-white/10 shrink-0 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handlePasswordChangeSubmit} className="p-4 sm:p-6 space-y-4 overflow-y-auto flex-1 min-h-0">
              {pwdError && (
                <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-sm text-rose-800">
                  {pwdError}
                </div>
              )}
              {pwdSuccess && (
                <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-xl text-sm text-emerald-800 font-bold">
                  {pwdSuccess}
                </div>
              )}

              <div>
                <label className="block text-sm font-bold text-slate-700 mb-1">
                  Current Password *
                </label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-3.5 pointer-events-none" />
                  <input
                    type={showPwdFields ? 'text' : 'password'}
                    required
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    autoComplete="current-password"
                    value={currentPwd}
                    onChange={(e) => setCurrentPwd(e.target.value)}
                    className="w-full min-h-[44px] pl-9 pr-12 py-2.5 border border-slate-300 rounded-xl text-base sm:text-sm outline-none focus:ring-2 focus:ring-emerald-600"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPwdFields((prev) => !prev)}
                    aria-label={showPwdFields ? 'Hide passwords' : 'Show passwords'}
                    className="absolute inset-y-0 right-0 w-11 flex items-center justify-center text-slate-500 hover:text-slate-700 cursor-pointer"
                  >
                    {showPwdFields ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-sm font-bold text-slate-700 mb-1">
                  New Private Password *
                </label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-3.5 pointer-events-none" />
                  <input
                    type={showPwdFields ? 'text' : 'password'}
                    required
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    autoComplete="new-password"
                    placeholder="At least 6 characters"
                    value={newPwd}
                    onChange={(e) => setNewPwd(e.target.value)}
                    className="w-full min-h-[44px] pl-9 pr-12 py-2.5 border border-slate-300 rounded-xl text-base sm:text-sm outline-none focus:ring-2 focus:ring-emerald-600"
                  />
                </div>
              </div>

              <div>
                <label className="block text-sm font-bold text-slate-700 mb-1">
                  Confirm New Password *
                </label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-3.5 pointer-events-none" />
                  <input
                    type={showPwdFields ? 'text' : 'password'}
                    required
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    autoComplete="new-password"
                    value={confirmPwd}
                    onChange={(e) => setConfirmPwd(e.target.value)}
                    className="w-full min-h-[44px] pl-9 pr-12 py-2.5 border border-slate-300 rounded-xl text-base sm:text-sm outline-none focus:ring-2 focus:ring-emerald-600"
                  />
                </div>
              </div>

              <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowPasswordModal(false)}
                  className="w-full sm:w-auto min-h-[44px] py-2 px-4 text-sm text-slate-600 hover:bg-slate-100 rounded-xl font-semibold cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingPwd}
                  className="w-full sm:w-auto min-h-[44px] py-2.5 px-5 bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 text-white font-bold rounded-xl text-sm shadow-xs cursor-pointer"
                >
                  {savingPwd ? 'Updating...' : 'Save Password'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      {/* Digital Learner ID Card Modal */}
      {showIdCardModal && learnerProfile && (
        <DigitalIdCardModal
          learner={learnerProfile}
          cohortName={
            activeCohort ? `${activeCohort.name} (${activeCohort.code})` : 'Sangurur Comprehensive School'
          }
          onClose={() => setShowIdCardModal(false)}
        />
      )}
      {/* Grade 6+ Learner Certificate Preview & Download Modal */}
      {showCertificateModal && certificateEligible && activeCohort && learnerProfile && (
        <CertificateModal
          learner={learnerProfile}
          cohort={activeCohort}
          schoolSettings={schoolSettings}
          onClose={() => setShowCertificateModal(false)}
        />
      )}
      {/* Bootcamp Questionnaire Modal */}
      {showQuestionnaireModal && activeCohort && learnerProfile && (
        <BootcampQuestionnaireModal
          learner={learnerProfile}
          cohort={activeCohort}
          assignedCohorts={assignedCohorts}
          existingReactions={questionnaireResponses}
          onClose={() => setShowQuestionnaireModal(false)}
          onSuccess={(savedReaction) => {
            setQuestionnaireResponses((prev) => {
              const filtered = prev.filter((r) => r.id !== savedReaction.id);
              return [savedReaction, ...filtered];
            });
            setShowQuestionnaireModal(false);
          }}
        />
      )}
        </div>
      </div>
    </div>
  );
};
