import { useMemo, useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Boxes, Minus, Package, Pencil, Plus, Search, UtensilsCrossed } from "lucide-react";
import type { MenuItem } from "@rapida/shared";
import { can, formatMoney } from "@rapida/shared";
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorPanel,
  Field,
  Input,
  LoadingPanel,
  Modal,
  PageHeader,
  Select,
  SuccessNote,
  Textarea,
} from "../components/ui";
import { ApiError } from "../lib/api";
import { useAuth } from "../lib/auth";

interface MenuForm {
  name: string;
  description: string;
  price: string;
  availableQuantity: string;
  unit: string;
  category: string;
  pickupNote: string;
  deliveryNote: string;
  active: boolean;
}

const emptyForm: MenuForm = {
  name: "",
  description: "",
  price: "",
  availableQuantity: "0",
  unit: "piece",
  category: "Mains",
  pickupNote: "",
  deliveryNote: "",
  active: true,
};

function formFromItem(item: MenuItem): MenuForm {
  return {
    name: item.name,
    description: item.description,
    price: item.priceCents === null ? "" : (item.priceCents / 100).toFixed(2),
    availableQuantity: String(item.availableQuantity),
    unit: item.unit,
    category: item.category,
    pickupNote: item.pickupNote ?? "",
    deliveryNote: item.deliveryNote ?? "",
    active: item.active,
  };
}

