import { Icon } from "@ttyx/ui-kit";
import type { ReactNode } from "react";
import "./primitives.scss";

export type StatusTone = "running" | "stopped" | "starting" | "error" | "muted";

export function StatusPill({
  tone,
  label,
  testId,
}: {
  tone: StatusTone;
  label: string;
  testId?: string;
}) {
  return (
    <span className="proto-pill" data-tone={tone} data-testid={testId}>
      <span className="proto-pill__dot" aria-hidden="true" />
      <span className="proto-pill__label">{label}</span>
    </span>
  );
}

export function SectionHead({
  title,
  count,
  actions,
  id,
}: {
  title: string;
  count?: number;
  actions?: ReactNode;
  id?: string;
}) {
  return (
    <div className="proto-section-head" id={id}>
      <span className="proto-section-head__label">
        <span className="proto-section-head__dash" aria-hidden="true" />
        {title}
        {typeof count === "number" ? (
          <span className="proto-section-head__count">{count}</span>
        ) : null}
      </span>
      {actions ? (
        <span className="proto-section-head__actions">{actions}</span>
      ) : null}
    </div>
  );
}

export function EmptyState({
  title,
  detail,
  action,
  testId,
}: {
  title: string;
  detail?: ReactNode;
  action?: ReactNode;
  testId?: string;
}) {
  return (
    <div className="proto-empty" data-testid={testId}>
      <span className="proto-empty__title">{title}</span>
      {detail ? <span className="proto-empty__detail">{detail}</span> : null}
      {action ? <span className="proto-empty__action">{action}</span> : null}
    </div>
  );
}

export function ErrorBanner({
  message,
  onDismiss,
  testId,
}: {
  message: string;
  onDismiss?: () => void;
  testId?: string;
}) {
  return (
    <div className="proto-error" role="alert" data-testid={testId}>
      <Icon
        name="error-warning"
        className="proto-error__icon"
        aria-hidden="true"
      />
      <span className="proto-error__text">{message}</span>
      {onDismiss ? (
        <button
          type="button"
          className="proto-error__dismiss"
          aria-label="Dismiss error"
          onClick={onDismiss}
        >
          <Icon name="close" aria-hidden="true" />
        </button>
      ) : null}
    </div>
  );
}
