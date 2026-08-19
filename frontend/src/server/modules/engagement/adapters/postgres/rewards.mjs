import { all_rows, jsonb, one } from "../../../../infrastructure/db.mjs";

export class PostgresRewardsRepository {
  constructor(session) {
    this.session = session;
  }

  insertRedemption(issue_id, business_id, actor_id) {
    return one(
      this.session,
      `INSERT INTO coupon_redemptions(coupon_issue_id,festival_business_id,processed_by)
            VALUES(%s,%s,%s) RETURNING *`,
      [issue_id, business_id, actor_id],
    );
  }

  markIssueRedeemed(issue_id) {
    return this.session.execute(
      "UPDATE coupon_issues SET status='REDEEMED' WHERE id=%s",
      [issue_id],
    );
  }

  recordBusinessCouponEvent(business_id, visitor_id, event_type) {
    return this.session.execute(
      "INSERT INTO business_events(festival_business_id,visitor_session_id,event_type,source) VALUES(%s,%s,%s,'COUPON')",
      [business_id, visitor_id, event_type],
    );
  }

  insertCoupon(business_id, body, created_by) {
    return one(
      this.session,
      `INSERT INTO coupons(festival_business_id,name,description,benefit_type,benefit_value,issue_limit,
        per_visitor_limit,valid_from,valid_until,created_by) VALUES(%s,%s,%s,%s,%s,%s,%s,%s,%s,%s) RETURNING *`,
      [
        business_id,
        body.name,
        body.description,
        body.benefit_type,
        body.benefit_value,
        body.issue_limit,
        body.per_visitor_limit,
        body.starts_at,
        body.ends_at,
        created_by,
      ],
    );
  }

  listPublicCoupons(festival_id) {
    return all_rows(
      this.session,
      `SELECT c.id,c.name,c.description,c.benefit_type,c.benefit_value,c.valid_from,c.valid_until,
        c.per_visitor_limit,
        c.issue_limit-(SELECT count(*) FROM coupon_issues ci WHERE ci.coupon_id=c.id) AS remaining,b.name AS business_name
        FROM coupons c JOIN festival_businesses fb ON fb.id=c.festival_business_id JOIN businesses b ON b.id=fb.business_id
        WHERE fb.festival_id=%s AND fb.participation_status='APPROVED' AND c.status='ACTIVE'
          AND c.valid_from<=now() AND c.valid_until>now() ORDER BY c.valid_until,c.name`,
      [festival_id],
    );
  }

  listVisitorCoupons(visitor_id) {
    return all_rows(
      this.session,
      `SELECT ci.id,CASE WHEN ci.expires_at<=now() AND ci.status='ISSUED' THEN 'EXPIRED' ELSE ci.status END AS status,
        ci.issued_at,ci.expires_at,ci.coupon_id,c.name,c.description,c.benefit_type,c.benefit_value,b.name AS business_name
        FROM coupon_issues ci JOIN coupons c ON c.id=ci.coupon_id JOIN festival_businesses fb ON fb.id=c.festival_business_id
        JOIN businesses b ON b.id=fb.business_id WHERE ci.visitor_session_id=%s ORDER BY ci.issued_at DESC`,
      [visitor_id],
    );
  }

  lockIssuableCoupon(coupon_id, festival_id) {
    return one(
      this.session,
      `SELECT c.*,fb.festival_id,b.name AS business_name FROM coupons c
            JOIN festival_businesses fb ON fb.id=c.festival_business_id JOIN businesses b ON b.id=fb.business_id
            WHERE c.id=%s AND fb.festival_id=%s AND fb.participation_status='APPROVED' AND c.status='ACTIVE'
              AND c.valid_from<=now() AND c.valid_until>now() FOR UPDATE OF c`,
      [coupon_id, festival_id],
    );
  }

  countCouponIssues(visitor_id, coupon_id) {
    return one(
      this.session,
      `SELECT count(*)::int AS total,
            count(*) FILTER(WHERE visitor_session_id=%s)::int AS mine FROM coupon_issues WHERE coupon_id=%s`,
      [visitor_id, coupon_id],
    );
  }

  insertCouponIssue(coupon_id, visitor_id, token_hash, expires_at) {
    return one(
      this.session,
      `INSERT INTO coupon_issues(coupon_id,visitor_session_id,issue_token_hash,expires_at)
                VALUES(%s,%s,%s,%s) RETURNING id,status,issued_at,expires_at`,
      [coupon_id, visitor_id, token_hash, expires_at],
    );
  }

  lockVisitorCouponIssue(issue_id, visitor_id) {
    return one(
      this.session,
      `SELECT ci.id,ci.status,(ci.expires_at<=now()) AS expired,c.name
        FROM coupon_issues ci JOIN coupons c ON c.id=ci.coupon_id
        WHERE ci.id=%s AND ci.visitor_session_id=%s FOR UPDATE OF ci`,
      [issue_id, visitor_id],
    );
  }

  updateIssueTokenHash(issue_id, token_hash) {
    return one(
      this.session,
      `UPDATE coupon_issues SET issue_token_hash=%s WHERE id=%s
        RETURNING id,status,issued_at,expires_at`,
      [token_hash, issue_id],
    );
  }

  listVisitorRewardActions(visitor_id, festival_id) {
    return all_rows(
      this.session,
      `SELECT a.id,a.action_type,a.verification_type,a.points,a.per_user_limit,a.rule,
        count(e.id)::int AS earned_count FROM reward_actions a JOIN reward_campaigns c ON c.id=a.campaign_id
        LEFT JOIN reward_events e ON e.reward_action_id=a.id AND e.visitor_session_id=%s
        WHERE c.festival_id=%s AND c.status='ACTIVE' AND c.starts_at<=now() AND c.ends_at>now()
        GROUP BY a.id ORDER BY a.action_type`,
      [visitor_id, festival_id],
    );
  }

