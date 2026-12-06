import re

from django.conf import settings
from django.urls import re_path
from django.views.static import serve

from .urls import urlpatterns as cac_duong_dan_goc

urlpatterns = list(cac_duong_dan_goc)

tien_to_media = settings.MEDIA_URL.lstrip("/")

urlpatterns += [
    re_path(
        r"^" + re.escape(tien_to_media) + r"(?P<path>.*)$",
        serve,
        {"document_root": settings.MEDIA_ROOT},
    ),
]
