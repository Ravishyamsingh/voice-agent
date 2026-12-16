import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Bike, ReceiptText, ShoppingBag, Store } from "lucide-react";
import {
  ORDER_STATUSES,
  PAYMENT_STATUSES,
  can,
  formatMoney,
  type Order,
  type OrderStatus,
  type PaymentStatus,
} from "@rapida/shared";
import { OrderStatusBadge, PaymentStatusBadge } from "../components/StatusBadge";
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorPanel,
  LoadingPanel,
  Modal,
  PageHeader,
  Select,
  SuccessNote,
} from "../components/ui";
import { ApiError } from "../lib/api";
import { useAuth } from "../lib/auth";
import { formatDateTime, formatPhone, statusLabel } from "../lib/format";

type OrderFilter = "all" | OrderStatus;

export function OrdersPage() {
  const { api, me } = useAuth();
  const queryClient = useQueryClient();
  const tenant = me?.tenant;
  const canManage = me?.profile ? can(me.profile.role, "order:manage") : false;

  const [filter, setFilter] = useState<OrderFilter>("all");
  const [selected, setSelected] = useState<Order | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const ordersQuery = useQuery({
    queryKey: ["orders", tenant?.id, filter],
    enabled: Boolean(tenant),
    queryFn: () =>
      api.get<{ items: Order[] }>(
        `/orders?limit=100${filter === "all" ? "" : `&status=${filter}`}`,
      ),
  });

  const updateMutation = useMutation({
    mutationFn: (input: { id: string; status?: OrderStatus; paymentStatus?: PaymentStatus }) => {
      const { id, ...patch } = input;
      return api.patch<{ item: Order }>(`/orders/${id}`, patch);
    },
    onSuccess: (result) => {
      setError(null);
      setNotice(`${result.item.orderNumber} updated.`);
      setSelected((current) => (current && current.id === result.item.id ? result.item : current));
      void queryClient.invalidateQueries({ queryKey: ["orders"] });
      void queryClient.invalidateQueries({ queryKey: ["dashboard"] });
      void queryClient.invalidateQueries({ queryKey: ["menu"] });
    },
    onError: (cause) => {
      setNotice(null);
      setError(cause instanceof ApiError ? cause.message : "The order could not be updated.");
    },
  });

  const items = ordersQuery.data?.items ?? [];
  const counts = useMemo(() => {
    const map = new Map<OrderStatus, number>();
    for (const order of items) {
      map.set(order.status, (map.get(order.status) ?? 0) + 1);
    }
    return map;
  }, [items]);

  if (!tenant) return null;
  if (tenant.vertical !== "restaurant") return null;

  const filters: OrderFilter[] = ["all", ...ORDER_STATUSES];

  return (
    <div>
      <PageHeader
        title="Orders"
        description="Every order the receptionist takes, with stock already reserved. Mark progress and confirm payment here."
        actions={
          <Badge tone="brand">
            {items.length} {items.length === 1 ? "order" : "orders"} in view
          </Badge>
        }
      />

      {notice ? (
        <div className="mb-5">
          <SuccessNote message={notice} />
        </div>
      ) : null}
      {error ? (
        <div className="mb-5">
          <ErrorPanel message={error} />
        </div>
      ) : null}

      <Card>
        <div className="flex flex-wrap items-center gap-2 border-b border-slate-100 px-5 py-4">
          {filters.map((option) => (
            <button
              key={option}
              type="button"
              onClick={() => setFilter(option)}
              className={
                filter === option
                  ? "rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-medium text-white"
                  : "rounded-lg bg-slate-100 px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-200"
              }
            >
              {option === "all" ? "All" : statusLabel(option)}
              {option !== "all" && (counts.get(option) ?? 0) > 0 ? ` · ${counts.get(option)}` : ""}
            </button>
          ))}
        </div>

        {ordersQuery.isPending ? (
          <LoadingPanel label="Loading orders" />
        ) : ordersQuery.isError ? (
          <div className="p-5">
            <ErrorPanel
              message={
                ordersQuery.error instanceof Error
                  ? ordersQuery.error.message
                  : "Orders could not be loaded"
              }
              onRetry={() => void ordersQuery.refetch()}
            />
          </div>
        ) : items.length === 0 ? (
          <EmptyState
            icon={ShoppingBag}
            title={filter === "all" ? "No orders yet" : "No orders in this stage"}
            description="When a caller places an order, it appears here with the customer details and reserved stock."
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[980px] text-left text-sm">
              <thead className="border-b border-slate-100 text-xs uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="px-5 py-3 font-medium">Order</th>
                  <th className="px-5 py-3 font-medium">Customer</th>
                  <th className="px-5 py-3 font-medium">Items</th>
                  <th className="px-5 py-3 font-medium">Total</th>
                  <th className="px-5 py-3 font-medium">Handover</th>
                  <th className="px-5 py-3 font-medium">Payment</th>
                  <th className="px-5 py-3 font-medium">Status</th>
                  <th className="px-5 py-3 text-right font-medium">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {items.map((order) => (
                  <tr key={order.id} className="hover:bg-slate-50/70">
                    <td className="px-5 py-4">
                      <p className="font-medium text-slate-900">{order.orderNumber}</p>
                      <p className="text-xs text-slate-500">
                        {formatDateTime(order.createdAt, tenant.timezone)}
                      </p>
                    </td>
                    <td className="px-5 py-4">
                      <p className="text-slate-800">{order.customerName}</p>
                      <p className="text-xs text-slate-500">{formatPhone(order.customerPhone)}</p>
                    </td>
                    <td className="max-w-[220px] px-5 py-4">
                      <p className="truncate text-slate-600">
                        {order.items.map((item) => `${item.quantity}× ${item.name}`).join(", ")}
                      </p>
                    </td>
                    <td className="whitespace-nowrap px-5 py-4 font-medium text-slate-900">
                      {formatMoney(order.totalCents, tenant.currency) ?? "On request"}
                    </td>
                    <td className="px-5 py-4">
                      <span className="inline-flex items-center gap-1.5 text-xs text-slate-600">
                        {order.fulfillment === "pickup" ? (
                          <Store className="h-3.5 w-3.5" />
                        ) : (
                          <Bike className="h-3.5 w-3.5" />
                        )}
                        {order.fulfillment === "pickup" ? "Pickup" : "Delivery"}
                      </span>
                    </td>
                    <td className="px-5 py-4">
                      <PaymentStatusBadge status={order.paymentStatus} />
                    </td>
                    <td className="px-5 py-4">
                      <OrderStatusBadge status={order.status} />
                    </td>
                    <td className="px-5 py-4 text-right">
                      <Button size="sm" variant="ghost" onClick={() => setSelected(order)}>
                        <ReceiptText className="h-3.5 w-3.5" />
                        View
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Modal
        open={selected !== null}
        onClose={() => setSelected(null)}
        title={selected ? `Order ${selected.orderNumber}` : "Order"}
        description={
          selected
            ? `${formatDateTime(selected.createdAt, tenant.timezone)} · ${selected.customerName}`
            : undefined
        }
        width="lg"
      >
        {selected ? (
          <div className="space-y-5">
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="rounded-lg border border-slate-200 bg-slate-50/70 px-4 py-3">
                <p className="text-xs font-medium text-slate-500">Customer</p>
                <p className="mt-0.5 text-sm text-slate-900">{selected.customerName}</p>
                <p className="text-xs text-slate-500">{formatPhone(selected.customerPhone)}</p>
              </div>
              <div className="rounded-lg border border-slate-200 bg-slate-50/70 px-4 py-3">
                <p className="text-xs font-medium text-slate-500">Handover</p>
                <p className="mt-0.5 text-sm capitalize text-slate-900">{selected.fulfillment}</p>
                <p className="text-xs text-slate-500">
                  {selected.address ?? "Pickup from the business"}
                </p>
              </div>
            </div>

            <div className="divide-y divide-slate-100 rounded-lg border border-slate-200">
              {selected.items.map((item) => (
                <div
                  key={item.menuItemId}
                  className="flex items-center justify-between gap-3 px-4 py-2.5 text-sm"
                >
                  <span className="text-slate-700">
                    {item.quantity}× {item.name}
                  </span>
                  <span className="text-slate-500">
                    {formatMoney(
                      item.unitPriceCents === null ? null : item.unitPriceCents * item.quantity,
                      tenant.currency,
                    ) ?? "On request"}
                  </span>
                </div>
              ))}
              <div className="flex items-center justify-between gap-3 px-4 py-3 text-sm font-semibold text-slate-900">
                <span>Total</span>
                <span>{formatMoney(selected.totalCents, tenant.currency) ?? "On request"}</span>
              </div>
            </div>

            {selected.notes ? (
              <div>
                <p className="text-xs font-medium text-slate-500">Notes</p>
                <p className="mt-1 text-sm text-slate-700">{selected.notes}</p>
              </div>
            ) : null}

            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <p className="mb-1.5 text-xs font-medium text-slate-500">Order status</p>
                <Select
                  value={selected.status}
                  disabled={!canManage || updateMutation.isPending}
                  onChange={(event) =>
                    updateMutation.mutate({
                      id: selected.id,
                      status: event.target.value as OrderStatus,
                    })
                  }
                >
                  {ORDER_STATUSES.map((status) => (
                    <option key={status} value={status}>
                      {statusLabel(status)}
                    </option>
                  ))}
                </Select>
              </div>
              <div>
                <p className="mb-1.5 text-xs font-medium text-slate-500">Payment</p>
                <Select
                  value={selected.paymentStatus}
                  disabled={!canManage || updateMutation.isPending}
                  onChange={(event) =>
                    updateMutation.mutate({
                      id: selected.id,
                      paymentStatus: event.target.value as PaymentStatus,
                    })
                  }
                >
                  {PAYMENT_STATUSES.map((status) => (
                    <option key={status} value={status}>
                      {statusLabel(status)}
                    </option>
                  ))}
                </Select>
              </div>
            </div>
            <p className="text-xs text-slate-500">
              Cancelling an order returns its reserved stock to the menu.
            </p>
          </div>
        ) : null}
      </Modal>
    </div>
  );
}
