import { bad_request } from "../../shared/domain/errors.mjs";

const BOOKING_TRANSITIONS = {
  WAITING: ["CALLED", "CANCELLED"],
  CALLED: ["COMPLETED", "NO_SHOW", "CANCELLED"],
  CONFIRMED: ["COMPLETED", "NO_SHOW", "CANCELLED"],
  CANCELLED: [],
  NO_SHOW: [],
  COMPLETED: [],
};

export function validate_booking_transition(current, target) {
  if (!(BOOKING_TRANSITIONS[current] ?? []).includes(target)) {
    throw bad_request(
      "INVALID_STATE_TRANSITION",
      `${current}에서 ${target}(으)로 전이할 수 없습니다.`,
    );
  }
}

const BOOKING_CANCEL_DEADLINE_MINUTES = 30;

export function validate_booking_cancel_window(starts_at, now = new Date()) {
  if (starts_at - BOOKING_CANCEL_DEADLINE_MINUTES * 60000 <= now.getTime()) {
    throw bad_request(
      "CANCEL_WINDOW_CLOSED",
      `시작 ${BOOKING_CANCEL_DEADLINE_MINUTES}분 전까지만 직접 취소할 수 있습니다. 현장 운영자에게 문의해 주세요.`,
    );
  }
}

export function select_course(sessions, duration, startsAt) {
  if (!sessions.length) return [];
  let cursor = startsAt
    ? Date.parse(startsAt)
    : Math.min(...sessions.map((s) => s.starts_at));
  const deadline = cursor + duration * 60000;
  const used = new Set();
  return sessions.filter((session) => {
    if (
      session.starts_at < cursor ||
      session.ends_at > deadline ||
      used.has(session.program_id)
    )
      return false;
    if (session.program_id) used.add(session.program_id);
    cursor = session.ends_at;
    return true;
  });
}
