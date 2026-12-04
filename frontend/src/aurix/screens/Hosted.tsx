import type { ReactNode } from 'react';
import { useNavigate } from 'react-router';
import { ArrowLeft } from 'lucide-react';

/**
 * A section of the original interface shown inside the AURIX shell, in AURIX
 * colours, until Milestone 4 rebuilds it. It says so, so nobody mistakes it
 * for finished AURIX design.
 */
export function HostedSection({
  title,
  lede,
  back,
  children,
}: {
  title: string;
  lede: string;
  back: { to: string; label: string };
  children: ReactNode;
}) {
  const navigate = useNavigate();
  return (
    <div className="ax-hosted">
      <header className="ax-hosted__head">
        <button type="button" className="ax-btn ax-btn--ghost ax-btn--sm" onClick={() => navigate(back.to)}>
          <ArrowLeft size={14} /> {back.label}
        </button>
        <div style={{ minWidth: 0 }}>
          <h1 className="ax-h2">{title}</h1>
          <p className="ax-faint" style={{ fontSize: 12.5, marginTop: 2 }}>
            {lede}
          </p>
        </div>
      </header>
      <div className="ax-hosted__body">{children}</div>
    </div>
  );
}
