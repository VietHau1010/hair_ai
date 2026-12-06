"""Add portraits from Wikimedia through the existing hairstyle forms."""

import hashlib
import io
import logging
import unicodedata
from dataclasses import asdict, replace
from urllib.parse import unquote

from django import forms
from django.core import signing
from django.core.exceptions import PermissionDenied
from django.core.files.uploadedfile import SimpleUploadedFile
from django.db import transaction
from django.http import JsonResponse
from django.views.decorators.http import require_http_methods

from kieu_toc.models import KieuToc, NguoiNoiTieng

from .bieu_mau_nguoi_noi_tieng import BieuMauNguoiNoiTieng
from .nguon_anh_nguoi_noi_tieng import (
    AnhNguon, CanXacNhanNguoi, LoiNguonAnh, MIME, NguonDangGioiHan, khoa_ten, tim_anh,
)
from .quan_tri import can_quan_tri
from .quan_tri_nguoi_noi_tieng import bat_buoc, hien_thi
from .quan_tri_thu_cong import BieuMauTocThuCong


logger = logging.getLogger(__name__)
KHOA_XAC_NHAN = "thu-toc.chon-nguoi-wikidata"
KHOA_CHON_ANH = "thu-toc.chon-anh-wikimedia"


class BieuMauNhap(forms.Form):
    ten = forms.CharField(max_length=150)
    gioi_han = forms.IntegerField(min_value=1, max_value=3)
    xac_nhan = forms.CharField(required=False, max_length=1500)
    buoc = forms.ChoiceField(choices=(("tim", "Tìm"), ("nhap", "Nhập")), required=False)


def _khoa_ho_so(ten):
    return "".join(c for c in unicodedata.normalize("NFC", ten.casefold()) if c.isalnum())


def _tim_ho_so(ten, nguoi_dung):
    khoa = _khoa_ho_so(ten)
    if len(khoa) < 2:
        raise LoiNguonAnh("Hãy nhập tên hoặc nghệ danh đầy đủ.")
    khop = [
        nguoi for nguoi in NguoiNoiTieng.objects.only("ten", "ten_khac", "hien_thi")
        if any(khoa == _khoa_ho_so(t) for t in (nguoi.ten, *nguoi.ten_khac.splitlines()))
    ]
    if len(khop) > 1:
        raise LoiNguonAnh("Có nhiều hồ sơ trùng tên. Hãy dùng một nghệ danh riêng trong hồ sơ.")
    if khop:
        if not khop[0].hien_thi:
            raise LoiNguonAnh("Hồ sơ đang ẩn. Hãy bật hiển thị trước khi tự động nhập.")
        return khop[0]
    bat_buoc(nguoi_dung, NguoiNoiTieng, "add")
    return None


def _khoa_nguon(url):
    duong_dan = unquote(url.strip()).casefold()
    return duong_dan.replace("https://commons.wikimedia.org/wiki/", "").replace("_", " ")


def _nguon_da_nhap():
    return {
        _khoa_nguon(dong.removeprefix("Nguồn:").strip())
        for mo_ta in KieuToc.objects.filter(nguoi_noi_tieng__isnull=False).values_list("mo_ta", flat=True)
        for dong in mo_ta.splitlines()
        if dong.startswith("Nguồn:")
    }


