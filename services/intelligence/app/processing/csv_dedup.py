from __future__ import annotations

import csv
import io
import re
from difflib import SequenceMatcher
from typing import Any

import pandas as pd

from app.schemas.contracts import (
    CsvPreviewResponse,
    CsvValidatedRow,
    CsvValidateResponse,
    DuplicateCandidateResult,
    DuplicateDetectionRequest,
    DuplicateEntityRecord,
    DuplicateMatchReason,
    ExistingLeadSnapshot,
    RowValidationError,
)

EMAIL_REGEX = re.compile(r"^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$")

HEADER_SYNONYMS: dict[str, str] = {
    "first_name": "first_name",
    "firstname": "first_name",
    "first": "first_name",
    "given_name": "first_name",
    "last_name": "last_name",
    "lastname": "last_name",
    "last": "last_name",
    "surname": "last_name",
    "family_name": "last_name",
    "email": "email",
    "email_address": "email",
    "e_mail": "email",
    "work_email": "email",
    "phone": "phone",
    "phone_number": "phone",
    "mobile": "phone",
    "telephone": "phone",
    "company": "company_name",
    "company_name": "company_name",
    "organization": "company_name",
    "account": "company_name",
    "job_title": "job_title",
    "title": "job_title",
    "role": "job_title",
    "industry": "industry",
    "company_size": "company_size",
    "employees": "company_size",
    "source": "source",
    "lead_source": "source",
}


def normalize_header(raw: str) -> str:
    return re.sub(r"[^a-z0-9]+", "_", raw.strip().lower()).strip("_")


def normalize_email(val: Any) -> str | None:
    if val is None or (isinstance(val, float) and pd.isna(val)):
        return None
    s = str(val).strip().lower()
    return s if s else None


def normalize_phone(val: Any) -> str | None:
    if val is None or (isinstance(val, float) and pd.isna(val)):
        return None
    s = str(val).strip()
    if not s:
        return None
    has_plus = s.startswith("+")
    digits = re.sub(r"\D", "", s)
    if not digits:
        return None
    if len(digits) == 10 and not has_plus:
        return f"+1{digits}"
    return f"+{digits}" if has_plus or len(digits) > 10 else digits


def normalize_text(val: Any) -> str:
    if val is None or (isinstance(val, float) and pd.isna(val)):
        return ""
    return re.sub(r"\s+", " ", str(val).strip())


def normalize_company(val: Any) -> str:
    s = normalize_text(val).lower()
    s = re.sub(r"\b(inc|corp|corporation|llc|ltd|limited|co|gmbh)\b\.?", "", s)
    s = re.sub(r"[^a-z0-9\s]", " ", s)
    return re.sub(r"\s+", " ", s).strip()


def suggest_column_mapping(headers: list[str]) -> dict[str, str]:
    mapping: dict[str, str] = {}
    for h in headers:
        norm = normalize_header(h)
        if norm in HEADER_SYNONYMS:
            mapping[h] = HEADER_SYNONYMS[norm]
    return mapping


def preview_csv(csv_content: str, sample_size: int = 10) -> CsvPreviewResponse:
    df = pd.read_csv(io.StringIO(csv_content), dtype=str, keep_default_na=False)
    headers = [str(c) for c in df.columns.tolist()]
    suggested = suggest_column_mapping(headers)
    sample_df = df.head(sample_size)
    sample_rows = sample_df.to_dict(orient="records")

    normalized_preview: list[dict[str, Any]] = []
    for row in sample_rows:
        norm_row: dict[str, Any] = {}
        for src_col, dest_field in suggested.items():
            raw_val = row.get(src_col, "")
            if dest_field == "email":
                norm_row[dest_field] = normalize_email(raw_val)
            elif dest_field == "phone":
                norm_row[dest_field] = normalize_phone(raw_val)
            else:
                norm_row[dest_field] = normalize_text(raw_val)
        normalized_preview.append(norm_row)

    return CsvPreviewResponse(
        headers=headers,
        suggested_mapping=suggested,
        total_rows=len(df),
        sample_rows=sample_rows,
        normalized_preview=normalized_preview,
    )


