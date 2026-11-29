from __future__ import annotations

import numpy as np

from app.schemas.contracts import (
    ForecastRequest,
    ForecastResponse,
    LeadPriorityItem,
    LeadPriorityRequest,
    LeadPriorityResponse,
    LeadScoringRequest,
    PipelineConversionRequest,
    PipelineConversionResponse,
    SalesVelocityRequest,
    SalesVelocityResponse,
    StageConversionMetric,
    TeamForecastBreakdown,
)
from app.scoring.lead_scorer import score_single_lead


def compute_pipeline_conversion(req: PipelineConversionRequest) -> PipelineConversionResponse:
    sorted_stages = sorted(req.stages, key=lambda s: s.position)
    opps = req.opportunities
    total = len(opps)
    won_count = sum(1 for o in opps if o.status == "WON")
    lost_count = sum(1 for o in opps if o.status == "LOST")
    open_count = sum(1 for o in opps if o.status == "OPEN")

    # Stage counts include opportunities currently at or beyond that non-lost stage for funnel conversion
    stage_metrics: list[StageConversionMetric] = []
    prev_reached = total

    for stage in sorted_stages:
        in_stage = [o for o in opps if o.stage_id == stage.id]
        reached = sum(
            1
            for o in opps
            if o.stage_id == stage.id
            or (
                not stage.is_lost
                and any(s.id == o.stage_id and s.position >= stage.position and not s.is_lost for s in sorted_stages)
            )
        )
        conv_pct = round((reached / prev_reached) * 100, 2) if prev_reached > 0 else 0.0
        stage_metrics.append(
            StageConversionMetric(
                stage_id=stage.id,
                stage_name=stage.name,
                position=stage.position,
                opportunity_count=len(in_stage),
                total_amount=round(sum(o.amount for o in in_stage), 2),
                conversion_from_previous_pct=conv_pct,
            )
        )
        if not stage.is_lost and reached > 0:
            prev_reached = reached

    closed_total = won_count + lost_count
    win_rate = round((won_count / closed_total) * 100, 2) if closed_total > 0 else 0.0

    return PipelineConversionResponse(
        total_opportunities=total,
        won_count=won_count,
        lost_count=lost_count,
        open_count=open_count,
        overall_win_rate_pct=win_rate,
        stages=stage_metrics,
        assumptions=[
            "Funnel progression assumes deals in later non-lost stages passed earlier active pipeline stages.",
            "Overall win rate is computed across closed deals (WON / (WON + LOST)) when closed history exists.",
        ],
    )


def compute_sales_velocity(req: SalesVelocityRequest) -> SalesVelocityResponse:
    opps = req.opportunities
    open_opps = [o for o in opps if o.status == "OPEN"]
    won_opps = [o for o in opps if o.status == "WON"]
    closed_opps = [o for o in opps if o.status in ("WON", "LOST")]

    n_open = len(open_opps)
    amounts = [o.amount for o in (won_opps or open_opps)]
    avg_deal = float(np.mean(amounts)) if amounts else 0.0

    if closed_opps:
        win_rate = len(won_opps) / len(closed_opps)
    elif open_opps:
        win_rate = float(np.mean([o.probability / 100.0 for o in open_opps]))
    else:
        win_rate = 0.0

    cycle_samples = [o.cycle_days or max(1, o.created_days_ago) for o in (won_opps or opps)]
    avg_cycle_days = float(np.mean(cycle_samples)) if cycle_samples else 30.0
    avg_cycle_days = max(1.0, avg_cycle_days)

    daily_velocity = (n_open * avg_deal * win_rate) / avg_cycle_days
    return SalesVelocityResponse(
        open_opportunities_count=n_open,
        average_deal_size=round(avg_deal, 2),
        win_rate_decimal=round(win_rate, 4),
        average_sales_cycle_days=round(avg_cycle_days, 2),
        daily_sales_velocity=round(daily_velocity, 2),
        monthly_sales_velocity=round(daily_velocity * 30.0, 2),
        annualized_velocity=round(daily_velocity * 365.0, 2),
        formula="V = (N_open * Avg_Deal_Size * Win_Rate) / Avg_Sales_Cycle_Days",
        assumptions=[
            f"Calculation window evaluated over {req.window_days} days.",
            "When no closed deals exist yet, win rate falls back to mean open-stage probability.",
            "Minimum average cycle length is clamped to 1 day to avoid division by zero.",
        ],
    )


