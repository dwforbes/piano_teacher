import React, { useEffect, useRef, useState } from 'react';
import { ChevronDown } from 'lucide-react';

interface ToolbarPopoverProps {
  /** Icon rendered on the pill */
  icon?: React.ReactNode;
  /** Main button text */
  label: string;
  /** Compact status badges shown inline inside the pill (e.g. ['&', 'DO'] or ['3']) */
  badges?: string[];
  /** Whether the main control (or any option inside) is active */
  active?: boolean;
  /** Optional primary click action -> turns the trigger into a DAW-style split button */
  onPrimaryClick?: () => void;
  primaryTitle?: string;
  menuTitle?: string;
  /** Dropdown alignment relative to trigger */
  align?: 'left' | 'right';
  /** Visual variant: control-bar pill vs subcontrol-bar chip */
  variant?: 'pill' | 'chip';
  children: React.ReactNode;
}

/**
 * Reusable DAW-style split-button / popover dropdown menu for compact single-line toolbars.
 * Handles click-outside and Escape dismissal cleanly with zero layout shift.
 */
export const ToolbarPopover: React.FC<ToolbarPopoverProps> = ({
  icon,
  label,
  badges = [],
  active = false,
  onPrimaryClick,
  primaryTitle,
  menuTitle,
  align = 'right',
  variant = 'pill',
  children,
}) => {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const baseCls = variant === 'chip' ? 'tb-pop-chip' : 'tb-pop-pill';

  return (
    <div ref={rootRef} className={`tb-popover-wrap ${open ? 'is-open' : ''}`}>
      {onPrimaryClick ? (
        <div className={`tb-split-group ${baseCls} ${active ? 'active' : ''}`}>
          <button
            type="button"
            className="tb-split-main"
            onClick={onPrimaryClick}
            title={primaryTitle}
            aria-pressed={active}
          >
            {icon}
            <span>{label}</span>
            {badges.length > 0 && (
              <span className="tb-badges">
                {badges.map((b) => (
                  <span key={b} className="tb-mini-badge">
                    {b}
                  </span>
                ))}
              </span>
            )}
          </button>
          <button
            type="button"
            className={`tb-split-caret ${open ? 'is-open' : ''}`}
            onClick={() => setOpen((v) => !v)}
            aria-expanded={open}
            aria-haspopup="menu"
            title={menuTitle ?? `More ${label} options`}
          >
            <ChevronDown size={12} />
          </button>
        </div>
      ) : (
        <button
          type="button"
          className={`tb-menu-trigger ${baseCls} ${active ? 'active' : ''} ${open ? 'is-open' : ''}`}
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          aria-haspopup="menu"
          title={menuTitle}
        >
          {icon}
          <span>{label}</span>
          {badges.length > 0 && (
            <span className="tb-badges">
              {badges.map((b) => (
                <span key={b} className="tb-mini-badge">
                  {b}
                </span>
              ))}
            </span>
          )}
          <ChevronDown size={12} className="tb-caret-icon" />
        </button>
      )}

      {open && (
        <div
          className={`tb-popover-menu align-${align}`}
          role="menu"
          onClick={(e) => e.stopPropagation()}
        >
          {children}
        </div>
      )}
    </div>
  );
};

interface ToolbarToggleRowProps {
  label: string;
  description?: string;
  checked: boolean;
  onChange: () => void;
  badge?: string;
}

export const ToolbarToggleRow: React.FC<ToolbarToggleRowProps> = ({
  label,
  description,
  checked,
  onChange,
  badge,
}) => (
  <button
    type="button"
    role="menuitemcheckbox"
    aria-checked={checked}
    className={`tb-toggle-row ${checked ? 'is-checked' : ''}`}
    onClick={onChange}
  >
    <div className="tb-toggle-text">
      <span className="tb-toggle-label">
        {label}
        {badge && <span className="tb-row-badge">{badge}</span>}
      </span>
      {description && <span className="tb-toggle-desc">{description}</span>}
    </div>
    <span className={`tb-switch ${checked ? 'is-on' : ''}`} aria-hidden="true">
      <span className="tb-switch-knob" />
    </span>
  </button>
);