def compute_pair_match(
    source: DuplicateEntityRecord, target: DuplicateEntityRecord
) -> tuple[float, list[DuplicateMatchReason]]:
    reasons: list[DuplicateMatchReason] = []
    score = 0.0

    src_email = normalize_email(source.email)
    tgt_email = normalize_email(target.email)
    if src_email and tgt_email and src_email == tgt_email:
        score += 0.65
        reasons.append(
            DuplicateMatchReason(
                field="email",
                rule="EXACT_NORMALIZED_EMAIL",
                score_contribution=0.65,
                detail=f"Normalized email matches ({src_email})",
            )
        )

    src_phone = normalize_phone(source.phone)
    tgt_phone = normalize_phone(target.phone)
    if src_phone and tgt_phone and src_phone == tgt_phone:
        score += 0.45
        reasons.append(
            DuplicateMatchReason(
                field="phone",
                rule="EXACT_NORMALIZED_PHONE",
                score_contribution=0.45,
                detail=f"Normalized phone matches ({src_phone})",
            )
        )

    src_domain = normalize_text(source.domain).lower()
    tgt_domain = normalize_text(target.domain).lower()
    if src_domain and tgt_domain and src_domain == tgt_domain:
        score += 0.55
        reasons.append(
            DuplicateMatchReason(
                field="domain",
                rule="EXACT_DOMAIN",
                score_contribution=0.55,
                detail=f"Normalized domain matches ({src_domain})",
            )
        )

    src_name = f"{normalize_text(source.first_name)} {normalize_text(source.last_name)}".strip() or normalize_text(source.name)
    tgt_name = f"{normalize_text(target.first_name)} {normalize_text(target.last_name)}".strip() or normalize_text(target.name)
    if src_name and tgt_name:
        sim = SequenceMatcher(None, src_name.lower(), tgt_name.lower()).ratio()
        if sim >= 0.84:
            contrib = round(0.25 * sim, 3)
            score += contrib
            reasons.append(
                DuplicateMatchReason(
                    field="name",
                    rule="FUZZY_NAME_SIMILARITY",
                    score_contribution=contrib,
                    detail=f"Name similarity {sim:.2f} between '{src_name}' and '{tgt_name}'",
                )
            )

    src_company = normalize_company(source.company_name)
    tgt_company = normalize_company(target.company_name)
    if src_company and tgt_company:
        comp_sim = SequenceMatcher(None, src_company, tgt_company).ratio()
        if comp_sim >= 0.85:
            contrib = round(0.20 * comp_sim, 3)
            score += contrib
            reasons.append(
                DuplicateMatchReason(
                    field="company_name",
                    rule="NORMALIZED_COMPANY_SIMILARITY",
                    score_contribution=contrib,
                    detail=f"Normalized company similarity {comp_sim:.2f}",
                )
            )

    return min(round(score, 3), 1.0), reasons


class EntityIndex:
    """O(1) blocking index over normalized email, phone, domain, and name prefix."""

    def __init__(self) -> None:
        self.by_email: dict[str, list[DuplicateEntityRecord]] = {}
        self.by_phone: dict[str, list[DuplicateEntityRecord]] = {}
        self.by_domain: dict[str, list[DuplicateEntityRecord]] = {}
        self.by_name_block: dict[str, list[DuplicateEntityRecord]] = {}

    def add(self, rec: DuplicateEntityRecord) -> None:
        email = normalize_email(rec.email)
        if email:
            self.by_email.setdefault(email, []).append(rec)
        phone = normalize_phone(rec.phone)
        if phone:
            self.by_phone.setdefault(phone, []).append(rec)
        domain = normalize_text(rec.domain).lower()
        if domain:
            self.by_domain.setdefault(domain, []).append(rec)
        full_name = (
            f"{normalize_text(rec.first_name)} {normalize_text(rec.last_name)}".strip()
            or normalize_text(rec.name)
        ).lower()
        if len(full_name) >= 3:
            self.by_name_block.setdefault(full_name[:3], []).append(rec)

    def candidates_for(
        self, rec: DuplicateEntityRecord, include_name_block: bool
    ) -> list[DuplicateEntityRecord]:
        seen: dict[str, DuplicateEntityRecord] = {}
        email = normalize_email(rec.email)
        if email:
            for item in self.by_email.get(email, ()):
                seen[item.id] = item
        phone = normalize_phone(rec.phone)
        if phone:
            for item in self.by_phone.get(phone, ()):
                seen[item.id] = item
        domain = normalize_text(rec.domain).lower()
        if domain:
            for item in self.by_domain.get(domain, ()):
                seen[item.id] = item
        if include_name_block:
            full_name = (
                f"{normalize_text(rec.first_name)} {normalize_text(rec.last_name)}".strip()
                or normalize_text(rec.name)
            ).lower()
            if len(full_name) >= 3:
                for item in self.by_name_block.get(full_name[:3], ()):
                    seen[item.id] = item
        return list(seen.values())


def detect_duplicates(req: DuplicateDetectionRequest) -> list[DuplicateCandidateResult]:
    results: list[DuplicateCandidateResult] = []
    seen_pairs: set[tuple[str, str]] = set()

    pool = req.existing if req.existing else req.candidates
    index = EntityIndex()
    for item in pool:
        index.add(item)

    # Pure name+company similarity maxes out at 0.45, so >0.45 requires an exact key hit
    need_name_block = req.min_confidence <= 0.45

    for candidate in req.candidates:
        for existing in index.candidates_for(candidate, include_name_block=need_name_block):
            if candidate.id == existing.id:
                continue
            pair = tuple(sorted((candidate.id, existing.id)))
            if not req.existing and pair in seen_pairs:
                continue
            seen_pairs.add(pair)

            score, reasons = compute_pair_match(candidate, existing)
            if score >= req.min_confidence:
                results.append(
                    DuplicateCandidateResult(
                        source_id=candidate.id,
                        target_id=existing.id,
                        confidence_score=score,
                        match_reasons=reasons,
                        recommended_action="LIKELY_MATCH" if score >= 0.85 else "REVIEW_MERGE",
                    )
                )
    return sorted(results, key=lambda r: r.confidence_score, reverse=True)