  lockActiveRewardAction(action_id, festival_id) {
    return one(
      this.session,
      `SELECT a.*,c.festival_id,c.daily_point_limit FROM reward_actions a JOIN reward_campaigns c ON c.id=a.campaign_id
            WHERE a.id=%s AND c.festival_id=%s AND c.status='ACTIVE' AND c.starts_at<=now() AND c.ends_at>now() FOR UPDATE OF c`,
      [action_id, festival_id],
    );
  }

  async countVisitorRewardActionEvents(action_id, visitor_id) {
    return (
      await one(
        this.session,
        "SELECT count(*)::int AS count FROM reward_events WHERE reward_action_id=%s AND visitor_session_id=%s",
        [action_id, visitor_id],
      )
    ).count;
  }

  async sumTodayCampaignPoints(visitor_id, campaign_id) {
    return (
      await one(
        this.session,
        `SELECT coalesce(sum(pl.points_delta),0)::int AS points FROM point_ledger pl
            JOIN reward_events re ON re.id=pl.reward_event_id JOIN reward_actions ra ON ra.id=re.reward_action_id
            WHERE pl.visitor_session_id=%s AND ra.campaign_id=%s AND pl.created_at::date=CURRENT_DATE`,
        [visitor_id, campaign_id],
      )
    ).points;
  }

  insertRewardEvent(body, visitor_id) {
    return one(
      this.session,
      `INSERT INTO reward_events(reward_action_id,visitor_session_id,verification_key,evidence,occurred_at)
                VALUES(%s,%s,%s,%s,coalesce(%s,now())) RETURNING *`,
      [
        body.reward_action_id,
        visitor_id,
        body.verification_key,
        jsonb(body.evidence),
        body.occurred_at,
      ],
    );
  }

  insertRewardPointLedger(visitor_id, event_id, points, reason) {
    return one(
      this.session,
      "INSERT INTO point_ledger(visitor_session_id,reward_event_id,points_delta,reason) VALUES(%s,%s,%s,%s) RETURNING *",
      [visitor_id, event_id, points, reason],
    );
  }

  listPointLedger(visitor_id) {
    return all_rows(
      this.session,
      "SELECT id,points_delta,reason,created_at FROM point_ledger WHERE visitor_session_id=%s ORDER BY created_at DESC",
      [visitor_id],
    );
  }

  listBusinessCoupons(festival_id, business_id) {
    return all_rows(
      this.session,
      `SELECT c.*,(SELECT count(*) FROM coupon_issues ci WHERE ci.coupon_id=c.id)::int AS issued_count
        FROM coupons c JOIN festival_businesses fb ON fb.id=c.festival_business_id WHERE fb.festival_id=%s AND fb.id=%s ORDER BY c.created_at DESC`,
      [festival_id, business_id],
    );
  }

  async isApprovedBusinessInFestival(business_id, festival_id) {
    return Boolean(
      await one(
        this.session,
        "SELECT 1 FROM festival_businesses WHERE id=%s AND festival_id=%s AND participation_status='APPROVED'",
        [business_id, festival_id],
      ),
    );
  }

  lockCouponIssueByToken(token_hash, festival_id) {
    return one(
      this.session,
      `SELECT ci.id,ci.status,ci.visitor_session_id,(ci.expires_at<=now()) AS expired,
        c.festival_business_id,c.name FROM coupon_issues ci JOIN coupons c ON c.id=ci.coupon_id
        JOIN festival_businesses fb ON fb.id=c.festival_business_id
        WHERE ci.issue_token_hash=%s AND fb.festival_id=%s FOR UPDATE OF ci`,
      [token_hash, festival_id],
    );
  }

  listRewardCampaigns(festival_id) {
    return all_rows(
      this.session,
      `SELECT c.*, coalesce(jsonb_agg(jsonb_build_object(
            'id',a.id,'action_type',a.action_type,'verification_type',a.verification_type,
            'points',a.points,'per_user_limit',a.per_user_limit,'rule',a.rule)
            ORDER BY a.action_type) FILTER (WHERE a.id IS NOT NULL), '[]') AS actions
        FROM reward_campaigns c LEFT JOIN reward_actions a ON a.campaign_id=c.id
        WHERE c.festival_id=%s GROUP BY c.id ORDER BY c.starts_at DESC`,
      [festival_id],
    );
  }

  insertRewardCampaign(festival_id, body, created_by) {
    return one(
      this.session,
      `INSERT INTO reward_campaigns(festival_id,name,starts_at,ends_at,daily_point_limit,created_by)
        VALUES(%s,%s,%s,%s,%s,%s) RETURNING *`,
      [
        festival_id,
        body.name,
        body.starts_at,
        body.ends_at,
        body.daily_point_limit,
        created_by,
      ],
    );
  }

  insertRewardAction(festival_id, campaign_id, body) {
    return one(
      this.session,
      `INSERT INTO reward_actions(campaign_id,action_type,verification_type,points,per_user_limit,rule)
        SELECT %(campaign_id)s,%(action_type)s,%(verification_type)s,%(points)s,%(per_user_limit)s,%(jsonb_rule)s WHERE EXISTS(SELECT 1 FROM reward_campaigns WHERE id=%(campaign_id)s AND festival_id=%(festival_id)s) RETURNING *`,
      {
        campaign_id,
        action_type: body.action_type,
        verification_type: body.verification_type,
        points: body.points,
        per_user_limit: body.per_user_limit,
        jsonb_rule: jsonb(body.rule),
        festival_id,
      },
    );
  }
}