export function MenuPage() {
  const { api, me } = useAuth();
  const queryClient = useQueryClient();
  const tenant = me?.tenant;
  const canManage = me?.profile ? can(me.profile.role, "menu:manage") : false;

  const [search, setSearch] = useState("");
  const [showInactive, setShowInactive] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<MenuItem | null>(null);
  const [form, setForm] = useState<MenuForm>(emptyForm);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const menuQuery = useQuery({
    queryKey: ["menu", tenant?.id, showInactive],
    enabled: Boolean(tenant),
    queryFn: () =>
      api.get<{ items: MenuItem[] }>(`/menu${showInactive ? "?includeInactive=true" : ""}`),
  });

  const saveMutation = useMutation({
    mutationFn: (values: MenuForm) => {
      const payload = {
        name: values.name.trim(),
        description: values.description.trim(),
        priceCents: values.price.trim() ? Math.round(Number.parseFloat(values.price) * 100) : null,
        availableQuantity: Number.parseInt(values.availableQuantity, 10) || 0,
        unit: values.unit.trim() || "piece",
        category: values.category.trim() || "Menu",
        pickupNote: values.pickupNote.trim() || null,
        deliveryNote: values.deliveryNote.trim() || null,
        active: values.active,
      };
      return editing
        ? api.patch<{ item: MenuItem }>(`/menu/${editing.id}`, payload)
        : api.post<{ item: MenuItem }>("/menu", payload);
    },
    onSuccess: (result) => {
      setNotice(
        editing ? `${result.item.name} updated.` : `${result.item.name} added to the menu.`,
      );
      setError(null);
      setModalOpen(false);
      void queryClient.invalidateQueries({ queryKey: ["menu"] });
      void queryClient.invalidateQueries({ queryKey: ["dashboard"] });
    },
    onError: (cause) => {
      setError(cause instanceof ApiError ? cause.message : "The menu item could not be saved.");
      if (cause instanceof ApiError) {
        const details = cause.details as { fields?: Record<string, string[] | string> } | undefined;
        if (details?.fields) {
          const mapped: Record<string, string> = {};
          for (const [key, value] of Object.entries(details.fields)) {
            mapped[key] = Array.isArray(value) ? (value[0] ?? "") : value;
          }
          setFieldErrors(mapped);
        }
      }
    },
  });

  const stockMutation = useMutation({
    mutationFn: (input: { item: MenuItem; delta: number }) =>
      api.patch<{ item: MenuItem }>(`/menu/${input.item.id}/stock`, {
        delta: input.delta,
      }),
    onSuccess: () => {
      setError(null);
      void queryClient.invalidateQueries({ queryKey: ["menu"] });
      void queryClient.invalidateQueries({ queryKey: ["dashboard"] });
    },
    onError: (cause) => {
      setError(cause instanceof ApiError ? cause.message : "Stock could not be updated.");
    },
  });

  const items = menuQuery.data?.items ?? [];
  const visible = useMemo(() => {
    const term = search.trim().toLowerCase();
    return items.filter(
      (item) =>
        !term ||
        item.name.toLowerCase().includes(term) ||
        item.category.toLowerCase().includes(term),
    );
  }, [items, search]);

  if (!tenant) return null;
  if (tenant.vertical !== "restaurant") return null;

  const totalStock = items.reduce((sum, item) => sum + item.availableQuantity, 0);
  const outOfStock = items.filter((item) => item.availableQuantity === 0).length;
  const lowStock = items.filter(
    (item) => item.availableQuantity > 0 && item.availableQuantity <= 3,
  ).length;

  function openCreate() {
    setEditing(null);
    setForm(emptyForm);
    setFieldErrors({});
    setError(null);
    setModalOpen(true);
  }

  function openEdit(item: MenuItem) {
    setEditing(item);
    setForm(formFromItem(item));
    setFieldErrors({});
    setError(null);
    setModalOpen(true);
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setFieldErrors({});
    saveMutation.mutate(form);
  }

  return (
    <div>
      <PageHeader
        title="Menu and stock"
        description="The receptionist answers menu questions and places orders from this live list. Stock is reduced automatically with every order."
        actions={
          canManage ? (
            <Button onClick={openCreate}>
              <Plus className="h-4 w-4" />
              Add dish
            </Button>
          ) : undefined
        }
      />

      {notice ? (
        <div className="mb-5">
          <SuccessNote message={notice} />
        </div>
      ) : null}
      {error && !modalOpen ? (
        <div className="mb-5">
          <ErrorPanel message={error} />
        </div>
      ) : null}

      <div className="mb-6 grid gap-4 sm:grid-cols-3">
        <Card className="p-5">
          <div className="flex items-center justify-between">
            <div>
              <p className="text-sm text-slate-500">Dishes listed</p>
              <p className="mt-1 text-2xl font-semibold text-slate-900">{items.length}</p>
            </div>
            <span className="rounded-lg bg-brand-50 p-2.5 text-brand-700">
              <UtensilsCrossed className="h-5 w-5" />
            </span>
          </div>
        </Card>
        <Card className="p-5">
          <div className="flex items-center justify-between">
            <div>
              <p className="text-sm text-slate-500">Units in stock</p>
              <p className="mt-1 text-2xl font-semibold text-slate-900">{totalStock}</p>
            </div>
            <span className="rounded-lg bg-sky-50 p-2.5 text-sky-700">
              <Boxes className="h-5 w-5" />
            </span>
          </div>
        </Card>
        <Card className="p-5">
          <div className="flex items-center justify-between">
            <div>
              <p className="text-sm text-slate-500">Needs attention</p>
              <p className="mt-1 text-2xl font-semibold text-slate-900">{outOfStock + lowStock}</p>
              <p className="text-xs text-slate-500">
                {outOfStock} out of stock · {lowStock} low
              </p>
            </div>
            <span className="rounded-lg bg-amber-50 p-2.5 text-amber-700">
              <Package className="h-5 w-5" />
            </span>
          </div>
        </Card>
      </div>

      <Card>
        <div className="flex flex-wrap items-center gap-3 border-b border-slate-100 px-5 py-4">
          <div className="relative min-w-[220px] flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <Input
              className="pl-9"
              placeholder="Search dishes or categories"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          </div>
          <label className="flex items-center gap-2 text-xs font-medium text-slate-600">
            <input
              type="checkbox"
              className="h-4 w-4 rounded border-slate-300 text-brand-600"
              checked={showInactive}
              onChange={(event) => setShowInactive(event.target.checked)}
            />
            Show inactive
          </label>
        </div>

        {menuQuery.isPending ? (
          <LoadingPanel label="Loading the menu" />
        ) : menuQuery.isError ? (
          <div className="p-5">
            <ErrorPanel
              message={
                menuQuery.error instanceof Error ? menuQuery.error.message : "Menu unavailable"
              }
              onRetry={() => void menuQuery.refetch()}
            />
          </div>
        ) : visible.length === 0 ? (
          <EmptyState
            icon={UtensilsCrossed}
            title={items.length === 0 ? "The menu is empty" : "No dishes match"}
            description={
              items.length === 0
                ? "Add the first dish so the receptionist can answer menu questions and take orders."
                : "Try another search term or show inactive dishes."
            }
            action={
              canManage && items.length === 0 ? (
                <Button onClick={openCreate}>Add the first dish</Button>
              ) : undefined
            }
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[900px] text-left text-sm">
              <thead className="border-b border-slate-100 text-xs uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="px-5 py-3 font-medium">Dish</th>
                  <th className="px-5 py-3 font-medium">Price</th>
                  <th className="px-5 py-3 font-medium">Stock</th>
                  <th className="px-5 py-3 font-medium">Handover</th>
                  <th className="px-5 py-3 font-medium">Status</th>
                  {canManage ? <th className="px-5 py-3 text-right font-medium">Actions</th> : null}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {visible.map((item) => {
                  const price = formatMoney(item.priceCents, tenant.currency);
                  return (
                    <tr key={item.id} className="hover:bg-slate-50/70">
                      <td className="px-5 py-4">
                        <p className="font-medium text-slate-900">{item.name}</p>
                        <p className="mt-0.5 max-w-md truncate text-xs text-slate-500">
                          {item.category}
                          {item.description ? ` · ${item.description}` : ""}
                        </p>
                      </td>
                      <td className="whitespace-nowrap px-5 py-4 text-slate-700">
                        {price ?? "On request"}
                      </td>
                      <td className="px-5 py-4">
                        {canManage ? (
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              aria-label={`Remove one ${item.name}`}
                              disabled={item.availableQuantity === 0 || stockMutation.isPending}
                              onClick={() => stockMutation.mutate({ item, delta: -1 })}
                              className="rounded-md border border-slate-200 p-1 text-slate-500 hover:bg-slate-100 disabled:opacity-40"
                            >
                              <Minus className="h-3.5 w-3.5" />
                            </button>
                            <span className="min-w-[3.5rem] text-center font-medium text-slate-800">
                              {item.availableQuantity} {item.unit}
                            </span>
                            <button
                              type="button"
                              aria-label={`Add one ${item.name}`}
                              disabled={stockMutation.isPending}
                              onClick={() => stockMutation.mutate({ item, delta: 1 })}
                              className="rounded-md border border-slate-200 p-1 text-slate-500 hover:bg-slate-100 disabled:opacity-40"
                            >
                              <Plus className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        ) : (
                          <span className="font-medium text-slate-800">
                            {item.availableQuantity} {item.unit}
                          </span>
                        )}
                      </td>
                      <td className="max-w-[220px] px-5 py-4 text-xs text-slate-500">
                        {item.pickupNote ?? "No pickup note"}
                        {item.deliveryNote ? ` · ${item.deliveryNote}` : ""}
                      </td>
                      <td className="px-5 py-4">
                        <Badge
                          tone={
                            !item.active
                              ? "slate"
                              : item.availableQuantity === 0
                                ? "red"
                                : item.availableQuantity <= 3
                                  ? "amber"
                                  : "green"
                          }
                        >
                          {!item.active
                            ? "Inactive"
                            : item.availableQuantity === 0
                              ? "Out of stock"
                              : item.availableQuantity <= 3
                                ? "Low stock"
                                : "Available"}
                        </Badge>
                      </td>
                      {canManage ? (
                        <td className="px-5 py-4 text-right">
                          <Button size="sm" variant="ghost" onClick={() => openEdit(item)}>
                            <Pencil className="h-3.5 w-3.5" />
                            Edit
                          </Button>
                        </td>
                      ) : null}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editing ? `Edit ${editing.name}` : "Add a dish"}
        description="Only active dishes with stock are offered to callers."
        width="lg"
        footer={
          <>
            <Button variant="secondary" onClick={() => setModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" form="menu-form" loading={saveMutation.isPending}>
              {editing ? "Save changes" : "Add dish"}
            </Button>
          </>
        }
      >
        <form id="menu-form" className="grid gap-4 sm:grid-cols-2" onSubmit={submit}>
          {error ? (
            <div className="sm:col-span-2">
              <ErrorPanel message={error} />
            </div>
          ) : null}
          <Field
            label="Dish name"
            htmlFor="dish-name"
            error={fieldErrors.name}
            className="sm:col-span-2"
          >
            <Input
              id="dish-name"
              required
              value={form.name}
              onChange={(event) => setForm({ ...form, name: event.target.value })}
              placeholder="Home-style chicken biryani"
            />
          </Field>
          <Field label="Category" htmlFor="dish-category">
            <Input
              id="dish-category"
              value={form.category}
              onChange={(event) => setForm({ ...form, category: event.target.value })}
              placeholder="Mains"
            />
          </Field>
          <Field
            label={`Price (${tenant.currency})`}
            htmlFor="dish-price"
            hint="Leave blank if the price is not published."
          >
            <Input
              id="dish-price"
              type="number"
              min="0"
              step="0.01"
              value={form.price}
              onChange={(event) => setForm({ ...form, price: event.target.value })}
            />
          </Field>
          <Field label="Quantity available" htmlFor="dish-quantity">
            <Input
              id="dish-quantity"
              type="number"
              min="0"
              step="1"
              required
              value={form.availableQuantity}
              onChange={(event) => setForm({ ...form, availableQuantity: event.target.value })}
            />
          </Field>
          <Field label="Unit" htmlFor="dish-unit">
            <Input
              id="dish-unit"
              value={form.unit}
              onChange={(event) => setForm({ ...form, unit: event.target.value })}
              placeholder="plate, box, piece"
            />
          </Field>
          <Field label="Description" htmlFor="dish-description" className="sm:col-span-2">
            <Textarea
              id="dish-description"
              rows={2}
              value={form.description}
              onChange={(event) => setForm({ ...form, description: event.target.value })}
            />
          </Field>
          <Field label="Pickup note" htmlFor="dish-pickup">
            <Input
              id="dish-pickup"
              value={form.pickupNote}
              onChange={(event) => setForm({ ...form, pickupNote: event.target.value })}
              placeholder="Common pickup point, 12:30 to 14:00"
            />
          </Field>
          <Field label="Delivery note" htmlFor="dish-delivery">
            <Input
              id="dish-delivery"
              value={form.deliveryNote}
              onChange={(event) => setForm({ ...form, deliveryNote: event.target.value })}
              placeholder="Doorstep delivery within 4 km"
            />
          </Field>
          <div className="sm:col-span-2">
            <Select
              value={form.active ? "active" : "inactive"}
              onChange={(event) => setForm({ ...form, active: event.target.value === "active" })}
            >
              <option value="active">Active and offered to callers</option>
              <option value="inactive">Inactive and hidden</option>
            </Select>
          </div>
        </form>
      </Modal>
    </div>
  );
}