def validate_csv(
    csv_content: str,
    column_mapping: dict[str, str],
    existing_records: list[ExistingLeadSnapshot],
    batch_size: int = 100,
) -> CsvValidateResponse:
    reader = csv.DictReader(io.StringIO(csv_content))
    raw_rows = list(reader)
    headers = reader.fieldnames or []
    effective_mapping = column_mapping or suggest_column_mapping(headers)

    index = EntityIndex()
    for r in existing_records:
        index.add(
            DuplicateEntityRecord(
                id=r.id,
                first_name=r.first_name,
                last_name=r.last_name,
                email=r.email,
                phone=r.phone,
                company_name=r.company_name,
            )
        )

    rows_out: list[CsvValidatedRow] = []
    errors: list[RowValidationError] = []
    valid_count = 0
    duplicate_count = 0
    error_count = 0

    for idx, raw_row in enumerate(raw_rows, start=1):
        mapped: dict[str, Any] = {}
        for src_col, target_field in effective_mapping.items():
            if src_col in raw_row:
                mapped[target_field] = raw_row[src_col]

        first_name = normalize_text(mapped.get("first_name"))
        last_name = normalize_text(mapped.get("last_name"))
        email = normalize_email(mapped.get("email"))
        phone = normalize_phone(mapped.get("phone"))
        company_name = normalize_text(mapped.get("company_name"))
        job_title = normalize_text(mapped.get("job_title"))
        industry = normalize_text(mapped.get("industry"))
        company_size = normalize_text(mapped.get("company_size"))
        source = normalize_text(mapped.get("source")) or "CSV_IMPORT"

        row_errors: list[RowValidationError] = []
        if not first_name:
            row_errors.append(
                RowValidationError(
                    row_number=idx,
                    field="first_name",
                    error_code="REQUIRED_FIELD_MISSING",
                    message="first_name is required",
                    raw_row=raw_row,
                )
            )
        if not last_name:
            row_errors.append(
                RowValidationError(
                    row_number=idx,
                    field="last_name",
                    error_code="REQUIRED_FIELD_MISSING",
                    message="last_name is required",
                    raw_row=raw_row,
                )
            )
        if mapped.get("email") and (not email or not EMAIL_REGEX.match(email)):
            row_errors.append(
                RowValidationError(
                    row_number=idx,
                    field="email",
                    error_code="INVALID_EMAIL",
                    message=f"Invalid email format: {mapped.get('email')}",
                    raw_row=raw_row,
                )
            )

        normalized_data = {
            "first_name": first_name,
            "last_name": last_name,
            "email": email,
            "normalized_email": email,
            "phone": phone,
            "normalized_phone": phone,
            "company_name": company_name or None,
            "job_title": job_title or None,
            "industry": industry or None,
            "company_size": company_size or None,
            "source": source.upper().replace(" ", "_"),
        }

        if row_errors:
            error_count += 1
            errors.extend(row_errors)
            rows_out.append(
                CsvValidatedRow(
                    row_number=idx,
                    status="INVALID",
                    normalized_data=normalized_data,
                )
            )
            continue

        candidate_record = DuplicateEntityRecord(
            id=f"csv-row-{idx}",
            first_name=first_name,
            last_name=last_name,
            email=email,
            phone=phone,
            company_name=company_name,
        )

        dup_matches: list[dict[str, Any]] = []
        for target in index.candidates_for(candidate_record, include_name_block=False):
            conf, reasons = compute_pair_match(candidate_record, target)
            if conf >= 0.60:
                dup_matches.append(
                    {
                        "target_id": target.id,
                        "confidence_score": conf,
                        "reasons": [r.model_dump() for r in reasons],
                    }
                )

        if dup_matches:
            duplicate_count += 1
            rows_out.append(
                CsvValidatedRow(
                    row_number=idx,
                    status="DUPLICATE_CANDIDATE",
                    normalized_data=normalized_data,
                    duplicate_matches=dup_matches,
                )
            )
        else:
            valid_count += 1
            index.add(candidate_record)
            rows_out.append(
                CsvValidatedRow(
                    row_number=idx,
                    status="VALID",
                    normalized_data=normalized_data,
                )
            )

    batch_count = max(1, (len(raw_rows) + batch_size - 1) // batch_size) if raw_rows else 0
    return CsvValidateResponse(
        total_rows=len(raw_rows),
        valid_count=valid_count,
        duplicate_count=duplicate_count,
        error_count=error_count,
        batch_count=batch_count,
        rows=rows_out,
        errors=errors,
    )
