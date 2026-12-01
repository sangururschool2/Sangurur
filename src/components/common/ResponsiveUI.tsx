import React, { useEffect } from 'react';
import { X } from 'lucide-react';

export interface ResponsiveModalProps {
  open: boolean;
  onClose?: () => void;
  title?: React.ReactNode;
  subtitle?: React.ReactNode;
  icon?: React.ReactNode;
  maxWidthClass?: string;
  headerVariant?: 'emerald' | 'blue' | 'slate' | 'amber' | 'rose' | 'none';
  closeDisabled?: boolean;
  children: React.ReactNode;
  footer?: React.ReactNode;
}

const HEADER_VARIANT_MAP: Record<NonNullable<ResponsiveModalProps['headerVariant']>, string> = {
  emerald: 'bg-emerald-800 text-white',
  blue: 'bg-blue-800 text-white',
  slate: 'bg-slate-900 text-white',
  amber: 'bg-amber-700 text-white',
  rose: 'bg-rose-700 text-white',
  none: '',
};

/**
 * Shared mobile-first modal shell:
 * - Safe viewport scrolling (`overflow-y-auto` backdrop + `max-h-[92dvh]` dialog)
 * - Body scroll lock while open
 * - Escape key dismissal (when onClose is provided and not closeDisabled)
 * - Minimum 44x44px touch close control
 */
export const ResponsiveModal: React.FC<ResponsiveModalProps> = ({
  open,
  onClose,
  title,
  subtitle,
  icon,
  maxWidthClass = 'max-w-lg',
  headerVariant = 'emerald',
  closeDisabled = false,
  children,
  footer,
}) => {
  useEffect(() => {
    if (!open) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && onClose && !closeDisabled) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [open, onClose, closeDisabled]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs overflow-y-auto flex items-end sm:items-center justify-center p-2 sm:p-4"
      role="dialog"
      aria-modal="true"
    >
      <div
        className={`bg-white rounded-2xl ${maxWidthClass} w-full shadow-2xl border border-slate-200 overflow-hidden flex flex-col max-h-[92dvh] my-auto`}
      >
        {headerVariant !== 'none' && (title || onClose) && (
          <div
            className={`${HEADER_VARIANT_MAP[headerVariant]} px-4 py-3.5 sm:px-5 sm:py-4 flex items-center justify-between gap-3 shrink-0`}
          >
            <div className="flex items-center gap-3 min-w-0">
              {icon && <div className="shrink-0">{icon}</div>}
              <div className="min-w-0">
                {title && (
                  <h3 className="font-extrabold text-base leading-snug break-words">{title}</h3>
                )}
                {subtitle && (
                  <p className="text-xs sm:text-sm text-white/85 mt-0.5 break-words">{subtitle}</p>
                )}
              </div>
            </div>
            {onClose && (
              <button
                type="button"
                disabled={closeDisabled}
                onClick={onClose}
                aria-label="Close modal"
                className="min-w-[44px] min-h-[44px] -mr-2 inline-flex items-center justify-center rounded-xl text-white/80 hover:text-white hover:bg-white/10 disabled:opacity-40 transition shrink-0 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            )}
          </div>
        )}

        <div className="overflow-y-auto flex-1 min-h-0">{children}</div>

        {footer && (
          <div className="px-4 py-3 sm:px-5 sm:py-3.5 bg-slate-50 border-t border-slate-200 shrink-0">
            {footer}
          </div>
        )}
      </div>
    </div>
  );
};
