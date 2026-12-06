from django.urls import include, path

from . import gop_y, views, xu_ly_anh


app_name = "thu_toc"


urlpatterns = [
    path("gop-y/gui/", gop_y.gui_gop_y, name="gui_gop_y"),

    path(
        "",
        views.trang_chu,
        name="trang_chu",
    ),

    path(
        "phong-thu-toc/",
        views.phong_thu_toc,
        name="phong_thu_toc",
    ),

    path(
        "api/health/",
        views.trang_thai_ai,
        name="trang_thai_ai",
    ),

    path(
        "api/face/predict/",
        views.quet_khuon_mat,
        name="quet_khuon_mat",
    ),

    path(
        "anh-da-chup/",
        xu_ly_anh.danh_sach_anh_da_chup,
        name="danh_sach_anh_da_chup",
    ),

    path(
        "anh-da-chup/luu/",
        xu_ly_anh.luu_anh_da_chup,
        name="luu_anh_da_chup",
    ),

    path(
        "anh-da-chup/<int:ma>/",
        xu_ly_anh.xem_anh_da_chup,
        name="xem_anh_da_chup",
    ),

    path(
        "anh-da-chup/<int:ma>/xoa/",
        xu_ly_anh.xoa_anh_da_chup,
        name="xoa_anh_da_chup",
    ),

    path("qr-anh/", include("thu_toc.photobooth_qr")),
]
