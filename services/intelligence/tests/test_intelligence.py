from fastapi.testclient import TestClient

from app.main import app

client = TestClient(app)


def test_health_and_ready():
    assert client.get("/health").status_code == 200
    assert client.get("/ready").status_code == 200


def test_csv_preview_and_validate_with_duplicates_and_errors():
    csv_data = (
        "First Name,Last Name,E-Mail,Phone Number,Company,Title\n"
        "Alice,Walker,Alice.Walker@Acme.com,415-555-0190,Acme Corp,VP Sales\n"
        "Alice,Walker,alice.walker@acme.com,(415) 555-0190,Acme Inc,VP Sales\n"
        ",Broken,not-an-email,123,Beta LLC,Manager\n"
    )
    preview = client.post("/api/v1/processing/csv/preview", json={"csv_content": csv_data})
    assert preview.status_code == 200
    pdata = preview.json()
    assert pdata["total_rows"] == 3
    assert pdata["suggested_mapping"]["E-Mail"] == "email"

    validated = client.post(
        "/api/v1/processing/csv/validate",
        json={"csv_content": csv_data, "column_mapping": pdata["suggested_mapping"]},
    )
    assert validated.status_code == 200
    vdata = validated.json()
    assert vdata["valid_count"] == 1
    assert vdata["duplicate_count"] == 1
    assert vdata["error_count"] == 1
    assert vdata["rows"][0]["normalized_data"]["phone"] == "+14155550190"


def test_duplicate_detection_explainable():
    res = client.post(
        "/api/v1/processing/duplicates",
        json={
            "entity_type": "CONTACT",
            "candidates": [
                {
                    "id": "c-new",
                    "first_name": "Jordan",
                    "last_name": "Ellis",
                    "email": "JORDAN.ELLIS@HELIOS.COM",
                    "phone": "+1 415 555 0101",
                    "company_name": "Helios Cloud Corp",
                }
            ],
            "existing": [
                {
                    "id": "c-old",
                    "first_name": "Jordan",
                    "last_name": "Ellis",
                    "email": "jordan.ellis@helios.com",
                    "phone": "4155550101",
                    "company_name": "Helios Cloud Corporation",
                }
            ],
        },
    )
    assert res.status_code == 200
    body = res.json()
    assert body["candidates_found"] == 1
    assert body["matches"][0]["confidence_score"] >= 0.9
    assert len(body["matches"][0]["match_reasons"]) >= 2


def test_lead_scoring_and_priority():
    res = client.post(
        "/api/v1/scoring/leads",
        json={
            "leads": [
                {
                    "id": "l1",
                    "first_name": "Liam",
                    "last_name": "OConnor",
                    "email": "liam@veridian.com",
                    "job_title": "VP of Commercial Operations",
                    "company_size": "501-1000",
                    "industry": "Biotechnology",
                    "source": "DEMO_REQUEST",
                    "engagement_count": 3,
                    "demo_requested": True,
                },
                {
                    "id": "l2",
                    "first_name": "Sam",
                    "last_name": "Low",
                    "email": "sam@gmail.com",
                    "job_title": "Intern",
                    "source": "MANUAL",
                },
            ]
        },
    )
    assert res.status_code == 200
    results = res.json()["results"]
    assert results[0]["category"] == "HOT"
    assert results[0]["score"] >= 80
    assert results[1]["category"] == "COLD"

    prio = client.post(
        "/api/v1/analytics/lead-priority",
        json={
            "leads": [
                {"id": "l2", "email": "sam@gmail.com", "created_at_days_ago": 20},
                {
                    "id": "l1",
                    "email": "liam@veridian.com",
                    "job_title": "VP Sales",
                    "demo_requested": True,
                    "created_at_days_ago": 1,
                },
            ]
        },
    )
    assert prio.status_code == 200
    ranked = prio.json()["prioritized_leads"]
    assert ranked[0]["lead_id"] == "l1"
    assert ranked[0]["priority_rank"] == 1


