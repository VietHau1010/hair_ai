from django import forms
from django.core.exceptions import PermissionDenied
from django.core.paginator import Paginator
from django.http import JsonResponse
from django.shortcuts import render
from django.views.decorators.http import require_GET, require_POST

from .models import GopY
from .quan_tri import can_quan_tri, du_lieu_chung


class BieuMauGopY(forms.ModelForm):
    ma_gui = forms.UUIDField()
    dien_thoai = forms.RegexField(
        regex=r"^\+?[0-9][0-9 .()-]{5,23}$",
        required=False,
        max_length=25,
        error_messages={"invalid": "Số điện thoại chưa hợp lệ."},
    )

    class Meta:
        model = GopY
        fields = ["chu_de", "noi_dung", "hai_long", "email", "dien_thoai", "trang"]

    def clean_trang(self):
        trang = self.cleaned_data["trang"]
        return trang if trang.startswith("/") and not trang.startswith("//") else ""


@require_POST
def gui_gop_y(request):
    if not request.user.is_authenticated or request.user.is_staff or request.user.is_superuser:
        return JsonResponse({"loi": {"tai_khoan": ["Chỉ tài khoản người dùng mới có thể gửi góp ý."]}},
                            status=403)
    form = BieuMauGopY(request.POST)
    if not form.is_valid():
        return JsonResponse({"loi": {ten: list(loi) for ten, loi in form.errors.items()}}, status=400)

    du_lieu = dict(form.cleaned_data)
    ma_gui = du_lieu.pop("ma_gui")
    du_lieu["nguoi_gui"] = request.user
    GopY.objects.get_or_create(ma_gui=ma_gui, defaults=du_lieu)
    return JsonResponse({"thanh_cong": True})


@can_quan_tri
@require_GET
def hop_thu(request):
    if not request.user.has_perm("thu_toc.view_gopy"):
        raise PermissionDenied
    chu_de = request.GET.get("chu_de", "")
    ds = GopY.objects.select_related("nguoi_gui")
    if chu_de in GopY.ChuDe.values:
        ds = ds.filter(chu_de=chu_de)
    else:
        chu_de = ""
    return render(request, "thu_toc/quan_tri/hop_thu_gop_y.html", {
        **du_lieu_chung(request, "gop-y"),
        "tieu_de": "Góp ý",
        "trang": Paginator(ds, 20).get_page(request.GET.get("trang")),
        "cac_chu_de": GopY.ChuDe.choices,
        "chu_de": chu_de,
    })
