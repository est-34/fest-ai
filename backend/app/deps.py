from typing import Annotated

from fastapi import Depends, Header

from app.db import DatabaseSession, database
from app.security import current_user, current_visitor, festival_access, roles

Db = Annotated[DatabaseSession, Depends(database)]
User = Annotated[dict, Depends(current_user)]
Visitor = Annotated[dict, Depends(current_visitor)]
Scope = Annotated[dict, Depends(festival_access)]

SuperAdmin = Annotated[dict, Depends(roles("SUPER_ADMIN"))]
Manager = Annotated[dict, Depends(roles("SUPER_ADMIN", "FESTIVAL_MANAGER"))]
Operator = Annotated[
    dict, Depends(roles("SUPER_ADMIN", "FESTIVAL_MANAGER", "FIELD_OPERATOR"))
]
Reviewer = Annotated[dict, Depends(roles("SUPER_ADMIN", "REVIEWER"))]
ManagerOrReviewer = Annotated[
    dict, Depends(roles("SUPER_ADMIN", "FESTIVAL_MANAGER", "REVIEWER"))
]
Merchant = Annotated[dict, Depends(roles("MERCHANT"))]

IfMatch = Annotated[str | None, Header(alias="If-Match")]
IdempotencyKey = Annotated[str | None, Header(alias="Idempotency-Key")]
