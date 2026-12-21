import base64

from fastapi import Depends, FastAPI, Header, HTTPException
from fastapi.middleware.cors import CORSMiddleware
import uvicorn

from database import Database
from models import (
    CartQuantityRequest,
    LoginRequest,
    RegisterRequest,
    ReviewRequest,
)

app = FastAPI(title="дверкару API")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)

db = Database()


def current_user(authorization: str | None = Header(default=None)):
    """Без JWT и без таблицы сессий: логин и пароль приходят в каждом запросе.

    Фронтенд хранит их в localStorage и отправляет Basic Auth. Base64 нужен
    только для того, чтобы кириллица в логине/пароле корректно передавалась
    в HTTP-заголовке; это не шифрование.
    """
    if not authorization or not authorization.lower().startswith("basic "):
        raise HTTPException(status_code=401, detail="Нужно войти в аккаунт")
    try:
        decoded = base64.b64decode(authorization.split(" ", 1)[1], validate=True).decode("utf-8")
        login, password = decoded.split(":", 1)
    except Exception:
        raise HTTPException(status_code=401, detail="Нужно войти в аккаунт")

    try:
        return db.verify_user(login, password)
    except Exception as error:
        raise HTTPException(status_code=401, detail=str(error))


def fail(message: str, status_code: int = 400):
    raise HTTPException(status_code=status_code, detail=message)


# ---------- Проверка сервера ----------
@app.get("/health")
async def health():
    return {"status": "ok"}


# ---------- Регистрация, вход, выход ----------
@app.post("/auth/register")
async def register(request: RegisterRequest):
    login = request.login.strip()
    password = request.password.strip()
    if not login or not password:
        fail("Введите логин и пароль")
    try:
        db.add_user(login, password)
    except Exception as error:
        fail(str(error))
    return {"ok": True, "login": login}


@app.post("/auth/login")
async def login(request: LoginRequest):
    login = request.login.strip()
    password = request.password.strip()
    if not login or not password:
        fail("Введите логин и пароль")
    try:
        user = db.verify_user(login, password)
    except Exception as error:
        fail(str(error))
    return {"ok": True, "login": user["login"]}


@app.post("/auth/logout")
async def logout():
    """Сервер ничего не хранит, поэтому «выход» — это очистка localStorage."""
    return {"ok": True}


# ---------- Личный кабинет ----------
@app.get("/account")
async def account(user=Depends(current_user)):
    return db.get_account(user["id"], user["login"])


@app.put("/favorites/{product_id}")
async def add_favorite(product_id: str, user=Depends(current_user)):
    try:
        db.add_favorite(user["id"], product_id)
    except Exception as error:
        fail(str(error))
    return {"ok": True, "product_id": product_id, "favorite": True}


@app.delete("/favorites/{product_id}")
async def remove_favorite(product_id: str, user=Depends(current_user)):
    db.remove_favorite(user["id"], product_id)
    return {"ok": True, "product_id": product_id, "favorite": False}


@app.post("/cart/{product_id}")
async def add_to_cart(product_id: str, user=Depends(current_user)):
    try:
        quantity = db.add_to_cart(user["id"], product_id)
    except Exception as error:
        fail(str(error))
    return {"ok": True, "product_id": product_id, "quantity": quantity}


@app.put("/cart/{product_id}")
async def set_cart_quantity(
    product_id: str,
    request: CartQuantityRequest,
    user=Depends(current_user),
):
    try:
        quantity = db.set_cart_quantity(user["id"], product_id, request.quantity)
    except Exception as error:
        fail(str(error))
    return {"ok": True, "product_id": product_id, "quantity": quantity}


@app.delete("/cart/{product_id}")
async def remove_from_cart(product_id: str, user=Depends(current_user)):
    db.remove_from_cart(user["id"], product_id)
    return {"ok": True, "product_id": product_id, "quantity": 0}


@app.post("/checkout")
async def checkout(user=Depends(current_user)):
    try:
        purchases = db.checkout(user["id"])
    except Exception as error:
        fail(str(error))
    return {"ok": True, "purchases": purchases}


# ---------- Отзывы ----------
@app.get("/reviews")
async def reviews(user=Depends(current_user)):
    return db.list_reviews(user["id"])


@app.post("/reviews")
async def add_review(request: ReviewRequest, user=Depends(current_user)):
    try:
        db.add_review(
            user["id"],
            request.product_id,
            request.rating,
            request.text,
        )
    except Exception as error:
        fail(str(error))
    return {"ok": True}


# ---------- Товары ----------
@app.get("/products")
async def products():
    return db.list_products()


@app.get("/products/{product_id}")
async def product(product_id: str):
    item = db.get_product(product_id)
    if not item:
        fail("Товар не найден", status_code=404)
    return item


if __name__ == "__main__":
    uvicorn.run(app, host="0.0.0.0", port=8443)
