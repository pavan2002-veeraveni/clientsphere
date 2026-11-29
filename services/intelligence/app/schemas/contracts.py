from __future__ import annotations

from typing import Any, Literal

from pydantic import BaseModel, Field


class CsvPreviewRequest(BaseModel):
    csv_content: str = Field(min_length=1)
    sample_size: int = Field(default=10, ge=1, le=50)


class CsvPreviewResponse(BaseModel):
    headers: list[str]
    suggested_mapping: dict[str, str]
    total_rows: int
    sample_rows: list[dict[str, Any]]
    normalized_preview: list[dict[str, Any]]


class ExistingLeadSnapshot(BaseModel):
    id: str
    first_name: str | None = None
    last_name: str | None = None
    email: str | None = None
    phone: str | None = None
    company_name: str | None = None


class CsvValidateRequest(BaseModel):
    csv_content: str = Field(min_length=1)
    column_mapping: dict[str, str] = Field(default_factory=dict)
    existing_records: list[ExistingLeadSnapshot] = Field(default_factory=list)
    batch_size: int = Field(default=100, ge=1, le=1000)


class RowValidationError(BaseModel):
    row_number: int
    field: str | None = None
    error_code: str
    message: str
    raw_row: dict[str, Any]


class DuplicateMatchReason(BaseModel):
    field: str
    rule: str
    score_contribution: float
    detail: str


class CsvValidatedRow(BaseModel):
    row_number: int
    status: Literal["VALID", "DUPLICATE_CANDIDATE", "INVALID"]
    normalized_data: dict[str, Any]
    duplicate_matches: list[dict[str, Any]] = Field(default_factory=list)


class CsvValidateResponse(BaseModel):
    total_rows: int
    valid_count: int
    duplicate_count: int
    error_count: int
    batch_count: int
    rows: list[CsvValidatedRow]
    errors: list[RowValidationError]


class DuplicateEntityRecord(BaseModel):
    id: str
    first_name: str | None = None
    last_name: str | None = None
    name: str | None = None
    email: str | None = None
    phone: str | None = None
    company_name: str | None = None
    domain: str | None = None


class DuplicateDetectionRequest(BaseModel):
    entity_type: Literal["LEAD", "CONTACT", "COMPANY"] = "LEAD"
    candidates: list[DuplicateEntityRecord]
    existing: list[DuplicateEntityRecord] = Field(default_factory=list)
    min_confidence: float = Field(default=0.55, ge=0.1, le=1.0)


class DuplicateCandidateResult(BaseModel):
    source_id: str
    target_id: str
    confidence_score: float
    match_reasons: list[DuplicateMatchReason]
    recommended_action: Literal["REVIEW_MERGE", "LIKELY_MATCH"]


class DuplicateDetectionResponse(BaseModel):
    entity_type: str
    candidates_found: int
    matches: list[DuplicateCandidateResult]


class ScoringRuleInput(BaseModel):
    name: str
    factor_key: str
    match_value: str
    points: int


class LeadScoreInput(BaseModel):
    id: str | None = None
    first_name: str | None = None
    last_name: str | None = None
    email: str | None = None
    company_name: str | None = None
    job_title: str | None = None
    industry: str | None = None
    company_size: str | None = None
    source: str | None = None
    status: str | None = None
    engagement_count: int = 0
    website_visits: int = 0
    demo_requested: bool = False
    created_at_days_ago: int = 0


class LeadScoringRequest(BaseModel):
    leads: list[LeadScoreInput]
    custom_rules: list[ScoringRuleInput] = Field(default_factory=list)


class ScoreFactor(BaseModel):
    factor: str
    points: int
    reason: str


class LeadScoreResult(BaseModel):
    lead_id: str | None = None
    score: int
    category: Literal["HOT", "WARM", "COLD"]
    factors: list[ScoreFactor]
    explanation: str


class LeadScoringResponse(BaseModel):
    results: list[LeadScoreResult]


class StageInput(BaseModel):
    id: str
    name: str
    position: int
    probability: int
    is_won: bool = False
    is_lost: bool = False


class OpportunityAnalyticsInput(BaseModel):
    id: str
    name: str | None = None
    stage_id: str
    stage_name: str | None = None
    amount: float
    probability: int
    status: Literal["OPEN", "WON", "LOST"]
    owner_id: str | None = None
    owner_name: str | None = None
    team_id: str | None = None
    team_name: str | None = None
    created_days_ago: int = 14
    cycle_days: int | None = None


class PipelineConversionRequest(BaseModel):
    stages: list[StageInput]
    opportunities: list[OpportunityAnalyticsInput]


class StageConversionMetric(BaseModel):
    stage_id: str
    stage_name: str
    position: int
    opportunity_count: int
    total_amount: float
    conversion_from_previous_pct: float


class PipelineConversionResponse(BaseModel):
    total_opportunities: int
    won_count: int
    lost_count: int
    open_count: int
    overall_win_rate_pct: float
    stages: list[StageConversionMetric]
    assumptions: list[str]


class SalesVelocityRequest(BaseModel):
    opportunities: list[OpportunityAnalyticsInput]
    window_days: int = Field(default=90, ge=1, le=730)


class SalesVelocityResponse(BaseModel):
    open_opportunities_count: int
    average_deal_size: float
    win_rate_decimal: float
    average_sales_cycle_days: float
    daily_sales_velocity: float
    monthly_sales_velocity: float
    annualized_velocity: float
    formula: str
    assumptions: list[str]


class ForecastRequest(BaseModel):
    opportunities: list[OpportunityAnalyticsInput]
    target_amount: float = 0.0
    period_name: str = "Current Period"


class TeamForecastBreakdown(BaseModel):
    key: str
    label: str
    actual_revenue: float
    open_pipeline: float
    weighted_revenue: float
    projected_revenue: float


class ForecastResponse(BaseModel):
    period_name: str
    actual_revenue: float
    open_pipeline: float
    weighted_revenue: float
    historical_win_rate: float
    projected_revenue: float
    target_amount: float
    target_attainment_pct: float
    by_owner: list[TeamForecastBreakdown]
    formula: str
    assumptions: list[str]


class LeadPriorityRequest(BaseModel):
    leads: list[LeadScoreInput]


class LeadPriorityItem(BaseModel):
    lead_id: str | None
    score: int
    category: str
    priority_rank: int
    priority_score: float
    recommended_action: str
    reasons: list[str]


class LeadPriorityResponse(BaseModel):
    prioritized_leads: list[LeadPriorityItem]
    assumptions: list[str]
