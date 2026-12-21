"""
File mẫu: Automation Test cho REST API — 7 Assertions chuẩn
==============================================================
NGUYÊN TẮC QUAN TRỌNG:
  - File này là VÍ DỤ MINH HOẠ cấu trúc 7 assertions.
  - Khi triển khai thực tế, Agent BẮT BUỘC phải:
    1. Pre-generation Code Recon: Quét codebase để tái sử dụng module Auth/Token/Client có sẵn
    2. TUYỆT ĐỐI KHÔNG MOCK TRÊN UAT: Bắt buộc gọi trực tiếp BASE_URL từ .env
    3. GHI LOG ĐẦY ĐỦ 100%: Tích hợp LoggingSession để ghi lại toàn bộ Request Payload & Response Body
       của TẤT CẢ các test case (cả PASSED và FAILED) vào test-output.log và report.md.
    4. Tạo Pydantic Model từ spec/Jira thực tế, KHÔNG copy model mẫu này
    5. Đọc credentials từ .env, KHÔNG hardcode

Sơ đồ 7 assertions cho mỗi test case API:
  [1] Request Schema  → validate payload trước khi gửi
  [2] Status Code     → kiểm tra HTTP code trả về
  [3] Response Schema → validate cấu trúc JSON response
  [4] Business Fields → kiểm tra logic nghiệp vụ (giá trị, trạng thái, tính toán)
  [5] Error Detail    → (kịch bản lỗi) message lỗi đúng spec
  [6] SLA             → response time < ngưỡng quy định
  [7] Headers         → Content-Type, CORS, Rate-Limit headers
"""

import copy
import time
import uuid
import pytest
from pydantic import BaseModel, Field, field_validator
from typing import Optional

_OMIT = object()

FORBIDDEN_LEAK_PATTERNS = (
    "traceback (most recent call last)",
    "syntax error at or near",
    "select ",
    "insert into ",
    "sqlalchemy",
    "psycopg",
    "nullpointerexception",
    "at java.",
    "passwordhash",
    "secretkey",
)


def mutate_payload(base: dict, field: str, value) -> dict:
    """Single-Field Mutation: chỉ làm sai đúng 1 trường trên nền payload hợp lệ."""
    payload = copy.deepcopy(base)
    if value is _OMIT:
        payload.pop(field, None)
    else:
        payload[field] = value
    return payload


def assert_no_sensitive_leak(raw_text: str):
    """Security Negative Invariant: phản hồi lỗi không được lộ stack trace / SQL / secrets."""
    lower = (raw_text or "").lower()
    for pat in FORBIDDEN_LEAK_PATTERNS:
        assert pat not in lower, f"[SECURITY-LEAK] Phản hồi lỗi làm lộ thông tin nội bộ: '{pat}'"


# ==========================================================
# PYDANTIC MODELS — Agent tạo dựa trên spec/Jira thực tế
# ==========================================================

class ExampleOrderRequest(BaseModel):
    """Request Model — định nghĩa từ API spec. Dùng cho Assertion [1]."""
    symbol: str = Field(..., min_length=2, max_length=10)
    side: str = Field(..., pattern=r"^(BUY|SELL)$")
    quantity: int = Field(..., gt=0)
    price: float = Field(..., gt=0)
    order_type: str = Field(default="LO", pattern=r"^(LO|MP|ATO|ATC)$")

    @field_validator("symbol", mode="after")
    @classmethod
    def symbol_uppercase(cls, v: str) -> str:
        return v.upper()


class ExampleOrderResponse(BaseModel):
    """Response Model — định nghĩa từ API spec. Dùng cho Assertion [3]."""
    order_id: str
    status: str = Field(..., pattern=r"^(PENDING|ACTIVE|FILLED|REJECTED)$")
    symbol: str
    quantity: int
    price: float
    created_at: str
    message: Optional[str] = None


class ExampleErrorResponse(BaseModel):
    """Error Response Schema — dùng cho Assertion [5]."""
    code: str
    message: str
    details: Optional[dict] = None