def _luu(ten, nguoi_dung, anh, chan_dung, ket_qua):
    ma_anh = hashlib.sha256(chan_dung).hexdigest()
    kieu = None
    try:
        with transaction.atomic():
            nguoi = _tim_ho_so(ten, nguoi_dung)
            if (_khoa_nguon(anh.trang) in _nguon_da_nhap()
                    or KieuToc.objects.filter(anh_gioi_thieu__contains=f"tu-nhap-{ma_anh}").exists()):
                return None

            ten_nguoi = nguoi.ten if nguoi else ten
            da_dung = set(nguoi.cac_kieu_toc.values_list("ten", flat=True)) if nguoi else set()
            so = 1
            while f"{ten_nguoi[:136]} – Kiểu {so:02d}" in da_dung:
                so += 1
            tieu_de = f"{ten_nguoi[:136]} – Kiểu {so:02d}"
            mo_ta = "\n".join((
                f"Kiểu tóc từ ảnh của {ten_nguoi}.",
                f"Ảnh: {anh.tac_gia} ({anh.giay_phep}).",
                f"Nguồn: {anh.trang}",
                f"Giấy phép: {anh.url_giay_phep}",
                "PNG tóc đã được tách nền và tinh chỉnh viền từ ảnh nguồn.",
            ))
            bieu_mau = BieuMauTocThuCong(data={
                "ten": tieu_de, "mo_ta": mo_ta, "thu_tu": 0, "hien_thi": "on",
                **ket_qua["thong_so"],
            }, files={
                "anh_gioi_thieu": SimpleUploadedFile(f"tu-nhap-{ma_anh}.{MIME[anh.mime]}", chan_dung, anh.mime),
                "anh_thu_toc": SimpleUploadedFile(f"tu-nhap-{ma_anh}.png", ket_qua["anh_png"], "image/png"),
            })
            if not bieu_mau.is_valid():
                raise LoiNguonAnh("Ảnh hoặc thông số ghép tóc không đạt kiểm tra của danh mục.")
            if nguoi is None:
                ho_so = BieuMauNguoiNoiTieng(data={"ten": ten_nguoi, "thu_tu": 0, "hien_thi": "on"})
                if not ho_so.is_valid():
                    raise LoiNguonAnh("Không lưu được hồ sơ từ tên đã nhập.")
                nguoi = ho_so.save()
            kieu = bieu_mau.save(commit=False)
            kieu.nguoi_noi_tieng = nguoi
            kieu.save()
            bieu_mau.save_m2m()
            return {"id": kieu.pk, "ten": kieu.ten, "ho_so": nguoi.pk, "nguon": anh.trang}
    except Exception:
        if kieu is not None:
            for tep in (kieu.anh_gioi_thieu, kieu.anh_thu_toc):
                if tep and tep._committed:
                    try:
                        tep.storage.delete(tep.name)
                    except OSError:
                        logger.exception("Không dọn được tệp sau khi nhập thất bại.")
        raise


def _tim_anh_cho_nguoi(ten, nguoi_dung, ma_da_chon=None):
    if ma_da_chon:
        return tim_anh(ten, ma_da_chon=ma_da_chon)
    try:
        return tim_anh(ten)
    except (CanXacNhanNguoi, NguonDangGioiHan):
        raise
    except LoiNguonAnh:
        ho_so = _tim_ho_so(ten, nguoi_dung)
        if not ho_so or khoa_ten(ho_so.ten) == khoa_ten(ten):
            raise
        return tim_anh(ho_so.ten)


