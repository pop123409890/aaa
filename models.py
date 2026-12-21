from pydantic import BaseModel


class RegisterRequest(BaseModel):
    login: str
    password: str


class LoginRequest(BaseModel):
    login: str
    password: str


class CartQuantityRequest(BaseModel):
    quantity: int


class ReviewRequest(BaseModel):
    product_id: str | None = None
    rating: int = 5
    text: str
