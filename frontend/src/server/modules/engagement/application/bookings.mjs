import { deliveries, logged } from "../../../shared/application/common.mjs";
import { idempotent } from "../../../shared/application/idempotency.mjs";
import {
  cursor_params,
  paged,
} from "../../../shared/application/pagination.mjs";
import { Result } from "../../../shared/application/results.mjs";
import {
  conflict,
  found,
  isUniqueViolation,
} from "../../../shared/domain/errors.mjs";
import {
  validate_booking_cancel_window,
  validate_booking_transition,
} from "../domain.mjs";

async function promote_waiting(uow, session_id) {
  const session = await uow.bookings.lockSessionCapacity(session_id);
  const waiting = await uow.bookings.listWaitingBookingsForUpdate(session_id);
  let taken = await uow.bookings.reservedSeats(session_id);
  for (const booking of waiting) {
    if (
      session.capacity !== null &&
      taken + booking.party_size > session.capacity
    ) {
      continue;
    }
    await uow.bookings.confirmBooking(booking.id);
    taken += booking.party_size;
  }
}

export async function my_bookings({ visitor, uow }) {
  const rows = await uow.bookings.listVisitorBookings(visitor.id);
  await deliveries(
    uow,
    visitor.festival_id,
    "BOOKING_CALL",
    rows.filter((row) => row.status === "CALLED").map((row) => row.id),
    visitor.id,
  );
  return Result(rows);
}

export async function create_booking({
  session_id,
  body,
  visitor,
  uow,
  idempotency_key,
}) {
  return await idempotent(uow, {
    key: idempotency_key,
    scope: `booking:${visitor.id}:${session_id}`,
    body,
    async work() {
      const session = found(
        await uow.bookings.lockOpenSession(session_id, visitor.festival_id),
        "예약 가능한 프로그램 회차를 찾을 수 없습니다.",
      );
      const confirmed =
        session.capacity === null ||
        (await uow.bookings.reservedSeats(session_id)) + body.party_size <=
          session.capacity;
      const queue_number = confirmed
        ? null
        : await uow.bookings.nextQueueNumber(session_id);
      let row;
      try {
        row = await uow.bookings.insertBooking({
          festival_id: visitor.festival_id,
          visitor_id: visitor.id,
          session_id,
          status: confirmed ? "CONFIRMED" : "WAITING",
          party_size: body.party_size,
          queue_number,
        });
      } catch (error) {
        if (!isUniqueViolation(error)) throw error;
        throw conflict(
          "DUPLICATE_ACTION",
          "같은 회차의 예약 또는 대기표가 이미 있습니다.",
        );
      }
      return [
        201,
        { ...row, programTitle: session.title, startsAt: session.starts_at },
      ];
    },
  });
}

export async function cancel_booking({ booking_id, visitor, uow }) {
  const booking = found(
    await uow.bookings.lockVisitorBooking(booking_id, visitor.id),
  );
  validate_booking_transition(booking.status, "CANCELLED");
  validate_booking_cancel_window(booking.starts_at);
  await uow.bookings.cancelBooking(booking_id);
  if (["CONFIRMED", "CALLED"].includes(booking.status)) {
    await promote_waiting(uow, booking.program_session_id);
  }
  return Result(null, { status: 204 });
}

export async function bookings({ festival_id, uow, status, limit, cursor }) {
  const results = await uow.bookings.listFestivalBookings({
    festival_id,
    status,
    ...cursor_params(cursor, limit),
  });
  const [rows, page] = paged(results, limit);
  rows.sort(
    (a, b) =>
      a.starts_at - b.starts_at ||
      Number(a.queue_number !== null) - Number(b.queue_number !== null) ||
      a.queue_number - b.queue_number ||
      a.created_at - b.created_at,
  );
  return Result(rows, { page });
}

export async function update_booking_status({
  festival_id,
  booking_id,
  body,
  context,
  user,
  uow,
}) {
  const booking = found(
    await uow.bookings.lockFestivalBooking(booking_id, festival_id),
  );
  validate_booking_transition(booking.status, body.status);
  const row = await uow.bookings.updateBookingStatus(booking_id, body.status);
  if (body.status === "NO_SHOW") {
    await promote_waiting(uow, booking.program_session_id);
  }
  await logged(
    uow,
    context,
    user,
    festival_id,
    body.status,
    "BOOKING",
    booking_id,
    { before_data: booking, after_data: { ...row, note: body.note } },
  );
  return Result(row);
}
