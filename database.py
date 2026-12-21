import json
import sqlite3
import threading
from datetime import datetime, timezone
from pathlib import Path

class Database:

    def __init__(self, database_path="ffff.db"):
        self.conn = sqlite3.connect(database_path, check_same_thread=False)
        self.conn.row_factory = sqlite3.Row
        self.conn.execute("PRAGMA foreign_keys = OFF")
        self.lock = threading.RLock()
        self.product_map = self._load_product_map()
        self.create_tables()
        self.seed_products()

    # ---------- служебные методы ----------

    def _fetchall(self, sql, params=()):
        with self.lock:
            return self.conn.execute(sql, params).fetchall()

    def _fetchone(self, sql, params=()):
        with self.lock:
            return self.conn.execute(sql, params).fetchone()

    def _write(self, sql, params=()):
        with self.lock:
            cursor = self.conn.execute(sql, params)
            self.conn.commit()
            return cursor

    def _load_product_map(self):
        products_path = Path(__file__).with_name("products.json")
        if not products_path.exists():
            return {}
        products = json.loads(products_path.read_text(encoding="utf-8"))
        return {product["id"]: product["name"] for product in products}

    def create_tables(self):
        with self.lock:
            self.conn.execute("DROP TABLE IF EXISTS sessions")
            user_sql_row = self.conn.execute(
                "SELECT sql FROM sqlite_master WHERE type='table' AND name='users'"
            ).fetchone()
            user_sql = (user_sql_row["sql"] or "").lower() if user_sql_row else ""
            password_unique = (
                "password" in user_sql
                and "unique" in user_sql.split("password", 1)[1].split("primary", 1)[0]
            )
            if password_unique:
                self.conn.executescript(
                    """
                    ALTER TABLE users RENAME TO users_old;
                    CREATE TABLE users (
                        id INTEGER NOT NULL UNIQUE,
                        login TEXT NOT NULL UNIQUE,
                        password TEXT NOT NULL,
                        PRIMARY KEY(id AUTOINCREMENT)
                    );
                    INSERT INTO users (id, login, password)
                    SELECT id, login, password FROM users_old;
                    DROP TABLE users_old;
                    """
                )
            review_columns = {
                row["name"]: row for row in self.conn.execute("PRAGMA table_info(reviews)")
            }
            needs_review_migration = False
            if "rating" not in review_columns:
                needs_review_migration = True
            if "furniture_id" in review_columns and review_columns["furniture_id"]["notnull"] == 1:
                needs_review_migration = True
            if needs_review_migration:
                has_rating = "rating" in review_columns
                self.conn.executescript(
                    """
                    ALTER TABLE reviews RENAME TO reviews_old;
                    CREATE TABLE reviews (
                        id INTEGER NOT NULL UNIQUE,
                        user_id INTEGER NOT NULL,
                        furniture_id INTEGER,
                        text TEXT NOT NULL,
                        date_time TEXT NOT NULL,
                        rating INTEGER NOT NULL DEFAULT 5,
                        PRIMARY KEY(id AUTOINCREMENT)
                    );
                    """
                )
                if has_rating:
                    self.conn.execute(
                        """
                        INSERT INTO reviews (id, user_id, furniture_id, text, date_time, rating)
                        SELECT id, user_id, furniture_id, text, date_time, COALESCE(rating, 5)
                        FROM reviews_old
                        """
                    )
                else:
                    self.conn.execute(
                        """
                        INSERT INTO reviews (id, user_id, furniture_id, text, date_time, rating)
                        SELECT id, user_id, furniture_id, text, date_time, 5
                        FROM reviews_old
                        """
                    )
                self.conn.execute("DROP TABLE reviews_old")
            self.conn.commit()

    def seed_products(self):
        """Заполняет ffff.db товарами из products.json, если furniture пустая."""
        row = self._fetchone("SELECT COUNT(*) AS count FROM furniture")
        if row and row["count"] > 0:
            return
        products_path = Path(__file__).with_name("products.json")
        if not products_path.exists():
            return
        products = json.loads(products_path.read_text(encoding="utf-8"))
        with self.lock:
            for product in products:
                category = product["category"]
                category_row = self._fetchone(
                    "SELECT id FROM categories WHERE name = ?", (category,)
                )
                if not category_row:
                    self._write("INSERT INTO categories (name) VALUES (?)", (category,))
                    category_row = self._fetchone(
                        "SELECT id FROM categories WHERE name = ?", (category,)
                    )
                specs = {item["label"]: item["value"] for item in product.get("specs", [])}
                material_name = (
                    specs.get("Материал")
                    or specs.get("Обивка")
                    or specs.get("Обивка сиденья")
                    or specs.get("Каркас")
                    or specs.get("Материал столешницы")
                    or "Не указано"
                )
                color_name = specs.get("Цвет", "Не указано")
                size = (
                    specs.get("Ширина")
                    or specs.get("Длина")
                    or specs.get("Размер спального места")
                    or specs.get("Высота")
                    or "Стандартный"
                )
                material_row = self._fetchone(
                    "SELECT id FROM materials WHERE name = ?", (material_name,)
                )
                if not material_row:
                    self._write("INSERT INTO materials (name) VALUES (?)", (material_name,))
                    material_row = self._fetchone(
                        "SELECT id FROM materials WHERE name = ?", (material_name,)
                    )
                color_row = self._fetchone(
                    "SELECT id FROM colors WHERE name = ?", (color_name,)
                )
                if not color_row:
                    self._write("INSERT INTO colors (name) VALUES (?)", (color_name,))
                    color_row = self._fetchone(
                        "SELECT id FROM colors WHERE name = ?", (color_name,)
                    )
                existing = self._fetchone(
                    "SELECT id FROM furniture WHERE name = ?", (product["name"],)
                )
                payload = (
                    product["name"],
                    product["description"],
                    product["image"],
                    float(product["price"]),
                    size,
                    category_row["id"],
                    material_row["id"],
                    color_row["id"],
                )
                if existing:
                    self._write(
                        """
                        UPDATE furniture
                        SET description = ?, image = ?, price = ?, size = ?,
                            category_id = ?, material_id = ?, color_id = ?
                        WHERE name = ?
                        """,
                        payload[1:] + (product["name"],),
                    )
                else:
                    self._write(
                        """
                        INSERT INTO furniture
                        (name, description, image, price, size, category_id, material_id, color_id)
                        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                        """,
                        payload,
                    )
            self.conn.commit()

    # ---------- пользователи ----------

    def add_user(self, login: str, password: str):
        try:
            cursor = self._write(
                "INSERT INTO users (login, password) VALUES (?, ?)",
                (login, password),
            )
            return cursor.lastrowid
        except sqlite3.IntegrityError:
            raise Exception("Пользователь с таким логином уже существует")

    def verify_user(self, login: str, password: str):
        user = self._fetchone(
            "SELECT id, login FROM users WHERE login = ? AND password = ?",
            (login, password),
        )
        if not user:
            raise Exception("Неверный логин или пароль")
        return user
    # ---------- товары ----------

    def _resolve_product_name(self, product_id: str):
        if product_id in self.product_map:
            return self.product_map[product_id]
        row = self._fetchone("SELECT name FROM furniture WHERE name = ?", (product_id,))
        if row:
            return row["name"]
        return None

    def _furniture_row_by_product(self, product_id: str):
        name = self._resolve_product_name(product_id)
        if not name:
            return None
        return self._fetchone("SELECT id, name FROM furniture WHERE name = ?", (name,))

    def _resolve_furniture_id(self, product_id: str):
        row = self._furniture_row_by_product(product_id)
        if row:
            return row["id"]
        raise Exception("Товар не найден")

    def list_products(self):
        rows = self._fetchall(
            """
            SELECT furniture.id, furniture.name, furniture.description, furniture.image,
                   furniture.price, furniture.size,
                   categories.name AS category,
                   materials.name AS material,
                   colors.name AS color
            FROM furniture
            JOIN categories ON categories.id = furniture.category_id
            JOIN materials ON materials.id = furniture.material_id
            JOIN colors ON colors.id = furniture.color_id
            ORDER BY categories.id, furniture.id
            """
        )
        return [self._product_to_dict(row) for row in rows]

    def get_product(self, product_id: str):
        name = self._resolve_product_name(product_id)
        if not name:
            return None
        row = self._fetchone(
            """
            SELECT furniture.id, furniture.name, furniture.description, furniture.image,
                   furniture.price, furniture.size,
                   categories.name AS category,
                   materials.name AS material,
                   colors.name AS color
            FROM furniture
            JOIN categories ON categories.id = furniture.category_id
            JOIN materials ON materials.id = furniture.material_id
            JOIN colors ON colors.id = furniture.color_id
            WHERE furniture.name = ?
            """,
            (name,),
        )
        return self._product_to_dict(row) if row else None
    @staticmethod

    def _category_id(name):
        mapping = {
            "Диваны": "divany",
            "Кровати": "krovati",
            "Стулья": "stulya",
            "Шкафы": "shkafy",
            "Тумбочки": "tumbocki",
            "Столы": "stoly",
        }
        return mapping.get(name, name.lower())

    def _name_to_external_id(self, name):
        for external_id, product_name in self.product_map.items():
            if product_name == name:
                return external_id
        return name

    def _product_to_dict(self, row):
        price = int(float(row["price"]))
        return {
            "id": self._name_to_external_id(row["name"]),
            "name": row["name"],
            "category": row["category"],
            "categoryId": self._category_id(row["category"]),
            "price": price,
            "priceText": f"{price:,}".replace(",", " ") + " ₽",
            "image": row["image"],
            "description": row["description"],
            "specs": [
                {"label": "Размер", "value": row["size"]},
                {"label": "Материал", "value": row["material"]},
                {"label": "Цвет", "value": row["color"]},
            ],
        }
    # ---------- избранное ----------

    def add_favorite(self, user_id: int, product_id: str):
        furniture_id = self._resolve_furniture_id(product_id)
        exists = self._fetchone(
            "SELECT id FROM favorites WHERE user_id = ? AND furniture_id = ?",
            (user_id, furniture_id),
        )
        if not exists:
            self._write(
                "INSERT INTO favorites (user_id, furniture_id) VALUES (?, ?)",
                (user_id, furniture_id),
            )

    def remove_favorite(self, user_id: int, product_id: str):
        furniture_id = self._resolve_furniture_id(product_id)
        self._write(
            "DELETE FROM favorites WHERE user_id = ? AND furniture_id = ?",
            (user_id, furniture_id),
        )

    def list_favorites(self, user_id: int):
        rows = self._fetchall(
            """
            SELECT furniture.name
            FROM favorites
            JOIN furniture ON furniture.id = favorites.furniture_id
            WHERE favorites.user_id = ?
            ORDER BY favorites.id DESC
            """,
            (user_id,),
        )
        return [self._name_to_external_id(row["name"]) for row in rows]

    # ---------- корзина ----------

    def add_to_cart(self, user_id: int, product_id: str):
        furniture_id = self._resolve_furniture_id(product_id)
        row = self._fetchone(
            "SELECT id, quantity FROM cart WHERE user_id = ? AND furniture_id = ?",
            (user_id, furniture_id),
        )
        if row:
            new_quantity = row["quantity"] + 1
            self._write(
                "UPDATE cart SET quantity = ? WHERE id = ?",
                (new_quantity, row["id"]),
            )
            return new_quantity
        self._write(
            "INSERT INTO cart (user_id, furniture_id, quantity) VALUES (?, ?, 1)",
            (user_id, furniture_id),
        )
        return 1

    def set_cart_quantity(self, user_id: int, product_id: str, quantity: int):
        furniture_id = self._resolve_furniture_id(product_id)
        row = self._fetchone(
            "SELECT id FROM cart WHERE user_id = ? AND furniture_id = ?",
            (user_id, furniture_id),
        )
        if quantity <= 0:
            if row:
                self._write("DELETE FROM cart WHERE id = ?", (row["id"],))
            return 0
        if row:
            self._write("UPDATE cart SET quantity = ? WHERE id = ?", (quantity, row["id"]))
        else:
            self._write(
                "INSERT INTO cart (user_id, furniture_id, quantity) VALUES (?, ?, ?)",
                (user_id, furniture_id, quantity),
            )
        return quantity

    def remove_from_cart(self, user_id: int, product_id: str):
        furniture_id = self._resolve_furniture_id(product_id)
        self._write(
            "DELETE FROM cart WHERE user_id = ? AND furniture_id = ?",
            (user_id, furniture_id),
        )

    def list_cart(self, user_id: int):
        rows = self._fetchall(
            """
            SELECT cart.quantity, furniture.name
            FROM cart
            JOIN furniture ON furniture.id = cart.furniture_id
            WHERE cart.user_id = ?
            ORDER BY cart.id
            """,
            (user_id,),
        )
        return [
            {"product_id": self._name_to_external_id(row["name"]), "quantity": row["quantity"]}
            for row in rows
        ]

    # ---------- покупки ----------

    def checkout(self, user_id: int):
        items = self._fetchall(
            """
            SELECT cart.furniture_id, cart.quantity, furniture.price
            FROM cart
            JOIN furniture ON furniture.id = cart.furniture_id
            WHERE cart.user_id = ?
            ORDER BY cart.id
            """,
            (user_id,),
        )
        if not items:
            raise Exception("Корзина пуста")

        created_at = datetime.now(timezone.utc).isoformat()
        with self.lock:
            cursor = self.conn.execute(
                "INSERT INTO orders (order_date, status, user_id) VALUES (?, ?, ?)",
                (created_at, "paid", user_id),
            )
            order_id = cursor.lastrowid
            for item in items:
                self.conn.execute(
                    """
                    INSERT INTO order_items (order_id, quantity, furniture_id, unit_price)
                    VALUES (?, ?, ?, ?)
                    """,
                    (
                        order_id,
                        item["quantity"],
                        item["furniture_id"],
                        float(item["price"]),
                    ),
                )
            self.conn.execute("DELETE FROM cart WHERE user_id = ?", (user_id,))
            self.conn.commit()
        return self.list_purchases(user_id)

    def list_purchases(self, user_id: int):
        rows = self._fetchall(
            """
            SELECT order_items.id, order_items.quantity, order_items.unit_price,
                   orders.order_date, furniture.name
            FROM order_items
            JOIN orders ON orders.id = order_items.order_id
            JOIN furniture ON furniture.id = order_items.furniture_id
            WHERE orders.user_id = ?
            ORDER BY orders.id DESC, order_items.id DESC
            """,
            (user_id,),
        )
        return [
            {
                "id": row["id"],
                "product_id": self._name_to_external_id(row["name"]),
                "quantity": row["quantity"],
                "price": int(float(row["unit_price"])),
                "created_at": row["order_date"],
            }
            for row in rows
        ]
    # ---------- отзывы ----------

    def add_review(self, user_id: int, product_id, rating: int, text: str):
        if not 1 <= rating <= 5:
            raise Exception("Оценка должна быть от 1 до 5")
        text = text.strip()
        if not text:
            raise Exception("Текст отзыва не может быть пустым")
        furniture_id = None
        if product_id:
            furniture_id = self._resolve_furniture_id(product_id)
        self._write(
            """
            INSERT INTO reviews (user_id, furniture_id, text, date_time, rating)
            VALUES (?, ?, ?, ?, ?)
            """,
            (
                user_id,
                furniture_id,
                text,
                datetime.now(timezone.utc).isoformat(),
                rating,
            ),
        )

    def list_reviews(self, user_id: int):
        rows = self._fetchall(
            """
            SELECT reviews.id, reviews.rating, reviews.text, reviews.date_time,
                   furniture.name
            FROM reviews
            LEFT JOIN furniture ON furniture.id = reviews.furniture_id
            WHERE reviews.user_id = ?
            ORDER BY reviews.id DESC
            """,
            (user_id,),
        )
        return [
            {
                "id": row["id"],
                "product_id": self._name_to_external_id(row["name"]) if row["name"] else None,
                "rating": row["rating"] or 5,
                "text": row["text"],
                "created_at": row["date_time"],
            }
            for row in rows
        ]
    # ---------- всё для личного кабинета ----------

    def get_account(self, user_id: int, login: str):
        return {
            "login": login,
            "favorites": self.list_favorites(user_id),
            "cart": self.list_cart(user_id),
            "purchases": self.list_purchases(user_id),
            "reviews": self.list_reviews(user_id),
        }