def test_sales_intelligence_conversion_velocity_and_forecast():
    stages = [
        {"id": "s1", "name": "Discovery", "position": 1, "probability": 20, "is_won": False, "is_lost": False},
        {"id": "s2", "name": "Proposal", "position": 2, "probability": 70, "is_won": False, "is_lost": False},
        {"id": "s3", "name": "Closed Won", "position": 3, "probability": 100, "is_won": True, "is_lost": False},
        {"id": "s4", "name": "Closed Lost", "position": 4, "probability": 0, "is_won": False, "is_lost": True},
    ]
    opps = [
        {"id": "o1", "stage_id": "s1", "amount": 50000, "probability": 20, "status": "OPEN", "owner_id": "u1", "owner_name": "Priya"},
        {"id": "o2", "stage_id": "s2", "amount": 100000, "probability": 70, "status": "OPEN", "owner_id": "u1", "owner_name": "Priya"},
        {"id": "o3", "stage_id": "s3", "amount": 80000, "probability": 100, "status": "WON", "owner_id": "u2", "owner_name": "David", "cycle_days": 20},
        {"id": "o4", "stage_id": "s4", "amount": 40000, "probability": 0, "status": "LOST", "owner_id": "u2", "owner_name": "David", "cycle_days": 30},
    ]

    conv = client.post("/api/v1/analytics/pipeline-conversion", json={"stages": stages, "opportunities": opps})
    assert conv.status_code == 200
    assert conv.json()["overall_win_rate_pct"] == 50.0

    vel = client.post("/api/v1/analytics/sales-velocity", json={"opportunities": opps, "window_days": 90})
    assert vel.status_code == 200
    assert vel.json()["daily_sales_velocity"] > 0

    fc = client.post(
        "/api/v1/analytics/forecast",
        json={"opportunities": opps, "target_amount": 250000, "period_name": "2026-Q4"},
    )
    assert fc.status_code == 200
    fdata = fc.json()
    assert fdata["actual_revenue"] == 80000.0
    assert fdata["open_pipeline"] == 150000.0
    assert fdata["weighted_revenue"] == 80000.0  # 50k*0.2 + 100k*0.7
    assert fdata["projected_revenue"] == 160000.0  # 80k + 80k * (0.85 + 0.30*0.5)


def test_performance_benchmark_1000_csv_rows_and_500_lead_scores():
    import time

    rows = ["First Name,Last Name,E-Mail,Phone Number,Company,Title"]
    for i in range(1000):
        rows.append(f"Lead{i},User{i},lead{i}@enterprise{i % 50}.com,415-555-{i:04d},Corp{i % 50},VP Engineering")
    csv_payload = "\n".join(rows)

    t0 = time.perf_counter()
    res = client.post("/api/v1/processing/csv/validate", json={"csv_content": csv_payload})
    elapsed_csv = time.perf_counter() - t0
    assert res.status_code == 200
    assert res.json()["valid_count"] == 1000
    assert elapsed_csv < 5.0

    leads_payload = [
        {
            "id": f"l-{i}",
            "first_name": f"First{i}",
            "last_name": f"Last{i}",
            "email": f"user{i}@corp.com",
            "job_title": "VP Sales",
            "company_size": "501-1000",
            "source": "DEMO_REQUEST",
        }
        for i in range(500)
    ]
    t1 = time.perf_counter()
    score_res = client.post("/api/v1/scoring/leads", json={"leads": leads_payload})
    elapsed_score = time.perf_counter() - t1
    assert score_res.status_code == 200
    assert len(score_res.json()["results"]) == 500
    assert elapsed_score < 2.0


def test_internal_service_token_enforcement(monkeypatch):
    from app.core.config import get_settings

    get_settings.cache_clear()
    monkeypatch.setenv("REQUIRE_INTERNAL_TOKEN", "true")
    monkeypatch.setenv("INTELLIGENCE_INTERNAL_TOKEN", "secret-ci-token")
    get_settings.cache_clear()

    try:
        denied = client.post("/api/v1/scoring/leads", json={"leads": []})
        assert denied.status_code == 401

        allowed = client.post(
            "/api/v1/scoring/leads",
            headers={"X-Internal-Service-Token": "secret-ci-token"},
            json={"leads": []},
        )
        assert allowed.status_code == 200
    finally:
        get_settings.cache_clear()