# ==========================================================
# SERVICE CLASS — Agent thay bằng import service đã có trong workspace
# ==========================================================

class ExampleOrderService:
    """
    Ví dụ Service Object tích hợp LoggingSession. Trong thực tế Agent BẮT BUỘC tìm và import
    class Service đã có sẵn trong project thay vì viết lại class này.

    Ví dụ:
        from src.services.order_api import OrderAPI   # <- dùng cái này
    """
    def __init__(self, base_url: str, session):
        self._session = session
        self._base_url = base_url

    def create_order(self, payload: dict) -> tuple:
        """
        Gửi request và trả về (status_code, body, headers, elapsed_ms).
        Tự động ghi nhận đầy đủ Request Payload & Response Body vào test-output.log qua LoggingSession.
        Service KHÔNG assert.
        """
        start = time.perf_counter()
        resp = self._session.post(f"{self._base_url}/api/v1/orders", json=payload)
        elapsed_ms = (time.perf_counter() - start) * 1000
        try:
            body = resp.json()
        except Exception:
            body = {}
        return resp.status_code, body, dict(resp.headers), elapsed_ms


@pytest.fixture
def api_service(base_url, api_session):
    """Fixture cung cấp service gắn trực tiếp với LoggingSession và Real Base URL UAT."""
    return ExampleOrderService(base_url=base_url, session=api_session)


# ==========================================================
# TEST CASES — 7 Assertions đầy đủ
# ==========================================================

