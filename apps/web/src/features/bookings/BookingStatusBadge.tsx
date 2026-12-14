import type { BookingStatus } from '../../api/types.ts';
import { Badge, type BadgeTone } from '../../components/ui/Badge.tsx';

const STATUS: Record<BookingStatus, { label: string; tone: BadgeTone }> = {
  PENDING: { label: 'Awaiting payment', tone: 'info' },
  CONFIRMED: { label: 'Confirmed', tone: 'success' },
  PAYMENT_FAILED: { label: 'Payment failed', tone: 'danger' },
  CANCELLED: { label: 'Cancelled', tone: 'neutral' },
  EXPIRED: { label: 'Expired', tone: 'neutral' },
};

export function BookingStatusBadge({ status }: { status: BookingStatus }) {
  const { label, tone } = STATUS[status];
  return <Badge tone={tone}>{label}</Badge>;
}
