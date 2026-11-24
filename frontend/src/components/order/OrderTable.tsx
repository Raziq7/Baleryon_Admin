import { useEffect, useState } from "react";
import { useNavigate } from "react-router";
import { useOrderStore, type Order, type OrderFilters } from "../../store/orderStore";
import {
  Table,
  TableBody,
  TableCell,
  TableHeader,
  TableRow,
} from "../ui/table";
import Button from "../ui/button/Button";
import PaginationControls from "../ui/pagination/PaginationControls";
import { InlineLoader } from "../common/Loader";

const PAGE_SIZE = 10; // keep in sync with the backend default limit

// Add more here if your orders use other statuses (e.g. CONFIRMED, PROCESSING)
const STATUS_TABS = [
  { value: "", label: "All" },
  { value: "PENDING", label: "Pending" },
  { value: "CONFIRMED", label: "Confirmed" },
  { value: "PROCESSING", label: "Processing" },
  { value: "SHIPPED", label: "Shipped" },
  { value: "OUT_FOR_DELIVERY", label: "Out for delivery" },
  { value: "DELIVERED", label: "Delivered" },
  { value: "CANCELLED", label: "Cancelled" },
  { value: "RETURNED", label: "Returned" },
];

const PAYMENT_STATUS_OPTIONS = [
  { value: "", label: "All payments" },
  { value: "SUCCESS", label: "Success" },
  { value: "PENDING", label: "Pending" },
  { value: "FAILED", label: "Failed" },
  { value: "REFUNDED", label: "Refunded" },
];

const PAYMENT_METHOD_OPTIONS = [
  { value: "", label: "All methods" },
  { value: "COD", label: "Cash on delivery" },
  { value: "PREPAID", label: "Prepaid" },
];

const QUICK_RANGES = [
  { label: "Today", days: 0 },
  { label: "Last 7 days", days: 7 },
  { label: "Last 30 days", days: 30 },
  { label: "Last 90 days", days: 90 },
];

// min-w-0 + appearance-none stop native date inputs from forcing the page wider
const inputClass =
  "h-11 w-full min-w-0 appearance-none rounded-xl border border-gray-200 bg-white px-3.5 text-sm text-gray-800 placeholder:text-gray-400 focus:border-brand-300 focus:outline-none focus:ring-4 focus:ring-brand-500/10 dark:border-gray-700 dark:bg-gray-900 dark:text-white/90 dark:placeholder:text-gray-500 dark:focus:border-brand-800";

