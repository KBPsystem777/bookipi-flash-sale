import { Activity, Clock, PackageCheck, ShoppingBag } from 'lucide-react';
import type { SaleStatus as SaleStatusModel } from '../api/client';

interface Props {
  status: SaleStatusModel | null;
  loading: boolean;
  error: string | null;
}

export function SaleStatus({ status, loading, error }: Props) {
  if (loading && !status) {
    return (
      <section className="panel status-grid" aria-busy="true" aria-label="Loading sale status">
        {Array.from({ length: 4 }).map((_, index) => (
          <div className="metric skeleton" key={index} />
        ))}
      </section>
    );
  }

  if (error && !status) {
    return (
      <section className="panel error-state" role="status">
        <strong>API unavailable</strong>
        <span>{error}</span>
      </section>
    );
  }

  return (
    <section className="panel status-grid" aria-label="Sale status">
      <Metric
        icon={<Activity size={18} />}
        label="State"
        value={status?.active ? 'Live' : 'Closed'}
        tone={status?.active ? 'good' : 'muted'}
      />
      <Metric icon={<ShoppingBag size={18} />} label="Remaining" value={status?.stock ?? 0} />
      <Metric icon={<PackageCheck size={18} />} label="Reserved" value={status?.purchasedCount ?? 0} />
      <Metric icon={<Clock size={18} />} label="Window" value={formatWindow(status)} />
    </section>
  );
}

function Metric({
  icon,
  label,
  value,
  tone
}: {
  icon: React.ReactNode;
  label: string;
  value: React.ReactNode;
  tone?: 'good' | 'muted';
}) {
  return (
    <div className={`metric ${tone ?? ''}`}>
      <div className="metric-icon" aria-hidden="true">
        {icon}
      </div>
      <span>{label}</span>
      <strong>{value}</strong>
    </div>
  );
}

function formatWindow(status: SaleStatusModel | null): string {
  if (!status?.startTime || !status.endTime) return 'Not set';
  const start = new Date(status.startTime).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  const end = new Date(status.endTime).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  return `${start} - ${end}`;
}
