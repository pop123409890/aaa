# дверкару

Простой фронтенд мебельного магазина и FastAPI-бэкенд с базой SQLite `ffff.db`.

## Стек

- Фронтенд: обычные HTML/CSS/JS (`index.html`, `catalog.html`, `product.html`, `account.html`).
- Бэкенд: FastAPI (`aa.py`), SQLite (`ffff.db`), Pydantic-модели (`models.py`).
- JWT и таблица сессий **не используются**.

## Запуск

1. Терминал с API (из папки проекта):

   ```powershell
   .venv\Scripts\python.exe aa.py
   ```

   API поднимается на `http://127.0.0.1:8443`.

2. Второй терминал, раздача статики:

   ```powershell
   python -m http.server 8000
   ```

   Сайт открывается на `http://localhost:8000/index.html`.

> Статику нужно открывать именно через `http://localhost:8000`, а не двойным кликом по файлу: иначе `fetch` до API будет заблокирован браузером.

## Структура

| Файл | Что делает |
| --- | --- |
| `index.html`, `catalog.html`, `product.html`, `account.html` | страницы сайта |
| `site.css` | общие стили (Montserrat, фон `rgb(246, 241, 235)`, акцент `rgb(53, 3, 53)`, скругления `11px`) |
| `data.js` | категории и товары для каталога на клиенте |
| `app.js` | логика сайта, запросы к API, корзина/избранное/аккаунт |
| `products.json` | товары, которыми заполняется база при первом запуске |
| `aa.py` | FastAPI-сервер и все маршруты |
| `database.py` | работа с `ffff.db`, миграции и запросы к БД |
| `models.py` | Pydantic-модели запросов |
| `ffff.db` | основная база SQLite |

## Авторизация

После входа или регистрации `app.js` сохраняет **логин и пароль** в `localStorage`:

- `dverkaru_login`
- `dverkaru_password`

Каждый запрос к защищённым маршрутам отправляет их в заголовке `Authorization: Basic ...` (Base64 от `логин:пароль` в UTF-8). Base64 нужен только для корректной передачи кириллицы в HTTP-заголовке — **это не шифрование**.

Сервер (`current_user` в `aa.py`) проверяет их через `db.verify_user(...)` в таблице `users`. При неверных данных возвращается `401`, и фронтенд удаляет сохранённые данные из браузера.

**Важно:** пароль лежит в браузере в открытом виде. Кнопка «выйти» просто очищает `localStorage`; сервер не хранит состояние входа и не может «разлогинить» пользователя на другом устройстве. Это компромисс выбранного варианта без JWT и без таблицы сессий.

Таблица `sessions` при запуске `database.py` удаляется из `ffff.db` (`DROP TABLE IF EXISTS sessions`).

## API

Публичные:

- `GET /health` — проверка сервера
- `GET /products`, `GET /products/{product_id}` — товары
- `POST /auth/register`, `POST /auth/login` — возвращают `{"ok": true, "login": "..."}`
- `POST /auth/logout` — ничего не меняет на сервере, оставлен для совместимости

Требуют авторизации (Basic Auth):

- `GET /account` — логин, избранное, корзина, покупки, отзывы
- `PUT|DELETE /favorites/{product_id}`
- `POST|PUT|DELETE /cart/{product_id}`
- `POST /checkout`
- `GET|POST /reviews`

## База данных

При первом запуске `database.py`:

- удаляет таблицу `sessions`;
- убирает лишний `UNIQUE` у `users.password`, если он есть в исходной схеме;
- добавляет поле `rating` в `reviews`;
- заполняет `categories`, `materials`, `colors`, `furniture` из `products.json`, если `furniture` пуста.

Товары в API привязаны к каталогу по `products.json`: внешний id вроде `p01` преобразуется в название товара из `furniture`.
