import { adapt } from "../../../../shared/adapters/http/http.mjs";
import * as service from "../../application/visitor.mjs";
import * as schemas from "../../schemas.mjs";

export default [
  {
    method: "DELETE",
    path: "/visitor-sessions/current",
    status: 204,
    auth: "Visitor",
    handle: adapt(service.end_session),
  },
  {
    method: "GET",
    path: "/visitor-sessions/current/area",
    auth: "Visitor",
    handle: adapt(service.current_area),
  },
  {
    method: "PUT",
    path: "/visitor-sessions/current/area",
    body: schemas.VisitorAreaIn,
    auth: "Visitor",
    handle: adapt(service.set_area),
  },
  {
    method: "PATCH",
    path: "/visitor-sessions/current",
    body: schemas.VisitorPreferencesPatch,
    auth: "Visitor",
    handle: adapt(service.update_preferences),
  },
  {
    method: "GET",
    path: "/visitor/announcements",
    auth: "Visitor",
    handle: adapt(service.visitor_announcements),
  },
  {
    method: "POST",
    path: "/visitor/surveys/{survey_id}/responses",
    status: 201,
    body: schemas.SurveyResponseIn,
    auth: "Visitor",
    handle: adapt(service.submit_survey),
  },
  {
    method: "POST",
    path: "/visitor/complaints",
    status: 201,
    body: schemas.ComplaintIn,
    auth: "Visitor",
    handle: adapt(service.submit_complaint),
  },
  {
    method: "POST",
    path: "/visitor/course-plans",
    status: 201,
    body: schemas.CoursePlanIn,
    auth: "Visitor",
    handle: adapt(service.create_course_plan),
  },
  {
    method: "POST",
    path: "/visitor/ai/conversations",
    status: 201,
    body: schemas.ConversationIn,
    auth: "Visitor",
    handle: adapt(service.start_conversation),
  },
  {
    method: "POST",
    path: "/visitor/ai/conversations/{conversation_id}/messages",
    body: schemas.MessageIn,
    auth: "Visitor",
    handle: adapt(service.send_message),
  },
  {
    method: "GET",
    path: "/visitor/ai/conversations/{conversation_id}/messages",
    auth: "Visitor",
    handle: adapt(service.message_history),
  },
  {
    method: "POST",
    path: "/visitor/ai/messages/{message_id}/reports",
    status: 201,
    body: schemas.ReportMessageIn,
    auth: "Visitor",
    handle: adapt(service.report_message),
  },
];
