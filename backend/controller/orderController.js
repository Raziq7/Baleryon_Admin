import asyncHandler from "express-async-handler";
import prisma from "../lib/prisma.js";

// export const getOrdersController = asyncHandler(async (req, res) => {
//   const page = Number(req.query.page || 1);
//   const limit = Number(req.query.limit || 10);

//   const skip = (page - 1) * limit;

//   const [orders, totalOrders] = await Promise.all([
//     prisma.order.findMany({
//       skip,
//       take: limit,
//       orderBy: {
//         placedAt: "desc",
//       },
//       include: {
//         user: {
//           select: {
//             id: true,
//             fullName: true,
//             email: true,
//           },
//         },
//       },
//     }),
//     prisma.order.count(),
//   ]);

//   res.status(200).json({
//     orders,
//     pageNo: page,
//     totalPages: Math.ceil(totalOrders / limit),
//     totalOrders,
//   });
// });

// export const getOrderDetailsController = asyncHandler(async (req, res) => {
//   const { id } = req.params;

//   const order = await prisma.order.findUnique({
//     where: {
//       id,
//     },
//     include: {
//       user: true,
//       address: true,
//       payments: true,
//       shipments: true,
//       items: {
//         include: {
//           product: {
//             include: {
//               images: true,
//             },
//           },
//           variant: true,
//         },
//       },
//     },
//   });

//   if (!order) {
//     return res.status(404).json({
//       message: "Order not found",
//     });
//   }

//   res.status(200).json(order);
// });

// Replace ONLY getOrdersController in server/controller/orderController.js
// Everything else in that file stays the same.

const ALLOWED_LIMITS = [10, 20, 50];

// Must match the enums in schema.prisma. Prisma throws on unknown enum values.
const ORDER_STATUSES = [
  "PENDING",
  "CONFIRMED",
  "PROCESSING",
  "SHIPPED",
  "OUT_FOR_DELIVERY",
  "DELIVERED",
  "CANCELLED",
  "RETURNED",
];
const PAYMENT_STATUSES = ["PENDING", "SUCCESS", "FAILED", "REFUNDED"];

const parseDate = (value, endOfDay = false) => {
  if (!value) return null;
  const d = new Date(`${value}T${endOfDay ? "23:59:59.999" : "00:00:00.000"}`);
  return Number.isNaN(d.getTime()) ? null : d;
};

export const getOrdersController = asyncHandler(async (req, res) => {
  const page = Math.max(1, Number(req.query.page) || 1);
  const requestedLimit = Number(req.query.limit) || 10;
  const limit = ALLOWED_LIMITS.includes(requestedLimit) ? requestedLimit : 10;
  const skip = (page - 1) * limit;

  const {
    search = "",
    status = "",
    paymentStatus = "",
    paymentMethod = "",
    dateFrom = "",
    dateTo = "",
  } = req.query;

  // Filters that apply to everything (including the status tab counts)
  const conditions = [];

  const term = String(search).trim();
  if (term) {
    conditions.push({
      OR: [
        { orderNumber: { contains: term, mode: "insensitive" } },
        // AWB lives on Shipment, not Order
        {
          shipments: {
            some: { awbNumber: { contains: term, mode: "insensitive" } },
          },
        },
        { user: { fullName: { contains: term, mode: "insensitive" } } },
        { user: { email: { contains: term, mode: "insensitive" } } },
        { user: { phone: { contains: term, mode: "insensitive" } } },
      ],
    });
  }

  const from = parseDate(dateFrom);
  const to = parseDate(dateTo, true);
  if (from || to) {
    conditions.push({
      placedAt: {
        ...(from && { gte: from }),
        ...(to && { lte: to }),
      },
    });
  }

  const paymentStatusValue = String(paymentStatus).toUpperCase();
  if (PAYMENT_STATUSES.includes(paymentStatusValue)) {
    conditions.push({ paymentStatus: paymentStatusValue });
  }

  if (String(paymentMethod).toUpperCase() === "COD") {
    conditions.push({
      paymentMethod: { equals: "cod", mode: "insensitive" },
    });
  } else if (String(paymentMethod).toUpperCase() === "PREPAID") {
    conditions.push({
      OR: [
        { paymentMethod: null },
        { NOT: { paymentMethod: { equals: "cod", mode: "insensitive" } } },
      ],
    });
  }

  // Status is applied only to the list, not to the tab counts
  const statusValue = String(status).toUpperCase();
  const listConditions = ORDER_STATUSES.includes(statusValue)
    ? [...conditions, { orderStatus: statusValue }]
    : conditions;

  const [orders, totalOrders, grouped] = await Promise.all([
    prisma.order.findMany({
      where: { AND: listConditions },
      skip,
      take: limit,
      orderBy: { placedAt: "desc" },
      include: {
        user: {
          select: { id: true, fullName: true, email: true },
        },
      },
    }),
    prisma.order.count({ where: { AND: listConditions } }),
    prisma.order.groupBy({
      by: ["orderStatus"],
      where: { AND: conditions },
      _count: { _all: true },
    }),
  ]);

  const statusCounts = grouped.reduce((acc, row) => {
    acc[row.orderStatus] = row._count._all;
    return acc;
  }, {});
  statusCounts.ALL = grouped.reduce((sum, row) => sum + row._count._all, 0);

  res.status(200).json({
    orders,
    pageNo: page,
    limit,
    totalPages: Math.max(1, Math.ceil(totalOrders / limit)),
    totalOrders,
    statusCounts,
  });
});

