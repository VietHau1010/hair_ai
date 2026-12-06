"""Wikimedia candidates with an explicit association to a named person."""

import hashlib
import json
import re
import unicodedata
from collections.abc import Mapping
from dataclasses import dataclass
from difflib import SequenceMatcher
from html import unescape
from urllib.error import HTTPError, URLError
from urllib.parse import quote, urlencode, urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener

from django.conf import settings
from django.core.cache import cache
from django.utils.html import strip_tags


class LoiNguonAnh(Exception):
    pass


class CanXacNhanNguoi(LoiNguonAnh):
    def __init__(self, goi_y):
        super().__init__("Có phải người bạn cần tìm không?")
        self.goi_y = goi_y


class NguonDangGioiHan(LoiNguonAnh):
    pass


class _ChanChuyenHuong(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


WIKIDATA = "https://www.wikidata.org/w/api.php"
COMMONS = "https://commons.wikimedia.org/w/api.php"
MIME = {"image/jpeg": "jpg", "image/png": "png", "image/webp": "webp"}
CC = re.compile(
    r"https?://creativecommons\.org/"
    r"(?P<giay_phep>licenses/(?:by|by-sa)/(?:[1-4]\.0|2\.5)|publicdomain/zero/1\.0)"
    r"/?(?:/deed(?:\.[a-zA-Z-]+)?/?)?"
)
DUONG_DAN_ANH = {
    "upload.wikimedia.org": "/wikipedia/commons/",
    "thumb.wikimedia.org": "/wikipedia/commons/thumb/",
}


def khoa_ten(ten):
    return "".join(
        c for c in unicodedata.normalize("NFKD", ten.casefold().replace("đ", "d"))
        if c.isalnum()
    )


def _doc_url(url, gioi_han, mime=None):
    mo = build_opener(_ChanChuyenHuong())
    try:
        with mo.open(Request(url, headers={
            "User-Agent": getattr(settings, "WIKIMEDIA_USER_AGENT", "HAULONGHAIR-Catalog/1.0 (Wikimedia photo import for HAULONGHAIR)"),
        }), timeout=7) as tra_loi:
            if mime and tra_loi.headers.get_content_type() != mime:
                raise LoiNguonAnh("Định dạng ảnh tải về không khớp.")
            du_lieu = tra_loi.read(gioi_han + 1)
    except HTTPError as loi:
        if loi.code == 429:
            doi = loi.headers.get("Retry-After", "")
            thong_bao = "Wikimedia đang giới hạn số lượt truy cập."
            if doi.isdecimal():
                thong_bao += f" Hãy thử lại sau ít nhất {doi} giây."
            else:
                thong_bao += " Hãy đợi một lúc rồi thử lại."
            raise NguonDangGioiHan(thong_bao) from loi
        raise LoiNguonAnh("Nguồn ảnh đang bận hoặc không tải được. Bạn có thể chạy lại.") from loi
    except (URLError, OSError) as loi:
        raise LoiNguonAnh("Nguồn ảnh đang bận hoặc không tải được. Bạn có thể chạy lại.") from loi
    if len(du_lieu) > gioi_han:
        raise LoiNguonAnh("Tệp nguồn vượt giới hạn kích thước.")
    return du_lieu


def _api(url, **tham_so):
    try:
        ket_qua = json.loads(_doc_url(
            url + "?" + urlencode({"format": "json", "formatversion": "2", "maxlag": 5, **tham_so}),
            2 * 1024 * 1024,
        ))
    except (ValueError, UnicodeError) as loi:
        raise LoiNguonAnh("Nguồn ảnh trả về dữ liệu không hợp lệ.") from loi
    if not isinstance(ket_qua, Mapping) or "error" in ket_qua:
        raise LoiNguonAnh("Nguồn ảnh tạm thời không trả kết quả.")
    return ket_qua


def _gia_tri(thuc_the, thuoc_tinh):
    for muc in thuc_the.get("claims", {}).get(thuoc_tinh, ()):
        if muc.get("rank") == "deprecated":
            continue
        gia_tri = muc.get("mainsnak", {}).get("datavalue", {}).get("value")
        if isinstance(gia_tri, str) and gia_tri.strip():
            yield gia_tri.strip()


def _ten_co_dau(ten):
    return " ".join(unicodedata.normalize("NFC", ten.casefold()).split())


def _cac_ten(the):
    return [
        muc["value"] for muc in the.get("labels", {}).values() if muc.get("value")
    ] + [
        muc["value"] for ds in the.get("aliases", {}).values()
        for muc in ds if muc.get("value")
    ]


def _theo_ngon_ngu(the, truong):
    ds = the.get(truong, {})
    for ma in ("vi", "en", "mul"):
        if ds.get(ma, {}).get("value"):
            return ds[ma]["value"]
    return ""


def _doc_nguoi(cac_ma):
    ds = _api(WIKIDATA, action="wbgetentities", ids="|".join(cac_ma),
              props="claims|labels|aliases|descriptions|sitelinks",
              languages="vi|en|mul", sitefilter="commonswiki").get("entities", {})
    return [
        the for the in ds.values()
        if any(
            claim.get("rank") != "deprecated"
            and claim.get("mainsnak", {}).get("datavalue", {}).get("value", {}).get("id") == "Q5"
            for claim in the.get("claims", {}).get("P31", ())
        )
    ]


def _do_gan(ten, ung_vien):
    co_dau = SequenceMatcher(None, _ten_co_dau(ten), _ten_co_dau(ung_vien)).ratio()
    khong_dau = SequenceMatcher(None, khoa_ten(ten), khoa_ten(ung_vien)).ratio()
    return 0.55 * co_dau + 0.45 * khong_dau


def _nguoi(ten, ma_da_chon=None):
    if ma_da_chon:
        if not re.fullmatch(r"Q[1-9][0-9]*", ma_da_chon):
            raise LoiNguonAnh("Mã người đã chọn không hợp lệ.")
        ds = _doc_nguoi([ma_da_chon])
        if len(ds) != 1:
            raise LoiNguonAnh("Người đã chọn không còn khả dụng trên Wikidata.")
        return ds[0]

    tim_thay = {}
    tu = ten.split()
    truy_van = [(ten, "vi"), (ten, "en")]
    if len(tu) >= 3:
        truy_van.append((" ".join(tu[:-1]), "vi"))
    for tu_khoa, ngon_ngu in truy_van:
        ket_qua = _api(WIKIDATA, action="wbsearchentities", search=tu_khoa,
                       language=ngon_ngu, uselang=ngon_ngu, limit=8)
        for hang in ket_qua.get("search", ()):
            ma = hang.get("id", "")
            cac_ten = (hang.get("label") or "", hang.get("match", {}).get("text") or "")
            diem = max(_do_gan(ten, t) for t in cac_ten)
            if re.fullmatch(r"Q[1-9][0-9]*", ma) and diem >= 0.65:
                tim_thay[ma] = max(diem, tim_thay.get(ma, 0))
        if any(diem == 1 for diem in tim_thay.values()):
            break
    if not tim_thay:
        raise LoiNguonAnh("Không tìm thấy người có tên hoặc nghệ danh gần giống trên Wikidata.")

    cac_ma = sorted(tim_thay, key=tim_thay.get, reverse=True)[:12]
    nguoi = _doc_nguoi(cac_ma)
    chinh_xac = [
        the for the in nguoi
        if any(_ten_co_dau(t) == _ten_co_dau(ten) for t in _cac_ten(the))
    ]
    if len(chinh_xac) == 1:
        return chinh_xac[0]
    goi_y = [
        {"ma": the["id"], "ten": _theo_ngon_ngu(the, "labels"),
         "mo_ta": _theo_ngon_ngu(the, "descriptions")}
        for the in sorted(chinh_xac or nguoi, key=lambda the: tim_thay[the["id"]], reverse=True)
        if _theo_ngon_ngu(the, "labels")
    ][:4]
    if not goi_y:
        raise LoiNguonAnh("Không tìm thấy người có tên hoặc nghệ danh gần giống trên Wikidata.")
    raise CanXacNhanNguoi(goi_y)


@dataclass(frozen=True)
class AnhNguon:
    ten: str
    trang: str
    url: str
    mime: str
    tac_gia: str
    giay_phep: str
    url_giay_phep: str
    ma_nguoi: str
    doi_chieu_ten: bool = False
    anh_goc: str = ""
    mime_goc: str = ""

    def tai(self):
        return self.tai_va_dinh_dang()[0]

    def tai_va_dinh_dang(self):
        try:
            return _doc_url(self.url, 8 * 1024 * 1024, self.mime), self.mime
        except NguonDangGioiHan:
            raise
        except LoiNguonAnh:
            if not self.anh_goc:
                raise
            return _doc_url(self.anh_goc, 8 * 1024 * 1024, self.mime_goc), self.mime_goc


def _van_ban_anh(thong_tin, khoa):
    gia_tri = thong_tin.get("extmetadata", {}).get(khoa, {}).get("value", "")
    return " ".join(strip_tags(unescape(gia_tri)).split())


def _thong_tin(trang, ma_nguoi, *, doi_chieu_ten=False):
    thong_tin = next(iter(trang.get("imageinfo", ())), {})
    mime = thong_tin.get("thumbmime") or thong_tin.get("mime")
    if mime not in MIME:
        return None
    url = thong_tin.get("thumburl") or thong_tin.get("url", "")
    tach = urlsplit(url)
    tien_to = DUONG_DAN_ANH.get(tach.netloc)
    if tach.scheme != "https" or not tien_to or not tach.path.startswith(tien_to):
        return None
    phep = _van_ban_anh(thong_tin, "LicenseUrl")
    if phep.startswith("//"):
        phep = "https:" + phep
    tac_gia = _van_ban_anh(thong_tin, "Artist")
    ten_phep = _van_ban_anh(thong_tin, "LicenseShortName")
    khop_phep = CC.fullmatch(phep)
    if not khop_phep or not tac_gia or not ten_phep:
        return None
    phep = f"https://creativecommons.org/{khop_phep['giay_phep']}/"
    anh_goc = thong_tin.get("url", "")
    mime_goc = thong_tin.get("mime", "")
    url_goc = urlsplit(anh_goc)
    # Bản gốc dùng dự phòng khi máy chủ ảnh thu nhỏ không phản hồi.
    if (url_goc.scheme != "https" or url_goc.netloc != "upload.wikimedia.org"
            or not url_goc.path.startswith("/wikipedia/commons/")
            or mime_goc not in MIME or url_goc.path == tach.path
            or not 0 < thong_tin.get("size", 0) <= 8 * 1024 * 1024
            or not 0 < thong_tin.get("width", 0) * thong_tin.get("height", 0) <= 20_000_000):
        anh_goc = mime_goc = ""
    ten = trang["title"]
    return AnhNguon(
        ten, "https://commons.wikimedia.org/wiki/" + quote(ten.replace(" ", "_"), safe=":"),
        url, mime, tac_gia[:500], ten_phep[:120], phep, ma_nguoi, doi_chieu_ten, anh_goc, mime_goc,
    )


def _cac_trang_commons(tham_so, so_trang=1):
    tiep = {}
    for _ in range(so_trang):
        ket_qua = _api(COMMONS, **tham_so, **tiep)
        pages = ket_qua.get("query", {}).get("pages", ())
        yield from sorted(pages, key=lambda trang: trang.get("index", 0))
        tiep = ket_qua.get("continue")
        if not tiep:
            break


def _cum_tu_ten(ten, the):
    cac_ten = [ten, _theo_ngon_ngu(the, "labels"), *_cac_ten(the)]
    cac_ten = [t for t in cac_ten if len(khoa_ten(t)) >= 6 and len(t.split()) >= 2]
    gop = {}
    for t in cac_ten:
        gop.setdefault(khoa_ten(t), t)
    return gop


def _anh_khop_ten(trang, cac_khoa_ten):
    thong_tin = next(iter(trang.get("imageinfo", ())), {})
    van_ban = (khoa_ten(trang["title"]), khoa_ten(_van_ban_anh(thong_tin, "ImageDescription")))
    return any(khoa in muc for khoa in cac_khoa_ten for muc in van_ban)


def _anh_openverse(cac_ten, ma_nguoi):
    if not cac_ten:
        return
    ten = next(iter(cac_ten.values()))
    url = "https://api.openverse.org/v1/images/?" + urlencode({
        "q": ten, "source": "flickr", "license": "by,by-sa,cc0", "page_size": 30,
    })
    try:
        ket_qua = json.loads(_doc_url(url, 2 * 1024 * 1024))
    except (LoiNguonAnh, ValueError):
        return

    for muc in ket_qua.get("results", []) if isinstance(ket_qua, dict) else []:
        tieu_de = muc.get("title") or ""
        if not any(k in khoa_ten(tieu_de) for k in cac_ten):
            continue
        anh, trang, phep = (muc.get(k) or "" for k in ("url", "foreign_landing_url", "license_url"))
        may_chu = urlsplit(anh)
        nguon = urlsplit(trang)
        if not (may_chu.scheme == nguon.scheme == "https"
                and re.fullmatch(r"(?:live|farm[0-9]+)\.staticflickr\.com", may_chu.netloc)
                and nguon.netloc in {"www.flickr.com", "flickr.com"}
                and nguon.path.startswith("/photos/") and may_chu.path.lower().endswith((".jpg", ".jpeg"))
                and CC.fullmatch(phep)):
            continue
        tac_gia = (muc.get("creator") or "").strip()
        if tac_gia:
            yield AnhNguon(tieu_de[:250], trang, anh, "image/jpeg", tac_gia[:500],
                          muc["license"].upper()[:120], phep, ma_nguoi, True)


def tim_anh(ten, *, ma_da_chon=None):
    truy_van = ma_da_chon or _ten_co_dau(ten)
    khoa = "nguon-anh-da-nguon:v5:" + hashlib.sha256(truy_van.encode()).hexdigest()
    co_san = cache.get(khoa)
    if co_san is not None:
        return co_san

    the = _nguoi(ten, ma_da_chon)
    ma_nguoi = the["id"]
    prop = {
        "action": "query", "prop": "imageinfo", "iiprop": "url|mime|size|extmetadata",
        "iiextmetadatafilter": "Artist|LicenseUrl|LicenseShortName|ImageDescription", "iiurlwidth": 500,
    }
    ds = {}

    def thu_thap(so_trang=1, *, kiem_tra_ten=False, **tham_so):
        for trang in _cac_trang_commons({**prop, **tham_so}, so_trang):
            if "missing" in trang or (kiem_tra_ten and not _anh_khop_ten(trang, cac_ten)):
                continue
            anh = _thong_tin(trang, ma_nguoi, doi_chieu_ten=kiem_tra_ten)
            if anh:
                ds.setdefault(anh.trang, anh)
            if len(ds) >= 36:
                break

    cac_ten = _cum_tu_ten(ten, the)
    ten_anh = list(dict.fromkeys(_gia_tri(the, "P18")))[:4]
    wiki = the.get("sitelinks", {}).get("commonswiki", {}).get("title", "")
    danh_muc = (
        wiki.removeprefix("Category:") if wiki.startswith("Category:")
        else next(_gia_tri(the, "P373"), None)
    )
    thoi_gian_cache = 300
    try:
        if ten_anh:
            thu_thap(redirects=1, titles="|".join("File:" + ten for ten in ten_anh))
        thu_thap(2, generator="search", gsrnamespace=6, gsrlimit=18,
                 gsrsearch=f"haswbstatement:P180={ma_nguoi}")
        if danh_muc and len(ds) < 36:
            thu_thap(2, generator="categorymembers", gcmtitle="Category:" + danh_muc,
                     gcmtype="file", gcmlimit=24)
        if cac_ten and len(ds) < 36:
            cum_tu = [re.sub(r'["\\\\]', "", t) for t in list(cac_ten.values())[:4]]
            truy_van_ten = " OR ".join(f'"{t}"' for t in cum_tu if t)
            if truy_van_ten:
                thu_thap(2, kiem_tra_ten=True, generator="search",
                         gsrnamespace=6, gsrlimit=18, gsrsearch=truy_van_ten)
    except LoiNguonAnh as loi:
        loi_commons = loi
        thoi_gian_cache = 60
    else:
        loi_commons = None

    if len(ds) < 36:
        for anh in _anh_openverse(_cum_tu_ten("", the), ma_nguoi):
            ds.setdefault(anh.trang, anh)
            if len(ds) >= 36:
                break
    if not ds and loi_commons:
        raise loi_commons

    ket_qua = list(ds.values())
    if ket_qua:
        cache.set(khoa, ket_qua, timeout=thoi_gian_cache)
    return ket_qua
