import React, { useEffect, useRef, useState } from 'react';
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { Cohort, Learner, SchoolSetting } from '../../types';
import { generateBootcampCertificatePDF } from '../../services/pdfReportGenerator';
import { buildPersonalizedCertificatePdfBytes } from '../../services/certificatePdfService';
import {
  resolveCertificateLearnerName,
  resolveCertificateSchoolName,
} from '../../utils/certificateUtils';
import { AlertCircle, Award, Download, Loader2, X } from 'lucide-react';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

interface CertificateModalProps {
  learner: Learner;
  cohort: Cohort;
  schoolSettings?: Partial<SchoolSetting> | null;
  onClose: () => void;
}

export const CertificateModal: React.FC<CertificateModalProps> = ({
  learner,
  cohort,
  schoolSettings,
  onClose,
}) => {
  const [downloading, setDownloading] = useState(false);
  const [rendering, setRendering] = useState(true);
  const [renderError, setRenderError] = useState<string | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const institutionName =
    String(schoolSettings?.schoolName || 'Sangurur Comprehensive School').trim() ||
    'Sangurur Comprehensive School';
  const institutionMotto =
    String(schoolSettings?.schoolMotto || 'THINK, CODE, CHANGE THE WORLD').trim() ||
    'THINK, CODE, CHANGE THE WORLD';

  const learnerDisplayName = resolveCertificateLearnerName(learner);
  const learnerSchoolName = resolveCertificateSchoolName(learner, institutionName);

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

  useEffect(() => {
    let cancelled = false;
    let renderTask: { cancel: () => void } | null = null;
    let loadingTask: ReturnType<typeof pdfjsLib.getDocument> | null = null;

    async function renderCertificatePreview() {
      setRendering(true);
      setRenderError(null);
      try {
        const pdfBytes = await buildPersonalizedCertificatePdfBytes(learner, cohort, {
          schoolName: learnerSchoolName,
          institutionName,
          institutionMotto,
        });
        if (cancelled) return;

        loadingTask = pdfjsLib.getDocument({ data: pdfBytes });
        const pdf = await loadingTask.promise;
        if (cancelled) return;

        const page = await pdf.getPage(1);
        if (cancelled) return;

        const canvas = canvasRef.current;
        if (!canvas) return;

        // Render at high resolution so logos, signature, and text are razor sharp
        const scale = Math.min(Math.max(window.devicePixelRatio || 1.5, 1.5), 2.5);
        const viewport = page.getViewport({ scale });
        canvas.width = Math.floor(viewport.width);
        canvas.height = Math.floor(viewport.height);

        const task = page.render({ canvas, viewport });
        renderTask = task;
        await task.promise;
      } catch (err: any) {
        if (!cancelled && err?.name !== 'RenderingCancelledException') {
          setRenderError(err?.message || 'Could not render certificate preview.');
        }
      } finally {
        if (!cancelled) {
          setRendering(false);
        }
      }
    }

    renderCertificatePreview();

    return () => {
      cancelled = true;
      try {
        renderTask?.cancel();
      } catch {
        // ignore
      }
      try {
        loadingTask?.destroy();
      } catch {
        // ignore
      }
    };
  }, [learner, cohort, learnerSchoolName, institutionName, institutionMotto]);

  const handleDownloadPdf = async () => {
    setDownloading(true);
    try {
      await generateBootcampCertificatePDF(learner, cohort, undefined, {
        schoolName: learnerSchoolName,
        institutionName,
        institutionMotto,
      });
    } finally {
      setDownloading(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs overflow-y-auto flex items-end sm:items-center justify-center p-2 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="certificate-modal-title"
    >
      <div className="bg-white rounded-2xl max-w-5xl w-full shadow-2xl border border-slate-200 overflow-hidden flex flex-col max-h-[94dvh] my-auto">
        {/* Top Bar */}
        <div className="px-4 sm:px-6 py-3 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center space-x-2 text-xs sm:text-sm font-extrabold text-slate-800 uppercase tracking-wider min-w-0">
            <Award className="w-4 h-4 text-lime-600 shrink-0" />
            <span id="certificate-modal-title" className="truncate">
              Certificate of Participation — Digital Skills Development Programme
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Certificate Preview"
            className="min-w-[44px] min-h-[44px] -mr-2 inline-flex items-center justify-center text-slate-500 hover:text-slate-800 hover:bg-slate-200/60 rounded-xl transition cursor-pointer shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Certificate Sheet Preview (Exact Updated PDF Template) */}
        <div className="p-2.5 sm:p-5 bg-slate-100/80 overflow-y-auto flex-1 min-h-0">
          <div className="bg-white p-1.5 sm:p-2.5 rounded-lg shadow-lg border border-slate-200 max-w-4xl mx-auto relative min-h-[240px] flex items-center justify-center">
            {rendering && (
              <div className="absolute inset-0 z-10 flex flex-col items-center justify-center bg-white/85 rounded-lg gap-2 text-slate-600">
                <Loader2 className="w-7 h-7 animate-spin text-emerald-700" />
                <span className="text-xs font-semibold">Preparing certificate preview...</span>
              </div>
            )}
            {renderError ? (
              <div className="p-6 text-center space-y-2 text-rose-700">
                <AlertCircle className="w-7 h-7 mx-auto" />
                <p className="text-sm font-bold">{renderError}</p>
                <p className="text-xs text-slate-500">
                  You can still click “Download Certificate (PDF)” below to save your certificate.
                </p>
              </div>
            ) : (
              <canvas
                ref={canvasRef}
                className="w-full h-auto block rounded-xs"
                aria-label={`Certificate of Participation for ${learnerDisplayName} of ${learnerSchoolName}`}
              />
            )}
          </div>
        </div>

        {/* Footer Actions */}
        <div className="px-4 sm:px-6 py-3 sm:py-4 bg-white border-t border-slate-200 flex flex-col-reverse sm:flex-row sm:items-center sm:justify-between gap-2 shrink-0">
          <p className="text-xs text-slate-500">
            Configured with <strong className="text-slate-700">{learnerDisplayName}</strong> &bull;{' '}
            <strong className="text-slate-700">{learnerSchoolName}</strong>
          </p>
          <div className="flex flex-col-reverse sm:flex-row items-stretch sm:items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="w-full sm:w-auto min-h-[44px] py-2 px-4 text-sm font-semibold text-slate-600 hover:bg-slate-100 rounded-xl transition cursor-pointer"
            >
              Close
            </button>
            <button
              type="button"
              onClick={handleDownloadPdf}
              disabled={downloading}
              className="w-full sm:w-auto min-h-[44px] py-2 px-5 bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 text-white font-bold rounded-xl text-sm flex items-center justify-center space-x-1.5 shadow-sm transition cursor-pointer"
            >
              <Download className="w-4 h-4 text-amber-300 shrink-0" />
              <span>{downloading ? 'Preparing PDF...' : 'Download Certificate (PDF)'}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
