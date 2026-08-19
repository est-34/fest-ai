import { all_rows, one, set_clause } from "../../../../infrastructure/db.mjs";

export class PostgresMerchantRepository {
  constructor(session) {
    this.session = session;
  }

  findOwnedBusiness(business_id, membership_id, organization_id) {
    return one(
      this.session,
      `SELECT fb.*,b.name,b.registration_no FROM festival_businesses fb JOIN businesses b ON b.id=fb.business_id
        JOIN festivals f ON f.id=fb.festival_id WHERE fb.id=%s AND fb.owner_membership_id=%s AND f.organization_id=%s`,
      [business_id, membership_id, organization_id],
    );
  }

  listOwnedBusinesses(membership_id) {
    return all_rows(
      this.session,
      `SELECT DISTINCT ON (fb.id) fb.*,b.name,b.registration_no,b.address,bo.booth_no,bo.area_id
        FROM festival_businesses fb JOIN businesses b ON b.id=fb.business_id LEFT JOIN booths bo ON bo.festival_business_id=fb.id
        WHERE fb.owner_membership_id=%s ORDER BY fb.id,bo.booth_no`,
      [membership_id],
    );
  }

  updateBusinessName(business_id, name) {
    return this.session.execute(
      "UPDATE businesses SET name=%s,updated_at=now() WHERE id=%s",
      [name, business_id],
    );
  }

  resubmitBusiness(business_id, version, values) {
    const [clause, values_params] = Object.keys(values).length
      ? set_clause(values)
      : ["", []];
    return one(
      this.session,
      `UPDATE festival_businesses SET ${clause ? `${clause},` : ""}participation_status='SUBMITTED',
        review_comment=NULL,version=version+1,updated_at=now() WHERE id=%s AND version=%s RETURNING *`,
      [...values_params, business_id, version],
    );
  }

  lockOwnedCouponIssue(issue_id, membership_id) {
    return one(
      this.session,
      `SELECT ci.*,(ci.expires_at<=now()) AS expired,c.festival_business_id,c.name,fb.festival_id
        FROM coupon_issues ci JOIN coupons c ON c.id=ci.coupon_id JOIN festival_businesses fb ON fb.id=c.festival_business_id
        WHERE ci.id=%s AND fb.owner_membership_id=%s FOR UPDATE OF ci`,
      [issue_id, membership_id],
    );
  }

  lockOwnedRedemption(redemption_id, membership_id) {
    return one(
      this.session,
      `SELECT cr.*,fb.festival_id FROM coupon_redemptions cr JOIN festival_businesses fb ON fb.id=cr.festival_business_id
        WHERE cr.id=%s AND fb.owner_membership_id=%s FOR UPDATE OF cr`,
      [redemption_id, membership_id],
    );
  }

  markRedemptionReversed(redemption_id, reason) {
    return one(
      this.session,
      "UPDATE coupon_redemptions SET status='REVERSED',reversed_at=now(),reversal_reason=%s WHERE id=%s RETURNING *",
      [reason, redemption_id],
    );
  }

  restoreCouponIssueStatus(issue_id) {
    return this.session.execute(
      "UPDATE coupon_issues SET status=CASE WHEN expires_at>now() THEN 'ISSUED' ELSE 'EXPIRED' END WHERE id=%s",
      [issue_id],
    );
  }

  insertBusinessEvent(business_id, body) {
    return one(
      this.session,
      "INSERT INTO business_events(festival_business_id,event_type,sales_amount,source) VALUES(%s,%s,%s,%s) RETURNING *",
      [business_id, body.event_type, body.sales_amount, body.source],
    );
  }

  listEventSummary(business_id) {
    return all_rows(
      this.session,
      `SELECT event_type,count(*)::int AS count,coalesce(sum(sales_amount),0) AS sales_amount
        FROM business_events WHERE festival_business_id=%s GROUP BY event_type ORDER BY event_type`,
      [business_id],
    );
  }

  findCouponSummary(business_id) {
    return one(
      this.session,
      `SELECT count(ci.id)::int AS issued,count(cr.id) FILTER(WHERE cr.status='REDEEMED')::int AS redeemed
        FROM coupons c LEFT JOIN coupon_issues ci ON ci.coupon_id=c.id LEFT JOIN coupon_redemptions cr ON cr.coupon_issue_id=ci.id
        WHERE c.festival_business_id=%s`,
      [business_id],
    );
  }
}
