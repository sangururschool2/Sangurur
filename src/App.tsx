import React, { useState, useEffect, useRef } from 'react';
import { AuthProvider, useAuth } from './context/AuthContext';
import { Header } from './components/common/Header';
import { Sidebar, TeacherTab } from './components/common/Sidebar';
import { LoginView } from './components/auth/LoginView';
import { LearnerDashboard } from './components/learner/LearnerDashboard';
import { FirstLoginModal } from './components/learner/FirstLoginModal';

import { TeacherDashboard } from './components/teacher/TeacherDashboard';
import { CohortsView } from './components/teacher/CohortsView';
import { LearnerManagementView } from './components/teacher/LearnerManagementView';
import { CurriculumLibraryView } from './components/teacher/CurriculumLibraryView';
import { AttendanceRegisterView } from './components/teacher/AttendanceRegisterView';
import { LearningProgressView } from './components/teacher/LearningProgressView';
import { UnderstandingAnalyticsView } from './components/teacher/UnderstandingAnalyticsView';
import { ReportsView, ReportType } from './components/teacher/ReportsView';
import { SettingsView } from './components/teacher/SettingsView';
import { WeeklyTimetableView } from './components/teacher/WeeklyTimetableView';

import {
  getCohorts,
  getCohortLevels,
  getCohortClasses,
  getWeeklyTimetables,
  getLearners,
  getCurricula,
  getDailyRegisters,
  verifyDailyRegister,
  getTeachers,
  getStudentReactions,
  purgeLegacyDemoRecordsIfAdmin,
  invalidateAllDataCaches,
} from './services/dataService';
import { firebaseProjectId, firestoreDatabaseId } from './services/firebase';
import { isLearnerInCohort } from './utils/cohortUtils';
import {
  Cohort,
  CohortLevel,
  CohortClass,
  WeeklyTimetableEntry,
  Learner,
  Curriculum,
  DailyRegister,
  Teacher,
  StudentReaction,
} from './types';
import { School, Loader2, AlertTriangle, RefreshCw, ExternalLink } from 'lucide-react';