export const getOrderDetailsController = asyncHandler(async (req, res) => {
  const { id } = req.params;

  const order = await prisma.order.findUnique({
    where: { id },
    include: {
      user: true,
      address: true,
      payments: true,
      shipments: true,
      items: {
        include: {
          product: {
            include: {
              images: true,
              category: true,
            },
          },
          variant: true,
        },
      },
      address: true,
      user: { select: { id: true, fullName: true, email: true, phone: true } },
      payments: { orderBy: { createdAt: "desc" } },
    },
  });

  if (!order) {
    return res.status(404).json({ message: "Order not found" });
  }

  const formattedItems = order.items.map((item) => {
    const product = item.product;

    return {
      id: item.id,
      quantity: item.quantity,
      price: Number(item.price),

      product: product
        ? {
            id: product.id,
            name: product.productName ?? product.name,
            description: product.description,
            price: Number(product.price),
            discount: product.discount ?? 0,

            category: product.category
              ? {
                  id: product.category.id,
                  name: product.category.name ?? product.category.categoryName,
                }
              : null,

            images:
              product.images?.map((img) => ({
                url: img.imageUrl,
              })) || [],
          }
        : null,

      variant: item.variant
        ? {
            id: item.variant.id,
            size: item.variant.size,
            color: item.variant.color,
          }
        : null,
    };
  });

  return res.status(200).json({
    ...order,

    subtotal: Number(order.subtotal),
    totalAmount: Number(order.totalAmount),
    shippingAmount: order.shippingAmount ? Number(order.shippingAmount) : 0,

    items: formattedItems,
  });
});

export const updateOrderStatusController = asyncHandler(async (req, res) => {
  const { id } = req.params;
  const { orderStatus } = req.body;

  // Stamp deliveredAt the first time an order is marked DELIVERED. This
  // is the source of truth the exchange/replacement eligibility window
  // (server/controller/exchangeController.js) counts down from, so it
  // must only ever be set once -- a later status change (e.g. re-opening
  // to CANCELLED and back) must not reset the customer's exchange clock.
  let deliveredAtUpdate = {};
  if (orderStatus === "DELIVERED") {
    const existing = await prisma.order.findUnique({
      where: { id },
      select: { deliveredAt: true },
    });
    if (existing && !existing.deliveredAt) {
      deliveredAtUpdate = { deliveredAt: new Date() };
    }
  }

  const order = await prisma.order.update({
    where: { id },
    data: {
      orderStatus,
      ...deliveredAtUpdate,
    },
  });

  res.status(200).json({
    message: "Order status updated",
    order,
  });
});
