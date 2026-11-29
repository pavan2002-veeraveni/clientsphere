from fastapi import APIRouter, Depends

from app.analytics.engine import (
    compute_forecast,
    compute_lead_priority,
    compute_pipeline_conversion,
    compute_sales_velocity,
)
from app.core.security import verify_internal_token
from app.processing.csv_dedup import detect_duplicates, preview_csv, validate_csv
from app.schemas.contracts import (
    CsvPreviewRequest,
    CsvPreviewResponse,
    CsvValidateRequest,
    CsvValidateResponse,
    DuplicateDetectionRequest,
    DuplicateDetectionResponse,
    ForecastRequest,
    ForecastResponse,
    LeadPriorityRequest,
    LeadPriorityResponse,
    LeadScoringRequest,
    LeadScoringResponse,
    PipelineConversionRequest,
    PipelineConversionResponse,
    SalesVelocityRequest,
    SalesVelocityResponse,
)
from app.scoring.lead_scorer import score_leads_batch

router = APIRouter(prefix="/api/v1", dependencies=[Depends(verify_internal_token)])


@router.post("/processing/csv/preview", response_model=CsvPreviewResponse)
def api_csv_preview(payload: CsvPreviewRequest) -> CsvPreviewResponse:
    return preview_csv(payload.csv_content, payload.sample_size)


@router.post("/processing/csv/validate", response_model=CsvValidateResponse)
def api_csv_validate(payload: CsvValidateRequest) -> CsvValidateResponse:
    return validate_csv(
        payload.csv_content,
        payload.column_mapping,
        payload.existing_records,
        payload.batch_size,
    )


@router.post("/processing/duplicates", response_model=DuplicateDetectionResponse)
def api_detect_duplicates(payload: DuplicateDetectionRequest) -> DuplicateDetectionResponse:
    matches = detect_duplicates(payload)
    return DuplicateDetectionResponse(
        entity_type=payload.entity_type,
        candidates_found=len(matches),
        matches=matches,
    )


@router.post("/scoring/leads", response_model=LeadScoringResponse)
def api_score_leads(payload: LeadScoringRequest) -> LeadScoringResponse:
    return score_leads_batch(payload)


@router.post("/analytics/pipeline-conversion", response_model=PipelineConversionResponse)
def api_pipeline_conversion(payload: PipelineConversionRequest) -> PipelineConversionResponse:
    return compute_pipeline_conversion(payload)


@router.post("/analytics/sales-velocity", response_model=SalesVelocityResponse)
def api_sales_velocity(payload: SalesVelocityRequest) -> SalesVelocityResponse:
    return compute_sales_velocity(payload)


@router.post("/analytics/forecast", response_model=ForecastResponse)
def api_forecast(payload: ForecastRequest) -> ForecastResponse:
    return compute_forecast(payload)


@router.post("/analytics/lead-priority", response_model=LeadPriorityResponse)
def api_lead_priority(payload: LeadPriorityRequest) -> LeadPriorityResponse:
    return compute_lead_priority(payload)