const toInputDate = (d: Date) => {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

const daysAgo = (n: number) => {
  const d = new Date();
  d.setDate(d.getDate() - n);
  return toInputDate(d);
};

const formatChipDate = (value: string) =>
  new Date(`${value}T00:00:00`).toLocaleDateString(undefined, {
    day: "numeric",
    month: "short",
    year: "numeric",
  });

const getStatusColor = (status: string) => {
  switch (status) {
    case "DELIVERED":
      return "bg-green-50 text-green-700 border border-green-200";
    case "CANCELLED":
      return "bg-red-50 text-red-700 border border-red-200";
    case "SHIPPED":
    case "OUT_FOR_DELIVERY":
      return "bg-blue-50 text-blue-700 border border-blue-200";
    case "PENDING":
      return "bg-amber-50 text-amber-700 border border-amber-200";
    case "CONFIRMED":
    case "PROCESSING":
      return "bg-indigo-50 text-indigo-700 border border-indigo-200";
    case "RETURNED":
      return "bg-orange-50 text-orange-700 border border-orange-200";
    default:
      return "bg-gray-50 text-gray-700 border border-gray-200";
  }
};

const getPaymentColor = (status: string) => {
  switch (status) {
    case "SUCCESS":
      return "bg-green-50 text-green-700 border border-green-200";
    case "FAILED":
      return "bg-red-50 text-red-700 border border-red-200";
    default:
      return "bg-yellow-50 text-yellow-700 border border-yellow-200";
  }
};

const isCod = (order: Order) => order.paymentMethod?.toLowerCase() === "cod";

function StatusBadge({ status }: { status: string }) {
  return (
    <span
      className={`inline-flex items-center gap-2 rounded-full px-3 py-1 text-xs font-semibold ${getStatusColor(status)}`}
    >
      <span className="h-2 w-2 rounded-full bg-current" />
      {status.replace(/_/g, " ")}
    </span>
  );
}

function PaymentBadges({ order }: { order: Order }) {
  return (
    <div className="flex flex-wrap items-center gap-1.5 xl:flex-col xl:items-start">
      <span
        className={`inline-flex items-center gap-2 rounded-full px-3 py-1 text-xs font-semibold ${getPaymentColor(order.paymentStatus)}`}
      >
        <span className="h-2 w-2 rounded-full bg-current" />
        {order.paymentStatus}
      </span>
      <span
        className={`inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-semibold ${
          isCod(order)
            ? "border border-orange-200 bg-orange-50 text-orange-700"
            : "border border-gray-200 bg-gray-50 text-gray-600"
        }`}
      >
        {isCod(order) ? "COD" : "Prepaid"}
      </span>
    </div>
  );
}

function Avatar({ name }: { name?: string }) {
  return (
    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-brand-100 text-sm font-bold text-brand-600">
      {name?.charAt(0)?.toUpperCase() || "U"}
    </div>
  );
}

export default function OrderTable() {
  const navigate = useNavigate();

  const {
    orders,
    fetchOrders,
    pageNo,
    totalPages,
    totalOrders,
    statusCounts,
    filters,
    setFilters,
    resetFilters,
    loading,
    ordersError,
  } = useOrderStore();

  // Local copy so typing feels instant; pushed to the store after a pause
  const [searchInput, setSearchInput] = useState(filters.search);
  // Mobile/tablet: date + payment filters live behind a toggle
  const [showFilters, setShowFilters] = useState(false);

  // Any filter change -> back to page 1
  useEffect(() => {
    fetchOrders(1);
  }, [fetchOrders, filters]);

  // Debounce the search box
  useEffect(() => {
    const timer = setTimeout(() => {
      const next = searchInput.trim();
      if (next !== filters.search) setFilters({ search: next });
    }, 400);
    return () => clearTimeout(timer);
  }, [searchInput, filters.search, setFilters]);

  const hasActiveFilters = Object.values(filters).some(Boolean);
  const advancedFilterCount = [
    filters.dateFrom,
    filters.dateTo,
    filters.paymentStatus,
    filters.paymentMethod,
  ].filter(Boolean).length;

  const clearAll = () => {
    setSearchInput("");
    resetFilters();
  };

  const clearFilter = (key: keyof OrderFilters) => {
    if (key === "search") setSearchInput("");
    setFilters({ [key]: "" });
  };

  const applyPreset = (days: number) =>
    setFilters({
      dateFrom: daysAgo(days),
      dateTo: toInputDate(new Date()),
    });

  const activeChips: { key: keyof OrderFilters; label: string }[] = [];
  if (filters.search)
    activeChips.push({ key: "search", label: `Search: “${filters.search}”` });
  if (filters.status)
    activeChips.push({
      key: "status",
      label: `Status: ${STATUS_TABS.find((t) => t.value === filters.status)?.label ?? filters.status}`,
    });
  if (filters.paymentStatus)
    activeChips.push({
      key: "paymentStatus",
      label: `Payment: ${PAYMENT_STATUS_OPTIONS.find((o) => o.value === filters.paymentStatus)?.label ?? filters.paymentStatus}`,
    });
  if (filters.paymentMethod)
    activeChips.push({
      key: "paymentMethod",
      label: `Method: ${PAYMENT_METHOD_OPTIONS.find((o) => o.value === filters.paymentMethod)?.label ?? filters.paymentMethod}`,
    });
  if (filters.dateFrom)
    activeChips.push({
      key: "dateFrom",
      label: `From ${formatChipDate(filters.dateFrom)}`,
    });
  if (filters.dateTo)
    activeChips.push({
      key: "dateTo",
      label: `To ${formatChipDate(filters.dateTo)}`,
    });

  const rangeStart = totalOrders === 0 ? 0 : (pageNo - 1) * PAGE_SIZE + 1;
  const rangeEnd = totalOrders === 0 ? 0 : rangeStart + orders.length - 1;
  const firstLoad = loading && orders.length === 0;

  const goToOrder = (id: string) => navigate(`/order-management/${id}`);

  const emptyState = (
    <div className="flex flex-col items-center px-4 py-12 text-center">
      <div className="mb-3 text-5xl">{hasActiveFilters ? "🔍" : "📦"}</div>
      <h3 className="font-semibold text-gray-800 dark:text-white">
        {hasActiveFilters ? "No orders match your filters" : "No Orders Found"}
      </h3>
      <p className="mt-1 max-w-xs text-sm text-gray-500">
        {hasActiveFilters
          ? "Try a different search term or widen the date range."
          : "Orders will appear here once customers place them."}
      </p>
      {hasActiveFilters && (
        <Button size="sm" variant="outline" className="mt-4" onClick={clearAll}>
          Clear all filters
        </Button>
      )}
    </div>
  );

  return (
    // w-full + min-w-0 + max-w-full: never let this block be wider than its parent
    <div className="w-full min-w-0 max-w-full overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-sm dark:border-gray-800 dark:bg-gray-900">
      {/* Header */}
      <div className="flex flex-col gap-3 border-b border-gray-100 px-4 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-6 sm:py-5 dark:border-gray-800">
        <div className="min-w-0">
          <h2 className="text-lg font-bold text-gray-900 sm:text-xl dark:text-white">
            Order Management
          </h2>
          <p className="text-sm text-gray-500">
            Manage customer orders and track fulfillment
          </p>
        </div>

        <div className="self-start rounded-xl bg-gray-100 px-4 py-2 text-sm font-medium text-gray-700 sm:self-auto dark:bg-gray-800 dark:text-gray-300">
          {hasActiveFilters ? "Matching orders" : "Total orders"}: {totalOrders}
        </div>
      </div>

      {/* Filters */}
      <div className="space-y-4 border-b border-gray-100 bg-gray-50/60 px-4 py-4 sm:px-6 dark:border-gray-800 dark:bg-gray-800/20">
        {/* Search + filter toggle */}
        <div className="flex items-center gap-3">
          <div className="relative min-w-0 flex-1 lg:max-w-xl">
            <svg
              className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400"
              viewBox="0 0 20 20"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              aria-hidden="true"
            >
              <circle cx="9" cy="9" r="6" />
              <path d="m14 14 3.5 3.5" />
            </svg>
            <input
              type="text"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Search order, customer, email, phone, AWB"
              aria-label="Search orders"
              className={`${inputClass} pl-10 pr-10`}
            />
            {searchInput && (
              <button
                type="button"
                onClick={() => clearFilter("search")}
                aria-label="Clear search"
                className="absolute right-3 top-1/2 flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded-full text-gray-400 hover:bg-gray-100 hover:text-gray-600 dark:hover:bg-gray-800"
              >
                ✕
              </button>
            )}
          </div>

          <button
            type="button"
            onClick={() => setShowFilters((v) => !v)}
            aria-expanded={showFilters}
            className="relative inline-flex h-11 shrink-0 items-center gap-2 rounded-xl border border-gray-200 bg-white px-4 text-sm font-medium text-gray-700 hover:bg-gray-50 lg:hidden dark:border-gray-700 dark:bg-gray-900 dark:text-gray-300"
          >
            Filters
            {advancedFilterCount > 0 && (
              <span className="flex h-5 min-w-5 items-center justify-center rounded-full bg-brand-500 px-1.5 text-xs text-white">
                {advancedFilterCount}
              </span>
            )}
          </button>
        </div>

        {/* Date + payment filters (always visible on lg, toggled below) */}
        <div className={`${showFilters ? "block" : "hidden"} space-y-3 lg:block`}>
          <div className="grid grid-cols-1 gap-3 min-[480px]:grid-cols-2 lg:grid-cols-4">
            <label className="block min-w-0">
              <span className="mb-1 block text-xs font-medium text-gray-500">
                From date
              </span>
              <input
                type="date"
                value={filters.dateFrom}
                max={filters.dateTo || undefined}
                onChange={(e) => setFilters({ dateFrom: e.target.value })}
                className={inputClass}
              />
            </label>
            <label className="block min-w-0">
              <span className="mb-1 block text-xs font-medium text-gray-500">
                To date
              </span>
              <input
                type="date"
                value={filters.dateTo}
                min={filters.dateFrom || undefined}
                onChange={(e) => setFilters({ dateTo: e.target.value })}
                className={inputClass}
              />
            </label>
            <label className="block min-w-0">
              <span className="mb-1 block text-xs font-medium text-gray-500">
                Payment status
              </span>
              <select
                value={filters.paymentStatus}
                onChange={(e) => setFilters({ paymentStatus: e.target.value })}
                className={inputClass}
              >
                {PAYMENT_STATUS_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="block min-w-0">
              <span className="mb-1 block text-xs font-medium text-gray-500">
                Payment method
              </span>
              <select
                value={filters.paymentMethod}
                onChange={(e) => setFilters({ paymentMethod: e.target.value })}
                className={inputClass}
              >
                {PAYMENT_METHOD_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            </label>
          </div>

          {/* Quick ranges: scroll sideways inside their own row, never the page */}
          <div className="flex items-center gap-2 overflow-x-auto pb-1">
            <span className="shrink-0 text-xs font-medium text-gray-500">
              Quick range
            </span>
            {QUICK_RANGES.map((p) => (
              <button
                key={p.label}
                type="button"
                onClick={() => applyPreset(p.days)}
                className="shrink-0 rounded-full border border-gray-200 bg-white px-3 py-1 text-xs font-medium text-gray-600 transition hover:border-brand-300 hover:text-brand-600 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-300"
              >
                {p.label}
              </button>
            ))}
          </div>
        </div>

        {/* Status tabs */}
        <div
          className="flex gap-2 overflow-x-auto pb-1"
          role="tablist"
          aria-label="Filter by order status"
        >
          {STATUS_TABS.map((tab) => {
            const active = filters.status === tab.value;
            const count = tab.value
              ? (statusCounts[tab.value] ?? 0)
              : (statusCounts.ALL ?? 0);
            return (
              <button
                key={tab.value || "all"}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setFilters({ status: tab.value })}
                className={`inline-flex shrink-0 items-center gap-2 rounded-xl px-3.5 py-2 text-sm font-medium transition ${
                  active
                    ? "bg-brand-500 text-white shadow-sm"
                    : "border border-gray-200 bg-white text-gray-600 hover:bg-gray-50 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-300 dark:hover:bg-gray-800"
                }`}
              >
                {tab.label}
                <span
                  className={`rounded-full px-2 py-0.5 text-xs ${
                    active
                      ? "bg-white/20 text-white"
                      : "bg-gray-100 text-gray-600 dark:bg-gray-800 dark:text-gray-400"
                  }`}
                >
                  {count}
                </span>
              </button>
            );
          })}
        </div>

        {/* Active filter chips */}
        {hasActiveFilters && (
          <div className="flex flex-wrap items-center gap-2">
            {activeChips.map((chip) => (
              <span
                key={chip.key}
                className="inline-flex max-w-full items-center gap-1.5 rounded-full bg-brand-50 py-1 pl-3 pr-1.5 text-xs font-medium text-brand-700 dark:bg-brand-500/15 dark:text-brand-400"
              >
                <span className="truncate">{chip.label}</span>
                <button
                  type="button"
                  onClick={() => clearFilter(chip.key)}
                  aria-label={`Remove filter ${chip.label}`}
                  className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full hover:bg-brand-100 dark:hover:bg-brand-500/30"
                >
                  ✕
                </button>
              </span>
            ))}
            <button
              type="button"
              onClick={clearAll}
              className="text-xs font-medium text-gray-500 underline-offset-2 hover:text-gray-800 hover:underline dark:hover:text-gray-300"
            >
              Clear all
            </button>
          </div>
        )}
      </div>

      {/* Error */}
      {ordersError && (
        <div className="flex flex-col gap-2 border-b border-red-100 bg-red-50 px-4 py-3 text-sm text-red-700 sm:flex-row sm:items-center sm:justify-between sm:px-6 dark:border-red-500/20 dark:bg-red-500/10 dark:text-red-400">
          <span>{ordersError}</span>
          <Button size="sm" variant="outline" onClick={() => fetchOrders(pageNo)}>
            Retry
          </Button>
        </div>
      )}

      {/* First load */}
      {firstLoad && (
        <div className="p-8 text-center">
          <InlineLoader size={36} className="flex-col" />
          <p className="mt-2 text-gray-500">Loading orders...</p>
        </div>
      )}

      {/* Results summary */}
      {!firstLoad && (
        <div className="flex items-center justify-between gap-3 px-4 py-3 text-sm text-gray-500 sm:px-6">
          <span>
            {totalOrders === 0
              ? "No orders to show"
              : `Showing ${rangeStart}–${rangeEnd} of ${totalOrders}`}
          </span>
          {loading && (
            <span className="flex items-center gap-2 text-xs">
              <InlineLoader size={14} />
              Updating…
            </span>
          )}
        </div>
      )}

      {/* Results */}
      {!firstLoad && (
        <div
          className={`transition-opacity ${loading ? "opacity-60" : "opacity-100"}`}
        >
          {!loading && orders.length === 0 && emptyState}

          {/* Cards: phones, tablets, small laptops */}
          {orders.length > 0 && (
            <div className="grid gap-3 px-4 pb-4 sm:px-6 md:grid-cols-2 xl:hidden">
              {orders.map((order) => (
                <div
                  key={order.id}
                  className="min-w-0 rounded-xl border border-gray-200 p-4 dark:border-gray-800"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="truncate font-semibold text-gray-900 dark:text-white">
                        #{order.orderNumber}
                      </p>
                      <p className="text-xs text-gray-500">
                        {new Date(order.placedAt).toLocaleDateString()} ·{" "}
                        {new Date(order.placedAt).toLocaleTimeString([], {
                          hour: "2-digit",
                          minute: "2-digit",
                        })}
                      </p>
                    </div>
                    <StatusBadge status={order.orderStatus} />
                  </div>

                  <div className="mt-3 flex items-center gap-3">
                    <Avatar name={order.user?.fullName} />
                    <div className="min-w-0">
                      <p className="truncate font-medium text-gray-900 dark:text-white">
                        {order.user?.fullName}
                      </p>
                      <p className="truncate text-xs text-gray-500">
                        {order.user?.email}
                      </p>
                    </div>
                  </div>

                  <div className="mt-3 flex items-center justify-between gap-3">
                    <span className="text-lg font-bold text-green-600">
                      ₹{Number(order.totalAmount).toLocaleString()}
                    </span>
                    <PaymentBadges order={order} />
                  </div>

                  <div className="mt-4 grid grid-cols-2 gap-2">
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => goToOrder(order.id)}
                    >
                      View
                    </Button>
                    <Button size="sm" onClick={() => goToOrder(order.id)}>
                      Manage
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Table: wide screens only; scrolls inside its own wrapper */}
          {orders.length > 0 && (
            <div className="hidden w-full max-w-full overflow-x-auto xl:block">
              <Table>
                <TableHeader className="bg-gray-50 dark:bg-gray-800/50">
                  <TableRow>
                    <TableCell isHeader>Order</TableCell>
                    <TableCell isHeader>Customer</TableCell>
                    <TableCell isHeader>Total</TableCell>
                    <TableCell isHeader>Payment</TableCell>
                    <TableCell isHeader>Status</TableCell>
                    <TableCell isHeader>Date</TableCell>
                    <TableCell isHeader>Actions</TableCell>
                  </TableRow>
                </TableHeader>

                <TableBody className="divide-y divide-gray-100 dark:divide-gray-800">
                  {orders.map((order) => (
                    <TableRow
                      key={order.id}
                      className="transition-colors hover:bg-gray-50 dark:hover:bg-gray-800/30"
                    >
                      <TableCell className="px-5 py-4">
                        <p className="font-semibold text-gray-900 dark:text-white">
                          #{order.orderNumber}
                        </p>
                        <p className="text-xs text-gray-500">
                          ID: {order.id.slice(0, 8)}
                        </p>
                      </TableCell>

                      <TableCell className="px-5 py-4">
                        <div className="flex items-center gap-3">
                          <Avatar name={order.user?.fullName} />
                          <div className="min-w-0">
                            <p className="font-medium text-gray-900 dark:text-white">
                              {order.user?.fullName}
                            </p>
                            <p className="max-w-[180px] truncate text-xs text-gray-500">
                              {order.user?.email || "Customer"}
                            </p>
                          </div>
                        </div>
                      </TableCell>

                      <TableCell className="px-5 py-4">
                        <span className="text-lg font-bold text-green-600">
                          ₹{Number(order.totalAmount).toLocaleString()}
                        </span>
                      </TableCell>

                      <TableCell className="px-5 py-4">
                        <PaymentBadges order={order} />
                      </TableCell>

                      <TableCell className="px-5 py-4">
                        <StatusBadge status={order.orderStatus} />
                      </TableCell>

                      <TableCell className="px-5 py-4">
                        <p className="text-sm font-medium text-gray-900 dark:text-white">
                          {new Date(order.placedAt).toLocaleDateString()}
                        </p>
                        <p className="text-xs text-gray-500">
                          {new Date(order.placedAt).toLocaleTimeString([], {
                            hour: "2-digit",
                            minute: "2-digit",
                          })}
                        </p>
                      </TableCell>

                      <TableCell className="px-5 py-4">
                        <div className="flex items-center gap-2">
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => goToOrder(order.id)}
                          >
                            View
                          </Button>
                          <Button size="sm" onClick={() => goToOrder(order.id)}>
                            Manage
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </div>
      )}

      {/* Pagination */}
      <div className="overflow-x-auto border-t border-gray-100 p-4 dark:border-gray-800">
        <PaginationControls
          currentPage={pageNo}
          totalPages={totalPages}
          onPageChange={(page) => fetchOrders(page)}
        />
      </div>
    </div>
  );
}