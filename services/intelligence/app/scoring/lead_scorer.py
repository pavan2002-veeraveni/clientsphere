from __future__ import annotations

import re

from app.schemas.contracts import (
    LeadScoreInput,
    LeadScoreResult,
    LeadScoringRequest,
    LeadScoringResponse,
    ScoreFactor,
)

FREE_EMAIL_DOMAINS = {"gmail.com", "yahoo.com", "hotmail.com", "outlook.com", "icloud.com"}
HIGH_VALUE_INDUSTRIES = {"software", "saas", "cloud", "fintech", "financial services", "biotechnology", "cybersecurity", "healthcare"}
SOURCE_POINTS = {
    "DEMO_REQUEST": 22,
    "EXECUTIVE_REFERRAL": 22,
    "PARTNER": 18,
    "WEBINAR": 15,
    "WEBSITE_FORM": 14,
    "LEAD_CAPTURE_WEBHOOK": 14,
    "CSV_IMPORT": 8,
    "MANUAL": 6,
}


def score_single_lead(lead: LeadScoreInput, request: LeadScoringRequest) -> LeadScoreResult:
    factors: list[ScoreFactor] = []
    total = 0

    # 1. Job Title seniority
    title = (lead.job_title or "").lower()
    if any(k in title for k in ("chief", "ceo", "cto", "cio", "cfo", "vp", "vice president", "svp", "evp")):
        pts = 25
        factors.append(ScoreFactor(factor="job_title", points=pts, reason="Executive / VP decision maker title"))
        total += pts
    elif any(k in title for k in ("director", "head of", "principal")):
        pts = 18
        factors.append(ScoreFactor(factor="job_title", points=pts, reason="Director / Department Head title"))
        total += pts
    elif "manager" in title or "lead" in title:
        pts = 12
        factors.append(ScoreFactor(factor="job_title", points=pts, reason="Manager / Team Lead influencer"))
        total += pts

    # 2. Company size band
    size_str = (lead.company_size or "").strip()
    nums = [int(n) for n in re.findall(r"\d+", size_str)]
    max_emp = max(nums) if nums else 0
    if max_emp >= 1000 or "enterprise" in size_str.lower():
        pts = 22
        factors.append(ScoreFactor(factor="company_size", points=pts, reason="Enterprise organization (1000+ employees)"))
        total += pts
    elif max_emp >= 200:
        pts = 16
        factors.append(ScoreFactor(factor="company_size", points=pts, reason="Mid-market organization (200-999 employees)"))
        total += pts
    elif max_emp >= 50:
        pts = 10
        factors.append(ScoreFactor(factor="company_size", points=pts, reason="Growth SMB organization (50-199 employees)"))
        total += pts

    # 3. Industry fit
    ind = (lead.industry or "").lower()
    if any(hv in ind for hv in HIGH_VALUE_INDUSTRIES):
        pts = 12
        factors.append(ScoreFactor(factor="industry", points=pts, reason=f"Target ICP industry ({lead.industry})"))
        total += pts

    # 4. Email validity & corporate domain
    email = (lead.email or "").strip().lower()
    if "@" in email and "." in email.split("@", 1)[1]:
        domain = email.split("@", 1)[1]
        if domain in FREE_EMAIL_DOMAINS:
            pts = 5
            factors.append(ScoreFactor(factor="email_validity", points=pts, reason="Valid personal/free email domain"))
        else:
            pts = 15
            factors.append(ScoreFactor(factor="email_validity", points=pts, reason="Verified corporate email domain"))
        total += pts

    # 5. Source intent
    src_key = (lead.source or "MANUAL").upper().replace(" ", "_")
    src_pts = SOURCE_POINTS.get(src_key, 8)
    factors.append(ScoreFactor(factor="lead_source", points=src_pts, reason=f"Inbound/acquisition source: {src_key}"))
    total += src_pts

    # 6. Engagement & website activity
    eng_pts = min(15, lead.engagement_count * 3 + (10 if lead.demo_requested else 0) + min(5, lead.website_visits))
    if eng_pts > 0:
        factors.append(
            ScoreFactor(
                factor="engagement_and_web",
                points=eng_pts,
                reason=f"Engagement signals ({lead.engagement_count} interactions, {lead.website_visits} visits)",
            )
        )
        total += eng_pts

    # 7. Custom tenant scoring rules
    lead_dict = lead.model_dump()
    for rule in request.custom_rules:
        val = str(lead_dict.get(rule.factor_key) or "").lower()
        if rule.match_value.lower() in val:
            factors.append(
                ScoreFactor(
                    factor=f"rule:{rule.name}",
                    points=rule.points,
                    reason=f"Matched tenant rule '{rule.name}' on {rule.factor_key}",
                )
            )
            total += rule.points

    clamped = max(0, min(100, total))
    category = "HOT" if clamped >= 75 else "WARM" if clamped >= 45 else "COLD"
    top_reasons = ", ".join(f.reason for f in sorted(factors, key=lambda x: x.points, reverse=True)[:3])
    explanation = f"Score {clamped}/100 ({category}). Key drivers: {top_reasons or 'Baseline profile'}."

    return LeadScoreResult(
        lead_id=lead.id,
        score=clamped,
        category=category,
        factors=factors,
        explanation=explanation,
    )


def score_leads_batch(request: LeadScoringRequest) -> LeadScoringResponse:
    return LeadScoringResponse(results=[score_single_lead(lead, request) for lead in request.leads])
