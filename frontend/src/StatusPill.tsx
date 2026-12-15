import { statusLabel, statusTone } from './presentation';

export function StatusPill({ status }: { status: string | null | undefined }) {
  return (
    <span className={`status-pill status-${statusTone(status)}`} role="status">
      <span className="status-indicator" aria-hidden="true" />
      {statusLabel(status)}
    </span>
  );
}
