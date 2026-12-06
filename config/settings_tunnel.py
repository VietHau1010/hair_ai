from .settings import *

DEBUG = False

ALLOWED_HOSTS = [
    "haulonghair.id.vn",
    "127.0.0.1",
    "localhost",
]

CSRF_TRUSTED_ORIGINS = [
    "https://haulonghair.id.vn",
]

SECURE_PROXY_SSL_HEADER = (
    "HTTP_X_FORWARDED_PROTO",
    "https",
)

SECURE_SSL_REDIRECT = True
SESSION_COOKIE_SECURE = True
CSRF_COOKIE_SECURE = True

STATIC_URL = "/static/"
STATIC_ROOT = BASE_DIR / "static_trien_khai_cong_khai"
STATICFILES_DIRS = [
    ("thu_toc", BASE_DIR / "tai_nguyen" / "thu_toc"),
]

MIDDLEWARE = [
    MIDDLEWARE[0],
    "whitenoise.middleware.WhiteNoiseMiddleware",
    *MIDDLEWARE[1:],
]

ROOT_URLCONF = "config.urls_tunnel"