const MainApplication: React.FC = () => {
  const { role, teacherProfile, teacherToken, learnerProfile, firebaseUser, loading } = useAuth();

  // Active teacher tab & mobile drawer
  const [currentTab, setCurrentTab] = useState<TeacherTab>('dashboard');
  const [mobileMenuOpen, setMobileMenuOpen] = useState<boolean>(false);

  // Shared application state
  const [cohorts, setCohorts] = useState<Cohort[]>([]);
  const [cohortLevels, setCohortLevels] = useState<CohortLevel[]>([]);
  const [cohortClasses, setCohortClasses] = useState<CohortClass[]>([]);
  const [weeklyTimetables, setWeeklyTimetables] = useState<WeeklyTimetableEntry[]>([]);
  const [learners, setLearners] = useState<Learner[]>([]);
  const [curricula, setCurricula] = useState<Curriculum[]>([]);
  const [registers, setRegisters] = useState<DailyRegister[]>([]);
  const [teachers, setTeachers] = useState<Teacher[]>([]);
  const [studentReactions, setStudentReactions] = useState<StudentReaction[]>([]);
  const [dataLoading, setDataLoading] = useState<boolean>(false);
  const [dataError, setDataError] = useState<{ message: string; isQuotaExceeded: boolean } | null>(null);
  const hasPurgedLegacyRef = useRef<boolean>(false);
  const loadInFlightRef = useRef<Promise<void> | null>(null);

  // Curriculum to customize in builder & optional initial grade/school/cohort filters from dashboard
  const [builderCurriculum, setBuilderCurriculum] = useState<Curriculum | null>(null);
  const [learnerGradeFilter, setLearnerGradeFilter] = useState<string>('all');
  const [learnerSchoolFilter, setLearnerSchoolFilter] = useState<string>('all');
  const [learnerCohortFilter, setLearnerCohortFilter] = useState<string>('all');
  const [learnerGenderFilter, setLearnerGenderFilter] = useState<string>('all');
  const [attendanceCohortFilter, setAttendanceCohortFilter] = useState<string>('all');
  const [reportInitialType, setReportInitialType] = useState<ReportType | undefined>(undefined);

  // Learner first-time login modal state
  const [showFirstLoginModal, setShowFirstLoginModal] = useState<boolean>(false);
  const [showCohortSelectAfterPassword, setShowCohortSelectAfterPassword] = useState<boolean>(false);

  useEffect(() => {
    if (role === 'learner' && (learnerProfile?.mustChangePassword || learnerProfile?.isFirstLogin)) {
      setShowFirstLoginModal(true);
    } else {
      setShowFirstLoginModal(false);
    }
  }, [role, learnerProfile]);

  // Load all system data for staff/teachers (enforcing cohort isolation for non-admin teachers)
  const loadSystemData = async () => {
    if (!teacherProfile) return;
    if (loadInFlightRef.current) {
      return loadInFlightRef.current;
    }

    const run = (async () => {
      setDataLoading(true);
      setDataError(null);
      try {
        if (!hasPurgedLegacyRef.current) {
          hasPurgedLegacyRef.current = true;
          try {
            if (!localStorage.getItem('sdlr_legacy_purged_v1')) {
              await purgeLegacyDemoRecordsIfAdmin();
              localStorage.setItem('sdlr_legacy_purged_v1', '1');
            }
          } catch {
            // Ignore localStorage restrictions
          }
        }
        const hasSchoolWideAccess =
          teacherProfile.role === 'admin' ||
          teacherProfile.role === 'super_admin' ||
          teacherProfile.uid === 'teacher_default_staff';

        const [scopedCohorts, currData, teacherList] = await Promise.all([
          getCohorts(teacherProfile.uid, hasSchoolWideAccess),
          getCurricula(),
          getTeachers(),
        ]);

        const scopedCohortIds = scopedCohorts.map((c) => c.id);
        const cohortScopeFilter = hasSchoolWideAccess ? undefined : { cohortIds: scopedCohortIds };
        const [lrData, regData, levelData, classData, timetableData, reactionsData] = await Promise.all([
          getLearners(hasSchoolWideAccess ? undefined : scopedCohortIds),
          getDailyRegisters(cohortScopeFilter),
          getCohortLevels(cohortScopeFilter),
          getCohortClasses(cohortScopeFilter),
          getWeeklyTimetables(cohortScopeFilter),
          getStudentReactions({
            ...(cohortScopeFilter || {}),
            teacherToken,
          }).catch(() => []),
        ]);

        const scopedCohortIdSet = new Set(scopedCohortIds);
        const scopedLearners = hasSchoolWideAccess
          ? lrData
          : lrData.filter((l) => scopedCohorts.some((c) => isLearnerInCohort(l, c)));
        const scopedRegisters = hasSchoolWideAccess
          ? regData
          : regData.filter((r) => scopedCohortIdSet.has(r.cohortId));
        const scopedReactions = hasSchoolWideAccess
          ? reactionsData
          : reactionsData.filter((r) => scopedCohortIdSet.has(r.cohortId));

        setCohorts(scopedCohorts);
        setCohortLevels(levelData);
        setCohortClasses(classData);
        setWeeklyTimetables(timetableData);
        setLearners(scopedLearners);
        setCurricula(currData);
        setRegisters(scopedRegisters);
        setTeachers(teacherList);
        setStudentReactions(scopedReactions);
      } catch (err: any) {
        const rawMsg = err instanceof Error ? err.message : String(err || '');
        const isQuotaExceeded =
          rawMsg.includes('RESOURCE_EXHAUSTED') ||
          rawMsg.includes('Quota limit exceeded') ||
          rawMsg.includes('Quota exceeded');

        if (isQuotaExceeded) {
          setDataError({
            isQuotaExceeded: true,
            message:
              'The Firestore database has reached its free daily read limit (50,000 read units/day). Quotas reset automatically tomorrow at midnight Pacific Time, or you can upgrade the database plan in the Firebase Console.',
          });
        } else {
          console.error('Error loading initial SDLR data:', err);
          setDataError({
            isQuotaExceeded: false,
            message: 'Unable to load school records from Firestore right now. Please try again.',
          });
        }
      } finally {
        setDataLoading(false);
        loadInFlightRef.current = null;
      }
    })();

    loadInFlightRef.current = run;
    return run;
  };

  const handleManualRefresh = () => {
    invalidateAllDataCaches();
    return loadSystemData();
  };

  const refreshWeeklyTimetables = async () => {
    if (!teacherProfile) return;
    try {
      const hasSchoolWideAccess =
        teacherProfile.role === 'admin' ||
        teacherProfile.role === 'super_admin' ||
        teacherProfile.uid === 'teacher_default_staff';
      const cohortScopeFilter = hasSchoolWideAccess
        ? undefined
        : { cohortIds: cohorts.map((c) => c.id) };
      const timetableData = await getWeeklyTimetables(cohortScopeFilter);
      setWeeklyTimetables(timetableData);
    } catch {
      // Keep existing cached timetables if background refresh fails
    }
  };

  useEffect(() => {
    if (role && role !== 'learner' && teacherProfile?.uid && firebaseUser?.uid) {
      loadSystemData();
    }
  }, [role, teacherProfile?.uid, firebaseUser?.uid]);

  // Loading spinner
  if (loading) {
    return (
      <div className="min-h-screen bg-slate-50 flex flex-col items-center justify-center p-4 text-center">
        <div className="w-14 h-14 rounded-2xl bg-emerald-700 text-white flex items-center justify-center shadow-lg ring-4 ring-emerald-600/20 mb-4 animate-pulse">
          <School className="w-8 h-8" />
        </div>
        <h2 className="text-base sm:text-lg font-extrabold text-slate-900 tracking-tight">
          SANGURUR COMPREHENSIVE SCHOOL
        </h2>
        <p className="text-sm font-semibold text-emerald-700 uppercase tracking-wider mt-0.5">
          Think, Code, Change the World
        </p>
        <div className="flex items-center space-x-2 text-sm text-slate-500 mt-4">
          <Loader2 className="w-4 h-4 animate-spin text-emerald-600" />
          <span>Loading SDLR System...</span>
        </div>
      </div>
    );
  }

  // Not logged in -> Show Login View
  if (!role) {
    return <LoginView />;
  }

  // LEARNER ROLE VIEW
  if (role === 'learner') {
    if (showFirstLoginModal || learnerProfile?.mustChangePassword || learnerProfile?.isFirstLogin) {
      return (
        <div className="min-h-screen bg-slate-900 flex flex-col justify-between overflow-x-clip">
          <Header />
          <FirstLoginModal
            onSuccess={() => {
              setShowFirstLoginModal(false);
              setShowCohortSelectAfterPassword(true);
            }}
          />
        </div>
      );
    }

    return (
      <div className="min-h-screen bg-slate-50 flex flex-col overflow-x-clip">
        <Header />
        <main className="flex-1 flex flex-col min-w-0">
          <LearnerDashboard
            forceOpenCohortSelect={showCohortSelectAfterPassword}
            onCohortSelected={() => setShowCohortSelectAfterPassword(false)}
          />
        </main>
      </div>
    );
  }

  // TEACHER / ADMIN ROLE VIEW
  const pendingReviewsCount = registers.filter(
    (r) => r.verificationStatus === 'pending_verification'
  ).length;
  const supportAlertCount = registers.filter(
    (r) => r.understandingLevel === 'needs_support'
  ).length;

  const handleVerifyRegister = async (regId: string) => {
    if (!teacherProfile) return;
    await verifyDailyRegister(regId, teacherProfile.uid, teacherToken);
    await loadSystemData();
  };

  const handleSelectGradeFilterFromDashboard = (levelFilter: string) => {
    setLearnerSchoolFilter('all');
    setLearnerCohortFilter('all');
    setLearnerGenderFilter('all');
    setLearnerGradeFilter(levelFilter);
    setCurrentTab('learners');
  };

  const handleSelectSchoolFilterFromDashboard = (schoolFilter: string) => {
    setLearnerGradeFilter('all');
    setLearnerCohortFilter('all');
    setLearnerGenderFilter('all');
    setLearnerSchoolFilter(schoolFilter);
    setCurrentTab('learners');
  };

  const handleSelectGenderFilterFromDashboard = (genderFilter: string) => {
    setLearnerGradeFilter('all');
    setLearnerSchoolFilter('all');
    setLearnerCohortFilter('all');
    setLearnerGenderFilter(genderFilter || 'all');
    setCurrentTab('learners');
  };

  const handleOpenCohortRegistry = (cohortId: string) => {
    setLearnerGradeFilter('all');
    setLearnerSchoolFilter('all');
    setLearnerGenderFilter('all');
    setLearnerCohortFilter(cohortId || 'all');
    setCurrentTab('learners');
  };

  const handleOpenCohortRegister = (cohortId: string) => {
    setAttendanceCohortFilter(cohortId || 'all');
    setCurrentTab('attendance');
  };

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col overflow-x-clip">
      <Header
        showMenuButton={true}
        onToggleMobileMenu={() => setMobileMenuOpen((prev) => !prev)}
      />

      <div className="flex-1 flex relative min-w-0">
        <Sidebar
          currentTab={currentTab}
          onSelectTab={(tab) => {
            if (tab !== 'curriculum-builder') {
              setBuilderCurriculum(null);
            }
            setCurrentTab(tab);
          }}
          pendingReviewsCount={pendingReviewsCount}
          supportAlertCount={supportAlertCount}
          mobileOpen={mobileMenuOpen}
          onCloseMobile={() => setMobileMenuOpen(false)}
        />

        {/* Tab Content Area */}
        <main className="flex-1 min-w-0 p-3 sm:p-5 md:p-6 xl:p-8 w-full">
          <div className="w-full max-w-[1600px] mx-auto">
          {dataError && (
            <div className="mb-6 bg-amber-50 border border-amber-300 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-xs">
              <div className="flex items-start space-x-3">
                <AlertTriangle className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
                <div className="text-sm text-amber-950 space-y-1.5">
                  <p className="font-extrabold">
                    {dataError.isQuotaExceeded
                      ? 'Firestore Daily Free Read Quota Reached'
                      : 'Database Connection Notice'}
                  </p>
                  <p className="text-amber-900">{dataError.message}</p>
                  {dataError.isQuotaExceeded && (
                    <div className="flex flex-wrap items-center gap-3 pt-1">
                      <a
                        href={`https://console.firebase.google.com/project/${firebaseProjectId}/firestore/databases/${firestoreDatabaseId}/data?openUpgradeDialog=true`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-900 hover:bg-amber-950 text-white text-xs font-bold transition"
                      >
                        <span>Upgrade Database Plan</span>
                        <ExternalLink className="w-3.5 h-3.5" />
                      </a>
                      <a
                        href="https://firebase.google.com/pricing#cloud-firestore"
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-xs font-bold text-amber-900 underline underline-offset-2 hover:text-amber-950"
                      >
                        <span>Firestore Pricing Details</span>
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    </div>
                  )}
                </div>
              </div>
              <button
                type="button"
                onClick={handleManualRefresh}
                disabled={dataLoading}
                className="py-2 px-3.5 bg-amber-700 hover:bg-amber-800 disabled:opacity-50 text-white rounded-xl text-xs font-bold inline-flex items-center space-x-1.5 shrink-0 self-start sm:self-auto transition"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${dataLoading ? 'animate-spin' : ''}`} />
                <span>Retry</span>
              </button>
            </div>
          )}

          {dataLoading && cohorts.length === 0 ? (
            <div className="py-16 flex flex-col items-center justify-center text-slate-500 space-y-2">
              <Loader2 className="w-7 h-7 animate-spin text-emerald-600" />
              <span className="text-sm font-semibold">Loading cohort records...</span>
            </div>
          ) : (
            <>
              {currentTab === 'dashboard' && (
                <TeacherDashboard
                  cohorts={cohorts}
                  cohortLevels={cohortLevels}
                  cohortClasses={cohortClasses}
                  weeklyTimetables={weeklyTimetables}
                  learners={learners}
                  registers={registers}
                  studentReactions={studentReactions}
                  currentTeacherId={teacherProfile?.uid || 'teacher_staff'}
                  currentTeacherName={teacherProfile?.fullName || 'Staff Teacher'}
                  currentTeacherRole={teacherProfile?.role || 'teacher'}
                  onRefresh={loadSystemData}
                  onNavigate={(tab) => setCurrentTab(tab)}
                  onVerifyRegister={handleVerifyRegister}
                  onSelectGradeFilter={handleSelectGradeFilterFromDashboard}
                  onSelectSchoolFilter={handleSelectSchoolFilterFromDashboard}
                  onSelectGenderFilter={handleSelectGenderFilterFromDashboard}
                  onOpenCohortRegistry={handleOpenCohortRegistry}
                  onOpenCohortRegister={handleOpenCohortRegister}
                  onOpenAprilAugustReport={() => {
                    setReportInitialType('april_august_comparative');
                    setCurrentTab('reports');
                  }}
                />
              )}

              {currentTab === 'cohorts' && (
                <CohortsView
                  cohorts={cohorts}
                  cohortLevels={cohortLevels}
                  cohortClasses={cohortClasses}
                  allLearners={learners}
                  curricula={curricula}
                  teachers={teachers}
                  registers={registers}
                  currentTeacherId={teacherProfile?.uid || 'teacher_staff'}
                  currentTeacherName={teacherProfile?.fullName || 'Staff Teacher'}
                  isAdmin={
                    teacherProfile?.role === 'admin' ||
                    teacherProfile?.role === 'super_admin' ||
                    teacherProfile?.uid === 'teacher_default_staff'
                  }
                  onRefresh={loadSystemData}
                  onOpenCohortRegistry={handleOpenCohortRegistry}
                  onOpenCohortRegister={handleOpenCohortRegister}
                />
              )}

              {currentTab === 'learners' && (
                <LearnerManagementView
                  learners={learners}
                  cohorts={cohorts}
                  cohortLevels={cohortLevels}
                  cohortClasses={cohortClasses}
                  registers={registers}
                  onRefresh={loadSystemData}
                  initialGradeFilter={learnerGradeFilter}
                  initialSchoolFilter={learnerSchoolFilter}
                  initialCohortFilter={learnerCohortFilter}
                  initialGenderFilter={learnerGenderFilter}
                />
              )}

              {(currentTab === 'curriculum-library' || currentTab === 'curriculum-builder') && (
                <CurriculumLibraryView
                  curricula={curricula}
                  currentTeacherName={teacherProfile?.fullName || 'Sangurur Staff'}
                  onSaved={loadSystemData}
                  initialMode={currentTab === 'curriculum-builder' ? 'builder' : 'library'}
                  initialBuilderCurriculum={builderCurriculum}
                />
              )}

              {currentTab === 'timetable' && (
                <WeeklyTimetableView
                  cohorts={cohorts}
                  cohortLevels={cohortLevels}
                  cohortClasses={cohortClasses}
                  learners={learners}
                  currentTeacherName={teacherProfile?.fullName || 'Sangurur Staff'}
                  registers={registers}
                  onTimetableUpdated={refreshWeeklyTimetables}
                />
              )}

              {currentTab === 'attendance' && (
                <AttendanceRegisterView
                  cohorts={cohorts}
                  cohortLevels={cohortLevels}
                  cohortClasses={cohortClasses}
                  weeklyTimetables={weeklyTimetables}
                  learners={learners}
                  registers={registers}
                  currentTeacherId={teacherProfile?.uid || 'teacher_staff'}
                  currentTeacherName={teacherProfile?.fullName || 'Staff Teacher'}
                  onRefresh={loadSystemData}
                  initialCohortFilter={attendanceCohortFilter}
                />
              )}

              {currentTab === 'progress' && (
                <LearningProgressView
                  cohorts={cohorts}
                  cohortLevels={cohortLevels}
                  cohortClasses={cohortClasses}
                  weeklyTimetables={weeklyTimetables}
                  learners={learners}
                  registers={registers}
                />
              )}

              {currentTab === 'understanding' && (
                <UnderstandingAnalyticsView
                  cohorts={cohorts}
                  cohortLevels={cohortLevels}
                  cohortClasses={cohortClasses}
                  weeklyTimetables={weeklyTimetables}
                  learners={learners}
                  registers={registers}
                  currentTeacherId={teacherProfile?.uid || 'teacher_staff'}
                  currentTeacherName={teacherProfile?.fullName || 'Staff Teacher'}
                  onRefresh={loadSystemData}
                />
              )}

              {currentTab === 'reports' && (
                <ReportsView
                  cohorts={cohorts}
                  cohortLevels={cohortLevels}
                  cohortClasses={cohortClasses}
                  weeklyTimetables={weeklyTimetables}
                  learners={learners}
                  registers={registers}
                  studentReactions={studentReactions}
                  initialReportType={reportInitialType}
                />
              )}

              {currentTab === 'settings' && <SettingsView />}
            </>
          )}
          </div>
        </main>
      </div>
    </div>
  );
};

export default function App() {
  return (
    <AuthProvider>
      <MainApplication />
    </AuthProvider>
  );
}
