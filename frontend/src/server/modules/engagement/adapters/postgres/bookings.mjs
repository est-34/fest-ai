import { all_rows, keyset, one } from "../../../../infrastructure/db.mjs";

export class PostgresBookingsRepository {
  constructor(session) {
    this.session = session;
  }

  async reservedSeats(session_id) {
    return (
      await one(
        this.session,
        `SELECT coalesce(sum(party_size),0)::int AS count FROM bookings
        WHERE program_session_id=%s AND status IN ('CONFIRMED','CALLED','COMPLETED')`,
        [session_id],
      )
    ).count;
  }

  lockSessionCapacity(session_id) {
    return one(
      this.session,
      "SELECT capacity FROM program_sessions WHERE id=%s FOR UPDATE",
      [session_id],
    );
  }

  listWaitingBookingsForUpdate(session_id) {
    return all_rows(
      this.session,
      `SELECT id,party_size FROM bookings WHERE program_session_id=%s AND status='WAITING'
        ORDER BY queue_number FOR UPDATE SKIP LOCKED`,
      [session_id],
    );
  }

  confirmBooking(booking_id) {
    return this.session.execute(
      "UPDATE bookings SET status='CONFIRMED',queue_number=NULL,version=version+1,updated_at=now() WHERE id=%s",
      [booking_id],
    );
  }

  listVisitorBookings(visitor_id) {
    return all_rows(
      this.session,
      `SELECT b.id,b.status,b.party_size,b.queue_number,b.called_at,b.created_at,b.updated_at,
        ps.starts_at,ps.ends_at,p.title AS program_title,p.slug AS program_slug,a.name AS area_name
        FROM bookings b JOIN program_sessions ps ON ps.id=b.program_session_id JOIN programs p ON p.id=ps.program_id
        JOIN festival_areas a ON a.id=ps.area_id WHERE b.visitor_session_id=%s ORDER BY ps.starts_at`,
      [visitor_id],
    );
  }

  lockOpenSession(session_id, festival_id) {
    return one(
      this.session,
      `SELECT ps.*,p.title FROM program_sessions ps JOIN programs p ON p.id=ps.program_id
            WHERE ps.id=%s AND ps.festival_id=%s AND ps.status='OPEN' AND ps.ends_at>now() FOR UPDATE OF ps`,
      [session_id, festival_id],
    );
  }

  async nextQueueNumber(session_id) {
    return (
      await one(
        this.session,
        "SELECT coalesce(max(queue_number),0)+1 AS next FROM bookings WHERE program_session_id=%s",
        [session_id],
      )
    ).next;
  }

  insertBooking(data) {
    return one(
      this.session,
      `INSERT INTO bookings(festival_id,visitor_session_id,program_session_id,status,party_size,queue_number)
                VALUES(%(festival_id)s,%(visitor_id)s,%(session_id)s,%(status)s,%(party_size)s,%(queue_number)s)
                RETURNING id,status,party_size,queue_number,created_at`,
      data,
    );
  }

  lockVisitorBooking(booking_id, visitor_id) {
    return one(
      this.session,
      `SELECT b.*,ps.starts_at FROM bookings b
        JOIN program_sessions ps ON ps.id=b.program_session_id
        WHERE b.id=%s AND b.visitor_session_id=%s FOR UPDATE OF b`,
      [booking_id, visitor_id],
    );
  }

  cancelBooking(booking_id) {
    return this.session.execute(
      "UPDATE bookings SET status='CANCELLED',cancelled_at=now(),version=version+1,updated_at=now() WHERE id=%s",
      [booking_id],
    );
  }

  listFestivalBookings(params) {
    return all_rows(
      this.session,
      `SELECT b.id,b.status,b.party_size,b.queue_number,b.called_at,b.created_at,b.updated_at,
        ps.starts_at,ps.ends_at,p.id AS program_id,p.title AS program_title
        FROM bookings b JOIN program_sessions ps ON ps.id=b.program_session_id JOIN programs p ON p.id=ps.program_id
        WHERE b.festival_id=%(festival_id)s AND (%(status)s::text IS NULL OR b.status=%(status)s)
        AND ${keyset("created_at", "b")}
        ORDER BY b.created_at DESC,b.id DESC LIMIT %(limit)s`,
      params,
    );
  }

  lockFestivalBooking(booking_id, festival_id) {
    return one(
      this.session,
      "SELECT * FROM bookings WHERE id=%s AND festival_id=%s FOR UPDATE",
      [booking_id, festival_id],
    );
  }

  updateBookingStatus(booking_id, status) {
    return one(
      this.session,
      `UPDATE bookings SET status=%(status)s,
        called_at=CASE WHEN %(status)s='CALLED' THEN now() ELSE called_at END,
        completed_at=CASE WHEN %(status)s='COMPLETED' THEN now() ELSE completed_at END,
        version=version+1,updated_at=now() WHERE id=%(booking_id)s RETURNING *`,
      { status, booking_id },
    );
  }
}
