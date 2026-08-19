import { jsonb, one } from "../../../../infrastructure/db.mjs";

const INVITATION_SQL = `SELECT mi.*,fb.festival_id,fb.owner_membership_id,b.name AS business_name,f.name AS festival_name,
        f.organization_id FROM merchant_invitations mi
    JOIN festival_businesses fb ON fb.id=mi.festival_business_id JOIN businesses b ON b.id=fb.business_id
    JOIN festivals f ON f.id=fb.festival_id WHERE mi.token_hash=%s`;

export class PostgresAuthRepository {
  constructor(session) {
    this.session = session;
  }

  insertRefreshToken(user_id, token_hash, expires_at) {
    return this.session.execute(
      "INSERT INTO refresh_tokens(user_id,token_hash,expires_at) VALUES(%s,%s,%s)",
      [user_id, token_hash, expires_at],
    );
  }

  revokeUserRefreshTokens(user_id) {
    return this.session.execute(
      "UPDATE refresh_tokens SET revoked_at=now() WHERE user_id=%s AND revoked_at IS NULL",
      [user_id],
    );
  }

  revokeRefreshTokenById(refresh_id) {
    return this.session.execute(
      "UPDATE refresh_tokens SET revoked_at=now() WHERE id=%s",
      [refresh_id],
    );
  }

  revokeRefreshTokenByHash(token_hash) {
    return this.session.execute(
      "UPDATE refresh_tokens SET revoked_at=now() WHERE token_hash=%s AND revoked_at IS NULL",
      [token_hash],
    );
  }

  findLockState(email) {
    return one(
      this.session,
      "SELECT failures,locked_until FROM login_attempts WHERE email=%s",
      [email],
    );
  }

  resetExpiredLock(email) {
    return this.session.execute(
      "UPDATE login_attempts SET failures=0,locked_until=NULL WHERE email=%s AND locked_until<now()",
      [email],
    );
  }

  incrementLoginFailure(email, max_failures, lock_minutes) {
    return this.session.execute(
      `INSERT INTO login_attempts(email,failures) VALUES(%(email)s,1)
           ON CONFLICT(email) DO UPDATE SET
             failures=login_attempts.failures+1,
             locked_until=CASE WHEN login_attempts.failures+1>=%(max_failures)s
                               THEN now()+make_interval(mins => %(lock_minutes)s) END,
             updated_at=now()`,
      { email, max_failures, lock_minutes },
    );
  }

  clearLoginAttempts(email) {
    return this.session.execute("DELETE FROM login_attempts WHERE email=%s", [
      email,
    ]);
  }

  findActiveUserForLogin(email) {
    return one(
      this.session,
      `SELECT u.*,m.id AS membership_id,m.organization_id,m.role,m.festival_scope
           FROM users u JOIN memberships m ON m.user_id=u.id
           WHERE lower(u.email)=lower(%s) AND u.status='ACTIVE' AND m.status='ACTIVE'
           ORDER BY m.created_at LIMIT 1`,
      [email],
    );
  }

  findValidRefreshToken(token_hash) {
    return one(
      this.session,
      `SELECT rt.id AS refresh_id,u.*,m.id AS membership_id,m.organization_id,m.role,m.festival_scope
           FROM refresh_tokens rt JOIN users u ON u.id=rt.user_id JOIN memberships m ON m.user_id=u.id
           WHERE rt.token_hash=%s AND rt.revoked_at IS NULL AND rt.expires_at>now()
             AND u.status='ACTIVE' AND m.status='ACTIVE' ORDER BY m.created_at LIMIT 1 FOR UPDATE OF rt`,
      [token_hash],
    );
  }

  findRevokedRefreshTokenUser(token_hash) {
    return one(
      this.session,
      `SELECT user_id FROM refresh_tokens
            WHERE token_hash=%s AND revoked_at IS NOT NULL`,
      [token_hash],
    );
  }

  findInvitationByHash(token_hash, lock = false) {
    return one(
      this.session,
      INVITATION_SQL + (lock ? " FOR UPDATE OF mi" : ""),
      [token_hash],
    );
  }

  async hasUserByEmail(email) {
    return Boolean(
      await one(
        this.session,
        "SELECT 1 FROM users WHERE lower(email)=lower(%s)",
        [email],
      ),
    );
  }

  findUserByEmail(email) {
    return one(
      this.session,
      "SELECT id,email,name,status FROM users WHERE lower(email)=lower(%s)",
      [email],
    );
  }

  findMerchantMembership(user_id, organization_id) {
    return one(
      this.session,
      `SELECT id,festival_scope FROM memberships WHERE user_id=%s AND organization_id=%s
        AND role='MERCHANT' AND status='ACTIVE'`,
      [user_id, organization_id],
    );
  }

  insertUser(email, password_hash, name) {
    return one(
      this.session,
      "INSERT INTO users(email,password_hash,name) VALUES(%s,%s,%s) RETURNING id,email,name",
      [email, password_hash, name],
    );
  }

  insertMerchantMembership(organization_id, user_id, festival_scope) {
    return one(
      this.session,
      `INSERT INTO memberships(organization_id,user_id,role,festival_scope)
            VALUES(%s,%s,'MERCHANT',%s) RETURNING id,festival_scope`,
      [organization_id, user_id, jsonb(festival_scope)],
    );
  }

  updateMembershipScope(membership_id, scope) {
    return this.session.execute(
      "UPDATE memberships SET festival_scope=%s WHERE id=%s",
      [jsonb(scope), membership_id],
    );
  }

  assignBusinessOwner(business_id, membership_id) {
    return this.session.execute(
      "UPDATE festival_businesses SET owner_membership_id=%s,updated_at=now() WHERE id=%s",
      [membership_id, business_id],
    );
  }

  markInvitationAccepted(invitation_id, membership_id) {
    return this.session.execute(
      "UPDATE merchant_invitations SET status='ACCEPTED',membership_id=%s,accepted_at=now() WHERE id=%s",
      [membership_id, invitation_id],
    );
  }

  findActiveUserPassword(user_id) {
    return one(
      this.session,
      "SELECT password_hash FROM users WHERE id=%s AND status='ACTIVE'",
      [user_id],
    );
  }

  updateUserPassword(user_id, password_hash) {
    return this.session.execute(
      "UPDATE users SET password_hash=%s WHERE id=%s",
      [password_hash, user_id],
    );
  }
}