def compute_forecast(req: ForecastRequest) -> ForecastResponse:
    opps = req.opportunities
    won = [o for o in opps if o.status == "WON"]
    open_opps = [o for o in opps if o.status == "OPEN"]
    closed = [o for o in opps if o.status in ("WON", "LOST")]

    actual_rev = sum(o.amount for o in won)
    open_pipe = sum(o.amount for o in open_opps)
    weighted_rev = sum(o.amount * (o.probability / 100.0) for o in open_opps)

    hist_win_rate = (len(won) / len(closed)) if closed else 0.35
    # Projected revenue combines closed-won actuals + weighted open pipeline adjusted slightly toward historical win realization
    realization_factor = 0.85 + 0.30 * hist_win_rate if closed else 1.0
    projected = actual_rev + (weighted_rev * realization_factor)

    buckets: dict[str, list] = {}
    labels: dict[str, str] = {}
    for o in opps:
        key = o.owner_id or "unassigned"
        labels[key] = o.owner_name or key
        buckets.setdefault(key, []).append(o)

    by_owner: list[TeamForecastBreakdown] = []
    for key, items in buckets.items():
        act = sum(i.amount for i in items if i.status == "WON")
        opn = sum(i.amount for i in items if i.status == "OPEN")
        wgt = sum(i.amount * (i.probability / 100.0) for i in items if i.status == "OPEN")
        proj = act + wgt * realization_factor
        by_owner.append(
            TeamForecastBreakdown(
                key=key,
                label=labels[key],
                actual_revenue=round(act, 2),
                open_pipeline=round(opn, 2),
                weighted_revenue=round(wgt, 2),
                projected_revenue=round(proj, 2),
            )
        )

    attainment = round((projected / req.target_amount) * 100, 2) if req.target_amount > 0 else 0.0

    return ForecastResponse(
        period_name=req.period_name,
        actual_revenue=round(actual_rev, 2),
        open_pipeline=round(open_pipe, 2),
        weighted_revenue=round(weighted_rev, 2),
        historical_win_rate=round(hist_win_rate, 4),
        projected_revenue=round(projected, 2),
        target_amount=round(req.target_amount, 2),
        target_attainment_pct=attainment,
        by_owner=sorted(by_owner, key=lambda b: b.projected_revenue, reverse=True),
        formula="Weighted = Sum(Amount * Stage_Probability); Projected = Actual_Won + (Weighted * Realization_Factor)",
        assumptions=[
            "Actual Revenue includes strictly CLOSED WON opportunities.",
            "Open Pipeline represents unweighted sum of OPEN opportunities.",
            "Weighted Pipeline sums Amount * (Probability / 100) across OPEN opportunities.",
            "Realization factor adjusts weighted revenue using historical win-rate evidence when closed deals exist.",
        ],
    )


def compute_lead_priority(req: LeadPriorityRequest) -> LeadPriorityResponse:
    scoring_req = LeadScoringRequest(leads=req.leads)
    scored: list[LeadPriorityItem] = []

    for lead in req.leads:
        s = score_single_lead(lead, scoring_req)
        recency_bonus = max(0.0, 15.0 - lead.created_at_days_ago * 0.5)
        demo_bonus = 12.0 if lead.demo_requested else 0.0
        priority_score = round(s.score + recency_bonus + demo_bonus, 2)

        if s.category == "HOT" or lead.demo_requested:
            action = "Schedule discovery call within 2 hours"
        elif s.category == "WARM":
            action = "Enroll in targeted email sequence & call within 24 hours"
        else:
            action = "Nurture via marketing workflow"

        scored.append(
            LeadPriorityItem(
                lead_id=lead.id,
                score=s.score,
                category=s.category,
                priority_rank=0,
                priority_score=priority_score,
                recommended_action=action,
                reasons=[f.reason for f in s.factors[:3]],
            )
        )

    scored.sort(key=lambda item: item.priority_score, reverse=True)
    for idx, item in enumerate(scored, start=1):
        item.priority_rank = idx

    return LeadPriorityResponse(
        prioritized_leads=scored,
        assumptions=[
            "Priority score combines deterministic lead score (0-100), recency decay bonus (max +15), and demo request urgency (+12).",
        ],
    )