def nhap_mot_nguoi(ten, gioi_han, nguoi_dung, *, ma_da_chon=None, anh_da_chon=None):
    ds = anh_da_chon if anh_da_chon is not None else _tim_anh_cho_nguoi(ten, nguoi_dung, ma_da_chon)
    ho_so = _tim_ho_so(ten, nguoi_dung)
    ket_qua = {"mau": [], "bo_qua": []}
    if not ds:
        ket_qua["bo_qua"].append({"anh": "", "ly_do": "Không tìm thấy ảnh đủ điều kiện từ nguồn."})
        return ket_qua

    from .tach_toc import (
        BoTachToc, GIOI_HAN_DUNG_LUONG, LoiTachToc,
        dau_van_chan_dung, dau_van_toc, gan_trung_toc, trung_chan_dung,
    )

    da_nhap = _nguon_da_nhap()
    cac_dau_van = []
    cac_chan_dung = []
    if ho_so:
        for mau in ho_so.cac_kieu_toc.order_by("-pk")[:25]:
            if mau.anh_gioi_thieu:
                try:
                    with mau.anh_gioi_thieu.open("rb") as tep:
                        cac_chan_dung.append(dau_van_chan_dung(tep.read(GIOI_HAN_DUNG_LUONG + 1)))
                except (OSError, ValueError, LoiTachToc):
                    pass
            if mau.anh_thu_toc:
                try:
                    with mau.anh_thu_toc.open("rb") as tep:
                        cac_dau_van.append(dau_van_toc(tep))
                except (OSError, ValueError):
                    pass
    bo_tach = None
    so_anh_thu = 0
    try:
        for anh in ds:
            if len(ket_qua["mau"]) >= gioi_han or so_anh_thu >= gioi_han + 3:
                break
            if _khoa_nguon(anh.trang) in da_nhap:
                ket_qua["bo_qua"].append({"anh": anh.ten, "ly_do": "Ảnh đã có trong danh mục."})
                continue
            so_anh_thu += 1
            try:
                if anh.anh_goc:
                    noi_dung, mime = anh.tai_va_dinh_dang()
                    if mime != anh.mime:
                        anh = replace(anh, mime=mime)
                else:
                    noi_dung = anh.tai()
                chan_dung = dau_van_chan_dung(noi_dung)
                if trung_chan_dung(chan_dung, cac_chan_dung):
                    ket_qua["bo_qua"].append({"anh": anh.ten, "ly_do": "Ảnh chân dung đã có trong hồ sơ."})
                    continue
                if bo_tach is None:
                    bo_tach = BoTachToc()
                png = bo_tach.tach(noi_dung, toi_uu_anh_nhap=True)
                dau_van = dau_van_toc(io.BytesIO(png["anh_png"]))
                if gan_trung_toc(dau_van, cac_dau_van):
                    ket_qua["bo_qua"].append({"anh": anh.ten, "ly_do": "PNG tóc gần trùng mẫu đã có."})
                    continue
                kieu = _luu(ten, nguoi_dung, anh, noi_dung, png)
                if kieu:
                    cac_dau_van.append(dau_van)
                    cac_chan_dung.append(chan_dung)
                    ket_qua["mau"].append(kieu)
                else:
                    ket_qua["bo_qua"].append({"anh": anh.ten, "ly_do": "Ảnh đã có trong danh mục."})
            except NguonDangGioiHan as loi:
                ket_qua["bo_qua"].append({"anh": anh.ten, "ly_do": str(loi)})
                ket_qua["nguon_qua_gioi_han"] = True
                break
            except (LoiNguonAnh, LoiTachToc) as loi:
                ly_do = str(loi) if isinstance(loi, LoiNguonAnh) else "Không tạo được PNG tóc đạt yêu cầu."
                ket_qua["bo_qua"].append({"anh": anh.ten, "ly_do": ly_do})
    finally:
        if bo_tach is not None:
            bo_tach.close()
    return ket_qua


def _xem_truoc(ten, user, ma_da_chon):
    ds = _tim_anh_cho_nguoi(ten, user, ma_da_chon)
    if not ds:
        return {"ten": ten, "anh": []}
    da_nhap = _nguon_da_nhap()
    anh_xem = []
    for anh in sorted(ds, key=lambda muc: _khoa_nguon(muc.trang) in da_nhap)[:36]:
        trung = _khoa_nguon(anh.trang) in da_nhap
        anh_xem.append({
            "ten": anh.ten.removeprefix("File:"),
            "anh_xem": anh.url,
            "trang": anh.trang,
            "tac_gia": anh.tac_gia,
            "giay_phep": anh.giay_phep,
            "da_nhap": trung,
            "doi_chieu_ten": anh.doi_chieu_ten,
            "chon": "" if trung else signing.dumps({
                "user": user.pk, "ten": ten, "anh": asdict(anh),
            }, salt=KHOA_CHON_ANH, compress=True),
        })
    return {"ten": ten, "anh": anh_xem}


