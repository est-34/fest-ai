import { z } from "zod";
import { adapt } from "../../../../shared/adapters/http/http.mjs";
import * as service from "../../application/public.mjs";
import * as schemas from "../../schemas.mjs";

export default [
  {
    method: "GET",
    path: "/public/festivals/{festival_code}",
    handle: adapt(service.festival_home),
  },
  {
    method: "GET",
    path: "/public/festivals/{festival_code}/programs",
    query: z.object({
      date: z.iso.date().nullable().default(null),
      areaId: z.string().nullable().default(null),
      category: z.string().nullable().default(null),
      status: z.string().default("OPEN"),
      language: z.string().nullable().default(null),
    }),
    handle: adapt(service.programs),
  },
  {
    method: "GET",
    path: "/public/festivals/{festival_code}/programs/{program_slug}",
    query: z.object({ language: z.string().nullable().default(null) }),
    handle: adapt(service.program_detail),
  },
  {
    method: "GET",
    path: "/public/festivals/{festival_code}/areas",
    handle: adapt(service.areas),
  },
  {
    method: "GET",
    path: "/public/festivals/{festival_code}/facilities",
    query: z.object({ type: z.string().nullable().default(null) }),
    handle: adapt(service.facilities),
  },
  {
    method: "GET",
    path: "/public/festivals/{festival_code}/crowd",
    handle: adapt(service.crowd),
  },
  {
    method: "GET",
    path: "/public/festivals/{festival_code}/map",
    handle: adapt(service.festival_map),
  },
  {
    method: "GET",
    path: "/public/festivals/{festival_code}/announcements",
    handle: adapt(service.announcements),
  },
  {
    method: "GET",
    path: "/public/festivals/{festival_code}/announcements/{announcement_id}",
    handle: adapt(service.announcement),
  },
  {
    method: "POST",
    path: "/public/festivals/{festival_code}/visitor-sessions",
    status: 201,
    body: schemas.VisitorSessionIn,
    handle: adapt(service.create_visitor_session),
  },
  {
    method: "GET",
    path: "/public/festivals/{festival_code}/surveys",
    handle: adapt(service.surveys),
  },
];
