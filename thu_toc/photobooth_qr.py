from io import BytesIO
from pathlib import Path
from uuid import uuid4

import qrcode
from PIL import Image

from django.conf import settings
from django.core.files.storage import FileSystemStorage
from django.http import FileResponse, Http404, HttpResponse, JsonResponse
from django.urls import path, reverse
from django.views.decorators.csrf import csrf_protect
from django.views.decorators.cache import never_cache
from django.views.decorators.http import require_POST, require_safe


app_name = "photobooth_qr"

DINH_DANG = {
    "PNG": (".png", "image/png"),
    "JPEG": (".jpg", "image/jpeg"),
}
TOI_DA_BYTE = 12 * 1024 * 1024
TOI_DA_DIEM_ANH = 24_000_000


def _kho_anh():
    thu_muc = getattr(
        settings,
        "PHOTOBOOTH_QR_ROOT",
        Path(settings.BASE_DIR) / "private_photobooth_qr",
    )
    return FileSystemStorage(location=thu_muc)


def _duong_dan(request, ten, ma):
    namespace = request.resolver_match.namespace
    ten_url = f"{namespace}:{ten}" if namespace else ten
    return reverse(ten_url, kwargs={"ma": ma})


def _tep_anh(ma):
    kho = _kho_anh()
    for duoi, content_type in DINH_DANG.values():
        ten = f"{ma.hex}{duoi}"
        if kho.exists(ten):
            return kho, ten, content_type
    raise Http404("Không tìm thấy ảnh chia sẻ.")


@require_POST
@csrf_protect
def tao_ma_qr(request):
    if not request.user.is_authenticated:
        return JsonResponse(
            {"thanh_cong": False, "thong_bao": "Đăng nhập để tạo mã QR."},
            status=401,
        )

    anh = request.FILES.get("anh")
    if not anh or not 0 < anh.size <= TOI_DA_BYTE:
        return JsonResponse(
            {"thanh_cong": False, "thong_bao": "Chọn ảnh PNG hoặc JPEG tối đa 12 MB."},
            status=400,
        )

    try:
        with Image.open(anh, formats=tuple(DINH_DANG)) as hinh:
            duoi, _ = DINH_DANG[hinh.format]
            if hinh.width * hinh.height > TOI_DA_DIEM_ANH:
                raise ValueError("Ảnh quá lớn.")
            hinh.verify()
        anh.seek(0)
    except (OSError, ValueError, SyntaxError, KeyError, Image.DecompressionBombError):
        return JsonResponse(
            {"thanh_cong": False, "thong_bao": "Không đọc được ảnh PNG hoặc JPEG."},
            status=400,
        )

    ma = uuid4()
    kho = _kho_anh()
    ten = f"{ma.hex}{duoi}"
    ten_luu = kho.save(ten, anh)
    if ten_luu != ten:
        kho.delete(ten_luu)
        return JsonResponse(
            {"thanh_cong": False, "thong_bao": "Chưa tạo được mã QR. Bấm thử lại."},
            status=503,
        )

    return JsonResponse({
        "thanh_cong": True,
        "url_ma": _duong_dan(request, "ma", ma),
    })


@require_safe
@never_cache
def xem_anh(request, ma):
    kho, ten, content_type = _tep_anh(ma)
    try:
        tep = kho.open(ten, "rb")
    except FileNotFoundError as loi:
        raise Http404("Không tìm thấy ảnh chia sẻ.") from loi

    response = FileResponse(tep, content_type=content_type, filename=ten)
    response["X-Content-Type-Options"] = "nosniff"
    response["X-Robots-Tag"] = "noindex, nofollow"
    return response


@require_safe
@never_cache
def xem_ma_qr(request, ma):
    _tep_anh(ma)
    duong_dan_anh = request.build_absolute_uri(_duong_dan(request, "anh", ma))
    ma_qr = qrcode.make(duong_dan_anh, box_size=9, border=4)
    with BytesIO() as dem:
        ma_qr.save(dem, format="PNG")
        response = HttpResponse(dem.getvalue(), content_type="image/png")
    response["X-Content-Type-Options"] = "nosniff"
    response["X-Robots-Tag"] = "noindex, nofollow"
    return response


urlpatterns = [
    path("tao/", tao_ma_qr, name="tao"),
    path("ma/<uuid:ma>/", xem_ma_qr, name="ma"),
    path("anh/<uuid:ma>/", xem_anh, name="anh"),
]