class TestCreateOrderAPI:
    """Kiểm thử API tạo lệnh chứng khoán. 1 scenario Gherkin = 1 method."""

    @pytest.mark.scenario("Tạo lệnh mua hợp lệ thành công")
    @pytest.mark.jira("JIRA-123")
    @pytest.mark.happy_path
    @pytest.mark.smoke
    def test_create_order_success(self, step, api_service, unique_prefix, valid_order_symbol, target_environment):
        """
        Given nhà đầu tư đã xác thực với API Key hợp lệ
        When đặt lệnh mua với mã và giá lấy từ fixture thực tế
        Then hệ thống tạo lệnh thành công và trả về order_id
        """
        with step("Given nhà đầu tư đã xác thực với API Key và chuẩn bị dữ liệu lệnh"):
            sym = valid_order_symbol["symbol"]
            price = float(valid_order_symbol["reference_price"])
            payload = {
                "symbol": sym, "side": "BUY",
                "quantity": 100, "price": price, "order_type": "LO",
                "client_ref": f"{unique_prefix}_ORDER",
            }
            # Assertion [1]: Request Schema — validate payload trước khi gửi
            req = ExampleOrderRequest(**payload)
            assert req.symbol == sym and req.quantity > 0

        with step(f"When đặt lệnh mua 100 cổ phiếu {sym} tại giá {price}"):
            status_code, body, headers, elapsed_ms = api_service.create_order(payload)

        with step("Then hệ thống tạo lệnh thành công và trả về order_id"):
            # Assertion [2]: Status Code
            assert status_code == 200, f"Expected 200, got {status_code}. Body: {body}"
            # Assertion [3]: Response Schema — Pydantic raise nếu thiếu field
            resp = ExampleOrderResponse(**body)
            assert resp.order_id, "order_id không được rỗng"
            # Assertion [4]: Business Fields — giá trị nghiệp vụ đúng
            assert resp.symbol == sym
            assert resp.status in ("PENDING", "ACTIVE")
            assert resp.quantity == 100
            assert resp.price == price
            # Assertion [6]: SLA — response time < 2000ms
            assert elapsed_ms < 2_000, f"SLA vi phạm: {elapsed_ms:.0f}ms"
            # Assertion [7]: Headers
            assert "application/json" in headers.get("Content-Type", "")

    @pytest.mark.scenario("Từ chối tạo lệnh khi trường đầu vào thiếu, sai kiểu hoặc vi phạm biên")
    @pytest.mark.jira("JIRA-123")
    @pytest.mark.validation
    @pytest.mark.negative
    @pytest.mark.edge_case
    @pytest.mark.parametrize("field,bad_value,expected_code", [
        pytest.param("symbol", _OMIT, "MISSING_SYMBOL", id="symbol_omitted"),
        pytest.param("symbol", None, "MISSING_SYMBOL", id="symbol_null"),
        pytest.param("symbol", "   ", "INVALID_SYMBOL", id="symbol_whitespace"),
        pytest.param("quantity", _OMIT, "MISSING_QUANTITY", id="qty_omitted"),
        pytest.param("quantity", 0, "INVALID_QUANTITY", id="qty_zero"),
        pytest.param("quantity", -100, "INVALID_QUANTITY", id="qty_negative"),
        pytest.param("quantity", True, "INVALID_TYPE", id="qty_bool_type_confusion"),
        pytest.param("quantity", 9_223_372_036_854_775_808, "INVALID_QUANTITY", id="qty_int64_overflow"),
        pytest.param("price", _OMIT, "MISSING_PRICE", id="price_omitted"),
    ])
    def test_create_order_field_validation_matrix(self, api_service, field, bad_value, expected_code):
        """
        Given nhà đầu tư đã xác thực và chuẩn bị payload nền hợp lệ
        When làm hỏng duy nhất trường <field> với giá trị <bad_value>
        Then hệ thống trả về HTTP 400, mã lỗi <expected_code> và không lộ stack trace
        """
        # test-intent: Xác minh validate đơn trường theo 14 loại input field và chặn rò rỉ nội bộ
        base = {"symbol": "VNM", "side": "BUY", "quantity": 100, "price": 50_000.0}
        payload = mutate_payload(base, field, bad_value)

        status_code, body, headers, elapsed_ms = api_service.create_order(payload)

        # Assertion [2]: Status Code
        assert status_code == 400, f"Expected 400, got {status_code}. Body: {body}"

        # Assertion [3]: Response Schema (Error format)
        error_resp = ExampleErrorResponse(**body)

        # Assertion [5]: Error Detail & Security Negative Invariant
        assert error_resp.code == expected_code, (
            f"Expected error code '{expected_code}', got '{error_resp.code}'"
        )
        assert error_resp.message, "message lỗi không được rỗng"
        assert_no_sensitive_leak(str(body))

        # Assertion [6]: SLA
        assert elapsed_ms < 2_000, f"SLA vi phạm: {elapsed_ms:.0f}ms"

        # Assertion [7]: Headers
        assert "application/json" in headers.get("Content-Type", "")

    @pytest.mark.scenario("Từ chối tạo lệnh khi không có Authorization header")
    @pytest.mark.jira("JIRA-123")
    @pytest.mark.security
    @pytest.mark.negative
    def test_create_order_unauthorized(self, base_url, test_log_collector):
        """
        Given người dùng không có API Key hợp lệ
        When gọi API tạo lệnh không có header Authorization
        Then hệ thống trả về HTTP 401 Unauthorized
        """
        from conftest_template import LoggingSession
        start = time.perf_counter()
        unauth_session = LoggingSession(collector=test_log_collector)
        resp = unauth_session.post(f"{base_url}/api/v1/orders", json={
            "symbol": "VNM", "side": "BUY", "quantity": 100, "price": 50_000.0
        })
        elapsed_ms = (time.perf_counter() - start) * 1000

        # Assertion [2]: Status Code
        assert resp.status_code == 401, f"Expected 401, got {resp.status_code}"

        # Assertion [3] + [5]: Response Schema, Error Detail & Security Negative Invariant
        body = resp.json()
        error_resp = ExampleErrorResponse(**body)
        assert error_resp.code in ("UNAUTHORIZED", "INVALID_TOKEN", "AUTH_REQUIRED")
        assert_no_sensitive_leak(str(body))

        # Assertion [6]: SLA — auth reject phải nhanh < 500ms
        assert elapsed_ms < 500, f"Auth rejection quá chậm: {elapsed_ms:.0f}ms"
