import { z } from "zod";
import { adapt } from "../../../../shared/adapters/http/http.mjs";
import * as service from "../../application/bookings.mjs";
import * as schemas from "../../schemas.mjs";

export default [
  {
    method: "GET",
    path: "/visitor/bookings",
    auth: "Visitor",
    handle: adapt(service.my_bookings),
  },
  {
    method: "POST",
    path: "/visitor/program-sessions/{session_id}/bookings",
    status: 201,
    body: schemas.BookingIn,
    auth: "Visitor",
    idempotency_key: true,
    handle: adapt(service.create_booking),
  },
  {
    method: "DELETE",
    path: "/visitor/bookings/{booking_id}",
    status: 204,
    auth: "Visitor",
    handle: adapt(service.cancel_booking),
  },
  {
    method: "GET",
    path: "/admin/festivals/{festival_id}/bookings",
    scoped: true,
    query: z.object({
      status: z.string().nullable().default(null),
      limit: z.coerce.number().int().min(1).max(200).default(100),
      cursor: z.string().nullable().default(null),
    }),
    handle: adapt(service.bookings),
  },
  {
    method: "POST",
    path: "/admin/festivals/{festival_id}/bookings/{booking_id}/status",
    body: schemas.BookingStatusIn,
    scoped: true,
    auth: "Operator",
    handle: adapt(service.update_booking_status),
  },
];
