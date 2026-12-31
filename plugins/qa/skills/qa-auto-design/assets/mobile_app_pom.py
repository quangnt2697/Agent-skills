# ==========================================================
# File mẫu: Automation Test cho Mobile App (Playwright Mobile & Appium)
# ==========================================================
# Áp dụng cho Task Type: 📱 APP
# Bao gồm:
# 1. Screen Object Model (SOM) cho Mobile App
# 2. Hướng 1: Playwright Mobile Emulation (Mobile Web, PWA, Hybrid)
# 3. Hướng 2: Appium Python (Native App Android/iOS)
# 4. Mobile Gestures (Swipe, Scroll to Element, Tap coordinates)
# 5. Xử lý đặc thù Mobile: Biometrics/PIN, Permission Pop-ups, Offline Mode
# 6. Gherkin Traceability Binding (@pytest.mark.scenario, @pytest.mark.jira)
# ==========================================================

import time
import pytest


# ==========================================================
# HƯỚNG 1: PLAYWRIGHT MOBILE EMULATION (Mobile Web / PWA)
# ==========================================================
# Dùng khi test web responsive trên thiết bị di động, PWA, hoặc Webview.
# ==========================================================

from playwright.sync_api import Page, Browser, expect

class MobileTradingScreen:
    """Screen Object cho màn hình giao dịch chứng khoán trên Mobile Web."""
    def __init__(self, page: Page):
        self.page = page
        # Mobile-specific selectors & tap targets (kích thước tối thiểu 44x44px)
        self.menu_toggle_button = page.get_by_role("button", name="Mở menu")
        self.search_symbol_input = page.get_by_placeholder("Tìm mã CK")
        self.quick_buy_button = page.get_by_role("button", name="MUA NHANH")
        self.order_drawer = page.get_by_role("dialog", name="Phiếu lệnh")
        self.confirm_pin_input = page.get_by_label("Nhập mã PIN")
        self.confirm_order_button = page.get_by_role("button", name="Xác nhận")
        self.success_toast = page.get_by_role("alert")

    def open_quick_order(self, symbol: str):
        self.search_symbol_input.fill(symbol)
        self.page.get_by_text(symbol).first.tap()  # Dùng tap() thay vì click() trên mobile
        self.quick_buy_button.tap()

    def confirm_with_pin(self, pin: str):
        self.confirm_pin_input.fill(pin)
        self.confirm_order_button.tap()


@pytest.fixture
def mobile_page(playwright, browser: Browser):
    """
    Khởi tạo context giả lập thiết bị di động (Pixel 7 hoặc iPhone 14).
    Tự động bật touch, mobile viewport và user agent chuẩn.
    """
    pixel_7 = playwright.devices.get("Pixel 7") or {"viewport": {"width": 412, "height": 915}, "is_mobile": True, "has_touch": True}
    context = browser.new_context(**pixel_7, locale="vi-VN")
    page = context.new_page()
    yield page
    context.close()


@pytest.mark.jira("ENT-9812")
@pytest.mark.scenario("Khách hàng đặt lệnh nhanh trên giao diện Mobile Web thành công")
def test_mobile_web_quick_order(mobile_page: Page, base_url: str):
    """
    Gherkin Binding:
    Feature: ENT-9812.feature
    Scenario: Khách hàng đặt lệnh nhanh trên giao diện Mobile Web thành công
      Given khách hàng truy cập ứng dụng trên trình duyệt di động
      When tìm kiếm mã "FPT" và nhấn "MUA NHANH"
      And xác nhận bằng mã PIN "123456"
      Then hệ thống hiển thị thông báo "Lệnh đã được gửi thành công"
    """
    screen = MobileTradingScreen(mobile_page)
    mobile_page.goto(f"{base_url}/m")

    # Act: Thao tác cảm ứng (Touch / Tap)
    screen.open_quick_order("FPT")
    expect(screen.order_drawer).to_be_visible()

    screen.confirm_with_pin("123456")

    # Assert: Auto-retrying notification
    expect(screen.success_toast).to_be_visible()
    expect(screen.success_toast).to_contain_text("Lệnh đã được gửi thành công")


# ==========================================================
# HƯỚNG 2: APPIUM PYTHON (NATIVE APP ANDROID / IOS)
# ==========================================================
# Dùng khi test Native App cài đặt qua file .apk hoặc .ipa.
# ==========================================================

