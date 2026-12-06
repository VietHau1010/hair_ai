from django.conf import settings
from django.db import models


class AnhDaChup(models.Model):
    chu_so_huu = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="anh_da_chup",
    )

    ten = models.CharField(
        max_length=120,
        default="Ảnh thử tóc",
    )

    ten_tep = models.CharField(
        max_length=40,
        unique=True,
    )

    kieu = models.CharField(
        max_length=16,
        default="don",
    )

    chieu_rong = models.PositiveIntegerField()
    chieu_cao = models.PositiveIntegerField()

    tao_luc = models.DateTimeField(
        auto_now_add=True,
    )

    class Meta:
        ordering = ["-tao_luc", "-pk"]
        verbose_name = "Ảnh đã chụp"
        verbose_name_plural = "Ảnh đã chụp"

    def __str__(self):
        return self.ten

class GopY(models.Model):
    class ChuDe(models.TextChoices):
        LOI = "loi", "Báo lỗi"
        GIAO_DIEN = "giao_dien", "Giao diện"
        THU_TOC = "thu_toc", "Thử tóc"
        CHUP_ANH = "chup_anh", "Chụp ảnh"
        TAI_KHOAN = "tai_khoan", "Tài khoản"
        KHAC = "khac", "Khác"

    class HaiLong(models.IntegerChoices):
        RAT_TE = 1, "Rất tệ"
        TE = 2, "Tệ"
        BINH_THUONG = 3, "Bình thường"
        TOT = 4, "Tốt"
        RAT_TOT = 5, "Rất tốt"

    ma_gui = models.UUIDField(unique=True, editable=False)
    chu_de = models.CharField(max_length=16, choices=ChuDe.choices)
    noi_dung = models.TextField(max_length=2000)
    hai_long = models.PositiveSmallIntegerField(choices=HaiLong.choices, blank=True, null=True)
    email = models.EmailField(blank=True)
    dien_thoai = models.CharField(max_length=25, blank=True)
    trang = models.CharField(max_length=240, blank=True)
    nguoi_gui = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        related_name="cac_gop_y",
        blank=True,
        null=True,
    )
    tao_luc = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-tao_luc", "-pk"]
        verbose_name = "Góp ý"
        verbose_name_plural = "Góp ý"
