import type {
  BookingStatus,
  CallStatus,
  MessageStatus,
  OrderStatus,
  PaymentStatus,
  TenantStatus,
} from "@rapida/shared";
import { statusLabel } from "../lib/format";
import { Badge } from "./ui";

type BadgeTone = "slate" | "green" | "amber" | "red" | "blue" | "brand";

const callTones: Record<CallStatus, BadgeTone> = {
  ringing: "amber",
  in_progress: "brand",
  completed: "green",
  failed: "red",
  no_answer: "amber",
  busy: "red",
};

const bookingTones: Record<BookingStatus, BadgeTone> = {
  confirmed: "green",
  cancelled: "slate",
  completed: "blue",
  no_show: "red",
};

const messageTones: Record<MessageStatus, BadgeTone> = {
  new: "amber",
  handled: "green",
};

const tenantTones: Record<TenantStatus, BadgeTone> = {
  active: "green",
  suspended: "red",
};

const orderTones: Record<OrderStatus, BadgeTone> = {
  pending: "amber",
  confirmed: "brand",
  ready: "blue",
  completed: "green",
  cancelled: "slate",
};

const paymentTones: Record<PaymentStatus, BadgeTone> = {
  unpaid: "amber",
  paid: "green",
  refund_pending: "red",
};

export function CallStatusBadge({ status }: { status: CallStatus }) {
  return (
    <Badge tone={callTones[status]}>
      {status === "in_progress" ? (
        <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-brand-600" />
      ) : null}
      {statusLabel(status)}
    </Badge>
  );
}

export function BookingStatusBadge({ status }: { status: BookingStatus }) {
  return <Badge tone={bookingTones[status]}>{statusLabel(status)}</Badge>;
}

export function MessageStatusBadge({ status }: { status: MessageStatus }) {
  return <Badge tone={messageTones[status]}>{statusLabel(status)}</Badge>;
}

export function TenantStatusBadge({ status }: { status: TenantStatus }) {
  return <Badge tone={tenantTones[status]}>{statusLabel(status)}</Badge>;
}

export function OrderStatusBadge({ status }: { status: OrderStatus }) {
  return <Badge tone={orderTones[status]}>{statusLabel(status)}</Badge>;
}

export function PaymentStatusBadge({ status }: { status: PaymentStatus }) {
  return <Badge tone={paymentTones[status]}>{statusLabel(status)}</Badge>;
}
