import { logged } from "../../../shared/application/common.mjs";
import { idempotent } from "../../../shared/application/idempotency.mjs";
import {
  cursor_params,
  paged,
} from "../../../shared/application/pagination.mjs";
import { Result } from "../../../shared/application/results.mjs";
import { conflict, found } from "../../../shared/domain/errors.mjs";

async function history(
  uow,
  festival_id,
  kind,
  limit,
  cursor,
  visitor_id = null,
) {
  const params = { festival_id, visitor_id, ...cursor_params(cursor, limit) };
  const [results, column] =
    kind === "plogging"
      ? [await uow.activities.listPlogging(params), "verified_at"]
      : [await uow.activities.listRentals(params), "rented_at"];
  const [rows, page] = paged(results, limit, column);
  return Result(rows, { page });
}

export async function profile({ visitor, uow }) {
  return Result(found(await uow.activities.findActivityProfile(visitor.id)));
}

export async function visitor_history({ kind, visitor, uow, limit, cursor }) {
  return await history(
    uow,
    visitor.festival_id,
    kind,
    limit,
    cursor,
    visitor.id,
  );
}

export async function admin_history({ festival_id, kind, uow, limit, cursor }) {
  return await history(uow, festival_id, kind, limit, cursor);
}

export async function certify({
  festival_id,
  body,
  context,
  user,
  uow,
  idempotency_key,
}) {
  return await idempotent(uow, {
    key: idempotency_key,
    scope: `plogging:${festival_id}:${user.id}`,
    body,
    async work() {
      const code = body.visitor_code.trim().toUpperCase();
      const visitor = found(
        await uow.activities.findVisitorByCode(festival_id, code),
        "해당 축제의 유효한 방문객 코드를 확인해 주세요.",
      );
      const row = await uow.activities.insertPlogging(
        festival_id,
        visitor.id,
        `PL-${uow.tokens.random_hex(8).toUpperCase()}`,
        body.bag_count,
        body.location,
        body.bag_count * 30,
        user.id,
      );
      await uow.activities.insertPloggingPoints(
        row.visitor_session_id,
        row.id,
        row.points,
      );
      await logged(
        uow,
        context,
        user,
        festival_id,
        "VERIFY",
        "PLOGGING",
        row.id,
        { after_data: { points: row.points, bagCount: row.bag_count } },
      );
      return [201, { ...row, visitor_code: code, operator_email: user.email }];
    },
  });
}

export async function rent({
  festival_id,
  body,
  context,
  user,
  uow,
  idempotency_key,
}) {
  return await idempotent(uow, {
    key: idempotency_key,
    scope: `rental:${festival_id}:${user.id}`,
    body,
    async work() {
      const code = body.visitor_code.trim().toUpperCase();
      const visitor = found(
        await uow.activities.findVisitorByCode(festival_id, code),
        "해당 축제의 유효한 방문객 코드를 확인해 주세요.",
      );
      const row = await uow.activities.insertRental(
        festival_id,
        visitor.id,
        `RC-${uow.tokens.random_hex(8).toUpperCase()}`,
        body.container_type,
        body.quantity,
        body.station,
        user.id,
      );
      await logged(
        uow,
        context,
        user,
        festival_id,
        "RENT",
        "CONTAINER_RENTAL",
        row.id,
        {
          after_data: {
            quantity: row.quantity,
            containerType: row.container_type,
          },
        },
      );
      return [
        201,
        {
          ...row,
          visitor_code: code,
          operator_email: user.email,
          status: "RENTED",
          stamp_status: "WAITING",
          stamp_points: 0,
        },
      ];
    },
  });
}

export async function return_container({
  festival_id,
  rental_id,
  context,
  user,
  uow,
  idempotency_key,
}) {
  return await idempotent(uow, {
    key: idempotency_key,
    scope: `return:${festival_id}:${rental_id}`,
    body: {},
    async work() {
      const row = found(
        await uow.activities.lockRental(rental_id, festival_id),
      );
      if (row.returned_at !== null) {
        throw conflict("ALREADY_RETURNED", "이미 반납 처리된 대여 건입니다.");
      }
      const updated = await uow.activities.markRentalReturned(
        rental_id,
        user.id,
      );
      await uow.activities.insertRentalPoints(
        updated.visitor_session_id,
        updated.id,
      );
      await logged(
        uow,
        context,
        user,
        festival_id,
        "RETURN",
        "CONTAINER_RENTAL",
        rental_id,
        { after_data: { points: 50 } },
      );
      return [
        200,
        {
          ...updated,
          status: "RETURNED",
          stamp_status: "ISSUED",
          stamp_points: 50,
        },
      ];
    },
  });
}