def _doc_anh_da_chon(tokens, ten, user, gioi_han):
    if not 1 <= len(tokens) <= gioi_han or len(set(tokens)) != len(tokens):
        raise signing.BadSignature
    ds = []
    for token in tokens:
        if len(token) > 4000:
            raise signing.BadSignature
        muc = signing.loads(token, salt=KHOA_CHON_ANH, max_age=1800)
        if muc["user"] != user.pk or muc["ten"] != ten:
            raise signing.BadSignature
        ds.append(AnhNguon(**muc["anh"]))
    if len({anh.trang for anh in ds}) != len(ds) or len({anh.ma_nguoi for anh in ds}) != 1:
        raise signing.BadSignature
    return ds


@can_quan_tri
@require_http_methods(["GET", "POST"])
def tu_dong_nhap(request):
    bat_buoc(request.user, NguoiNoiTieng, "view")
    bat_buoc(request.user, KieuToc, "add")
    if request.method == "GET":
        return hien_thi(request, "tu_dong_nhap_nguoi_noi_tieng",
                        ten=request.GET.get("ten", "")[:150])
    form = BieuMauNhap(request.POST)
    if not form.is_valid():
        return JsonResponse({"loi": "Hãy nhập tên hợp lệ và chọn từ 1 đến 3 mẫu."}, status=400)
    ten = form.cleaned_data["ten"]
    gioi_han = form.cleaned_data["gioi_han"]
    token = form.cleaned_data["xac_nhan"]
    ma_da_chon = None
    if token:
        try:
            lua_chon = signing.loads(token, salt=KHOA_XAC_NHAN, max_age=900)
            if lua_chon["user"] != request.user.pk or lua_chon["tu_khoa"] != ten:
                raise signing.BadSignature
            ten = lua_chon["ten"]
            ma_da_chon = lua_chon["ma"]
        except signing.BadSignature:
            return JsonResponse({"loi": "Lựa chọn đã hết hạn hoặc không hợp lệ. Hãy tìm lại."}, status=400)
    try:
        if form.cleaned_data["buoc"] != "nhap":
            return JsonResponse(_xem_truoc(ten, request.user, ma_da_chon))
        try:
            anh_da_chon = _doc_anh_da_chon(request.POST.getlist("anh_chon"), ten, request.user, gioi_han)
        except signing.BadSignature:
            return JsonResponse({"loi": "Hãy chọn lại ảnh. Lựa chọn bị trùng, không hợp lệ hoặc đã hết hạn."},
                                status=400)
        ket_qua = nhap_mot_nguoi(ten, gioi_han, request.user, anh_da_chon=anh_da_chon)
    except CanXacNhanNguoi as loi:
        return JsonResponse({"goi_y": [
            {
                "ten": muc["ten"],
                "mo_ta": muc["mo_ta"],
                "xac_nhan": signing.dumps({
                    "ten": muc["ten"], "ma": muc["ma"],
                    "user": request.user.pk, "tu_khoa": ten,
                }, salt=KHOA_XAC_NHAN),
            }
            for muc in loi.goi_y
        ]}, status=409)
    except NguonDangGioiHan as loi:
        return JsonResponse({"loi": str(loi), "nguon_qua_gioi_han": True}, status=429)
    except LoiNguonAnh as loi:
        return JsonResponse({"loi": str(loi)}, status=422)
    except PermissionDenied:
        return JsonResponse({"loi": "Bạn chưa có quyền tạo hồ sơ mới."}, status=403)
    except Exception:
        logger.exception("Lượt nhập ảnh người nổi tiếng bị gián đoạn.")
        return JsonResponse({"loi": "Lượt nhập bị gián đoạn. Bạn có thể chạy lại. Ảnh đã lưu sẽ được bỏ qua."},
                            status=503)
    return JsonResponse(ket_qua)