class NativeLoginScreen:
    """
    Screen Object cho Native App (Appium).
    Sử dụng AppiumBy.ACCESSIBILITY_ID (Ưu tiên số 1 trên Mobile).
    """
    def __init__(self, driver):
        self.driver = driver

    # Định nghĩa Locators bằng Accessibility ID hoặc Android UIAutomator
    @property
    def username_field(self):
        from appium.webdriver.common.appiumby import AppiumBy
        return self.driver.find_element(AppiumBy.ACCESSIBILITY_ID, "input_username")

    @property
    def password_field(self):
        from appium.webdriver.common.appiumby import AppiumBy
        return self.driver.find_element(AppiumBy.ACCESSIBILITY_ID, "input_password")

    @property
    def login_btn(self):
        from appium.webdriver.common.appiumby import AppiumBy
        return self.driver.find_element(AppiumBy.ACCESSIBILITY_ID, "btn_login")

    @property
    def biometric_prompt_btn(self):
        from appium.webdriver.common.appiumby import AppiumBy
        return self.driver.find_element(AppiumBy.ACCESSIBILITY_ID, "btn_biometric_login")

    def login(self, username: str, password: str):
        self.username_field.clear()
        self.username_field.send_keys(username)
        self.password_field.clear()
        self.password_field.send_keys(password)
        self.login_btn.click()

    def swipe_down_to_refresh(self):
        """Thực hiện gesture vuốt màn hình (Swipe down) bằng W3C Actions."""
        from selenium.webdriver.common.actions import interaction
        from selenium.webdriver.common.actions.action_builder import ActionBuilder
        from selenium.webdriver.common.actions.pointer_input import PointerInput

        window_size = self.driver.get_window_size()
        width = window_size["width"]
        height = window_size["height"]

        start_x = width // 2
        start_y = int(height * 0.3)
        end_x = width // 2
        end_y = int(height * 0.8)

        touch = PointerInput(interaction.POINTER_TOUCH, "touch")
        actions = ActionBuilder(self.driver, mouse=touch, duration=600)
        touch.create_pointer_move(duration=0, x=int(start_x), y=int(start_y), origin="viewport")
        actions.pointer_action.pointer_down()
        actions.pointer_action.move_to_location(int(end_x), int(end_y))
        actions.pointer_action.release()
        actions.perform()


def _set_device_connectivity(driver, wifi: bool, data: bool, airplane_mode: bool):
    """Bật/tắt kết nối thiết bị qua Appium mobile: setConnectivity (không dùng API deprecated)."""
    driver.execute_script("mobile: setConnectivity", {
        "wifi": wifi,
        "data": data,
        "airplaneMode": airplane_mode,
    })


def _snapshot_device_connectivity(driver):
    """Lưu trạng thái kết nối hiện tại chỉ khi driver trả đủ cả 3 cờ boolean hợp lệ."""
    try:
        state = driver.execute_script("mobile: getConnectivity")
        if (
            isinstance(state, dict)
            and all(isinstance(state.get(k), bool) for k in ("wifi", "data", "airplaneMode"))
        ):
            return {
                "wifi": state["wifi"],
                "data": state["data"],
                "airplaneMode": state["airplaneMode"],
            }
    except Exception as snap_err:
        print(f"⚠️ Không đọc được trạng thái kết nối gốc (mobile: getConnectivity): {snap_err}")
    return None


def _is_unsupported_connectivity_error(err: Exception) -> bool:
    """Phân biệt thiết bị/driver không hỗ trợ lệnh toggle mạng với lỗi phát sinh giữa chừng."""
    name = type(err).__name__.lower()
    msg = str(err).lower()
    return any(tok in name or tok in msg for tok in (
        "unknownmethod", "unsupportedcommand", "unknown command", "not implemented", "not supported"
    ))


@pytest.mark.jira("ENT-9812")
@pytest.mark.scenario("Đăng nhập Native App và xử lý mất kết nối mạng (Offline mode)")
def test_native_app_offline_handling(appium_driver):
    """
    Gherkin Binding:
    Feature: ENT-9812.feature
    Scenario: Đăng nhập Native App và xử lý mất kết nối mạng (Offline mode)
      Given ứng dụng Native đang mở ở màn hình Đăng nhập
      When người dùng ngắt toàn bộ kết nối Wi-Fi/4G và nhấn Đăng nhập
      Then ứng dụng hiển thị pop-up cảnh báo "Không có kết nối mạng"
    """
    from appium.webdriver.common.appiumby import AppiumBy
    from selenium.webdriver.support.ui import WebDriverWait
    from selenium.webdriver.support import expected_conditions as EC

    screen = NativeLoginScreen(appium_driver)

    # Giả lập ngắt kết nối mạng trên thiết bị Android và luôn khôi phục trong finally nếu có khả năng đã thay đổi mạng
    original_connectivity = _snapshot_device_connectivity(appium_driver)
    restore_needed = False
    try:
        try:
            restore_needed = True
            _set_device_connectivity(appium_driver, wifi=False, data=False, airplane_mode=True)
        except Exception as toggle_err:
            if _is_unsupported_connectivity_error(toggle_err):
                restore_needed = False
                pytest.skip("Thiết bị không hỗ trợ toggle network tự động")
            raise

        screen.login("user_test", "Password@123")

        # Assert: Cảnh báo mất kết nối xuất hiện
        wait = WebDriverWait(appium_driver, timeout=5)
        alert = wait.until(EC.visibility_of_element_located((
            AppiumBy.ACCESSIBILITY_ID, "network_error_dialog"
        )))
        assert "Không có kết nối mạng" in alert.text
    finally:
        if restore_needed:
            if original_connectivity is None:
                print("⚠️ Thiếu snapshot kết nối gốc hợp lệ — khôi phục bằng fallback mặc định (wifi=True, data=True, airplaneMode=False).")
                restore = {"wifi": True, "data": True, "airplaneMode": False}
            else:
                restore = original_connectivity
            try:
                _set_device_connectivity(
                    appium_driver,
                    wifi=restore["wifi"],
                    data=restore["data"],
                    airplane_mode=restore["airplaneMode"],
                )
            except Exception as restore_err:
                print(f"⚠️ Không thể khôi phục kết nối thiết bị: {restore_err}")
