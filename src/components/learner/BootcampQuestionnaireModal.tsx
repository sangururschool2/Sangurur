import React, { useState, useEffect } from 'react';
import {
  ALL_GRADE_OPTIONS,
  BOOTCAMP_FEELING_TAGS,
  BOOTCAMP_RATING_OPTIONS,
  BootcampRating,
  Cohort,
  Learner,
  StudentReaction,
} from '../../types';
import { useAuth } from '../../context/AuthContext';
import { auth, db } from '../../services/firebase';
import { learnerFetch } from '../../utils/authHeaders';
import { doc, getDoc, setDoc } from 'firebase/firestore';
import {
  ClipboardCheck,
  X,
  ChevronRight,
  ChevronLeft,
  Sparkles,
  Heart,
  UserCheck,
  CheckCircle2,
  Loader2,
  AlertCircle,
} from 'lucide-react';

interface BootcampQuestionnaireModalProps {
  learner: Learner;
  cohort: Cohort;
  assignedCohorts?: Cohort[];
  existingReactions?: StudentReaction[];
  onClose: () => void;
  onSuccess: (saved: StudentReaction) => void;
}

export const BootcampQuestionnaireModal: React.FC<BootcampQuestionnaireModalProps> = ({
  learner,
  cohort,
  assignedCohorts = [],
  existingReactions = [],
  onClose,
  onSuccess,
}) => {
  const { learnerToken } = useAuth();

  const cohortChoices = assignedCohorts.length > 0 ? assignedCohorts : [cohort];
  const [selectedCohortId, setSelectedCohortId] = useState<string>(cohort.id);

  const existingForCohort = existingReactions.find((r) => r.cohortId === selectedCohortId) || null;

  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [bootcampRating, setBootcampRating] = useState<BootcampRating>(
    existingForCohort?.bootcampRating || 'amazing'
  );
  const [howBootcampWas, setHowBootcampWas] = useState<string>(
    existingForCohort?.howBootcampWas || ''
  );
  const [learnedHighlight, setLearnedHighlight] = useState<string>(
    existingForCohort?.learnedHighlight || ''
  );

  const [feelingTags, setFeelingTags] = useState<string[]>(
    existingForCohort?.feelingTags?.length ? existingForCohort.feelingTags : ['Excited', 'Proud']
  );
  const [howLearnerFelt, setHowLearnerFelt] = useState<string>(
    existingForCohort?.howLearnerFelt || ''
  );

  // End-of-questionnaire identification fields (Full Names, Grade, Age, School)
  const [fullName, setFullName] = useState<string>(
    existingForCohort?.fullName || learner.fullName || ''
  );
  const [grade, setGrade] = useState<string>(
    existingForCohort?.grade || learner.grade || ''
  );
  const [age, setAge] = useState<string>(
    existingForCohort?.age
      ? String(existingForCohort.age)
      : learner.age
      ? String(learner.age)
      : ''
  );
  const [schoolName, setSchoolName] = useState<string>(
    existingForCohort?.schoolName || learner.schoolName || 'Sangurur Comprehensive School'
  );

  const [submitting, setSubmitting] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    const matched = existingReactions.find((r) => r.cohortId === selectedCohortId);
    if (matched) {
      setBootcampRating(matched.bootcampRating);
      setHowBootcampWas(matched.howBootcampWas);
      setLearnedHighlight(matched.learnedHighlight || '');
      setFeelingTags(matched.feelingTags?.length ? matched.feelingTags : ['Excited']);
      setHowLearnerFelt(matched.howLearnerFelt);
      setFullName(matched.fullName || learner.fullName || '');
      setGrade(matched.grade || learner.grade || '');
      setAge(matched.age ? String(matched.age) : learner.age ? String(learner.age) : '');
      setSchoolName(matched.schoolName || learner.schoolName || 'Sangurur Comprehensive School');
    }
  }, [selectedCohortId, existingReactions, learner]);

  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = prev;
      window.removeEventListener('keydown', onKey);
    };
  }, [onClose]);

  const toggleFeelingTag = (tag: string) => {
    setFeelingTags((prev) => {
      if (prev.includes(tag)) {
        return prev.filter((item) => item !== tag);
      }
      if (prev.length >= 10) return prev;
      return [...prev, tag];
    });
  };

  const handleNextStep = () => {
    setErrorMsg(null);
    if (step === 1) {
      if (!howBootcampWas.trim()) {
        setErrorMsg('Please tell us how the bootcamp was for you before continuing.');
        return;
      }
      setStep(2);
      return;
    }
    if (step === 2) {
      if (feelingTags.length === 0) {
        setErrorMsg('Please select at least one feeling word that describes how you felt.');
        return;
      }
      if (!howLearnerFelt.trim()) {
        setErrorMsg('Please write a short note on how you felt during the bootcamp.');
        return;
      }
      setStep(3);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    if (!howBootcampWas.trim()) {
      setStep(1);
      setErrorMsg('Please share how the bootcamp was for you.');
      return;
    }
    if (!howLearnerFelt.trim()) {
      setStep(2);
      setErrorMsg('Please share how you felt during the bootcamp.');
      return;
    }

    const cleanFullName = fullName.trim();
    const cleanGrade = grade.trim();
    const cleanSchool = schoolName.trim();
    const parsedAge = Number(age);

    if (!cleanFullName) {
      setErrorMsg('Please enter your full names.');
      return;
    }
    if (!cleanGrade) {
      setErrorMsg('Please enter your grade.');
      return;
    }
    if (!Number.isFinite(parsedAge) || parsedAge < 3 || parsedAge > 25) {
      setErrorMsg('Please enter a valid age between 3 and 25.');
      return;
    }
    if (!cleanSchool) {
      setErrorMsg('Please enter your school name.');
      return;
    }

    const chosenCohort = cohortChoices.find((c) => c.id === selectedCohortId) || cohort;
    const payload = {
      cohortId: chosenCohort.id,
      bootcampRating,
      howBootcampWas: howBootcampWas.trim(),
      learnedHighlight: learnedHighlight.trim(),
      feelingTags: feelingTags.length > 0 ? feelingTags : ['Excited'],
      howLearnerFelt: howLearnerFelt.trim(),
      fullName: cleanFullName,
      grade: cleanGrade,
      age: Math.round(parsedAge),
      schoolName: cleanSchool,
    };

    setSubmitting(true);
    try {
      const res = await learnerFetch('/api/learner/questionnaire', learnerToken, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const json = await res.json().catch(() => ({}));

      if (res.ok && json.success && json.reaction) {
        onSuccess(json.reaction as StudentReaction);
        return;
      }

      if (
        (res.status === 503 || res.status === 404) &&
        auth.currentUser &&
        auth.currentUser.uid === learner.id
      ) {
        const reactionId = `react_${chosenCohort.id}_${learner.id}`;
        const existingSnap = await getDoc(doc(db, 'studentReactions', reactionId)).catch(() => null);
        const nowIso = new Date().toISOString();
        const submittedAt =
          existingSnap && existingSnap.exists() && existingSnap.data()?.submittedAt
            ? String(existingSnap.data()!.submittedAt)
            : nowIso;
        const digitalId = String(learner.digitalId || learner.learnerId || learner.username || learner.id);
        const record: StudentReaction = {
          id: reactionId,
          learnerDocId: learner.id,
          learnerId: digitalId,
          cohortId: chosenCohort.id,
          cohortCode: chosenCohort.code || '',
          cohortName: chosenCohort.name || '',
          bootcampRating,
          howBootcampWas: payload.howBootcampWas,
          ...(payload.learnedHighlight ? { learnedHighlight: payload.learnedHighlight } : {}),
          feelingTags: payload.feelingTags,
          howLearnerFelt: payload.howLearnerFelt,
          fullName: cleanFullName,
          grade: cleanGrade,
          age: payload.age,
          schoolName: cleanSchool,
          submittedAt,
          updatedAt: nowIso,
        };
        await setDoc(doc(db, 'studentReactions', reactionId), {
          ...record,
          learnedHighlight: payload.learnedHighlight || null,
        });
        onSuccess(record);
        return;
      }

      throw new Error(json.error || 'Could not save your questionnaire response.');
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to submit questionnaire. Please try again.');
    } finally {
      setSubmitting(false);
    }
  };

  const steps = [
    { num: 1 as const, label: 'How Bootcamp Was', icon: Sparkles },
    { num: 2 as const, label: 'How You Felt', icon: Heart },
    { num: 3 as const, label: 'Your Details', icon: UserCheck },
  ];

  return (
    <div
      className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs overflow-y-auto flex items-end sm:items-center justify-center p-2 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="questionnaire-modal-title"
    >
      <div className="bg-white rounded-2xl max-w-2xl w-full shadow-2xl border border-slate-200 overflow-hidden flex flex-col max-h-[94dvh] my-auto">
        {/* Header */}
        <div className="bg-gradient-to-r from-emerald-800 via-teal-800 to-blue-900 px-4 py-4 sm:px-6 text-white flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center space-x-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-amber-400/20 border border-amber-300/40 flex items-center justify-center shrink-0">
              <ClipboardCheck className="w-5 h-5 text-amber-300" />
            </div>
            <div className="min-w-0">
              <h2 id="questionnaire-modal-title" className="font-black text-base sm:text-lg truncate">
                Bootcamp Reflection Questionnaire
              </h2>
              <p className="text-xs text-emerald-100 truncate">
                Share how the bootcamp was, how you felt, and confirm your details at the end
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close questionnaire"
            className="min-w-[44px] min-h-[44px] -mr-2 inline-flex items-center justify-center rounded-xl text-white/80 hover:text-white hover:bg-white/10 shrink-0 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Step Indicator */}
        <div className="bg-slate-50 border-b border-slate-200 px-4 py-3 sm:px-6 shrink-0">
          <div className="grid grid-cols-3 gap-2">
            {steps.map((item) => {
              const Icon = item.icon;
              const isActive = step === item.num;
              const isDone = step > item.num;
              return (
                <button
                  key={item.num}
                  type="button"
                  onClick={() => {
                    setErrorMsg(null);
                    setStep(item.num);
                  }}
                  className={`flex items-center justify-center sm:justify-start space-x-1.5 px-2.5 py-2 rounded-xl border text-xs font-bold transition cursor-pointer ${
                    isActive
                      ? 'bg-emerald-700 text-white border-emerald-700 shadow-xs'
                      : isDone
                      ? 'bg-emerald-50 text-emerald-900 border-emerald-200'
                      : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  {isDone ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                  ) : (
                    <Icon className={`w-4 h-4 shrink-0 ${isActive ? 'text-amber-300' : 'text-slate-400'}`} />
                  )}
                  <span className="truncate">
                    {item.num}. {item.label}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Form Body */}
        <form onSubmit={handleSubmit} className="p-4 sm:p-6 space-y-5 overflow-y-auto flex-1 min-h-0">
          {errorMsg && (
            <div className="p-3.5 bg-rose-50 border border-rose-200 rounded-xl text-sm text-rose-800 flex items-start space-x-2">
              <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}

          {cohortChoices.length > 1 && (
            <div className="bg-slate-50 border border-slate-200 rounded-xl p-3">
              <label className="block text-xs font-bold text-slate-600 uppercase tracking-wider mb-1">
                Bootcamp Cohort
              </label>
              <select
                value={selectedCohortId}
                onChange={(e) => setSelectedCohortId(e.target.value)}
                className="w-full min-h-[42px] px-3 py-2 bg-white border border-slate-300 rounded-xl text-sm font-bold text-slate-800 outline-none focus:ring-2 focus:ring-emerald-600"
              >
                {cohortChoices.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} ({c.code})
                  </option>
                ))}
              </select>
            </div>
          )}

          {step === 1 && (
            <div className="space-y-4">
              <div>
                <label className="block text-sm font-extrabold text-slate-900 mb-2">
                  1. Overall, how was the bootcamp for you? *
                </label>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {BOOTCAMP_RATING_OPTIONS.map((opt) => {
                    const selected = bootcampRating === opt.value;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={() => setBootcampRating(opt.value)}
                        className={`p-3 rounded-xl border text-left transition cursor-pointer ${
                          selected
                            ? 'bg-emerald-50 border-emerald-600 ring-2 ring-emerald-500/20'
                            : 'bg-white border-slate-200 hover:border-slate-300 hover:bg-slate-50'
                        }`}
                      >
                        <div className="flex items-center justify-between">
                          <span className={`text-sm font-extrabold ${selected ? 'text-emerald-900' : 'text-slate-900'}`}>
                            {opt.label}
                          </span>
                          {selected && <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />}
                        </div>
                        <p className="text-xs text-slate-600 mt-0.5">{opt.description}</p>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <label className="block text-sm font-extrabold text-slate-900 mb-1.5">
                  2. Tell us how the bootcamp was *
                </label>
                <textarea
                  rows={4}
                  required
                  maxLength={2000}
                  value={howBootcampWas}
                  onChange={(e) => setHowBootcampWas(e.target.value)}
                  placeholder="Write about the classes, coding activities, projects, teachers, and what your overall experience was like..."
                  className="w-full p-3 border border-slate-300 rounded-xl text-sm text-slate-900 outline-none focus:ring-2 focus:ring-emerald-600"
                />
                <p className="text-xs text-slate-500 mt-1 text-right">
                  {howBootcampWas.length}/2000 characters
                </p>
              </div>

              <div>
                <label className="block text-sm font-bold text-slate-800 mb-1.5">
                  3. Favorite part or anything you wish could be improved (optional)
                </label>
                <textarea
                  rows={2}
                  maxLength={1000}
                  value={learnedHighlight}
                  onChange={(e) => setLearnedHighlight(e.target.value)}
                  placeholder="Example: Building my first Scratch/Python project, robotics lab, or asking for more time on..."
                  className="w-full p-3 border border-slate-300 rounded-xl text-sm text-slate-900 outline-none focus:ring-2 focus:ring-emerald-600"
                />
              </div>
            </div>
          )}

          {step === 2 && (
            <div className="space-y-4">
              <div>
                <label className="block text-sm font-extrabold text-slate-900 mb-1.5">
                  4. Pick words that match how you felt during the bootcamp *
                </label>
                <p className="text-xs text-slate-500 mb-2.5">
                  Tap one or more feelings that describe your experience.
                </p>
                <div className="flex flex-wrap gap-2">
                  {BOOTCAMP_FEELING_TAGS.map((tag) => {
                    const active = feelingTags.includes(tag);
                    return (
                      <button
                        key={tag}
                        type="button"
                        onClick={() => toggleFeelingTag(tag)}
                        className={`px-3.5 py-2 rounded-xl text-sm font-bold border transition cursor-pointer ${
                          active
                            ? 'bg-blue-700 text-white border-blue-700 shadow-xs'
                            : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                        }`}
                      >
                        {tag}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <label className="block text-sm font-extrabold text-slate-900 mb-1.5">
                  5. Describe how you felt during the bootcamp *
                </label>
                <textarea
                  rows={5}
                  required
                  maxLength={2000}
                  value={howLearnerFelt}
                  onChange={(e) => setHowLearnerFelt(e.target.value)}
                  placeholder="Share how you felt when learning, collaborating with classmates, solving challenges, and completing projects..."
                  className="w-full p-3 border border-slate-300 rounded-xl text-sm text-slate-900 outline-none focus:ring-2 focus:ring-emerald-600"
                />
                <p className="text-xs text-slate-500 mt-1 text-right">
                  {howLearnerFelt.length}/2000 characters
                </p>
              </div>
            </div>
          )}

          {step === 3 && (
            <div className="space-y-4">
              <div className="p-3.5 bg-emerald-50 border border-emerald-200 rounded-xl text-sm text-emerald-950">
                <p className="font-extrabold">Final Step: Enter Your Details</p>
                <p className="text-xs text-emerald-800 mt-0.5">
                  Please enter or verify your full names, grade, age, and school before submitting your questionnaire.
                </p>
              </div>

              <div>
                <label className="block text-sm font-bold text-slate-800 mb-1">
                  Full Names *
                </label>
                <input
                  type="text"
                  required
                  maxLength={128}
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder="Enter your full names"
                  className="w-full min-h-[44px] px-3.5 py-2 border border-slate-300 rounded-xl text-sm font-medium text-slate-900 outline-none focus:ring-2 focus:ring-emerald-600"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-bold text-slate-800 mb-1">
                    Grade *
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={64}
                    list="sdlr-grade-options"
                    value={grade}
                    onChange={(e) => setGrade(e.target.value)}
                    placeholder="e.g. Grade 7"
                    className="w-full min-h-[44px] px-3.5 py-2 border border-slate-300 rounded-xl text-sm font-medium text-slate-900 outline-none focus:ring-2 focus:ring-emerald-600"
                  />
                  <datalist id="sdlr-grade-options">
                    {ALL_GRADE_OPTIONS.map((g) => (
                      <option key={g} value={g} />
                    ))}
                  </datalist>
                </div>

                <div>
                  <label className="block text-sm font-bold text-slate-800 mb-1">
                    Age (Years) *
                  </label>
                  <input
                    type="number"
                    required
                    min={3}
                    max={25}
                    value={age}
                    onChange={(e) => setAge(e.target.value)}
                    placeholder="e.g. 13"
                    className="w-full min-h-[44px] px-3.5 py-2 border border-slate-300 rounded-xl text-sm font-medium text-slate-900 outline-none focus:ring-2 focus:ring-emerald-600"
                  />
                </div>
              </div>

              <div>
                <label className="block text-sm font-bold text-slate-800 mb-1">
                  School Name *
                </label>
                <input
                  type="text"
                  required
                  maxLength={128}
                  value={schoolName}
                  onChange={(e) => setSchoolName(e.target.value)}
                  placeholder="Enter your school name"
                  className="w-full min-h-[44px] px-3.5 py-2 border border-slate-300 rounded-xl text-sm font-medium text-slate-900 outline-none focus:ring-2 focus:ring-emerald-600"
                />
              </div>
            </div>
          )}

          {/* Footer Navigation */}
          <div className="pt-3 border-t border-slate-200 flex flex-col-reverse sm:flex-row sm:items-center justify-between gap-2.5">
            <div className="flex items-center gap-2">
              {step > 1 ? (
                <button
                  type="button"
                  onClick={() => {
                    setErrorMsg(null);
                    setStep((prev) => (prev === 3 ? 2 : 1));
                  }}
                  className="w-full sm:w-auto min-h-[44px] px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold rounded-xl text-sm inline-flex items-center justify-center space-x-1.5 cursor-pointer"
                >
                  <ChevronLeft className="w-4 h-4" />
                  <span>Back</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={onClose}
                  className="w-full sm:w-auto min-h-[44px] px-4 py-2 text-slate-600 hover:bg-slate-100 font-semibold rounded-xl text-sm cursor-pointer"
                >
                  Cancel
                </button>
              )}
            </div>

            {step < 3 ? (
              <button
                type="button"
                onClick={handleNextStep}
                className="w-full sm:w-auto min-h-[44px] px-5 py-2.5 bg-emerald-700 hover:bg-emerald-800 text-white font-bold rounded-xl text-sm inline-flex items-center justify-center space-x-1.5 shadow-xs cursor-pointer"
              >
                <span>{step === 1 ? 'Next: How You Felt' : 'Next: Enter Your Details'}</span>
                <ChevronRight className="w-4 h-4" />
              </button>
            ) : (
              <button
                type="submit"
                disabled={submitting}
                className="w-full sm:w-auto min-h-[44px] px-6 py-2.5 bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 text-white font-black rounded-xl text-sm inline-flex items-center justify-center space-x-2 shadow-sm cursor-pointer"
              >
                {submitting ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Saving Response...</span>
                  </>
                ) : (
                  <>
                    <CheckCircle2 className="w-4 h-4" />
                    <span>{existingForCohort ? 'Update Questionnaire' : 'Submit Questionnaire'}</span>
                  </>
                )}
              </button>
            )}
          </div>
        </form>
      </div>
    </div>
  );
};
