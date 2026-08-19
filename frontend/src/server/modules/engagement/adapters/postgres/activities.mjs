import { all_rows, keyset, one } from "../../../../infrastructure/db.mjs";

export class PostgresActivitiesRepository {
  constructor(session) {
    this.session = session;
  }

  findVisitorByCode(festival_id, code) {
    return one(
      this.session,
      `SELECT id FROM visitor_sessions
        WHERE festival_id=%s AND activity_code=%s AND ended_at IS NULL AND expires_at>now() FOR SHARE`,
      [festival_id, code],
    );
  }

  listPlogging(params) {
    return all_rows(
      this.session,
      `SELECT p.id,p.submission_code,v.activity_code AS visitor_code,
        p.bag_count,p.location,p.points,p.verified_at,u.email AS operator_email
        FROM plogging_submissions p JOIN visitor_sessions v ON v.id=p.visitor_session_id
        JOIN users u ON u.id=p.operator_id WHERE p.festival_id=%(festival_id)s
        AND (%(visitor_id)s::uuid IS NULL OR p.visitor_session_id=%(visitor_id)s)
        AND ${keyset("verified_at", "p")} ORDER BY p.verified_at DESC,p.id DESC LIMIT %(limit)s`,
      params,
    );
  }

  listRentals(params) {
    return all_rows(
      this.session,
      `SELECT r.id,r.rental_code,v.activity_code AS visitor_code,r.container_type,
        r.quantity,r.station,r.rented_at,r.returned_at,u.email AS operator_email,
        CASE WHEN r.returned_at IS NULL THEN 'RENTED' ELSE 'RETURNED' END AS status,
        CASE WHEN r.returned_at IS NULL THEN 'WAITING' ELSE 'ISSUED' END AS stamp_status,
        CASE WHEN r.returned_at IS NULL THEN 0 ELSE 50 END AS stamp_points
        FROM container_rentals r JOIN visitor_sessions v ON v.id=r.visitor_session_id
        JOIN users u ON u.id=r.operator_id WHERE r.festival_id=%(festival_id)s
        AND (%(visitor_id)s::uuid IS NULL OR r.visitor_session_id=%(visitor_id)s)
        AND ${keyset("rented_at", "r")} ORDER BY r.rented_at DESC,r.id DESC LIMIT %(limit)s`,
      params,
    );
  }

  findActivityProfile(visitor_id) {
    return one(
      this.session,
      "SELECT activity_code AS visitor_code FROM visitor_sessions WHERE id=%s",
      [visitor_id],
    );
  }

  insertPlogging(
    festival_id,
    visitor_id,
    submission_code,
    bag_count,
    location,
    points,
    operator_id,
  ) {
    return one(
      this.session,
      `INSERT INTO plogging_submissions
        (festival_id,visitor_session_id,submission_code,bag_count,location,points,operator_id)
        VALUES(%s,%s,%s,%s,%s,%s,%s) RETURNING *`,
      [
        festival_id,
        visitor_id,
        submission_code,
        bag_count,
        location,
        points,
        operator_id,
      ],
    );
  }

  insertPloggingPoints(visitor_session_id, submission_id, points) {
    return this.session.execute(
      `INSERT INTO point_ledger(visitor_session_id,plogging_submission_id,points_delta,reason)
        VALUES(%s,%s,%s,'PLOGGING')`,
      [visitor_session_id, submission_id, points],
    );
  }

  insertRental(
    festival_id,
    visitor_id,
    rental_code,
    container_type,
    quantity,
    station,
    operator_id,
  ) {
    return one(
      this.session,
      `INSERT INTO container_rentals
        (festival_id,visitor_session_id,rental_code,container_type,quantity,station,operator_id)
        VALUES(%s,%s,%s,%s,%s,%s,%s) RETURNING *`,
      [
        festival_id,
        visitor_id,
        rental_code,
        container_type,
        quantity,
        station,
        operator_id,
      ],
    );
  }

  lockRental(rental_id, festival_id) {
    return one(
      this.session,
      "SELECT * FROM container_rentals WHERE id=%s AND festival_id=%s FOR UPDATE",
      [rental_id, festival_id],
    );
  }

  markRentalReturned(rental_id, operator_id) {
    return one(
      this.session,
      "UPDATE container_rentals SET returned_at=now(),returned_by=%s WHERE id=%s RETURNING *",
      [operator_id, rental_id],
    );
  }

  insertRentalPoints(visitor_session_id, rental_id) {
    return this.session.execute(
      `INSERT INTO point_ledger(visitor_session_id,container_rental_id,points_delta,reason)
        VALUES(%s,%s,50,'REUSABLE_CUP')`,
      [visitor_session_id, rental_id],
    );
  }
}
