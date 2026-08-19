import { adapt } from "../../../../shared/adapters/http/http.mjs";
import * as service from "../../application/admin_documents.mjs";
import * as schemas from "../../schemas.mjs";

export default [
  {
    method: "GET",
    path: "/admin/festivals/{festival_id}/internal-documents",
    scoped: true,
    auth: "User",
    handle: adapt(service.internal_documents),
  },
  {
    method: "POST",
    path: "/admin/festivals/{festival_id}/internal-documents",
    status: 201,
    body: schemas.InternalDocumentIn,
    scoped: true,
    auth: "Manager",
    handle: adapt(service.create_internal_document),
  },
  {
    method: "PATCH",
    path: "/admin/festivals/{festival_id}/internal-documents/{document_id}",
    body: schemas.InternalDocumentPatch,
    scoped: true,
    auth: "Manager",
    handle: adapt(service.update_internal_document),
  },
  {
    method: "DELETE",
    path: "/admin/festivals/{festival_id}/internal-documents/{document_id}",
    status: 204,
    scoped: true,
    auth: "Manager",
    handle: adapt(service.archive_internal_document),
  },
  {
    method: "POST",
    path: "/admin/festivals/{festival_id}/ai/operations/search",
    body: schemas.InternalSearchIn,
    scoped: true,
    auth: "User",
    handle: adapt(service.search_internal_documents),
  },
];
